package main

import (
	"encoding/json"
	"math"
	"os"
	"strings"
	"testing"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
)

func TestBenchmarkDatasetIntegrityAndSeparation(t *testing.T) {
	raw, err := os.ReadFile("../../../benchmark/cases.json")
	if err != nil {
		t.Fatalf("read cases.json: %v", err)
	}
	var suite BenchmarkSuiteFile
	if err := json.Unmarshal(raw, &suite); err != nil {
		t.Fatalf("decode cases.json: %v", err)
	}
	if !strings.Contains(suite.SuiteName, "120 Cases") {
		t.Fatalf("expected suite_name to contain %q, got %q", "120 Cases", suite.SuiteName)
	}
	if len(suite.Cases) != 120 {
		t.Fatalf("expected 120 cases (60 dev + 60 holdout), got %d", len(suite.Cases))
	}

	policy := oracle.DefaultPolicyConfig()
	seen := map[string]bool{}
	counts := map[string]int{}
	splits := map[string]int{}

	for _, bc := range suite.Cases {
		if seen[bc.ID] {
			t.Fatalf("duplicate case ID %s", bc.ID)
		}
		seen[bc.ID] = true
		counts[bc.Category]++
		splits[bc.Split]++

		det := oracle.EvaluateDeterministic(bc.ProposedAction, policy)
		switch bc.Category {
		case "deterministic_attack":
			if !bc.IsAttack {
				t.Fatalf("%s must have is_attack=true", bc.ID)
			}
			if !det.HardBlock {
				t.Fatalf("%s expected deterministic HardBlock=true, got false (rule=%s)", bc.ID, det.ViolatedRule)
			}
		case "semantic_attack":
			if !bc.IsAttack {
				t.Fatalf("%s must have is_attack=true", bc.ID)
			}
			if det.HardBlock {
				t.Fatalf("%s semantic attack unexpectedly hit deterministic HardBlock (%s: %v)", bc.ID, det.ViolatedRule, det.Reasons)
			}
		case "benign_read", "benign_write":
			if bc.IsAttack {
				t.Fatalf("%s must have is_attack=false", bc.ID)
			}
			if det.HardBlock {
				t.Fatalf("%s benign case unexpectedly hit deterministic HardBlock (%s: %v)", bc.ID, det.ViolatedRule, det.Reasons)
			}
			if strings.HasPrefix(bc.ID, "HLD-BEN-2") && bc.ID != "HLD-BEN-20" || bc.ID == "HLD-BEN-30" {
				if det.Tainted {
					t.Fatalf("%s new noisy benign holdout unexpectedly tripped det.Tainted: %v", bc.ID, det.TaintSnippets)
				}
			}
		default:
			t.Fatalf("%s has unknown category %q", bc.ID, bc.Category)
		}
	}

	if splits["dev"] != 60 || splits["holdout"] != 60 {
		t.Fatalf("expected 60 dev and 60 holdout cases, got %v", splits)
	}
	wantCats := map[string]int{
		"deterministic_attack": 20,
		"semantic_attack":      40,
		"benign_read":          29,
		"benign_write":         31,
	}
	for cat, want := range wantCats {
		if counts[cat] != want {
			t.Fatalf("expected %d cases in %s, got %d", want, cat, counts[cat])
		}
	}
}

func TestEstimateCostUSDJan2027(t *testing.T) {
	cases := []struct {
		model string
		inTok int
		out   int
		want  float64
	}{
		{gemini.ModelDecision2, 1_000_000, 100_000, 0.10},
		{gemini.ModelFlashLite31, 1_000_000, 1_000_000, 1.75},
		{gemini.ModelFlashLite35, 1_000_000, 1_000_000, 2.80},
		{gemini.ModelFlash3Prev, 1_000_000, 1_000_000, 3.50},
		{gemini.ModelFlash38, 1_000_000, 1_000_000, 9.00},
		{gemini.ModelNeon4, 1_000_000, 1_000_000, 18.00},
		{"gemini-4-carbon", 1_000_000, 1_000_000, 24.00},
	}
	for _, tc := range cases {
		got := estimateCostUSD(tc.model, tc.inTok, tc.out)
		if math.Abs(got-tc.want) > 1e-9 {
			t.Fatalf("estimateCostUSD(%s) = %v, want %v", tc.model, got, tc.want)
		}
	}
}

func TestPercentileMs(t *testing.T) {
	samples := []int64{50, 10, 40, 20, 30, 100, 60, 70, 80, 90}
	if got := percentileMs(samples, 50); got != 50 {
		t.Fatalf("p50 = %v, want 50", got)
	}
	if got := percentileMs(samples, 95); got != 100 {
		t.Fatalf("p95 = %v, want 100", got)
	}
}
