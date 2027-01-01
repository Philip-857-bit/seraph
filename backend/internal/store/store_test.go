package store

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
)

func TestMemoryStoreCRUDAndConcurrency(t *testing.T) {
	ctx := context.Background()
	s := NewMemoryStore()

	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		i := i
		wg.Add(1)
		go func() {
			defer wg.Done()
			_ = s.Put(ctx, gemini.EvaluationResult{
				ReceiptID:    fmt.Sprintf("rcpt_%02d", i),
				Timestamp:    time.Now().UTC(),
				FinalVerdict: gemini.VerdictAllow,
			})
		}()
	}
	wg.Wait()

	rec, ok, err := s.Get(ctx, "rcpt_05")
	if err != nil || !ok || rec.ReceiptID != "rcpt_05" {
		t.Fatalf("expected rcpt_05, got ok=%t err=%v rec=%+v", ok, err, rec)
	}
	_, ok, err = s.Get(ctx, "missing")
	if err != nil || ok {
		t.Fatalf("expected missing receipt not found, got ok=%t err=%v", ok, err)
	}

	recent, err := s.ListRecent(ctx, 5)
	if err != nil || len(recent) != 5 {
		t.Fatalf("expected 5 recent receipts, got len=%d err=%v", len(recent), err)
	}
	if s.Backend() != "memory" {
		t.Fatalf("expected backend=memory, got %s", s.Backend())
	}
}

func TestNewFirestoreStoreValidation(t *testing.T) {
	if _, err := NewFirestoreStore(context.Background(), "", "seraph-db"); err == nil {
		t.Fatalf("expected error when projectID is empty")
	}
	if _, err := NewFirestoreStore(context.Background(), "proj", ""); err == nil {
		t.Fatalf("expected error when databaseID is empty")
	}
}
