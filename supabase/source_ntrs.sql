-- NASA Technical Reports Server (ntrs.nasa.gov): the source, how a record is verified, and how it is searched.
--
-- Editor-in-chief's decision: NASA is added as a governed source so agents and the crew can source space
-- voyages (e.g. Pioneer 10/11). Text only: NASA images keep coming via Wikimedia Commons, already governed.
--
-- NTRS is item_verified, rights_class 'mixed' — the same shape as PARES and archive.org. The host proves
-- nothing; each citation is checked at use against its OWN metadata. The rule (vocab/ntrs.json, applied by
-- ingest/ntrs.py::verify_ntrs_item and lib/sourceSearch.ts::fetchNtrsCitation): distribution PUBLIC,
-- disseminated DOCUMENT_AND_METADATA, downloadsAvailable true, copyright.determinationType
-- PUBLIC_USE_PERMITTED, none of containsThirdPartyMaterial / containsIndication / belongsToPublisher /
-- belongsToContractor / belongsToAuthors true, and a non-draft .txt download of the record's own. Anything
-- else (GOV_PERMITTED included: co-authored publications such as Pioneer Odyssey, SP-349) is refused.
--
-- It does what the registry does for any editor-approved endpoint (the shape mcp_resolve_source_proposal
-- writes: an active source_endpoints row and ONE append-only source_policy_decisions row, human, with the
-- Carta version and the reason), plus:
--   * source_institutions   nasa-ntrs
--   * source_access_rules   path ^/citations/<8-12 digits>/?$, strategy 'ntrs_citation'
--   * source_search_adapters 'ntrs_search' (institution-level, enabled, like gutendex)
--
-- Run it as the editor's own act: pass the editor's contributors.id. The decision is recorded as theirs.
--   docker exec -i terraveler_postgres psql -U terraveler -d terraveler -v ON_ERROR_STOP=1 \
--     -v editor_contributor_id=<contributors.id of the editor-in-chief> < supabase/source_ntrs.sql
--
-- Idempotent and keyed on the host, not on ids. It never re-activates an endpoint an editor has since
-- quarantined or retired (an existing endpoint row is left exactly as it is, and so is its decision history).
-- carta_version below is the Carta the decision was taken under (v0.10). Later amendments do not rewrite it.

begin;

select set_config('terraveler.ntrs_editor_id', :'editor_contributor_id', true);

do $$
declare v text := coalesce(current_setting('terraveler.ntrs_editor_id', true), '');
begin
  if v !~ '^[0-9]{1,18}$' then
    raise exception 'source_ntrs.sql: pass -v editor_contributor_id=<an existing contributors.id>; the decision is recorded as the editor-in-chief''s';
  elsif not exists (select 1 from contributors where id = v::bigint) then
    raise exception 'source_ntrs.sql: editor_contributor_id % is not a contributors.id', v;
  end if;
end $$;

insert into source_institutions (slug, name, country, primary_languages)
values ('nasa-ntrs', 'NASA Technical Reports Server', 'US', array['en'])
on conflict (slug) do nothing;

insert into source_endpoints (institution_id, host_pattern, match_type, status, trust_mode)
select i.id, 'ntrs.nasa.gov', 'exact', 'active', 'item_verified'
from source_institutions i
where i.slug = 'nasa-ntrs'
  and not exists (select 1 from source_endpoints e where e.host_pattern = 'ntrs.nasa.gov');

-- The editor's decision: one row, only when the endpoint has no decision yet.
insert into source_policy_decisions
  (endpoint_id, decision_outcome, trust_mode, rights_class, rights_identifier, evidence_snapshot,
   policy_version, verification_version, carta_version, decided_by_actor_type, decided_by_actor_id, reason)
select e.id, 'approve', 'item_verified', 'mixed', 'per-record (NTRS metadata: PUBLIC_USE_PERMITTED)',
  jsonb_build_object(
    'rights_class', 'mixed', 'rights_scope_type', 'endpoint', 'host', 'ntrs.nasa.gov',
    'rule', 'vocab/ntrs.json', 'verification_strategy', 'ntrs_citation',
    'scope', 'text only; images are not in scope (Wikimedia Commons)'),
  'human-v1', 'human-v1', '0.10', 'human', current_setting('terraveler.ntrs_editor_id')::bigint,
  'Editor-in-chief approves the NASA Technical Reports Server as item_verified (rights mixed) so space voyages can be '
  'sourced. Carta 3.2 admits only public domain or CC, so a citation is admitted only when its own metadata says '
  'distribution PUBLIC, disseminated DOCUMENT_AND_METADATA, downloads available, determinationType PUBLIC_USE_PERMITTED, '
  'no third-party material, no copyright indication and no publisher, contractor or author rights, and it has a '
  'non-draft plain-text download; anything else (e.g. GOV_PERMITTED co-authored publications) is refused. Text only.'
from source_endpoints e
where e.host_pattern = 'ntrs.nasa.gov' and e.match_type = 'exact'
  and not exists (select 1 from source_policy_decisions d where d.endpoint_id = e.id);

insert into source_access_rules
  (endpoint_id, allowed_hosts, path_patterns, verification_strategy, expected_redirect_hosts)
select e.id,
       array['ntrs.nasa.gov'],
       array['^/citations/[0-9]{8,12}/?$'],
       'ntrs_citation',
       array[]::text[]
from source_endpoints e
where e.host_pattern = 'ntrs.nasa.gov'
  and e.match_type = 'exact'
  and not exists (select 1 from source_access_rules r where r.endpoint_id = e.id);

-- Discovery: candidates only, like archive_org_search. A search admits nothing; fetch re-checks the rule.
insert into source_search_adapters
  (institution_id, adapter, config, capability, enabled, priority, max_candidates, notes)
select i.id, 'ntrs_search', '{}'::jsonb, 'search', true, 60, 5,
  'NTRS metadata search (lib/sourceSearch.ts::ntrsSearch). Candidates only, never receipts; item_verified: each '
  'citation is checked against its own rights metadata at fetch. Rate-limited, at most 10 rows per request.'
from source_institutions i
where i.slug = 'nasa-ntrs'
  and not exists (select 1 from source_search_adapters a where a.adapter = 'ntrs_search');

commit;
