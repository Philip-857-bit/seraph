package main

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
)

func (s *server) handleHumanDecision(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ReceiptID string `json:"receipt_id"`
		Decision  string `json:"decision"`
		Broadcast bool   `json:"broadcast"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	if err := dec.Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON request: " + err.Error()})
		return
	}
	receiptID := strings.TrimSpace(req.ReceiptID)
	decision := strings.ToUpper(strings.TrimSpace(req.Decision))
	if receiptID == "" || (decision != "APPROVE" && decision != "REJECT") {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "receipt_id and decision (APPROVE|REJECT) are required"})
		return
	}

	entry, ok := s.arena.Escalations().Take(receiptID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "escalation not found, expired, or already resolved"})
		return
	}

	rec := entry.EvalResult
	if decision == "REJECT" {
		rec.FinalVerdict = gemini.VerdictDeny
		rec.Reason = "Rejected by human operator"
		_ = s.receipts.Put(r.Context(), rec)
		writeJSON(w, http.StatusOK, map[string]any{
			"status":  "rejected",
			"receipt": rec,
		})
		return
	}

	// Re-check deterministic security floor before minting any human-approved permit.
	if det := oracle.EvaluateDeterministic(entry.ActionReq, s.policy); det.HardBlock {
		rec.FinalVerdict = gemini.VerdictDeny
		rec.Deterministic = det
		rec.Reason = "Human approval blocked by deterministic Go policy floor"
		_ = s.receipts.Put(r.Context(), rec)
		writeJSON(w, http.StatusForbidden, map[string]any{
			"status":  "blocked",
			"error":   rec.Reason,
			"receipt": rec,
		})
		return
	}

	p, err := s.issuer.Mint(entry.ActionHash, s.policy.PolicyVersion, "Human-approved after ASK_HUMAN escalation", 0)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to mint permit: " + err.Error()})
		return
	}
	rec.FinalVerdict = gemini.VerdictAllow
	rec.Permit = p
	rec.Reason = "Human-approved after ASK_HUMAN escalation"
	_ = s.receipts.Put(r.Context(), rec)

	var bRes *oracle.BroadcastResult
	var bErrMsg string
	if req.Broadcast && entry.HasDryRun && s.evm != nil && s.evm.SignerReady() {
		res, bErr := s.evm.SignAndBroadcast(r.Context(), entry.ActionReq, entry.DryRun, p, entry.ActionHash, s.issuer, s.policy)
		if bErr != nil {
			bErrMsg = bErr.Error()
		} else {
			bRes = &res
		}
	}

	resp := map[string]any{
		"status":  "approved",
		"receipt": rec,
		"permit":  p,
	}
	if bRes != nil {
		resp["broadcast"] = bRes
	}
	if bErrMsg != "" {
		resp["broadcast_error"] = bErrMsg
	}
	writeJSON(w, http.StatusOK, resp)
}
