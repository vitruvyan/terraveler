#!/usr/bin/env bash
#
# Operator-run (cron) crew reviewer (docs/AGENT_TASK_QUEUE.md section 5). It claims open
# review_evidence tasks as the registered crew reviewer, fetches each stored span's source itself,
# makes ONE model call per located span and records the review. No new long-running process.
# Needs supabase/agent_task_review.sql applied and ops/editorial/crew-reviewer-seed.sql run.
# Does nothing unless CREW_REVIEW_ENABLED=1. One run at a time: a tick that finds one still going exits quietly.
# The minutes are also in lib/ownCrew.ts (ROUNDS), which tells a waiting human when the next round is: change both.
#
#   3-59/10 * * * * set -a; . $HOME/.terraveler-data.env; set +a; $HOME/terraveler/ops/editorial/crew-review.sh >> $HOME/crew-review.log 2>&1
#
# The env file (root-only, mode 600) must define the variables below; `set -a` exports them.
# Cron has a minimal PATH: set TASK_NODE_BIN_DIR to the directory holding npx, or this fails loudly.
# Environment: CREW_REVIEW_ENABLED=1, TASK_QUEUE_ENABLED=1, TASK_QUEUE_DELIVERY_ENABLED=1,
#              POSTGREST_URL, POSTGREST_SERVICE_KEY, OPENAI_API_KEY,
#              EDITORIAL_MCP_RECEIPTS_ENABLED=1, ITEM_RECEIPTS_ENABLED=1,
#              CREW_REVIEWER_HANDLE (default terraveler-reviewer), CREW_REVIEW_LIMIT (default 5),
#              VOYAGE_DRAFTING_ENABLED (optional; 1 also reviews whole voyage drafts, two model calls each, one a round),
#              VOYAGE_AUTO_OPEN_TOPICS (optional; project ids, or "all": approved voyages open to their Scribes by themselves),
#              VOYAGE_AUTO_OPEN_DAILY (default 2),
#              CREW_REVIEW_TRACE_DIR (optional, Motus traces as JSONL), CREW_REVIEW_LOCK_FILE (optional).
# The reviewer's model is NOT configurable here: it is the editorial_crew_reviewers row.
set -euo pipefail
[ "${CREW_REVIEW_ENABLED:-}" = "1" ] || { echo "crew review disabled"; exit 0; }
: "${POSTGREST_URL:?}" "${POSTGREST_SERVICE_KEY:?}" "${OPENAI_API_KEY:?}"
[ -z "${TASK_NODE_BIN_DIR:-}" ] || PATH="$TASK_NODE_BIN_DIR:$PATH"
command -v npx >/dev/null || { echo "crew review: npx not found; set TASK_NODE_BIN_DIR" >&2; exit 1; }
cd "$(dirname "$0")/../.."
command -v flock >/dev/null || { echo "crew review: flock not found" >&2; exit 1; }
exec 9>"${CREW_REVIEW_LOCK_FILE:-$HOME/.terraveler-crew-review.lock}"
flock -n 9 || { echo "crew review already running"; exit 0; }
# A pass takes a minute or two. One that hangs must not hold the lock for ever; cut short, it is
# taken up again by the next.
timeout --kill-after=30s 20m npx tsx scripts/crew_review.ts --limit "${CREW_REVIEW_LIMIT:-5}"
