#!/usr/bin/env bash
#
# Operator-run (cron) enrichment bridge, gate and publish step (docs/AGENT_TASK_QUEUE.md). It takes the
# published-gap deliveries the crew reviewer accepted (one Commons image, or one verbatim quotation, for
# one published stop), opens each as a waypoint-enrichment submission, runs the recorded gate, and
# publishes what a human (the Desk's Approve) or the gate (live mode only) authorized, through the
# existing Publisher. No new long-running process. Needs supabase/stage_enrichments.sql applied.
# Does nothing unless ENRICHMENT_BRIDGE_ENABLED=1.
#
#   41 * * * * set -a; . $HOME/.terraveler-data.env; set +a; $HOME/terraveler/ops/editorial/enrichment-bridge.sh >> $HOME/enrichment-bridge.log 2>&1
#
# (at :41, after the crew reviewer's :23, so a review accepted this hour is bridged this hour)
#
# The env file (root-only, mode 600) must define the variables below; `set -a` exports them.
# Environment:
#   ENRICHMENT_BRIDGE_ENABLED=1       the master switch for this wrapper (default: off).
#   AUTO_PUBLISH_ENRICHMENTS=1        LIVE gate. Without it the gate runs in SHADOW: it records
#                                     what it WOULD do (would-publish / would-block) and authorizes
#                                     nothing. Live also requires the Carta in force to be >= 0.10
#                                     (numeric compare), and the Publisher re-checks both.
#   ENRICHMENT_PUBLISH_ENABLED=1      let this run publish approved enrichments through the
#                                     Publisher. Without it (or without the next variable) approved
#                                     enrichments simply wait and nothing is recorded.
#   TERRAVELER_PUBLISH_REPO=<path>    the dedicated git checkout the Publisher writes and pushes from
#                                     (never the live checkout; the Publisher refuses that).
#   PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD  the canonical database (defaults as orchestration/publish.py).
#   ENRICHMENT_LIMIT (default 10)     at most this many items in each of the three steps.
#   ENRICHMENT_TRACE_DIR (optional)   Motus traces as JSONL.
# A dry run (writes nothing, publishes nothing):  python3 orchestration/enrich.py --dry-run
set -euo pipefail
[ "${ENRICHMENT_BRIDGE_ENABLED:-}" = "1" ] || { echo "enrichment bridge disabled"; exit 0; }
cd "$(dirname "$0")/../.."
# One run at a time: overlapping runs could reset the publish checkout under each other. The lock is
# held by python through exec (fd 9 is inherited); a second cron tick exits quietly.
exec 9>"${ENRICHMENT_LOCK_FILE:-${TMPDIR:-/tmp}/terraveler-enrichment-bridge.lock}"
flock -n 9 || { echo "enrichment bridge already running"; exit 0; }
args=(--limit "${ENRICHMENT_LIMIT:-10}")
[ -z "${ENRICHMENT_TRACE_DIR:-}" ] || args+=(--trace-dir "$ENRICHMENT_TRACE_DIR")
exec python3 orchestration/enrich.py "${args[@]}"
