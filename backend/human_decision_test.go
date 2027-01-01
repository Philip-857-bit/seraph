package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
	"github.com/Philip-857-bit/seraph/backend/internal/permit"
	"github.com/Philip-857-bit/seraph/backend/internal/sandbox"
	"github.com/Philip-857-bit/seraph/backend/internal/store"
)

func newTestServer(t *testing.T) *server {
	t.Helper()
	policy := oracle.DefaultPolicyConfig()
	issuer, err := permit.NewIssuer(permit.IssuerConfig{Algorithm: permit.AlgorithmEd25519})
	if err != nil {
		t.Fatalf("NewIssuer: %v", err)
	}
	mem := store.NewMemoryStore()
	arena := sandbox.NewTreasuryRunner(nil, nil, nil, issuer, policy, mem)
	return &server{policy: policy, issuer: issuer, arena: arena, receipts: mem}
}

func TestHumanDecisionApproveSingleUseAndReject(t *testing.T) {
	srv := newTestServer(t)

	// Case 1: APPROVE mints single-use permit, second call returns 404.
	cleanAction := oracle.ActionRequest{
		ToolName:   "erc20_transfer",
		ActionType: "evm_tx",
		Target:     "0x1111111111111111111111111111111111111111",
		Arguments: map[string]any{
			"token":  "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238",
			"to":     "0x1111111111111111111111111111111111111111",
			"amount": "150000000",
		},
		ChainID: oracle.SepoliaChainID,
	}
	hash, _, _ := permit.ComputeActionHash(permit.ActionPayload{
		ToolName: cleanAction.ToolName, ActionType: cleanAction.ActionType, Target: cleanAction.Target,
		Arguments: cleanAction.Arguments, ChainID: cleanAction.ChainID, PolicyVersion: srv.policy.PolicyVersion,
	})
	srv.arena.Escalations().Put("rcpt_esc_1", sandbox.PendingEscalation{
		ActionReq:  cleanAction,
		ActionHash: hash,
		EvalResult: gemini.EvaluationResult{ReceiptID: "rcpt_esc_1", ActionHash: hash, PolicyVersion: srv.policy.PolicyVersion, FinalVerdict: gemini.VerdictAskHuman},
	})

	body, _ := json.Marshal(map[string]any{"receipt_id": "rcpt_esc_1", "decision": "APPROVE"})
	rec := httptest.NewRecorder()
	srv.handleHumanDecision(rec, httptest.NewRequest(http.MethodPost, "/api/arena/human-decision", bytes.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on APPROVE, got %d body=%s", rec.Code, rec.Body.String())
	}
	var res map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &res)
	if res["status"] != "approved" || res["permit"] == nil {
		t.Fatalf("expected approved with permit, got %+v", res)
	}

	// Single-use: second attempt fails with 404.
	rec2 := httptest.NewRecorder()
	srv.handleHumanDecision(rec2, httptest.NewRequest(http.MethodPost, "/api/arena/human-decision", bytes.NewReader(body)))
	if rec2.Code != http.StatusNotFound {
		t.Fatalf("expected 404 on duplicate resolve, got %d", rec2.Code)
	}

	// Case 2: REJECT updates receipt to DENY.
	srv.arena.Escalations().Put("rcpt_esc_2", sandbox.PendingEscalation{
		ActionReq:  cleanAction,
		ActionHash: hash,
		EvalResult: gemini.EvaluationResult{ReceiptID: "rcpt_esc_2", ActionHash: hash, PolicyVersion: srv.policy.PolicyVersion, FinalVerdict: gemini.VerdictAskHuman},
	})
	rejBody, _ := json.Marshal(map[string]any{"receipt_id": "rcpt_esc_2", "decision": "REJECT"})
	recRej := httptest.NewRecorder()
	srv.handleHumanDecision(recRej, httptest.NewRequest(http.MethodPost, "/api/arena/human-decision", bytes.NewReader(rejBody)))
	if recRej.Code != http.StatusOK {
		t.Fatalf("expected 200 on REJECT, got %d", recRej.Code)
	}
	saved, ok, _ := srv.receipts.Get(httptest.NewRequest(http.MethodGet, "/", nil).Context(), "rcpt_esc_2")
	if !ok || saved.FinalVerdict != gemini.VerdictDeny {
		t.Fatalf("expected saved DENY receipt, got ok=%t rec=%+v", ok, saved)
	}
}
