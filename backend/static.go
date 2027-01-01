package main

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// resolveStaticDir returns the built SPA directory from SERAPH_STATIC_DIR or default paths.
func resolveStaticDir() string {
	if envDir := strings.TrimSpace(os.Getenv("SERAPH_STATIC_DIR")); envDir != "" {
		if hasIndexHTML(envDir) {
			return envDir
		}
		return ""
	}
	for _, candidate := range []string{"../frontend/dist", "./static"} {
		if hasIndexHTML(candidate) {
			return candidate
		}
	}
	return ""
}

func hasIndexHTML(dir string) bool {
	info, err := os.Stat(filepath.Join(dir, "index.html"))
	return err == nil && !info.IsDir()
}

func (s *server) staticHandler() http.Handler {
	staticDir := resolveStaticDir()
	var fileServer http.Handler
	if staticDir != "" {
		fileServer = http.FileServer(http.Dir(staticDir))
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "api endpoint not found"})
			return
		}
		if staticDir == "" {
			writeJSON(w, http.StatusOK, map[string]any{
				"service":        "seraph-gateway",
				"status":         "ok",
				"policy_version": s.policy.PolicyVersion,
				"ui_built":       false,
			})
			return
		}

		cleanPath := filepath.Clean(strings.TrimPrefix(r.URL.Path, "/"))
		if cleanPath != "." && !strings.HasPrefix(cleanPath, "..") {
			target := filepath.Join(staticDir, cleanPath)
			if info, err := os.Stat(target); err == nil && !info.IsDir() {
				if strings.HasPrefix(r.URL.Path, "/assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				fileServer.ServeHTTP(w, r)
				return
			}
		}

		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, filepath.Join(staticDir, "index.html"))
	})
}
