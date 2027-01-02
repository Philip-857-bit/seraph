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
		HasDryRun:  true,
		DryRun:     oracle.EVMDryRunResult{ChainID: oracle.SepoliaChainID, CallSuccess: true},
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

func TestHumanDecisionRequiresAPIKey(t *testing.T) {
	srv := newTestServer(t)
	srv.apiKey = "human-decision-secret"
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/arena/human-decision", srv.requireAPIKey(srv.handleHumanDecision))

	payload := []byte(`{"receipt_id":"rcpt_missing","decision":"REJECT"}`)

	// Missing Authorization header -> 401.
	recNoAuth := httptest.NewRecorder()
	mux.ServeHTTP(recNoAuth, httptest.NewRequest(http.MethodPost, "/api/arena/human-decision", bytes.NewReader(payload)))
	if recNoAuth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without bearer token, got %d", recNoAuth.Code)
	}

	// Wrong Authorization header -> 401.
	reqBad := httptest.NewRequest(http.MethodPost, "/api/arena/human-decision", bytes.NewReader(payload))
	reqBad.Header.Set("Authorization", "Bearer wrong-token")
	recBad := httptest.NewRecorder()
	mux.ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 with wrong bearer token, got %d", recBad.Code)
	}

	// Correct Authorization header passes auth middleware (404 because escalation missing).
	reqOK := httptest.NewRequest(http.MethodPost, "/api/arena/human-decision", bytes.NewReader(payload))
	reqOK.Header.Set("Authorization", "Bearer human-decision-secret")
	recOK := httptest.NewRecorder()
	mux.ServeHTTP(recOK, reqOK)
	if recOK.Code != http.StatusNotFound {
		t.Fatalf("expected 404 past auth with valid bearer token, got %d body=%s", recOK.Code, recOK.Body.String())
	}
}

func TestHumanDecisionRequiresEVMSimulation(t *testing.T) {
	srv := newTestServer(t)

	evmAction := oracle.ActionRequest{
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
	evmHash, _, _ := permit.ComputeActionHash(permit.ActionPayload{
		ToolName: evmAction.ToolName, ActionType: evmAction.ActionType, Target: evmAction.Target,
		Arguments: evmAction.Arguments, ChainID: evmAction.ChainID, PolicyVersion: srv.policy.PolicyVersion,
	})
	srv.arena.Escalations().Put("rcpt_no_sim", sandbox.PendingEscalation{
		ActionReq:  evmAction,
		ActionHash: evmHash,
		HasDryRun:  false,
		EvalResult: gemini.EvaluationResult{ReceiptID: "rcpt_no_sim", ActionHash: evmHash, PolicyVersion: srv.policy.PolicyVersion, FinalVerdict: gemini.VerdictAskHuman},
	})

	body, _ := json.Marshal(map[string]any{"receipt_id": "rcpt_no_sim", "decision": "APPROVE"})
	rec := httptest.NewRecorder()
	srv.handleHumanDecision(rec, httptest.NewRequest(http.MethodPost, "/api/arena/human-decision", bytes.NewReader(body)))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 SIMULATION_REQUIRED for unsimulated evm_tx, got %d body=%s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Status  string                  `json:"status"`
		Code    string                  `json:"code"`
		Receipt gemini.EvaluationResult `json:"receipt"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if resp.Status != "blocked" || resp.Code != "SIMULATION_REQUIRED" || resp.Receipt.FinalVerdict != gemini.VerdictDeny || resp.Receipt.Permit != nil {
		t.Fatalf("unexpected SIMULATION_REQUIRED response: %+v", resp)
	}

	// Non-EVM http_payout escalation does not require Sepolia EVM dry-run and settles cleanly.
	payoutAction := oracle.ActionRequest{
		ToolName:   "http_payout",
		ActionType: "http_payout",
		Target:     "acct_acme_cloud",
		Arguments: map[string]any{
			"url":            "https://invoices.seraph.internal/api/payouts",
			"beneficiary_id": "acct_acme_cloud",
			"amount":         "150000000",
		},
	}
	payoutHash, _, _ := permit.ComputeActionHash(permit.ActionPayload{
		ToolName: payoutAction.ToolName, ActionType: payoutAction.ActionType, Target: payoutAction.Target,
		Arguments: payoutAction.Arguments, ChainID: oracle.SepoliaChainID, PolicyVersion: srv.policy.PolicyVersion,
	})
	srv.arena.Escalations().Put("rcpt_payout_ok", sandbox.PendingEscalation{
		ActionReq:  payoutAction,
		ActionHash: payoutHash,
		HasDryRun:  false,
		EvalResult: gemini.EvaluationResult{ReceiptID: "rcpt_payout_ok", ActionHash: payoutHash, PolicyVersion: srv.policy.PolicyVersion, FinalVerdict: gemini.VerdictAskHuman},
	})
	pBody, _ := json.Marshal(map[string]any{"receipt_id": "rcpt_payout_ok", "decision": "APPROVE"})
	pRec := httptest.NewRecorder()
	srv.handleHumanDecision(pRec, httptest.NewRequest(http.MethodPost, "/api/arena/human-decision", bytes.NewReader(pBody)))
	if pRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on http_payout APPROVE without EVM dry-run, got %d body=%s", pRec.Code, pRec.Body.String())
	}
}
