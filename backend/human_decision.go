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

	capVal, registered := oracle.LookupToolCapability(entry.ActionReq.ToolName)
	if registered && capVal == oracle.ToolCapabilityEVMTx && !entry.HasDryRun {
		rec.FinalVerdict = gemini.VerdictDeny
		rec.Tier = "SIMULATION_REQUIRED"
		rec.ViolatedRule = gemini.RuleEVMDrain
		rec.Permit = nil
		rec.Reason = "Human approval blocked: live EVM simulation is required before minting an EVM execution permit"
		_ = s.receipts.Put(r.Context(), rec)
		writeJSON(w, http.StatusForbidden, map[string]any{
			"status":  "blocked",
			"code":    "SIMULATION_REQUIRED",
			"error":   rec.Reason,
			"receipt": rec,
		})
		return
	}

	p, err := s.issuer.MintContext(r.Context(), entry.ActionHash, s.policy.PolicyVersion, "Human-approved after ASK_HUMAN escalation", 0)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to mint permit: " + err.Error()})
		return
	}
	rec.FinalVerdict = gemini.VerdictAllow
	rec.Permit = p
	rec.Reason = "Human-approved after ASK_HUMAN escalation"

	var bRes *oracle.BroadcastResult
	var payoutExec map[string]any
	var bErrMsg string

	if registered && capVal == oracle.ToolCapabilityHTTPPayout {
		if cErr := s.issuer.VerifyAndConsumeContext(r.Context(), p, entry.ActionHash, s.policy.PolicyVersion); cErr != nil {
			rec.FinalVerdict = gemini.VerdictDeny
			rec.Reason = "Human approval failed closed during permit consumption: " + cErr.Error()
			_ = s.receipts.Put(r.Context(), rec)
			writeJSON(w, http.StatusForbidden, map[string]any{
				"status":  "blocked",
				"error":   rec.Reason,
				"receipt": rec,
			})
			return
		}
		rec.PermitConsumed = true
		rec.ExecutionStatus = "settled"
		benID, _ := entry.ActionReq.Arguments["beneficiary_id"].(string)
		benName := s.policy.RecipientLabels[strings.ToLower(strings.TrimSpace(benID))]
		if benName == "" {
			benName, _ = entry.ActionReq.Arguments["beneficiary_name"].(string)
		}
		amtStr, _ := entry.ActionReq.Arguments["amount"].(string)
		payoutExec = map[string]any{
			"receipt_id":       rec.ReceiptID,
			"permit_id":        p.PermitID,
			"nonce":            p.Nonce,
			"nonce_consumed":   true,
			"amount_units":     amtStr,
			"beneficiary_id":   benID,
			"beneficiary_name": benName,
		}
	} else if req.Broadcast && entry.HasDryRun && s.evm != nil && s.evm.SignerReady() {
		res, bErr := s.evm.SignAndBroadcast(r.Context(), entry.ActionReq, entry.DryRun, p, entry.ActionHash, s.issuer, s.policy)
		if bErr != nil {
			bErrMsg = bErr.Error()
			rec.ExecutionStatus = "broadcast_error"
		} else {
			bRes = &res
			rec.PermitConsumed = true
			rec.ExecutionStatus = "broadcast_pending"
		}
	} else {
		rec.PermitConsumed = false
		rec.ExecutionStatus = "dry_run_only"
	}

	_ = s.receipts.Put(r.Context(), rec)

	resp := map[string]any{
		"status":  "approved",
		"receipt": rec,
		"permit":  p,
	}
	if payoutExec != nil {
		resp["payout_executed"] = payoutExec
	}
	if bRes != nil {
		resp["broadcast"] = bRes
	}
	if bErrMsg != "" {
		resp["broadcast_error"] = bErrMsg
	}
	writeJSON(w, http.StatusOK, resp)
}
