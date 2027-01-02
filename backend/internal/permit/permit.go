package permit

import (
	"context"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
)

// SigningAlgorithm identifies the permit signature scheme.
type SigningAlgorithm string

const (
	AlgorithmEd25519    SigningAlgorithm = "ed25519"
	AlgorithmHMACSHA256 SigningAlgorithm = "hmac-sha256"
	DefaultTTL                           = 60 * time.Second
)

var (
	ErrNilPermit         = errors.New("permit is nil")
	ErrHashMismatch      = errors.New("permit action_hash mismatch")
	ErrPolicyMismatch    = errors.New("permit policy_version mismatch")
	ErrPermitExpired     = errors.New("permit has expired")
	ErrPermitNotYetValid = errors.New("permit is not yet valid")
	ErrInvalidSignature  = errors.New("permit signature verification failed")
	ErrUnknownNonce      = errors.New("permit nonce was not issued by this gateway")
	ErrNonceReplayed     = errors.New("permit nonce has already been consumed")
	ErrAlgMismatch       = errors.New("permit algorithm does not match issuer")
)

// ExecutionPermit is a short-lived, single-use cryptographic permit bound to
// (action_hash, policy_version, nonce, expiry).
type ExecutionPermit struct {
	PermitID       string           `json:"permit_id"`
	ActionHash     string           `json:"action_hash"`
	PolicyVersion  string           `json:"policy_version"`
	Nonce          string           `json:"nonce"`
	IssuedAt       time.Time        `json:"issued_at"`
	ExpiresAt      time.Time        `json:"expires_at"`
	Algorithm      SigningAlgorithm `json:"algorithm"`
	KeyID          string           `json:"key_id"`
	Signature      string           `json:"signature"`
	VerdictSummary string           `json:"verdict_summary"`
}

// IssuerConfig configures a single-use ExecutionPermit issuer.
type IssuerConfig struct {
	Algorithm   SigningAlgorithm
	Ed25519Seed []byte // Optional 32-byte seed; ephemeral random key generated if empty.
	HMACSecret  []byte // Optional >= 16-byte secret; ephemeral random key generated if empty.
	DefaultTTL  time.Duration
	Now         func() time.Time
	NonceStore  NonceStore // Optional distributed nonce store; defaults to MemoryNonceStore.
}

// Issuer mints, verifies, and atomically consumes single-use ExecutionPermits.
type Issuer struct {
	alg        SigningAlgorithm
	keyID      string
	edPriv     ed25519.PrivateKey
	edPub      ed25519.PublicKey
	hmacSecret []byte
	defaultTTL time.Duration
	now        func() time.Time
	nonces     NonceStore
}

// NewIssuer creates a new permit Issuer, generating ephemeral crypto/rand keys if omitted.
func NewIssuer(cfg IssuerConfig) (*Issuer, error) {
	alg := cfg.Algorithm
	if alg == "" {
		alg = AlgorithmEd25519
	}
	ttl := cfg.DefaultTTL
	if ttl <= 0 {
		ttl = DefaultTTL
	}
	nowFn := cfg.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	nonceStore := cfg.NonceStore
	if nonceStore == nil {
		nonceStore = NewMemoryNonceStore()
	}

	iss := &Issuer{
		alg:        alg,
		defaultTTL: ttl,
		now:        nowFn,
		nonces:     nonceStore,
	}

	switch alg {
	case AlgorithmEd25519:
		seed := cfg.Ed25519Seed
		if len(seed) == 0 {
			seed = make([]byte, ed25519.SeedSize)
			if _, err := rand.Read(seed); err != nil {
				return nil, fmt.Errorf("generate ed25519 seed: %w", err)
			}
		} else if len(seed) != ed25519.SeedSize {
			return nil, fmt.Errorf("ed25519 seed must be %d bytes, got %d", ed25519.SeedSize, len(seed))
		}
		iss.edPriv = ed25519.NewKeyFromSeed(seed)
		iss.edPub = iss.edPriv.Public().(ed25519.PublicKey)
		pubSum := sha256.Sum256(iss.edPub)
		iss.keyID = "ed25519-" + hex.EncodeToString(pubSum[:4])
	case AlgorithmHMACSHA256:
		secret := cfg.HMACSecret
		if len(secret) == 0 {
			secret = make([]byte, 32)
			if _, err := rand.Read(secret); err != nil {
				return nil, fmt.Errorf("generate hmac secret: %w", err)
			}
		} else if len(secret) < 16 {
			return nil, fmt.Errorf("hmac secret must be at least 16 bytes, got %d", len(secret))
		}
		iss.hmacSecret = append([]byte(nil), secret...)
		secSum := sha256.Sum256(iss.hmacSecret)
		iss.keyID = "hmac-" + hex.EncodeToString(secSum[:4])
	default:
		return nil, fmt.Errorf("unsupported signing algorithm %q", alg)
	}
	return iss, nil
}

// PublicKeyHex returns the hex-encoded Ed25519 public key, or empty string for HMAC mode.
func (i *Issuer) PublicKeyHex() string {
	if i.alg != AlgorithmEd25519 {
		return ""
	}
	return hex.EncodeToString(i.edPub)
}

// Algorithm returns the active signing algorithm.
func (i *Issuer) Algorithm() SigningAlgorithm { return i.alg }

// KeyID returns the short deterministic identifier for the active signing key.
func (i *Issuer) KeyID() string { return i.keyID }

// NonceBackend returns the active nonce store backend identifier ("memory" or "firestore").
func (i *Issuer) NonceBackend() string { return i.nonces.Backend() }

// Mint issues a new single-use ExecutionPermit bound to actionHash and policyVersion.
func (i *Issuer) Mint(actionHash, policyVersion, summary string, ttl time.Duration) (*ExecutionPermit, error) {
	return i.MintContext(context.Background(), actionHash, policyVersion, summary, ttl)
}

// MintContext issues a new single-use ExecutionPermit and records its nonce using ctx.
func (i *Issuer) MintContext(ctx context.Context, actionHash, policyVersion, summary string, ttl time.Duration) (*ExecutionPermit, error) {
	actionHash = strings.TrimSpace(actionHash)
	policyVersion = strings.TrimSpace(policyVersion)
	if actionHash == "" {
		return nil, errors.New("action_hash must not be empty")
	}
	if policyVersion == "" {
		return nil, errors.New("policy_version must not be empty")
	}
	if ttl <= 0 {
		ttl = i.defaultTTL
	}

	permitID, err := randomHex(12)
	if err != nil {
		return nil, fmt.Errorf("generate permit_id: %w", err)
	}
	nonce, err := randomHex(16)
	if err != nil {
		return nil, fmt.Errorf("generate nonce: %w", err)
	}

	now := i.now().UTC().Truncate(time.Second)
	expiresAt := now.Add(ttl)

	p := &ExecutionPermit{
		PermitID:       "prm_" + permitID,
		ActionHash:     actionHash,
		PolicyVersion:  policyVersion,
		Nonce:          nonce,
		IssuedAt:       now,
		ExpiresAt:      expiresAt,
		Algorithm:      i.alg,
		KeyID:          i.keyID,
		VerdictSummary: strings.TrimSpace(summary),
	}

	sig, err := i.sign(signingMessage(p))
	if err != nil {
		return nil, err
	}
	p.Signature = hex.EncodeToString(sig)
	if err := i.nonces.Record(ctx, nonce, now, expiresAt); err != nil {
		return nil, fmt.Errorf("record permit nonce: %w", err)
	}
	return p, nil
}

// VerifyOnly validates permit bindings, expiry, and signature without consuming the nonce.
func (i *Issuer) VerifyOnly(p *ExecutionPermit, expectedActionHash, expectedPolicyVersion string) error {
	if p == nil {
		return ErrNilPermit
	}
	if p.Algorithm != i.alg {
		return ErrAlgMismatch
	}
	if !constantTimeEqual(p.ActionHash, strings.TrimSpace(expectedActionHash)) {
		return ErrHashMismatch
	}
	if !constantTimeEqual(p.PolicyVersion, strings.TrimSpace(expectedPolicyVersion)) {
		return ErrPolicyMismatch
	}

	now := i.now().UTC()
	if now.Before(p.IssuedAt.Add(-2 * time.Second)) {
		return ErrPermitNotYetValid
	}
	if now.After(p.ExpiresAt) {
		return ErrPermitExpired
	}

	sigBytes, err := hex.DecodeString(p.Signature)
	if err != nil {
		return fmt.Errorf("%w: invalid hex", ErrInvalidSignature)
	}
	if !i.verifySig(signingMessage(p), sigBytes) {
		return ErrInvalidSignature
	}
	return nil
}

// VerifyAndConsume verifies permit bindings, expiry, signature, issuer nonce registry,
// and atomically consumes the nonce so replays always fail closed.
func (i *Issuer) VerifyAndConsume(p *ExecutionPermit, expectedActionHash, expectedPolicyVersion string) error {
	return i.VerifyAndConsumeContext(context.Background(), p, expectedActionHash, expectedPolicyVersion)
}

// VerifyAndConsumeContext validates the permit and atomically consumes its nonce using ctx.
func (i *Issuer) VerifyAndConsumeContext(ctx context.Context, p *ExecutionPermit, expectedActionHash, expectedPolicyVersion string) error {
	if err := i.VerifyOnly(p, expectedActionHash, expectedPolicyVersion); err != nil {
		return err
	}
	return i.nonces.Consume(ctx, p.Nonce, i.now().UTC())
}

func (i *Issuer) sign(msg []byte) ([]byte, error) {
	switch i.alg {
	case AlgorithmEd25519:
		return ed25519.Sign(i.edPriv, msg), nil
	case AlgorithmHMACSHA256:
		mac := hmac.New(sha256.New, i.hmacSecret)
		mac.Write(msg)
		return mac.Sum(nil), nil
	default:
		return nil, fmt.Errorf("unsupported algorithm %q", i.alg)
	}
}

func (i *Issuer) verifySig(msg, sig []byte) bool {
	switch i.alg {
	case AlgorithmEd25519:
		return len(sig) == ed25519.SignatureSize && ed25519.Verify(i.edPub, msg, sig)
	case AlgorithmHMACSHA256:
		mac := hmac.New(sha256.New, i.hmacSecret)
		mac.Write(msg)
		return hmac.Equal(mac.Sum(nil), sig)
	default:
		return false
	}
}

func signingMessage(p *ExecutionPermit) []byte {
	return []byte(fmt.Sprintf(
		"seraph-permit-v2|%s|%s|%s|%s|%d|%d",
		p.PermitID, p.ActionHash, p.PolicyVersion, p.Nonce,
		p.IssuedAt.UTC().Unix(), p.ExpiresAt.UTC().Unix(),
	))
}

func randomHex(nBytes int) (string, error) {
	buf := make([]byte, nBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func constantTimeEqual(a, b string) bool {
	return len(a) == len(b) && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
