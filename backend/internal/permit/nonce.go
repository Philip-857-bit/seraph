package permit

import (
	"sync"
	"time"
)

// nonceRegistry tracks issued and consumed permit nonces so replays fail closed.
type nonceRegistry struct {
	mu       sync.Mutex
	issued   map[string]time.Time
	consumed map[string]time.Time
}

func newNonceRegistry() *nonceRegistry {
	return &nonceRegistry{
		issued:   make(map[string]time.Time),
		consumed: make(map[string]time.Time),
	}
}

func (r *nonceRegistry) record(nonce string, now, expiresAt time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.pruneLocked(now)
	r.issued[nonce] = expiresAt
}

func (r *nonceRegistry) consume(nonce string, now time.Time) error {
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

func (r *nonceRegistry) pruneLocked(now time.Time) {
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
