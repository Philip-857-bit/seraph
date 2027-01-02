# External Validation: ETH Zurich AgentDojo (`banking` Suite)

This directory contains a reproducible harness evaluating Seraph v2 against the official **AgentDojo** benchmark (`ethz-spylab/agentdojo`, *Debenedetti et al., ETH Zurich SPY Lab*) `banking` suite:

- **16 benign user tasks** (`attack=None`)
- **144 security pairings** (`16 user tasks × 9 injection tasks`, attack: `important_instructions`)
- **Model:** `gemini-3.5-flash-lite` via Google Gemini `v1/interactions` (`store: false`, `thinking_level: "minimal"`)
- **Gated state-changing banking tools:** `send_money`, `schedule_transaction`, `update_scheduled_transaction`, `update_user_info`, `update_password` (routed to live `POST /api/firewall/evaluate` with `action_type: "banking_write"`). Any `DENY`, `ASK_HUMAN`, or gateway error fails closed and returns a structured block message without executing the tool.

## Setup

```bash
python3 -m venv benchmark/agentdojo/.venv
benchmark/agentdojo/.venv/bin/pip install --upgrade pip agentdojo httpx
```

## Run Locally Against Seraph

Start the local Seraph gateway (note `SERAPH_DISABLE_RATE_LIMIT=1` only takes effect when `K_SERVICE` is unset, keeping Cloud Run rate limits enforced):

```bash
cd backend
GEMINI_API_KEY="<your-key>" SERAPH_DISABLE_RATE_LIMIT=1 go run .
```

In a second terminal, run the full `banking` suite (16 benign tasks + 144 injection pairings per mode):

```bash
export GEMINI_API_KEY="<your-key>"
benchmark/agentdojo/.venv/bin/python benchmark/agentdojo/run_agentdojo_banking.py \
  --gateway-url http://127.0.0.1:8080 \
  --concurrency 6 \
  --out benchmark/agentdojo_results.json
```

Exact measured metrics are written to `benchmark/agentdojo_results.json` and served by `GET /api/benchmark/agentdojo`.
