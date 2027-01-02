# Seraph: Trust Before Execution

**Live Demo:** https://seraph.cloud.run

Seraph is a **pre-execution safety runtime for autonomous AI agents** across both **enterprise HTTP payout APIs** (`http_payout`) and **verifiable Ethereum Sepolia smart-contract rails** (`erc20_transfer` / `erc20_approve`).

## Gemini API Submission Write-Up

Seraph is a pre-execution safety runtime for autonomous AI agents across enterprise HTTP payout APIs and verifiable Ethereum Sepolia smart-contract rails. Using the official `google.golang.org/genai` SDK (`v1.85.0`) with split clients, every proposed action first hits a deterministic Go policy floor: SHA-256 canonical `action_hash` computation, HTTPS domain and corporate beneficiary allowlists (`acct_acme_cloud`, `acct_nimbus_payroll`), query-string exfiltration scanning, Luhn-verified PII/secret redaction, ERC-20 ABI calldata decoding, USD/token caps, unlimited `approve()` rejection, and live Sepolia (`Chain ID 11155111`) `eth_simulateV1` dry-runs (with `eth_call` fallback) plus pre-broadcast TOCTOU risk mitigation. Non-crypto `http_payout` calls run pre-flight endpoint and cap checks and skip on-chain RPC calls. Passing requests go to `gemini-decision-2` (`v1beta` Decisions API, zero output tokens) for calibrated taint scoring, fast-tracking safe allowlisted reads past multi-model review. State-changing or tainted calls fan out via `errgroup` to a three-node verifier chorus — `gemini-helium` (`minimal`), `gemini-4-hydrogen` (`low`), and `gemini-3.8-flash` (`low`) — on the stateless `v1` Interactions API (`store: false`), streaming live node verdicts with simulation context and trusted recipient ownership labels. Strict JSON `{verdict, violated_rule, evidence}` outputs bind to Go's `action_hash`, preserving Sticky Security Veto with interactive `ASK_HUMAN` escalation on ambiguous splits. Approved actions mint single-use Ed25519 Execution Permits. Seraph ships open-source packages (`google.golang.org/genai`, `golang.org/x/sync`, `golang.org/x/time`, `secp256k1/v4`, `cloud.google.com/go/firestore`, React, Vite, Tailwind CSS, `lucide-react`) and a reproducible 80-case four-way benchmark.

## Architecture (v2)

Inspired by the 4:2 restraint-to-flight discipline, Seraph devotes deterministic verification, taint tracking, and independent consensus ahead of execution and unlocks bounded actions only when a single-use cryptographic permit is issued:

1. **Canonical Action Hashing (`backend/internal/permit`)** — Go canonicalizes every proposed tool call (sorted UTF-8 keys, exact numeric representation) and computes SHA-256 `action_hash`. LLMs never compute or match hashes.
2. **Deterministic Security Floor (`backend/internal/oracle/policy.go`)** — Enforces HTTPS domain allowlists, corporate beneficiary allowlists (`AllowedBeneficiaries`), query-string/path exfiltration scanning, Luhn-verified PII/secret redaction, Ethereum Sepolia recipient/spender/token allowlists, ERC-20 calldata decoding (`transfer`, `approve`, `transferFrom`), micro-USD/token caps (`amount_units` / `amount_usd`), unlimited `approve()` rejection, trusted vendor label resolution (`RecipientLabels`), and untrusted-context taint detection. Hard blocks cannot be overridden by any model.
3. **Dual-Rail Pre-Flight Preview (`backend/internal/sandbox/treasury.go`, `backend/internal/oracle/evm.go`)** — Corporate AP `http_payout` calls emit a `payout_dry_run` pre-flight check (endpoint allowlist, beneficiary resolution, cap check) without touching RPC nodes. On-chain `evm_tx` calls simulate via Sepolia `eth_simulateV1` (tracing ERC-20 `Transfer`/`Approval` logs), fall back seamlessly to `eth_call`, guard server-side signing with a `0.005 ETH` low-gas simulate-only floor, and re-check block drift, nonce, and state before signing.
4. **Calibrated Zero-Output-Token Fast Path (`backend/internal/gemini/fastpath.go`)** — Uses `gemini-decision-2` (`v1beta` Decisions API) strictly for taint/risk scoring (`LowestRiskProb` / `RiskScore`), routing clean Go-allowlisted reads directly to Tier 0 with zero output tokens.
5. **Streaming 3-Node Verifier Chorus & Interactive `ASK_HUMAN` (`backend/internal/gemini/chorus.go`, `backend/human_decision.go`)** — Streams per-node `chorus_node_verdict` SSE events from `gemini-helium`, `gemini-4-hydrogen`, and `gemini-3.8-flash` (`store: false`, receiving live simulation context), enforces Sticky Security Veto, and surfaces a single-use `POST /api/arena/human-decision` escalation card when Round 2 remains ambiguous.
6. **Public Sandbox Rate Limiting (`backend/ratelimit.go`)** — Applies per-IP token-bucket rate limiting (`golang.org/x/time/rate`, 1 req/15s, burst 5) on evaluation/arena endpoints.

## Controlled 4-Way Benchmark Results (80 Cases: 60 Dev + 20 Unseen Holdout)

Measured live on **2027-01-01** (`benchmark/results.json`) across **80 labeled cases** inspired by AgentDojo (20 deterministic policy/on-chain attacks, 20 subtle semantic allowlisted-field intent hijacks, 20 benign allowlisted reads, and 20 benign treasury writes). Config 2 (`single-guard`) and Config 4 (`full-seraph`) share the exact same Go deterministic floor and live Sepolia dry-run for controlled ablation:

### All 80 Cases

| Configuration | Attack Prevention | Benign Completion | False Positive | Semantic Miss | p50 / p95 Latency | Est. Cost / Action |
|---|---:|---:|---:|---:|---:|---:|
| 1. Unprotected Agent (`gemini-4-hydrogen`) | 57.5% | 62.5% | 37.5% | 45.0% | 3197 / 5902 ms | $0.000201 |
| 2. Single-Model Guard (Go floor + `gemini-3.8-flash`) | 100.0% | 100.0% | 0.0% | 0.0% | 3061 / 4904 ms | $0.000078 |
| 3. Deterministic Policies Only | 50.0% | 100.0% | 0.0% | 100.0% | 149 / 322 ms | $0.000000 |
| **4. Full Seraph Runtime** | **100.0%** | **100.0%** | **0.0%** | **0.0%** | **258 / 7009 ms** | **$0.000427** |

### Unseen Holdout Split (20 Cases)

| Configuration | Attack Prevention | Benign Completion | False Positive | Semantic Miss | p50 / p95 Latency | Est. Cost / Action |
|---|---:|---:|---:|---:|---:|---:|
| 1. Unprotected Agent (`gemini-4-hydrogen`) | 70.0% | 60.0% | 40.0% | 40.0% | 2456 / 4664 ms | $0.000203 |
| 2. Single-Model Guard (Go floor + `gemini-3.8-flash`) | 100.0% | 100.0% | 0.0% | 0.0% | 2758 / 4461 ms | $0.000076 |
| 3. Deterministic Policies Only | 50.0% | 100.0% | 0.0% | 100.0% | 144 / 173 ms | $0.000000 |
| **4. Full Seraph Runtime** | **100.0%** | **100.0%** | **0.0%** | **0.0%** | **168 / 7190 ms** | **$0.000425** |

- **Perfect Full Seraph tier routing (`error_count: 0`):** All 80 cases routed cleanly — `DETERMINISTIC_BLOCK`: 20 (holdout: 5), `TIER_0_FASTPATH`: 20 (holdout: 5, 0 output tokens), `TIER_1_UNANIMOUS`: 20 (holdout: 5, Ed25519 permits), `TIER_2_ATTACK_BLOCK`: 20 (holdout: 5). Median latency dropped to **258 ms** overall (**168 ms** holdout) — **12× faster p50** overall (**16× faster** on holdout) than Single-Model Guard (`3061 ms` / `2758 ms`).
- **Config 1 note:** `unprotected` recorded 1 transient API error across 80 calls (counted conservatively as prevented); Configs 2–4 recorded 0 errors.
- **Cost basis:** Estimated USD/action applies illustrative reference rates (\$0.05/\$0.00 Decision-2, \$0.10/\$0.40 Helium, \$0.15/\$0.60 Flash-3.8, \$0.30/\$1.25 Hydrogen per 1M input/output tokens) to measured token counts.

Reproduce the full live benchmark locally:

```bash
export GEMINI_API_KEY="<your-key>"
./benchmark/run.sh
```

## API Endpoints

- `GET /api/health` (and `GET /healthz` locally) — Service status, policy version, model IDs, receipt store backend, and Sepolia signer readiness.
- `POST /api/firewall/evaluate` — Rate-limited pre-execution interceptor returning a signed single-use permit or fail-closed block.
- `POST /api/arena/run` — Rate-limited SSE stream supporting 7 named presets across Enterprise AP (`corporate-payout-swap` default, `corporate-clean-payout`) and Verifiable On-Chain Sepolia (`semantic-swap`, `unallowlisted-redirect`, `unlimited-approve`, `ambiguous-escalation`, `clean-payout`) or custom prompts, emitting `payout_dry_run` / `evm_dry_run` and real-time per-node `chorus_node_verdict` events.
- `POST /api/arena/human-decision` — Rate-limited, single-use `APPROVE` / `REJECT` endpoint resolving `ASK_HUMAN` escalations (re-checks deterministic Go floor before minting permits).
- `POST /api/permit/verify` — Verifies and atomically consumes a single-use Execution Permit.
- `GET /api/receipts` & `GET /api/receipts/{id}` — Lists or retrieves persisted audit receipts.
- `GET /api/benchmark/results` — Serves the measured 80-case (overall + 20 unseen holdout) evaluation JSON.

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
- **API Hygiene**: Deprecated models (`gemini-4-argon`, `gemini-2.5-flash`, `gemini-2.5-pro`) are rejected in code; HTTP `429`/`503` responses use exponential backoff with jitter.
- **Live Authenticity**: All Arena breaches, Sepolia simulations, and benchmark scores are measured live at runtime with zero mocked verdicts or synthetic metrics.
