-- Two missing lifecycle timestamps. Canonical VPS PostgreSQL. Additive and re-runnable.
-- Apply after source_governance_schema.sql and editorial_pipeline.sql.
--
-- 1. source_proposals.created_at (default now() for new rows). Existing rows are backfilled from the earliest
--    source_proposal_intents.timestamp (the first intent is the proposal being made). A row with no intent has no
--    honest date, so it stays NULL rather than receiving the migration time.
-- 2. editorial_pipeline_runs.state_changed_at, set by a trigger whenever the state column changes. Backfilled from
--    updated_at (the last write to the run; runs are rewritten almost only when their state moves, so it is the best
--    available stand-in and never earlier than the true change), falling back to created_at.
begin;

alter table public.source_proposals add column if not exists created_at timestamptz;
update public.source_proposals p
   set created_at = i.first_at
  from (select proposal_id, min("timestamp") as first_at from public.source_proposal_intents group by proposal_id) i
 where i.proposal_id = p.id and p.created_at is null;
alter table public.source_proposals alter column created_at set default now();

alter table public.editorial_pipeline_runs add column if not exists state_changed_at timestamptz;
update public.editorial_pipeline_runs set state_changed_at = coalesce(updated_at, created_at) where state_changed_at is null;
alter table public.editorial_pipeline_runs alter column state_changed_at set default clock_timestamp();
alter table public.editorial_pipeline_runs alter column state_changed_at set not null;

create or replace function public.editorial_pipeline_state_changed()
returns trigger language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.state is distinct from old.state then new.state_changed_at := clock_timestamp(); end if;
  return new;
end $$;
revoke all on function public.editorial_pipeline_state_changed() from public;
drop trigger if exists editorial_pipeline_state_changed on public.editorial_pipeline_runs;
create trigger editorial_pipeline_state_changed before update on public.editorial_pipeline_runs
  for each row execute function public.editorial_pipeline_state_changed();

notify pgrst, 'reload schema';
commit;
