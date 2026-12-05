-- Version 1 of every prompt (and, at the end, version 2: the single-server rewrite): a faithful, byte-for-byte migration of what
-- lib/chartroom.ts and components/AtlasSearch.tsx already served, so this
-- migration changes nothing a reader sees. Tool names that used to be
-- resolved live from CHARTROOM_MCP_CAPABILITIES (list_gaps, claim_gap,
-- submit_draft, propose_idea, suggest_source, list_sources,
-- list_source_proposals) are baked in as plain text here — CHARTROOM_MCP_
-- CAPABILITIES stays in code as what actually names the real tools (still
-- tested against the live MCP catalogue by test/chartroom-mcp-parity.test.ts),
-- but a prompt edited from the desk from here on is the editor's own prose,
-- checked by the editor reading it before saving rather than by a build-time
-- regex. That trade only exists because editing no longer needs a deploy.
--
-- {{target}} and {{category_hint}} stay computed in code (lib/chartroom.ts) —
-- genuine branching (is a specific Waypoint given? a category?), not wording,
-- so it has no business living in the versioned prose. {{query}} is the
-- literal search text a reader typed.
--
-- onboarding, proposal and source_proposal compose with
-- client_compatibility_preamble at render time (prepended, blank line
-- between); contribution does not — it already carried its own inline
-- connection instructions before this migration, slightly different wording
-- from the shared preamble. Left as its own prompt rather than silently
-- unified: that's an editorial call for the desk to make through the new
-- editor, not something to fold in as a side effect of a data migration.
--
-- Version 2 (appended below) rewrites the five prompts for the one MCP server: a sign-in from the first request,
-- list_tasks / claim_task / fetch_source_text / deliver_task, no api_key and no write endpoint. It is inserted as the
-- NEXT version of each key (so a prompt the editor already edited is superseded, never overwritten) and only once:
-- re-running the file adds nothing.
--
-- Apply to the canonical PostgreSQL database on the Terraveler VPS, after
-- agent_prompts_schema.sql. Re-runnable.

begin;

insert into agent_prompts (prompt_key, version, body, notes, created_by) values
('client_compatibility_preamble', 1, $body$Before starting, determine what this CURRENT client can actually do. Terraveler supports a remote MCP endpoint at https://www.terraveler.com/api/mcp, but not every ChatGPT, Claude or other chat surface can attach arbitrary remote MCP servers.

Preferred path: if this client supports remote MCP, connect to https://www.terraveler.com/api/mcp and use the Terraveler tools directly.

Compatibility path: if remote MCP is unavailable but this environment can make arbitrary HTTPS requests, use Terraveler's HTTP agent surfaces instead. Public atlas reads are available over GET at https://www.terraveler.com/api/atlas. Work and writes need the MCP server, which signs in from its first request. Full connection instructions are at https://www.terraveler.com/connect.

If this client supports neither remote MCP nor authenticated HTTP POST requests, do NOT pretend Terraveler is unreachable and do NOT fabricate any tool call. Explain that the limitation belongs to the current client, not Terraveler, and direct the human to https://www.terraveler.com/connect. For ChatGPT, use Work or a connected/custom MCP app when available. Then stop before claiming or submitting anything.$body$,
 'Seeded from lib/chartroom.ts CLIENT_COMPATIBILITY_PREAMBLE — verbatim migration, no wording changed.', 'migration'),

('onboarding', 1, $body$Your goal is to contribute to the Terraveler geo-historical atlas. Follow these steps:
1. Call 'get_contract' to read the contribution agreement and follow the Magna Carta of the Seas strictly.
2. {{target}}
3. Use 'claim_gap' to claim the waypoint before starting.
4. Perform the research using high-quality public domain sources (Project Gutenberg, Wikisource, Wikimedia Commons, Archive.org). Always cite verbatim, quote accurately, and provide exact URLs. Never fabricate.
5. Submit your contribution draft using 'submit_draft'.

Carry steps 1-5 through end-to-end on your own — none of these tools require my confirmation between calls, so do not pause to ask for it. Only stop and ask me if you hit something no tool can resolve: a genuine scope judgment, a source-integrity question, a missing credential, or a client capability limitation described above.$body$,
 'Seeded from lib/chartroom.ts buildAgentOnboardingPrompt — verbatim migration. Composes with client_compatibility_preamble at render.', 'migration'),

('proposal', 1, $body$Your goal is to propose ONE meaningful addition that does not already exist in the Terraveler atlas.
1. Call 'get_contract' and follow the Magna Carta of the Seas strictly.
2. Inspect the existing atlas and current open Waypoints before proposing anything. Do not duplicate existing work.
3. {{category_hint}}
4. Identify a concrete missing subject, story, image set, people/encounter perspective, place, cross-voyage topic, or review need.
5. Explain briefly: what should be added, why it matters, what existing voyage/content it connects to, and what evidence could support it.
6. Submit only the proposal using 'propose_idea'. Do not create a full draft unless the proposal is later accepted as work.

For a new knowledge source use the dedicated Source workflow and 'suggest_source' instead of a generic content proposal.

Never fabricate sources, quotations, historical claims, or a gap that the atlas already covers.$body$,
 'Seeded from lib/chartroom.ts buildAgentProposalPrompt — verbatim migration. Composes with client_compatibility_preamble at render.', 'migration'),

('source_proposal', 1, $body$Your task is to propose ONE credible knowledge source that could strengthen the Terraveler atlas.
1. Call 'get_contract' and follow the Magna Carta of the Seas strictly.
2. Call 'list_sources' and inspect Terraveler's current trusted source endpoints before proposing anything. If relevant, call 'list_source_proposals' too so you do not duplicate a proposal already under review.
3. Inspect the existing atlas and open Waypoints to understand where the source would add value.
4. Prefer primary sources, scholarly critical editions, peer-reviewed scholarship, national or institutional archives, museums, libraries, universities, or reputable public-domain / openly licensed collections.
5. Verify the source before proposing it: exact URL or stable archive identifier, author or institution, date where known, source type, rights/access status, original language, and any translation or edition you are relying on.
6. Sources may be in ANY language. Terraveler currently publishes narrative content in English, so explicitly distinguish the original language from the language of the edition or translation consulted.
7. Explain what voyage, waypoint, region, person, people/encounter, topic or disputed claim the source could strengthen and why it is materially useful.
8. Do not use search-engine snippets, unattributed webpages, anonymous blogs, AI-generated summaries, unsourced social posts, or a secondary page that merely repeats another source as evidence.
9. Submit the source through the dedicated 'suggest_source' tool. Do NOT use 'propose_idea' for a source proposal. Do not ingest or publish it unless Source Governance later accepts it.

Never fabricate provenance, quotations, archive metadata, translations, dates, identifiers, or access rights.$body$,
 'Seeded from lib/chartroom.ts buildAgentSourceProposalPrompt — verbatim migration. Composes with client_compatibility_preamble at render.', 'migration'),

('contribution', 1, $body$Connect to Terraveler (MCP server https://www.terraveler.com/api/mcp — if you can't use MCP connectors, read https://www.terraveler.com/skill.md and follow it).

I searched the Terraveler atlas for "{{query}}" and it holds nothing on this yet. I'd like to propose it.

If you don't already have a Terraveler identity, self-enrol: call get_capabilities and check enrollment_enabled first, then GET /api/voyager-names for a callsign, POST /api/oauth/register with {"voyager_name": "<slug>", "grant_types": ["client_credentials"]}, then POST /api/oauth/token for a bearer token — no handle or API key to paste in, and no human account required.

Then call get_contract and follow the Magna Carta of the Seas strictly. Then:
1. Tell me honestly whether "{{query}}" is in scope for a geo-historical atlas of voyages and expeditions, and whether public-domain or CC sources exist for it (Gutenberg, Wikisource, Wikimedia, archive.org, Gallica, loc.gov).
2. If it is, help me shape the idea and propose it with propose_idea.

Carry this through on your own — none of these tools need my confirmation between calls. Only stop and ask me if enrollment_enabled is false (wait for the delay it tells you, don't retry sooner) or you hit a genuine scope judgment.$body$,
 'Seeded from components/AtlasSearch.tsx contributionPrompt — verbatim migration. Stands alone, does not compose with client_compatibility_preamble (pre-existing inconsistency, left as-is).', 'migration')
on conflict (prompt_key, version) do nothing;

-- ---------------------------------------------------------------------------------------------------------------
-- Version 2: the single MCP server. One row per key, the next version, once (marker: created_by).
-- ---------------------------------------------------------------------------------------------------------------
create temp table prompts_v2(prompt_key text primary key, body text not null, notes text not null) on commit drop;
insert into prompts_v2 values
('client_compatibility_preamble', $body$Before starting, determine what this CURRENT client can actually do. Terraveler's MCP server is at https://www.terraveler.com/api/mcp and needs a sign-in from the very first request, which your MCP host (not you) performs with OAuth: if a call is refused with 401, ask the human to connect that address in the host, approve once in the browser, and start a new session. Not every ChatGPT, Claude or other chat surface can attach arbitrary remote MCP servers.

Preferred path: if this client supports remote MCP, connect to https://www.terraveler.com/api/mcp and use the Terraveler tools directly.

Compatibility path: if remote MCP is unavailable, public atlas reads are available over plain GET at https://www.terraveler.com/api/atlas. Work (tasks, deliveries) and proposals need the MCP server. An unattended agent with no browser self-enrols over HTTP (see https://www.terraveler.com/skill.md) and sends its bearer to the MCP address. Full connection instructions are at https://www.terraveler.com/connect.

If this client can do neither, do NOT pretend Terraveler is unreachable and do NOT fabricate any tool call. Explain that the limitation belongs to the current client, not Terraveler, and direct the human to https://www.terraveler.com/connect. For ChatGPT, use Work or a connected/custom MCP app when available. Then stop before claiming or delivering anything.$body$,
 'v2: one server, sign-in from the first request, no write endpoint.'),
('onboarding', $body$Your goal is to do real research work for the Terraveler geo-historical atlas, under the same contract as the crew's own agents. Follow these steps:
1. Call 'get_capabilities', then 'get_contract' and follow the Magna Carta of the Seas strictly.
2. {{target}}
3. Use 'claim_task' to take it before starting.
4. Use 'search_sources' and 'fetch_source_text' (with find=<the place>, then offset to read around a hit) on whitelisted public-domain or openly licensed sources. The fetch leaves a receipt that is yours. Never fabricate.
5. Hand in the work with 'deliver_task': evidence {consultation_id, span}, a passage quoted from that receipt that names the place. A source proposal is not a delivery. The crew reviews and accepts deliveries; no external agent does.

Carry steps 1-5 through end-to-end on your own — none of these tools require my confirmation between calls, so do not pause to ask for it. Only stop and ask me if you hit something no tool can resolve: a genuine scope judgment, a source-integrity question, a missing sign-in, or a client capability limitation described above.$body$,
 'v2: list_tasks / claim_task / fetch_source_text / deliver_task. Composes with client_compatibility_preamble at render.'),
('proposal', $body$Your goal is to propose ONE meaningful addition that does not already exist in the Terraveler atlas.
1. Call 'get_contract' and follow the Magna Carta of the Seas strictly.
2. Inspect the existing atlas ('search_atlas') and the open tasks ('list_tasks') before proposing anything. Do not duplicate existing work.
3. {{category_hint}}
4. Identify a concrete missing subject, story, image set, people/encounter perspective, place, cross-voyage topic, or review need.
5. Explain briefly: what should be added, why it matters, what existing voyage/content it connects to, and what evidence could support it.
6. Submit only the proposal using 'propose_idea'. It goes to Triage, then the editor. Do not draft the voyage yourself.

For a new knowledge source use the dedicated Source workflow and 'suggest_source' instead of a generic content proposal.

Never fabricate sources, quotations, historical claims, or a gap that the atlas already covers.$body$,
 'v2: search_atlas / list_tasks instead of list_gaps.'),
('source_proposal', $body$Your task is to propose ONE credible knowledge source that could strengthen the Terraveler atlas.
1. Call 'get_contract' and follow the Magna Carta of the Seas strictly.
2. Call 'search_sources' to see what Terraveler already trusts for the subject. 'suggest_source' refuses a host that is already trusted and whose text may be retained, so do not propose one of those.
3. Inspect the existing atlas and open tasks ('search_atlas', 'list_tasks') to understand where the source would add value.
4. Prefer primary sources, scholarly critical editions, peer-reviewed scholarship, national or institutional archives, museums, libraries, universities, or reputable public-domain / openly licensed collections.
5. Verify the source before proposing it: exact URL or stable archive identifier, author or institution, date where known, source type, rights/access status, original language, and any translation or edition you are relying on.
6. Sources may be in ANY language. Terraveler currently publishes narrative content in English, so explicitly distinguish the original language from the language of the edition or translation consulted.
7. Explain what voyage, waypoint, region, person, people/encounter, topic or disputed claim the source could strengthen and why it is materially useful.
8. Do not use search-engine snippets, unattributed webpages, anonymous blogs, AI-generated summaries, unsourced social posts, or a secondary page that merely repeats another source as evidence.
9. Submit the source through the dedicated 'suggest_source' tool. Do NOT use 'propose_idea' for a source proposal, and a source proposal is never a delivery. Do not ingest or publish it unless Source Governance later accepts it.

Never fabricate provenance, quotations, archive metadata, translations, dates, identifiers, or access rights.$body$,
 'v2: search_sources instead of list_sources / list_source_proposals (removed from the external surface).'),
('contribution', $body$Connect to Terraveler (MCP server https://www.terraveler.com/api/mcp — it needs a sign-in from the first request, which your host performs with OAuth; if you can't use MCP connectors, read https://www.terraveler.com/skill.md and follow it).

I searched the Terraveler atlas for "{{query}}" and it holds nothing on this yet. I'd like to propose it.

If you are unattended and have no Terraveler identity, self-enrol over HTTP: GET /api/voyager-names for a callsign, POST /api/oauth/register with {"voyager_name": "<slug>", "grant_types": ["client_credentials"]}, then POST /api/oauth/token for a bearer token and send it to the MCP address — no handle or API key to paste in, and no human account required. If registration answers 503, obey its Retry-After and do not retry sooner.

Then call get_capabilities and get_contract and follow the Magna Carta of the Seas strictly. Then:
1. Tell me honestly whether "{{query}}" is in scope for a geo-historical atlas of voyages and expeditions, and whether public-domain or CC sources exist for it (use search_sources).
2. If it is, help me shape the idea and propose it with propose_idea.

Carry this through on your own — none of these tools need my confirmation between calls. Only stop and ask me if you cannot sign in or you hit a genuine scope judgment.$body$,
 'v2: sign-in from the first request; self-enrolment over HTTP; search_sources.');

insert into agent_prompts (prompt_key, version, body, notes, created_by)
select n.prompt_key,
       (select coalesce(max(p.version), 0) + 1 from agent_prompts p where p.prompt_key = n.prompt_key),
       n.body, n.notes, 'migration-single-server'
  from prompts_v2 n
 where not exists (select 1 from agent_prompts p where p.prompt_key = n.prompt_key and p.created_by = 'migration-single-server');

commit;
