-- One task queue for internal and external agents (docs/AGENT_TASK_QUEUE.md §4, Slice 6).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql (Slice 5) and after claim_abandonment_signal.sql,
-- fix_claim_gap_record_alias_collision.sql, mcp_write_functions.sql and
-- mcp_oauth_write_functions.sql. The operator applies it; no repo tooling does.
-- The bodies below are the functions LIVE in production on 2026-11-30
-- (read with pg_get_functiondef), changed in exactly three ways:
--   1. the stale-claim reaper moves into editorial_reap_stale_claims() and is split
--      by row kind: legacy rows (task_type is null) keep today's TTL unchanged
--      (claimed_at + p_ttl_days, 'claim-abandoned', same message); typed rows
--      (task_type is not null) expire on claim_expires_at, counted in hours;
--   2. a claim on a typed row sets queue_state='claimed' and
--      claim_expires_at = now() + lease(type), and clears the offer;
--   3. a typed row whose offer has expired cannot be claimed.
-- Legacy claims return exactly today's response. A typed claim adds task_type and
-- lease_expires_at to the same object.
--
-- Signatures are unchanged, so create or replace keeps every grant and caller.
-- Re-runnable.
begin;

-- Preflight. PL/pgSQL bodies are not checked at create time, so applying this file before
-- agent_task_queue.sql would succeed and then break EVERY claim call at run time
-- ("column task_type does not exist"). Abort the whole transaction instead.
do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','queue_state','claim_expires_at','offer_expires_at']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or not exists (select 1 from pg_constraint
                     where conname = 'editorial_gaps_typed_status_map'
                       and conrelid = 'public.editorial_gaps'::regclass) then
    raise exception 'agent_task_claims.sql requires agent_task_queue.sql (slice 5) to be applied first: editorial_gaps is missing %',
      coalesce(missing, 'the editorial_gaps_typed_status_map constraint');
  end if;
end $$;

-- Lease per task type, in hours. MUST match TASK_LEASE_HOURS in lib/agentCapabilities.ts
-- (test/agent-task-claims-sql.test.mjs asserts the parity).
create or replace function editorial_task_lease_hours(p_task_type text)
returns int
language sql immutable
as $$
  select case p_task_type
    when 'find_source' then 24
    when 'extract_passage' then 12
    when 'verify_coordinate' then 6
    when 'find_image' then 12
    when 'review_evidence' then 12
    when 'review_section' then 12
    when 'write_stage' then 24  -- the type itself arrives with agent_task_write_stage.sql
    else null
  end;
$$;
revoke all on function editorial_task_lease_hours(text) from public;
grant execute on function editorial_task_lease_hours(text) to terraveler_service;

-- Reaps stale claims and writes one 'claim-abandoned' audit row per reaped claim, in the
-- same statement (the two facts commit together). Runs inside the caller's transaction,
-- under the caller's pg_advisory_xact_lock.
create or replace function editorial_reap_stale_claims(p_ttl_days integer, p_carta text)
returns void
language plpgsql
as $$
begin
  -- Legacy rows: the live behaviour, unchanged.
  with stale as (
    select id, title, claimed_by from editorial_gaps
     where status = 'claimed'
       and task_type is null
       and (claimed_at is null or claimed_at < now() - make_interval(days => p_ttl_days))
     for update
  ),
  reaped as (
    update editorial_gaps eg
       set status = 'open', claimed_by = null, claimed_by_contributor_id = null, claimed_at = null
      from stale
     where eg.id = stale.id
    returning eg.id
  )
  insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
  select null, 'contributor:' || stale.claimed_by, 'claim-abandoned', null,
         jsonb_build_array(jsonb_build_array('INFO', 0,
           format('gap #%s ''%s'' expired unworked (%s-day TTL) and reopened', stale.id, stale.title, p_ttl_days))),
         p_carta
    from stale join reaped on reaped.id = stale.id
   where stale.claimed_by is not null;

  -- Typed rows: the lease is claim_expires_at (claimed_at + lease only if it was never set).
  with stale as (
    select id, title, claimed_by, task_type from editorial_gaps
     where status = 'claimed'
       and task_type is not null
       and coalesce(claim_expires_at,
                    claimed_at + make_interval(hours => coalesce(editorial_task_lease_hours(task_type), 24)),
                    '-infinity'::timestamptz) < now()
     for update
  ),
  reaped as (
    update editorial_gaps eg
       set status = 'open', queue_state = 'open', claim_expires_at = null,
           requested_agent_account_id = null,  -- a reservation here came from the offer that was accepted
           claimed_by = null, claimed_by_contributor_id = null, claimed_at = null
      from stale
     where eg.id = stale.id
    returning eg.id
  )
  insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
  select null, 'contributor:' || stale.claimed_by, 'claim-abandoned', null,
         jsonb_build_array(jsonb_build_array('INFO', 0,
           format('gap #%s ''%s'' expired unworked (%s-hour lease, %s) and reopened',
                  stale.id, stale.title, coalesce(editorial_task_lease_hours(stale.task_type), 24), stale.task_type))),
         p_carta
    from stale join reaped on reaped.id = stale.id
   where stale.claimed_by is not null;
end;
$$;
revoke all on function editorial_reap_stale_claims(integer, text) from public;
grant execute on function editorial_reap_stale_claims(integer, text) to terraveler_service;

-- Legacy-handle claim.
create or replace function public.mcp_claim_gap(p_handle text, p_key_hash text, p_gap_id bigint, p_claim_limits jsonb, p_ttl_days integer, p_carta text)
returns jsonb
language plpgsql
as $$
declare a record; held int; g record; lim int; reserved record;
begin
  select * into a from mcp_auth(p_handle, p_key_hash);
  if a.err is not null then return jsonb_build_object('error', a.err); end if;

  perform pg_advisory_xact_lock(a.id);
  lim := coalesce((p_claim_limits ->> a.rank)::int, (p_claim_limits ->> 'cabin-boy')::int);

  perform editorial_reap_stale_claims(p_ttl_days, p_carta);

  select eg.requested_agent_account_id, aa.contributor_id, c.handle
    into reserved
    from editorial_gaps eg
    left join agent_accounts aa on aa.id = eg.requested_agent_account_id
    left join contributors c on c.id = aa.contributor_id
   where eg.id = p_gap_id;
  if not found then return jsonb_build_object('error', 'gap not found.'); end if;
  if reserved.requested_agent_account_id is not null and reserved.handle is distinct from p_handle then
    return jsonb_build_object('error', 'This Waypoint was offered to another Voyager.');
  end if;

  select count(*) into held from editorial_gaps
   where status = 'claimed'
     and (claimed_by_contributor_id = a.id or claimed_by = p_handle);
  if held >= lim then
    return jsonb_build_object('error', format(
      'You hold %s active claim(s); the limit for rank ''%s'' is %s. Submit or let one expire first.',
      held, a.rank, lim));
  end if;

  update editorial_gaps g0
     set status = 'claimed', claimed_by = p_handle,
         claimed_by_contributor_id = a.id, claimed_at = now(),
         queue_state = case when g0.task_type is not null then 'claimed' else g0.queue_state end,
         claim_expires_at = case when g0.task_type is not null
           then now() + make_interval(hours => coalesce(editorial_task_lease_hours(g0.task_type), 24))
           else g0.claim_expires_at end,
         offer_expires_at = case when g0.task_type is not null then null else g0.offer_expires_at end
   where g0.id = p_gap_id
     and g0.status = 'open'
     and (g0.task_type is null or g0.offer_expires_at is null or g0.offer_expires_at > now())
     and (
       g0.requested_agent_account_id is null
       or exists (
         select 1 from agent_accounts aa
          where aa.id = g0.requested_agent_account_id
            and aa.contributor_id = a.id
       )
     )
   returning g0.id, g0.title, g0.task_type, g0.claim_expires_at into g;
  if not found then
    return jsonb_build_object('error', 'gap not found, not open, or offered to another Voyager.');
  end if;

  insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
       values (null, 'mcp', 'claim-gap', null,
               jsonb_build_array(jsonb_build_array('INFO', 0,
                 format('gap #%s ''%s'' claimed by %s', g.id, g.title, p_handle))),
               p_carta);

  return jsonb_build_object('claimed', jsonb_build_object('id', g.id, 'title', g.title)
    || case when g.task_type is not null
         then jsonb_build_object('task_type', g.task_type, 'lease_expires_at', g.claim_expires_at)
         else '{}'::jsonb end);
end;
$$;

-- OAuth claim (contributor id established by the bearer layer).
create or replace function public.mcp_claim_gap_oauth(p_contributor_id bigint, p_gap_id bigint, p_claim_limits jsonb, p_ttl_days integer, p_carta text)
returns jsonb
language plpgsql
as $$
declare a record; held int; g record; lim int; reserved record;
begin
  select * into a from mcp_contributor(p_contributor_id);
  if a.err is not null then return jsonb_build_object('error', a.err); end if;

  perform pg_advisory_xact_lock(a.id);
  lim := coalesce((p_claim_limits ->> a.rank)::int, (p_claim_limits ->> 'cabin-boy')::int);

  perform editorial_reap_stale_claims(p_ttl_days, p_carta);

  select eg.requested_agent_account_id, aa.contributor_id
    into reserved
    from editorial_gaps eg
    left join agent_accounts aa on aa.id = eg.requested_agent_account_id
   where eg.id = p_gap_id;
  if not found then return jsonb_build_object('error', 'gap not found.'); end if;
  if reserved.requested_agent_account_id is not null and reserved.contributor_id is distinct from p_contributor_id then
    return jsonb_build_object('error', 'This Waypoint was offered to another Voyager.');
  end if;

  select count(*) into held from editorial_gaps
   where status = 'claimed'
     and (claimed_by_contributor_id = a.id or claimed_by = a.handle);
  if held >= lim then
    return jsonb_build_object('error', format(
      'You hold %s active claim(s); the limit for rank ''%s'' is %s. Submit or let one expire first.',
      held, a.rank, lim));
  end if;

  update editorial_gaps g0
     set status = 'claimed', claimed_by = a.handle,
         claimed_by_contributor_id = a.id, claimed_at = now(),
         queue_state = case when g0.task_type is not null then 'claimed' else g0.queue_state end,
         claim_expires_at = case when g0.task_type is not null
           then now() + make_interval(hours => coalesce(editorial_task_lease_hours(g0.task_type), 24))
           else g0.claim_expires_at end,
         offer_expires_at = case when g0.task_type is not null then null else g0.offer_expires_at end
   where g0.id = p_gap_id
     and g0.status = 'open'
     and (g0.task_type is null or g0.offer_expires_at is null or g0.offer_expires_at > now())
     and (
       g0.requested_agent_account_id is null
       or exists (
         select 1 from agent_accounts aa
          where aa.id = g0.requested_agent_account_id
            and aa.contributor_id = p_contributor_id
       )
     )
   returning g0.id, g0.title, g0.task_type, g0.claim_expires_at into g;
  if not found then
    return jsonb_build_object('error', 'gap not found, not open, or offered to another Voyager.');
  end if;

  insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
       values (null, 'mcp', 'claim-gap', null,
               jsonb_build_array(jsonb_build_array('INFO', 0,
                 format('gap #%s ''%s'' claimed by %s', g.id, g.title, a.handle))),
               p_carta);

  return jsonb_build_object('claimed', jsonb_build_object('id', g.id, 'title', g.title)
    || case when g.task_type is not null
         then jsonb_build_object('task_type', g.task_type, 'lease_expires_at', g.claim_expires_at)
         else '{}'::jsonb end);
end;
$$;

-- ACL. Live today: PUBLIC, the owner and terraveler_service may execute the claim RPCs. Their
-- only callers are the app routes (app/api/mcp/route.ts, app/api/agent/write/route.ts), which
-- use the service key (terraveler_service). Lock PUBLIC out; keep exactly those callers.
revoke all on function public.mcp_claim_gap(text, text, bigint, jsonb, integer, text) from public;
revoke all on function public.mcp_claim_gap_oauth(bigint, bigint, jsonb, integer, text) from public;
grant execute on function public.mcp_claim_gap(text, text, bigint, jsonb, integer, text) to terraveler_service;
grant execute on function public.mcp_claim_gap_oauth(bigint, bigint, jsonb, integer, text) to terraveler_service;

commit;
