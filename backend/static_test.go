package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
)

func TestStaticHandlerServingAndFallback(t *testing.T) {
	dir := t.TempDir()
	assetsDir := filepath.Join(dir, "assets")
	if err := os.MkdirAll(assetsDir, 0o755); err != nil {
		t.Fatalf("mkdir assets: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html><html><body>Seraph SPA</body></html>"), 0o644); err != nil {
		t.Fatalf("write index.html: %v", err)
	}
	if err := os.WriteFile(filepath.Join(assetsDir, "app.js"), []byte("console.log('ok');"), 0o644); err != nil {
		t.Fatalf("write app.js: %v", err)
	}

	t.Setenv("SERAPH_STATIC_DIR", dir)
	srv := &server{policy: oracle.DefaultPolicyConfig()}
	h := srv.staticHandler()

	// Asset returns 200 with immutable cache header.
	assetRec := httptest.NewRecorder()
	h.ServeHTTP(assetRec, httptest.NewRequest(http.MethodGet, "/assets/app.js", nil))
	if assetRec.Code != http.StatusOK || !strings.Contains(assetRec.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("unexpected asset response: code=%d cache=%q", assetRec.Code, assetRec.Header().Get("Cache-Control"))
	}

	// SPA client route falls back to index.html.
	spaRec := httptest.NewRecorder()
	h.ServeHTTP(spaRec, httptest.NewRequest(http.MethodGet, "/benchmarks", nil))
	if spaRec.Code != http.StatusOK || !strings.Contains(spaRec.Body.String(), "Seraph SPA") {
		t.Fatalf("unexpected SPA fallback response: code=%d body=%q", spaRec.Code, spaRec.Body.String())
	}

	// Unknown API route returns JSON 404 rather than index.html.
	apiRec := httptest.NewRecorder()
	h.ServeHTTP(apiRec, httptest.NewRequest(http.MethodGet, "/api/unknown", nil))
	if apiRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown API route, got %d", apiRec.Code)
	}
	var payload map[string]string
	if err := json.Unmarshal(apiRec.Body.Bytes(), &payload); err != nil || payload["error"] == "" {
		t.Fatalf("expected JSON error body for unknown API route, got %q", apiRec.Body.String())
	}
}
