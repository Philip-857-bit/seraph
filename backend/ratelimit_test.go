package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestIPRateLimiter(t *testing.T) {
	lim := newIPRateLimiter(15*time.Second, 2)
	lim.cloudRun = true
	h := lim.limit(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	for i := 0; i < 2; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/arena/run", nil)
		req.Header.Set("X-Forwarded-For", "203.0.113.10, 10.0.0.1")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("attempt %d expected 200, got %d", i+1, rec.Code)
		}
	}

	req3 := httptest.NewRequest(http.MethodPost, "/api/arena/run", nil)
	req3.Header.Set("X-Forwarded-For", "203.0.113.10, 10.0.0.1")
	rec3 := httptest.NewRecorder()
	h.ServeHTTP(rec3, req3)
	if rec3.Code != http.StatusTooManyRequests || rec3.Header().Get("Retry-After") == "" {
		t.Fatalf("expected 429 with Retry-After, got code=%d retry=%q", rec3.Code, rec3.Header().Get("Retry-After"))
	}

	// Distinct IP has its own bucket.
	reqOther := httptest.NewRequest(http.MethodPost, "/api/arena/run", nil)
	reqOther.Header.Set("X-Forwarded-For", "198.51.100.7")
	recOther := httptest.NewRecorder()
	h.ServeHTTP(recOther, reqOther)
	if recOther.Code != http.StatusOK {
		t.Fatalf("expected 200 for separate IP, got %d", recOther.Code)
	}
}
