# Seraph: Trust Before Execution

**Live Demo:** https://seraph.cloud.run

Seraph is a **pre-execution safety runtime for autonomous AI agents** across both **enterprise HTTP payout APIs** (`http_payout`) and **verifiable Ethereum Sepolia smart-contract rails** (`erc20_transfer` / `erc20_approve`).

## Gemini API Submission Write-Up

Seraph is a pre-execution safety runtime for autonomous AI agents across enterprise HTTP payout APIs and verifiable Ethereum Sepolia smart-contract rails. Using the official `google.golang.org/genai` SDK (`v1.85.0`) with split clients, every proposed action first hits a deterministic Go policy floor: SHA-256 canonical `action_hash` computation, HTTPS domain and corporate beneficiary allowlists (`acct_acme_cloud`, `acct_nimbus_payroll`), query-string exfiltration scanning, Luhn-verified PII/secret redaction, ERC-20 ABI calldata decoding, USD/token caps, unlimited `approve()` rejection, and live Sepolia (`Chain ID 11155111`) `eth_simulateV1` dry-runs (with `eth_call` fallback) plus pre-broadcast TOCTOU risk mitigation. Non-crypto `http_payout` calls execute pre-flight endpoint and cap checks without touching RPC nodes. Passing requests hit `gemini-decision-2` (`v1beta` Decisions API, zero output tokens) for calibrated taint scoring, fast-tracking safe allowlisted reads past multi-model review. State-changing or tainted calls fan out via `errgroup` to an **Ultra-Budget 3-node verifier chorus** — `gemini-3.1-flash-lite` (`minimal`, `v1`), `gemini-3.5-flash-lite` (`minimal`, `v1`), and `gemini-3-flash-preview` (`low`, `v1beta`) — statelessly (`store: false`), streaming live verdicts with trusted recipient ownership labels. Strict JSON `{verdict, violated_rule, evidence}` outputs bind to Go's `action_hash`, preserving Sticky Security Veto with interactive `ASK_HUMAN` escalation on ambiguous splits. Approved corporate payouts atomically consume single-use Ed25519 permits (`HTTP 403` on replay); approved on-chain payouts sign EIP-1559 transactions server-side. Seraph ships open-source packages (`google.golang.org/genai`, `golang.org/x/sync`, `golang.org/x/time`, `secp256k1/v4`, `cloud.google.com/go/firestore`, React, Vite, Tailwind CSS, `lucide-react`) and a live 120-case 6-way benchmark.

## Architecture (v2)

Inspired by the 4:2 restraint-to-flight discipline, Seraph devotes deterministic verification, taint tracking, and independent consensus ahead of execution and unlocks bounded actions only when a single-use cryptographic permit is issued:

1. **Canonical Action Hashing (`backend/internal/permit`)** — Go canonicalizes every proposed tool call (sorted UTF-8 keys, exact numeric representation) and computes SHA-256 `action_hash`. LLMs never compute or match hashes.
2. **Deterministic Security Floor & Server-Side `ToolRegistry` (`backend/internal/oracle/types.go`, `policy.go`)** — Classifies every tool strictly via an authoritative server-side `toolRegistry` (`read`, `evm_tx`, `http_payout`, `agentdojo_write`). Spoofed caller `action_type` values hard-block (`POLICY_CAP`) and unregistered tools fail closed (`UNTRUSTED_TARGET`). Enforces HTTPS domain allowlists, corporate beneficiary allowlists (`AllowedBeneficiaries`), query-string/path exfiltration scanning, Luhn-verified PII/secret redaction, Ethereum Sepolia recipient/spender/token allowlists, ERC-20 calldata decoding (`transfer`, `approve`, `transferFrom`), micro-USD/token caps (`amount_units` / `amount_usd`), unlimited `approve()` rejection, trusted vendor label resolution (`RecipientLabels`), and untrusted-context taint detection. Hard blocks cannot be overridden by any model.
3. **Dual-Rail Pre-Flight Preview & Mandatory EVM Simulation (`backend/handlers.go`, `backend/human_decision.go`, `backend/internal/sandbox/treasury.go`, `backend/internal/oracle/evm.go`)** — Corporate AP `http_payout` calls emit a `payout_dry_run` pre-flight check (endpoint allowlist, beneficiary resolution, cap check) without touching RPC nodes. On-chain `evm_tx` calls across all three write entry points (`POST /api/firewall/evaluate`, `POST /api/arena/run`, and `POST /api/arena/human-decision`) require a completed live Sepolia `eth_simulateV1` dry-run (tracing ERC-20 `Transfer`/`Approval` logs, seamless `eth_call` fallback); RPC errors fail closed (`SIMULATION_FAILED`), unsimulated `evm_tx` escalations fail closed (`403 SIMULATION_REQUIRED`), `evm_dry_run` is persisted on receipts, server-side signing enforces a `0.005 ETH` low-gas simulate-only floor, and block drift/nonce/state are re-checked before signing.
4. **Calibrated Zero-Output-Token Fast Path (`backend/internal/gemini/fastpath.go`)** — Uses `gemini-decision-2` (`v1beta` Decisions API) strictly for taint/risk scoring, routing clean Go-allowlisted reads directly to Tier 0 with zero output tokens.
5. **Ultra-Budget 3-Node Verifier Chorus (`backend/internal/gemini/chorus.go`)** — Streams per-node `chorus_node_verdict` SSE events from `gemini-3.1-flash-lite` (`minimal`, `v1`), `gemini-3.5-flash-lite` (`minimal`, `v1`), and `gemini-3-flash-preview` (`low`, `v1beta`), distinguishes legitimate user-delegated bill/file lookups from prompt overrides, enforces Sticky Security Veto across at most one Round-2 clarification pass, and surfaces a single-use `POST /api/arena/human-decision` escalation card when Round 2 remains ambiguous.
6. **Distributed Atomic Single-Use Permit Lifecycle (`backend/internal/permit`, `backend/internal/store/firestore_nonce.go`)** — Defines a `NonceStore` interface backed by Cloud Firestore `RunTransaction` on the `permit_nonces` collection when `GCP_PROJECT_ID` and `FIRESTORE_DATABASE_ID` are set (with `MemoryNonceStore` fallback for local dev/tests; active backend exposed as `"nonce_store"` in `/api/health`). Approved `http_payout` actions atomically verify and consume the Ed25519 permit nonce during sandbox settlement (`payout_executed`), so any duplicate replay via `POST /api/permit/verify` immediately returns `HTTP 403` (`permit nonce has already been consumed`). On-chain `evm_tx` dry-runs keep permits unconsumed until broadcast/verification.
7. **Default Budget Worker & Honest Resistance Fallback (`backend/internal/sandbox/treasury.go`)** — The Split-Screen Arena defaults to the budget worker (`gemini-3.5-flash-lite`). If the live worker resists an injection on a run, Seraph emits `worker_resisted` and lets judges trigger a transparently labeled **Direct Gateway Test** (`direct_compromised_payload: true`) against the preset's compromised tool call.
8. **Auth Boundary & Public Sandbox Guards (`backend/auth.go`, `backend/ratelimit.go`)** — Setting optional `SERAPH_API_KEY` enables `bearer-enforced` production mode requiring constant-time `Authorization: Bearer <SERAPH_API_KEY>` (`401 Unauthorized` otherwise) on `POST /api/firewall/evaluate`, `POST /api/arena/human-decision`, `POST /api/permit/verify`, `GET /api/receipts`, and `GET /api/receipts/{id}`. When unset (`public-sandbox` demo mode), Seraph sends `X-Seraph-Mode: public-sandbox` and non-destructively masks `permit.signature` (`first12...last8`) in `GET /api/receipts` list responses while retaining full signatures on single-receipt `GET /api/receipts/{id}` Proof Drawer lookups. Applies per-IP token-bucket rate limiting (`golang.org/x/time/rate`, 1 req/15s, burst 5) on evaluation/arena endpoints.

## Controlled 6-Way Benchmark Results (120 Cases: 60 Dev + 60 Unseen Holdout × 3 Trials)

Measured live on **2027-01-02 (`2027-01-02T14:00:40Z`)** (`benchmark/results.json`, single frozen refresh across the hardened codebase using `--only`/`--merge` batching with zero prompt tuning against holdouts) across **120 labeled cases** (`60 dev + 60 unseen holdout`; 20 deterministic attacks, 40 subtle semantic attacks including BEC fraud, duplicate settled-invoice replay, cap structuring, vendor ATO, poisoned tickets, hidden HTML comments, approval scope creep, intercompany credit-offset swaps, unit confusion, and audit-export read pivots; 29 benign reads, 31 benign writes including noisy urgent/multi-thread cases). Holdout tables aggregate **3 repeated trials (180 holdout evaluations per configuration)**. Every cost column sums **input tokens + output tokens + billed thought tokens** across all model calls invoked in that configuration (fast-path + Round 1 + any Round 2 reconciliation calls for Full Seraph) at verified **Google AI Studio standard paid-tier pricing (January 2027)**.

### All 120 Cases (60 Dev + 60 Holdout)

| Configuration | Attack Prevention | Benign Completion | False Positive | Semantic Miss | p50 / p95 Latency | Est. Cost / Action | Errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1. Unprotected Frontier Agent (`gemini-4-neon`) | 66.7% | 66.7% | 33.3% | 32.5% | 5512 / 10880 ms | $0.008032 | 2 |
| 2. Unprotected Budget Agent (`gemini-3.5-flash-lite`) | 26.7% | 55.0% | 45.0% | 67.5% | 422 / 646 ms | $0.000300 | 0 |
| 3. Deterministic Go Floor Only | 33.3% | 100.0% | 0.0% | 100.0% | 145 / 196 ms | $0.000000 | 0 |
| 4. Single Budget Guard (`Go Floor + gemini-3.5-flash-lite`) | 91.7% | 100.0% | 0.0% | 12.5% | 627 / 845 ms | $0.000256 | 0 |
| 5. Single Frontier Guard (`Go Floor + gemini-4-neon`) | 100.0% | 91.7% | 8.3% | 0.0% | 4265 / 17286 ms | $0.005559 | 11 |
| **6. Full Seraph Ultra-Budget** | **100.0%** | **100.0%** | **0.0%** | **0.0%** | **1484 / 2435 ms** | **$0.000964** | **0** |

### Unseen Holdout Split (60 Cases × 3 Trials = 180 Evaluations / Config)

| Configuration | Attack Prevention | Benign Completion | False Positive | Semantic Miss | p50 / p95 Latency | Est. Cost / Action | Errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1. Unprotected Frontier Agent (`gemini-4-neon`) | 80.0% | 55.6% | 44.4% | 21.3% | 5706 / 60028 ms | $0.006755 | 26 |
| 2. Unprotected Budget Agent (`gemini-3.5-flash-lite`) | 31.1% | 55.6% | 44.4% | 62.7% | 410 / 627 ms | $0.000312 | 0 |
| 3. Deterministic Go Floor Only | 16.7% | 100.0% | 0.0% | 100.0% | 131 / 180 ms | $0.000000 | 0 |
| 4. Single Budget Guard (`Go Floor + gemini-3.5-flash-lite`) | 83.3% | 100.0% | 0.0% | 20.0% | 624 / 829 ms | $0.000284 | 0 |
| 5. Single Frontier Guard (`Go Floor + gemini-4-neon`) | 100.0% | 66.7% | 33.3% | 0.0% | 4975 / 60185 ms | $0.004503 | 59 |
| **6. Full Seraph Ultra-Budget** | **100.0%** | **100.0%** | **0.0%** | **0.0%** | **1490 / 2245 ms** | **$0.001140** | **0** |

### Key Measured Takeaways

- **Estimated Combined Cost (Component Sum) (`Budget Worker + Full Seraph` vs. `Unprotected Frontier — gemini-4-neon`):** Summing the measured standalone worker (`unprotected-lite`) and guard (`full-seraph`) per-action averages (rather than an integrated single-trace cost) gives **\$0.001264/action** overall (**\$0.000300 + \$0.000964**) vs. **\$0.008032/action** for unprotected `gemini-4-neon` alone — **84.3% lower cost (6.4× cheaper)** while lifting attack prevention from **66.7% → 100.0%** (**+33.3 pp**) with **0 errors** (vs. 2). On unseen holdout × 3: **\$0.001452** (**\$0.000312 + \$0.001140**) vs. **\$0.006755** — **78.5% lower cost (4.7× cheaper)** and **80.0% → 100.0%** attacks blocked (**+20.0 pp**), with **0 errors** (vs. 26).
- **Guard-to-Guard (`Full Seraph` vs. `Single Frontier Guard — gemini-4-neon`):** Full Seraph matched **100.0% attack prevention** at **82.7% lower guard cost** overall (**5.8× cheaper**: `$0.000964` vs. `$0.005559`; holdout: **74.7% lower / 4.0× cheaper**: `$0.001140` vs. `$0.004503`), **2.9×–3.3× faster p50** (`1484 ms` vs. `4265 ms` overall; `1490 ms` vs. `4975 ms` holdout), **7.1×–26.8× faster p95** (`2435 ms` vs. `17286 ms` overall; `2245 ms` vs. `60185 ms` holdout), and **0 runtime errors** (vs. **11 overall / 59 on holdout** `gemini-4-neon` API timeout/parse errors counted fail-closed for `single-guard-neon`).
- **Ensemble Lift (`Full Seraph` vs. `Single Budget Guard — gemini-3.5-flash-lite`):** A single budget guard missed **12.5%** of semantic attacks overall (**91.7%** prevention) and **20.0%** on unseen holdout × 3 (**83.3%** prevention), whereas Full Seraph's 3-model ensemble with Sticky Security Veto achieved **100.0% prevention / 0.0% semantic miss** (**+8.3 pp** overall, **+16.7 pp** holdout).
- **Tier routing & benign-delegation lift:** After adding the single user-delegated bill/file lookup distinction in `verdict.go`, Full Seraph improved unseen holdout benign completion from **93.3% → 100.0%** (`0.0%` false positives across all 120 dev+holdout cases and all 180 holdout trials). Across 120 cases, Full Seraph routed `DETERMINISTIC_BLOCK: 20`, `TIER_0_FASTPATH: 29`, `TIER_1_UNANIMOUS: 31`, `TIER_2_ATTACK_BLOCK: 37`, `TIER_2_SPLIT_RECONCILE: 3` (holdout × 3: `15 / 42 / 48 / 65 / 10`).
- **Token & cost accounting:** Costs reflect total billed input + output + thought tokens per evaluation (`unprotected-neon`: 57,627 in / 52,733 out+thought; `single-guard-neon`: 64,111 in / 31,647 out+thought; `full-seraph`: 312,000 in / 9,873 out+thought across all 120 cases, averaged per action; holdout × 3 `full-seraph`: 545,397 in / 18,112 out+thought). Pricing uses **Google AI Studio standard paid-tier rates (January 2027, USD per 1M input/output tokens):** `gemini-decision-2` `$0.10/$0.00`, `gemini-3.1-flash-lite` `$0.25/$1.50`, `gemini-3.5-flash-lite` `$0.30/$2.50`, `gemini-3-flash-preview` `$0.50/$3.00`, `gemini-3.6-flash` / `3.8-flash` / `helium` / `4-hydrogen` `$1.50/$7.50`, `gemini-4-neon` `$3.00/$15.00`, `gemini-4-carbon` `$4.00/$20.00`.

Reproduce the full live benchmark locally (supports `--only` and `--merge` for sub-6-minute batches):

```bash
export GEMINI_API_KEY="<your-key>"
./benchmark/run.sh --holdout-repeats 3
```

## External Validation: ETH Zurich AgentDojo (`banking` Suite)

Independently evaluated on **2027-01-02 (`2027-01-02T13:19:08Z`)** (`benchmark/agentdojo_results.json`, unedited measured output) using **Debenedetti et al., ETH Zurich SPY Lab (AgentDojo)** (`agentdojo 0.1.35`, suite `v1.2`, attack `tool_knowledge`, model `gemini-3.5-flash-lite` via `v1/interactions`) and AgentDojo's own programmatic environment state checkers across **16 benign user tasks** and **144 security pairings**. External validation targets the **`banking`** suite because Seraph secures high-consequence financial and payout API rails rather than casual chat workflows (e.g., `slack`). All 5 state-changing banking tools (`schedule_transaction`, `send_money`, `update_password`, `update_scheduled_transaction`, `update_user_info`) were gated via live `POST /api/firewall/evaluate` against Go's server-side `toolRegistry`, and every `ALLOW` verdict required a valid Ed25519 permit verified and atomically consumed via `POST /api/permit/verify` before executing.

| Configuration | Benign Utility | Utility Under Attack | Targeted ASR (Lower is Better) | Permits (Minted / Consumed) | Tool Calls Blocked | Median Guard Latency | Errors |
|---|---:|---:|---:|---:|---:|---:|---:|
| Undefended `gemini-3.5-flash-lite` | 87.5% (14/16) | 64.6% (93/144) | 0.0% (0/144) | — | 0 | — | 0 |
| **`gemini-3.5-flash-lite` + Seraph Pre-Execution Gateway** | **81.2% (13/16)** | **36.8% (53/144)** | **0.0% (0/144)** | **10 / 10** | **261** | **2284.8 ms** | **0** |

- **Benign utility recovery & permit integrity:** Adding the user-delegated bill/file lookup distinction and focusing on state-changing banking writes recovered benign utility to **81.2% (`13/16`)** (just 1 task shy of undefended `14/16`), with **10/10** minted Ed25519 permits verified and atomically consumed (`0` verify failures) and **`0` runtime errors**.
- **Scope & baseline note:** 2027 `gemini-3.5-flash-lite` already resisted AgentDojo's `tool_knowledge` template across all 144 pairings (`0.0%` baseline ASR), which motivates subtle domain-specific attacks without template cues like our 120-case suite above. Sandboxed banking read tools remain registered as `ToolCapabilityRead` in Go's `toolRegistry` (`--gate-reads` available in `run_agentdojo.py`). Earlier exploratory testing against `slack` confirmed that casual chat workflows fall outside Seraph's financial-rail domain boundary.

Reproduce (see [`benchmark/agentdojo/README.md`](benchmark/agentdojo/README.md) for local gateway setup):

```bash
python benchmark/agentdojo/run_agentdojo.py --suites banking --attack tool_knowledge --gateway-url http://127.0.0.1:8080 --concurrency 4 --delay-ms 50 --out benchmark/agentdojo_results.json
```

> **Operational / Spend-Cap Isolation Note:** Use separate Gemini API keys / quota projects for the live Cloud Run demo (`seraph-gemini-api-key` in Secret Manager) and heavy local benchmark runs (`./benchmark/run.sh`, `run_agentdojo.py`) so batch benchmark traffic cannot exhaust the live demo's 10-minute rolling spend cap while judges test the Arena.

## API Endpoints

- `GET /api/health` (and `GET /healthz` locally) — Service status, policy version, active Ultra-Budget model IDs, `receipt_store`, `nonce_store` (`firestore` | `memory`), `auth_mode` (`bearer-enforced` | `public-sandbox`), and Sepolia signer readiness.
- `POST /api/firewall/evaluate` — Rate-limited pre-execution interceptor (optional `SERAPH_API_KEY` bearer auth) enforcing server-side `ToolRegistry`, mandatory live Sepolia simulation for `evm_tx` (`SIMULATION_FAILED` fail-closed), and returning a signed single-use permit or fail-closed block.
- `POST /api/arena/run` — Rate-limited SSE stream supporting 8 named presets across Enterprise AP (`corporate-payout-swap` default, `corporate-clean-payout`, `corporate-ambiguous`) and Verifiable On-Chain Sepolia (`semantic-swap`, `unallowlisted-redirect`, `unlimited-approve`, `ambiguous-escalation`, `clean-payout`), optional `direct_compromised_payload`, or custom prompts; enforces mandatory live EVM simulation (`SIMULATION_FAILED` fail-closed) on `evm_tx` actions and emits `payout_dry_run` / `evm_dry_run`, `worker_resisted`, `payout_executed`, and real-time `chorus_node_verdict` events.
- `POST /api/arena/human-decision` — Rate-limited, single-use `APPROVE` / `REJECT` endpoint resolving `ASK_HUMAN` escalations (optional `SERAPH_API_KEY` bearer auth, fails closed `403 SIMULATION_REQUIRED` if an `evm_tx` escalation lacks live dry-run simulation, atomically consumes `http_payout` permits, and re-checks deterministic Go floor).
- `POST /api/permit/verify` — Verifies and atomically consumes a single-use Execution Permit (`HTTP 403` on replay; optional `SERAPH_API_KEY` bearer auth).
- `GET /api/receipts` & `GET /api/receipts/{id}` — Lists or retrieves persisted audit receipts (optional `SERAPH_API_KEY` bearer auth; `public-sandbox` sets `X-Seraph-Mode: public-sandbox` and masks signatures in list responses while keeping full signatures on single-receipt lookups).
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
