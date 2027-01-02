package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"cloud.google.com/go/firestore"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/Philip-857-bit/seraph/backend/internal/permit"
)

const permitNoncesCollection = "permit_nonces"

var _ permit.NonceStore = (*FirestoreNonceStore)(nil)

// FirestoreNonceStore persists single-use permit nonces with atomic Cloud Firestore transactions.
type FirestoreNonceStore struct {
	client *firestore.Client
}

// NewNonceStore returns a FirestoreNonceStore sharing this FirestoreStore's underlying gRPC client.
func (s *FirestoreStore) NewNonceStore() *FirestoreNonceStore {
	return &FirestoreNonceStore{client: s.client}
}

// Backend returns the store backend identifier.
func (s *FirestoreNonceStore) Backend() string { return "firestore" }

// Record creates an issued nonce document; fails closed if creation fails or the nonce already exists.
func (s *FirestoreNonceStore) Record(ctx context.Context, nonce string, now, expiresAt time.Time) error {
	nonce = strings.TrimSpace(nonce)
	if nonce == "" {
		return errors.New("nonce must not be empty")
	}
	_, err := s.client.Collection(permitNoncesCollection).Doc(nonce).Create(ctx, map[string]any{
		"status":          "issued",
		"issued_at_unix":  now.UTC().Unix(),
		"expires_at_unix": expiresAt.UTC().Unix(),
	})
	if err != nil {
		return fmt.Errorf("create firestore nonce %s: %w", nonce, err)
	}
	return nil
}

// Consume atomically validates and transitions an issued nonce to consumed inside a Firestore transaction.
func (s *FirestoreNonceStore) Consume(ctx context.Context, nonce string, now time.Time) error {
	nonce = strings.TrimSpace(nonce)
	if nonce == "" {
		return permit.ErrUnknownNonce
	}
	docRef := s.client.Collection(permitNoncesCollection).Doc(nonce)
	nowUnix := now.UTC().Unix()
	return s.client.RunTransaction(ctx, func(_ context.Context, tx *firestore.Transaction) error {
		snap, err := tx.Get(docRef)
		if err != nil {
			if status.Code(err) == codes.NotFound {
				return permit.ErrUnknownNonce
			}
			return fmt.Errorf("read firestore nonce %s: %w", nonce, err)
		}
		data := snap.Data()
		statusStr, _ := data["status"].(string)
		switch statusStr {
		case "consumed":
			return permit.ErrNonceReplayed
		case "issued":
		default:
			return permit.ErrUnknownNonce
		}

		if expiresAt := extractInt64(data["expires_at_unix"]); expiresAt > 0 && nowUnix > expiresAt {
			return permit.ErrPermitExpired
		}

		return tx.Update(docRef, []firestore.Update{
			{Path: "status", Value: "consumed"},
			{Path: "consumed_at_unix", Value: nowUnix},
		})
	})
}

func extractInt64(v any) int64 {
	switch n := v.(type) {
	case int64:
		return n
	case int:
		return int64(n)
	case float64:
		return int64(n)
	default:
		return 0
	}
}
