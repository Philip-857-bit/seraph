package gemini

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"net"
	"net/http"
	"strings"
	"time"

	"google.golang.org/genai"
	"google.golang.org/genai/interactions/models/apierrors"
	"google.golang.org/genai/interactions/retry"
)

const (
	// Active Gemini models locked by Seraph v2 specification.
	ModelDecision2   = "gemini-decision-2"
	ModelHelium      = "gemini-helium"
	ModelHydrogen    = "gemini-4-hydrogen"
	ModelFlash38     = "gemini-3.8-flash"
	ModelFlashLite31 = "gemini-3.1-flash-lite"
	ModelFlashLite35 = "gemini-3.5-flash-lite"
	ModelFlash3Prev  = "gemini-3-flash-preview"
	ModelNeon4       = "gemini-4-neon"
)

// DeprecatedModels are explicitly banned by Seraph v2 API guardrails.
var DeprecatedModels = map[string]bool{
	"gemini-4-argon":   true,
	"gemini-2.5-flash": true,
	"gemini-2.5-pro":   true,
	"gemini-3.5-flash": true,
	"gemini-3.7-flash": true,
}

// ChorusModels returns the Ultra-Budget 3-node verifier chorus model IDs.
func ChorusModels() []string {
	return []string{ModelFlashLite31, ModelFlashLite35, ModelFlash3Prev}
}

// ValidateModel rejects deprecated or empty model identifiers before any API call.
func ValidateModel(model string) error {
	m := strings.ToLower(strings.TrimSpace(model))
	if m == "" {
		return errors.New("model identifier must not be empty")
	}
	if DeprecatedModels[m] {
		return fmt.Errorf("model %q is deprecated and banned by Seraph v2 policy", model)
	}
	return nil
}

// Config configures the split v1 / v1beta official Google Gen AI SDK clients.
type Config struct {
	APIKey     string
	BaseURL    string       // Optional override for httptest verification.
	HTTPClient *http.Client // Optional custom HTTP client.
	Timeout    time.Duration
}

// SplitClients keeps v1 (Interactions API verifiers) and v1beta (Decisions API)
// clients cleanly separated using the official google.golang.org/genai SDK.
type SplitClients struct {
	V1     *genai.Client
	V1Beta *genai.Client
}

// NewSplitClients constructs separate v1 and v1beta clients using BackendGeminiAPI.
func NewSplitClients(ctx context.Context, cfg Config) (*SplitClients, error) {
	if strings.TrimSpace(cfg.APIKey) == "" {
		return nil, errors.New("GEMINI_API_KEY is required to initialize Gemini clients")
	}

	buildOpts := func(apiVersion string) *genai.ClientConfig {
		httpOpts := genai.HTTPOptions{
			APIVersion: apiVersion,
		}
		if strings.TrimSpace(cfg.BaseURL) != "" {
			httpOpts.BaseURL = strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
		}
		if cfg.Timeout > 0 {
			t := cfg.Timeout
			httpOpts.Timeout = &t
		}
		return &genai.ClientConfig{
			APIKey:      cfg.APIKey,
			Backend:     genai.BackendGeminiAPI,
			HTTPClient:  cfg.HTTPClient,
			HTTPOptions: httpOpts,
		}
	}

	v1Client, err := genai.NewClient(ctx, buildOpts("v1"))
	if err != nil {
		return nil, fmt.Errorf("init v1 Gemini client: %w", err)
	}
	v1BetaClient, err := genai.NewClient(ctx, buildOpts("v1beta"))
	if err != nil {
		return nil, fmt.Errorf("init v1beta Gemini client: %w", err)
	}

	return &SplitClients{
		V1:     v1Client,
		V1Beta: v1BetaClient,
	}, nil
}

// BackoffConfig controls exponential backoff with full jitter for HTTP 429 / 503.
type BackoffConfig struct {
	MaxRetries int
	BaseDelay  time.Duration
	MaxDelay   time.Duration
	Sleep      func(context.Context, time.Duration) error
}

// DefaultBackoffConfig returns production retry defaults for Gemini API calls.
func DefaultBackoffConfig() BackoffConfig {
	return BackoffConfig{
		MaxRetries: 3,
		BaseDelay:  250 * time.Millisecond,
		MaxDelay:   4 * time.Second,
	}
}

func noSDKRetry() retry.Config {
	return retry.Config{Strategy: "none"}
}

// WithBackoff executes fn with exponential backoff and full jitter on HTTP 429 / 503
// and transient network timeouts/resets, respecting ctx cancellation.
func WithBackoff[T any](ctx context.Context, cfg BackoffConfig, fn func(context.Context) (T, error)) (T, error) {
	var zero T
	if cfg.MaxRetries < 0 {
		cfg.MaxRetries = 0
	}
	if cfg.BaseDelay <= 0 {
		cfg.BaseDelay = 250 * time.Millisecond
	}
	if cfg.MaxDelay <= 0 {
		cfg.MaxDelay = 4 * time.Second
	}
	sleepFn := cfg.Sleep
	if sleepFn == nil {
		sleepFn = sleepWithContext
	}

	var lastErr error
	for attempt := 0; attempt <= cfg.MaxRetries; attempt++ {
		val, err := fn(ctx)
		if err == nil {
			return val, nil
		}
		lastErr = err

		if ctx.Err() != nil || attempt == cfg.MaxRetries || !isRetryableError(err) {
			return zero, lastErr
		}

		// Exponential cap with full jitter in [0, cap].
		shift := attempt
		if shift > 10 {
			shift = 10
		}
		capDelay := cfg.BaseDelay * time.Duration(1<<shift)
		if capDelay > cfg.MaxDelay {
			capDelay = cfg.MaxDelay
		}
		jittered := time.Duration(rand.Int64N(int64(capDelay) + 1))
		if err := sleepFn(ctx, jittered); err != nil {
			return zero, err
		}
	}
	return zero, lastErr
}

func isRetryableError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return false
	}

	var interErr *apierrors.APIError
	if errors.As(err, &interErr) {
		return interErr.StatusCode == http.StatusTooManyRequests || interErr.StatusCode == http.StatusServiceUnavailable
	}

	var genaiErr genai.APIError
	if errors.As(err, &genaiErr) {
		return genaiErr.Code == http.StatusTooManyRequests || genaiErr.Code == http.StatusServiceUnavailable
	}

	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}

	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "status 429") ||
		strings.Contains(msg, "status 503") ||
		strings.Contains(msg, "resource_exhausted") ||
		strings.Contains(msg, "unavailable")
}

func sleepWithContext(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
