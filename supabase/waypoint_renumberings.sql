-- waypoint_renumberings — the append-only ledger of renumberings APPLIED to a
-- voyage's waypoint rows. Targets the canonical PostgreSQL on the VPS (see
-- AGENTS.md: supabase/*.sql is a historical directory name). Idempotent.
--
-- A waypoint-enrichment that inserts stops mid-voyage renumbers it
-- (orchestration/motus/nodes/publisher_assembly.py, merge_waypoints). The
-- site's numbering changes only when the voyage's rows are rewritten
-- (orchestration/motus/nodes/waypoint_store.py, called by
-- scripts/load_bundles.py and the Publisher's update_atlas). That same
-- transaction moves the live (voyage, seq) pointers (editorial_gaps,
-- source_proposal_intents) and writes one row here.
--
-- Records that may not be rewritten — a content-suggestion's payload.waypoint
-- is covered by its approving verdict's subject_sha256 — are translated
-- through this ledger instead: a seq written at time T is carried through
-- every row with applied_at > T, in id order (lib/waypointRenumbering.ts).
-- Rows are never updated or deleted.

begin;

create table if not exists waypoint_renumberings (
  id             bigint generated always as identity primary key,
  voyage_slug    text   not null,
  -- the publications whose renumberings this application composed
  submission_ids bigint[] not null default '{}',
  -- {"<old seq>": <new seq>, ...}, moved stops only
  old_to_new     jsonb  not null check (jsonb_typeof(old_to_new) = 'object'),
  applied_by     text   not null,
  applied_at     timestamptz not null default now()
);

create index if not exists waypoint_renumberings_voyage_idx
  on waypoint_renumberings (voyage_slug, id);

create or replace function waypoint_renumberings_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'waypoint_renumberings is append-only';
end $$;

drop trigger if exists waypoint_renumberings_append_only on waypoint_renumberings;
create trigger waypoint_renumberings_append_only
  before update or delete on waypoint_renumberings
  for each row execute function waypoint_renumberings_append_only();

alter table waypoint_renumberings enable row level security;
drop policy if exists "public read waypoint_renumberings" on waypoint_renumberings;
create policy "public read waypoint_renumberings" on waypoint_renumberings
  for select using (true);

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'terraveler_anon') then
    grant select on waypoint_renumberings to terraveler_anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'terraveler_service') then
    grant select, insert on waypoint_renumberings to terraveler_service;
  end if;
end $$;

commit;
