#!/usr/bin/env bash
#
# Operator-run (cron) fallback sweep for the agent task queue (docs/AGENT_TASK_QUEUE.md §4,
# Slice 15). No new long-running process: it is one PostgREST RPC call.
# Needs supabase/agent_task_fallback.sql applied. Does nothing unless TASK_QUEUE_FALLBACK_ENABLED=1.
#
#   17 * * * * . $HOME/.terraveler-data.env && $HOME/terraveler/ops/editorial/task-fallback-sweep.sh >> $HOME/task-fallback-sweep.log 2>&1
#
# Environment: POSTGREST_URL, POSTGREST_SERVICE_KEY, TASK_QUEUE_FALLBACK_ENABLED,
#              TASK_FALLBACK_DEFAULT_HOURS (default 72), CARTA_VERSION (default sweep).
set -euo pipefail
[ "${TASK_QUEUE_FALLBACK_ENABLED:-}" = "1" ] || { echo "fallback sweep disabled"; exit 0; }
: "${POSTGREST_URL:?}" "${POSTGREST_SERVICE_KEY:?}"
curl -fsS --max-time 30 -X POST "${POSTGREST_URL%/}/rpc/editorial_task_fallback_sweep" \
  -H "apikey: ${POSTGREST_SERVICE_KEY}" -H "Authorization: Bearer ${POSTGREST_SERVICE_KEY}" \
  -H "Content-Type: application/json" \
  -d "{\"p_carta\":\"${CARTA_VERSION:-sweep}\",\"p_default_hours\":${TASK_FALLBACK_DEFAULT_HOURS:-72}}"
echo
