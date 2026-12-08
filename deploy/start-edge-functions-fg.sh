#!/usr/bin/env bash
set -euo pipefail
cd /home/ddcat/o_service/ai-learning-path-generator
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${PATH:-}"
# Keep docker edge container restartable
docker update --restart unless-stopped supabase_edge_runtime_your-supabase-project-id >/dev/null 2>&1 || true
exec npx --yes supabase functions serve --env-file .env.local --no-verify-jwt
