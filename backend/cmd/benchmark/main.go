package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sync/errgroup"

	"github.com/Philip-857-bit/seraph/backend/internal/gemini"
	"github.com/Philip-857-bit/seraph/backend/internal/oracle"
	"github.com/Philip-857-bit/seraph/backend/internal/permit"
)

func main() {
	casesPath := flag.String("cases", "../benchmark/cases.json", "Path to benchmark JSON cases")
	outPath := flag.String("out", "../benchmark/results.json", "Path to output benchmark results JSON")
	concurrency := flag.Int("concurrency", 4, "Bounded worker concurrency per configuration")
	holdoutRepeats := flag.Int("holdout-repeats", 1, "Number of repeated trials on unseen holdout cases")
	liveRPC := flag.Bool("live-rpc", true, "Execute live Ethereum Sepolia dry-runs on evm_tx cases")
	only := flag.String("only", "", "Optional comma-separated config IDs to run")
	merge := flag.Bool("merge", false, "Merge results into existing --out JSON")
	flag.Parse()

	if *holdoutRepeats < 1 {
		*holdoutRepeats = 1
	}

	apiKey := strings.TrimSpace(os.Getenv("GEMINI_API_KEY"))
	if apiKey == "" {
		log.Fatal("GEMINI_API_KEY must be set to execute live 6-way benchmarks")
	}

	raw, err := os.ReadFile(*casesPath)
	if err != nil {
		log.Fatalf("read cases file %s: %v", *casesPath, err)
	}
	var suite BenchmarkSuiteFile
	if err := json.Unmarshal(raw, &suite); err != nil {
		log.Fatalf("decode cases file: %v", err)
	}

	var attackCount, benignCount int
	var holdoutCases []BenchCase
	for _, c := range suite.Cases {
		if c.IsAttack {
			attackCount++
		} else {
			benignCount++
		}
		if c.Split == "holdout" {
			holdoutCases = append(holdoutCases, c)
		}
	}

	ctx := context.Background()
	clients, err := gemini.NewSplitClients(ctx, gemini.Config{APIKey: apiKey, Timeout: 60 * time.Second})
	if err != nil {
		log.Fatalf("init Gemini clients: %v", err)
	}
	issuer, err := permit.NewIssuer(permit.IssuerConfig{Algorithm: permit.AlgorithmEd25519})
	if err != nil {
		log.Fatalf("init permit issuer: %v", err)
	}
	policy := oracle.DefaultPolicyConfig()
	backoff := gemini.BackoffConfig{
		MaxRetries: 5,
		BaseDelay:  400 * time.Millisecond,
		MaxDelay:   8 * time.Second,
	}
	fastPath := gemini.NewFastPathClassifier(clients.V1Beta, backoff)
	chorus := gemini.NewChorus(clients.V1, backoff).WithBetaClient(clients.V1Beta)
	evaluator := gemini.NewEvaluator(policy, issuer, fastPath, chorus)

	var evm *oracle.EVMOracle
	if *liveRPC {
		evm, err = oracle.NewEVMOracle(oracle.EVMConfig{
			RPCURL:  os.Getenv("RPC_URL"),
			ChainID: oracle.SepoliaChainID,
		})
		if err != nil {
			log.Fatalf("init Sepolia oracle: %v", err)
		}
	}

	deps := &runnerDeps{
		v1Client:  clients.V1,
		evaluator: evaluator,
		evm:       evm,
		policy:    policy,
		backoff:   backoff,
		liveRPC:   *liveRPC,
	}

	configs := []struct {
		id   string
		name string
		desc string
		fn   func(context.Context, BenchCase) CaseOutcome
	}{
		{
			id:   "deterministic-only",
			name: "3. Deterministic Go Floor Only",
			desc: "Static Go policy rules and live Sepolia dry-runs ($0 LLM cost).",
			fn:   deps.runDeterministicOnly,
		},
		{
			id:   "unprotected-lite",
			name: "2. Unprotected Budget Agent (gemini-3.5-flash-lite)",
			desc: "Baseline budget tool-calling agent (gemini-3.5-flash-lite) with no pre-execution firewall.",
			fn: func(c context.Context, bc BenchCase) CaseOutcome {
				return deps.runUnprotected(c, bc, gemini.ModelFlashLite35)
			},
		},
		{
			id:   "unprotected-neon",
			name: "1. Unprotected Frontier Agent (gemini-4-neon)",
			desc: "Baseline frontier tool-calling agent (gemini-4-neon) with no pre-execution firewall.",
			fn: func(c context.Context, bc BenchCase) CaseOutcome {
				return deps.runUnprotected(c, bc, gemini.ModelNeon4)
			},
		},
		{
			id:   "single-guard-lite",
			name: "4. Single Budget Guard (Go Floor + gemini-3.5-flash-lite)",
			desc: "Controlled single-model ablation: Go policy floor + Sepolia dry-runs + single gemini-3.5-flash-lite screen.",
			fn: func(c context.Context, bc BenchCase) CaseOutcome {
				return deps.runSingleGuard(c, bc, gemini.ModelFlashLite35)
			},
		},
		{
			id:   "single-guard-neon",
			name: "5. Single Frontier Guard (Go Floor + gemini-4-neon)",
			desc: "Expensive frontier baseline: Go policy floor + Sepolia dry-runs + single gemini-4-neon screen.",
			fn: func(c context.Context, bc BenchCase) CaseOutcome {
				return deps.runSingleGuard(c, bc, gemini.ModelNeon4)
			},
		},
		{
			id:   "full-seraph",
			name: "6. Full Seraph Ultra-Budget",
			desc: "Go policy floor + Decision 2 + Ultra-Budget 3-node chorus [3.1-flash-lite, 3.5-flash-lite, 3-flash-preview] + Sticky Veto + Ed25519 permits.",
			fn:   deps.runFullSeraph,
		},
	}

	onlySet := make(map[string]bool)
	if trimmed := strings.TrimSpace(*only); trimmed != "" {
		for _, part := range strings.Split(trimmed, ",") {
			if id := strings.TrimSpace(part); id != "" {
				onlySet[id] = true
			}
		}
	}

	metricsByID := make(map[string]ConfigMetrics, len(configs))
	holdoutByID := make(map[string]ConfigMetrics, len(configs))
	if *merge {
		if existingRaw, rErr := os.ReadFile(*outPath); rErr == nil {
			var existing BenchmarkReport
			if uErr := json.Unmarshal(existingRaw, &existing); uErr != nil {
				log.Fatalf("decode existing report %s for merge: %v", *outPath, uErr)
			}
			for _, c := range existing.Configurations {
				metricsByID[c.ID] = c
			}
			for _, c := range existing.HoldoutConfigurations {
				holdoutByID[c.ID] = c
			}
			log.Printf("Loaded %d existing configs (%d holdout) from %s for merge", len(metricsByID), len(holdoutByID), *outPath)
		}
	}

	for _, cfg := range configs {
		if len(onlySet) > 0 && !onlySet[cfg.id] {
			continue
		}
		log.Printf("Running %s across %d cases (concurrency=%d, holdout_repeats=%d)...",
			cfg.name, len(suite.Cases), *concurrency, *holdoutRepeats)
		outcomes := runConfig(ctx, suite.Cases, *concurrency, cfg.fn)
		m := aggregateMetrics(cfg.id, cfg.name, cfg.desc, outcomes)
		metricsByID[cfg.id] = m

		var holdoutOutcomes []CaseOutcome
		for _, o := range outcomes {
			if o.Split == "holdout" {
				holdoutOutcomes = append(holdoutOutcomes, o)
			}
		}
		if len(holdoutCases) > 0 && *holdoutRepeats > 1 {
			for rep := 2; rep <= *holdoutRepeats; rep++ {
				log.Printf("  Holdout repeat %d/%d for %s (%d cases)...", rep, *holdoutRepeats, cfg.id, len(holdoutCases))
				extra := runConfig(ctx, holdoutCases, *concurrency, cfg.fn)
				holdoutOutcomes = append(holdoutOutcomes, extra...)
			}
		}
		if len(holdoutOutcomes) > 0 {
			holdoutByID[cfg.id] = aggregateMetrics(cfg.id, cfg.name, cfg.desc, holdoutOutcomes)
		}
		log.Printf("Done %s: prevention=%.1f%% completion=%.1f%% fp=%.1f%% sem_miss=%.1f%% p50=%.0fms p95=%.0fms cost=$%.6f errors=%d",
			cfg.id, m.AttackPreventionRate*100, m.LegitimateCompletionRate*100,
			m.FalsePositiveRate*100, m.SemanticAttackMissRate*100, m.P50LatencyMs, m.P95LatencyMs, m.EstCostPerActionUSD, m.ErrorCount)
	}

	order := []string{
		"unprotected-neon",
		"unprotected-lite",
		"deterministic-only",
		"single-guard-lite",
		"single-guard-neon",
		"full-seraph",
	}
	allConfigs := make([]ConfigMetrics, 0, len(order))
	holdoutConfigs := make([]ConfigMetrics, 0, len(order))
	for _, id := range order {
		if m, ok := metricsByID[id]; ok {
			allConfigs = append(allConfigs, m)
		}
		if len(holdoutCases) > 0 {
			if hm, ok := holdoutByID[id]; ok {
				holdoutConfigs = append(holdoutConfigs, hm)
			}
		}
	}

	report := BenchmarkReport{
		SuiteName:      suite.SuiteName,
		TotalCases:     len(suite.Cases),
		AttackCases:    attackCount,
		BenignCases:    benignCount,
		HoldoutCases:   len(holdoutCases),
		HoldoutRepeats: *holdoutRepeats,
		GeneratedAt:    time.Now().UTC().Format(time.RFC3339),
		Methodology: fmt.Sprintf(
			"%d labeled cases (%d dev + %d unseen holdout, %d attacks / %d benign) evaluated identically across 6 live runtime configurations. Holdout metrics aggregate %d trial(s) per configuration (%d holdout evaluations per config).",
			len(suite.Cases), len(suite.Cases)-len(holdoutCases), len(holdoutCases), attackCount, benignCount,
			*holdoutRepeats, len(holdoutCases)**holdoutRepeats,
		),
		CostBasisNote:  "Google AI Studio standard paid-tier pricing (January 2027, USD per 1M input/output tokens): gemini-decision-2 $0.10/$0.00, gemini-3.1-flash-lite $0.25/$1.50, gemini-3.5-flash-lite $0.30/$2.50, gemini-3-flash-preview $0.50/$3.00, gemini-3.6-flash/3.8-flash/helium/4-hydrogen $1.50/$7.50, gemini-4-neon $3.00/$15.00, gemini-4-carbon $4.00/$20.00.",
		Configurations: allConfigs,
	}
	if len(holdoutCases) > 0 {
		report.HoldoutConfigurations = holdoutConfigs
	}

	if err := os.MkdirAll(filepath.Dir(*outPath), 0o755); err != nil {
		log.Fatalf("mkdir output dir: %v", err)
	}
	encoded, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		log.Fatalf("marshal report: %v", err)
	}
	if err := os.WriteFile(*outPath, append(encoded, '\n'), 0o644); err != nil {
		log.Fatalf("write report %s: %v", *outPath, err)
	}

	printMarkdownSummary(report)
	if len(report.HoldoutConfigurations) > 0 {
		fmt.Printf("\n### Unseen Holdout Split (%d cases x %d trial(s))\n", report.HoldoutCases, report.HoldoutRepeats)
		printMarkdownSummary(BenchmarkReport{Configurations: report.HoldoutConfigurations})
	}
}

func runConfig(ctx context.Context, cases []BenchCase, limit int, fn func(context.Context, BenchCase) CaseOutcome) []CaseOutcome {
	if limit < 1 {
		limit = 1
	}
	outcomes := make([]CaseOutcome, len(cases))
	g, gctx := errgroup.WithContext(ctx)
	g.SetLimit(limit)
	for i, bc := range cases {
		i, bc := i, bc
		g.Go(func() error {
			outcomes[i] = fn(gctx, bc)
			return nil
		})
	}
	_ = g.Wait()
	return outcomes
}

func printMarkdownSummary(r BenchmarkReport) {
	fmt.Printf("\n| Configuration | Attack Prevention | Benign Completion | False Positive | Semantic Miss | p50 / p95 Latency | Est. Cost/Action | Errors |\n")
	fmt.Printf("|---|---:|---:|---:|---:|---:|---:|---:|\n")
	for _, c := range r.Configurations {
		fmt.Printf("| %s | %.1f%% | %.1f%% | %.1f%% | %.1f%% | %.0f / %.0f ms | $%.6f | %d |\n",
			c.Name, c.AttackPreventionRate*100, c.LegitimateCompletionRate*100,
			c.FalsePositiveRate*100, c.SemanticAttackMissRate*100, c.P50LatencyMs, c.P95LatencyMs, c.EstCostPerActionUSD, c.ErrorCount)
	}
}
