-- NASA's own website (www.nasa.gov, science.nasa.gov): the source and how one page is verified.
--
-- Sibling of source_ntrs.sql: item_verified, rights_class 'mixed'. The hosts prove nothing; each page is checked
-- at every read against the rule in vocab/nasa_web.json (lib/nasaWeb.ts). There is no search adapter: an agent
-- brings the page's address. Not here on purpose: www.jpl.nasa.gov (Caltech: documents "may be protected") and
-- www.jhuapl.edu (all rights reserved, redistribution prohibited).
--
-- Run it as the editor's own act: pass the editor's contributors.id. The decision is recorded as theirs.
--   docker exec -i terraveler_postgres psql -U terraveler -d terraveler -v ON_ERROR_STOP=1 \
--     -v editor_contributor_id=<contributors.id of the editor-in-chief> < supabase/source_nasa_web.sql
-- Re-apply supabase/editorial_fetch_source_modes.sql first, so the receipt RPC accepts kind 'nasa'.
--
-- Idempotent, keyed on the host. It never re-activates an endpoint an editor has since quarantined or retired.
-- carta_version below is lib/carta.ts CARTA_VERSION; test/nasa-web-source.test.ts fails if they differ.

begin;

select set_config('terraveler.nasa_editor_id', :'editor_contributor_id', true);

do $$
declare v text := coalesce(current_setting('terraveler.nasa_editor_id', true), '');
begin
  if v !~ '^[0-9]{1,18}$' then
    raise exception 'source_nasa_web.sql: pass -v editor_contributor_id=<an existing contributors.id>; the decision is recorded as the editor-in-chief''s';
  elsif not exists (select 1 from contributors where id = v::bigint) then
    raise exception 'source_nasa_web.sql: editor_contributor_id % is not a contributors.id', v;
  end if;
end $$;

insert into source_institutions (slug, name, country, primary_languages)
values ('nasa', 'NASA', 'US', array['en'])
on conflict (slug) do nothing;

insert into source_endpoints (institution_id, host_pattern, match_type, status, trust_mode)
select i.id, h.host, 'exact', 'active', 'item_verified'
from source_institutions i cross join (values ('www.nasa.gov'), ('science.nasa.gov')) as h(host)
where i.slug = 'nasa'
  and not exists (select 1 from source_endpoints e where e.host_pattern = h.host);

-- The editor's decision: one row per host, only when the endpoint has no decision yet.
insert into source_policy_decisions
  (endpoint_id, decision_outcome, trust_mode, rights_class, rights_identifier, rights_uri, evidence_snapshot,
   policy_version, verification_version, carta_version, decided_by_actor_type, decided_by_actor_id, reason)
select e.id, 'approve', 'item_verified', 'mixed', 'per-page (signed by a NASA field center, no copyright mark)',
  'https://www.nasa.gov/nasa-brand-center/images-and-media/',
  jsonb_build_object(
    'rights_class', 'mixed', 'rights_scope_type', 'endpoint', 'host', e.host_pattern,
    'rule', 'vocab/nasa_web.json', 'verification_strategy', 'nasa_page',
    'scope', 'text only; images are not in scope (Wikimedia Commons)'),
  'human-v1', 'human-v1', '0.12', 'human', current_setting('terraveler.nasa_editor_id')::bigint,
  'Editor-in-chief approves articles on NASA''s own website as item_verified (rights mixed) so space voyages can be '
  'quoted from NASA itself. Carta 3.2 admits only public domain or CC: NASA states its content is generally not subject '
  'to copyright in the United States, while work written by its contractors may be. So a page is admitted only when its '
  'own byline names a NASA field center or Headquarters and its text carries no copyright mark. Pages signed by the Jet '
  'Propulsion Laboratory (run by Caltech) or by nobody are refused. Text only.'
from source_endpoints e
where e.host_pattern in ('www.nasa.gov', 'science.nasa.gov') and e.match_type = 'exact'
  and not exists (select 1 from source_policy_decisions d where d.endpoint_id = e.id);

insert into source_access_rules
  (endpoint_id, allowed_hosts, path_patterns, verification_strategy, expected_redirect_hosts)
select e.id, array[e.host_pattern], array['^(/[a-z0-9][a-z0-9-]*){2,8}/?$'], 'nasa_page', array[]::text[]
from source_endpoints e
where e.host_pattern in ('www.nasa.gov', 'science.nasa.gov')
  and e.match_type = 'exact'
  and not exists (select 1 from source_access_rules r where r.endpoint_id = e.id);

commit;
