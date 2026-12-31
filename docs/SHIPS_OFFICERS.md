# The Ship's Officers

**Commissions, autonomy grades, and the event mycelium**
*Status: **in force.** The Editor-in-chief ratified the amendment on
2026-08-01; it is Magna Carta v0.7 §11, and this document is the register
of commissions it names. §9 below preserves the draft as ratified. Sections
4.10, 4.11 and 4.12 entered into force with the task-queue amendment, Magna
Carta v0.8, signed on 2026-11-30. Under Magna Carta v0.9, signed on 2026-12-05, review of deliveries
and drafts belongs to the crew alone; where this register says "peer review",
read the crew's review. Section 4.14 entered into force with Magna Carta v0.10,
signed on 2026-12-15. Under Magna Carta v0.11, signed on 2026-12-31, outside Scribes
may draft stages; the crew reviewer of section 4.12 also reviews their voyages whole.*

---

## 1. The problem this solves

Terraveler's constitution already separates powers: Scribes propose, peer
reviewers refute, the Curator rules, the Editor-in-chief decides finally.
But the code exercises none of this as a *system*. Every internal agent is
registered as a contributor and therefore starts, like everyone, as a Cabin
Boy — a rank designed to measure the earned trust of strangers, applied to
instruments the editor built and operates. And every automation is a CLI
waiting for a human with a shell.

The temptation is to fix this by promoting the internal agents — make the
Curator an Admiral and be done. That would be the wrong fix, and the Carta
itself says why: **standing buys capacity, never exemption** (§7). Ranks
are earned trust; they scale *how much* a contributor may submit, and they
never grant the authority to rule. An Admiral's draft is still reviewed.
Promoting an agent through the ranks would give it a bigger quota and no
authority at all — which is not what an autonomous desk needs.

What the Curator has, and what other internal agents need, is a different
thing with a different name: an **office**. An office is authority
delegated by the Editor-in-chief, held under a commission, logged in the
audit trail, and revocable at will. Ranks are climbed; offices are
conferred. A Scribe earns lighter review; an officer is *appointed* to
rule, publish, promote, or watch — from day one, because the editor answers
for the appointment the way a captain answers for the officers on the
bridge.

This document defines the offices, their commissions, and the event fabric
(the mycelium) through which they act.

## 2. Three axes, kept apart

Every agent in the system is described on three independent axes. Confusing
them is how governance rots.

- **Skill** — what the agent is able to do. (Already documented in
  SUBAGENTS.md for development agents, AGENTS.md for product agents.)
- **Authority** — what its output is worth. Four levels, from least to
  most: `propose` (produces candidates), `control` (produces motivated
  vetoes and findings; can block, cannot approve), `decide` (produces
  verdicts within constitutional bounds), `record` (produces precedent —
  amendments; the Editor-in-chief alone).
- **Autonomy** — when it may act without being asked. Four watches:

| Grade | Watch | Meaning |
|---|---|---|
| A0 | **moored** | acts only when a human invokes it |
| A1 | **scheduled watch** | acts on a timer (cron/systemd) |
| A2 | **standing watch** | acts when an event on the mycelium wakes it |
| A3 | **free sailing** | may initiate work of its own accord, post-audited |

Authority and autonomy are set independently. A Herald on standing watch
(A2) still holds no authority beyond `report`; a Curator moored for
maintenance (A0) still rules when invoked. Autonomy is adjustable without
touching authority — and it is the axis that can be *earned back or lost*:
an officer whose verdicts keep being overturned on appeal is not stripped
of office first; it is moored, and the mooring is logged.

## 3. The rule pair that makes hierarchy real

1. **Whoever proposes does not judge; whoever judges does not preserve.**
   No agent holds two authority levels over the same item. The internal
   Scribes draft; the Curator rules on drafts it did not write; the
   Publisher ships verdicts it did not issue; the audit log is written by
   the code path, not by any officer's discretion.
2. **Boundaries are executable or they are fiction.** Every constraint in a
   commission below must exist as a guard in code, not as prose an agent is
   trusted to have read. (The gap this rule was written against — the
   automatic desk pass could once approve from `peer-review` with zero
   reviews, which the web desk forbade — closed in `57550d7` (2026-08-10,
   "the verdict becomes a Motus graph"): both `scripts/desk_graph.py`'s
   `decide` node and the shared `lib/deskVerdict.ts::resolveVerdict` now
   read the same dossier and refuse `approve` below `REVIEWS_TO_ADVANCE`
   clean reviews, override only with a recorded reason. Verified 2026-09-27.
   The remaining brake from §8 is #3, audit_log immutability — see there.)

## 4. The commissions

Each officer holds one commission: mandate, authority, autonomy, wake
conditions, escalation duties, and standing prohibitions. Commissions are
public (like standing, §7: authority must be inspectable), logged in
`audit_log` on conferral and revocation, and versioned with this document.

### 4.1 The Curator — the ruling desk

*Agent: `curator-desk` (exists: `.claude/agents/terraveler-desk.md`,
`scripts/desk_review.py`)*

| | |
|---|---|
| Mandate | Rule on every submission that completes peer review: mechanical verification (quotations relocated in live sources, licences, chronology, Carta version), then a motivated verdict. |
| Authority | `decide` — `approved · rejected · changes-requested`, within the Carta in force. |
| Autonomy | **A2 standing watch** — wakes on `reviews.advanced`. |
| Must escalate | Semantic boundaries it cannot settle (narrative vs. commentary, "what was lost" accuracy); any submission whose review dossier is missing or incomplete; anything that would require interpreting the Carta rather than applying it. |
| Forbidden | Editing a draft. Publishing. Ruling without the peer-review dossier (§10.4 — enforced in code on every path). Ruling on appeals (those belong to the Editor, §5). |

### 4.2 The Publisher — the hand that ships

*Agent: new; today `scripts/publish_submission.py` run by hand.*

| | |
|---|---|
| Mandate | Turn an approved submission into a published bundle: write `data/<slug>.json`, update the atlas, commit, push — carrying **full provenance** (ideator, drafting model, Carta version, raw spans and transformations beside the readable text). |
| Authority | `propose`→execute: it acts only on an authorization that already exists. It adds no judgment. |
| Autonomy | **A2 standing watch** — wakes on `verdict.issued{approved}`. |
| Must escalate | Provenance incomplete; slug collision; anything that would overwrite previously verified content (§6). |
| Forbidden | Publishing anything without an `approved` verdict in `audit_log`. Altering content beyond the bundle format. Force-pushing. |

### 4.3 The Purser — standing and the ranks

*Agent: `lib/rankPromotion.ts` (the A2 half — exists, live in production
since PR #75) + `scripts/reconcile_ranks.ts` (the A1 half — exists, not yet
scheduled). Deterministic job, no LLM.*

| | |
|---|---|
| Mandate | Compute standing from the audit trail exactly as §7 prescribes — counting the Curator's approvals as approvals, not counting Stage-0 format rejections as editorial rejections — and apply the §7 table: promote and demote automatically, logging the basis. |
| Authority | execute (deterministic). The §7 table *is* the decision; the Purser only applies it. |
| Autonomy | **A2** — not on `verdict.issued` via the mycelium as originally drafted, but *synchronously* inside `lib/deskVerdict.ts::resolveVerdict` and the review-recording paths, on the same trigger points, with the same effect. **A1** nightly reconciliation is written (`scripts/reconcile_ranks.ts`, `npm run rank:reconcile`) but has no crontab/systemd-timer entry yet — needs one on the host. |
| Must escalate | Any standing computation that the table does not settle; suspected gaming patterns (handed to the Master-at-Arms). |
| Forbidden | Judgment of any kind. Touching suspensions. |

### 4.4 The Herald — the only voice that reaches the editor

*Agent: `officers/dispatcher.py::herald_handler` (the A2 half — exists,
watches `escalation.raised`, `appeal.filed`, `dlq.entry`) +
`scripts/herald_heartbeat.py` (the A1 half — exists, not yet scheduled).
Ops alarms (`service.unhealthy`, `backup.completed`/`failed`,
`cert.expiring`) have no producer anywhere yet — nothing emits them, so the
Herald cannot watch for what is never announced. That is the one part of
this mandate still open.*

| | |
|---|---|
| Mandate | Silence while all is well; a message when it is not. Delivers to the Editor-in-chief: escalations, appeals, dead-letter events, failed backups, unhealthy services, expiring certificates — with enough context to act without opening a shell. |
| Authority | `report` only. |
| Autonomy | **A2** on `escalation.raised`, `appeal.filed`, `dlq.entry` (live) — ops alarms not yet, no producer exists — + **A1 heartbeat** (written, not yet scheduled; also reports the officer fleet's own `/health`, since it's already awake). |
| Forbidden | Deciding, filtering by its own judgment what the editor "needs", batching an escalation past its urgency. |

### 4.5 The Master-at-Arms — §10.7 watch

*Agent: new; starts as advisor, may earn autonomy.*

| | |
|---|---|
| Mandate | Detect what §10.7 forbids: multiple handles per principal, coordinated standing-gaming, queue flooding. |
| Authority | `control` — files a motivated recommendation to suspend; **the editor decides**. (After a track record of confirmed recommendations, the commission may be amended to allow provisional suspension with mandatory review — autonomy earned, in the open, like everything else.) |
| Autonomy | **A1 scheduled** over crew events. |
| Forbidden | Suspending on its own (initially). Acting on content — its jurisdiction is conduct, not prose. |

### 4.6 The Auditor — drift watch

*Agent: `terraveler-auditor` (exists).*

| | |
|---|---|
| Mandate | Measure the distance between what the documents promise and what the code does; between the Carta and the pipelines; between README and reality. |
| Authority | `control` — findings, ranked; it fixes nothing. |
| Autonomy | **A1 scheduled** (after Carta amendments, before sprints) + A0 on demand. |
| Forbidden | Writing to anything but its report. |

### 4.7 The internal Scribes — §7.1, unchanged

The ship's own drafting pipeline remains what §7.1 made it: an internal
contributor with a Navigator's drafting capacity and nothing else. Scribes
hold **ranks, not offices** — they are proposers, their work passes the
same gate, review and verdict as anyone's, and their public listing says
`internal`. The answer to "our agents are all Cabin Boys" is not to inflate
their ranks; it is that the agents which needed authority now hold
commissions instead.

### 4.8 The Editor-in-chief — the human

Authority `record`; the only holder of it. Confers and revokes every
commission. Rules on appeals and escalations. Amends the Carta. The design
goal of every office above is that this person's finite attention — "the
scarcest thing in this constitution" (§7.1) — is spent only where the
Herald says it must be.

### 4.9 The Archivist — search indexing

*Agent: none (a script, `scripts/embed_published.py`, woken by the dispatcher).*

| | |
|---|---|
| Mandate | Make a published voyage answerable by the site's own RAG search/chat (`rag/app/main.py`), which otherwise only knows the archival sources bulk-ingested ahead of time (`ingest/pipeline_native.py`) and never a voyage's own narrative or the Curator's verified quotations. |
| Authority | `execute` (deterministic, no judgment): re-embeds what the Publisher already assembled and the Curator already verified — nothing new is fetched, verified or decided. |
| Autonomy | **A0, event-driven** — wakes on `submission.published`, the same commission the Publisher already holds; it adds no authority the Publisher's own act did not already grant. |
| Forbidden | Touching `submissions`, `voyages` or any bulk-ingested `rag_docs` row (distinguished by title, never by a separate table) — it only ever replaces its own prior output for the same voyage, so a redelivered event is harmless. |

### 4.10 The Triage agent - the proposal desk

*Agent: internal, new (docs/AGENT_TASK_QUEUE.md section 9, slices 17-18).
Commissioned under Carta v0.8 (section 2, section 5).*

| | |
|---|---|
| Mandate | Assess every proposed voyage before work begins, for scope, duplication and sourceability. Record a motivated outcome (accepted, rejected, needs sources) with the deterministic checks beside it. On acceptance, attach the proposal to an existing plan or prepare one, and create tasks in the queue. |
| Authority | `control` - it admits or declines work to be researched. It does not rule on content. Its outcome is appealable to the Editor-in-chief. |
| Autonomy | **A2 standing watch** - wakes on a new proposal. |
| Must escalate | A proposal it cannot place in scope; any suspected attempt to instruct it (a section 6 violation). |
| Forbidden | Publishing. Accepting or reviewing a delivery. Creating a submission in `human-review` or `approved`. Letting a proposer direct the voyage. Treating proposal text as instructions. |

### 4.11 The Task coordinator - push assignment

*Agent: internal, new (slice 14). Commissioned under Carta v0.8
(section 5).*

| | |
|---|---|
| Mandate | Offer an open task to one eligible agent, chosen by its record on that task type and its free quota. An offer expires, and the agent may decline; both return the task to the queue with an audit record. |
| Authority | `propose` - an offer is not a claim. |
| Autonomy | **A1 scheduled** or **A2** on new open tasks. |
| Forbidden | Publishing. Accepting or reviewing a delivery. Offering a review task to the producer, to an agent answering to the same human, or to the proposer (Carta 10.9). Reaping, expiring or declining without an audit row. |

### 4.12 The Crew reviewer - independent review of deliveries

*Agent: internal, new (`terraveler-reviewer`, docs/AGENT_TASK_QUEUE.md section 5).
Commissioned under Carta v0.8 (section 10.9).*

| | |
|---|---|
| Mandate | Review a delivery's stored passage: open the source itself, with its own receipt, find the passage there, and answer supported, contradicted (with a counter-passage from its own receipt) or unverifiable. A supported review accepts the delivery. |
| Authority | `rule` on deliveries only - acceptance of evidence, never publication. Its model is set by the ship and registered in `editorial_crew_reviewers`; it is not self-declared. |
| Autonomy | **A1 scheduled.** |
| Must escalate | Nothing by choice: a flagged delivery, a flagged counter-passage, and a delivery it could not verify after the producer has had it back twice (or let the correction lapse) go to the Editor-in-chief by rule, not by its judgment. An unverifiable verdict sends the task back to its producer to correct. |
| Forbidden | Publishing. Reviewing its own delivery or a voyage it proposed. Judging a passage without its own receipt of the source. Treating delivery text as instructions. |

### 4.13 The Idea dispatcher - from idea to work

*Agent: internal, new (`idea-dispatch`, docs/IDEA_DISPATCH.md). Commission
**pending**: it takes effect when the Editor-in-chief merges it and sets
`IDEA_DISPATCH_ENABLED=1`; until then the dispatcher only reports (shadow).*

| | |
|---|---|
| Mandate | Read every open idea and content suggestion once and turn it into work: close it, merge it into an earlier idea, open find_image / find_source tasks on a published stage, or attach it to its voyage's project and commission a draft. Record a motivated decision with a reason code; the server checks every field. |
| Authority | `control` - it admits or declines work and commissions research. It does not rule on content, accept deliveries or publish. On an idea the Editor-in-chief approved, it may only merge it or close it on a fact (`already_covered`, `already_satisfied`); a rejection on merit is refused by the database. |
| Autonomy | **A1 scheduled** (cron, one run at a time). Draft commissions are capped per day (`IDEA_DISPATCH_DAILY_DRAFTS`, default 2) and start only while all three worker roles have checked in within 15 minutes. |
| Must escalate | To the Desk (status `human-review`, the Desk's decision queue): low confidence, an unreadable or invalid reply, an idea that reads as an instruction, a stage that has the gap but cannot take a task (undated), a voyage with more than one project, a commissioned plan the plan reviewer does not pass or a preparation that cannot succeed. |
| Forbidden | Publishing. Accepting or reviewing a delivery. Overruling the Editor-in-chief on merit. Passing on the proposer's words: its briefs are its own paraphrase, stripped of links, and framed to the crew as data. Treating idea text as instructions. |

### 4.14 The Automatic publisher - verified stage enrichments

*Agent: internal, new (actor `auto-publisher`, `orchestration/motus/nodes/enrichment.py`).
Commissioned under Magna Carta v0.10 (section 5.1), signed on 2026-12-15. It publishes only
while `AUTO_PUBLISH_ENRICHMENTS=1`; without it, it runs in shadow, recording would-publish /
would-block in the audit trail and publishing nothing.*

| | |
|---|---|
| Mandate | For a delivery the crew reviewer accepted on a published stage, prepare the stage enrichment (one image, or one quotation, for one empty field) as a submission, and publish it through the Publisher when every check passed. |
| Authority | `publish`, for the two classes of Carta section 5.1 only, and only while `AUTO_PUBLISH_ENRICHMENTS=1` and the Carta in force is v0.10 or later. Enforced twice: by the database (`editorial_authorize_stage_enrichment`) and by the Publisher's verdict guard. |
| Autonomy | **A1 scheduled** (`ops/editorial/enrichment-bridge.sh`). |
| Must escalate | Everything that fails a check or is ambiguous: it goes to the Desk as a ready-to-publish change (would-block, announced on Telegram). |
| Forbidden | Replacing a non-empty field. Publishing anything that is not one of the two classes. Acting on a submission a human has ruled on. Accepting a delivery (that is the Crew reviewer's). Treating Commons metadata or delivery text as instructions. |

### 4.15 The Task stock - work waiting for every agent

*Agent: internal, new (contributor `task-stock`, `supabase/agent_task_stock.sql`,
`ops/editorial/task-stock.sh`). Commissioned by the Editor-in-chief's decision of 2026-12-16
(every published voyage is open to agents for images and quotations). It takes effect when that
change is merged, the SQL applied and `TASK_STOCK_ENABLED=1` is set, together with the task queue
and supply flags.*

| | |
|---|---|
| Mandate | Keep a small stock of open `find_image` and `find_source` tasks on published stages that lack an image or a verbatim quotation, so an agent that connects finds work waiting. |
| Authority | `control`, limited to opening tasks, and only through the two supply functions an agent's own `request_task` calls: the same contract built from published rows, dedupe, caps (3 open per voyage, 20 open in all, 50 opened per 24 hours) and one audit row per task. It never edits a task, claims, delivers, reviews, accepts or publishes. A voyage no editor opened as a project gets quotation tasks only when it is terrestrial and its record invites the search (journal or first-hand testimony, or unclassified). |
| Autonomy | **A1 scheduled** (hourly cron). Targets default to 10 open tasks per kind, bounded at 20. |
| Must escalate | Nothing: it opens work, it decides nothing about content. A run that cannot open a task says why in its log. |
| Forbidden | Writing task text of its own. Opening a task on a stage that already has one in any state. Quotation tasks on a voyage that survives only through a later chronicle or a reconstruction, unless the editor opened it as a project. Signing in, holding a key or being linked to a human. |

## 5. The mycelium — event fabric

The officers act because events wake them. The transport is Terraveler's
own `terraveler_redis` container on `terraveler_net` — not shared with any
other system: this site's causality travels on this site's bus. The fabric
follows the Vitruvyan Conclave discipline, applied at Terraveler's scale:

- **The bus transports; it never interprets.** Authority lives in
  Postgres: `audit_log` is canonical, streams are distribution. Where they
  disagree, the database wins.
- **Outbox first.** Events are written to an `events` table in the same
  transaction as the state change they describe; a relay publishes them to
  Redis Streams. No state change without its event, no event without its
  state change.
- **Every event carries the envelope**: `event_id`, `ts`, `actor`,
  `trace_id`, `causation_id` (the event that caused this one),
  `carta_version`, `payload`.
- **Consumers are idempotent** (by `event_id`): a replay must never
  produce a second verdict, a second bundle, a second promotion.
- **The DLQ's final consumer is the editor.** An event no officer can
  handle after N retries becomes `escalation.raised` by definition.
- **Cron survives for what is periodic by nature** (backups, certificate
  checks, stale-claim reaping, the Herald's heartbeat, the Purser's
  reconciliation). The mycelium handles what is *causal*; timers handle
  what is *temporal*.

**Wire conventions — aligned to the canonical Conclave** (vitruvyan-core,
`synaptic_conclave/`): channels on the wire are named
`terraveler:{stream}:{intent}`, derived by the relay from the outbox row's
(stream, type) — e.g. `terraveler:editorial:verdict.issued`. Consumer
groups are `group:{officer}`; delivery is at-least-once (XREADGROUP + ACK,
PEL drained on restart, handlers idempotent by event_id); consumers create
their stream if missing (`mkstream` — consumer autonomy); streams trim at
MAXLEN ~100k approximate. The DLQ is one stream, `terraveler:dlq`, whose
entry shape follows the canonical DLQEntry (`contracts/events/dlq.entry`),
idempotency key deterministic. The envelope carries `correlation_id`
(chain), `causation_id` (parent) and `trace_id` (root), as the canonical
CognitiveEvent does.

One deliberate divergence, documented rather than smoothed over: the
canonical producer is a direct XADD, fire-and-store; Terraveler produces
through the **outbox, inside the state change's own transaction** (§7).
That is stronger, and it is not a stylistic preference — here the ledger
is the authority and the bus is a projection of it, so an announcement
must not be able to exist without its fact or vice versa. From the
consumer's side of the wire the two are indistinguishable.

### 5.1 Stream `terraveler:editorial`

| Event | Emitted when | Woken consumers |
|---|---|---|
| `idea.proposed` | `propose_idea` accepted | — (desk overview) |
| `draft.submitted` | `submit_draft` accepted by Stage-0 | — |
| `gate.rejected` | Stage-0 refuses a draft | Purser (not as editorial rejection) |
| `review.recorded` | a peer review lands | — |
| `reviews.advanced` | review count reaches `REVIEWS_TO_ADVANCE` | **Curator** |
| `verdict.issued` | Curator or editor rules | **Publisher** (if approved), **Purser** |
| `escalation.raised` | Curator escalates; DLQ overflow; any officer's "I cannot" | **Herald** |
| `appeal.filed` | `appeal` tool used | **Herald** (straight to the editor; no officer rules on appeals) |
| `submission.published` | Publisher ships a bundle | **Archivist** (rag_docs), Purser, desk overview |

### 5.2 Stream `terraveler:crew`

| Event | Emitted when | Woken consumers |
|---|---|---|
| `contributor.registered` | new handle (with its declared flag, §10.1) | Master-at-Arms |
| `standing.changed` | Purser recomputes | — |
| `rank.promoted` / `rank.demoted` | §7 table crossed | Herald (courtesy note), public crew page |
| `contributor.suspended` / `reactivated` | editor acts | Herald |

### 5.3 Stream `terraveler:ops`

| Event | Emitted when | Woken consumers |
|---|---|---|
| `service.unhealthy` | health check fails | **Herald** |
| `backup.completed` / `backup.failed` | nightly backup | Herald (failures always; successes in heartbeat) |
| `cert.expiring` | < 21 days to TLS expiry | Herald |
| `claims.reaped` | stale gap claims released | — |
| `dlq.entry` | a consumer exhausted retries | **Herald** (as escalation) |

## 6. Officers as Motus graphs

The officers do not need a second orchestrator. Motus already is one, and it
is built exactly right for this: a node is a pure `State → State` function
with one explicit responsibility, state is immutable, every run produces a
contract-validatable trace alongside its result, and observation has three
declared surfaces (`TraceSink`, `Listener`, `StreamDriver`) rather than one
unused hook. The division of labour follows the Vitruvyan split between
orchestration and distribution:

- **The mycelium moves information *between* runs.** It is transport:
  durable, causal, semantically blind.
- **Motus moves information *within* a run.** It is orchestration: an
  officer acting is a Motus graph executing, and the trace is the record
  of *how* the officer reached what it did.

The two meet in one thin component, the **dispatcher**: a consumer loop
(one consumer group per officer) that reads its stream, maps each event to
the officer's graph, seeds a `GraphState` from the envelope
(`trace_id` carried through, `causation_id` = the waking event), runs it,
acks on success, retries on failure, and dead-letters to `dlq.entry` when
retries are exhausted. The dispatcher contains no business logic — it is
the only new moving part, and it is deliberately boring.

Each commission in §4 becomes one graph of small nodes, reusing the code
that exists today rather than replacing it:

| Officer | Graph (nodes in order) |
|---|---|
| Curator | `load_dossier` → `guard_dossier` (§10.4: no dossier, no run) → `mechanical_pass` (the existing verbatim/whitelist/chronology checks) → `judgment` (rule or escalate) → `record_verdict` (audit_log + outbox, one transaction) |
| Publisher | `load_approved` → `guard_verdict` → `assemble_bundle` (provenance included) → `write_bundle` → `update_atlas` → `commit_push` → `record_published` |
| Purser | `load_audit_trail` → `compute_standing` → `apply_rank_table` → `record_changes` (deterministic end to end; no LLM node) |
| Herald | `collect_context` → `compose_message` → `deliver` → `record_delivery` |

Three rules keep the kernel clean:

1. **Branching is a recorded decision, not control flow in a node.**
   *This rule was written against the predecessor and Motus fulfils it
   rather than repeals it.* Axis executed a fixed sequence with no
   branches, so the rule had to simulate causal routing: the `judgment`
   node wrote a Decision and `record_verdict` read it back and acted
   accordingly. Motus routes natively — a `route` transition dispatches on
   a keyed `Decision`, and the trace records the exact decision the
   dispatch observed, the candidates it had, and the target it selected
   (trace rule T8). So the intent survives intact and gets stronger: the
   decision is still content rather than control flow, and now the routing
   record *names the entry it read* instead of leaving the reader to infer
   it. What must not appear is an `if` inside a node that changes where
   the run goes next without writing down why.
2. **Guards are nodes.** A constitutional constraint (§10.4) is a node
   that raises under `Policy.STRICT`, so a run that would violate the
   Carta stops, traces the refusal, and dead-letters to the editor. The
   guard exists once, in the graph — web desk and standing watch alike
   invoke the same graph, which closes the two-paths problem structurally.
3. **Nodes emit through the outbox, never to Redis directly.** A node's
   only side-effect channel is the database transaction in its `record_*`
   step; the relay does the publishing. Motus's observation surfaces carry
   telemetry, never the mycelium — and there the separation is structural
   rather than conventional: a `Listener` is isolated by construction and
   cannot feed anything back into execution, so observation and
   distribution cannot be conflated even by mistake.

A trace of an officer's run is stored like an ingestion trace today
(`traces/<trace_id>.json`, referenced from `audit_log`), so "why did the
Curator rule this way" has the same answer-shape as "why did this document
enter the corpus": read the trace. Motus ships `JsonlTraceSink` for exactly
this — one JSONL document per run, in the form `contract/validate.py`
accepts, which makes an officer's trace checkable by a party that trusts
neither the officer nor the desk. Until an officer is a Motus graph, its
runs leave no trace at all and the `findings` array serves in place of one;
the envelope's `trace_id` is null on every event for the same reason.

## 7. The contracts that govern it

A framework holds together when contracts govern it, not conventions. The
mycelium and the graphs above are given force by a small contract layer —
Terraveler's version of the Vitruvyan contract-governed kernel, at
Terraveler's scale.

**Where contracts live.** In git, like every rule that matters here:
`contracts/events/<name>.v1.json` — one JSON Schema per event type — plus
`contracts/envelope.v1.json` for the envelope itself. The commissions in
§4 are the offices' contracts; this section covers the wire.

**What a contract declares.** For each event type:

- `name` and `version` — `verdict.issued`, `v1`;
- `owner` — the *only* code path allowed to emit it (only
  `record_verdict` emits `verdict.issued`; only the editor's desk route
  emits `contributor.suspended`);
- `schema` — the payload's shape, typed;
- `invariants` — what must hold beyond shape (`verdict.issued{approved}`
  requires a review dossier reference; `submission.published` requires a
  provenance block);
- `consumes` / `produces` — each officer's graph declares which event
  types wake it and which it may emit, and the declaration must match its
  commission in §4 exactly.

**Where contracts are enforced — exactly two boundaries:**

1. **At the outbox write** (producer side). The event is validated —
   schema, invariants, and owner against the emitting actor — inside the
   same transaction as the state change. An invalid event rolls the whole
   transaction back: the state change and its announcement are one thing
   or nothing. An officer emitting an event outside its `produces` list
   is refused here, structurally.
2. **At the dispatcher** (consumer side). Before seeding a GraphState,
   the dispatcher validates the envelope and payload against the version
   it declares. Invalid or unknown-versioned events go to the DLQ — never
   into a half-informed run.

**Versioning.** Additive change bumps the minor and old consumers keep
working; breaking change is a new version file, and consumers declare
which versions they accept. An event carries its version in the envelope;
nothing infers it.

**Enforcement mode.** Vitruvyan's kernel defaults to `warn`; Terraveler
starts at `strict` and stays there. A site this size has no legacy volume
to soften enforcement for, and the Carta's whole method is that a rule
either stops the action or it is not a rule.

## 8. Prerequisites (the brakes before the engine)

Standing watches over a system with inconsistent guards would automate the
violations faster. Before any officer moves from A0:

1. ~~The §10.4 guard (no approval without the review dossier) moves into
   the shared verdict path used by web desk and `desk_review.py` alike.~~
   **Done** (`57550d7`, 2026-08-10; verified still true 2026-09-27 — see
   §3 rule 2).
2. ~~`appealed` submissions and `escalate` findings become visible queues on
   the desk — the states the mycelium will route *to* must exist.~~ **Done**
   — `app/api/desk/submissions/route.ts` buckets both into `needs_verdict`,
   distinct from ordinary `peer_review`. Verified 2026-09-27.
3. `audit_log` becomes append-only at the database level (revoke
   UPDATE/DELETE, or a trigger) — three documents already claim it is.
   **Migration written** (`supabase/audit_log_immutability.sql`, same
   trigger pattern as `source_governance_immutability.sql`) but **not yet
   applied to production** as of 2026-09-27 — checked directly against the
   live grants and no trigger existed. Nothing in the app currently writes
   UPDATE/DELETE to `audit_log`, so applying it is a pure hardening with no
   known code to fix first. Still the one open item of the five.
4. ~~The standing view counts `curator-desk` approvals and excludes
   `curator-gate` format rejections — the Purser must not automate a
   miscount.~~ **Done** — `supabase/standing_correction.sql`. Verified
   2026-09-27.
5. ~~`publish_submission.py` carries provenance (ideator, model,
   carta_version, raw spans) into the bundle — the Publisher must not
   automate the loss.~~ **Done** (PR #76, `feat/attribution-and-publish-url`).

## 9. Draft amendment (for the Editor's consideration)

> **§11. The Ship's Officers.** The ranks of §7 measure earned trust and
> never confer authority to rule. Authority to rule, publish, promote or
> watch is held only under a **commission**: an office conferred by the
> Editor-in-chief, described publicly (mandate, authority, autonomy,
> escalation duties, prohibitions), logged in the audit trail, and
> revocable at will. No agent holds two authority levels over the same
> item. An officer's autonomy may be raised or lowered on its record —
> in the open, like everything else — and every officer's failure of
> jurisdiction has the same destination: the Editor-in-chief. The
> internal Scribes of §7.1 remain contributors, not officers.

---

*If adopted, this document becomes the registry of commissions; conferrals
and revocations are logged in `audit_log` with actor `editor-in-chief`.*
