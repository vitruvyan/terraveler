-- Canonical VPS PostgreSQL. Apply AFTER source_governance_schema.sql and
-- source_governance_immutability.sql (it reuses source_governance_is_append_only()).
--
-- Per-item verification records for item_verified hosts (archive.org first).
--
-- Why a table of its own and not source_verified_evidence: that table records
-- evidence about an ENDPOINT, COLLECTION or PROPOSAL, and every row hangs off a
-- source_assessments row (assessment_id NOT NULL), which in turn needs a
-- proposal and the agent that assessed it. An archive.org item has none of
-- those: nobody proposed it, no archivist assessed it, and inventing a proposal
-- and an assessment per item to satisfy foreign keys would be false provenance
-- in the one place provenance is the point. So items get the same guarantees —
-- append-only, evidence snapshot NOT NULL, verifier version, hashed evidence —
-- in a table whose rows say what they are.
--
-- Semantics, read by public.source_item_verification_for():
--   * an item is admitted iff no human has ever revoked it AND its LATEST
--     system row is either an acceptance (public_domain / creative_commons),
--     or a hold (needs_human_review) that a human has cleared — that hold, by
--     its row id, so a re-verification needs a fresh clearance;
--   * a later machine rejection therefore withdraws a machine acceptance, and
--     a human revocation is permanent: neither the verifier nor a clearance
--     re-admits what an editor removed;
--   * a human row is a revocation or a clearance of a hold, nothing else: no
--     one accepts an item the verifier refused or never saw.
begin;

create table if not exists public.source_item_verifications (
  id bigint generated always as identity primary key,
  verification_strategy text not null check (verification_strategy in ('archive_org_metadata')),
  item_identifier text not null check (item_identifier ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$'),
  verdict text not null check (verdict in ('public_domain','creative_commons','needs_human_review','rejected')),
  reason_code text not null check (reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  reason text not null check (length(reason) between 1 and 2000),
  rights_basis text check (rights_basis in ('explicit_licence','us_publication_year','human_clearance')),
  verifier_version text not null check (length(verifier_version) between 1 and 80),
  decided_by_actor_type text not null check (decided_by_actor_type in ('system','human')),
  decided_by text not null check (length(decided_by) between 1 and 120),
  metadata_url text not null,
  evidence_snapshot jsonb not null check (jsonb_typeof(evidence_snapshot)='object'),
  evidence_sha256 text not null default '',
  verified_at timestamptz not null default now(),
  check (metadata_url = 'https://archive.org/metadata/'||item_identifier),
  check ((verdict in ('public_domain','creative_commons')) = (rights_basis is not null)),
  check ((decided_by_actor_type='human') = (reason_code in ('human_revoked','human_cleared'))),
  check (coalesce(rights_basis='human_clearance',false) = (reason_code='human_cleared')),
  check (reason_code<>'human_revoked' or verdict='rejected'),
  check (reason_code<>'human_cleared' or (verdict='public_domain' and evidence_snapshot ? 'clears_verification_id')),
  check (decided_by_actor_type='human' or verdict not in ('public_domain','creative_commons') or evidence_snapshot ? 'metadata')
);

create index if not exists source_item_verifications_item_idx
  on public.source_item_verifications(verification_strategy,item_identifier,id desc);

-- The hash is the database's, not the caller's: whatever was sent, the row
-- carries the digest of the snapshot it actually stores.
create or replace function public.source_item_verifications_hash()
returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
begin
  -- A clearance names a HELD machine verification of this same item.
  if new.reason_code='human_cleared' and not exists(select 1 from public.source_item_verifications h
    where h.id::text=new.evidence_snapshot->>'clears_verification_id' and h.decided_by_actor_type='system'
     and h.verdict='needs_human_review' and h.verification_strategy=new.verification_strategy
     and h.item_identifier=new.item_identifier) then
    raise exception 'a clearance must name a held machine verification of the same item';
  end if;
  new.evidence_sha256 := encode(sha256(convert_to(new.evidence_snapshot::text,'UTF8')),'hex');
  new.verified_at := now();
  return new;
end $$;

drop trigger if exists source_item_verifications_hash on public.source_item_verifications;
create trigger source_item_verifications_hash
  before insert on public.source_item_verifications
  for each row execute function public.source_item_verifications_hash();

drop trigger if exists source_item_verifications_append_only on public.source_item_verifications;
create trigger source_item_verifications_append_only
  before update or delete on public.source_item_verifications
  for each row execute function source_governance_is_append_only();

drop trigger if exists source_item_verifications_no_truncate on public.source_item_verifications;
create trigger source_item_verifications_no_truncate
  before truncate on public.source_item_verifications
  for each statement execute function source_governance_is_append_only();

alter table public.source_item_verifications enable always trigger source_item_verifications_append_only;
alter table public.source_item_verifications enable always trigger source_item_verifications_no_truncate;

-- The item a URL names, for a verification strategy; null when it names none.
-- Twin of ingest/archive_item_verification.py::identifier_of — both are pinned
-- by test/fixtures/archive-identifier-cases.json.
create or replace function public.source_item_identifier(p_strategy text,p_url text)
returns text language sql immutable set search_path=pg_catalog as $$
 select case when p_strategy='archive_org_metadata' then
  substring(p_url from '^https?://(?:www[.])?archive[.]org/(?:details|download|stream|metadata|compress)/([A-Za-z0-9][A-Za-z0-9._-]{0,199})(?:[/?#]|$)')
 end
$$;

-- The one verification strategy an item_verified endpoint uses for this host,
-- or null when it has none or more than one (ambiguity admits nothing).
create or replace function public.source_endpoint_item_strategy(p_endpoint_id bigint,p_host text)
returns text language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select case when count(distinct r.verification_strategy)=1 then min(r.verification_strategy) end
 from public.source_access_rules r
 where r.endpoint_id=p_endpoint_id and r.collection_id is null
  and (r.allowed_hosts is null or p_host=any(r.allowed_hosts))
$$;

-- The verification that admits an item — the machine acceptance, or the human
-- clearance of the latest machine hold — or null.
create or replace function public.source_item_verification_for(p_strategy text,p_identifier text)
returns public.source_item_verifications language sql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
 with latest as (
  select * from public.source_item_verifications
  where verification_strategy=p_strategy and item_identifier=p_identifier and decided_by_actor_type='system'
  order by id desc limit 1)
 select a.* from (
  select l.* from latest l where l.verdict in ('public_domain','creative_commons')
  union all
  select c.* from latest l join lateral (
   select * from public.source_item_verifications c
   where c.verification_strategy=p_strategy and c.item_identifier=p_identifier
    and c.decided_by_actor_type='human' and c.reason_code='human_cleared'
    and c.evidence_snapshot->>'clears_verification_id'=l.id::text
   order by c.id desc limit 1) c on true
  where l.verdict='needs_human_review') a
 where not exists (select 1 from public.source_item_verifications h
   where h.verification_strategy=p_strategy and h.item_identifier=p_identifier
    and h.decided_by_actor_type='human' and h.reason_code='human_revoked')
 limit 1
$$;

do $$ declare r text; begin
 revoke all on public.source_item_verifications from public;
 revoke all on function public.source_item_verification_for(text,text) from public;
 revoke all on function public.source_endpoint_item_strategy(bigint,text) from public;
 foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
  if exists(select 1 from pg_roles where rolname=r) then
   execute format('revoke all on public.source_item_verifications from %I',r);
   execute format('revoke all on function public.source_item_verification_for(text,text) from %I',r);
   execute format('revoke all on function public.source_endpoint_item_strategy(bigint,text) from %I',r);
  end if;
 end loop;
 -- The data service reads; only the evaluator role (and the owner the CLI
 -- connects as) may append. Nobody may update or delete. The live database's
 -- default privileges hand terraveler_service arwd on every new table and rU
 -- on every new sequence, so those are taken back first.
 if exists(select 1 from pg_roles where rolname='terraveler_service') then
  revoke all on public.source_item_verifications from terraveler_service;
  revoke all on sequence public.source_item_verifications_id_seq from terraveler_service;
  grant select on public.source_item_verifications to terraveler_service;
  grant execute on function public.source_item_verification_for(text,text) to terraveler_service;
  grant execute on function public.source_endpoint_item_strategy(bigint,text) to terraveler_service;
 end if;
 if exists(select 1 from pg_roles where rolname='terraveler_evaluator') then
  grant select,insert on public.source_item_verifications to terraveler_evaluator;
  grant usage,select on sequence public.source_item_verifications_id_seq to terraveler_evaluator;
 end if;
end $$;
notify pgrst,'reload schema';
commit;
