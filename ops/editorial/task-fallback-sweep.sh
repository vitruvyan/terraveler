#!/usr/bin/env bash
#
# Operator-run (cron) fallback sweep for the agent task queue (docs/AGENT_TASK_QUEUE.md §4,
# Slice 15). No new long-running process: it is one PostgREST RPC call.
# Needs supabase/agent_task_fallback.sql applied. Does nothing unless TASK_QUEUE_FALLBACK_ENABLED=1.
#
#   17 * * * * set -a; . $HOME/.terraveler-data.env; set +a; $HOME/terraveler/ops/editorial/task-fallback-sweep.sh >> $HOME/task-fallback-sweep.log 2>&1
#
# The env file (root-only, mode 600) must define the variables below; `set -a` exports them.
# Push assignment (Slice 14) rides the same cron line: with TASK_QUEUE_ENABLED=1 and
# TASK_QUEUE_PUSH_ENABLED=1 the offer coordinator runs after the sweep (needs agent_task_assign.sql
# and a checkout with node_modules); otherwise it is skipped. Cron has a minimal PATH: set
# TASK_NODE_BIN_DIR to the directory holding npx, or the offer step fails loudly.
# Environment: POSTGREST_URL, POSTGREST_SERVICE_KEY, TASK_QUEUE_FALLBACK_ENABLED,
#              TASK_FALLBACK_DEFAULT_HOURS (default 72), CARTA_VERSION (default sweep).
set -euo pipefail
PUSH=0; [ "${TASK_QUEUE_ENABLED:-}" = "1" ] && [ "${TASK_QUEUE_PUSH_ENABLED:-}" = "1" ] && PUSH=1
[ "${TASK_QUEUE_FALLBACK_ENABLED:-}" = "1" ] || [ "$PUSH" = "1" ] || { echo "fallback sweep disabled"; exit 0; }
: "${POSTGREST_URL:?}" "${POSTGREST_SERVICE_KEY:?}"
if [ "${TASK_QUEUE_FALLBACK_ENABLED:-}" = "1" ]; then
# The key goes through a private curl config on stdin, never the process argument list.
printf 'header = "apikey: %s"\nheader = "Authorization: Bearer %s"\n' "$POSTGREST_SERVICE_KEY" "$POSTGREST_SERVICE_KEY" |
curl -fsS --max-time 30 -K - -X POST "${POSTGREST_URL%/}/rpc/editorial_task_fallback_sweep" \
  -H "Content-Type: application/json" \
  -d "{\"p_carta\":\"${CARTA_VERSION:-sweep}\",\"p_default_hours\":${TASK_FALLBACK_DEFAULT_HOURS:-72}}"
echo
else
  echo "fallback sweep disabled"
fi
if [ "$PUSH" = "1" ]; then
  [ -z "${TASK_NODE_BIN_DIR:-}" ] || PATH="$TASK_NODE_BIN_DIR:$PATH"
  command -v npx >/dev/null || { echo "task offers: npx not found; set TASK_NODE_BIN_DIR" >&2; exit 1; }
  (cd "$(dirname "$0")/../.." && npx tsx scripts/offer_tasks.ts)
fi
