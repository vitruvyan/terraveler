-- One task queue for internal and external agents (docs/AGENT_TASK_QUEUE.md §4, Slice 15).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql (Slice 5) and agent_task_claims.sql (Slice 6). The operator
-- applies it; no repo tooling does.
--
-- editorial_task_fallback_sweep() returns stale typed tasks to the newsroom: every typed row
-- whose fallback_after (default created_at + 72h) has passed, with no accepted delivery, and
-- that is open, assigned, expired or claimed (delivered and in_review, and the retired awaiting_source_approval,
-- wait for a human or a decision and never fall back; accepted/fallback/closed are final), moves to queue_state 'fallback' (status 'held'
-- per the slice-5 map) and writes one 'task-fallback' audit_log row in the same statement.
-- Legacy rows (task_type is null) are never touched. It does NOT insert into editorial_tasks:
-- plan dispatch stays the only route into internal execution. The managing editor's next plan
-- version reads fallback tasks (lib/editorialPreparation.ts, TASK_QUEUE_FALLBACK_ENABLED).
--
-- A fallback task is still deliverable: the sweep keeps claimed_by, claimed_at and
-- claim_expires_at, accepted_delivery_id stays null, and the slice-5 constraints allow
-- fallback -> accepted. The delivery RPC (slice 9) must therefore accept queue_state in
-- ('claimed','fallback'). An offer (assigned) is dropped: the reservation is cleared.
-- Idempotent: a moved row no longer matches. Re-runnable.
begin;

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','queue_state','claim_expires_at','offer_expires_at','fallback_after','accepted_delivery_id','requested_agent_account_id']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or not exists (select 1 from pg_constraint
                     where conname = 'editorial_gaps_typed_status_map'
                       and conrelid = 'public.editorial_gaps'::regclass)
     or not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'public' and p.proname = 'editorial_task_lease_hours')
     or to_regclass('public.audit_log') is null then
    raise exception 'agent_task_fallback.sql requires agent_task_queue.sql (slice 5) and agent_task_claims.sql (slice 6) to be applied first: missing %',
      coalesce(missing, 'the editorial_gaps_typed_status_map constraint, editorial_task_lease_hours() or audit_log');
  end if;
end $$;

-- Returns {moved, task_ids}.
create or replace function public.editorial_task_fallback_sweep(p_carta text, p_default_hours integer default 72)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare ids bigint[];
begin
  if p_carta is null or length(trim(p_carta)) = 0 then
    raise exception 'p_carta is required';
  end if;
  if p_default_hours is null or p_default_hours < 1 or p_default_hours > 24 * 90 then
    raise exception 'p_default_hours must be between 1 and 2160';
  end if;
  with stale as (
    select id from public.editorial_gaps
     where task_type is not null
       and accepted_delivery_id is null
       and (queue_state in ('open','assigned','expired','claimed')
            or (queue_state = 'rejected' and status = 'open'))
       and coalesce(fallback_after, created_at + make_interval(hours => p_default_hours)) < now()
       -- A task with no project never falls back: the newsroom reads fallbacks by project only, so a moved one
       -- would retire its stage from agent work for good. Unclaimed, it stays open stock (agent_task_stock.sql);
       -- claimed, the claim reaper (agent_task_claims.sql) reopens it when the claim lapses.
       and not (origin = 'published-gap' and topic_id is null)
     order by id
     for update skip locked
  ),
  moved as (
    update public.editorial_gaps eg
       set status = 'held', queue_state = 'fallback',
           offer_expires_at = null,
           requested_agent_account_id = case when eg.queue_state = 'assigned' then null else eg.requested_agent_account_id end
      from stale
     where eg.id = stale.id
    returning eg.id, eg.title, eg.task_type, eg.topic_id
  ),
  logged as (
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    select null, 'fallback-sweep', 'task-fallback', null,
           jsonb_build_array(jsonb_build_array('INFO', 0,
             format('gap #%s ''%s'' (%s, topic %s): no accepted delivery in time; returned to the newsroom for the next plan version',
                    moved.id, moved.title, moved.task_type, coalesce(moved.topic_id::text, 'none')))),
           p_carta
      from moved
    returning 1
  )
  select coalesce(array_agg(moved.id order by moved.id), '{}') into ids from moved;
  return jsonb_build_object('moved', coalesce(array_length(ids, 1), 0), 'task_ids', to_jsonb(ids));
end $$;

revoke all on function public.editorial_task_fallback_sweep(text, integer) from public;
grant execute on function public.editorial_task_fallback_sweep(text, integer) to terraveler_service;

commit;
