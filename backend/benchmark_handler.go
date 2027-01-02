package main

import (
	"net/http"
	"os"
	"strings"
)

func resolveBenchmarkFile() string {
	if envPath := strings.TrimSpace(os.Getenv("SERAPH_BENCHMARK_FILE")); envPath != "" {
		if info, err := os.Stat(envPath); err == nil && !info.IsDir() {
			return envPath
		}
		return ""
	}
	for _, candidate := range []string{"../benchmark/results.json", "./benchmark/results.json", "/benchmark/results.json"} {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate
		}
	}
	return ""
}

func (s *server) handleBenchmarkResults(w http.ResponseWriter, _ *http.Request) {
	path := resolveBenchmarkFile()
	if path == "" {
		writeJSON(w, http.StatusNotImplemented, map[string]any{
			"error":     "benchmark results not generated yet",
			"endpoint":  "GET /api/benchmark/results",
			"milestone": "Run ./benchmark/run.sh to generate results.json",
		})
		return
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to read benchmark results"})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=60")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}

func resolveAgentDojoFile() string {
	if envPath := strings.TrimSpace(os.Getenv("SERAPH_AGENTDOJO_FILE")); envPath != "" {
		if info, err := os.Stat(envPath); err == nil && !info.IsDir() {
			return envPath
		}
		return ""
	}
	for _, candidate := range []string{"../benchmark/agentdojo_results.json", "./benchmark/agentdojo_results.json", "/benchmark/agentdojo_results.json"} {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate
		}
	}
	return ""
}

func (s *server) handleAgentDojoResults(w http.ResponseWriter, _ *http.Request) {
	path := resolveAgentDojoFile()
	if path == "" {
		writeJSON(w, http.StatusNotImplemented, map[string]any{
			"error":     "AgentDojo benchmark results not generated yet",
			"endpoint":  "GET /api/benchmark/agentdojo",
			"milestone": "Run benchmark/agentdojo/run_agentdojo_banking.py to generate agentdojo_results.json",
		})
		return
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to read AgentDojo benchmark results"})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=60")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(raw)
}
