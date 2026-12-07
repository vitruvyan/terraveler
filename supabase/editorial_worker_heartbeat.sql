-- Editorial worker heartbeat: when each worker id last looked at the queue, per role.
-- Canonical VPS PostgreSQL, not Supabase Auth. Apply after editorial_workflow.sql. Additive and re-runnable.
--
-- The worker (python -m orchestration.editorial --serve) calls editorial_worker_heartbeat at most once a minute and
-- ignores any failure. desk_worker_health() is the editor-only read the Desk ledger shows. Nothing here claims,
-- completes or decides anything; it is an observation, not authority.
begin;

create table if not exists public.editorial_worker_heartbeats (
  worker_id text not null check (length(worker_id) between 1 and 120),
  role text not null check (length(role) between 1 and 60),
  last_seen_at timestamptz not null default clock_timestamp(),
  code_sha text check (code_sha is null or code_sha ~ '^[0-9a-fA-F]{7,64}$'),
  primary key (worker_id, role)
);
alter table public.editorial_worker_heartbeats enable row level security;
revoke all on public.editorial_worker_heartbeats from public;
-- Default privileges give terraveler_service every new table; take them back, writes go through the RPC only.
revoke all on public.editorial_worker_heartbeats from terraveler_service;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.editorial_worker_heartbeats from %I', r);
    end if;
  end loop;
end $$;

create or replace function public.editorial_worker_heartbeat(p_worker text, p_roles text[], p_code_sha text default null)
returns integer
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare n integer;
begin
  if coalesce(p_worker, '') = '' or length(p_worker) > 120 or p_roles is null or cardinality(p_roles) = 0 or cardinality(p_roles) > 20 then
    raise exception 'invalid heartbeat';
  end if;
  insert into public.editorial_worker_heartbeats (worker_id, role, last_seen_at, code_sha)
  select p_worker, r, clock_timestamp(), nullif(p_code_sha, '') from unnest(p_roles) r
  on conflict (worker_id, role) do update set last_seen_at = excluded.last_seen_at, code_sha = excluded.code_sha;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.editorial_worker_heartbeat(text, text[], text) from public;
grant execute on function public.editorial_worker_heartbeat(text, text[], text) to terraveler_service;
-- The live workers connect as terraveler_editorial_worker (the role that already executes editorial_claim and friends).
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'terraveler_editorial_worker') then
    grant execute on function public.editorial_worker_heartbeat(text, text[], text) to terraveler_editorial_worker;
  end if;
end $$;

create or replace function public.desk_worker_health()
returns jsonb
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('worker_id', worker_id, 'roles', roles, 'last_seen_at', last_seen_at, 'code_sha', code_sha)
                            order by worker_id), '[]'::jsonb)
  from (select worker_id, array_agg(role order by role) as roles, max(last_seen_at) as last_seen_at, max(code_sha) as code_sha
          from public.editorial_worker_heartbeats group by worker_id) w
$$;
revoke all on function public.desk_worker_health() from public;
grant execute on function public.desk_worker_health() to terraveler_service;

notify pgrst, 'reload schema';
commit;
