#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}/backend"
go run ./cmd/benchmark --cases ../benchmark/cases.json --out ../benchmark/results.json "$@"
