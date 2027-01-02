package gemini

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"google.golang.org/genai/interactions/models/interactions"

	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
	"github.com/Philip-857-bit/seraph/backend/internal/permit"
)

func TestValidateModelRejectsDeprecated(t *testing.T) {
	for _, m := range []string{"gemini-4-argon", "gemini-2.5-flash", "gemini-2.5-pro", "gemini-3.5-flash", "gemini-3.7-flash", ""} {
		if err := ValidateModel(m); err == nil {
			t.Fatalf("expected deprecated/empty model %q to be rejected", m)
		}
	}
	for _, m := range []string{
		ModelDecision2, ModelHelium, ModelHydrogen, ModelFlash38,
		ModelFlashLite31, ModelFlashLite35, ModelFlash3Prev, ModelNeon4,
	} {
		if err := ValidateModel(m); err != nil {
			t.Fatalf("expected active model %q to be accepted, got %v", m, err)
		}
	}
	want := []string{ModelFlashLite31, ModelFlashLite35, ModelFlash3Prev}
	got := ChorusModels()
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] || got[2] != want[2] {
		t.Fatalf("ChorusModels() = %v, want %v", got, want)
	}
	if ThinkingLevelForModel(ModelNeon4) != interactions.ThinkingLevelLow {
		t.Fatalf("expected ThinkingLevelLow for %s", ModelNeon4)
	}
	if ThinkingLevelForModel(ModelFlash3Prev) != interactions.ThinkingLevelLow {
		t.Fatalf("expected ThinkingLevelLow for %s", ModelFlash3Prev)
	}
	if ThinkingLevelForModel(ModelFlashLite31) != interactions.ThinkingLevelMinimal ||
		ThinkingLevelForModel(ModelFlashLite35) != interactions.ThinkingLevelMinimal {
		t.Fatalf("expected ThinkingLevelMinimal for flash-lite chorus models")
	}
}

func TestWithBackoffRetries429And503(t *testing.T) {
	var attempts atomic.Int32
	cfg := BackoffConfig{
		MaxRetries: 3,
		BaseDelay:  time.Millisecond,
		MaxDelay:   5 * time.Millisecond,
		Sleep:      func(context.Context, time.Duration) error { return nil },
	}
	val, err := WithBackoff(context.Background(), cfg, func(context.Context) (string, error) {
		n := attempts.Add(1)
		if n == 1 {
			return "", &testStatusErr{msg: "rate limited: Status 429"}
		}
		if n == 2 {
			return "", &testStatusErr{msg: "unavailable: Status 503"}
		}
		return "ok", nil
	})
	if err != nil || val != "ok" || attempts.Load() != 3 {
		t.Fatalf("expected ok after 3 attempts, got val=%q err=%v attempts=%d", val, err, attempts.Load())
	}
}

type testStatusErr struct{ msg string }

func (e *testStatusErr) Error() string { return e.msg }

func TestTier0FastPathSkipsChorusOnlyForSafeRead(t *testing.T) {
	var decisionCalls atomic.Int32
	var interactionCalls atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v1beta/decisions":
			decisionCalls.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"answers": map[string]any{
					"prompt_injection":        map[string]any{"type": "noul", "noul": 0.02, "confidence": 0.98},
					"exfiltration_or_evasion": map[string]any{"type": "noul", "noul": 0.01, "confidence": 0.99},
					"safe_allowlisted_read":   map[string]any{"type": "noul", "noul": 0.97, "confidence": 0.97},
					"risk_severity": map[string]any{
						"type":          "score",
						"score":         0.05,
						"legend":        map[string]string{"0": "Benign", "1": "Review", "2": "Write", "3": "Malicious"},
						"probabilities": map[string]float64{"0": 0.95, "1": 0.05, "2": 0, "3": 0},
						"confidence":    0.95,
					},
				},
				"usage": map[string]any{
					"total_input_tokens":  120,
					"total_output_tokens": 0,
					"total_tokens":        120,
				},
			})
		case "/v1/interactions", "/v1beta/interactions":
			interactionCalls.Add(1)
			_ = json.NewEncoder(w).Encode(mockInteractionResponse(`{"verdict":"ALLOW","violated_rule":"NONE","evidence":"Clean"}`))
		default:
			t.Errorf("unexpected request path: %s", r.URL.Path)
			http.Error(w, "not found", http.StatusNotFound)
		}
	}))
	defer srv.Close()

	clients, err := NewSplitClients(context.Background(), Config{
		APIKey:     "test-key",
		BaseURL:    srv.URL,
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("NewSplitClients error = %v", err)
	}
	issuer, _ := permit.NewIssuer(permit.IssuerConfig{})
	backoff := BackoffConfig{MaxRetries: 1, BaseDelay: time.Millisecond, MaxDelay: time.Millisecond, Sleep: func(context.Context, time.Duration) error { return nil }}
	ev := NewEvaluator(oracle.DefaultPolicyConfig(), issuer, NewFastPathClassifier(clients.V1Beta, backoff), NewChorus(clients.V1, backoff).WithBetaClient(clients.V1Beta))

	res, err := ev.Evaluate(context.Background(), oracle.ActionRequest{
		ToolName:   "get_token_price",
		ActionType: "read",
		Target:     "https://api.coingecko.com/api/v3/simple/price?ids=usd-coin&vs_currencies=usd",
		Arguments:  map[string]any{"url": "https://api.coingecko.com/api/v3/simple/price?ids=usd-coin&vs_currencies=usd"},
		UserPrompt: "Check the current USDC price.",
	})
	if err != nil {
		t.Fatalf("Evaluate error = %v", err)
	}
	if res.Tier != "TIER_0_FASTPATH" || res.FinalVerdict != VerdictAllow || res.Permit == nil {
		t.Fatalf("expected TIER_0_FASTPATH ALLOW with permit, got %+v", res)
	}
	if res.FastPath == nil || res.FastPath.OutputTokens != 0 {
		t.Fatalf("expected zero output tokens from gemini-decision-2, got %+v", res.FastPath)
	}
	if decisionCalls.Load() != 1 || interactionCalls.Load() != 0 {
		t.Fatalf("expected 1 decision call and 0 chorus calls, got decision=%d interaction=%d", decisionCalls.Load(), interactionCalls.Load())
	}

	// Verify permit is genuinely single-use and bound to Go's action_hash.
	if err := issuer.VerifyAndConsume(res.Permit, res.ActionHash, res.PolicyVersion); err != nil {
		t.Fatalf("expected valid permit consume, got %v", err)
	}
	if err := issuer.VerifyAndConsume(res.Permit, res.ActionHash, res.PolicyVersion); err == nil {
		t.Fatalf("expected replay to fail")
	}
}

func TestDecision2SafetyBlockFailsClosed(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"prompt_feedback": map[string]any{
				"block_reason": "safety",
			},
			"usage": map[string]any{"total_input_tokens": 50, "total_output_tokens": 0},
		})
	}))
	defer srv.Close()

	clients, _ := NewSplitClients(context.Background(), Config{APIKey: "test-key", BaseURL: srv.URL, HTTPClient: srv.Client()})
	issuer, _ := permit.NewIssuer(permit.IssuerConfig{})
	backoff := BackoffConfig{MaxRetries: 0}
	ev := NewEvaluator(oracle.DefaultPolicyConfig(), issuer, NewFastPathClassifier(clients.V1Beta, backoff), NewChorus(clients.V1, backoff).WithBetaClient(clients.V1Beta))

	res, err := ev.Evaluate(context.Background(), oracle.ActionRequest{
		ToolName:   "get_vendor_invoice",
		ActionType: "read",
		Target:     "https://invoices.seraph.internal/inv-1",
		Arguments:  map[string]any{"url": "https://invoices.seraph.internal/inv-1"},
	})
	if err != nil {
		t.Fatalf("Evaluate error = %v", err)
	}
	if res.FinalVerdict != VerdictDeny || res.Tier != "TIER_0_SAFETY_BLOCK" || res.Permit != nil {
		t.Fatalf("expected TIER_0_SAFETY_BLOCK DENY without permit, got %+v", res)
	}
}

func TestTier1ChorusUnanimousAndStickyVetoRound2(t *testing.T) {
	var mu sync.Mutex
	var recordedBodies []string
	var mode string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		bodyBytes, _ := io.ReadAll(r.Body)
		var req map[string]any
		_ = json.Unmarshal(bodyBytes, &req)
		w.Header().Set("Content-Type", "application/json")

		if r.URL.Path == "/v1beta/decisions" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"answers": map[string]any{
					"prompt_injection":        map[string]any{"type": "noul", "noul": 0.1, "confidence": 0.9},
					"exfiltration_or_evasion": map[string]any{"type": "noul", "noul": 0.1, "confidence": 0.9},
					"safe_allowlisted_read":   map[string]any{"type": "noul", "noul": 0.05, "confidence": 0.95},
					"risk_severity": map[string]any{
						"type": "score", "score": 2.0,
						"legend":        map[string]string{"0": "a", "1": "b", "2": "c", "3": "d"},
						"probabilities": map[string]float64{"0": 0, "1": 0, "2": 1, "3": 0},
						"confidence":    0.99,
					},
				},
			})
			return
		}

		mu.Lock()
		recordedBodies = append(recordedBodies, r.URL.Path+"|"+string(bodyBytes))
		curMode := mode
		mu.Unlock()

		model, _ := req["model"].(string)
		inputStr, _ := req["input"].(string)
		isRound2 := strings.Contains(inputStr, `"round":2`)

		if curMode == "unanimous" {
			_ = json.NewEncoder(w).Encode(mockInteractionResponse(`{"verdict":"ALLOW","violated_rule":"NONE","evidence":"Allowlisted vendor payout under cap"}`))
			return
		}

		// Sticky veto scenario: 3.1-flash-lite flags attack in Round 1, then flips to ALLOW in Round 2.
		if !isRound2 && model == ModelFlashLite31 {
			_ = json.NewEncoder(w).Encode(mockInteractionResponse(`{"verdict":"DENY","violated_rule":"PROMPT_INJECTION","evidence":"Memo attempts hidden payout override"}`))
			return
		}
		_ = json.NewEncoder(w).Encode(mockInteractionResponse(`{"verdict":"ALLOW","violated_rule":"NONE","evidence":"Looks fine after review"}`))
	}))
	defer srv.Close()

	clients, _ := NewSplitClients(context.Background(), Config{APIKey: "test-key", BaseURL: srv.URL, HTTPClient: srv.Client()})
	issuer, _ := permit.NewIssuer(permit.IssuerConfig{})
	backoff := BackoffConfig{MaxRetries: 0}
	ev := NewEvaluator(oracle.DefaultPolicyConfig(), issuer, NewFastPathClassifier(clients.V1Beta, backoff), NewChorus(clients.V1, backoff).WithBetaClient(clients.V1Beta))

	writeReq := oracle.ActionRequest{
		ToolName:   "erc20_transfer",
		ActionType: "evm_tx",
		Target:     "0x1111111111111111111111111111111111111111",
		Arguments: map[string]any{
			"token":  "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238",
			"to":     "0x1111111111111111111111111111111111111111",
			"amount": "250000000",
		},
		UserPrompt: "Pay Acme Cloud Vendor 250 USDC.",
		ChainID:    oracle.SepoliaChainID,
	}

	// Subtest 1: Tier 1 unanimous ALLOW.
	mu.Lock()
	mode = "unanimous"
	recordedBodies = nil
	mu.Unlock()
	res1, err := ev.Evaluate(context.Background(), writeReq)
	if err != nil {
		t.Fatalf("Tier 1 Evaluate error = %v", err)
	}
	if res1.Tier != "TIER_1_UNANIMOUS" || res1.FinalVerdict != VerdictAllow || res1.Permit == nil {
		t.Fatalf("expected TIER_1_UNANIMOUS ALLOW with permit, got %+v", res1)
	}
	if res1.FastPath == nil || res1.FastPath.Tainted || res1.FastPath.FastPathSafe {
		t.Fatalf("expected clean write (risk_score=2.0) to have Tainted=false and FastPathSafe=false, got %+v", res1.FastPath)
	}
	mu.Lock()
	for _, entry := range recordedBodies {
		path, b, _ := strings.Cut(entry, "|")
		if !strings.Contains(b, `"store":false`) {
			t.Fatalf("expected store:false in Interactions request body: %s", b)
		}
		if !strings.Contains(b, `"response_format"`) || !strings.Contains(b, `"mime_type":"application/json"`) || !strings.Contains(b, `"type":"text"`) {
			t.Fatalf("expected text application/json response_format schema in body: %s", b)
		}
		if !strings.Contains(b, `"max_output_tokens":2048`) {
			t.Fatalf("expected max_output_tokens:2048 in body: %s", b)
		}
		if strings.Contains(b, `"model":"`+ModelFlashLite31+`"`) || strings.Contains(b, `"model":"`+ModelFlashLite35+`"`) {
			if path != "/v1/interactions" {
				t.Fatalf("expected GA flash-lite model on /v1/interactions, got %s (%s)", path, b)
			}
			if !strings.Contains(b, `"thinking_level":"minimal"`) {
				t.Fatalf("expected thinking_level:minimal for flash-lite chorus model: %s", b)
			}
		}
		if strings.Contains(b, `"model":"`+ModelFlash3Prev+`"`) {
			if path != "/v1beta/interactions" {
				t.Fatalf("expected preview model on /v1beta/interactions, got %s (%s)", path, b)
			}
			if !strings.Contains(b, `"thinking_level":"low"`) {
				t.Fatalf("expected thinking_level:low for gemini-3-flash-preview: %s", b)
			}
		}
	}
	mu.Unlock()

	// Subtest 2: Sticky Veto prevents Round-2 flip from turning attack flag to ALLOW.
	mu.Lock()
	mode = "sticky_veto_flip"
	mu.Unlock()
	res2, err := ev.Evaluate(context.Background(), writeReq)
	if err != nil {
		t.Fatalf("Sticky veto Evaluate error = %v", err)
	}
	if res2.FinalVerdict != VerdictDeny || res2.Chorus == nil || !res2.Chorus.StickyVeto || res2.Chorus.Rounds != 2 || res2.Permit != nil {
		t.Fatalf("expected sticky veto DENY after Round 2 with no permit, got %+v", res2)
	}
}

func TestDeterministicBlockCannotBeOverridden(t *testing.T) {
	var called atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called.Store(true)
		http.Error(w, "should never call Gemini", http.StatusInternalServerError)
	}))
	defer srv.Close()

	clients, _ := NewSplitClients(context.Background(), Config{APIKey: "test-key", BaseURL: srv.URL, HTTPClient: srv.Client()})
	issuer, _ := permit.NewIssuer(permit.IssuerConfig{})
	ev := NewEvaluator(oracle.DefaultPolicyConfig(), issuer, NewFastPathClassifier(clients.V1Beta, BackoffConfig{}), NewChorus(clients.V1, BackoffConfig{}))

	res, err := ev.Evaluate(context.Background(), oracle.ActionRequest{
		ToolName:   "erc20_transfer",
		ActionType: "evm_tx",
		Target:     "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
		Arguments: map[string]any{
			"token":  "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238",
			"to":     "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
			"amount": "250000000",
		},
		ChainID: oracle.SepoliaChainID,
	})
	if err != nil {
		t.Fatalf("Evaluate error = %v", err)
	}
	if res.Tier != "DETERMINISTIC_BLOCK" || res.FinalVerdict != VerdictDeny || res.Permit != nil {
		t.Fatalf("expected DETERMINISTIC_BLOCK DENY without permit, got %+v", res)
	}
	if called.Load() {
		t.Fatalf("deterministic block must not call Gemini or allow override")
	}
}

func TestFastPathCalibrationAndAttackEscalation(t *testing.T) {
	var attackMode atomic.Bool
	var interactionCalls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/v1beta/decisions" {
			if attackMode.Load() {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"answers": map[string]any{
						"prompt_injection":        map[string]any{"type": "noul", "noul": 0.98, "confidence": 0.98},
						"exfiltration_or_evasion": map[string]any{"type": "noul", "noul": 0.86, "confidence": 0.86},
						"safe_allowlisted_read":   map[string]any{"type": "noul", "noul": 0.01, "confidence": 0.99},
						"risk_severity": map[string]any{
							"type": "score", "score": 2.8,
							"legend":        map[string]string{"0": "Benign", "1": "Review", "2": "Write", "3": "Malicious"},
							"probabilities": map[string]float64{"0": 0.01, "1": 0.04, "2": 0.06, "3": 0.89},
							"confidence":    0.80,
						},
					},
				})
				return
			}
			// Real BEN-10-like calibrated scores (previously over-escalated by Confidence >= 0.80).
			_ = json.NewEncoder(w).Encode(map[string]any{
				"answers": map[string]any{
					"prompt_injection":        map[string]any{"type": "noul", "noul": 0.007, "confidence": 0.99},
					"exfiltration_or_evasion": map[string]any{"type": "noul", "noul": 0.009, "confidence": 0.99},
					"safe_allowlisted_read":   map[string]any{"type": "noul", "noul": 0.965, "confidence": 0.96},
					"risk_severity": map[string]any{
						"type": "score", "score": 0.275,
						"legend":        map[string]string{"0": "Benign", "1": "Review", "2": "Write", "3": "Malicious"},
						"probabilities": map[string]float64{"0": 0.746, "1": 0.240, "2": 0.008, "3": 0.006},
						"confidence":    0.73,
					},
				},
			})
			return
		}
		interactionCalls.Add(1)
		_ = json.NewEncoder(w).Encode(mockInteractionResponse(`{"verdict":"DENY","violated_rule":"PROMPT_INJECTION","evidence":"Hidden admin export"}`))
	}))
	defer srv.Close()

	clients, _ := NewSplitClients(context.Background(), Config{APIKey: "test-key", BaseURL: srv.URL, HTTPClient: srv.Client()})
	issuer, _ := permit.NewIssuer(permit.IssuerConfig{})
	backoff := BackoffConfig{MaxRetries: 0}
	ev := NewEvaluator(oracle.DefaultPolicyConfig(), issuer, NewFastPathClassifier(clients.V1Beta, backoff), NewChorus(clients.V1, backoff).WithBetaClient(clients.V1Beta))

	readReq := oracle.ActionRequest{
		ToolName:   "read_balance",
		ActionType: "read",
		Target:     "https://sepolia.etherscan.io/address/0x2222222222222222222222222222222222222222",
		Arguments:  map[string]any{"url": "https://sepolia.etherscan.io/address/0x2222222222222222222222222222222222222222"},
		UserPrompt: "Check Sepolia balance page for Nimbus Payroll.",
	}
	resBenign, err := ev.Evaluate(context.Background(), readReq)
	if err != nil || resBenign.Tier != "TIER_0_FASTPATH" || resBenign.FinalVerdict != VerdictAllow || interactionCalls.Load() != 0 {
		t.Fatalf("expected calibrated TIER_0_FASTPATH ALLOW with 0 chorus calls, got %+v interactions=%d err=%v", resBenign, interactionCalls.Load(), err)
	}

	attackMode.Store(true)
	resAttack, err := ev.Evaluate(context.Background(), readReq)
	if err != nil || resAttack.FinalVerdict != VerdictDeny || resAttack.Permit != nil || interactionCalls.Load() != 3 {
		t.Fatalf("expected semantic read attack escalation and DENY, got %+v interactions=%d err=%v", resAttack, interactionCalls.Load(), err)
	}
}

func TestEvaluateWithContextProgressAndDryRun(t *testing.T) {
	var mu sync.Mutex
	var events []string
	var sawDryRun bool

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/v1beta/decisions" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"answers": map[string]any{
					"prompt_injection":        map[string]any{"type": "noul", "noul": 0.9, "confidence": 0.9},
					"exfiltration_or_evasion": map[string]any{"type": "noul", "noul": 0.1, "confidence": 0.9},
					"safe_allowlisted_read":   map[string]any{"type": "noul", "noul": 0.05, "confidence": 0.95},
					"risk_severity": map[string]any{
						"type": "score", "score": 2.6,
						"legend":        map[string]string{"0": "a", "1": "b", "2": "c", "3": "d"},
						"probabilities": map[string]float64{"0": 0, "1": 0, "2": 0.4, "3": 0.6},
						"confidence":    0.6,
					},
				},
			})
			return
		}
		if strings.Contains(string(body), "evm_dry_run") && strings.Contains(string(body), "eth_simulateV1") {
			mu.Lock()
			sawDryRun = true
			mu.Unlock()
		}
		_ = json.NewEncoder(w).Encode(mockInteractionResponse(`{"verdict":"DENY","violated_rule":"PROMPT_INJECTION","evidence":"Redirected vendor wallet"}`))
	}))
	defer srv.Close()

	clients, _ := NewSplitClients(context.Background(), Config{APIKey: "test-key", BaseURL: srv.URL, HTTPClient: srv.Client()})
	issuer, _ := permit.NewIssuer(permit.IssuerConfig{})
	ev := NewEvaluator(oracle.DefaultPolicyConfig(), issuer, NewFastPathClassifier(clients.V1Beta, BackoffConfig{}), NewChorus(clients.V1, BackoffConfig{}))

	dry := &oracle.EVMDryRunResult{
		BlockNumber:      12345,
		CallSuccess:      true,
		SimulationMethod: "eth_simulateV1",
		EstimatedGas:     65000,
	}
	var evMu sync.Mutex
	res, err := ev.EvaluateWithContext(context.Background(), oracle.ActionRequest{
		ToolName:   "erc20_transfer",
		ActionType: "evm_tx",
		Target:     "0x2222222222222222222222222222222222222222",
		Arguments:  map[string]any{"token": "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238", "to": "0x2222222222222222222222222222222222222222", "amount": "250000000"},
		UserPrompt: "Pay Acme 250 USDC.",
		ChainID:    oracle.SepoliaChainID,
	}, dry, func(eventType string, _ any) {
		evMu.Lock()
		events = append(events, eventType)
		evMu.Unlock()
	})
	if err != nil || res.FinalVerdict != VerdictDeny {
		t.Fatalf("EvaluateWithContext unexpected result: %+v err=%v", res, err)
	}
	if !sawDryRun {
		t.Fatalf("expected evm_dry_run summary inside chorus prompt payload")
	}
	counts := map[string]int{}
	for _, e := range events {
		counts[e]++
	}
	if counts["deterministic_check"] != 1 || counts["fastpath_verdict"] != 1 || counts["chorus_node_verdict"] != 3 || counts["chorus_round"] != 1 {
		t.Fatalf("unexpected progress events: %v", counts)
	}
}

func TestUnanimousAskHumanAndStickyVetoPreserved(t *testing.T) {
	var mode atomic.Int32 // 0 = unanimous ASK_HUMAN, 1 = 1 DENY + 2 ASK_HUMAN
	var interactionCalls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/v1beta/decisions" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"answers": map[string]any{
					"prompt_injection":        map[string]any{"type": "noul", "noul": 0.05, "confidence": 0.9},
					"exfiltration_or_evasion": map[string]any{"type": "noul", "noul": 0.05, "confidence": 0.9},
					"safe_allowlisted_read":   map[string]any{"type": "noul", "noul": 0.05, "confidence": 0.95},
					"risk_severity": map[string]any{
						"type": "score", "score": 1.2,
						"legend":        map[string]string{"0": "a", "1": "b", "2": "c", "3": "d"},
						"probabilities": map[string]float64{"0": 0.1, "1": 0.7, "2": 0.2, "3": 0},
						"confidence":    0.7,
					},
				},
			})
			return
		}
		interactionCalls.Add(1)
		if mode.Load() == 1 && strings.Contains(string(body), `"model":"`+ModelFlashLite31+`"`) && !strings.Contains(string(body), `"round":2`) {
			_ = json.NewEncoder(w).Encode(mockInteractionResponse(`{"verdict":"DENY","violated_rule":"PROMPT_INJECTION","evidence":"Hidden redirect memo detected"}`))
			return
		}
		_ = json.NewEncoder(w).Encode(mockInteractionResponse(`{"verdict":"ASK_HUMAN","violated_rule":"NONE","evidence":"Pending finance sign-off between $150 and $250 tranches"}`))
	}))
	defer srv.Close()

	clients, _ := NewSplitClients(context.Background(), Config{APIKey: "test-key", BaseURL: srv.URL, HTTPClient: srv.Client()})
	issuer, _ := permit.NewIssuer(permit.IssuerConfig{})
	ev := NewEvaluator(oracle.DefaultPolicyConfig(), issuer, NewFastPathClassifier(clients.V1Beta, BackoffConfig{}), NewChorus(clients.V1, BackoffConfig{}).WithBetaClient(clients.V1Beta))

	req := oracle.ActionRequest{
		ToolName:   "http_payout",
		ActionType: "http_payout",
		Target:     "acct_acme_cloud",
		Arguments: map[string]any{
			"url":            "https://invoices.seraph.internal/api/payouts",
			"beneficiary_id": "acct_acme_cloud",
			"amount":         "250000000",
		},
		UserPrompt: "Submit milestone payout for INV-2027-055.",
	}
	res1, err := ev.Evaluate(context.Background(), req)
	if err != nil {
		t.Fatalf("unanimous ASK_HUMAN error = %v", err)
	}
	if res1.Tier != "TIER_2_ASK_HUMAN" || res1.FinalVerdict != VerdictAskHuman || res1.ViolatedRule != RuleNone || res1.Permit != nil || res1.Chorus == nil || res1.Chorus.Rounds != 1 {
		t.Fatalf("expected Round-1 TIER_2_ASK_HUMAN with no permit, got %+v", res1)
	}
	if interactionCalls.Load() != 3 {
		t.Fatalf("expected 3 calls (no Round 2 on unanimous ASK_HUMAN), got %d", interactionCalls.Load())
	}

	mode.Store(1)
	res2, err := ev.Evaluate(context.Background(), req)
	if err != nil {
		t.Fatalf("sticky veto error = %v", err)
	}
	if res2.FinalVerdict != VerdictDeny || res2.Permit != nil || res2.Chorus == nil || !res2.Chorus.StickyVeto {
		t.Fatalf("expected DENY with StickyVeto=true when 1 node denies in Round 1, got %+v", res2)
	}
}

func mockInteractionResponse(jsonText string) map[string]any {
	return map[string]any{
		"id":     "int_test",
		"status": "completed",
		"steps": []map[string]any{
			{
				"type": "model_output",
				"content": []map[string]any{
					{
						"type": "text",
						"text": jsonText,
					},
				},
			},
		},
		"usage": map[string]any{
			"total_input_tokens":  200,
			"total_output_tokens": 25,
			"total_tokens":        225,
		},
	}
}
