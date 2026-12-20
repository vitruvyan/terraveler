# Placements — "Place it here" on a stage-bound idea

Approved by the Editor-in-chief on 20 Dec 2026, with the voyage-centric Desk sketch.

## Why

Approving an idea used to set `submissions.status = 'approved'` and nothing else. Nothing recorded that
idea #115 (the 1594 Madrid woodcut of Cortés) now belongs to the plate of cortes-1519 stage 11. The task
that would put it there opened later, on the idea dispatcher's cron, only if a model chose `tasks`, with
origin `published-gap`, no link back to the idea, and without the file the idea named. The Desk could
not show "this fragment is part of the voyage now", so it showed "Approved", which meant nothing.

## What a placement is

`supabase/editorial_placements.sql` (the operator applies it on the VPS, after `agent_task_supply.sql`,
`agent_task_find_image.sql` and `stage_enrichments.sql`):

- `editorial_placements`: one row per placed idea (`submission_id` unique), with `voyage`, `seq`, `field`
  (plate | quotation | narration), `mode` (fill | replace), `route` (task | commission), `placed_by`,
  `placed_at`, `task_id`, `suggested_file`, `withdrawn_at`. Append-only: a withdrawal, once, is the only change.
- `editorial_place_idea(submission, field, mode, hint, placed_by, carta)`: the verdict, in one transaction.
  - Checks first: a stage-bound idea (voyage + waypoint) that is still open, on a stage that exists.
  - **Plate or quotation on an empty field.** Opens the stage's `find_image` / `find_source` task at once
    through the existing supplies, or attaches to the one already there. The idea's named file goes into
    the task contract as `suggested_file`: a hint. The agent still fetches it and delivers its own receipt.
  - **The field is already filled.** `slot_filled`, and nothing is recorded.
  - **Narration, or `mode: replace` on a filled field.** Not a gap fill: route `commission`. The idea
    dispatcher writes its brief and commissions it through the mandatory preparation; the draft waits for
    the Editor-in-chief and never publishes by itself (Carta v0.10 covers gap fills only).
  - The idea becomes `approved` with the Editor-in-chief's `verdict / approve` row, plus a `placed` row.
- `editorial_withdraw_placement(submission, reason, carta)`: marks it withdrawn. An open task stays open.

### A deliberate difference from the first spec

The spec proposed a new task origin, `placed-idea`. Placed tasks keep `published-gap` instead. The crew
review, the enrichment bridge (`stage_enrichments.sql`, `orchestration/motus/nodes/enrichment.py`) and the
automatic publisher accept only `published-gap`; a new origin would have meant changing the publication
path. The link from task to idea is the placement row (`task_id`) and `contract.placed_submission_id`.

### Known limits

- **The hint.** A plate hint is a Commons file name only (short, no prose, no injection phrasing); a quotation
  hint is an https URL on gutenberg.org or wikisource.org only (archive.org and national libraries hold
  in-copyright items beside old ones). Anything else in the idea is not passed on.
- **One task per stage.** The supplies never open a second task for a stage. If the stage's task is closed
  (`task_closed`) or belongs to a draft rather than a gap fill (`task_not_gap_fill`), or was opened for an earlier version of
  the stop (`task_stage_moved`: its delivery would be refused as `stage_moved`), the placement is refused
  and nothing is recorded.
- **Stop numbers are read in today's numbering.** A suggestion keeps the stop number it was written with; a
  renumbering applied since then (`waypoint_renumberings`) carries it to today's stop, both when it is placed and
  when the voyage page shows it in the margin. A placement keeps the stop number it was made on and is read the
  same way, from its `placed_at`, on the voyage page, the voyage list and by the dispatcher.
- **A placement binds the dispatcher, atomically.** The dispatcher reads placements once per run, but a trigger on
  `editorial_idea_dispatch` checks again when a decision is recorded (both sides lock the idea first): no decision
  for an idea placed on a task, and for a revision only a commission on the placed voyage or the Desk. A placement
  made while the dispatcher was asking the model turns that idea's decision into a logged error, and the next run
  sees the placement. Apply `editorial_placements.sql` after `idea_dispatch.sql` (it adds the trigger only where
  the table exists; rerun it if the dispatch table is created later).
- **Revisions go through the dispatcher.** An idea it already carried out otherwise (tasks, merge, close)
  cannot be placed as a revision (`already_dispatched`). An idea it only left to the Desk can, once dispatch
  rounds exist (PR 244: the placement's approval answers the referral and the dispatcher decides again,
  commission only); before that, it is refused too.
- **A withdrawal is final** for that idea. A placement whose idea is later rejected stays recorded; its task
  stays open for the atlas like any gap-fill task.

## The step, derived

`lib/deskPlacements.ts placementStep` reads it from rows that already exist; nothing new is stored:

| Step | Read from |
|---|---|
| placed | the placement row |
| task_open | the task is open, offered or claimed (holder from `claimed_by_contributor_id`) |
| delivered | the task is delivered / in_review / awaiting_source_approval / fallback |
| accepted | the task is accepted, or a stage enrichment exists for it |
| online | the enrichment's submission has a `publish` row (the Publisher's) |
| withdrawn | `withdrawn_at` |
| slot_filled | the field was filled by something other than this placement |

A commission placement is `placed` until the dispatcher's commission is dispatched (`task_open`).

## Endpoints (editor-only)

- `POST /api/desk/verdict` `{submission_id, verdict: "place", field?, mode?}`. `field` defaults to the idea's
  aspect (image → plate, source → quotation, anything else → narration). Returns the placement and its
  steps, or `{error, reason}` with 409 for `slot_filled`, `already_placed`, `task_*`, and 503 before the
  migration is applied. `verdict: "withdraw"` with a `note` withdraws it.
- `GET /api/desk/voyages`: every published voyage with counts (stages, plates, quotations, placed not
  online, under way, ideas, needs you).
- `GET /api/desk/voyages/[slug]`: stages with what is online, placements with their steps, open tasks with
  their holder, ready drafts, margin ideas grouped by stage with duplicates stacked (same aspect, or merged
  by the dispatcher). Approved stage-bound ideas not yet placed are `placeable`: the backfill is offered,
  never automatic.
- `GET /api/desk/voyages/new`: ideas with no voyage.

The read endpoints work before the migration (no placements, `missing` names the absent tables).

## The dispatcher

`lib/ideaDispatchRunner.ts` skips an idea placed on a task: the Editor-in-chief decided on merit. An idea
placed as a revision is judged with `server.placed_by_editor`; only `commission / revise_published` (or the
Desk) is accepted.
