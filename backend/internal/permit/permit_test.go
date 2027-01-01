package permit

import (
	"errors"
	"strings"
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
