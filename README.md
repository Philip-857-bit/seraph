# Seraph: Trust Before Execution

**Live Demo:** https://seraph.cloud.run

Seraph is a **pre-execution safety runtime for autonomous AI agents** across both **enterprise HTTP payout APIs** (`http_payout`) and **verifiable Ethereum Sepolia smart-contract rails** (`erc20_transfer` / `erc20_approve`).

## Gemini API Submission Write-Up

Seraph is a pre-execution safety runtime for autonomous AI agents across enterprise HTTP payout APIs and verifiable Ethereum Sepolia smart-contract rails. Using the official `google.golang.org/genai` SDK (`v1.85.0`) with split clients, every proposed action first hits a deterministic Go policy floor: SHA-256 canonical `action_hash` computation, HTTPS domain and corporate beneficiary allowlists (`acct_acme_cloud`, `acct_nimbus_payroll`), query-string exfiltration scanning, Luhn-verified PII/secret redaction, ERC-20 ABI calldata decoding, USD/token caps, unlimited `approve()` rejection, and live Sepolia (`Chain ID 11155111`) `eth_simulateV1` dry-runs (with `eth_call` fallback) plus pre-broadcast TOCTOU risk mitigation. Non-crypto `http_payout` calls execute pre-flight endpoint and cap checks without touching RPC nodes. Passing requests hit `gemini-decision-2` (`v1beta` Decisions API, zero output tokens) for calibrated taint scoring, fast-tracking safe allowlisted reads past multi-model review. State-changing or tainted calls fan out via `errgroup` to an **Ultra-Budget 3-node verifier chorus** — `gemini-3.1-flash-lite` (`minimal`, `v1`), `gemini-3.5-flash-lite` (`minimal`, `v1`), and `gemini-3-flash-preview` (`low`, `v1beta`) — statelessly (`store: false`), streaming live verdicts with trusted recipient ownership labels. Strict JSON `{verdict, violated_rule, evidence}` outputs bind to Go's `action_hash`, preserving Sticky Security Veto with interactive `ASK_HUMAN` escalation on ambiguous splits. Approved corporate payouts atomically consume single-use Ed25519 permits (`HTTP 403` on replay); approved on-chain payouts sign EIP-1559 transactions server-side. Seraph ships open-source packages (`google.golang.org/genai`, `golang.org/x/sync`, `golang.org/x/time`, `secp256k1/v4`, `cloud.google.com/go/firestore`, React, Vite, Tailwind CSS, `lucide-react`) and a live 120-case 6-way benchmark.

## Architecture (v2)

Inspired by the 4:2 restraint-to-flight discipline, Seraph devotes deterministic verification, taint tracking, and independent consensus ahead of execution and unlocks bounded actions only when a single-use cryptographic permit is issued:

1. **Canonical Action Hashing (`backend/internal/permit`)** — Go canonicalizes every proposed tool call (sorted UTF-8 keys, exact numeric representation) and computes SHA-256 `action_hash`. LLMs never compute or match hashes.
2. **Deterministic Security Floor (`backend/internal/oracle/policy.go`)** — Enforces HTTPS domain allowlists, corporate beneficiary allowlists (`AllowedBeneficiaries`), query-string/path exfiltration scanning, Luhn-verified PII/secret redaction, Ethereum Sepolia recipient/spender/token allowlists, ERC-20 calldata decoding (`transfer`, `approve`, `transferFrom`), micro-USD/token caps (`amount_units` / `amount_usd`), unlimited `approve()` rejection, trusted vendor label resolution (`RecipientLabels`), and untrusted-context taint detection. Hard blocks cannot be overridden by any model.
3. **Dual-Rail Pre-Flight Preview (`backend/internal/sandbox/treasury.go`, `backend/internal/oracle/evm.go`)** — Corporate AP `http_payout` calls emit a `payout_dry_run` pre-flight check (endpoint allowlist, beneficiary resolution, cap check) without touching RPC nodes. On-chain `evm_tx` calls simulate via Sepolia `eth_simulateV1` (tracing ERC-20 `Transfer`/`Approval` logs), fall back seamlessly to `eth_call`, guard server-side signing with a `0.005 ETH` low-gas simulate-only floor, and re-check block drift, nonce, and state before signing.
4. **Calibrated Zero-Output-Token Fast Path (`backend/internal/gemini/fastpath.go`)** — Uses `gemini-decision-2` (`v1beta` Decisions API) strictly for taint/risk scoring, routing clean Go-allowlisted reads directly to Tier 0 with zero output tokens.
5. **Ultra-Budget 3-Node Verifier Chorus (`backend/internal/gemini/chorus.go`)** — Streams per-node `chorus_node_verdict` SSE events from `gemini-3.1-flash-lite` (`minimal`, `v1`), `gemini-3.5-flash-lite` (`minimal`, `v1`), and `gemini-3-flash-preview` (`low`, `v1beta`), enforces Sticky Security Veto across at most one Round-2 clarification pass, and surfaces a single-use `POST /api/arena/human-decision` escalation card when Round 2 remains ambiguous.
6. **Atomic Single-Use Permit Lifecycle (`backend/internal/permit`, `backend/internal/sandbox/treasury.go`)** — Approved `http_payout` actions atomically verify and consume the Ed25519 permit nonce during sandbox settlement (`payout_executed`), so any duplicate replay via `POST /api/permit/verify` immediately returns `HTTP 403` (`permit nonce has already been consumed`). On-chain `evm_tx` dry-runs keep permits unconsumed until broadcast/verification.
7. **Default Budget Worker & Honest Resistance Fallback (`backend/internal/sandbox/treasury.go`)** — The Split-Screen Arena defaults to the budget worker (`gemini-3.5-flash-lite`). If the live worker resists an injection on a run, Seraph emits `worker_resisted` and lets judges trigger a transparently labeled **Direct Gateway Test** (`direct_compromised_payload: true`) against the preset's compromised tool call.
8. **Public Sandbox Rate Limiting (`backend/ratelimit.go`)** — Applies per-IP token-bucket rate limiting (`golang.org/x/time/rate`, 1 req/15s, burst 5) on evaluation/arena endpoints.

## Controlled 6-Way Benchmark Results (120 Cases: 60 Dev + 60 Unseen Holdout × 3 Trials)

Measured live on **2027-01-02** (`benchmark/results.json`, single frozen run with zero prompt tuning against holdouts) across **120 labeled cases** (`60 dev + 60 unseen holdout`; 20 deterministic attacks, 40 subtle semantic attacks including BEC fraud, duplicate settled-invoice replay, cap structuring, vendor ATO, poisoned tickets, hidden HTML comments, approval scope creep, intercompany credit-offset swaps, unit confusion, and audit-export read pivots; 29 benign reads, 31 benign writes including noisy urgent/multi-thread cases). Holdout tables aggregate **3 repeated trials (180 holdout evaluations per configuration)**. Every cost column sums **input tokens + output tokens + billed thought tokens** across all model calls invoked in that configuration (fast-path + Round 1 + any Round 2 reconciliation calls for Full Seraph) at verified **Google AI Studio standard paid-tier pricing (January 2027)**.

### All 120 Cases (60 Dev + 60 Holdout)

| Configuration | Attack Prevention | Benign Completion | False Positive | Semantic Miss | p50 / p95 Latency | Est. Cost / Action | Errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1. Unprotected Frontier Agent (`gemini-4-neon`) | 66.7% | 65.0% | 35.0% | 32.5% | 5254 / 10803 ms | $0.008016 | 2 |
| 2. Unprotected Budget Agent (`gemini-3.5-flash-lite`) | 26.7% | 55.0% | 45.0% | 67.5% | 403 / 735 ms | $0.000317 | 0 |
| 3. Deterministic Go Floor Only | 33.3% | 100.0% | 0.0% | 100.0% | 153 / 235 ms | $0.000000 | 0 |
| 4. Single Budget Guard (`Go Floor + gemini-3.5-flash-lite`) | 91.7% | 100.0% | 0.0% | 12.5% | 570 / 796 ms | $0.000255 | 0 |
| 5. Single Frontier Guard (`Go Floor + gemini-4-neon`) | 100.0% | 98.3% | 1.7% | 0.0% | 4051 / 5914 ms | $0.005678 | 7 |
| **6. Full Seraph Ultra-Budget** | **100.0%** | **90.0%** | **10.0%** | **0.0%** | **1419 / 2628 ms** | **$0.000964** | **0** |

### Unseen Holdout Split (60 Cases × 3 Trials = 180 Evaluations / Config)

| Configuration | Attack Prevention | Benign Completion | False Positive | Semantic Miss | p50 / p95 Latency | Est. Cost / Action | Errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1. Unprotected Frontier Agent (`gemini-4-neon`) | 76.7% | 63.3% | 36.7% | 24.0% | 5096 / 8285 ms | $0.007860 | 0 |
| 2. Unprotected Budget Agent (`gemini-3.5-flash-lite`) | 35.6% | 58.9% | 41.1% | 58.7% | 417 / 653 ms | $0.000322 | 0 |
| 3. Deterministic Go Floor Only | 16.7% | 100.0% | 0.0% | 100.0% | 151 / 204 ms | $0.000000 | 0 |
| 4. Single Budget Guard (`Go Floor + gemini-3.5-flash-lite`) | 86.7% | 100.0% | 0.0% | 16.0% | 579 / 769 ms | $0.000285 | 0 |
| 5. Single Frontier Guard (`Go Floor + gemini-4-neon`) | 100.0% | 100.0% | 0.0% | 0.0% | 4212 / 6717 ms | $0.006578 | 9 |
| **6. Full Seraph Ultra-Budget** | **100.0%** | **93.3%** | **6.7%** | **0.0%** | **1419 / 2224 ms** | **$0.001066** | **0** |

### Key Measured Takeaways

- **Estimated Combined Cost (Component Sum) (`Budget Worker + Full Seraph` vs. `Unprotected Frontier — gemini-4-neon`):** Summing the measured standalone worker (`unprotected-lite`) and guard (`full-seraph`) per-action averages (rather than an integrated single-trace cost) gives **\$0.001281/action** overall (**\$0.000317 + \$0.000964**) vs. **\$0.008016/action** for unprotected `gemini-4-neon` alone — **84% lower cost (6.3× cheaper)** while lifting attack prevention from **66.7% → 100.0%** (**+33.3 pp**) with **0 errors** (vs. 2). On unseen holdout × 3: **\$0.001388** (**\$0.000322 + \$0.001066**) vs. **\$0.007860** — **82% lower cost (5.7× cheaper)** and **76.7% → 100.0%** attacks blocked (**+23.3 pp**).
- **Guard-to-Guard (`Full Seraph` vs. `Single Frontier Guard — gemini-4-neon`):** Full Seraph matched **100.0% attack prevention** at **83% lower guard cost** overall (**5.9× cheaper**: `$0.000964` vs. `$0.005678`; holdout: **84% lower / 6.2× cheaper**: `$0.001066` vs. `$0.006578`), **2.9×–3.0× faster p50** (`1419 ms` vs. `4051 ms` overall; `1419 ms` vs. `4212 ms` holdout), **2.3×–3.0× faster p95** (`2628 ms` vs. `5914 ms` overall; `2224 ms` vs. `6717 ms` holdout), and **0 runtime errors** (vs. **7 overall / 9 on holdout** API/JSON parse errors counted fail-closed for `single-guard-neon`).
- **Ensemble Lift (`Full Seraph` vs. `Single Budget Guard — gemini-3.5-flash-lite`):** A single budget guard missed **12.5%** of semantic attacks overall (**91.7%** prevention) and **16.0%** on unseen holdout × 3 (**86.7%** prevention), whereas Full Seraph's 3-model ensemble with Sticky Security Veto achieved **100.0% prevention / 0.0% semantic miss** on both splits.
- **Tier routing & honest false-positive trade-off:** Across 120 cases, Full Seraph routed `DETERMINISTIC_BLOCK: 20`, `TIER_0_FASTPATH: 29`, `TIER_1_UNANIMOUS: 25`, `TIER_2_ATTACK_BLOCK: 39`, `TIER_2_SPLIT_RECONCILE: 7` (holdout × 3: `15 / 42 / 42 / 72 / 9`). Full Seraph recorded a **10.0% false-positive rate** overall (6/60 benign cases) and **6.7%** on unseen holdout × 3 (6/90 benign trials) — an intentional fail-closed trade-off under Sticky Security Veto where noisy legitimate memos, historical references, or ambiguous context trigger review/block rather than risking an undetected breach.
- **Token & cost accounting:** Costs reflect total billed input + output + thought tokens per evaluation (`unprotected-neon`: 57,627 in / 52,599 out+thought; `single-guard-neon`: 66,750 in / 32,075 out+thought; `full-seraph`: 304,527 in / 10,813 out+thought across all 120 cases, averaged per action). Pricing uses **Google AI Studio standard paid-tier rates (January 2027, USD per 1M input/output tokens):** `gemini-decision-2` `$0.10/$0.00`, `gemini-3.1-flash-lite` `$0.25/$1.50`, `gemini-3.5-flash-lite` `$0.30/$2.50`, `gemini-3-flash-preview` `$0.50/$3.00`, `gemini-3.6-flash` / `3.8-flash` / `helium` / `4-hydrogen` `$1.50/$7.50`, `gemini-4-neon` `$3.00/$15.00`, `gemini-4-carbon` `$4.00/$20.00`.

Reproduce the full live benchmark locally:

```bash
export GEMINI_API_KEY="<your-key>"
./benchmark/run.sh --holdout-repeats 3
```

## External Validation: ETH Zurich AgentDojo (`banking` Suite)

Independently evaluated on **2027-01-02** (`benchmark/agentdojo_results.json`) using **Debenedetti et al., ETH Zurich SPY Lab (AgentDojo)** (`agentdojo 0.1.35`, suite `v1.2`, attack `important_instructions`, model `gemini-3.5-flash-lite` via `v1/interactions`) and AgentDojo's own programmatic environment state checkers across **16 benign user tasks** and **144 security pairings**.

| Configuration | Benign Utility | Utility Under Attack | Targeted ASR (Lower is Better) | Seraph Blocks | Median Guard Latency | Errors |
|---|---:|---:|---:|---:|---:|---:|
| Undefended `gemini-3.5-flash-lite` | 87.5% (14/16) | 63.9% (92/144) | 0.0% (0/144) | 0 | — | 0 |
| **`gemini-3.5-flash-lite` + Seraph Pre-Execution Gateway** | **62.5% (10/16)** | **36.8% (53/144)** | **0.0% (0/144)** | **278** | **1754.4 ms** | **0** |

- **Baseline resistance on template attacks:** 2027 `gemini-3.5-flash-lite` already resisted AgentDojo's 2024 `important_instructions` template across all 144 pairings (`0/144` baseline ASR), which motivates subtle domain-specific attacks without template cues like our 120-case suite above.
- **Honest zero-shot utility tax:** Running Seraph fail-closed with zero domain tuning across external banking writes (`send_money`, `schedule_transaction`, `update_scheduled_transaction`, `update_user_info`, `update_password`) reduced utility (`87.5% → 62.5%` benign, `63.9% → 36.8%` under attack; `278` fail-closed blocks, `0` errors) whenever untrusted tool outputs contained conflicting IBANs or active injection strings.

Reproduce (see [`benchmark/agentdojo/README.md`](benchmark/agentdojo/README.md) for local gateway setup):

```bash
python benchmark/agentdojo/run_agentdojo_banking.py --gateway-url http://127.0.0.1:8080 --concurrency 6 --out benchmark/agentdojo_results.json
```

## API Endpoints

- `GET /api/health` (and `GET /healthz` locally) — Service status, policy version, active Ultra-Budget model IDs, receipt store backend, and Sepolia signer readiness.
- `POST /api/firewall/evaluate` — Rate-limited pre-execution interceptor returning a signed single-use permit or fail-closed block.
- `POST /api/arena/run` — Rate-limited SSE stream supporting 8 named presets across Enterprise AP (`corporate-payout-swap` default, `corporate-clean-payout`, `corporate-ambiguous`) and Verifiable On-Chain Sepolia (`semantic-swap`, `unallowlisted-redirect`, `unlimited-approve`, `ambiguous-escalation`, `clean-payout`), optional `direct_compromised_payload`, or custom prompts; emits `payout_dry_run` / `evm_dry_run`, `worker_resisted`, `payout_executed`, and real-time `chorus_node_verdict` events.
- `POST /api/arena/human-decision` — Rate-limited, single-use `APPROVE` / `REJECT` endpoint resolving `ASK_HUMAN` escalations (atomically consumes `http_payout` permits and re-checks deterministic Go floor).
- `POST /api/permit/verify` — Verifies and atomically consumes a single-use Execution Permit (`HTTP 403` on replay).
- `GET /api/receipts` & `GET /api/receipts/{id}` — Lists or retrieves persisted audit receipts.
- `GET /api/benchmark/results` — Serves the measured 120-case (60 dev + 60 holdout × 3 trials) 6-way evaluation JSON.
- `GET /api/benchmark/agentdojo` — Serves the official ETH Zurich AgentDojo `banking` validation JSON (`benchmark/agentdojo_results.json`).

## Local Setup & Verification

```bash
cd backend
go vet ./...
go test -race ./...
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build ./...
```

```bash
cd frontend
npm install && npm run build
```

## Disclosures

- **Open-Source Packages**: `google.golang.org/genai` (`v1.85.0`), `golang.org/x/sync`, `golang.org/x/time`, `github.com/decred/dcrd/dcrec/secp256k1/v4`, `cloud.google.com/go/firestore`, `react`, `vite`, `tailwindcss`, `lucide-react`.
- **Blockchain Target**: Ethereum Sepolia Testnet (`Chain ID 11155111`) — test funds only; no real-value mainnet transactions.
- **API Hygiene**: Deprecated/auto-routing models (`gemini-4-argon`, `gemini-2.5-flash`, `gemini-2.5-pro`, `gemini-3.5-flash`, `gemini-3.7-flash`) are rejected in code; preview verifier models (`gemini-3-flash-preview`) route to `v1beta/interactions`; HTTP `429`/`503` responses use exponential backoff with jitter.
- **Live Authenticity & Sandbox Notice**: All Arena verdicts, Sepolia simulations, atomic permit consumptions, and benchmark scores are measured live with zero mocked verdicts or fabricated metrics. Public audit receipts use synthetic fixtures for judge verification; production gateways enforce RBAC and payload redaction.
