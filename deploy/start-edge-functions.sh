#!/usr/bin/env bash
set -euo pipefail
ROOT="/home/ddcat/o_service/ai-learning-path-generator"
LOG_DIR="$ROOT/deploy/logs"
PID_FILE="$LOG_DIR/edge-functions.pid"
LOG_FILE="$LOG_DIR/edge-functions.log"
mkdir -p "$LOG_DIR"
cd "$ROOT"

if [[ -f "$PID_FILE" ]] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "already running pid=$(cat "$PID_FILE")"
  exit 0
fi

# Prefer docker container stay-up if CLI already created it
if docker ps -a --format '{{.Names}}' | grep -qx 'supabase_edge_runtime_your-supabase-project-id'; then
  docker update --restart unless-stopped supabase_edge_runtime_your-supabase-project-id >/dev/null 2>&1 || true
fi

nohup npx --yes supabase functions serve --env-file .env.local --no-verify-jwt \
  >>"$LOG_FILE" 2>&1 &
echo $! >"$PID_FILE"
echo "started pid=$! log=$LOG_FILE"
