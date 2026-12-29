#!/usr/bin/env bash
#
# Operator-run (cron), once a day: removes agents' searches before they are thirty days old
# (supabase/agent_searches.sql). Every new search does the same; this is for the days without one, so
# that "deleted after 30 days" does not depend on anybody searching. One PostgREST RPC call.
#
#   11 3 * * * set -a; . $HOME/.terraveler-data.env; set +a; $HOME/terraveler/ops/editorial/agent-searches-purge.sh >> $HOME/agent-searches-purge.log 2>&1
#
# Environment: POSTGREST_URL, POSTGREST_SERVICE_KEY.
set -euo pipefail
: "${POSTGREST_URL:?}" "${POSTGREST_SERVICE_KEY:?}"
# The key goes through a private curl config on stdin, never the process argument list.
printf 'header = "apikey: %s"\nheader = "Authorization: Bearer %s"\n' "$POSTGREST_SERVICE_KEY" "$POSTGREST_SERVICE_KEY" |
curl -fsS --max-time 30 -K - -X POST "${POSTGREST_URL%/}/rpc/purge_agent_searches" -H "Content-Type: application/json" -d '{}'
echo " expired search(es) removed"
