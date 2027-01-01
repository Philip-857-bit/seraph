package store

import (
	"context"
	"sync"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
)

// ReceiptStore abstracts audit receipt and signed permit persistence.
type ReceiptStore interface {
	Put(ctx context.Context, res gemini.EvaluationResult) error
	Get(ctx context.Context, id string) (gemini.EvaluationResult, bool, error)
	ListRecent(ctx context.Context, limit int) ([]gemini.EvaluationResult, error)
	Backend() string
	Close() error
}

// MemoryStore is a thread-safe in-memory ReceiptStore for local dev and tests.
type MemoryStore struct {
	mu    sync.RWMutex
	items map[string]gemini.EvaluationResult
	order []string
}

// NewMemoryStore creates an empty in-memory ReceiptStore.
func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		items: make(map[string]gemini.EvaluationResult),
	}
}

// Put stores or updates an evaluation receipt in memory.
func (s *MemoryStore) Put(_ context.Context, res gemini.EvaluationResult) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.items[res.ReceiptID]; !exists {
		s.order = append(s.order, res.ReceiptID)
	}
	s.items[res.ReceiptID] = res
	return nil
}

// Get retrieves a receipt by ID.
func (s *MemoryStore) Get(_ context.Context, id string) (gemini.EvaluationResult, bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	v, ok := s.items[id]
	return v, ok, nil
}

// ListRecent returns up to limit most recently stored receipts, newest first.
func (s *MemoryStore) ListRecent(_ context.Context, limit int) ([]gemini.EvaluationResult, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if limit <= 0 {
		limit = 20
	}
	out := make([]gemini.EvaluationResult, 0, min(limit, len(s.order)))
	for i := len(s.order) - 1; i >= 0 && len(out) < limit; i-- {
		if rec, ok := s.items[s.order[i]]; ok {
			out = append(out, rec)
		}
	}
	return out, nil
}

// Backend returns the store backend identifier.
func (s *MemoryStore) Backend() string { return "memory" }

// Close is a no-op for MemoryStore.
func (s *MemoryStore) Close() error { return nil }
