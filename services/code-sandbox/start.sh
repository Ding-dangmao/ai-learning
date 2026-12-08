#!/usr/bin/env bash
# Start TOPC article code sandbox on :5010 (local bwrap preferred).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

PORT="${SANDBOX_PORT:-5010}"
MODE="${SANDBOX_MODE:-local}"

if [[ ! -d .venv ]]; then
  python3 -m venv .venv
  .venv/bin/pip install -U pip
  .venv/bin/pip install -r requirements.txt
fi

export SANDBOX_MODE="$MODE"
export SANDBOX_TIMEOUT="${SANDBOX_TIMEOUT:-3}"
export SANDBOX_RATE_LIMIT="${SANDBOX_RATE_LIMIT:-30}"
export SANDBOX_MAX_CONCURRENT="${SANDBOX_MAX_CONCURRENT:-3}"

exec .venv/bin/uvicorn main:app --host 0.0.0.0 --port "$PORT" --log-level info
