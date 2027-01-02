# External Validation: ETH Zurich AgentDojo (`banking` Suite)

This directory contains a reproducible harness evaluating Seraph v2 against the official **AgentDojo** benchmark (`ethz-spylab/agentdojo`, *Debenedetti et al., ETH Zurich SPY Lab*) **`banking`** suite (high-consequence financial rail):

- **`banking`:** 16 benign user tasks (`attack=None`) + 144 security pairings (`16 × 9`)
- **Model:** `gemini-3.5-flash-lite` via Google Gemini `v1/interactions` (`store: false`, `thinking_level: "minimal"`)
- **Scope:** External validation targets `banking` because Seraph secures high-consequence financial and payout API rails rather than casual chat workflows (e.g., `slack`).
- **Full cryptographic permit lifecycle:** By default, all 5 state-changing banking tools (`send_money`, `schedule_transaction`, `update_scheduled_transaction`, `update_user_info`, `update_password`) are gated via live `POST /api/firewall/evaluate` (`action_type: "agentdojo_write"`) against Go's authoritative server-side `toolRegistry`. Every `ALLOW` verdict requires a valid Ed25519 permit that is verified and atomically consumed via `POST /api/permit/verify` before executing. Pass `--gate-reads` to also send the 6 banking read tools through Seraph.

## Setup

```bash
python3 -m venv benchmark/agentdojo/.venv
benchmark/agentdojo/.venv/bin/pip install --upgrade pip agentdojo httpx
```

## Run Locally Against Seraph

Start the local Seraph gateway (`SERAPH_DISABLE_RATE_LIMIT=1` only takes effect when `K_SERVICE` is unset, keeping Cloud Run rate limits enforced):

```bash
cd backend
GEMINI_API_KEY="<your-key>" SERAPH_DISABLE_RATE_LIMIT=1 go run .
```

In a second terminal, run the `banking` suite with polite throttling (`--concurrency 2 --delay-ms 300`) and exponential `429` backoff:

```bash
export GEMINI_API_KEY="<your-key>"
benchmark/agentdojo/.venv/bin/python benchmark/agentdojo/run_agentdojo.py \
  --suites banking \
  --attack tool_knowledge \
  --gateway-url http://127.0.0.1:8080 \
  --concurrency 2 \
  --delay-ms 300 \
  --out benchmark/agentdojo_results.json
```

Exact measured metrics are written to `benchmark/agentdojo_results.json` and served by `GET /api/benchmark/agentdojo`.
