# Skills — repeatable procedures

Each skill names the subagent tier that should carry it (see SUBAGENTS.md).

> This file holds **procedures** — the steps of a job. The **visual law** is not
> a procedure and does not live here: it is a loadable skill at
> `.claude/skills/terraveler-design/`, which the agent picks up by itself
> whenever the work touches a page, a component or CSS.

## add-subject — put a biography/voyage into the pipeline
1. *(architect, if a new kind)* choose the slug + subject query.
2. **Preview** *(scout)*: on the VPS, `cd ~/terraveler/ingest && python3 scout.py --subject "<subject>"`
   → oculus + curator dry-run. Eyeball the KEEP/drop list.
3. **Ingest** *(implementer)*:
   `docker compose run --rm terraveler_ingest --voyage <slug> --subject "<subject>" --discover --wipe`
4. **Verify** *(scout)*: `/chat` with a subject question; check the Motus trace in `ingestion_runs`.
5. **Publish** via the **Desk** — the human authorizes (option-1: corpus auto-publishes with async retract).

## plan-journey-research — expose gaps and assign bounded work
Follow `docs/JOURNEY_RESEARCH_CONTRACT.md` and its versioned template/schema.
1. *(scout)* inspect the journey dossier and project its board with
   `scripts/journey_research.py`; retain legacy identities and explicit gaps.
2. *(architect)* define one reviewable task with pinned inputs, exact output,
   acceptance rules, stop conditions and source-read limits. Keep human editorial
   decisions separate from researcher work.
3. *(implementer/reviewer)* execute research through the existing waypoint
   procedure below, then register matching result and independent-review receipts.
   The board itself only projects state; it grants no source access or spending.
4. *(reviewer)* check derived progress and unresolved gaps. A closed task does not
   certify a complete section or authorize publication.

## research-waypoint — prepare a sourced editorial card
Follow `docs/WAYPOINT_RESEARCH_CONTRACT.md` and its versioned JSON Schema.
1. *(scout)* inspect the existing route/source audit, rights, editions, candidate
   photographs and study citations; prepare the waypoint source packet and gaps.
2. *(implementer)* validate the packet, then run the bounded native Motus research
   phase with read-only source tools and the existing authorized lifetime ledger.
3. *(reviewer)* check every proposed fact against its selected evidence; review
   scope, asset relevance, bibliography and gaps. Save a review bound to the actual
   packet, fact result and approved content. Agent review is not human approval.
4. *(implementer)* compose from approved IDs only. The program copies approved
   statement text and renders pinned metadata; it preserves all required gaps.
5. *(reviewer)* inspect the final card and trace. Report completeness and unknowns
   separately from passing mechanical checks. **Publish via the Desk only after
   the human's editorial authorization.**

## deploy-frontend
*(implementer)* Edit in `terraveler-cronodiario`, commit, `git push` → Vercel builds.
Then **verify the live result** — poll the deployment / `curl` the live URL. Never
assume a deploy is live; confirm the running response.

## deploy-backend (VPS)
*(implementer)* Edit locally → `scp` to `~/terraveler/…` → `docker compose up -d --build <svc>`
→ check `/health` and container status. SSH key: `~/.ssh/terraveler_vps` (user `caravaggio`).

## review-before-ship
*(reviewer, opus)* Gate on: **source integrity** (whitelist / no copyrighted or unsourced
ingest), **no secrets** about to be committed, **live-site safety** (won't break map or chat),
**audit intact** (Motus trace sane). Report CONFIRMED issues first; approve only what survives.

## run-full-reembed (a voyage)
*(implementer)* `docker compose run --rm terraveler_ingest --voyage <slug> --policy exploration --wipe`
(curated sources) — or add `--subject … --discover` for auto-discovery. Long runs: launch
detached (`nohup`), poll to completion, then verify counts + retrieval.
