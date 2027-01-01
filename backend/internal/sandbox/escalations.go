package sandbox

import (
	"sync"
	"time"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
)

const DefaultEscalationTTL = 3 * time.Minute

// PendingEscalation holds the server-side state required to resolve an ASK_HUMAN decision once.
type PendingEscalation struct {
	ActionReq  oracle.ActionRequest
	ActionHash string
	DryRun     oracle.EVMDryRunResult
	HasDryRun  bool
	EvalResult gemini.EvaluationResult
	ExpiresAt  time.Time
}

// EscalationStore stores short-lived, single-use ASK_HUMAN escalations keyed by receipt_id.
type EscalationStore struct {
	mu      sync.Mutex
	ttl     time.Duration
	entries map[string]PendingEscalation
	now     func() time.Time
}

// NewEscalationStore creates a thread-safe escalation store with a 3-minute default TTL.
func NewEscalationStore(ttl time.Duration) *EscalationStore {
	if ttl <= 0 {
		ttl = DefaultEscalationTTL
	}
	return &EscalationStore{
		ttl:     ttl,
		entries: make(map[string]PendingEscalation),
		now:     time.Now,
	}
}

// Put registers a pending human escalation and lazily evicts expired records.
func (s *EscalationStore) Put(receiptID string, entry PendingEscalation) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.evictExpiredLocked(now)
	if entry.ExpiresAt.IsZero() {
		entry.ExpiresAt = now.Add(s.ttl)
	}
	s.entries[receiptID] = entry
}

// Take atomically removes and returns an unexpired pending escalation (single-use).
func (s *EscalationStore) Take(receiptID string) (PendingEscalation, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.evictExpiredLocked(now)
	entry, ok := s.entries[receiptID]
	if !ok {
		return PendingEscalation{}, false
	}
	delete(s.entries, receiptID)
	if now.After(entry.ExpiresAt) {
		return PendingEscalation{}, false
	}
	return entry, true
}

func (s *EscalationStore) evictExpiredLocked(now time.Time) {
	for id, e := range s.entries {
		if now.After(e.ExpiresAt) {
			delete(s.entries, id)
		}
	}
}
