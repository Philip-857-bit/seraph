package main

import (
	"crypto/subtle"
	"net/http"
	"strings"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
)

func (s *server) authMode() string {
	if s.apiKey != "" {
		return "bearer-enforced"
	}
	return "public-sandbox"
}

func (s *server) withSandboxModeHeader(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.apiKey == "" {
			w.Header().Set("X-Seraph-Mode", "public-sandbox")
		}
		next.ServeHTTP(w, r)
	})
}

func (s *server) requireAPIKey(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.apiKey == "" {
			next(w, r)
			return
		}
		token := parseBearerToken(r.Header.Get("Authorization"))
		if len(token) != len(s.apiKey) || subtle.ConstantTimeCompare([]byte(token), []byte(s.apiKey)) != 1 {
			w.Header().Set("WWW-Authenticate", "Bearer")
			writeJSON(w, http.StatusUnauthorized, map[string]string{
				"error": "unauthorized: valid Bearer SERAPH_API_KEY required",
			})
			return
		}
		next(w, r)
	}
}

func parseBearerToken(header string) string {
	parts := strings.Fields(strings.TrimSpace(header))
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return ""
	}
	return parts[1]
}

func maskSignature(sig string) string {
	if len(sig) > 24 {
		return sig[:12] + "..." + sig[len(sig)-8:]
	}
	if len(sig) > 8 {
		return sig[:4] + "..." + sig[len(sig)-4:]
	}
	return "***"
}

// maskReceiptsForSandbox deep-copies Permit structs before masking signatures so
// stored receipts retain full Ed25519 signatures for single-receipt Proof Drawer checks.
func maskReceiptsForSandbox(items []gemini.EvaluationResult) []gemini.EvaluationResult {
	out := make([]gemini.EvaluationResult, len(items))
	for i, rec := range items {
		if rec.Permit != nil {
			pCopy := *rec.Permit
			pCopy.Signature = maskSignature(pCopy.Signature)
			rec.Permit = &pCopy
		}
		out[i] = rec
	}
	return out
}
