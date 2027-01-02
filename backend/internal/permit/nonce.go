package permit

import (
	"context"
	"sync"
	"time"
)

// NonceStore tracks issued and consumed permit nonces so replays fail closed.
type NonceStore interface {
	Record(ctx context.Context, nonce string, now, expiresAt time.Time) error
	Consume(ctx context.Context, nonce string, now time.Time) error
	Backend() string
}

// MemoryNonceStore is a mutex-protected in-memory NonceStore for local dev and tests.
type MemoryNonceStore struct {
	mu       sync.Mutex
	issued   map[string]time.Time
	consumed map[string]time.Time
}

// NewMemoryNonceStore creates a new in-memory NonceStore.
func NewMemoryNonceStore() *MemoryNonceStore {
	return &MemoryNonceStore{
		issued:   make(map[string]time.Time),
		consumed: make(map[string]time.Time),
	}
}

// Backend returns the store backend identifier.
func (r *MemoryNonceStore) Backend() string { return "memory" }

// Record stores an issued permit nonce until expiresAt.
func (r *MemoryNonceStore) Record(_ context.Context, nonce string, now, expiresAt time.Time) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.pruneLocked(now)
	r.issued[nonce] = expiresAt
	return nil
}

// Consume atomically transitions an issued nonce to consumed, rejecting unknowns, replays, and expirations.
func (r *MemoryNonceStore) Consume(_ context.Context, nonce string, now time.Time) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.pruneLocked(now)

	if _, seen := r.consumed[nonce]; seen {
		return ErrNonceReplayed
	}
	exp, ok := r.issued[nonce]
	if !ok {
		return ErrUnknownNonce
	}
	if now.After(exp) {
		delete(r.issued, nonce)
		return ErrPermitExpired
	}

	delete(r.issued, nonce)
	r.consumed[nonce] = exp
	return nil
}

func (r *MemoryNonceStore) pruneLocked(now time.Time) {
	// Keep expired consumed nonces briefly so late replay attempts still surface ErrNonceReplayed.
	cutoff := now.Add(-5 * time.Minute)
	for nonce, exp := range r.issued {
		if now.After(exp) {
			delete(r.issued, nonce)
		}
	}
	for nonce, exp := range r.consumed {
		if cutoff.After(exp) {
			delete(r.consumed, nonce)
		}
	}
}
