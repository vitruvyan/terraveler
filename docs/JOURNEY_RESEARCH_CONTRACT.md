# Journey research contracts v1 and v2

The journey board makes research work explicit before anyone executes it. It
provides a versioned template, a local dossier for each journey, fixed sections
for the journey and its waypoints, and bounded tasks with independently reviewed
receipts. English is canonical.

The planner is `scripts/journey_research.py`. Its schema and template are
`contracts/journey-research-v2.schema.json` and
`contracts/journey-research-v2.template.json`. The initial v2 dossier is
`scripts/fixtures/journey-pizarro-v2.json`. Version 1 schemas, templates, dossiers
and receipts remain supported with their original full-unit binding semantics.
The exact board protocol selects the contract; versions cannot be mixed.

This is a read-only local projection, not a research executor or a new Motus
graph. It reads declared local artifacts and prints a board. It makes no source
requests, provider calls, canonical writes or publication decisions. A plan,
priority, task claim or source-read limit grants none of those permissions.
Future waypoint research uses the existing Motus workflow in
`docs/WAYPOINT_RESEARCH_CONTRACT.md`; this board does not replace its evidence,
atomic-fact, independent-review and composition gates.

## Fixed sections and units

Every journey and waypoint unit uses the same eight section keys. A journey
section describes the expedition as a whole; a waypoint section retains the
local event and its evidence limits.

| Key | Research question |
|---|---|
| `scope` | What journey, party, event and limits are being described? |
| `itinerary` | What belongs to the main route, a subsidiary branch or a return journey? |
| `chronology` | Which dates, durations and ordering are supported, and at what precision? |
| `sources` | Which witnesses, editions, translations and exact evidence support the account? |
| `populations` | What can be attributed about encountered people without transferring identities across places or periods? |
| `images` | Which assets have relevant subjects, item-level rights, credits and verified access? |
| `narrative` | What account can be composed from the appropriately reviewed material? |
| `review` | Which findings, unresolved questions and human editorial decisions remain? |

A cell carries a summary, material references and explicit gaps. These describe
the research position; they are not completion declarations. An artifact's
presence, an atlas confidence field or a source quotation match does not establish
semantic correctness, historical completeness or publication approval.

## Bounded tasks

A task identifies one unit and section, a specific objective, its input artifact
IDs, dependencies, priority, worker role, exact output fields, acceptance rules,
stop conditions and a maximum number of source reads. Define a single reviewable
deliverable rather than an instruction to finish an entire journey.

The dossier references separate result and review artifacts. A result records
the declared producer, an outcome and the exact typed output fields required by
the task. Outcomes distinguish a proposal, a documented gap and a blocked attempt.
A documented unknown is useful research, but it is not an established fact.

`researcher` work and `human-editor` decisions remain separate. The board lists
eligible researcher tasks, requested revisions and human editorial tasks separately.
`revision_tasks` retains the matched review reference and rationale; a revision
request cannot disappear as ordinary `to_do` work or unblock dependent tasks. A human
editor task receipt records that bounded decision; it is not an implicit Desk
publication action. Publication still requires the applicable explicit human
authorization and publication workflow.

Claims supplied in dossier data are advisory ownership intervals, not locks
acquired by this command. The planner checks their timestamps and reports an
active or expired claim; it neither claims work nor renews a lease. Coordinators
must manage assignments outside this read-only projection.

## Bind results and reviews to the actual work

Artifacts have repository-relative paths and SHA-256 hashes. Paths cannot escape
the repository root, including through symlinks. JSON and artifact reads are
bounded by the planner's byte limit.

The board validates the dossier and checks the actual template file hash before
deriving progress. Result and review receipts bind the journey ID, template and
schema hashes, task ID, canonical task digest, planning contexts and declared
input hashes. Version 2 replaces v1's full `unit_sha256` with `context_sha256`,
a map keyed by `unit_id/section`.

The program always includes the task's own section, its unit's scope and sources,
and the journey unit's scope and sources. Narrative and review tasks also include
every section of their own unit. `task.context_refs` can add sections on any
existing unit; it cannot remove mandatory ones. Unknown references are refused.
Exact duplicate declarations are refused by the schema; overlaps with automatic
contexts are deduplicated and the effective map is sorted. Reordering the
declarations still changes the task contract digest.

Each context digest covers that unit's identity, the complete section cell
(summary, material references and complete gap wording), and the full declared
artifact records referenced by that cell. Repinning an artifact with the same ID
therefore changes the binding. An image-only change does not invalidate an
unrelated chronology task unless the task explicitly includes that image context,
consumes the changed artifact, or depends on an affected task.

Context material pointers are planning annotations, not verified source reads.
Their file availability is reported separately; a missing or mismatching
context-only file does not by itself block a task. Every artifact used as evidence
must be declared in `input_refs`, where missing or changed bytes block work.
Adding such an input changes the task and requires new receipts. Reviewers must
check that the declared inputs and additional contexts cover the actual question;
the program cannot infer semantic dependencies from prose. A context digest never
certifies those annotations or the availability of their referenced files.

Dependency digests bind the prerequisite task bindings and exact result/review
artifact hashes. The task digest
excludes receipt references and the advisory claim, so assigning a worker does
not redefine the research question. The review also binds the result artifact's
file hash. Output keys and value types must match the task contract. Both receipts
preserve exactly the task section's pinned gap IDs; gaps in other effective
contexts remain bound in those contexts and visible on the board.

The reviewer must declare an identity different from the result producer.
This is procedural independence, not cryptographic authentication of people or
models. The operator remains responsible for assigning a genuinely independent
reviewer and retaining the actual findings. Matching hashes establish identity
of artifacts, not truth of their prose.

Changed task definitions, bound contexts, dependencies, inputs, results or contract bytes require matching
receipts; stale approval cannot be carried forward silently. The pinned gap ID
set must also match. Section summaries and gap wording remain planning
annotations: binding their bytes is not semantic approval of their text.
Missing or malformed receipts do not become approvals. Unknown references,
duplicate identities, dependency cycles and invalid contract structure cause
the planner to refuse the dossier.

## Derived states and their limits

Task state is computed from dependencies, artifact availability, receipt bindings
and review verdicts. It is never accepted as a caller-authored completion flag.

| Task state | Meaning |
|---|---|
| `todo` | Inputs and prerequisites permit work; no accepted result is present. |
| `in_progress` | Otherwise eligible work has a currently active declared claim. |
| `claim_expired` | The declared claim expired; the task is eligible for reassignment. |
| `blocked` | A prerequisite, input, result or review is unavailable or invalid, or the producer reports a blocker. |
| `awaiting_review` | A structurally valid bound result awaits an accepted review. |
| `awaiting_revision` | A bound review requests revision. |
| `approved` | A proposal has a matching approval for this bounded task. |
| `documented_gap` | A gap result has a matching review accepting that documented unknown. |

Only an `approved` dependency enables a downstream task. A `documented_gap` can
close the bounded investigation but does not establish its prerequisite fact.
If the next step must operate despite that uncertainty, the operator must define
an explicitly scoped task and dependencies; the planner never converts the gap
into evidence automatically.

Section states aggregate the tasks attached to that cell. With no tasks, available
non-legacy material yields `materials_collected`; otherwise the section is
`not_started`. Assigned tasks can yield `to_do`, `in_progress`, `awaiting_review`
or `blocked`; review requests remain `awaiting_revision` until reassigned or revised.
All attached tasks approved yields `reviewed_task_results`; a mix
of approved tasks and accepted gaps, or accepted gaps alone, yields
`reviewed_with_gaps`.

Neither reviewed section state means the section is complete. The projection
always emits `section_certified_complete: false`. Counts measure bounded task
and material states, not a percentage of historical completeness. A unit may
contain reviewed facts and still lack a secure date, historical location,
population identification, usable photograph or publication decision.

## Portable snapshots and private artifacts

`as_of` is the dossier's declared snapshot date, not a guarantee that sources
were rechecked then. The projection checks local artifact availability when run;
claim expiry also uses the projection time. Reprinting the same dossier later
can therefore show expired claims or unavailable artifacts without changing its
declared snapshot date.

Private files under `out/` need not exist in another checkout. Keep their declared
paths and hashes so the board can report `missing`, `hash_mismatch` or `unreadable`
rather than fabricate their contents. Tasks requiring such inputs or receipts
remain blocked. Other independent work can remain eligible. Restoring the exact
artifact can restore availability; deleting its reference to obtain an approval
is not a valid substitute for review.

Legacy atlas material alone does not make a section `materials_collected`.
Audit reports and editorial drafts may be collected research inputs, but their
titles or internal `pass` flags do not bypass task receipt checks. In particular,
the planner never imports historical content from those artifacts as approved
facts merely because their files exist and match a hash.

## Initial Pizarro board

The legacy atlas contains seventeen records, including duplicated Motux rows,
subsidiary journeys mixed into the main line, uncertain place identifications and
dates needing correction. Preserve their identities and audit dispositions; do
not present them as retrospectively certified by this contract.

The private ten-event core itinerary is a research proposal, not an approved
replacement atlas or a complete voyage. Its audit and final review explicitly
retain publication blockers. Intermediate passages, route branches and unresolved
locations must remain visible rather than disappear when a shorter core is used
for planning.

Motux has seven independently reviewed atoms and six retained gaps under the
waypoint contract. This supports only that pinned private editorial scope. It
does not certify the entire waypoint: exact halt dates, camp location, encounter
population identity, image verification and scholarly consultation limits remain.
Its final-card fidelity pass and `awaiting-human` outcome do not grant publication
approval or complete the journey's sections. Any task using that work must retain
its actual artifact references, review lineage and limits.

## CLI and acceptance boundary

Print the local board as Markdown or JSON:

```sh
python3 scripts/journey_research.py --dossier scripts/fixtures/journey-pizarro-v2.json --format markdown
python3 scripts/journey_research.py --dossier scripts/fixtures/journey-pizarro-v2.json --format json
```

JSON is the default format. Output goes to stdout; refusal diagnostics go to
stderr with exit status 2. There are no implicit board, receipt or artifact
writes. Shell redirection, if deliberately requested by the operator, is a
separate file operation and not a planner feature.

Successful projection means the local contract and its derived states were
processed. It authorizes no purchases, source access, ingestion, database changes,
messages or publication. Source fidelity, semantic review, bounded task progress,
historical completeness and human publication authority remain separate gates.

## Preparing a separate v2 dossier

```sh
python3 scripts/journey_research.py --dossier path/to/v1-dossier.json --prepare-v2
```

This read-only command prints a new JSON plan to stdout. It preserves all units,
gaps, task definitions and historical artifact records, sets the v2 contract
hashes, adds empty extra `context_refs` lists, and clears task result/review
references and advisory claims. It never rewrites an old receipt or transfers an
approval. The operator saves a separate dossier and selects any additional
contexts before assigning work. New assessments and independent reviews are
required even when their factual conclusions remain unchanged. Saving that output
and assigning work are separate authorized operations, not command effects.

Version 1 remains available under its exact protocol and immutable schema/template
files. Its receipts still bind the full unit. A v1 receipt fails v2 validation,
including when its task ID and factual conclusion match.

## Supervised trial and integration boundary

The first operational Pizarro trial uses a separate private dossier at
`out/journey-research/pizarro-1532-v1/dossier.json`; the checked-in fixture remains
the original planning baseline. Run the same CLI with that dossier to inspect
its current local task receipts. Its private `trial-report.md` records outcomes,
access limits, interventions and unresolved work.

This is a supervised development-agent trial: one supplied historical passage
and one fixed Commons photograph, followed by independent reviews. It does not
demonstrate autonomous source discovery, a product-agent research run or an MCP
integration. The read-only planner still has no execution effects.

Version 1 deliberately binds the entire waypoint unit. Reconciling an image gap
therefore invalidates an otherwise unchanged chronology receipt on that unit.
That first trial retained the old receipts and obtained a new assessment and
review. Version 2 implements the narrower contexts described above; it does not
retroactively change the first trial's contract or rewrite its audit.

The separate private `out/journey-research/pizarro-1532-v2/` dossier records fresh
v2 assessments and independent reviews using the same cached passage and image.
Its `binding-report.md` records both the reissue and the regression checks. It
does not demonstrate new source discovery, source access or MCP integration.
