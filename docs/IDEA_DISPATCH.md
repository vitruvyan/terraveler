# Idea dispatch — the newsroom's autopilot

## The problem it solves

Approving an idea in the Desk set `submissions.status = 'approved'` and nothing else. No process read
approved ideas: a draft needed two more manual steps in Desk > Content (attach the idea to a project with
`editorial_attach`, then write a brief and start it with `editorial_start_pipeline`). Only then did the VPS
worker receive a task. Nobody took those steps, so approved ideas piled up from September on.

Agents also re-proposed the same idea in other words. The duplicate guard (`content_fingerprint`) catches
identical text only, so the Desk filled with families of the same idea (nine "First French Circumnavigation"
suggestions on a voyage already published).

The owner's direction (15 Dec 2026): maximum automation. Code runs the process, the AI decides, and the
Desk is for edge cases only. The Carta already allows this up to publication: §2 lets the Curator, or a
triage agent under commission, assess every proposal before work begins.

## The decision

One model call per idea (gpt-5.5, `IDEA_DISPATCH_MODEL` overrides it). Ideas are judged oldest first, and
each one sees the earlier ideas still standing. There are five outcomes, each with a closed vocabulary of
reason codes (`lib/ideaDispatch.ts`):

| Decision | Meaning | Live effect (slice 2) |
|---|---|---|
| `reject` | out of scope, no PD/CC source, too vague, already covered or satisfied | close, with the reason recorded |
| `merge` | repeats an earlier open idea, named by id | close into that idea; the proposer stays credited |
| `tasks` | asks for images or quotations on stages of a published voyage | bind the voyage to a project if needed; the existing supply functions open `find_image` / `find_source` tasks on exactly those stages |
| `commission` | needs new writing: a new voyage, or a revision of a published one | open the project and start the internal pipeline with a server-framed brief, under a daily cap |
| `desk` | the model is unsure, or the text looks like an instruction | left to a human: the only Desk case |

The server's rules over the reply:

- Anything malformed or contradictory becomes `desk`. Nothing is executed on a reply that does not parse.
- Low confidence becomes `desk`: code executes the decision, so an unsure decision is not one.
- `merge` must name an earlier open idea.
- `tasks` keeps only stages that exist, are dated, and still lack what is asked. If none is left, the idea
  becomes `reject / already_satisfied`.
- `commission` needs a brief, re-sanitised by the server (no links, addresses or markup). A new voyage
  cannot be one already in the atlas, and a revision must name a published voyage.
- The proposer's words reach the model only inside one JSON block marked as untrusted data.

## What the shadow run taught (15 Dec 2026, 30 ideas)

Closures, merges and tasks were sound. Commissions were not: five separate drafts would have started on
boudeuse-1766, three on the same Tahiti stage, and one idea without a voyage went to a human although the
model had recognised Bougainville. Ideas in `changes-requested` were never read, and their authors never
come back. The worker had also been silent for a day, and no editorial task had been created since 29 Nov.
Slice 2 answers each of these.

## Guarantees and known limits (slice 2)

- **Commission.** The dispatcher is a ship's officer, `docs/SHIPS_OFFICERS.md` section 4.13. Its commission is pending until the Editor-in-chief merges it and sets `IDEA_DISPATCH_ENABLED=1`.
- **The Editor-in-chief's approval stands.** On an idea he approved himself (an `editor-in-chief` / `approve` verdict in `audit_log`), the dispatcher may merge it, close it on a fact (`already_covered`, `already_satisfied`) or carry it out. A rejection on merit goes to the Desk, and the database refuses it too.
- **The Editor-in-chief answers a referral by approving.** An idea the dispatcher left to the Desk (`desk`, status `human-review`) that he then approves is decided again on the next run, as round 2 (round 3 after a second referral and a second approval, at most 20). The model is told that the editor read the referral and approved, so it carries the idea out and chooses `desk` again only if nothing can be executed safely. It never closes such an idea: a rejection in a later round goes back to the Desk, and the database refuses it too. Apply `supabase/idea_dispatch.sql` before pulling this code on the VPS: the runner reads the new `round` column. Only a referral can be reopened, and only by an `editor-in-chief` / `approve` audit row newer than the dispatcher's last `desk` row: an idea with any other decision is never decided twice. Round 1 keeps its request id (`idea-dispatch:<id>:v<n>`); later rounds add `:r<round>`. Found on 20 Dec 2026: ideas 19, 44 and 35 were referred, approved, and nothing acted on them.
- **Undated stages.** A gap on an undated stage cannot take a task. It goes to the Desk, never to `already_satisfied`. If the Editor-in-chief then approves, and the model asks for the same tasks again, it is commissioned as a revision (`revise_published`, with a brief the server writes) instead of being referred again (a reply of `desk` or low confidence is still a referral): the same referral on every round sent idea #115 back to him four times.
- **Approved voyage proposals are not merged away.** When the model merges a voyage-less idea he approved into an earlier voyage-less idea, it is asked once more with nothing to merge into. If it then commissions a new voyage, that decision and its own brief are used; otherwise the merge stands. Merging would close the later proposal, which is often the fuller one. The cost: two projects can stand for one journey, and a human chooses between them.
- **Retries.** A decision that was recorded but whose project attach failed is attached again on the next run. A commission whose draft did not start (daily cap, silent worker, work in progress, a service down) is retried on every run. Task supplies that opened nothing are asked again for two weeks.
- **Placed ideas** (`docs/DESK_PLACEMENTS.md`). An idea the Editor-in-chief placed on a task is skipped. One placed as a revision is commissioned (the model writes the brief) or goes to the Desk; nothing else.
- **One run at a time.** `ops/editorial/idea-dispatch.sh` holds a lock.
- **Opening a voyage project.** Attaching an idea to `voyage-<slug>` binds that voyage to exactly one project. The general find_image / find_source supplies then offer its gaps to every agent, not only to the proposer. This is intended: agents should never be idle.
- **Residual risk: the brief.** The brief that reaches the worker is the model's own paraphrase. It is stripped of links, addresses and markup, and the server frames it as data, never instructions. A paraphrase can still carry a proposer's intent. The crew's source rules (verbatim quotations from a receipt, PD/CC sources only) and the Desk's publication gate are the backstop.

What the model reads of an idea: its title, its description or reason, and, when present, the category,
the context and the sources the proposer named (the human proposal wizard asks for these in its later steps;
before dispatcher v2 they were dropped). The source rule follows Carta §3.2: public domain or CC, which
includes works of the U.S. federal government such as NASA's (as held by the whitelisted archives; JPL material
is Caltech's and is not assumed free), so modern journeys like the space section's are judged on their merits
rather than closed for want of pre-1930 sources. No NASA host is on the source whitelist
(lib/source-governance.ts): a commissioned space voyage still needs its corpus from the whitelisted archives.

## Slices

1. **Shadow** (#232). `npx tsx scripts/dispatch_ideas.ts --report /tmp/ideas.md` decides and writes nothing.
2. **Live effects** (`supabase/idea_dispatch.sql`, `--apply`, `ops/editorial/idea-dispatch.sh` from cron).
   - `editorial_record_idea_dispatch` records one append-only decision per idea and its status effect in one
     transaction: reject and merge close the idea (`rejected`, with an audit row by `idea-dispatch` naming the
     idea it merged into); tasks and commission approve it; desk leaves it where it is. The schema is enforced
     again in SQL: no low-confidence action, a merge into a standing idea only, tasks on existing stages only.
   - **One project per voyage.** `editorial_dispatch_attach` puts every tasks or commission idea about a
     published voyage into that voyage's single project (`voyage-<slug>`, or the one project already bound to
     it), which is also the binding the find_image and find_source supplies require. A new voyage gets
     `idea-<id>`. No proposer words are copied into the snapshot. Two projects on one voyage is an error left to
     a human.
   - **tasks** then call the existing supplies for exactly the stages named, one task per stage.
   - **commission** goes through the mandatory editorial preparation (AGENTS.md), never the legacy pipeline.
     At the end of each run, every project with waiting commissions asks `editorial_dispatch_gate`. The gate
     refuses while work is queued or running on the project, when no published voyage stands behind it (a new
     voyage needs its corpus first), beyond `IDEA_DISPATCH_DAILY_DRAFTS` (default 2) batches per 24 hours, and
     while any of the three worker roles has not beaten in 15 minutes. Then `prepareEditorialPlan` runs: a
     Wikipedia orientation via MCP (the project's earlier article is reused; when the search returns several,
     the dispatcher model picks one from the list, or none), a plan, and an independent plan review. The
     dispatcher's stored briefs reach planner and reviewer as a framed `commissioned_ideas` field. A plan the
     reviewer passes is dispatched with `editorial_dispatch_plan`. `editorial_dispatch_record_start` records the
     outcome. A plan the reviewer does not pass, or a preparation that cannot succeed, goes to the Desk once
     (`dispatch-needs-desk`, status `human-review`). Every `desk` verdict also moves the idea to `human-review`,
     the Desk's decision queue. A service that is down is simply tried again.
     A batch (at most 20 ideas) is fixed when the gate opens it, in `editorial_idea_dispatch_batches`: until it
     is recorded every run resumes the same batch, so a later Desk verdict on one idea, or a crash between
     dispatch and record, can never plan or dispatch the same ideas twice. The cap counts opened batches.
     A commission on a new voyage waits (`needs_voyage_corpus`) until the voyage has a published corpus.
     A plan-pinned draft on the project that is still running, or waiting for the editor for less than seven
     days, holds the next batch back (`draft_awaiting_editor`); the graph has no state after the editor acts.
   - **Task supplies** that opened nothing (the per-voyage cap of three open tasks, an error) are asked again on
     later runs for two weeks. A supply never opens a second task for a stage that ever had one.
   - **Second pass:** an idea that names no voyage, judged `desk` while the model recognised a published
     voyage, is asked again with that voyage's stages.
   - **changes-requested** ideas are read once their author has been silent for 14 days.
   - Flags: `IDEA_DISPATCH_ENABLED=1` for `--apply`; `IDEA_DISPATCH_COMMISSION_ENABLED=1` to start drafts.
     `IDEA_DISPATCH_COMMISSION_TOPICS=20` limits the start to the listed projects, for a trial: the others are
     reported as `outside_trial` and keep waiting, with no batch opened. `all` opens every project. Anything else, unset
     and blank included, starts nothing. Write the list without spaces: the env file is read by the shell.
     It limits projects, not drafts: for a single draft, turn the commission flag off once it has started.
   - The editorial worker's compose service now restarts unless stopped on purpose.
3. **Publication.** Not in force. Today Carta v0.9 reserves publication to the Editor-in-chief (§5, §10.4).
   Gap fills publish under Carta v0.10 (#227, signed on 2026-12-15). For new voyages and new stages the owner chose
   (15 Dec 2026) to draft a Carta v0.11: a draft the crew reviewer has passed would publish itself after a
   48-hour veto window, unless the Editor-in-chief blocks it. It takes effect only when he signs it, after
   real cases have run in shadow, as with v0.10.

`feature-suggestion` is product feedback, not editorial work, and is not dispatched.
