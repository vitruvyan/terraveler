#!/usr/bin/env bash
#
# Operator-run (cron) top-up of the agent task queue: keeps a standing stock of open find_image and
# find_source tasks across every published voyage (supabase/agent_task_stock.sql). One PostgREST RPC call.
# Does nothing unless TASK_STOCK_ENABLED=1, and only while the app shows the queue and its supply
# (TASK_QUEUE_ENABLED=1 and TASK_SUPPLY_ENABLED=1): a stock nobody can see would only age.
#
#   7 * * * * set -a; . $HOME/.terraveler-data.env; set +a; $HOME/terraveler/ops/editorial/task-stock.sh >> $HOME/task-stock.log 2>&1
#
# Environment: POSTGREST_URL, POSTGREST_SERVICE_KEY, TASK_STOCK_ENABLED, TASK_STOCK_IMAGES (default 10, max 20),
#              TASK_STOCK_QUOTATIONS (default 10, max 20), CARTA_VERSION (default stock).
set -euo pipefail
[ "${TASK_STOCK_ENABLED:-}" = "1" ] && [ "${TASK_QUEUE_ENABLED:-}" = "1" ] && [ "${TASK_SUPPLY_ENABLED:-}" = "1" ] \
  || { echo "task stock disabled (needs TASK_STOCK_ENABLED, TASK_QUEUE_ENABLED and TASK_SUPPLY_ENABLED =1)"; exit 0; }
: "${POSTGREST_URL:?}" "${POSTGREST_SERVICE_KEY:?}"
IMAGES="${TASK_STOCK_IMAGES:-10}"; QUOTES="${TASK_STOCK_QUOTATIONS:-10}"
CARTA="${CARTA_VERSION:-stock}"
case "$IMAGES$QUOTES" in ''|*[!0-9]*) echo "TASK_STOCK_IMAGES and TASK_STOCK_QUOTATIONS must be whole numbers" >&2; exit 1;; esac
IMAGES=$((10#$IMAGES)); QUOTES=$((10#$QUOTES))
case "$CARTA" in ''|*[!0-9A-Za-z.-]*) echo "CARTA_VERSION may hold only letters, digits, dots and dashes" >&2; exit 1;; esac
printf '%s ' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# The key goes through a private curl config on stdin, never the process argument list.
printf 'header = "apikey: %s"\nheader = "Authorization: Bearer %s"\n' "$POSTGREST_SERVICE_KEY" "$POSTGREST_SERVICE_KEY" |
curl -fsS --max-time 60 -K - -X POST "${POSTGREST_URL%/}/rpc/editorial_task_stock_refill" \
  -H "Content-Type: application/json" \
  -d "{\"p_images\":${IMAGES},\"p_quotations\":${QUOTES},\"p_carta\":\"${CARTA}\"}"
echo
