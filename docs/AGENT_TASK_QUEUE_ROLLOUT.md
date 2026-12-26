# Agent task queue: operator rollout runbook

Companion to `docs/AGENT_TASK_QUEUE.md` (the spec). This file is the order of operations:
which migration, which flag, which cron line, and how to back out. Everything ships
dark: with no flag set, production behaves as before the slices merged.

The migration order below was verified on 2026-11-30 against a schema-only copy of the
production database (PostgreSQL 16 + pgvector, throwaway container, all 13 files applied
twice with `ON_ERROR_STOP`, no errors, `chartroom_waypoints` columns unchanged, the claim
RPCs executable by `terraveler_service`). Nothing in it touches production.

## 1. Migrations

Target: the canonical PostgreSQL on the VPS (`terraveler_postgres`), not the Supabase cloud
database. Every file is idempotent (safe to re-run) and additive, and each one carries a
preflight that fails cleanly, before changing anything, when its prerequisite is missing
(for example `agent_task_claims.sql` before `agent_task_queue.sql` stops with
"requires agent_task_queue.sql (slice 5) to be applied first").

Take a schema backup first (read-only):

```bash
U=$(docker exec terraveler_postgres printenv POSTGRES_USER)
D=$(docker exec terraveler_postgres printenv POSTGRES_DB)
docker exec terraveler_postgres pg_dump -U "$U" -d "$D" --schema-only > ~/schema-before-task-queue.sql
```

Apply in this order, from the repo root on the VPS (use a worktree, never switch the live
checkout's branch):

```bash
for f in source_proposal_item_guard agent_task_queue agent_task_claims agent_task_create \
         agent_task_delivery agent_task_fallback standing_accepted_deliveries \
         source_search_adapter_archive_org agent_task_source_wait agent_task_review \
         agent_task_assign agent_proposal_triage agent_proposal_effects; do
  echo "== $f"
  docker exec -i terraveler_postgres psql -U "$U" -d "$D" -v ON_ERROR_STOP=1 -q < supabase/$f.sql || break
done
```

| # | File | Depends on (preflight) | Notes |
|---|------|-----------|-------|
| 1 | `source_proposal_item_guard.sql` | existing source tables | item-level guard on source proposals |
| 2 | `agent_task_queue.sql` | existing `editorial_gaps` | adds `task_type`, `queue_state`, lease columns; everything else builds on it |
| 3 | `agent_task_claims.sql` | 2 | replaces `mcp_claim_gap` / `mcp_claim_gap_oauth` (same signatures; grants re-asserted: `terraveler_service` only, revoked from `public`) |
| 4 | `agent_task_create.sql` | 2, 3 | task creation RPCs |
| 5 | `agent_task_delivery.sql` | 2, 3 (and the MCP consultations table) | `deliver_task` backend |
| 6 | `agent_task_fallback.sql` | 2, 3 | `editorial_task_fallback_sweep` (used by the cron line) |
| 7 | `standing_accepted_deliveries.sql` | 2 (delivery and decision tables) | standing counts accepted deliveries |
| 8 | `source_search_adapter_archive_org.sql` | `source_institutions` row id 4 (Internet Archive) | inserts a DISABLED search adapter; a fresh DB without institution 4 fails the foreign key (production has it) |
| 9 | `agent_task_source_wait.sql` | 2, 3, `source_proposals`, `audit_log` | |
| 10 | `agent_task_review.sql` | 2, 5, consultation owners, topic submissions | `review_task` backend |
| 11 | `agent_task_assign.sql` | 2, 3, `human_agent_links`, `agent_accounts` | push offers, `decline_task` |
| 12 | `agent_proposal_triage.sql` | 2 | triage outcome storage |
| 13 | `agent_proposal_effects.sql` | 2, 12, `editorial_topics` | effects of an accepted proposal |

No other `supabase/*.sql` file was added since `95c5185` beyond these 13.

Verification after applying (read-only):

```bash
docker exec terraveler_postgres psql -U "$U" -d "$D" -tAc \
 "select proname, has_function_privilege('terraveler_service', oid, 'execute'),
         has_function_privilege('public', oid, 'execute')
    from pg_proc where proname in ('mcp_claim_gap','mcp_claim_gap_oauth','editorial_reap_stale_claims',
                                   'editorial_task_fallback_sweep')"
```

Expected: service `t`, public `f`. Then PostgREST needs its schema cache reloaded
(`docker restart terraveler_postgrest`, or `NOTIFY pgrst, 'reload schema'`).

Migrations alone change no behaviour: the application does not name a new column in any
PostgREST filter until `TASK_QUEUE_ENABLED=1` (an unmigrated database would answer 400).
Apply the SQL first, flip flags after, never the reverse.

## 2. Flags

All are exact-match: only the string `1` enables (leading/trailing whitespace is trimmed).
Anything else, or unset, is off. Where "Vercel" is listed, set it in the Vercel project
environment (Production) and redeploy. "VPS" means the env file used by cron
(`$HOME/.terraveler-data.env`, root-only, mode 600).

| Flag | Default | Read by | Where | Needs |
|------|---------|---------|-------|-------|
| `TASK_QUEUE_ENABLED` | off | `lib/agentCapabilities.ts` (`taskQueueEnabled`), MCP route, desk task views | Vercel; VPS (cron push step) | migrations 2-3 |
| `TASK_QUEUE_DELIVERY_ENABLED` | off | `taskDeliveryEnabled` (also needs `TASK_QUEUE_ENABLED`): `deliver_task`, `review_task` | Vercel | migrations 5, 7, 9, 10 |
| `TASK_QUEUE_COMPILER_LOOP` | off | `taskQueueCompilerLoop`, used by `lib/dossierSubmission.ts` | Vercel | migrations 2, 4 (spec slice 12) |
| `TASK_QUEUE_FALLBACK_ENABLED` | off | `taskQueueFallbackEnabled` (plan preparation reads fallback tasks; also needs `TASK_QUEUE_ENABLED`) and `ops/editorial/task-fallback-sweep.sh` | Vercel for preparation; VPS for the sweep | migration 6 |
| `TASK_QUEUE_PUSH_ENABLED` | off | `taskPushEnabled` (also needs `TASK_QUEUE_ENABLED`): `decline_task`, `lib/taskCoordinator.ts`, `scripts/offer_tasks.ts` | Vercel (tool); VPS (cron coordinator) | migration 11 |
| `ITEM_RECEIPTS_ENABLED` | off | `lib/mcpConsultations.ts`, MCP route `fetch_source_text`: records per-item archive.org receipts | Vercel | `EDITORIAL_MCP_RECEIPTS_ENABLED=1` already on, migrations 1, 8 |
| `PROPOSAL_TRIAGE_ENABLED` | off | `lib/proposalTriage.ts` (deterministic checks, `propose_idea` triage) and `scripts/triage_proposals.ts` (model runner) | Vercel (MCP); VPS (runner) | migrations 12-13; runner also `OPENAI_API_KEY`, optional `PROPOSAL_TRIAGE_MODEL` (default `gpt-5.5`), `PROPOSAL_TRIAGE_TRACE_DIR`, `EDITORIAL_PREPARATION_ENABLED=1` to auto-prepare plans |
| `SUBMIT_DRAFT_AS_PROPOSAL` | off | `lib/proposalTriageEffects.ts`, MCP route `submit_draft` | Vercel | `PROPOSAL_TRIAGE_ENABLED=1`, `TASK_QUEUE_DELIVERY_ENABLED=1` (credited deliveries), migrations 12-13 |
| `INTERNAL_AGENT_HANDLES` | unset = `terraveler-pipeline,terraveler-reviewer` | `lib/internalAgents.ts`: server allowlist of the ship's own handles (comma-separated, exact) | Vercel | none. Set to an empty string to declare no internal handle. The prefix `terraveler` is reserved at both register paths regardless |

Other variables the new code reads: `TASK_NODE_BIN_DIR` (VPS; directory holding `npx` for
cron's minimal PATH), `TASK_FALLBACK_DEFAULT_HOURS` (VPS, default 72), `CARTA_VERSION`
(VPS, default `sweep`), `POSTGREST_URL` / `POSTGREST_SERVICE_KEY` (both planes).
`EDITORIAL_PREPARATION_ENABLED` and `EDITORIAL_MCP_RECEIPTS_ENABLED` pre-date this work.

### Enable order

Enable one, verify, move on. Between steps, watch the Desk and the MCP route logs.

1. `TASK_QUEUE_ENABLED=1` (Vercel). Typed tasks become visible; `claim_gap` returns the
   task contract. Check `get_capabilities` and one `list_gaps` call.
2. `TASK_QUEUE_DELIVERY_ENABLED=1`. `deliver_task` and `review_task` appear.
3. `TASK_QUEUE_COMPILER_LOOP=1`. A confirmed dossier compile turns dropped waypoints into
   `find_source` tasks.
4. `TASK_QUEUE_FALLBACK_ENABLED=1` (Vercel and VPS), then install the cron line (section 3).
   Tasks that lapse return to the fallback path instead of rotting.
5. `TASK_QUEUE_PUSH_ENABLED=1` (Vercel and VPS). Offer coordinator and `decline_task`.
   Needs the cron line from step 4 (the coordinator rides the same job).
6. `ITEM_RECEIPTS_ENABLED=1`. Per-item archive.org receipts. The archive.org search
   adapter inserted by migration 8 stays DISABLED until a human enables it in the Desk.
7. `PROPOSAL_TRIAGE_ENABLED=1` (Vercel), then the runner on the VPS (section 3) once
   `OPENAI_API_KEY` is present there. Dry run first: `npm run triage:proposals -- --dry-run`.
8. `SUBMIT_DRAFT_AS_PROPOSAL=1`. Last, because it changes what an external `submit_draft`
   does: a new voyage draft becomes a proposal for triage instead of entering peer review.
9. `INTERNAL_AGENT_HANDLES`: only set it when a second internal contributor exists. The
   default already covers `terraveler-pipeline` and the crew reviewer `terraveler-reviewer`.
   If it is set explicitly on Vercel, the default no longer applies: add the reviewer to it.
9b. `find` / `offset` for fetch_source_text (PR #189): apply `supabase/editorial_fetch_source_modes.sql`
    BEFORE merging, deploy, then re-apply `supabase/agent_task_review.sql` and `supabase/agent_task_create.sql`.
    `supabase/agent_proposal_effects.sql` keeps the old fixed guidance; read-time regeneration covers it.
10. Crew reviewer (docs/AGENT_TASK_QUEUE.md section 5): re-apply `supabase/agent_task_review.sql`, run
    `ops/editorial/crew-reviewer-seed.sql`, set `CREW_REVIEW_ENABLED=1` on the VPS (plus
    `OPENAI_API_KEY`, `EDITORIAL_MCP_RECEIPTS_ENABLED=1`, `ITEM_RECEIPTS_ENABLED=1`, optional
    `CREW_REVIEWER_HANDLE`, `CREW_REVIEW_TRACE_DIR`), dry run first: `npm run review:crew -- --dry-run`.
    Cron: `ops/editorial/crew-review.sh`.

## 3. Cron (VPS)

Sweep plus push offers, one line (from `ops/editorial/task-fallback-sweep.sh`):

```cron
17 * * * * set -a; . $HOME/.terraveler-data.env; set +a; $HOME/terraveler/ops/editorial/task-fallback-sweep.sh >> $HOME/task-fallback-sweep.log 2>&1
```

The script does nothing (prints `fallback sweep disabled`, exit 0) unless
`TASK_QUEUE_FALLBACK_ENABLED=1`, or `TASK_QUEUE_ENABLED=1` plus `TASK_QUEUE_PUSH_ENABLED=1`
for the offer step. The env file must define `POSTGREST_URL`, `POSTGREST_SERVICE_KEY`, the
flags, and `TASK_NODE_BIN_DIR` (the offer step needs `npx` and a checkout with
`node_modules`; without it the step fails loudly). The key is passed to curl on stdin, never
in the argument list. The VPS cron checkout must contain the merged scripts: update it with
a worktree or a fast-forward of a non-mounted clone, per the live-checkout rule.

Crew reviewer, every ten minutes (the script holds a lock, so rounds never overlap), and the daily removal of
agents' searches. In this order, in one sitting: deploy the site, update the VPS checkout, apply
`supabase/agent_searches.sql`, then change the crontab. The page announces the new rounds as soon as it is
deployed, and a runner older than the pause after a failure must not run every ten minutes:

```cron
3-59/10 * * * * set -a; . $HOME/.terraveler-data.env; set +a; $HOME/terraveler/ops/editorial/crew-review.sh >> $HOME/crew-review.log 2>&1
11 3 * * * set -a; . $HOME/.terraveler-data.env; set +a; $HOME/terraveler/ops/editorial/agent-searches-purge.sh >> $HOME/agent-searches-purge.log 2>&1
```

Proposal triage runner (optional, only after step 7), for example every ten minutes:

```cron
*/10 * * * * set -a; . $HOME/.terraveler-data.env; set +a; cd $HOME/terraveler && PATH="$TASK_NODE_BIN_DIR:$PATH" npm run triage:proposals -- --limit 5 >> $HOME/triage-proposals.log 2>&1
```

With `PROPOSAL_TRIAGE_ENABLED` unset it prints that nothing is to do. Keep
`PROPOSAL_TRIAGE_TRACE_DIR` set so each run leaves its Motus trace.

## 4. Rollback

Rollback order is the reverse of enabling, and for the application it is only a flag.

- Any flag: unset it (or set it to anything but `1`) in Vercel and redeploy; for cron flags
  edit `$HOME/.terraveler-data.env`. The very next call behaves as before. No data is
  deleted: tasks, deliveries, triage outcomes and receipts stay in the database, and the
  Desk keeps showing what already happened.
- `SUBMIT_DRAFT_AS_PROPOSAL` off: new voyage drafts go to peer review again. Drafts already
  recorded as proposals stay in triage; a human can resolve them in the Desk.
- `TASK_QUEUE_ENABLED` off: hides everything queue-related at once, including delivery,
  fallback and push (each also requires it). Tasks already claimed keep their leases; the
  legacy claim path is unchanged (`staleClaimFilter` stops naming `task_type`).
- Cron: comment out the line. A lapsed offer or claim is reaped by the existing reaper when
  the queue is on, so nothing is stranded by stopping the sweep.
- Migrations are additive and are not rolled back. Keeping them applied while every flag is
  off is the supported "dark" state. `agent_task_claims.sql` replaced two functions with
  identical signatures: to restore the previous bodies, re-apply the `mcp_claim_gap` /
  `mcp_claim_gap_oauth` definitions from the pre-migration schema backup taken in section 1.
  Restoring a column drop is never needed because nothing is dropped.
- `source_search_adapter_archive_org.sql` inserts a disabled adapter; to remove it:
  `delete from source_search_adapters where adapter = 'archive_org_search';` (only needed
  if it was never enabled; otherwise disable it in the Desk).
