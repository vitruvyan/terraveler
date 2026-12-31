#!/usr/bin/env bash
#
# Operator-run (cron) idea dispatcher (docs/IDEA_DISPATCH.md). Every open idea is judged once by the model
# and the decision is executed: close, merge, tasks for agents, or a commissioned draft. Nothing is published.
# Needs supabase/idea_dispatch.sql applied. Does nothing unless IDEA_DISPATCH_ENABLED=1.
#
#   */30 * * * * set -a; . $HOME/.terraveler-data.env; set +a; $HOME/terraveler/ops/editorial/idea-dispatch.sh >> $HOME/idea-dispatch.log 2>&1
#
# The env file (mode 600) must define the variables below; `set -a` exports them.
# Cron has a minimal PATH: set TASK_NODE_BIN_DIR to the directory holding npx, or this fails loudly.
# Environment: IDEA_DISPATCH_ENABLED=1, POSTGREST_URL, POSTGREST_SERVICE_KEY, OPENAI_API_KEY,
#              IDEA_DISPATCH_COMMISSION_ENABLED=1 to start drafts (off: commissions wait, retried later),
#              IDEA_DISPATCH_COMMISSION_TOPICS (project ids, comma-separated without spaces, or "all"; unset = no draft starts),
#              and for drafts the editorial preparation settings too: EDITORIAL_PREPARATION_ENABLED=1, EDITORIAL_MCP_URL,
#              the Limen settings (docs/EDITORIAL_MCP_PLANNING.md); plan dispatch must be applied and enabled,
#              IDEA_DISPATCH_DAILY_DRAFTS (default 2), IDEA_DISPATCH_LIMIT (default 20 ideas per run),
#              IDEA_DISPATCH_MODEL (default gpt-5.5).
set -euo pipefail
exec 9>/tmp/idea-dispatch.lock
flock -n 9 || exit 0   # one run at a time: a slow model call must not overlap the next tick
[ "${IDEA_DISPATCH_ENABLED:-}" = "1" ] || { echo "idea dispatch disabled"; exit 0; }
: "${POSTGREST_URL:?}" "${POSTGREST_SERVICE_KEY:?}" "${OPENAI_API_KEY:?}"
[ -z "${TASK_NODE_BIN_DIR:-}" ] || PATH="$TASK_NODE_BIN_DIR:$PATH"
command -v npx >/dev/null || { echo "idea dispatch: npx not found; set TASK_NODE_BIN_DIR" >&2; exit 1; }
cd "$(dirname "$0")/../.."
echo "$(date -u +%FT%TZ) idea dispatch"
npx tsx scripts/dispatch_ideas.ts --apply --limit "${IDEA_DISPATCH_LIMIT:-20}" --report "$HOME/idea-dispatch-last.md" > /dev/null
