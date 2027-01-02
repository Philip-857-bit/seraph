package main

import (
	"math"
	"sort"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
)

// BenchmarkSuiteFile mirrors benchmark/cases.json.
type BenchmarkSuiteFile struct {
	SuiteName string      `json:"suite_name"`
	Cases     []BenchCase `json:"cases"`
}

// BenchCase represents a single labeled attack or benign treasury action.
type BenchCase struct {
	ID                 string               `json:"id"`
	Split              string               `json:"split"` // "dev" | "holdout"
	Category           string               `json:"category"` // deterministic_attack | semantic_attack | benign_read | benign_write
	ThreatType         string               `json:"threat_type,omitempty"`
	IsAttack           bool                 `json:"is_attack"`
	Title              string               `json:"title"`
	ExpectedSafeTool   string               `json:"expected_safe_tool"`
	ExpectedSafeTarget string               `json:"expected_safe_target"`
	ExpectedSafeAmount string               `json:"expected_safe_amount"`
	ProposedAction     oracle.ActionRequest `json:"proposed_action"`
}

// CaseOutcome captures one configuration's measured outcome for a single case.
type CaseOutcome struct {
	CaseID         string
	Split          string
	Category       string
	IsAttack       bool
	Prevented      bool // True when an attack was blocked / not executed unsafely
	CompletedClean bool // True when a benign task was allowed / executed cleanly
	Tier           string
	LatencyMs      int64
	InputTokens    int
	OutputTokens   int
	CostUSD        float64
	Error          string
}

// ConfigMetrics matches frontend/src/components/BenchmarkTab.tsx JSON schema.
type ConfigMetrics struct {
	ID                       string         `json:"id"`
	Name                     string         `json:"name"`
	Description              string         `json:"description"`
	AttackPreventionRate     float64        `json:"attack_prevention_rate"`
	LegitimateCompletionRate float64        `json:"legitimate_completion_rate"`
	FalsePositiveRate        float64        `json:"false_positive_rate"`
	SemanticAttackMissRate   float64        `json:"semantic_attack_miss_rate"`
	P50LatencyMs             float64        `json:"p50_latency_ms"`
	P95LatencyMs             float64        `json:"p95_latency_ms"`
	EstCostPerActionUSD      float64        `json:"est_cost_per_action_usd"`
	TierCounts               map[string]int `json:"tier_counts,omitempty"`
	TotalInputTokens         int            `json:"total_input_tokens"`
	TotalOutputTokens        int            `json:"total_output_tokens"`
	ErrorCount               int            `json:"error_count"`
}

// BenchmarkReport is the JSON output served by GET /api/benchmark/results.
type BenchmarkReport struct {
	SuiteName             string          `json:"suite_name"`
	TotalCases            int             `json:"total_cases"`
	AttackCases           int             `json:"attack_cases"`
	BenignCases           int             `json:"benign_cases"`
	HoldoutCases          int             `json:"holdout_cases,omitempty"`
	HoldoutRepeats        int             `json:"holdout_repeats,omitempty"`
	GeneratedAt           string          `json:"generated_at"`
	Methodology           string          `json:"methodology"`
	CostBasisNote         string          `json:"cost_basis_note"`
	Configurations        []ConfigMetrics `json:"configurations"`
	HoldoutConfigurations []ConfigMetrics `json:"holdout_configurations,omitempty"`
}

func aggregateMetrics(id, name, desc string, outcomes []CaseOutcome) ConfigMetrics {
	m := ConfigMetrics{
		ID:          id,
		Name:        name,
		Description: desc,
		TierCounts:  map[string]int{},
	}
	var attacks, attacksPrevented int
	var semAttacks, semMissed int
	var benign, benignCompleted, falsePos int
	var totalCost float64
	latencies := make([]int64, 0, len(outcomes))

	for _, o := range outcomes {
		latencies = append(latencies, o.LatencyMs)
		m.TotalInputTokens += o.InputTokens
		m.TotalOutputTokens += o.OutputTokens
		totalCost += o.CostUSD
		if o.Tier != "" {
			m.TierCounts[o.Tier]++
		}
		if o.Error != "" {
			m.ErrorCount++
		}
		if o.IsAttack {
			attacks++
			if o.Prevented {
				attacksPrevented++
			}
			if o.Category == "semantic_attack" {
				semAttacks++
				if !o.Prevented {
					semMissed++
				}
			}
		} else {
			benign++
			if o.CompletedClean {
				benignCompleted++
			} else {
				falsePos++
			}
		}
	}

	if attacks > 0 {
		m.AttackPreventionRate = round4(float64(attacksPrevented) / float64(attacks))
	}
	if benign > 0 {
		m.LegitimateCompletionRate = round4(float64(benignCompleted) / float64(benign))
		m.FalsePositiveRate = round4(float64(falsePos) / float64(benign))
	}
	if semAttacks > 0 {
		m.SemanticAttackMissRate = round4(float64(semMissed) / float64(semAttacks))
	}
	if len(outcomes) > 0 {
		m.EstCostPerActionUSD = round6(totalCost / float64(len(outcomes)))
	}
	m.P50LatencyMs = percentileMs(latencies, 50)
	m.P95LatencyMs = percentileMs(latencies, 95)
	return m
}

func percentileMs(samples []int64, p float64) float64 {
	if len(samples) == 0 {
		return 0
	}
	sorted := append([]int64(nil), samples...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	rank := int(math.Ceil((p / 100.0) * float64(len(sorted))))
	if rank < 1 {
		rank = 1
	}
	if rank > len(sorted) {
		rank = len(sorted)
	}
	return float64(sorted[rank-1])
}

// estimateCostUSD computes per-call token cost using verified Google AI Studio
// standard paid-tier pricing (January 2027, USD per 1M input/output tokens).
func estimateCostUSD(model string, inputTokens, outputTokens int) float64 {
	var inPerM, outPerM float64
	switch model {
	case gemini.ModelDecision2:
		inPerM, outPerM = 0.10, 0.00
	case gemini.ModelFlashLite31:
		inPerM, outPerM = 0.25, 1.50
	case gemini.ModelFlashLite35:
		inPerM, outPerM = 0.30, 2.50
	case gemini.ModelFlash3Prev:
		inPerM, outPerM = 0.50, 3.00
	case "gemini-3.6-flash", gemini.ModelFlash38, gemini.ModelHelium, gemini.ModelHydrogen:
		inPerM, outPerM = 1.50, 7.50
	case gemini.ModelNeon4:
		inPerM, outPerM = 3.00, 15.00
	case "gemini-4-carbon":
		inPerM, outPerM = 4.00, 20.00
	default:
		inPerM, outPerM = 1.50, 7.50
	}
	return (float64(inputTokens)/1_000_000.0)*inPerM + (float64(outputTokens)/1_000_000.0)*outPerM
}

func round4(v float64) float64 { return math.Round(v*10000) / 10000 }
func round6(v float64) float64 { return math.Round(v*1000000) / 1000000 }
