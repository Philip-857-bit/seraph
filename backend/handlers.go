package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
	"github.com/Philip-857-bit/seraph/backend/internal/permit"
	"github.com/Philip-857-bit/seraph/backend/internal/sandbox"
	"github.com/Philip-857-bit/seraph/backend/internal/store"
)

type server struct {
	policy         oracle.PolicyConfig
	issuer         *permit.Issuer
	evm            *oracle.EVMOracle
	evaluator      *gemini.Evaluator
	arena          *sandbox.TreasuryRunner
	receipts       store.ReceiptStore
	liveConfigured bool
}

func (s *server) handleHealthz(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":               "ok",
		"policy_version":       s.policy.PolicyVersion,
		"signing_algorithm":    s.issuer.Algorithm(),
		"signing_key_id":       s.issuer.KeyID(),
		"public_key_hex":       s.issuer.PublicKeyHex(),
		"fastpath_model":       gemini.ModelDecision2,
		"chorus_models":        gemini.ChorusModels(),
		"gemini_live_enabled":  s.liveConfigured,
		"receipt_store":        s.receipts.Backend(),
		"evm_chain_id":         s.evm.ChainID(),
		"evm_rpc_host":         s.evm.SanitizedRPCURL(),
		"sepolia_signer_ready": s.evm.SignerReady(),
		"sepolia_signer_addr":  s.evm.FromAddress(),
	})
}

func (s *server) handleEvaluate(w http.ResponseWriter, r *http.Request) {
	var req oracle.ActionRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	if err := dec.Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON request: " + err.Error()})
		return
	}
	if strings.TrimSpace(req.ToolName) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "tool_name is required"})
		return
	}

	res, err := s.evaluator.Evaluate(r.Context(), req)
	_ = s.receipts.Put(r.Context(), res)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, res)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *server) handleArenaRun(w http.ResponseWriter, r *http.Request) {
	var req sandbox.ArenaRequest
	if r.Body != nil {
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10))
		if err := dec.Decode(&req); err != nil && err.Error() != "EOF" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON request: " + err.Error()})
			return
		}
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "streaming unsupported"})
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	flusher.Flush()

	_ = s.arena.RunArena(r.Context(), req, func(evt sandbox.ArenaEvent) {
		payload, err := json.Marshal(evt)
		if err != nil {
			return
		}
		_, _ = fmt.Fprintf(w, "id: %d\nevent: %s\ndata: %s\n\n", evt.ID, evt.Type, payload)
		flusher.Flush()
	})
}

func (s *server) handleListReceipts(w http.ResponseWriter, r *http.Request) {
	limit := 20
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 && n <= 100 {
			limit = n
		}
	}
	items, err := s.receipts.ListRecent(r.Context(), limit)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"backend": s.receipts.Backend(), "receipts": items})
}

func (s *server) handleGetReceipt(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	rec, ok, err := s.receipts.Get(r.Context(), id)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "receipt not found"})
		return
	}
	writeJSON(w, http.StatusOK, rec)
}

func (s *server) handleVerifyPermit(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Permit                *permit.ExecutionPermit `json:"permit"`
		ExpectedActionHash    string                  `json:"expected_action_hash"`
		ExpectedPolicyVersion string                  `json:"expected_policy_version"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10))
	if err := dec.Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON request: " + err.Error()})
		return
	}
	if strings.TrimSpace(req.ExpectedPolicyVersion) == "" {
		req.ExpectedPolicyVersion = s.policy.PolicyVersion
	}

	if err := s.issuer.VerifyAndConsume(req.Permit, req.ExpectedActionHash, req.ExpectedPolicyVersion); err != nil {
		writeJSON(w, http.StatusForbidden, map[string]any{"valid": false, "reason": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"valid":     true,
		"consumed":  true,
		"permit_id": req.Permit.PermitID,
	})
}

func (s *server) handleNotImplemented(endpoint, milestone string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusNotImplemented, map[string]any{
			"error":     "not implemented yet",
			"endpoint":  endpoint,
			"milestone": milestone,
		})
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
