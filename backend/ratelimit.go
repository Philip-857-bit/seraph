package main

import (
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"golang.org/x/time/rate"
)

type ipLimiterEntry struct {
	limiter  *rate.Limiter
	lastSeen time.Time
}

type ipRateLimiter struct {
	mu          sync.Mutex
	interval    rate.Limit
	burst       int
	entries     map[string]*ipLimiterEntry
	lastCleanup time.Time
	cloudRun    bool
}

func newIPRateLimiter(every time.Duration, burst int) *ipRateLimiter {
	return &ipRateLimiter{
		interval:    rate.Every(every),
		burst:       burst,
		entries:     make(map[string]*ipLimiterEntry),
		lastCleanup: time.Now(),
		cloudRun:    os.Getenv("K_SERVICE") != "",
	}
}

func (l *ipRateLimiter) allow(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if now.Sub(l.lastCleanup) > 5*time.Minute {
		for k, e := range l.entries {
			if now.Sub(e.lastSeen) > 10*time.Minute {
				delete(l.entries, k)
			}
		}
		l.lastCleanup = now
	}
	entry, ok := l.entries[ip]
	if !ok {
		entry = &ipLimiterEntry{limiter: rate.NewLimiter(l.interval, l.burst)}
		l.entries[ip] = entry
	}
	entry.lastSeen = now
	return entry.limiter.Allow()
}

func (l *ipRateLimiter) clientIP(r *http.Request) string {
	if l.cloudRun {
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			if first, _, ok := strings.Cut(xff, ","); ok {
				return strings.TrimSpace(first)
			}
			return xff
		}
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	return r.RemoteAddr
}

func (l *ipRateLimiter) limit(next http.HandlerFunc) http.HandlerFunc {
	disabledLocal := os.Getenv("K_SERVICE") == "" && strings.TrimSpace(os.Getenv("SERAPH_DISABLE_RATE_LIMIT")) == "1"
	return func(w http.ResponseWriter, r *http.Request) {
		if !disabledLocal && !l.allow(l.clientIP(r)) {
			w.Header().Set("Retry-After", "15")
			writeJSON(w, http.StatusTooManyRequests, map[string]string{
				"error": "rate limit exceeded; retry shortly",
			})
			return
		}
		next(w, r)
	}
}
