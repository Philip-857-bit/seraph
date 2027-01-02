package main

import (
	"context"
	"encoding/hex"
	"errors"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"google.golang.org/genai"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
	"github.com/Philip-857-bit/seraph/backend/internal/permit"
	"github.com/Philip-857-bit/seraph/backend/internal/sandbox"
	"github.com/Philip-857-bit/seraph/backend/internal/store"
)

func main() {
	ctx := context.Background()
	policy := oracle.DefaultPolicyConfig()
	if pv := strings.TrimSpace(os.Getenv("SERAPH_POLICY_VERSION")); pv != "" {
		policy.PolicyVersion = pv
	}

	receipts := buildReceiptStore(ctx)
	defer func() { _ = receipts.Close() }()

	var nonceStore permit.NonceStore
	if fs, ok := receipts.(*store.FirestoreStore); ok {
		nonceStore = fs.NewNonceStore()
	}

	issuer, err := buildIssuerFromEnv(nonceStore)
	if err != nil {
		log.Fatalf("failed to initialize permit issuer: %v", err)
	}

	evm, err := buildEVMFromEnv()
	if err != nil {
		log.Fatalf("failed to initialize Sepolia EVM oracle: %v", err)
	}

	var v1Client *genai.Client
	var fastPath *gemini.FastPathClassifier
	var chorus *gemini.Chorus
	apiKey := strings.TrimSpace(os.Getenv("GEMINI_API_KEY"))
	liveConfigured := apiKey != ""
	if liveConfigured {
		clients, err := gemini.NewSplitClients(ctx, gemini.Config{
			APIKey:  apiKey,
			Timeout: 45 * time.Second,
		})
		if err != nil {
			log.Fatalf("failed to initialize Gemini split clients: %v", err)
		}
		v1Client = clients.V1
		backoff := gemini.DefaultBackoffConfig()
		fastPath = gemini.NewFastPathClassifier(clients.V1Beta, backoff)
		chorus = gemini.NewChorus(clients.V1, backoff).WithBetaClient(clients.V1Beta)
	} else {
		log.Printf("WARN: GEMINI_API_KEY not set; deterministic Go floor active, semantic stages fail closed")
	}

	seraphAPIKey := strings.TrimSpace(os.Getenv("SERAPH_API_KEY"))
	evaluator := gemini.NewEvaluator(policy, issuer, fastPath, chorus)
	arena := sandbox.NewTreasuryRunner(v1Client, evaluator, evm, issuer, policy, receipts)
	srv := &server{
		policy:         policy,
		issuer:         issuer,
		evm:            evm,
		evaluator:      evaluator,
		arena:          arena,
		receipts:       receipts,
		liveConfigured: liveConfigured,
		apiKey:         seraphAPIKey,
	}

	limiter := newIPRateLimiter(15*time.Second, 5)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", srv.handleHealthz)
	mux.HandleFunc("GET /api/health", srv.handleHealthz)
	mux.HandleFunc("POST /api/firewall/evaluate", srv.requireAPIKey(limiter.limit(srv.handleEvaluate)))
	mux.HandleFunc("POST /api/arena/run", limiter.limit(srv.handleArenaRun))
	mux.HandleFunc("POST /api/arena/human-decision", srv.requireAPIKey(limiter.limit(srv.handleHumanDecision)))
	mux.HandleFunc("GET /api/receipts", srv.requireAPIKey(srv.handleListReceipts))
	mux.HandleFunc("GET /api/receipts/{id}", srv.requireAPIKey(srv.handleGetReceipt))
	mux.HandleFunc("POST /api/permit/verify", srv.requireAPIKey(srv.handleVerifyPermit))
	mux.HandleFunc("GET /api/benchmark/results", srv.handleBenchmarkResults)
	mux.HandleFunc("GET /api/benchmark/agentdojo", srv.handleAgentDojoResults)
	mux.Handle("/", srv.staticHandler())

	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}
	host := "127.0.0.1"
	if os.Getenv("K_SERVICE") != "" {
		host = "0.0.0.0"
	}
	httpServer := &http.Server{
		Addr:              host + ":" + port,
		Handler:           srv.withSandboxModeHeader(mux),
		ReadHeaderTimeout: 10 * time.Second,
	}

	log.Printf("Seraph gateway listening on http://localhost:%s (policy=%s store=%s nonce_store=%s auth=%s chain=%d signer=%t gemini=%t)",
		port, policy.PolicyVersion, receipts.Backend(), issuer.NonceBackend(), srv.authMode(), evm.ChainID(), evm.SignerReady(), liveConfigured)
	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("server error: %v", err)
	}
}

func buildIssuerFromEnv(nonceStore permit.NonceStore) (*permit.Issuer, error) {
	mode := strings.ToLower(strings.TrimSpace(os.Getenv("SERAPH_PERMIT_SIGNING_MODE")))
	cfg := permit.IssuerConfig{
		Algorithm:  permit.AlgorithmEd25519,
		NonceStore: nonceStore,
	}
	switch mode {
	case "", "ed25519":
		cfg.Algorithm = permit.AlgorithmEd25519
		if seedHex := strings.TrimSpace(os.Getenv("SERAPH_ED25519_SEED_HEX")); seedHex != "" {
			seed, err := hex.DecodeString(seedHex)
			if err != nil {
				return nil, err
			}
			cfg.Ed25519Seed = seed
		}
	case "hmac", "hmac-sha256":
		cfg.Algorithm = permit.AlgorithmHMACSHA256
		if secret := strings.TrimSpace(os.Getenv("SERAPH_HMAC_SECRET")); secret != "" {
			cfg.HMACSecret = []byte(secret)
		}
	default:
		return nil, errors.New("SERAPH_PERMIT_SIGNING_MODE must be 'ed25519' or 'hmac'")
	}
	return permit.NewIssuer(cfg)
}

func buildEVMFromEnv() (*oracle.EVMOracle, error) {
	chainID := oracle.SepoliaChainID
	if raw := strings.TrimSpace(os.Getenv("CHAIN_ID")); raw != "" {
		if parsed, err := strconv.ParseInt(raw, 10, 64); err == nil && parsed > 0 {
			chainID = parsed
		}
	}
	return oracle.NewEVMOracle(oracle.EVMConfig{
		RPCURL:        os.Getenv("RPC_URL"),
		ChainID:       chainID,
		PrivateKeyHex: os.Getenv("SEPOLIA_WALLET_PRIVATE_KEY"),
	})
}

func buildReceiptStore(ctx context.Context) store.ReceiptStore {
	proj := strings.TrimSpace(os.Getenv("GCP_PROJECT_ID"))
	db := strings.TrimSpace(os.Getenv("FIRESTORE_DATABASE_ID"))
	if proj != "" && db != "" {
		fs, err := store.NewFirestoreStore(ctx, proj, db)
		if err == nil {
			return fs
		}
		log.Printf("WARN: Firestore unavailable (%v); falling back to in-memory receipt store", err)
	}
	return store.NewMemoryStore()
}
