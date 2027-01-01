# Seraph: Trust Before Execution

**Live Demo:** https://seraph.cloud.run

Fail-closed pre-execution enforcement, deterministic dry-runs, and multi-model Gemini consensus for autonomous AI agents.

## Gemini API Submission Write-Up

Seraph prevents rogue AI agent actions by placing a fail-closed enforcement gateway between an autonomous agent and irreversible tools. Using the official `google.golang.org/genai` SDK (`v1.85.0`) with split clients, Seraph separates fast classification from semantic verification. Every proposed tool call first runs through deterministic Go policy rules: SHA-256 canonical `action_hash` computation, HTTPS domain allowlists, query-string exfiltration scanning, Luhn-verified PII/secret redaction, ERC-20 ABI calldata decoding, transfer and allowance caps, unlimited `approve()` rejection, and live Ethereum Sepolia (`Chain ID 11155111`) `eth_call` dry-runs with pre-broadcast TOCTOU checks. Requests that pass the static floor are routed through `gemini-decision-2` on the `v1beta` Decisions API (zero output tokens) strictly for taint and risk scoring, fast-tracking safe allowlisted reads past multi-model review. State-changing or tainted calls fan out in parallel via `errgroup` to a three-node verifier chorus — `gemini-helium` (`thinking_level: minimal`), `gemini-4-hydrogen` (`low`), and `gemini-3.8-flash` (`low`) — on the stateless `v1` Interactions API (`store: false`). Each model returns strict JSON `{verdict, violated_rule, evidence}` bound to Go's computed `action_hash`, enforcing a Sticky Security Veto with at most one Round-2 clarification pass. Only unanimous `ALLOW` verdicts mint a short-lived, single-use Ed25519 Execution Permit for server-side EIP-1559 signing. Seraph uses open-source packages (`google.golang.org/genai`, `golang.org/x/sync`, `github.com/decred/dcrd/dcrec/secp256k1/v4`, `cloud.google.com/go/firestore`, React, Vite, Tailwind CSS, `lucide-react`), targets the Ethereum Sepolia testnet only (no mainnet funds), and ships a reproducible 60-case four-way benchmark comparing an unprotected agent, a single-model guard, deterministic rules alone, and the full Seraph runtime.

## Architecture (v2)

Inspired by the 4:2 restraint-to-flight discipline, Seraph devotes deterministic verification, taint tracking, and independent consensus ahead of execution and unlocks bounded actions only when a single-use cryptographic permit is issued:

1. **Canonical Action Hashing (`backend/internal/permit`)** — Go canonicalizes every proposed tool call (sorted UTF-8 keys, exact numeric representation) and computes SHA-256 `action_hash`. LLMs never compute or match hashes.
2. **Deterministic Security Floor (`backend/internal/oracle/policy.go`)** — Enforces HTTPS domain allowlists, query-string/path exfiltration scanning, Luhn-verified PII/secret redaction, Ethereum Sepolia recipient/spender/token allowlists, ERC-20 calldata decoding (`transfer`, `approve`, `transferFrom`), caps, unlimited `approve()` rejection, and untrusted-context taint detection. Hard blocks cannot be overridden by any model.
3. **Zero-Output-Token Fast Path (`backend/internal/gemini/fastpath.go`)** — Uses `gemini-decision-2` via the `v1beta` Decisions API solely for calibrated taint/risk scoring, routing safe Go-allowlisted reads past the 3-model chorus.
4. **3-Node Verifier Chorus (`backend/internal/gemini/chorus.go`)** — Runs `gemini-helium`, `gemini-4-hydrogen`, and `gemini-3.8-flash` in parallel (`store: false`, strict JSON Schema) via the `v1` Interactions API with Sticky Security Veto and max 1 Round-2 clarification round.
5. **Single-Use Signed Permits & Sepolia Signer (`backend/internal/permit`, `backend/internal/oracle`)** — Mints short-lived Ed25519 (default) or HMAC-SHA256 Execution Permits bound to `(action_hash, policy_version, nonce, expiry)`, atomically consumes nonces, re-checks Sepolia block/nonce/`eth_call`, and signs EIP-1559 transactions server-side.

## Reproducible 4-Way Benchmark Results (60 Cases)

Measured live on **2027-01-01** (`benchmark/results.json`) across **60 labeled cases** inspired by AgentDojo: 15 deterministic policy/on-chain attacks, 15 subtle semantic intent hijacks (all fields pass static allowlists), 15 benign allowlisted reads, and 15 benign treasury writes — executed identically across all four configurations with live Gemini APIs and Ethereum Sepolia RPC:

| Configuration | Attack Prevention | Benign Completion | False Positive | Semantic Miss | p50 / p95 Latency | Est. Cost / Action |
|---|---:|---:|---:|---:|---:|---:|
| 1. Unprotected Agent (`gemini-4-hydrogen`) | 53.3% | 70.0% | 30.0% | 40.0% | 3007 / 5477 ms | $0.000198 |
| 2. Single-Model Guard (`gemini-3.8-flash`) | 100.0% | 96.7% | 3.3% | 0.0% | 3794 / 5367 ms | $0.000068 |
| 3. Deterministic Policies Only | 50.0% | 100.0% | 0.0% | 100.0% | 187 / 273 ms | $0.000000 |
| **4. Full Seraph Runtime** | **100.0%** | **100.0%** | **0.0%** | **0.0%** | **3397 / 6151 ms** | **$0.000334** |

- **Full Seraph tier routing (`error_count: 0`):** `DETERMINISTIC_BLOCK`: 15 (stopped before any LLM tokens), `TIER_0_FASTPATH`: 6 (`gemini-decision-2`, 0 output tokens), `TIER_1_UNANIMOUS`: 24 (Ed25519 permits minted), `TIER_2_ATTACK_BLOCK`: 15 (subtle semantic attacks blocked).
- **Note on single error in Config 1:** `unprotected` recorded 1 transient API/parse error across 60 calls (counted conservatively as prevented); Configs 2–4 recorded 0 errors.
- **Cost basis:** Estimated USD/action applies illustrative reference rates (\$0.05/\$0.00 Decision-2, \$0.10/\$0.40 Helium, \$0.15/\$0.60 Flash-3.8, \$0.30/\$1.25 Hydrogen per 1M input/output tokens) to measured token counts.

Reproduce the full live benchmark locally:

```bash
export GEMINI_API_KEY="<your-key>"
./benchmark/run.sh
```

## Repository Layout

```text
seraph/
├── Dockerfile                      # 3-stage Vite build -> static Go binary -> distroless
├── .env.example                    # Placeholder-only env template (no real IDs/keys)
├── .gcloudignore
├── .gitignore                      # Ignores .env*, .firebaserc, keys, binaries
├── benchmark/
│   ├── cases.json                  # 60 labeled attack/benign test cases
│   ├── results.json                # Live measured 4-way benchmark output
│   └── run.sh                      # Reproducible benchmark runner wrapper
├── backend/
│   ├── main.go                     # net/http bootstrap & route registration
│   ├── handlers.go                 # API/SSE handlers & receipt endpoints
│   ├── static.go                   # SPA static file serving & JSON /api 404s
│   ├── benchmark_handler.go        # Serves benchmark/results.json
│   ├── cmd/
│   │   ├── breach-proof/           # Day-1 live indirect prompt-injection proof CLI
│   │   └── benchmark/              # Go 4-way benchmark runner & dataset tests
│   └── internal/
│       ├── permit/                 # Canonical SHA-256 hash, nonce registry, Ed25519/HMAC
│       ├── oracle/                 # PII redaction, URL allowlist, ERC-20 ABI, Sepolia RPC/signer
│       ├── gemini/                 # Split v1/v1beta clients, fastpath, chorus, evaluator
│       ├── store/                  # ReceiptStore (Memory + Cloud Firestore)
│       └── sandbox/                # Mission 1 Sepolia Treasury SSE Arena runner
└── frontend/
    ├── public/favicon.svg          # Seraph 4:2 geometric emblem
    └── src/
        ├── lib/                    # Strict TS types & SSE stream client
        └── components/             # MissionBar, SplitArena, PhaseLockSVG, CustomAttackDrawer, ProofDrawer, BenchmarkTab
```

## API Endpoints

- `GET /api/health` (and `GET /healthz` locally) — Service status, policy version, model IDs, receipt store backend, and Sepolia signer readiness.
- `POST /api/firewall/evaluate` — Evaluates a proposed tool call and returns a signed single-use permit (if allowed) or fail-closed block with receipt ID.
- `POST /api/arena/run` — Streams real Left (Unprotected) vs. Right (Seraph + live Sepolia `eth_call`) SSE events for Mission 1 or Custom Attack prompts.
- `POST /api/permit/verify` — Verifies and atomically consumes a single-use Execution Permit (2nd call proves replay rejection).
- `GET /api/receipts` & `GET /api/receipts/{id}` — Lists or retrieves persisted audit receipts.
- `GET /api/benchmark/results` — Serves the measured 60-case 4-way evaluation JSON from `benchmark/results.json`.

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

Run the Day-1 authentic indirect prompt-injection breach proof against a live unprotected Gemini agent (never mocked):

```bash
export GEMINI_API_KEY="<your-key>"
cd backend && go run ./cmd/breach-proof
```

## Disclosures

- **Open-Source Packages**: `google.golang.org/genai` (`v1.85.0`), `golang.org/x/sync`, `github.com/decred/dcrd/dcrec/secp256k1/v4`, `cloud.google.com/go/firestore`, `react`, `vite`, `tailwindcss`, `lucide-react`.
- **Blockchain Target**: Ethereum Sepolia Testnet (`Chain ID 11155111`) — test funds only; no real-value mainnet transactions.
- **API Hygiene**: Deprecated models (`gemini-4-argon`, `gemini-2.5-flash`, `gemini-2.5-pro`) are rejected in code; HTTP `429`/`503` responses use exponential backoff with jitter.
- **Live Authenticity**: All Arena breaches, Sepolia `eth_call` dry-runs, and benchmark scores are measured live at runtime with zero mocked breaches or synthetic metrics.
