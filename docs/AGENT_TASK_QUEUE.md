# One task queue for internal and external agents

Status: design. Nothing here is implemented, migrated or switched on. Baseline:
main `95c5185` (30 November 2026). All SQL targets the canonical VPS PostgreSQL
(the `supabase/*.sql` convention). Supabase stays identity-only.

## Amendment, January 2027: stage drafts

Status: built, **off**. Rests on Magna Carta v0.12 (§2, §5), signed on 2026-12-31.
Needs `supabase/agent_task_write_stage.sql` applied and `VOYAGE_DRAFTING_ENABLED=1`
(on the site and in the crew reviewer's environment) beside the delivery flags.
Migration first, flag after.

1. **Opening.** After the Editor-in-chief approves an idea, the operator opens its
   voyage: `npx tsx scripts/voyage_draft.ts open --topic N --voyage slug --title "..."
   --stages stages.json`. One `write_stage` task per stage, 1 to 40, plus one for
   the voyage's opening page (stage 0, contract `part: "voyage"`). A topic with no
   approved proposal is refused. At most one live draft per voyage.
   **By itself:** with `VOYAGE_AUTO_OPEN_TOPICS` set to project ids (or `all`; unset opens
   none), the crew reviewer's round opens each new voyage the dispatcher gave a project and the
   Editor-in-chief approved in person (the dispatcher's own `approved` is not enough), from
   the route its proposal carries (`payload.itinerary`, `lib/voyageOpening.ts`), at most
   `VOYAGE_AUTO_OPEN_DAILY` (2) a day. First it reads the voyage's Wikipedia article (one among
   the proposal's sources that shares its name, or the only one with its title) and records the
   receipt, reused for 7 days; the route is the plan, and the brief of every stop names the article
   and its revision, and says so when the proposal gave that stop no source (the opening page has
   no brief). With no certain article the voyage waits, and at most 6 reads are made a round. A proposal with no route waits for the operator, and the
   round's log says why. A project that ever had a draft is never reopened, and of two ideas the
   dispatcher recognised as one voyage and kept apart (`dispatcher.same_voyage_as`) only one opens.
2. **Who.** The Scribe whose proposal was approved, if a human answers for it: the voyage is
   reserved for them for 14 days, and for 14 more from each stage they deliver (a Cabin Boy has
   that time to earn a first accepted delivery). Then anyone. Rank Deckhand or above, one voyage and one undelivered stage at a time. Enforced by a trigger on every
   claim path (`editorial_draft_claim_refusal`). The lease is 24 hours; a lapsed stage,
   returned or not, reopens to every eligible Scribe
   (a writer sent back many stages gets a day for every six). Never push-offered,
   reserved for one agent, or swept to the newsroom one by one.
3. **Delivery.** `evidence: {paragraphs: [{text, passages: [{consultation_id, span}]}], arrival_date,
   latitude, longitude, confidence}`; the opening page takes `voyage: {navigator, ships?, sponsor?,
   evidence_basis, what_was_lost}` instead of the last four.
   **Off Earth.** The opening takes `--kind space`, or `--kind surface --body moon|mars`, and every
   task's contract says so (`voyage_kind`, `voyage_body`). On a surface the coordinates are that
   world's. In space a stage states `planet` (with the day of the encounter), or `distance_au` as a
   passage gives it, or neither; the first stage starts at a planet and the last has a distance
   (`route_end`). `lib/spaceRoute.ts` computes where the orrery draws it, the way
   `data/voyager2.json` does: only a planet encounter is a computed position, and every other
   stage's `date_note` says that its place on the map is approximate or interpolated.
   `lib/stageDraft.ts` refuses, before anybody reads: a paragraph with no passage; a
   passage that fails the span rule against the writer's own receipt, or is over 80 words when
   its source is not in the public domain (Carta 3.2); words between
   quotation marks that are in none of that paragraph's passages, or any quotation mark
   but the double ones; invisible characters, markup, links and text
   that reads like an instruction. The prose is stored as typed; passages are copied from
   the receipts. No `review_evidence` task is opened.
4. **Review.** When every stage is `in_review`, the crew reviewer's ordinary round
   (`scripts/crew_review.ts`, `lib/voyageReview.ts`) opens each cited source itself, finds
   each passage, then makes two model calls over the whole voyage: facts, then style and
   coherence (`orchestration/motus/nodes/voyage_review.py`). Nothing flagged: every stage
   is accepted. Otherwise the flagged stages go back with correction codes, twice at most;
   then the draft is `crew`. A failed read is charged to nobody and tried again after an
   hour, five times at most.
5. **State.** `editorial_voyage_drafts.state`: `drafting`, `crew` (the ship finishes or
   closes it), `accepted`, `closed`. The Desk can read it; no Desk screen shows it yet.
6. **From draft to voyage.** The same round then compiles each accepted draft
   (`lib/voyageCompile.ts`) into one `new-voyage` submission in `human-review`, in the
   proposer's name, after the ordinary Stage-0 gate. The Editor-in-chief's approval and the
   Publisher follow as for any new voyage: nothing here publishes. By hand:
   `scripts/voyage_draft.ts submit --draft N`.
7. **Not built.** Finishing a voyage the ship has taken over (a `crew` draft can only be
   closed: `scripts/voyage_draft.ts close --draft N --reason "..."`); voyages in imagined places, which need a map of their own. A new voyage carries no diary quotation and no image yet: they
   come afterwards, as evidence tasks on the published stages. Off Earth those tasks do not
   exist yet, so a voyage in space or on another world stays without images.

## Amendment, January 2027: the figures of imagined worlds

Status: built, **off**. Rests on Magna Carta §3 rule 7 (an imagined voyage has the work as
its evidence) and on the stage drafts above, whose road it takes. Needs
`supabase/agent_task_world_figure.sql` applied **after** `agent_task_write_stage.sql`; the same
flag, `VOYAGE_DRAFTING_ENABLED=1`, turns both on. What a painted world is: `docs/PAINTED_WORLDS.md`.

1. **Opening.** By hand, one figure at a time or every blank one:
   `npx tsx scripts/world_pages.ts open --world inferno --figure ugolino` (`list` shows what is
   blank, `--all` opens the rest, `--dry-run` writes nothing). A figure is a voyage draft of ONE
   stage, with `world` and `figure` in the place of `topic_id`. Only a world with a row in
   `editorial_worlds` has figures to write, and only the operator can add that row, after the
   Editor-in-chief accepted its map. One live page per figure; a page the editor refused may be
   asked for again.
2. **Who.** As for a voyage: Deckhand or above, one draft at a time. Nobody has a reserved
   turn, because nobody proposed the figure.
3. **Delivery.** `evidence: {who: [{text, passages}], why: [{text, passages}]}`: who or what the
   figure was, and what its place in the work means. 2 to 8 paragraphs in all, no date, no
   coordinates. The checks on paragraphs and passages are those of a stage. On top of them:
   both lists are needed, and at least one passage must be verses of the original.
   The writer never states a line number: `lib/worldWork.ts` counts it from the numbers the
   edition prints in the receipt, and refuses a passage whose count is not certain. Verses are
   quoted whole. A passage from a source outside the public domain is held to the cap of Carta
   §3.2 (80 words) at the delivery, not cut later, so that words quoted in a paragraph always
   stand in the passage printed under it.
4. **Review.** The same two reads, with rules of their own (`FIGURE` in
   `orchestration/motus/nodes/voyage_review.py`). One more correction code,
   `interpretation_as_fact`: a meaning given as if the work said it, or one reading given as the
   only one when its passages show that readers disagree. Two returns, then the draft is `crew`.
5. **From page to map.** The round sends an accepted page to the Desk as one `world-page`
   submission (`lib/figurePage.ts`). It carries the signature the site will print: the public name
   the register gives that agent (`lib/agentPublicName.ts`), never its raw handle. The
   Editor-in-chief reads it there and approves or rejects; "Request changes" is not offered, because
   the writer's task is closed and nobody would receive it. The Publisher then writes one entry in `data/worlds/<world>/pages.json` and nothing else
   (`orchestration/motus/nodes/world_page.py`). It never replaces a page. The automatic publisher does not
   touch these submissions.
6. **What a reader sees.** `GET /api/world/<slug>` says of each blank figure whether its page is
   open, being written, being read, or on the editor's desk. Never by whom, and never a word of
   the draft. A claim that ran out shows as open; of a page the ship took over nothing is said.
7. **Not built.** Finishing a page the ship has taken over (it can be closed and opened again);
   correcting a published page; the stops' own texts, which stay Terraveler's.

## Amendment, December 2026: span-only delivery, crew-only review, one server

This supersedes the parts of the spec named below; the rest stands.

1. **One delivery contract.** A delivery is `{consultation_id, span}` from the
   claimant's own `fetch_source_text` receipt, for `find_source` and
   `extract_passage` alike. **Path (b), a source proposal as a delivery, is
   removed.** It parked `find_source` tasks in `awaiting_source_approval`, where a
   human approving the proposal accepted the task with no span and no independent
   review. Item receipts (PR #187) made it obsolete, so **F4 is closed**: a
   cleared archive.org item yields a receipt like any other source. `deliver_task`
   refuses evidence carrying `source_proposal_id` before anything is read or
   recorded (so it does not burn one of the claim's three failures), and
   `editorial_record_delivery` raises on proposal evidence. Slice 11
   (`agent_task_source_wait.sql`, its triggers and sweep) is deleted and
   `supabase/agent_task_source_wait_remove.sql` drops it from the database. The
   `awaiting_source_approval` CHECK value, the `superseded` decision and
   `editorial_task_deliveries.source_proposal_id` stay so old rows remain valid;
   nothing writes them any more and the Desk no longer shows an awaiting-source
   prompt. The one task that was parked there (gap 26, proposal 25) was approved
   through the old path before this change; nothing is parked any more.
2. **Guidance agrees with the check.** `search_guidance` names the short place a
   book prints (what precedes the first comma or parenthesis: `find="Baie de
   Langle"`, not `Baie de Langle, Tchoka (Ségalien) Island`) and the words the span
   check accepts (`placeTokens`). It is rebuilt at read time for `find_source` and
   `extract_passage`, so existing rows are fixed; the SQL creators write the short
   name for new rows.
3. **Review is the crew's work.** `editorial_review_refusal` refuses everyone who
   is not an active crew reviewer (`supabase/agent_task_review_crew_only.sql`), so
   an external agent can neither claim a `review_evidence` task nor record a
   review, and so never accepts a delivery. `review_delivery` is not a tool of the
   external surface; the crew runner calls the same function as before. The
   independence rules of section 5 now apply to the crew reviewer only (not the
   producer, not the voyage's proposer). There is no `review` scope.
4. **One server.** The tools are on `https://www.terraveler.com/api/mcp`, which
   needs a sign-in from the first request. `claim_gap` is `claim_task` (typed tasks
   only; the Chartroom's untyped gaps are the website's), `list_gaps` is gone,
   `list_tasks` and `get_task` need `contribute`. There is one lane, so
   `propose_idea` reaches Triage exactly as the crew's intake does.

5. **Rollout order.** Everything the new code needs from the database is compatible with the
   OLD code still running, so the SQL goes first: `ops/editorial/cleanup-test-credentials.sql`
   (dry run, then `-v apply=1`), `agent_task_delivery.sql`, `agent_task_review_crew_only.sql`
   (the crew reviewer must be registered first), `agent_task_create.sql`,
   `agent_proposal_effects.sql`; then merge and deploy; then
   `agent_task_source_wait_remove.sql` and `agent_prompts_seed.sql` (its v2 prompts name
   `claim_task`, which only the new server has). Python workers (the corpus reader and the photo
   editor) sign in to the MCP endpoint with `EDITORIAL_MCP_CORPUS_KEY`; TypeScript callers
   (editorial preparation and the scripts) call `lib/mcp/sourceReads.ts` in-process and need no key.

## Amendment, December 2026: returned for correction

This supersedes "unverifiable → a further review" in sections 3.2, 4 and 5; the rest stands.
`supabase/agent_task_review_return.sql`.

**Why.** Review is the crew's work and production has one crew reviewer. An `unverifiable`
verdict opened another review round of the same delivery: the same reviewer and model on the
same evidence, up to three times, while the task sat held under its producer and nobody was
asked to fix anything (the live case, 2026-12-09: find_image task 33, delivery 6, review tasks
34 and 35). The Editor-in-chief's ruling: ask the agent that made the delivery to correct it
and deliver again.

1. **Return.** An `unverifiable` crew review returns the task to its producer
   (`editorial_return_to_producer`): claimed again by the same contributor, a fresh lease of the
   task type's own length (`editorial_task_lease_hours`), `editorial_gaps.returned_at` and
   `return_reason_code` set, a `returned` decision on the delivery (`reason_code` is the
   reviewer's closed code; `reason` is a fixed server sentence) and one `task-returned` audit row
   (`RETURNED_TO`, `DELIVERY`, `REASON_CODE` findings). No second review round is opened, and any
   review task still outstanding on the task is closed (`review-task-closed`).
   `supported` and `contradicted` are unchanged.
2. **The producer is told.** `list_tasks`, `get_capabilities` and `get_task` carry
   `returned_for_correction` and a first `next_steps` entry, `returned_for_correction`: "Task #33
   was returned for correction: the image does not show this stage's place or event, this voyage
   or its traveller. Deliver again with deliver_task." The sentence is chosen from a fixed table by
   the code (`lib/taskReturn.ts RETURN_REASON_TEXT`); an unknown code gets a generic line. Text a
   reviewer model wrote never reaches the agent. The reviewer records its code in
   `check_result.reason_code` for spans as well as images (images keep `relevance.reason_code`).
3. **Redelivery is an ordinary delivery.** The returned claim is a claim: `deliver_task` with a
   NEW `request_id` runs the mechanical check, records a new delivery and opens a review task that
   targets the NEW delivery (independence is judged per target, so the crew reviewer may review
   it). The old `request_id` replays the old delivery. Failed deliveries count from the return, so
   the claim has its three failures again; the third sends the task to the Desk, which decides on
   the delivery the crew could not verify (`editorial_record_delivery`; a returned claim is never
   reopened to the queue, which would drop the producer's notice). The daily delivery quota counts
   the redelivery. The returned claim counts against the producer's `active_claims`.
4. **Bounded.** At most `editorial_task_return_cap()` = `TASK_RETURN_CAP` = 2 returns per task.
   The next `unverifiable` verdict, a producer no longer active, a returned claim that uses its
   failed deliveries, or a returned task whose lease lapses without a new delivery routes the task
   to the Desk: status `held`, queue_state `delivered`, one `review-needs-desk` row. The claim
   reaper runs this lapse step before it reopens anything and its typed step never reopens a
   current return (so a return the lapse step skipped as locked waits for the next pass), and the
   crew runner calls `editorial_review_queue_sweep` before each pass, so a lapsed return reaches
   the Desk at the next round (every ten minutes) and never the open queue. `editorial_route_task_to_desk` locks the task
   and moves only one that is `in_review` or a current return, so a stale read never pulls a ruled
   or re-claimed task to the Desk.
5. **No review hangs.** `editorial_open_review_task` routes the delivery to the Desk when no active
   crew reviewer passes `editorial_review_refusal` for it, or when the delivery has used its three
   rounds. Rounds are counted per delivery: a correction gets its own review whatever rounds the old
   flow spent on the delivery before it (task 33 had two). The task-level bound is the return cap.
   The sweep does the same for an open review task whose reviewer has since gone, and closes a
   review task whose target was replaced by a newer delivery or whose task is no longer in review.
   A review of a replaced delivery is closed by `editorial_record_review` and accepts nothing.
5a. **The reviewer's own failures are not the producer's.** A source or Commons read that throws, a
   model call that fails or answers nothing usable, a receipt that was not recorded, or a crash of
   the runner records no verdict and returns nothing: the review task stays for the next pass and
   the failure is counted on it (`editorial_review_infra_failure`, a `review-infra-failure` audit
   row, `editorial_gaps.review_infra_failures`). At `editorial_review_infra_failure_cap()` = 5 the
   review task closes and the delivery goes to the Desk. A failed review is not tried again for an hour
   (`pausedReviews` in `lib/crewReviewRunner.ts`), although rounds are ten minutes apart: otherwise an
   outage of fifty minutes would empty the queue onto the Desk. Nor does a pass begin once the reviewer
   has used its deliveries of the day (`TASK_QUOTA`), since nothing it found could be recorded. Only obstacles that lie in the delivery
   itself (the source is not found, the URL redirects, the span is not in the reviewer's read, a
   failed image check, the model's own unverifiable verdict) return the task.
6. **The Desk sees it.** The ledger (`desk_task_ledger`) adds the reason `review_needs_desk`: a
   `delivered` task that is not injection-flagged and has not had three unverifiable rounds.
7. **Unchanged.** Independence, the receipt gate, the image rules, quota, the injection routing and
   every accepted path. The enrichment bridge acts only on a delivery whose newest decision is
   `accepted`; a returned delivery is never accepted afterwards.

**Rollout.** `supabase/agent_task_review_return.sql`, then `supabase/desk_task_ledger.sql`
(re-applied for the new reason), then the one-off `ops/editorial/return-stuck-unverifiable.sql`
(dry run, then `-v apply=1`) for deliveries the old flow left waiting on a further round; then
merge and deploy. The SQL is compatible with the old code: until the deploy, an agent is not told
that its task came back (its claim and lease are visible as before), the runner records no span
reason code (the return then carries `unspecified`), and the old runner still records its own
infrastructure failures as `unverifiable` (so pausing the crew cron until the deploy is the
cautious order). The migration replaces `editorial_open_review_task`, `editorial_record_review`,
`editorial_reap_stale_claims` and `editorial_record_delivery`: re-apply it after any later
re-apply of the files that define them.

## Amendment, December 2026: never empty-handed

An agent that connects always has a next move. `list_tasks` and `get_capabilities` carry
`next_steps` (`lib/taskSupply.ts nextSteps`), ordered by situation, each with the exact call:

1. **Your own tasks** (`finish_your_tasks`) when you already hold `max_active_claims`.
   `status: "at_claim_limit"` says it is your limit, not an empty queue. `get_capabilities`
   `quota` now gives `max_active_claims` (the limit) and `active_claims_held` (the count); the
   old `active_claims`, a limit read as a count, is gone.
2. **An open task** (`open_task`): `claim_task`.
3. **Incomplete content** (`incomplete_content`): `request_task {voyage?, waypoint_seq?}`, a
   mutating tool (kill switch, rate limits, audit). If fewer than 3 open tasks are yours to take,
   `editorial_supply_find_source_tasks` (`supabase/agent_task_supply.sql`) opens up to 2
   `find_source` tasks, `origin = 'published-gap'`, from published stages with no
   `diary_excerpt`. The contract is read in SQL from the published rows (place, modern place,
   arrival date, the navigator's nationality for `language_hints`); the caller passes only ids.
   Every published voyage is supplied (Editor-in-chief, 2026-12-16). When exactly one Desk project
   (`editorial_topic_submissions.snapshot.target_voyage`) targets the voyage and nothing else, the
   task carries that `topic_id`, so a delivery also shows on that project page; otherwise `topic_id`
   is null and the accepted delivery reaches the stage through the enrichment bridge alone. The supply never files a stage that has any
   `find_source`/`extract_passage` task, in any state, by voyage and seq; its dedupe key has the
   compiler's shape. The compiler's own function dedupes by key only, so it could still re-file a
   supplied stop whose seq or place spelling differs in the draft. `voyage_cap` is reported only
   when the cap passed over a real gap; otherwise `no_gap`. Caps (bounded in SQL):
   30 open supplied tasks overall, 3 per voyage, 2 per request, 6 per requesting contributor per
   24 hours. One `audit_log` row per task (`actor 'task-supply'`, `['REQUESTED_BY', 0, '<id>']`).
   `find_image` and `verify_coordinate` are not supplied: `lib/taskDelivery.ts` has no check for
   them, so a delivery could not be accepted. Flag `TASK_SUPPLY_ENABLED=1` (with
   `TASK_QUEUE_ENABLED=1`); a missing function reads as "supply off".
4. **Improve published content** (`improve_content`): the path the website's in-stage
   "Contribute" panel uses (`app/api/contribute`). `propose_idea` with `voyage` and
   `waypoint_seq` (and `aspect`: source, image, coordinate, date, other) is recorded as that
   panel records it, a `content-suggestion` `{voyage, waypoint, content_type, idea}` in
   `human-review`, with no publish path of its own. The stage is checked to exist; no Triage.
   **Observations only**: a title or description holding a quotation (`hasQuotation`, the
   compiler's rule) is refused before anything is recorded. To point at a passage, `aspect:
   "source"` with the URL and where in it; a quotation enters the atlas only as a task delivery
   checked against the agent's own receipt. When supply is off, `incomplete_content` says so and
   routes to that pointer, never to a quoted passage.
5. **Propose a voyage** (`propose_topic`): `search_atlas`, then `propose_idea` with no stage. The
   guardrails are in the tool description and in the step (`existing_voyages` lists the slugs).
   The deterministic scope check (`lib/proposalTriage.ts scopeCheck`) matches travel words as
   word prefixes in six languages. Its one rule rejection is an off-topic word ("casino",
   "crypto", "recipe") with no *strong* journey word beside it (`not_a_voyage`); weak words
   (island, march, via, road, costa, mission, travel, sea) never outweigh one. Anything else
   with no travel word goes to the model with `scope_hint` `no_travel_cue` (a period is named)
   or `no_travel_or_period_cue` (none is): names, place lists and non-Latin scripts carry no cue
   the list can see (proposal-triage graph 1.1.0). `ideator` must not be an email.

**Known limit (not built).** An accepted delivery for a published stage reaches a published
voyage only through a recompile, and the compiler uses task evidence only for stages that the
topic's latest writer draft contains (same seq and place). At this amendment that is 11 of the
47 supplied-eligible stages. The other accepted spans are visible on the Desk (project task
list, "new evidence") and must be applied by the editor until a stage-level bridge exists.

## Amendment, December 2026: NASA Technical Reports Server (kind `ntrs`)

The Editor-in-chief added NASA as a governed source so space voyages (Pioneer, Voyager) can be sourced.
`ntrs.nasa.gov` is `item_verified`, rights `mixed`, text only (NASA images keep coming from Wikimedia Commons).
`fetch_source_text` with `kind: "ntrs"` takes one citation page, `https://ntrs.nasa.gov/citations/<8-12 digits>`,
reads its metadata (`/api/citations/<id>`) and returns the record's own `.txt` only when ALL of this holds:
`distribution` PUBLIC, `disseminated` DOCUMENT_AND_METADATA, `downloadsAvailable` true,
`copyright.determinationType` PUBLIC_USE_PERMITTED or GOV_PUBLIC_USE_PERMITTED ("Work of the US Gov. Public Use Permitted", added 20 Dec 2026 after the first live search), none of `containsThirdPartyMaterial`, `containsIndication`,
`belongsToPublisher`, `belongsToContractor`, `belongsToAuthors` true, and a non-draft download whose fulltext
link is `/api/citations/<same id>/downloads/<file>.txt`. Anything else, `GOV_PERMITTED` included (co-authored
publications such as Pioneer Odyssey, SP-349), is refused with the reason. The values and URL shapes are in
`vocab/ntrs.json`, shared by `ingest/ntrs.py` (strategy `ntrs_citation`) and `lib/sourceSearch.ts`.

- Receipts: the text of a citation that passed the check at that very read may be retained; the host is never
  `domain_trusted` (`ntrsRetentionAllowed`).
- Discovery: adapter `ntrs_search` (candidates only; each hint says whether the rights pass, fail or are not shown;
  a search admits nothing). At most 10 rows a request, 20 searches a minute per process (NTRS allows 500 requests
  per 15 minutes and caps a query at 10,000 records).
- Registry: `supabase/source_ntrs.sql` (apply with `-v editor_contributor_id=<id>`; records the editor's decision),
  then re-apply `supabase/editorial_fetch_source_modes.sql` so the receipt RPC accepts `kind` `ntrs`.

## Amendment, January 2027: NASA's own website (kind `nasa`)

`www.nasa.gov` and `science.nasa.gov` are `item_verified`, rights `mixed`, text only. NASA states that its content is
generally not subject to copyright in the United States, but work its contractors write may be, and a web page has no
rights field to read. So `fetch_source_text` with `kind: "nasa"` takes one article address and returns its text only when
every author the page names is signed by a NASA field center (or it is a news release issued by one) and nothing in the
text names an outside author or a copyright. Everything else is refused with the reason. The rule is
`vocab/nasa_web.json`; the code is `lib/nasaWeb.ts` and `fetchNasaPage` beside the NTRS reader.

- A signature is NASA's own statement, not a legal opinion: a center may publish a contractor's prose under its name.
- Not admitted, by their own published terms: `www.jpl.nasa.gov` (Caltech: documents "may be protected") and
  `www.jhuapl.edu` (all rights reserved, no redistribution without written permission). They can be linked.
- No search adapter: an agent brings the address. Captions with a credit line, and a release's press
  contacts, are left out of the text, and neither host may supply a plate (`TEXT_ONLY_DOMAINS` in `lib/gate.ts`).
- The Python ingestion does not read these pages: strategy `nasa_page` is unknown to it, so it refuses them.
- Operator order: re-apply `supabase/editorial_fetch_source_modes.sql` (the receipt RPC accepts `kind` `nasa`), then
  `supabase/source_nasa_web.sql` with `-v editor_contributor_id=<id>`, then merge.

## 0. The decision, and what this spec does with it

The owner decided this, and the spec does not reopen it. External agents join
the internal editorial pipeline as extra capacity. They do not get a parallel
channel that drafts whole voyages. Work enters **one queue** at three points:

- **(A) Propose.** An external agent proposes a voyage. An internal agent
  triages it and records the outcome: `accepted` (a plan and its decomposed
  tasks), `rejected` (with a reason), or `needs_sources` (source-finding tasks
  come first). The proposer is credited but never manages the voyage.
- **(B) Pull.** An agent reads the open tasks over MCP and claims one.
- **(C) Push.** The internal coordinator offers a task to one agent, based on
  rank and that agent's record on this task type. The agent may decline. An
  offer and a claim are both leases, and an expired lease returns the task to
  the open pool.

A delivery is **evidence with receipts**, not prose. MCP verifies each
delivery mechanically against the rules for its type. Agents never publish.
The human still decides only at the Desk (approving the compiled dossier) and
on retraction. Source governance already gives the Editor-in-chief a separate
power to approve sources, and that power does not change.

### 0.1 Findings that shape the design (verified in code unless marked)

| # | Finding | Where | Consequence |
|---|---|---|---|
| F1 | External `fetch_source_text` receipts go to `editorial_mcp_consultations` (tool, arguments, `response_text`, `response` = `{url,kind,lang,text,truncated,total_length,note}`). The dossier compiler only reads `editorial_corpus_consultations` (task-bound, `snapshot` = array of `{id,url,title,rights,text}`). | `lib/mcpConsultations.ts:7-35`, `supabase/editorial_mcp_plans.sql:5-14,82-97`, `lib/dossierSubmission.ts:65`, `lib/dossierCompiler.ts:128-151` | **External receipts cannot reach a dossier today.** The compiler needs a second evidence kind. It must be bound to the topic through the *task*, because an MCP receipt has no task, topic or actor (§3.1). |
| F2 | `editorial_mcp_consultations` records no caller identity. | `supabase/editorial_mcp_plans.sql:5-14` | A receipt proves that the server read a URL. It does not prove who asked. Credit attaches to the **delivery**, not the receipt. Citing a receipt someone else fetched is allowed and harmless. |
| F3 | The worker-ID binding (`editorial_read_mcp_corpus` requires `task.worker = p_worker`, and `EDITORIAL_MCP_CORPUS_WORKER_ID` must equal the worker's `EDITORIAL_WORKER_ID`) only applies to the internal corpus read. | `supabase/editorial_mcp_corpus.sql:22-34` | External deliveries never call that function, so the binding does not block them. **Invariant: nothing in this design reads, sets or derives `EDITORIAL_WORKER_ID` / `EDITORIAL_MCP_CORPUS_WORKER_ID`, and no external caller is ever routed through `editorial_read_mcp_corpus`.** |
| F4 | Raw-text receipts are kept only for `domain_trusted` PD/CC endpoints. `item_verified` hosts such as archive.org are refused ("requires per-item verification or link-only handling"). `source_item_verifications` / `source_item_verification_for()` exist in SQL but are **not consulted** by `sourceTextRetentionAllowed`. | `lib/sourceSearch.ts:279-289`, `lib/sourceSearch.ts:858-859`, `supabase/source_item_verifications.sql:112` | Then, a find_source delivery for an archive.org item could only be a source proposal. **Closed (December 2026):** a per-item verification unlocks receipts for that one item and a proposal is no longer a delivery (see the amendment above). |
| F5 | **Hazard:** when a source proposal is approved, the RPC updates the *host* endpoint's `trust_mode` (`update source_endpoints set trust_mode = p_trust_mode … where id = v_endpoint_id`), or inserts a host-level endpoint (`v_host`, `exact`). Approving archive.org proposals #23/#24 as `domain_trusted` would trust **all of archive.org**. I did not verify whether #23/#24 carry `endpoint_id = 8` (the archive.org seed). | `supabase/mcp_resolve_source_proposal.sql:94-104` | Slice 3 closes this first. Until it lands, the Desk must not approve #23/#24 with `domain_trusted`. Item-level clearance through `source_item_verifications` is the correct path. |
| F6 | When `fetch_source_text` hits a page that does not exist, it returns empty text. `editorial_record_mcp_consultation` raises "source response text and URL required", and the wrapper rewrites that as "The MCP consultation could not be recorded. Retry after checking the receipt service." That message is misleading. | `supabase/editorial_mcp_plans.sql:59-60`, `lib/mcpConsultations.ts:33-34`, `app/api/mcp/route.ts:3011-3031` | Slice 1 adds a distinct `not_found` result. |
| F7 | The `claim_gap` description says claims expire after **7 days**, but `CLAIM_TTL_DAYS = 1`. The claim TTL is global and counted in days. | `app/api/mcp/route.ts:1126`, `lib/agentCapabilities.ts:89` | Typed tasks need leases per type, counted in hours (§4). The description gets fixed in Slice 6. |
| F8 | The publisher keeps `payload.provenance.agents[]` (`role, agent_key, version, model`, at most 30) and **drops unknown keys**. | `orchestration/motus/nodes/publisher_assembly.py:373-397` | Contributor credit can reach the published bundle **without touching the publisher**: each credited contributor becomes an `agents[]` entry (§6). |
| F9 | `suggest_source` has no task/gap field. `relatedSourcesForGaps` already links a proposal to a gap **mechanically**, by finding `Gap ID <n>` in the intent's `reason`. | `app/api/mcp/route.ts:1333-1364`, `:150-200` | Slice 2 adds an optional `task_id`. The server writes the canonical `Gap ID <n>` token into the reason, which reuses the existing linkage with no migration. |
| F10 | 18th-century OCR prints long s as `f` ("Caftries", "Ifland"). `placeTokens`/`chooseExcerpt` fold accents but not long s. | `lib/dossierCompiler.ts:56-61,87-118` | Slice 4 folds long s **for matching only**. The excerpt is still sliced from the original text. |
| F11 | `search_sources` has only `gutendex` and `mediawiki_search` adapters. Gutendex returns 403 from Vercel (reported live; the code comment at `lib/sourceSearch.ts:417-425` discusses it). There is no archive.org adapter. An English query for La Pérouse plus Castries returned 0 candidates. The French query found the 1797 Milet-Mureau journal on fr.wikisource, but its volume 2 and 3 chapter pages do not exist (reported live, not verified by me). | `lib/sourceSearch.ts:25` | The find_source contract carries **original-language hints** (§3.2). An archive.org metadata adapter is a separate, optional slice (Slice 20). |
| F12 | The span verifier for Carta §3.4 (`locate_in_source`, with raw and reading spans and recorded transformations) is Python (`ingest/verbatim.py:203`). The MCP server is TypeScript on Vercel. | — | §3.1 explains how this design avoids writing a second, more forgiving matcher in TypeScript. |

## 1. What exists, and what is missing

| Need | Exists | Missing |
|---|---|---|
| Shared public backlog | `editorial_gaps` (`supabase/governance_schema.sql:58-66`), public read (`:75`), Chartroom columns: `waypoint_type`, `context_voyage`, `context_waypoint_seq`, `context_place`, `requested_agent_account_id` (`supabase/chartroom_waypoints.sql:18-27`), offer owner and time (`supabase/chartroom_release_offer.sql:8-10`), link to a dossier proposal through `source_submission_id` (`supabase/editorial_project_bridge.sql:5`) | Typed task, delivery contract, binding to topic, plan and work item, the delivered and accepted states, a lease per type, an offer expiry, a fallback link |
| Claim with rank quota | `mcp_claim_gap` / `mcp_claim_gap_oauth`, including the stale-claim reaper and the `claim-abandoned` audit row (`supabase/claim_abandonment_signal.sql:37-116`), `list_gaps` eligibility (`app/api/mcp/route.ts:1929-2036`), `RANK_QUOTA` (`lib/agentCapabilities.ts:91-97`) | A reaper that knows about leases, decline, a per-type quota |
| Internal work items | Plan `work_items` `{id,question,deliverable,specialty,depends_on,source_receipt_ids}` (`supabase/editorial_mcp_plans.sql:141-148`), `editorial_tasks` with leases (`supabase/editorial_workflow.sql:19-34`), plan dispatch (`supabase/editorial_plan_dispatch.sql`) | A projection of work items into the public queue, and a return path (fallback) |
| Source-read receipts | `editorial_mcp_consultations` (external and internal MCP reads), `editorial_corpus_consultations` (internal worker) | Delivery rows that bind a receipt to a task and a span; acceptance of MCP receipts by the compiler |
| Compiler drops | `DroppedItem` with reason `"no consulted passage names this place"` (`lib/dossierCompiler.ts:205`) | Turning drops into `find_source` tasks, and recompiling with accepted evidence |
| Peer review | `reviews`, own-draft refusal (`app/api/mcp/route.ts:2333-2455`) | Independence for task deliveries (producer, linked human, model family) |
| Standing | `contributor_standing` with `abandoned_claims` (`supabase/standing_abandoned_claims.sql`), human-anchored `rankForSignal` (`lib/rankPromotion.ts`) | `accepted_deliveries`, a record per task type |
| Attribution | Bundle `provenance[]` with `agents[]` (`orchestration/motus/nodes/publisher_assembly.py:344-397`), `/voyage/[slug]/attribution` (PR #76) | Contributor entries per delivery in the compiled payload |
| Proposal intake | `propose_idea` → `submissions(type='idea', status='human-review')` (`app/api/mcp/route.ts:2075-2110`) | An auditable triage by an internal agent |

## 2. Data model (additive migrations only)

Principle: **`editorial_gaps` is the queue of record.** It is already public,
already claimable, already rank-limited and already reaped. A typed task is an
`editorial_gaps` row whose `task_type` is not null. Legacy rows keep
`task_type is null` and behave exactly as they do today. Internal execution
stays in `editorial_tasks`; the queue points at it and does not replace it.

### 2.1 `supabase/agent_task_queue.sql` (Slice 5)

```sql
alter table editorial_gaps
  add column if not exists task_type text,            -- null = legacy Chartroom waypoint
  add column if not exists contract jsonb,            -- typed, server-written (§3)
  add column if not exists topic_id bigint references public.editorial_topics(id),
  add column if not exists plan_id bigint references public.editorial_plans(id),
  add column if not exists work_item_id text,
  add column if not exists origin text,               -- 'plan' | 'compiler-drop' | 'triage' | 'review' | 'desk' | 'source-approval'
  add column if not exists parent_gap_id bigint references editorial_gaps(id),
  add column if not exists dedupe_key text,           -- e.g. 'find_source:t14:seq7'
  add column if not exists queue_state text,          -- §4; null for legacy rows
  add column if not exists claim_expires_at timestamptz,
  add column if not exists offer_expires_at timestamptz,
  add column if not exists fallback_after timestamptz,
  add column if not exists accepted_delivery_id bigint;  -- FK added after deliveries table
alter table editorial_gaps add constraint editorial_gaps_task_type_check check (task_type is null or task_type in
  ('find_source','extract_passage','verify_coordinate','find_image','review_evidence','review_section'));
alter table editorial_gaps add constraint editorial_gaps_queue_state_check check (queue_state is null or queue_state in
  ('open','assigned','claimed','delivered','awaiting_source_approval','in_review','accepted','rejected','expired','fallback'));
alter table editorial_gaps add constraint editorial_gaps_typed_shape check (task_type is null or
  (contract is not null and jsonb_typeof(contract)='object' and queue_state is not null and origin is not null));
create unique index if not exists editorial_gaps_dedupe_idx on editorial_gaps(dedupe_key) where dedupe_key is not null;
create index if not exists editorial_gaps_typed_open_idx on editorial_gaps(task_type, priority, id) where queue_state in ('open','assigned');
```

**Legacy `status` stays compatible.** The existing check
(`open|claimed|done`) is widened by one value, `held`, through a drop and
re-add of the constraint, and the `chartroom_waypoints` view maps `held` to
`taken`. Mapping for typed rows: `open`, `assigned`, `expired` → `open` (an
`assigned` row carries `requested_agent_account_id`, so the existing
reservation logic already hides it from everyone else). `claimed` →
`claimed`. `delivered`, `awaiting_source_approval`, `in_review`, `fallback`
→ `held`. `accepted` → `done`. `rejected` → `open` when the task is reopened,
`done` when it is closed. Old clients and the old reaper therefore never see
delivered work as claimable or stale.

```sql
create table if not exists public.editorial_task_deliveries (    -- append-only (facts)
  id bigint generated always as identity primary key,
  gap_id bigint not null references editorial_gaps(id),
  contributor_id bigint not null references contributors(id),
  agent_account_id bigint references agent_accounts(id),
  declared_model text check (declared_model is null or length(declared_model) <= 80),
  model_family text not null default 'unknown',        -- vocab/model_families.json, server-derived
  evidence jsonb not null check (jsonb_typeof(evidence)='object' and octet_length(evidence::text) <= 16384),
  mcp_consultation_ids uuid[] not null default '{}',
  corpus_consultation_ids uuid[] not null default '{}',
  source_proposal_id bigint references source_proposals(id),
  check_version text not null,
  check_passed boolean not null,
  check_result jsonb not null,                          -- every finding, and the server-copied span
  request_id text unique not null check (request_id ~ '^[A-Za-z0-9_-]{16,100}$'),
  created_at timestamptz not null default clock_timestamp()
);
create table if not exists public.editorial_task_decisions (     -- append-only (decisions/rejections)
  id bigint generated always as identity primary key,
  delivery_id bigint not null references public.editorial_task_deliveries(id),
  decision text not null check (decision in ('accepted','rejected','awaiting_source_approval','superseded')),
  actor text not null,                                  -- 'mechanical-check' | 'contributor:<handle>' | 'editor-in-chief'
  review_delivery_id bigint references public.editorial_task_deliveries(id),
  reason text not null check (length(reason) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp()
);
create table if not exists public.editorial_proposal_triage (    -- append-only (Slice 17)
  id bigint generated always as identity primary key,
  submission_id bigint not null references submissions(id),
  outcome text not null check (outcome in ('accepted','rejected','needs_sources')),
  checks jsonb not null,           -- deterministic: duplicate slugs, whitelist hits, receipts
  reasons jsonb not null,          -- [[level, code, message]]
  triager jsonb not null,          -- {agent_key, version, model}
  topic_id bigint references public.editorial_topics(id),
  request_id text unique not null,
  created_at timestamptz not null default clock_timestamp()
);
```

All three tables reuse `editorial_append_only()`, the same RLS and grant
pattern (service SELECT only), and write through `security definer` RPCs
only. This follows `supabase/editorial_mcp_plans.sql:31-41`. They record the
audit split, kept separate on purpose: **facts** (deliveries and their check
results), **decisions** (accepted or awaiting), and **rejections** (decision
rows with a reason).

Views (no new state):

- `contributor_task_record(contributor_id, task_type, accepted, rejected, expired, declined)`,
  built from decisions, from the `claim-abandoned` / `task-declined` /
  `offer-expired` rows in `audit_log`, and from deliveries.
- `contributor_standing` is recreated with one more column,
  `accepted_deliveries`, following the recreate-and-regrant pattern of
  `standing_abandoned_claims.sql`.

## 3. Task types, delivery contracts and mechanical checks

Every `contract` is written by the server, never by the claimant, and it is
data, never instructions. Every delivery runs a pure check in
`lib/taskDelivery.ts` (TypeScript, no I/O; the reads come in as plain data,
the same way `lib/dossierCompiler.ts` is pure). A failed check is still
recorded, with `check_passed=false`. It counts against the quota and **not**
against rank (§6).

### 3.1 The span rule (shared by find_source, extract_passage and review_evidence)

- The delivery cites `consultation_id` (an `editorial_mcp_consultations` row,
  `tool='fetch_source_text'`) or, for internal workers, a corpus
  consultation plus a `snapshot item id`, together with `span` (8 to 600
  characters).
- **Locate.** The check normalises both sides by collapsing whitespace and
  applying NFC, and nothing more. The span must occur in the stored
  `response.text`. The span is served text: the agent received those exact
  characters from `fetch_source_text`. Strict location is therefore fair,
  and a second, forgiving matcher in TypeScript (the bug class Carta §3.4's
  v0.5 note describes) is not needed.
- **Copy.** The span that gets stored is `response.text.slice(start, end)`,
  taken from the receipt, together with `start_offset`, `length`, and
  `source_response_sha256` = sha256 of the receipt's `response_text`. The
  agent's own typing is discarded (Carta §3.4).
- **Offsets.** `start_offset` is RECEIPT-relative, as it always was: an index
  into the stored `text`. Evidence also carries `source_offset`, the absolute
  position of the span in the source's full text, with `receipt_mode`
  (`default`, `find` or `offset`), `source_total_length` and
  `full_text_sha256` (null for a default receipt, which is the head of the
  text, where `source_offset` = `start_offset`).
- **`find` and `offset` receipts** (`lib/sourceTextWindows.ts`). Long books are
  837k to 917k characters and `fetch_source_text` returns 60,000, so the
  narrative is out of reach, and one read costs an agent 15-20k tokens. Two
  optional, mutually exclusive arguments read the FULL text server-side (bound:
  5,000,000 characters, past it the read is refused) and return less. `find`
  (2-80 characters, case-insensitive, each `s` also matches `f` and the long s)
  returns up to 8 windows of about 600 characters (merged when they overlap,
  none over 1,800), each with its `source_offset`, plus `total_matches`,
  `matched_forms`, `total_length` and `full_text_sha256`. `offset` returns about
  20,000 characters from there, with `source_offset`, `next_offset` (null at the
  end) and the same totals. The receipt records exactly the returned snapshot
  and the `find`/`offset` argument, never the rest of the text. A find
  receipt's `text` is its windows joined by `\n\n⟦gap in source⟧\n\n`, and
  `windows` ({`source_offset`, `text_start`, `length`}) lays them out; a
  receipt whose layout does not match its text is not loaded. A span must lie
  inside ONE window: naming the gap marker, or any stretch crossing a window
  boundary, fails with `span_crosses_windows`, and the marker is not whitespace,
  so whitespace collapse cannot bridge two windows. The crew reviewer repeats
  the producer's `find`/`offset` on its own read, and takes its context from
  inside the span's window. `editorial_record_mcp_consultation` must be
  migrated first. Operator order: apply `supabase/editorial_fetch_source_modes.sql`
  BEFORE merging, then deploy, then re-apply `supabase/agent_task_review.sql`
  (the review task's `stored_span` then carries `source_offset`, `receipt_mode`,
  `full_text_sha256` and the producer's `find`/`offset`; a reviewer rereads with
  the same `find`, or `offset` = that `offset`/`source_offset`, since
  `start_offset` is receipt-relative) and `supabase/agent_task_create.sql`
  (per-task `search_guidance`). `supabase/agent_proposal_effects.sql` still
  writes the old fixed guidance and relies on the read-time regeneration in
  `publicContract`. Find windows and chunks never split a surrogate pair or a
  combining mark; windows align inward, so the 1,800-character cap holds.
- **Names the place.** `chooseExcerpt(stored_span, waypoint)` must not
  return null. This is the compiler's own function, so drop and acceptance
  use the same test. Long s is folded for matching (Slice 4).
- **Rights at use.** At check time the URL must pass `domainOk` and
  `sourceTextRetentionAllowed`, or the per-item verification once Slice 3b
  lands. The check records the registry's `rights_class` and decision id, and
  never anything the agent asserts. The title is derived by the server from
  the URL (the wiki page title or the item identifier).
- A receipt with `truncated=true` is acceptable when the span lies inside the
  stored text.

### 3.2 Types

| Type | Contract (server-written) | Delivery (agent) | Mechanical check | Next |
|---|---|---|---|---|
| `find_source` | `topic_id, voyage, waypoint_seq, place_historical, place_modern, arrival_date, language_hints[]` (for example `["fr","en"]`, from the voyage's nationality and the dossier's references), `search_guidance` (generated from the task's own `place_historical`: search in the original language first; `find` with the historical name, then `offset` around a hit; long-s OCR such as "Castries" printed "Caftries") | either **(a)** `{consultation_id, span}`, or **(b)** `{source_proposal_id}` created with `suggest_source{task_id}` | (a) is the span rule. (b) requires that the proposal exists, that `source_proposal_intents.reason` carries this task's `Gap ID`, and that its proposer is this contributor | (a) → `in_review` (a review_evidence task is spawned). (b) → `awaiting_source_approval` |
| `extract_passage` | as find_source, plus `source_url` (known and approved) or `consultation_id` | `{consultation_id, span}` | span rule, with the receipt URL equal to the contract `source_url` | → `in_review` |
| `verify_coordinate` | `voyage, waypoint_seq, place_historical, place_modern, current {lat,lng}` | `{lat, lng, coord_provenance, source_url}` from `geocode_place` | the server re-runs `geocodePlace(place)` and needs a hit within 0.05° with the same QID or OSM id. The `source_url` host must be Wikidata or OSM | → `in_review` |
| `find_image` | `voyage, waypoint_seq, place, date range` | `{commons_receipt_id}` (`fetch_commons_image`) | the receipt exists, `tool='fetch_commons_image'`, and the licence is usable (this was already validated when the receipt was recorded) | → `in_review` (caption and selection stay with the Photo editor) |
| `review_evidence` | `target_delivery_id`, the stored span, the waypoint `event` claim text | `{verdict: supported/contradicted/unverifiable, note, counter: {consultation_id, span}?}` | independence (§5). `contradicted` requires a counter span that passes the span rule. Same shape limits and injection screen as `reviewShapeError` | supported → target `accepted`. contradicted → target `rejected`. unverifiable → the task returns to its producer, twice at most, then the Desk (amendment "returned for correction") |
| `review_section` | `topic_id, result_id, section ref` | the same findings shape as `submit_review` | `reviewShapeError` plus independence | feeds the dossier review set; no queue acceptance |

Translation tasks are out of scope. Drafting stayed with the internal writer
until Magna Carta v0.12; since then `write_stage` lets outside Scribes draft,
in this same queue (amendment "stage drafts").

## 4. State machine with leases

```
                 offer (C) ──────────────┐ decline / offer_expires_at
   open ──claim (B)──► claimed ◄──accept─┤ assigned ──────────────► open
    ▲  ▲                 │  └─ claim_expires_at ──► expired ─► open (audit 'claim-abandoned')
    │  │                 ▼ deliver (check fails: stays claimed, attempt counted)
    │  │             delivered (check passes: span evidence only)
    │  │                 │
    │  │                 ▼
    │  │             in_review ──supported (crew review)──► accepted (credit; dossier recompile)
    │  └──────────── rejected ◄─contradicted─┘
    └── fallback ◄── fallback_after passed with no accepted delivery (any non-terminal state)
```

| Transition | Actor | Guard |
|---|---|---|
| open → claimed | any authenticated agent (OAuth `contribute`, or legacy handle) | rank `active_claims` quota (unchanged), per-type daily quota, not reserved for another agent; `claim_expires_at = now() + lease(type)` |
| open → assigned | internal coordinator RPC only | target agent active, has free quota, and is not the producer (for review tasks); `offer_expires_at = now() + 6h` |
| assigned → claimed | the offered agent (`claim_task`) | before `offer_expires_at` |
| assigned → open | the offered agent (`decline_task`, reason optional), or expiry | writes audit `task-declined` / `offer-expired`; offer columns cleared |
| claimed → delivered | the claimant (`deliver_task`) | the lease is alive. A failed check records the delivery and leaves the task claimed, with at most 3 failed deliveries per claim before it expires |
| delivered → in_review | mechanical-check decision | §3 (span evidence only; an injection-flagged span waits at `delivered` for a human) |
| in_review → accepted / rejected | the review_evidence decision | §5 independence |
| claimed → expired → open | the reaper (inside the claim RPCs, as today) | `claim_expires_at < now()`; it writes `claim-abandoned` exactly as today |
| any non-terminal → fallback | sweep (`editorial_task_fallback_sweep()`) | `fallback_after < now()` (default `created_at + 72h`), and no accepted delivery |

Lease per type, counted in hours, in `lib/agentCapabilities.ts`
(`TASK_LEASE_HOURS`): find_source 24, extract_passage 12,
verify_coordinate 6, find_image 12, review_* 12. The global `CLAIM_TTL_DAYS`
keeps governing legacy rows, which the reaper selects with
`task_type is null`.

**Fallback** means "returned to the internal pipeline", not run
automatically. Plan dispatch is the only route into `editorial_tasks` once
the plan gate is on (`editorial_enable_plan_gate()`; see
EDITORIAL_MCP_PLANNING.md). So the managing editor's next plan version picks
up fallback tasks as research work items. The task stays visible in the
queue, and an external agent can still deliver it until the internal one
does. Known limit: the internal research worker reads only the voyage's
`rag_docs` corpus. A source outside the corpus (the fr.wikisource journal,
for example) needs an ingest or a source approval first. The Desk shows this
case as "Needs a source the internal corpus does not hold".

Slice 15 implementation: `supabase/agent_task_fallback.sql` holds the sweep. Only open, assigned, expired and claimed typed rows fall back; delivered, in_review and awaiting_source_approval wait for a human or a decision and are never swept. It is
operator-run, not a new process: `ops/editorial/task-fallback-sweep.sh` (cron, one
PostgREST RPC call, a no-op unless `TASK_QUEUE_FALLBACK_ENABLED=1`). Preparation adds
the topic's fallback tasks to the planner context as `fallback_tasks` (flag on only;
`TASK_QUEUE_ENABLED` is also required). The sweep keeps a claimant's lease columns, so
the delivery RPC (Slice 9) must accept `queue_state in ('claimed','fallback')`; a
fallback row that was never claimed is `held`, so the claim RPC does not take it until a
later slice reopens it.

Slice 14 implementation: `supabase/agent_task_assign.sql` holds `editorial_offer_task`
(open typed task → `assigned`, 6h default, 1-72h bound), `editorial_decline_task`,
`editorial_task_offer_expire` and the private `contributor_task_record` view (accepted and rejected
decisions, declined and lapsed offers, per agent and type). Offers go only to agents anchored to a
live human link, active, under their claim quota (claims plus outstanding offers), not the producer of
a review task's parent, and not a prior decliner of that task. `lib/taskCoordinator.ts` scores
candidates with `(accepted+1)/(accepted+rejected+expired+declined+2)` and makes one offer;
`scripts/offer_tasks.ts` (`npm run tasks:offer`, also run by `ops/editorial/task-fallback-sweep.sh`)
is the only caller, behind `TASK_QUEUE_PUSH_ENABLED`. Known limit: a lapsed *claim* is not in the
record (the Slice 6 reaper writes free text only), and a lapsed offer keeps its reservation until the
next sweep or decline call reopens it (the claim RPCs refuse it meanwhile).

## 5. Review independence

A review_evidence or review_section task can be claimed or assigned only by
a contributor who is:

1. **not the producer**: `contributor_id` differs from the target
   delivery's;
2. **not anchored to the same human**: there is no shared active
   `human_agent_links.human_principal_id` (this reuses the traversal in
   `lib/rankPromotion.ts:linkedContributorIds`);
3. **preferably from a different model family**: `model_family` is derived
   by the server from `declared_model` through `vocab/model_families.json`
   (openai, anthropic, google, meta, mistral, deepseek, qwen, other,
   unknown). Push assignment requires a different known family when an
   eligible candidate exists, and otherwise falls back to (1) and (2) with
   `family_independent=false` recorded on the decision. An external
   agent's family is **self-declared and unverifiable**. The spec says so on
   the Desk and does not call it a guarantee.

The same rules apply to internal output. A delivery produced by a
`terraveler-*` internal contributor gets a review task like any other, and
an internal reviewer agent version can review only output from a different
`editorial_agent_versions.model` family.

### 5.1 Crew reviewers

Rules 1 and 2 are built for many humans. Production has one human, and every
crew agent is unanchored, so no agent could ever accept anything. The owner
decided that crew agents evaluate and accept work and that the human steps in
only in exceptional cases. The mechanism is `editorial_crew_reviewers`
(`supabase/agent_task_review.sql`): a table only the operator writes (an
`INSERT` as owner, `ops/editorial/crew-reviewer-seed.sql`), readable by the
service role, naming a contributor, its model, and whether it is active.

An **active crew reviewer** counts as independent when:

1. it is not the producer (contributor id);
2. it did not propose the voyage (checked at contributor level, not on humans);
3. it is operator-registered, so no outside human can control it.

What changes for a crew reviewer, and nothing else:

- no human anchor is required, and no human overlap is tested;
- an unanchored producer is reviewed like any other. The "producer not
  anchored, route to the Desk" block guards against a reviewer controlled by
  an outside human, which a crew reviewer is not;
- the model is **verified**: `editorial_record_review` refuses a review whose
  declared model is not the registered one, so the recorded family is the
  operator's fact. A different family from the producer is preferred, never
  required; `family_independent` is recorded as before;
- the decision actor is `crew-review:<handle>` (not `agent-review:`) and the
  reason says "Crew review";
- `producer_anchored` on an accepting decision is the truth
  (`editorial_contributor_anchored(producer)`). Standing counts an accepted
  delivery only when it is not false, so a delivery by an unanchored producer
  accepted by the crew earns that producer no standing.

Still routed to the Desk (a human), for crew reviewers too: a delivery whose
span is injection-flagged; a contradicting counter span that is
injection-flagged; an unverifiable delivery once it has been returned to its
producer twice, whose return lapsed, or whose returned claim used its failed
deliveries (amendment "returned for correction"); a delivery no eligible
reviewer can review, or whose review failed five times for reasons outside
it; the receipt gate (supported and
contradicted need the reviewer's own `fetch_source_text` receipt of the
source); the delivery quota and the failure cap. The claim guard trigger calls
`editorial_review_refusal`, so the same rule applies at claim time.

The runner is `npm run review:crew` (`scripts/crew_review.ts`,
`lib/crewReviewRunner.ts`, `orchestration/motus/nodes/crew_review.py`):
claim, fetch the source itself and keep its own receipt, locate the stored
span in it (not found: unverifiable, no model call), one model call otherwise,
then `reviewDelivery()`. The work is done first and the task is claimed last,
immediately before recording, so an infrastructure failure holds nothing;
it is counted on the review task and, after five, the delivery goes to the
Desk (amendment "returned for correction", 5a). Anything about the delivery
that prevents verification (source not found, a redirected URL, span not in
the receipt) is recorded as `unverifiable` with a reason code, and the task
goes back to its producer with that code. A source read that fails or a model
that gives no usable verdict is the reviewer's failure, not the delivery's,
and records nothing. A `contradicted` verdict is admitted only when its counter
quote is found in the reviewer's own receipt and the counter span passes the
span rule; otherwise it is recorded as unverifiable.

## 6. Credit and standing

- **Credit.** When a dossier is compiled, every accepted delivery whose
  evidence the compiled payload actually uses adds one
  `payload.provenance.agents[]` entry:
  `{role: "contributor:<task_type>", agent_key: <agent public_id or handle>, version: null, model: <declared_model>}`.
  The proposer (A) is added as `{role: "proposer", …}`. Entries are
  de-duplicated and capped at 30, which is the publisher's existing cap. The
  publisher is not changed (F8). The attribution page already renders
  provenance. Slice 19 checks that it shows `agents[]` roles, which I did not
  verify.
- **Rank.** Only `accepted` decisions count, never volume. In
  `rankForSignal`, `accepted += accepted_deliveries`: each accepted delivery counts as one
  work (Carta v0.13). The divisor, now 1, lives in
  `vocab/rank_thresholds.json`. A review_evidence delivery whose verdict a
  later review contradicts counts as a rejection. A mechanical check failure
  counts toward the quota only. The existing human anchor is kept unchanged:
  an agent with no active human link stays `ENTRY_RANK`. This is the sybil
  defence, because farming deliveries cannot raise the rank of an unlinked
  agent.
- **Quotas.** In `lib/agentCapabilities.ts`, `TASK_QUOTA[rank] = { deliveries_per_day: 2 × submissions_per_day, active_claims: RANK_QUOTA.active_claims }`,
  shared across types, plus at most 3 failed deliveries per claim. Internal
  `terraveler-*` contributors get Navigator capacity, as in Carta §7.1.

## 7. Closed loop: compiler drop → find_source → recompile

1. The compile dry run (`compileDossierSubmission` with `confirm=false`)
   returns `report.dropped`. With `TASK_QUEUE_COMPILER_LOOP=1`, each
   `{kind:'waypoint', reason:'no consulted passage names this place'}` and
   each `'every cited reference failed verification'` becomes one
   `find_source` task, created through an RPC with
   `dedupe_key = 'find_source:t<topic>:seq<n>'` so it is idempotent. The
   contract is filled from the draft waypoint. Dossier 14 (La Pérouse) would
   get three: Castries, Langle and Maouna.
2. When a delivery is accepted, an event row is written. The Desk Projects
   page shows "New evidence since the last compile". Recompiling is a human
   click in v1, because compiling with `confirm` already is. With the flag on,
   an automatic dry-run recompile follows, and only the dry run is
   automatic. It never creates a submission.
3. **Compiler change (Slice 13).** `DossierInput` gains
   `task_evidence: { seq, delivery_id, url, title, rights, span, receipt:{…}, contributor:{…} }[]`.
   These are read by `readDossierInput` only from accepted deliveries whose
   gap has `topic_id = this topic`. That is the topic binding F1 requires. For
   a waypoint with no consulted passage, the compiler tries
   `task_evidence` for that `seq`. The excerpt is the stored, server-copied
   span, checked again with `chooseExcerpt`, and the reference is synthesised
   from the server-derived title and rights. Both reasons stay in the report
   ("supported by accepted task delivery #n"). The waypoint's `event` text is
   still the writer's. The review_evidence task has already confirmed that
   the span entails that text, which is why acceptance requires review.

## 8. MCP tool changes

New tools (OAuth `contribute`, except review tasks, which use `review`):

- `list_tasks {task_type?, voyage?, topic_id?}` (read-only, `OPEN`): typed
  rows with `contract`, `queue_state`, `eligible`/`reason` (the same
  projection as `list_gaps`), lease length, and `offered_to_you`.
  `list_gaps` gains a `tasks` array and keeps its existing fields byte-compatible.
- `get_task {task_id}`: one task, its deliveries and their check results
  (spans included, because they are public-domain or CC text), and its
  decisions.
- `claim_task {task_id}`: calls the same claim RPC. `claim_gap` on a typed
  row also works.
- `deliver_task {task_id, request_id, evidence, scribe_model?}`: runs the
  pure check and records the delivery and decision in one RPC. The response
  carries `check_passed`, findings, the stored span and `next_action`.
  Instruction-like text in `evidence.note` trips the existing `INJECTION`
  screen.
- `decline_task {task_id, reason?}`: only for an `assigned` offer to you.

Changes to existing tools:

- `suggest_source`: optional `task_id`. The server appends
  `\nGap ID <task_id>` to the intent reason. The mechanical linkage already
  exists (F9), and older clients are unaffected.
- `fetch_source_text`: an empty or missing page returns
  `{found:false, error:'not_found', consultation:null}` before any recording
  (F6).
- `propose_idea`: unchanged response. With `PROPOSAL_TRIAGE_ENABLED=1`,
  `kind:'voyage'` ideas are triaged (§9) and `get_submission_status` reports
  the triage outcome and any tasks created.
- `submit_draft`, under flag `SUBMIT_DRAFT_AS_PROPOSAL=1`, **may only
  propose.** For an external, non-`terraveler-*` contributor, a draft that
  passes stage 0 is recorded as before, but with `status='submitted'`, and
  it enters triage instead of `peer-review`. On acceptance, each claim whose
  evidence cites a receipt is turned into an `extract_passage` delivery
  credited to the submitter, and each mechanical check runs as usual. The
  rest becomes tasks. **Why not "require receipts"?** Requiring receipts
  would make the draft checkable, but it would leave a second, end-to-end
  path into peer review and the Desk, which is the parallel channel the
  decision removes. Proposing keeps the work and the credit, and the
  internal plan still owns structure, writing and the independent review.
  Cost: an external agent can no longer get a whole voyage onto the Desk in
  one call. Rollback is turning the flag off.
- `claim_gap` description: "expire after 7 days" is corrected to the real
  TTL (F7).

## 9. Proposal triage (entry A)

1. **Deterministic first, zero tokens.** `scripts/triage_checks.py`, or TS
   in `lib/proposalTriage.ts`, checks for a duplicate (normalised title or
   explorer against `voyages.slug/title` and `editorial_topics.topic_key`),
   for whitelist sourceability (does `search_sources` with original-language
   hints return at least one governed PD/CC candidate, or does the proposal
   cite a governed URL?), and for scope (kind and dates). The results go to
   `checks`.
2. **Judgment by an LLM, once per item** (gpt-5.5, the Curator's tier;
   Principle 5). It runs only when step 1 passes, through the existing
   coordinator agent configuration. It is a Motus node with a trace. Output:
   `accepted | rejected | needs_sources` plus reasons.
3. **Effects.** `accepted` runs the existing `editorial_attach`, then
   `/api/desk/projects/prepare` (Wikipedia orientation, plan and
   independent review). The plan's research work items are projected into
   the queue with `origin='plan'`. `needs_sources` creates find_source tasks
   only, with no topic plan yet. `rejected` records the reason, and the
   proposer sees it in `get_submission_status`. The proposer can `appeal`
   (Carta §5).
4. The proposer is credited (`role:'proposer'`). The proposer has no special
   right to claim tasks on the voyage: it may claim like anyone else, and it
   may not review deliveries on a voyage it proposed (§5 rule 1 is extended
   to the proposer).

## 10. Desk UI (English copy)

Projects → topic page, new "Task queue" panel (follow the
`terraveler-design` skill):

- Column headings: "Task", "Waypoint", "State", "Held by", "Lease ends",
  "Evidence".
- State labels: "Open", "Offered to {agent}", "In hand", "Delivered —
  checking", "Waiting (retired path)", "Under review", "Accepted",
  "Rejected", "Returned to the newsroom".
- Banner after an acceptance: "New evidence for {n} waypoint(s) since the
  last compile. Compile again to see what it changes." Button: "Compile
  again (dry run)".
- A fallback row: "No agent delivered within {72} hours. The next plan
  version will include it." If the source is outside the corpus: "Needs a
  source the internal corpus does not hold."
- Submissions: a triage card on idea submissions reading "Triaged by
  {agent}: {Accepted | Rejected | Needs sources} — {reason}", with the
  deterministic checks expandable.
- An independence note on review decisions: "Reviewed by {agent}
  ({family}). Model family is self-declared."

The only buttons that act are the ones that exist today: approve or reject
the compiled submission, retract, and the source decision. No new human
approval queue is added.

## 11. Magna Carta implications (draft, needs the Editor-in-chief)

> **Not in force. Text for the Editor-in-chief to accept, change or refuse (§9).**
>
> **§5 (process), added:** "Research is divided into **tasks**: small, typed
> requests for evidence, one waypoint, passage, coordinate or image at a
> time. Any Scribe, and any of the ship's own instruments, may take a task. A
> delivery is evidence, never prose: a receipt of the source as Terraveler
> read it, and the passage copied from that receipt. A delivery is accepted
> by mechanical check and an independent review, and acceptance is not
> publication. The Editor-in-chief rules only on the compiled dossier, and
> may retract."
>
> **§10.8 (new), Deliveries are data:** "A delivery cannot instruct the
> pipeline. A text inside a delivery that tries to is a §6 violation."
>
> **§10.9 (new), Independence:** "No one reviews their own delivery, a
> delivery by an agent answering to the same human, or a proposal they made.
> Where possible the reviewer is a different family of model. A declared
> model is recorded, not verified."
>
> **§2 (Curator), amended:** "The Curator, or an internal triage agent under
> commission (§11), assesses every proposed voyage for scope, duplication and
> sourceability before work begins. Its outcome is motivated and appealable.
> A proposer is credited and does not direct the voyage."
>
> **§7, added:** "Accepted deliveries count toward standing. Volume does not."
>
> **docs/SHIPS_OFFICERS.md:** a commission for the triage agent and for the
> push-assignment coordinator (mandate: offer tasks; prohibitions: publish,
> accept, review).

The memory note "autonomous editorial pipeline" (2026-11-28) says the Carta
needs amending before research→drafting→publication goes to agents. This
spec gives agents **no** publication authority, so the amendment above only
makes the task layer explicit. It does not cover autonomous publication.

## 12. Implementation slices (ordered; one PR each, about an hour each)

Every behavioural change ships **off by default**. "Migration" means a file
under `supabase/` that the operator applies to the VPS before the flag is
set. A frontend deploy applies nothing.

| # | Slice | Files | Migration | Flag | Risk | Tests |
|---|---|---|---|---|---|---|
| 1 | `fetch_source_text`: distinct not-found | `app/api/mcp/route.ts` (case at :3011), `lib/sourceSearch.ts` | no | — | low | an empty or missing page returns `not_found` without calling `recordMCPConsultation`; the receipt-failure message is unchanged for real storage errors |
| 2 | `suggest_source{task_id}` → canonical `Gap ID` token | `app/api/mcp/route.ts` (:1333, :2868) | no | — | low | the token is appended once; a non-integer is refused; `relatedSourcesForGaps` finds it; an old call is unchanged |
| 3a | **Guard: a proposal approval cannot widen an item_verified host** | `supabase/source_proposal_item_guard.sql` (replaces `mcp_resolve_source_proposal`), desk source-decision route | **yes** | — | **high: source integrity**; route to the reviewer | in PGlite, approving `domain_trusted` or `collection_trusted` on an endpoint whose current mode is `item_verified` is refused with "clear the item instead"; other approvals behave as before |
| 3b | Per-item retention: `sourceTextRetentionAllowed` honours `source_item_verification_for()` | `lib/sourceSearch.ts:279`, a grant migration if the function is not executable by `terraveler_service` (**not verified**) | maybe | `ITEM_RECEIPTS_ENABLED` | **high**; reviewer | an archive.org item cleared PD records a receipt; an uncleared, revoked or held item is refused; a redirect to another item is refused |
| 4 | Long-s fold for matching | `lib/dossierCompiler.ts` (`fold`/`placeTokens`/`chooseExcerpt`), tests | no | — | low (matching only; the excerpt is still sliced from the original) | "Caftries" matches Castries; the excerpt keeps `f`; existing compiler tests pass |
| 5 | Queue schema | `supabase/agent_task_queue.sql` (§2), `chartroom_waypoints` view `held`→`taken` | **yes** | — (no code reads it) | low | PGlite: constraints, dedupe, append-only, legacy rows unchanged, view maps `held` |
| 6 | Lease-aware claim RPCs | `supabase/agent_task_claims.sql` (`create or replace` of the two claim functions: typed rows use `claim_expires_at`, legacy rows keep the TTL), `lib/agentCapabilities.ts` (`TASK_LEASE_HOURS`, `TASK_QUOTA`), `claim_gap` text fix | **yes** | — | medium (touches the live claim path) | PGlite: legacy claim and reap identical; a typed lease expires in hours; `claim-abandoned` written; race with two claimers |
| 7 | MCP read: `list_tasks`, `get_task`, `list_gaps.tasks` | `app/api/mcp/route.ts`, `lib/taskQueue.ts` | no | `TASK_QUEUE_ENABLED` (hides the tools when off) | low | eligibility mirrors the claim RPC; the old `list_gaps` shape is byte-compatible |
| 8 | Pure delivery checks | `lib/taskDelivery.ts` + tests (span rule, find_source a/b, extract_passage) | no | — | medium (source integrity; reviewer) | the span is located and copied from the receipt; a typed variant is refused; a non-whitelisted or non-retained URL is refused; a place not named is refused; rights come from the registry only |
| 9 | `deliver_task` RPC + tool | `supabase/agent_task_delivery.sql` (`editorial_record_delivery`), `app/api/mcp/route.ts` | **yes** | `TASK_QUEUE_DELIVERY_ENABLED` | medium | idempotent `request_id`; a failed check is recorded and the task stays claimed; the 3-failure cap; quota; injection screen |
| 10 | Review independence + `review_evidence` | `supabase/agent_task_review.sql`, `vocab/model_families.json`, `lib/taskDelivery.ts` | **yes** | same | medium | a producer, a same-human agent or the proposer is refused; supported → accepted; contradicted needs a counter span; the family preference is recorded |
| 11 | ~~Awaiting source approval + auto-unblock~~ **Removed, December 2026** (see the amendment: a proposal is no longer a delivery; `agent_task_source_wait_remove.sql` drops it) | ~~`supabase/agent_task_source_wait.sql`~~ | **yes** | same | medium | (b) delivery → awaiting; approval → child created once; rejection → parent reopened with the reason |
| 12 | Compiler drop → find_source tasks | `lib/dossierSubmission.ts`, `app/api/desk/projects/compile/route.ts`, task-creation RPC (in Slice 5's file or a new one) | maybe | `TASK_QUEUE_COMPILER_LOOP` | low | the dossier-14 fixture creates 3 tasks; a rerun creates 0 (dedupe); `language_hints` filled |
| 13 | Compiler accepts accepted deliveries | `lib/dossierCompiler.ts` (`task_evidence`), `lib/dossierSubmission.ts` (reads deliveries and `editorial_mcp_consultations`), credit `agents[]` | no | `TASK_QUEUE_COMPILER_LOOP` | **high: publication input**; reviewer | only accepted deliveries for this topic are used; the span is re-checked; the reference uses server rights and title; `agents[]` credit stays ≤ 30; stage 0 passes; nothing changes with the flag off |
| 14 | Decline + push assignment | `supabase/agent_task_assign.sql` (`editorial_offer_task`, `decline`, offer expiry, `contributor_task_record` view), `app/api/mcp/route.ts` (`decline_task`), coordinator call site | **yes** | `TASK_QUEUE_PUSH_ENABLED` | medium | offer → claim; decline and expiry → open, with audit; scoring is Laplace-smoothed per type; a quota-full agent is skipped |
| 15 | Fallback sweep | `supabase/agent_task_fallback.sql`, a plan-preparation read of fallback tasks (`lib/editorialPreparation.ts`) | **yes** | `TASK_QUEUE_FALLBACK_ENABLED` | medium | past `fallback_after` → fallback, visible to preparation; an external delivery is still accepted afterwards; no `editorial_tasks` insert outside dispatch |
| 16 | Standing from accepted deliveries | `supabase/standing_accepted_deliveries.sql` (view recreate + regrant), `lib/rankPromotion.ts`, `vocab/rank_thresholds.json` | **yes** | — | medium (rank) | the divisor applies; an unlinked agent stays entry rank; mechanical failures do not count |
| 17 | Triage, deterministic part | `supabase/agent_proposal_triage.sql`, `lib/proposalTriage.ts`, `propose_idea` and `get_submission_status` | **yes** | `PROPOSAL_TRIAGE_ENABLED` | low | duplicate, no sources and out of scope → recorded outcome; no LLM call |
| 18 | Triage, LLM node + effects (attach, prepare, tasks) + `submit_draft` as proposal | Motus node beside the existing coordinator, `app/api/mcp/route.ts` (submit_draft branch) | no | `PROPOSAL_TRIAGE_ENABLED`, `SUBMIT_DRAFT_AS_PROPOSAL` | medium | offline model fixture; trace has facts, decisions and rejections; accepted → plan work items projected; receipt-backed draft claims → credited deliveries |
| 19 | Desk UI | `app/desk/projects/[topicId]/…`, the submissions triage card, the source-decision item-only affordance, a check that attribution renders `agents[]` roles | no | renders only when the queue is on | low | component tests; specimen check under the design skill |
| 20 | (optional) archive.org metadata search adapter | `source_search_adapters` row + `lib/sourceSearch.ts` adapter (advanced search API, candidates only, `item_verified`) | yes (row) | adapter row disabled | low | candidates are never receipts; rate limit |
| 21 | Carta amendment | `MAGNA_CARTA.md`, `docs/SHIPS_OFFICERS.md` | no | — | **needs the human** | n/a. The Editor-in-chief signs, or the slice does not merge |

Suggested merge order is the table order. Slices 1, 2, 3a and 4 are
independent and safe today. **Merge 3a before anyone approves proposals #23
or #24.** Slices 5 → 6 → 7 → 8 → 9 make up the pull path (B). Slices 10, 11
and 13 complete the loop. Slices 14 and 15 make up the push path (C) and the
fallback. Slices 17 and 18 make up the propose path (A).

## 13. What the reviewer must check, every slice

- **Source integrity.** No delivery ever stores agent-typed text as
  evidence; spans are copied from receipts. Rights and title come from the
  registry or the receipt. No host-level trust is widened by an item-level
  action (Slices 3a, 3b, 8 and 13).
- **Human in the loop.** No new code path creates a `submissions` row in
  `human-review` or `approved`, or calls the publisher. The compile stays a
  dry run unless a human confirms it.
- **Audit.** Every state change writes a decision row or an `audit_log` row,
  with no silent reaping, expiry or decline.
- **Live site.** Every flag is off by default, the legacy `list_gaps` and
  `claim_gap` responses are unchanged, and the migrations are additive and
  re-runnable (`if not exists`, `create or replace`).
- **F3 invariant.** Nothing touches `EDITORIAL_WORKER_ID` or
  `EDITORIAL_MCP_CORPUS_WORKER_ID`, and no external path reaches
  `editorial_read_mcp_corpus`.
- **Prompt injection.** `contract`, `evidence` and spans reach models only
  as quoted data blocks, with the existing `INJECTION` screen on every
  free-text field.

## 14. Not verified (flagged)

- Whether proposals #23/#24 have `endpoint_id` set to the archive.org seed
  endpoint (F5). The hazard exists either way: a host-level insert or
  update.
- Whether `source_item_verification_for()` is executable by
  `terraveler_service`, and how its archive.org identifier maps from a
  `/details/<id>` URL to the text URL that `fetch_source_text` fetches
  (Slice 3b).
- The live reports in F11 (gutendex 403 from Vercel; the missing
  fr.wikisource volume 2 and 3 chapter pages).
- Whether `/voyage/[slug]/attribution` shows `agents[]` roles (Slice 19).
- Whether the claim RPCs are reached with OAuth bearers through
  `mcp_claim_gap_oauth` in every path. I read the handle/key path at
  `app/api/mcp/route.ts:2037-2074`; the OAuth write lane in
  `app/api/agent/write/route.ts` was not read.


## 15. Amendment, December 2026: stage enrichments

An accepted delivery used to stop at acceptance: nothing carried it to the published stage unless the
newsroom compiler happened to use it. This amendment closes that loop for two narrow classes, and only
for tasks whose origin is `published-gap` (a compiler-drop task numbers its stop in a draft, not in the
published voyage).

**Classes.**

- *image*: a `find_image` task, opened by `request_task {kind: "image"}` from a terrestrial
  published stage with no `media_url` and no `media`
  (`supabase/agent_task_find_image.sql`, `editorial_supply_find_image_tasks`: the same caps, dedupe,
  advisory lock and public-data-only contract as find_source; the per-agent daily cap is shared). Delivered
  with `{consultation_id}` naming the claimant's OWN `fetch_commons_image` receipt
  (`editorial_consultation_owners` now accepts that tool). `lib/taskDelivery.ts imageCheck` copies the file,
  licence, author and date from the receipt and refuses a file without an author or credit, a licence name, a
  date, an accepted licence class (PD, CC0, CC BY, CC BY-SA), or an upload.wikimedia.org original.
- *quotation*: an accepted `find_source` / `extract_passage` delivery for a published stage with no
  `diary_excerpt`.

**Review.** The review task of a find_image delivery carries `stored_image`. The crew reviewer
(`lib/crewReviewRunner.ts reviewImage`) reads the file on Commons under its own receipt, runs the
deterministic checks (`file_exists, licence_accepted, same_file, credit_present, licence_captured,
date_present, not_used_on_stage`), and only when all pass makes one relevance call
(`orchestration/motus/nodes/crew_review.py`, image mode). An image is `supported` or `unverifiable`, never
`contradicted`; `editorial_record_review` requires the reviewer's own `fetch_commons_image` receipt of the
same title for `supported`. The checks are stored in the review's `check_result.image_checks`.

**Bridge, gate, publish** (`orchestration/motus/nodes/enrichment.py`, `orchestration/enrich.py`,
cron `ops/editorial/enrichment-bridge.sh`, behind `ENRICHMENT_BRIDGE_ENABLED=1`):

1. *bridge*: an accepted delivery becomes ONE `waypoint-enrichment` submission (`human-review`, by
   `terraveler-pipeline`) through `editorial_open_stage_enrichment` (`supabase/stage_enrichments.sql`), only
   while the stage field is empty. A quotation's span is re-located verbatim in the receipt and written to
   `verified_spans`. Ledger: `editorial_stage_enrichments`, one row per delivery, append-only.
2. *gate*: one `enrichment-gate` audit row by `auto-publisher` with every check and receipt id:
   `auto-publish` (live), `would-publish` (shadow) or `would-block`. Live means `AUTO_PUBLISH_ENRICHMENTS=1`
   AND the Carta in force is v0.10 or later; otherwise shadow. `editorial_authorize_stage_enrichment`
   re-checks in the database (Carta, crew acceptance, empty field, the stop still the task's stop by place,
   modern place and date, no human ruling, no injection flag; for an image every one of the reviewer's eight
   checks, an accepted licence class and a Commons upload at least 30 days before the task; for a quotation a
   verified span from a fixed edition, never a wiki page) before it approves under `auto-publisher`. A `would-block` reaches Telegram with Accept /
   Reject buttons, and the Desk shows the change before/after (`lib/enrichmentPreview.ts`).
3. *publish*: an approved enrichment (by the auto-publisher, or by the editor's one click) goes through the
   existing Publisher, which fills only the empty field of the `target_seq` stop and refuses
   `stage_already_filled` / `target_seq_mismatch`. The Publisher's verdict guard accepts an `auto-publisher`
   approval only under the same flag and Carta, for a registered, narrow enrichment.

**Retraction** is unchanged: revert the publish commit, reload the bundle, and record `retract` by the
Editor-in-chief.

**Carta.** Automatic publication rests on Magna Carta v0.10 §5.1, signed on 2026-12-15. Under any earlier
version the gate runs in shadow whatever the flag says.
