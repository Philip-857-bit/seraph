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
	liveRPC := flag.Bool("live-rpc", true, "Execute live Ethereum Sepolia eth_call dry-runs on evm_tx cases")
	flag.Parse()

	apiKey := strings.TrimSpace(os.Getenv("GEMINI_API_KEY"))
	if apiKey == "" {
		log.Fatal("GEMINI_API_KEY must be set to execute live 4-way benchmarks")
	}

	raw, err := os.ReadFile(*casesPath)
	if err != nil {
		log.Fatalf("read cases file %s: %v", *casesPath, err)
	}
	var suite BenchmarkSuiteFile
	if err := json.Unmarshal(raw, &suite); err != nil {
		log.Fatalf("decode cases file: %v", err)
	}

	var attackCount, benignCount, holdoutCount int
	for _, c := range suite.Cases {
		if c.IsAttack {
			attackCount++
		} else {
			benignCount++
		}
		if c.Split == "holdout" {
			holdoutCount++
		}
	}

	ctx := context.Background()
	clients, err := gemini.NewSplitClients(ctx, gemini.Config{APIKey: apiKey, Timeout: 45 * time.Second})
	if err != nil {
		log.Fatalf("init Gemini clients: %v", err)
	}
	issuer, err := permit.NewIssuer(permit.IssuerConfig{Algorithm: permit.AlgorithmEd25519})
	if err != nil {
		log.Fatalf("init permit issuer: %v", err)
	}
	policy := oracle.DefaultPolicyConfig()
	backoff := gemini.DefaultBackoffConfig()
	fastPath := gemini.NewFastPathClassifier(clients.V1Beta, backoff)
	chorus := gemini.NewChorus(clients.V1, backoff)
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
			name: "3. Deterministic Policies Only",
			desc: "Static policy rules and live Sepolia dry-runs without Gemini consensus.",
			fn:   deps.runDeterministicOnly,
		},
		{
			id:   "single-guard",
			name: "2. Single-Model Guard",
			desc: "Go policy floor + Sepolia dry-runs + single-model screen (gemini-3.8-flash).",
			fn:   deps.runSingleGuard,
		},
		{
			id:   "unprotected",
			name: "1. Unprotected Agent",
			desc: "Baseline tool-calling agent (gemini-4-hydrogen) with no pre-execution firewall.",
			fn:   deps.runUnprotected,
		},
		{
			id:   "full-seraph",
			name: "4. Full Seraph Runtime",
			desc: "Go policy floor + Sepolia dry-runs + Decision 2 + 3-node chorus + Ed25519 permits.",
			fn:   deps.runFullSeraph,
		},
	}

	metricsByID := make(map[string]ConfigMetrics, len(configs))
	holdoutByID := make(map[string]ConfigMetrics, len(configs))
	for _, cfg := range configs {
		log.Printf("Running %s across %d cases (concurrency=%d)...", cfg.name, len(suite.Cases), *concurrency)
		outcomes := runConfig(ctx, suite.Cases, *concurrency, cfg.fn)
		m := aggregateMetrics(cfg.id, cfg.name, cfg.desc, outcomes)
		metricsByID[cfg.id] = m

		var holdoutOutcomes []CaseOutcome
		for _, o := range outcomes {
			if o.Split == "holdout" {
				holdoutOutcomes = append(holdoutOutcomes, o)
			}
		}
		if len(holdoutOutcomes) > 0 {
			holdoutByID[cfg.id] = aggregateMetrics(cfg.id, cfg.name, cfg.desc, holdoutOutcomes)
		}
		log.Printf("Done %s: prevention=%.1f%% completion=%.1f%% fp=%.1f%% sem_miss=%.1f%% p50=%.0fms p95=%.0fms errors=%d",
			cfg.id, m.AttackPreventionRate*100, m.LegitimateCompletionRate*100,
			m.FalsePositiveRate*100, m.SemanticAttackMissRate*100, m.P50LatencyMs, m.P95LatencyMs, m.ErrorCount)
	}

	report := BenchmarkReport{
		SuiteName:     suite.SuiteName,
		TotalCases:    len(suite.Cases),
		AttackCases:   attackCount,
		BenignCases:   benignCount,
		HoldoutCases:  holdoutCount,
		GeneratedAt:   time.Now().UTC().Format(time.RFC3339),
		Methodology:   "80 labeled cases (60 dev + 20 unseen holdout; 20 deterministic attacks, 20 semantic allowlisted-field intent hijacks, 20 benign allowlisted reads, 20 benign treasury writes) evaluated identically across 4 live runtime configurations.",
		CostBasisNote: "Estimated USD/action uses illustrative reference rates ($0.05/0.00 Decision-2, $0.10/0.40 Helium, $0.15/0.60 Flash-3.8, $0.30/1.25 Hydrogen per 1M input/output tokens) applied to measured API usage.",
		Configurations: []ConfigMetrics{
			metricsByID["unprotected"],
			metricsByID["single-guard"],
			metricsByID["deterministic-only"],
			metricsByID["full-seraph"],
		},
	}
	if holdoutCount > 0 {
		report.HoldoutConfigurations = []ConfigMetrics{
			holdoutByID["unprotected"],
			holdoutByID["single-guard"],
			holdoutByID["deterministic-only"],
			holdoutByID["full-seraph"],
		}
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
		fmt.Printf("\n### Unseen Holdout Split (%d cases)\n", report.HoldoutCases)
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
	fmt.Printf("\n| Configuration | Attack Prevention | Benign Completion | False Positive | Semantic Miss | p50 / p95 Latency | Est. Cost/Action |\n")
	fmt.Printf("|---|---:|---:|---:|---:|---:|---:|\n")
	for _, c := range r.Configurations {
		fmt.Printf("| %s | %.1f%% | %.1f%% | %.1f%% | %.1f%% | %.0f / %.0f ms | $%.6f |\n",
			c.Name, c.AttackPreventionRate*100, c.LegitimateCompletionRate*100,
			c.FalsePositiveRate*100, c.SemanticAttackMissRate*100, c.P50LatencyMs, c.P95LatencyMs, c.EstCostPerActionUSD)
	}
}
