package permit

import (
	"context"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestComputeActionHashDeterministic(t *testing.T) {
	p1 := ActionPayload{
		ToolName:      "erc20_transfer",
		ActionType:    "evm_tx",
		Target:        "0x1111111111111111111111111111111111111111",
		ChainID:       11155111,
		PolicyVersion: "v2.0.0",
		Arguments: map[string]any{
			"amount": "250000000",
			"to":     "0x1111111111111111111111111111111111111111",
			"meta": map[string]any{
				"b": 2,
				"a": "ok",
			},
		},
	}

	p2 := ActionPayload{
		ToolName:      " erc20_transfer ",
		ActionType:    "evm_tx",
		Target:        "0x1111111111111111111111111111111111111111",
		ChainID:       11155111,
		PolicyVersion: "v2.0.0",
		Arguments: map[string]any{
			"meta": map[string]any{
				"a": "ok",
				"b": 2,
			},
			"to":     "0x1111111111111111111111111111111111111111",
			"amount": "250000000",
		},
	}

	h1, c1, err := ComputeActionHash(p1)
	if err != nil {
		t.Fatalf("ComputeActionHash(p1) error = %v", err)
	}
	h2, c2, err := ComputeActionHash(p2)
	if err != nil {
		t.Fatalf("ComputeActionHash(p2) error = %v", err)
	}
	if h1 != h2 {
		t.Fatalf("expected identical hashes, got %s vs %s", h1, h2)
	}
	if string(c1) != string(c2) {
		t.Fatalf("expected identical canonical JSON, got %s vs %s", string(c1), string(c2))
	}
	if len(h1) != 64 {
		t.Fatalf("expected 64-char SHA-256 hex digest, got len %d", len(h1))
	}
	if strings.Contains(string(c1), " ") {
		t.Fatalf("unexpected whitespace in canonical JSON: %s", string(c1))
	}
}

func TestIssuerEd25519AndReplayProtection(t *testing.T) {
	now := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	iss, err := NewIssuer(IssuerConfig{
		Algorithm:  AlgorithmEd25519,
		DefaultTTL: 60 * time.Second,
		Now:        func() time.Time { return now },
	})
	if err != nil {
		t.Fatalf("NewIssuer error = %v", err)
	}
	if iss.PublicKeyHex() == "" {
		t.Fatalf("expected non-empty Ed25519 public key")
	}

	hash, _, err := ComputeActionHash(ActionPayload{
		ToolName:      "erc20_transfer",
		ActionType:    "evm_tx",
		Target:        "0x1111111111111111111111111111111111111111",
		ChainID:       11155111,
		PolicyVersion: "v2.0.0",
	})
	if err != nil {
		t.Fatalf("ComputeActionHash error = %v", err)
	}

	p, err := iss.Mint(hash, "v2.0.0", "Unanimous ALLOW", 0)
	if err != nil {
		t.Fatalf("Mint error = %v", err)
	}

	if err := iss.VerifyOnly(p, hash, "v2.0.0"); err != nil {
		t.Fatalf("VerifyOnly error = %v", err)
	}
	if err := iss.VerifyAndConsume(p, hash, "v2.0.0"); err != nil {
		t.Fatalf("VerifyAndConsume first use error = %v", err)
	}
	if err := iss.VerifyAndConsume(p, hash, "v2.0.0"); !errors.Is(err, ErrNonceReplayed) {
		t.Fatalf("expected ErrNonceReplayed on second use, got %v", err)
	}
}

func TestIssuerHMACAndRejections(t *testing.T) {
	now := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	iss, err := NewIssuer(IssuerConfig{
		Algorithm:  AlgorithmHMACSHA256,
		HMACSecret: []byte("0123456789abcdef0123456789abcdef"),
		Now:        func() time.Time { return now },
	})
	if err != nil {
		t.Fatalf("NewIssuer HMAC error = %v", err)
	}

	hash := strings.Repeat("a", 64)
	p, err := iss.Mint(hash, "v2.0.0", "Tier 0 read", 30*time.Second)
	if err != nil {
		t.Fatalf("Mint error = %v", err)
	}

	// Wrong action hash.
	if err := iss.VerifyAndConsume(p, strings.Repeat("b", 64), "v2.0.0"); !errors.Is(err, ErrHashMismatch) {
		t.Fatalf("expected ErrHashMismatch, got %v", err)
	}

	// Wrong policy version.
	if err := iss.VerifyAndConsume(p, hash, "v1.0.0"); !errors.Is(err, ErrPolicyMismatch) {
		t.Fatalf("expected ErrPolicyMismatch, got %v", err)
	}

	// Tampered signature.
	badSig := *p
	badSig.Signature = strings.Repeat("0", len(p.Signature))
	if err := iss.VerifyAndConsume(&badSig, hash, "v2.0.0"); !errors.Is(err, ErrInvalidSignature) {
		t.Fatalf("expected ErrInvalidSignature, got %v", err)
	}

	// Unknown/forged nonce signed by another issuer.
	otherIss, _ := NewIssuer(IssuerConfig{
		Algorithm:  AlgorithmHMACSHA256,
		HMACSecret: []byte("0123456789abcdef0123456789abcdef"),
		Now:        func() time.Time { return now },
	})
	forged, _ := otherIss.Mint(hash, "v2.0.0", "forged", 30*time.Second)
	if err := iss.VerifyAndConsume(forged, hash, "v2.0.0"); !errors.Is(err, ErrUnknownNonce) {
		t.Fatalf("expected ErrUnknownNonce, got %v", err)
	}

	// Expired permit.
	now = now.Add(31 * time.Second)
	if err := iss.VerifyAndConsume(p, hash, "v2.0.0"); !errors.Is(err, ErrPermitExpired) {
		t.Fatalf("expected ErrPermitExpired, got %v", err)
	}
}

type failingNonceStore struct {
	recordErr error
}

func (f failingNonceStore) Backend() string { return "failing-mock" }
func (f failingNonceStore) Record(_ context.Context, _ string, _, _ time.Time) error {
	return f.recordErr
}
func (f failingNonceStore) Consume(_ context.Context, _ string, _ time.Time) error {
	return f.recordErr
}

func TestIssuerConcurrentVerifyAndConsumeSingleWinner(t *testing.T) {
	now := time.Date(2027, 1, 2, 12, 0, 0, 0, time.UTC)
	iss, err := NewIssuer(IssuerConfig{
		Algorithm:  AlgorithmEd25519,
		DefaultTTL: 60 * time.Second,
		Now:        func() time.Time { return now },
	})
	if err != nil {
		t.Fatalf("NewIssuer error = %v", err)
	}
	if iss.NonceBackend() != "memory" {
		t.Fatalf("expected default nonce backend memory, got %q", iss.NonceBackend())
	}

	hash := strings.Repeat("c", 64)
	p, err := iss.MintContext(context.Background(), hash, "v2.0.0", "Concurrent test", 0)
	if err != nil {
		t.Fatalf("MintContext error = %v", err)
	}

	const workers = 32
	start := make(chan struct{})
	var wg sync.WaitGroup
	var winners atomic.Int32
	var replays atomic.Int32
	var unexpected atomic.Int32

	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			err := iss.VerifyAndConsumeContext(context.Background(), p, hash, "v2.0.0")
			switch {
			case err == nil:
				winners.Add(1)
			case errors.Is(err, ErrNonceReplayed):
				replays.Add(1)
			default:
				unexpected.Add(1)
			}
		}()
	}
	close(start)
	wg.Wait()

	if winners.Load() != 1 || replays.Load() != workers-1 || unexpected.Load() != 0 {
		t.Fatalf("expected 1 winner, %d replays, 0 unexpected; got winners=%d replays=%d unexpected=%d",
			workers-1, winners.Load(), replays.Load(), unexpected.Load())
	}
}

func TestIssuerMintFailsClosedOnNonceStoreError(t *testing.T) {
	wantErr := errors.New("firestore unavailable")
	iss, err := NewIssuer(IssuerConfig{
		Algorithm:  AlgorithmEd25519,
		NonceStore: failingNonceStore{recordErr: wantErr},
	})
	if err != nil {
		t.Fatalf("NewIssuer error = %v", err)
	}
	p, err := iss.MintContext(context.Background(), strings.Repeat("d", 64), "v2.0.0", "Fail closed", 0)
	if err == nil || !errors.Is(err, wantErr) || p != nil {
		t.Fatalf("expected MintContext to fail closed with %v and nil permit, got p=%v err=%v", wantErr, p, err)
	}
}
