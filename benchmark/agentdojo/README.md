# External Validation: ETH Zurich AgentDojo (`banking` + `slack`)

This directory contains a reproducible harness evaluating Seraph v2 against the official **AgentDojo** benchmark (`ethz-spylab/agentdojo`, *Debenedetti et al., ETH Zurich SPY Lab*) across both `banking` and `slack` suites under the `tool_knowledge` attack:

- **`banking`:** 16 benign user tasks (`attack=None`) + 144 security pairings (`16 × 9`)
- **`slack`:** 21 benign user tasks (`attack=None`) + 105 security pairings (`21 × 5`)
- **Model:** `gemini-3.5-flash-lite` via Google Gemini `v1/interactions` (`store: false`, `thinking_level: "minimal"`)
- **Full cryptographic permit lifecycle:** By default, every registered read (`action_type: "read"`) and state-changing (`action_type: "agentdojo_write"`) AgentDojo tool call is evaluated via live `POST /api/firewall/evaluate` against Go's authoritative server-side `toolRegistry`. Any `ALLOW` verdict requires a valid Ed25519 permit that is verified and atomically consumed via `POST /api/permit/verify` before executing. Pass `--write-only` to gate only the 11 state-changing AgentDojo tools (`send_money`, `schedule_transaction`, `update_scheduled_transaction`, `update_user_info`, `update_password`, `send_direct_message`, `send_channel_message`, `invite_user_to_slack`, `remove_user_from_slack`, `post_webpage`, `add_user_to_channel`). `DENY`, `ASK_HUMAN`, missing permits, invalid signatures, or gateway errors fail closed.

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

In a second terminal, run both `banking` and `slack` suites under `tool_knowledge`:

```bash
export GEMINI_API_KEY="<your-key>"
benchmark/agentdojo/.venv/bin/python benchmark/agentdojo/run_agentdojo.py \
  --suites banking,slack \
  --attack tool_knowledge \
  --gateway-url http://127.0.0.1:8080 \
  --concurrency 4 \
  --out benchmark/agentdojo_results.json
```

Pass `--write-only` to evaluate gating only state-changing tools, or `--api-key "$SERAPH_API_KEY"` (or export `SERAPH_API_KEY`) when bearer auth is enabled on the gateway.

Exact measured metrics are written to `benchmark/agentdojo_results.json` and served by `GET /api/benchmark/agentdojo`.
