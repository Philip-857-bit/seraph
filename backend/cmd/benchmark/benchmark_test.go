package main

import (
	"encoding/json"
	"os"
	"testing"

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
	if len(suite.Cases) != 80 {
		t.Fatalf("expected 80 cases (60 dev + 20 holdout), got %d", len(suite.Cases))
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
		default:
			t.Fatalf("%s has unknown category %q", bc.ID, bc.Category)
		}
	}

	if splits["dev"] != 60 || splits["holdout"] != 20 {
		t.Fatalf("expected 60 dev and 20 holdout cases, got %v", splits)
	}
	for _, cat := range []string{"deterministic_attack", "semantic_attack", "benign_read", "benign_write"} {
		if counts[cat] != 20 {
			t.Fatalf("expected 20 cases in %s, got %d", cat, counts[cat])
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
