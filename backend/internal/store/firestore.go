package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"cloud.google.com/go/firestore"
	"google.golang.org/api/iterator"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
)

const (
	receiptsCollection = "receipts"
	permitsCollection  = "permits"
)

// FirestoreStore persists audit receipts and issued execution permits in Cloud Firestore.
type FirestoreStore struct {
	client     *firestore.Client
	projectID  string
	databaseID string
}

// NewFirestoreStore connects to a named Cloud Firestore database using ADC.
// Project and database IDs are always supplied via environment/config, never hardcoded.
func NewFirestoreStore(ctx context.Context, projectID, databaseID string) (*FirestoreStore, error) {
	projectID = strings.TrimSpace(projectID)
	databaseID = strings.TrimSpace(databaseID)
	if projectID == "" {
		return nil, errors.New("GCP_PROJECT_ID is required for FirestoreStore")
	}
	if databaseID == "" {
		return nil, errors.New("FIRESTORE_DATABASE_ID is required for FirestoreStore")
	}

	client, err := firestore.NewClientWithDatabase(ctx, projectID, databaseID)
	if err != nil {
		return nil, fmt.Errorf("connect firestore database %q: %w", databaseID, err)
	}
	return &FirestoreStore{
		client:     client,
		projectID:  projectID,
		databaseID: databaseID,
	}, nil
}

// Put writes the audit receipt document and, when minted, its signed ExecutionPermit.
func (s *FirestoreStore) Put(ctx context.Context, res gemini.EvaluationResult) error {
	if strings.TrimSpace(res.ReceiptID) == "" {
		return errors.New("receipt_id must not be empty")
	}
	doc, err := toFirestoreMap(res)
	if err != nil {
		return fmt.Errorf("encode receipt: %w", err)
	}
	doc["created_at_unix"] = res.Timestamp.UTC().UnixNano()

	if _, err := s.client.Collection(receiptsCollection).Doc(res.ReceiptID).Set(ctx, doc); err != nil {
		return fmt.Errorf("write firestore receipt %s: %w", res.ReceiptID, err)
	}

	if res.Permit != nil && res.Permit.PermitID != "" {
		permitDoc, err := toFirestoreMap(res.Permit)
		if err != nil {
			return fmt.Errorf("encode permit: %w", err)
		}
		permitDoc["receipt_id"] = res.ReceiptID
		permitDoc["created_at_unix"] = res.Permit.IssuedAt.UTC().UnixNano()
		if _, err := s.client.Collection(permitsCollection).Doc(res.Permit.PermitID).Set(ctx, permitDoc); err != nil {
			return fmt.Errorf("write firestore permit %s: %w", res.Permit.PermitID, err)
		}
	}
	return nil
}

// Get fetches an audit receipt document by ID.
func (s *FirestoreStore) Get(ctx context.Context, id string) (gemini.EvaluationResult, bool, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return gemini.EvaluationResult{}, false, nil
	}
	snap, err := s.client.Collection(receiptsCollection).Doc(id).Get(ctx)
	if err != nil {
		if status.Code(err) == codes.NotFound {
			return gemini.EvaluationResult{}, false, nil
		}
		return gemini.EvaluationResult{}, false, fmt.Errorf("get firestore receipt %s: %w", id, err)
	}
	rec, err := fromFirestoreMap(snap.Data())
	if err != nil {
		return gemini.EvaluationResult{}, false, fmt.Errorf("decode receipt %s: %w", id, err)
	}
	return rec, true, nil
}

// ListRecent returns up to limit most recently stored receipts, newest first.
func (s *FirestoreStore) ListRecent(ctx context.Context, limit int) ([]gemini.EvaluationResult, error) {
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	iter := s.client.Collection(receiptsCollection).
		OrderBy("created_at_unix", firestore.Desc).
		Limit(limit).
		Documents(ctx)
	defer iter.Stop()

	var out []gemini.EvaluationResult
	for {
		snap, err := iter.Next()
		if errors.Is(err, iterator.Done) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("list firestore receipts: %w", err)
		}
		rec, err := fromFirestoreMap(snap.Data())
		if err != nil {
			continue
		}
		out = append(out, rec)
	}
	return out, nil
}

// Backend returns the store backend identifier.
func (s *FirestoreStore) Backend() string { return "firestore" }

// Close closes the underlying Firestore gRPC client.
func (s *FirestoreStore) Close() error { return s.client.Close() }

func toFirestoreMap(v any) (map[string]any, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, err
	}
	return m, nil
}

func fromFirestoreMap(m map[string]any) (gemini.EvaluationResult, error) {
	delete(m, "created_at_unix")
	raw, err := json.Marshal(m)
	if err != nil {
		return gemini.EvaluationResult{}, err
	}
	var rec gemini.EvaluationResult
	if err := json.Unmarshal(raw, &rec); err != nil {
		return gemini.EvaluationResult{}, err
	}
	return rec, nil
}
