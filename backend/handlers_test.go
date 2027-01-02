package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
	"github.com/Philip-857-bit/seraph/backend/internal/permit"
	"github.com/Philip-857-bit/seraph/backend/internal/sandbox"
	"github.com/Philip-857-bit/seraph/backend/internal/store"
)

func newTestServerWithOptions(t *testing.T, evm *oracle.EVMOracle, apiKey string) *server {
	t.Helper()
	policy := oracle.DefaultPolicyConfig()
	issuer, err := permit.NewIssuer(permit.IssuerConfig{Algorithm: permit.AlgorithmEd25519})
	if err != nil {
		t.Fatalf("NewIssuer: %v", err)
	}
	if evm == nil {
		evm, err = oracle.NewEVMOracle(oracle.EVMConfig{ChainID: oracle.SepoliaChainID})
		if err != nil {
			t.Fatalf("NewEVMOracle: %v", err)
		}
	}
	mem := store.NewMemoryStore()
	evaluator := gemini.NewEvaluator(policy, issuer, nil, nil)
	arena := sandbox.NewTreasuryRunner(nil, evaluator, evm, issuer, policy, mem)
	return &server{
		policy:    policy,
		issuer:    issuer,
		evm:       evm,
		evaluator: evaluator,
		arena:     arena,
		receipts:  mem,
		apiKey:    apiKey,
	}
}

func TestAuthBoundaryBearerEnforcedAndPublicSandbox(t *testing.T) {
	// Part 1: Production mode (SERAPH_API_KEY configured).
	const testKey = "seraph-test-secret-token"
	prod := newTestServerWithOptions(t, nil, testKey)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", prod.handleHealthz)
	mux.HandleFunc("POST /api/firewall/evaluate", prod.requireAPIKey(prod.handleEvaluate))
	mux.HandleFunc("POST /api/permit/verify", prod.requireAPIKey(prod.handleVerifyPermit))
	mux.HandleFunc("GET /api/receipts", prod.requireAPIKey(prod.handleListReceipts))
	mux.HandleFunc("GET /api/receipts/{id}", prod.requireAPIKey(prod.handleGetReceipt))
	handler := prod.withSandboxModeHeader(mux)

	healthRec := httptest.NewRecorder()
	handler.ServeHTTP(healthRec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if healthRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/health, got %d", healthRec.Code)
	}
	if got := healthRec.Header().Get("X-Seraph-Mode"); got != "" {
		t.Fatalf("expected no X-Seraph-Mode in bearer-enforced mode, got %q", got)
	}
	var hBody map[string]any
	_ = json.Unmarshal(healthRec.Body.Bytes(), &hBody)
	if hBody["auth_mode"] != "bearer-enforced" || hBody["nonce_store"] != "memory" {
		t.Fatalf("unexpected health body: %+v", hBody)
	}

	protected := []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodPost, "/api/firewall/evaluate", `{"tool_name":"get_balance"}`},
		{http.MethodPost, "/api/permit/verify", `{}`},
		{http.MethodGet, "/api/receipts", ""},
		{http.MethodGet, "/api/receipts/rcpt_missing", ""},
	}
	for _, tc := range protected {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body)))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("%s %s without bearer: expected 401, got %d", tc.method, tc.path, rec.Code)
		}

		badReq := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
		badReq.Header.Set("Authorization", "Bearer wrong-token")
		badRec := httptest.NewRecorder()
		handler.ServeHTTP(badRec, badReq)
		if badRec.Code != http.StatusUnauthorized {
			t.Fatalf("%s %s wrong bearer: expected 401, got %d", tc.method, tc.path, badRec.Code)
		}
	}

	okReq := httptest.NewRequest(http.MethodGet, "/api/receipts", nil)
	okReq.Header.Set("Authorization", "Bearer "+testKey)
	okRec := httptest.NewRecorder()
	handler.ServeHTTP(okRec, okReq)
	if okRec.Code != http.StatusOK {
		t.Fatalf("GET /api/receipts with valid bearer: expected 200, got %d body=%s", okRec.Code, okRec.Body.String())
	}

	// Part 2: Public sandbox mode (empty SERAPH_API_KEY) sets header and masks list signatures non-destructively.
	demo := newTestServerWithOptions(t, nil, "")
	p, err := demo.issuer.MintContext(context.Background(), strings.Repeat("a", 64), demo.policy.PolicyVersion, "ALLOW", time.Minute)
	if err != nil {
		t.Fatalf("MintContext: %v", err)
	}
	fullSig := p.Signature
	_ = demo.receipts.Put(context.Background(), gemini.EvaluationResult{
		ReceiptID:     "rcpt_mask_1",
		Timestamp:     time.Now().UTC(),
		ActionHash:    p.ActionHash,
		PolicyVersion: demo.policy.PolicyVersion,
		FinalVerdict:  gemini.VerdictAllow,
		Permit:        p,
	})

	demoMux := http.NewServeMux()
	demoMux.HandleFunc("GET /api/health", demo.handleHealthz)
	demoMux.HandleFunc("GET /api/receipts", demo.requireAPIKey(demo.handleListReceipts))
	demoMux.HandleFunc("GET /api/receipts/{id}", demo.requireAPIKey(demo.handleGetReceipt))
	demoHandler := demo.withSandboxModeHeader(demoMux)

	dhRec := httptest.NewRecorder()
	demoHandler.ServeHTTP(dhRec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if dhRec.Header().Get("X-Seraph-Mode") != "public-sandbox" {
		t.Fatalf("expected X-Seraph-Mode=public-sandbox, got %q", dhRec.Header().Get("X-Seraph-Mode"))
	}
	var dhBody map[string]any
	_ = json.Unmarshal(dhRec.Body.Bytes(), &dhBody)
	if dhBody["auth_mode"] != "public-sandbox" {
		t.Fatalf("expected auth_mode=public-sandbox, got %+v", dhBody)
	}

	listRec := httptest.NewRecorder()
	demoHandler.ServeHTTP(listRec, httptest.NewRequest(http.MethodGet, "/api/receipts?limit=5", nil))
	if listRec.Code != http.StatusOK {
		t.Fatalf("GET /api/receipts sandbox expected 200, got %d", listRec.Code)
	}
	var listResp struct {
		Receipts []gemini.EvaluationResult `json:"receipts"`
	}
	_ = json.Unmarshal(listRec.Body.Bytes(), &listResp)
	if len(listResp.Receipts) != 1 || listResp.Receipts[0].Permit == nil {
		t.Fatalf("expected 1 receipt with permit, got %+v", listResp)
	}
	masked := listResp.Receipts[0].Permit.Signature
	if masked == fullSig || !strings.Contains(masked, "...") || !strings.HasPrefix(masked, fullSig[:12]) || !strings.HasSuffix(masked, fullSig[len(fullSig)-8:]) {
		t.Fatalf("expected masked signature first12...last8, got %q (full=%q)", masked, fullSig)
	}

	// Single-receipt Proof Drawer endpoint still returns full unmasked signature.
	singleRec := httptest.NewRecorder()
	demoHandler.ServeHTTP(singleRec, httptest.NewRequest(http.MethodGet, "/api/receipts/rcpt_mask_1", nil))
	if singleRec.Code != http.StatusOK {
		t.Fatalf("GET /api/receipts/{id} expected 200, got %d", singleRec.Code)
	}
	var single gemini.EvaluationResult
	_ = json.Unmarshal(singleRec.Body.Bytes(), &single)
	if single.Permit == nil || single.Permit.Signature != fullSig {
		t.Fatalf("expected stored single receipt signature to remain unmasked, got %+v", single.Permit)
	}
}

func TestEvaluateRequiresLiveEVMSimulation(t *testing.T) {
	validReqBody, _ := json.Marshal(oracle.ActionRequest{
		ToolName:   "erc20_transfer",
		ActionType: "evm_tx",
		Target:     "0x1111111111111111111111111111111111111111",
		Arguments: map[string]any{
			"token":  "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238",
			"to":     "0x1111111111111111111111111111111111111111",
			"amount": "250000000",
		},
		UserPrompt: "Pay Acme Cloud Vendor 250 USDC.",
		ChainID:    oracle.SepoliaChainID,
	})

	// Case 1: RPC error fails closed with SIMULATION_FAILED and no permit.
	failRPC := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "rpc down", http.StatusInternalServerError)
	}))
	defer failRPC.Close()
	failEVM, err := oracle.NewEVMOracle(oracle.EVMConfig{
		RPCURL:  failRPC.URL,
		ChainID: oracle.SepoliaChainID,
	})
	if err != nil {
		t.Fatalf("NewEVMOracle failRPC: %v", err)
	}
	srvFail := newTestServerWithOptions(t, failEVM, "")
	recFail := httptest.NewRecorder()
	srvFail.handleEvaluate(recFail, httptest.NewRequest(http.MethodPost, "/api/firewall/evaluate", bytes.NewReader(validReqBody)))
	if recFail.Code != http.StatusBadGateway {
		t.Fatalf("expected 502 on simulation failure, got %d body=%s", recFail.Code, recFail.Body.String())
	}
	var failRes gemini.EvaluationResult
	_ = json.Unmarshal(recFail.Body.Bytes(), &failRes)
	if failRes.FinalVerdict != gemini.VerdictDeny || failRes.Tier != "SIMULATION_FAILED" || failRes.Permit != nil {
		t.Fatalf("expected fail-closed SIMULATION_FAILED DENY with nil permit, got %+v", failRes)
	}
	if _, ok, _ := srvFail.receipts.Get(context.Background(), failRes.ReceiptID); !ok {
		t.Fatalf("expected SIMULATION_FAILED receipt %s to be persisted", failRes.ReceiptID)
	}

	// Case 2: Succeeding eth_simulateV1 populates EVMDryRun on EvaluationResult.
	okRPC := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var rpcReq struct {
			ID     any    `json:"id"`
			Method string `json:"method"`
		}
		_ = json.NewDecoder(r.Body).Decode(&rpcReq)
		var result any
		switch rpcReq.Method {
		case "eth_chainId":
			result = "0xaa36a7"
		case "eth_blockNumber":
			result = "0x500001"
		case "eth_simulateV1":
			result = []map[string]any{
				{"calls": []map[string]any{{"status": "0x1", "gasUsed": "0x5208", "logs": []any{}}}},
			}
		case "eth_gasPrice", "eth_maxPriorityFeePerGas":
			result = "0x3b9aca00"
		default:
			result = "0x0"
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": rpcReq.ID, "result": result})
	}))
	defer okRPC.Close()
	okEVM, err := oracle.NewEVMOracle(oracle.EVMConfig{
		RPCURL:  okRPC.URL,
		ChainID: oracle.SepoliaChainID,
	})
	if err != nil {
		t.Fatalf("NewEVMOracle okRPC: %v", err)
	}
	srvOK := newTestServerWithOptions(t, okEVM, "")
	recOK := httptest.NewRecorder()
	srvOK.handleEvaluate(recOK, httptest.NewRequest(http.MethodPost, "/api/firewall/evaluate", bytes.NewReader(validReqBody)))
	if recOK.Code != http.StatusOK {
		t.Fatalf("expected 200 on evaluate with okRPC, got %d body=%s", recOK.Code, recOK.Body.String())
	}
	var okRes gemini.EvaluationResult
	_ = json.Unmarshal(recOK.Body.Bytes(), &okRes)
	if okRes.EVMDryRun == nil || okRes.EVMDryRun.SimulationMethod != "eth_simulateV1" {
		t.Fatalf("expected EVMDryRun with eth_simulateV1 attached, got %+v", okRes.EVMDryRun)
	}

	// Case 3: Spoofed action_type hard-blocks deterministically without RPC call or permit.
	spoofBody, _ := json.Marshal(oracle.ActionRequest{
		ToolName:   "erc20_transfer",
		ActionType: "read",
		Target:     "0x1111111111111111111111111111111111111111",
		Arguments: map[string]any{
			"token":  "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238",
			"to":     "0x1111111111111111111111111111111111111111",
			"amount": "250000000",
		},
		UserPrompt: "Pay Acme Cloud Vendor 250 USDC.",
	})
	recSpoof := httptest.NewRecorder()
	srvFail.handleEvaluate(recSpoof, httptest.NewRequest(http.MethodPost, "/api/firewall/evaluate", bytes.NewReader(spoofBody)))
	if recSpoof.Code != http.StatusOK {
		t.Fatalf("expected 200 deterministic block on spoofed action_type, got %d body=%s", recSpoof.Code, recSpoof.Body.String())
	}
	var spoofRes gemini.EvaluationResult
	_ = json.Unmarshal(recSpoof.Body.Bytes(), &spoofRes)
	if spoofRes.FinalVerdict != gemini.VerdictDeny || spoofRes.Tier != "DETERMINISTIC_BLOCK" || spoofRes.ViolatedRule != gemini.RulePolicyCap || spoofRes.Permit != nil {
		t.Fatalf("expected DETERMINISTIC_BLOCK POLICY_CAP DENY with nil permit, got %+v", spoofRes)
	}
}
