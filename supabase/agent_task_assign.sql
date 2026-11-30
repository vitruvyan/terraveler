-- One task queue for internal and external agents (docs/AGENT_TASK_QUEUE.md §4 offers, §6 track record, Slice 14).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql (Slice 5), agent_task_claims.sql (Slice 6) and
-- agent_task_delivery.sql (Slice 9; it defines the decision/delivery tables' readers) and
-- agent_identity.sql / oauth.sql. The operator applies it; no repo tooling does.
--
-- Push assignment (path C). A coordinator offers one OPEN typed task to one agent:
--   open -> assigned (offer_expires_at = now() + p_hours; requested_agent_account_id = the agent)
--   assigned -> claimed   : unchanged, the Slice 6 claim RPCs already honour the offer;
--   assigned -> open      : the offered agent declines (editorial_decline_task), or the offer lapses
--                           (editorial_task_offer_expire); both write an audit_log row and an
--                           append-only editorial_task_offer_events row, and clear the reservation.
-- An agent is offered a task only if it is anchored to a human (a live human_agent_links row),
-- its account and contributor are active, and it is not at its rank's claim quota (claims held
-- plus offers outstanding). Review tasks (review_*) are never push-offered in this slice: review
-- independence is enforced at claim/record time by Slice 10. Legacy rows (task_type is null) are never touched.
--
-- Track record. contributor_task_record counts, per agent and task type, accepted and rejected
-- decisions (editorial_task_decisions) and declined and lapsed offers (editorial_task_offer_events).
-- It is private: service role only, never exposed publicly. lib/taskCoordinator.ts Laplace-smooths it.
-- A lapsed CLAIM is not counted (the Slice 6 reaper writes only free-text audit rows).
--
-- Every function is SECURITY DEFINER with a pinned search_path; PUBLIC is revoked and
-- terraveler_service granted. Re-runnable.
begin;

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','queue_state','offer_expires_at','requested_agent_account_id','requested_agent_offered_at','parent_gap_id']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or not exists (select 1 from pg_constraint
                     where conname = 'editorial_gaps_assigned_has_agent'
                       and conrelid = 'public.editorial_gaps'::regclass)
     or to_regclass('public.editorial_task_decisions') is null
     or to_regclass('public.editorial_task_deliveries') is null
     or to_regclass('public.human_agent_links') is null
     or to_regclass('public.agent_accounts') is null
     or to_regclass('public.audit_log') is null
     or not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'public' and p.proname = 'editorial_task_lease_hours') then
    raise exception 'agent_task_assign.sql requires agent_task_queue.sql (slice 5), agent_task_claims.sql (slice 6) and agent_identity.sql to be applied first: missing %',
      coalesce(missing, 'the editorial_gaps_assigned_has_agent constraint, the task tables, human_agent_links, audit_log or editorial_task_lease_hours()');
  end if;
end $$;

-- Offer events (facts, append-only). Written only by the functions below.
create table if not exists public.editorial_task_offer_events (
  id bigint generated always as identity primary key,
  gap_id bigint not null references public.editorial_gaps(id),
  agent_account_id bigint not null references public.agent_accounts(id),
  task_type text not null,
  event text not null check (event in ('offered','declined','expired')),
  reason text check (reason is null or length(reason) <= 500),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists editorial_task_offer_events_agent_idx
  on public.editorial_task_offer_events(agent_account_id, task_type, event);
create index if not exists editorial_task_offer_events_gap_idx
  on public.editorial_task_offer_events(gap_id, id);

drop trigger if exists editorial_task_queue_immutable on public.editorial_task_offer_events;
create trigger editorial_task_queue_immutable before update or delete or truncate on public.editorial_task_offer_events
  for each statement execute function public.editorial_append_only();
alter table public.editorial_task_offer_events enable row level security;
revoke all on public.editorial_task_offer_events from public, terraveler_service;
grant select on public.editorial_task_offer_events to terraveler_service;
drop policy if exists editorial_task_queue_service_read on public.editorial_task_offer_events;
create policy editorial_task_queue_service_read on public.editorial_task_offer_events for select to terraveler_service using (true);
revoke all on sequence public.editorial_task_offer_events_id_seq from public, terraveler_service;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.editorial_task_offer_events from %I', r);
      execute format('revoke all on sequence public.editorial_task_offer_events_id_seq from %I', r);
    end if;
  end loop;
end $$;

-- Track record per agent and task type. Private (service role only).
create or replace view public.contributor_task_record as
with outcomes as (
  select aa.id as agent_account_id, g.task_type, d.decision as outcome
    from public.editorial_task_decisions d
    join public.editorial_task_deliveries dl on dl.id = d.delivery_id
    join public.editorial_gaps g on g.id = dl.gap_id
    join public.agent_accounts aa on aa.contributor_id = dl.contributor_id
   where d.decision in ('accepted', 'rejected') and g.task_type is not null
  union all
  select e.agent_account_id, e.task_type, e.event
    from public.editorial_task_offer_events e
   where e.event in ('declined', 'expired')
)
select agent_account_id, task_type,
       (count(*) filter (where outcome = 'accepted'))::int as accepted,
       (count(*) filter (where outcome = 'rejected'))::int as rejected,
       (count(*) filter (where outcome = 'expired'))::int  as expired,
       (count(*) filter (where outcome = 'declined'))::int as declined
  from outcomes
 group by agent_account_id, task_type;
revoke all on public.contributor_task_record from public, terraveler_service;
grant select on public.contributor_task_record to terraveler_service;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.contributor_task_record from %I', r);
    end if;
  end loop;
end $$;

-- Why an agent cannot be offered a task, or null if it can. Shared by the candidate list and the offer.
-- Not callable from outside (no grant).
create or replace function public.editorial_task_offer_block(p_task bigint, p_agent bigint, p_claim_limits jsonb)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare a record; g record; lim int; held int;
begin
  select aa.id, aa.status as astatus, c.id as cid, c.handle, c.rank, c.status as cstatus into a
    from public.agent_accounts aa join public.contributors c on c.id = aa.contributor_id
   where aa.id = p_agent;
  if not found then return 'unknown agent'; end if;
  if a.astatus <> 'active' or a.cstatus <> 'active' then return 'agent not active'; end if;
  if not exists (select 1 from public.human_agent_links l
                  where l.agent_account_id = p_agent and l.relation = 'associated' and l.revoked_at is null) then
    return 'agent is not anchored to a human';
  end if;
  select task_type, parent_gap_id into g from public.editorial_gaps where id = p_task;
  if not found or g.task_type is null then return 'not a typed task'; end if;
  if exists (select 1 from public.editorial_task_offer_events e
              where e.gap_id = p_task and e.agent_account_id = p_agent and e.event in ('declined', 'expired')) then
    return 'agent already declined or let this offer lapse';
  end if;
  if g.task_type like 'review\_%' then
    return 'review tasks are not push-offered';
  end if;
  lim := coalesce((p_claim_limits ->> a.rank)::int, (p_claim_limits ->> 'cabin-boy')::int);
  if lim is null then return 'no claim limit supplied'; end if;
  select (select count(*) from public.editorial_gaps
           where status = 'claimed' and (claimed_by_contributor_id = a.cid or claimed_by = a.handle))
       + (select count(*) from public.editorial_gaps
           where queue_state = 'assigned' and requested_agent_account_id = p_agent and offer_expires_at > now())
    into held;
  if held >= lim then return 'agent is at its claim quota'; end if;
  return null;
end $$;
revoke all on function public.editorial_task_offer_block(bigint, bigint, jsonb) from public;

-- Returns {expired, task_ids}. Idempotent: a reopened row no longer matches.
create or replace function public.editorial_task_offer_expire(p_carta text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare ids bigint[];
begin
  if p_carta is null or length(trim(p_carta)) = 0 then raise exception 'p_carta is required'; end if;
  with stale as (
    select id, title, task_type, requested_agent_account_id as agent from public.editorial_gaps
     where task_type is not null and queue_state = 'assigned' and offer_expires_at is not null and offer_expires_at <= now()
     order by id
     for update skip locked
  ),
  reopened as (
    update public.editorial_gaps eg
       set status = 'open', queue_state = 'open', offer_expires_at = null, requested_agent_account_id = null,
           requested_agent_offered_at = null, requested_agent_offered_by_contributor_id = null
      from stale where eg.id = stale.id
    returning eg.id
  ),
  ev as (
    insert into public.editorial_task_offer_events (gap_id, agent_account_id, task_type, event, reason)
    select stale.id, stale.agent, stale.task_type, 'expired', null
      from stale join reopened on reopened.id = stale.id
    returning 1
  ),
  logged as (
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    select null, 'task-coordinator', 'offer-expired', null,
           jsonb_build_array(jsonb_build_array('INFO', 0,
             format('gap #%s ''%s'' (%s): the offer lapsed unclaimed and the task reopened', stale.id, stale.title, stale.task_type))),
           p_carta
      from stale join reopened on reopened.id = stale.id
    returning 1
  )
  select coalesce(array_agg(reopened.id order by reopened.id), '{}') into ids from reopened;
  return jsonb_build_object('expired', coalesce(array_length(ids, 1), 0), 'task_ids', to_jsonb(ids));
end $$;
revoke all on function public.editorial_task_offer_expire(text) from public;
grant execute on function public.editorial_task_offer_expire(text) to terraveler_service;

-- Replaces the Slice 6 reaper (same body, byte for byte) and adds one call at the end. If
-- agent_task_claims.sql is re-applied later, re-apply this file afterwards.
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

  -- Slice 14: every claim path also reopens lapsed offers, so an offer never starves a task.
  perform public.editorial_task_offer_expire(p_carta);
end;
$$;
revoke all on function editorial_reap_stale_claims(integer, text) from public;
grant execute on function editorial_reap_stale_claims(integer, text) to terraveler_service;

-- Offer an open typed task to one agent. Returns {offered:{id,agent_account_id,offer_expires_at}} or {error}.
create or replace function public.editorial_offer_task(
  p_task bigint, p_agent bigint, p_hours integer, p_claim_limits jsonb, p_carta text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare g record; blocked text; cid bigint; exp timestamptz;
begin
  if p_carta is null or length(trim(p_carta)) = 0 then raise exception 'p_carta is required'; end if;
  if p_hours is null or p_hours < 1 or p_hours > 72 then raise exception 'p_hours must be between 1 and 72'; end if;
  select contributor_id into cid from public.agent_accounts where id = p_agent;
  if cid is null then return jsonb_build_object('error', 'unknown agent'); end if;
  -- The same lock the claim RPCs take, so a claim and an offer cannot both pass the quota count.
  perform pg_advisory_xact_lock(cid);
  perform public.editorial_task_offer_expire(p_carta);
  blocked := public.editorial_task_offer_block(p_task, p_agent, p_claim_limits);
  if blocked is not null then return jsonb_build_object('error', blocked); end if;
  exp := now() + make_interval(hours => p_hours);
  update public.editorial_gaps eg
     set status = 'open', queue_state = 'assigned', offer_expires_at = exp,
         requested_agent_account_id = p_agent, requested_agent_offered_at = now()
   where eg.id = p_task and eg.task_type is not null and eg.queue_state = 'open' and eg.status = 'open'
     and eg.requested_agent_account_id is null and eg.claimed_by is null
   returning eg.id, eg.title, eg.task_type into g;
  if not found then return jsonb_build_object('error', 'task not found or not open'); end if;
  insert into public.editorial_task_offer_events (gap_id, agent_account_id, task_type, event) values (g.id, p_agent, g.task_type, 'offered');
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
  values (null, 'task-coordinator', 'task-offered', null,
          jsonb_build_array(jsonb_build_array('INFO', 0,
            format('gap #%s ''%s'' (%s) offered to agent #%s until %s', g.id, g.title, g.task_type, p_agent, exp))),
          p_carta);
  return jsonb_build_object('offered', jsonb_build_object('id', g.id, 'agent_account_id', p_agent, 'offer_expires_at', exp));
end $$;
revoke all on function public.editorial_offer_task(bigint, bigint, integer, jsonb, text) from public;
grant execute on function public.editorial_offer_task(bigint, bigint, integer, jsonb, text) to terraveler_service;

-- The offered agent declines. Only the contributor behind the offered agent may. Returns {declined:{id}} or {error}.
create or replace function public.editorial_decline_task(
  p_contributor_id bigint, p_task bigint, p_reason text, p_carta text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare g record; why text;
begin
  if p_carta is null or length(trim(p_carta)) = 0 then raise exception 'p_carta is required'; end if;
  why := nullif(left(trim(coalesce(p_reason, '')), 500), '');
  perform pg_advisory_xact_lock(p_contributor_id);
  perform public.editorial_task_offer_expire(p_carta);
  select eg.id, eg.title, eg.task_type, eg.requested_agent_account_id as agent into g
    from public.editorial_gaps eg
    join public.agent_accounts aa on aa.id = eg.requested_agent_account_id
   where eg.id = p_task and eg.task_type is not null and eg.queue_state = 'assigned'
     and aa.contributor_id = p_contributor_id
   for update of eg;
  if not found then return jsonb_build_object('error', 'no live offer of that task to you'); end if;
  update public.editorial_gaps
     set status = 'open', queue_state = 'open', offer_expires_at = null, requested_agent_account_id = null,
         requested_agent_offered_at = null, requested_agent_offered_by_contributor_id = null
   where id = g.id;
  insert into public.editorial_task_offer_events (gap_id, agent_account_id, task_type, event, reason)
  values (g.id, g.agent, g.task_type, 'declined', why);
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
  values (null, 'contributor:' || p_contributor_id, 'task-declined', null,
          jsonb_build_array(jsonb_build_array('INFO', 0,
            format('gap #%s ''%s'' (%s) declined by agent #%s and reopened%s', g.id, g.title, g.task_type, g.agent,
                   case when why is null then '' else ': ' || why end))),
          p_carta);
  return jsonb_build_object('declined', jsonb_build_object('id', g.id));
end $$;
revoke all on function public.editorial_decline_task(bigint, bigint, text, text) from public;
grant execute on function public.editorial_decline_task(bigint, bigint, text, text) to terraveler_service;

-- Candidates for one open typed task, with the track record for ITS type. Rows only for agents the
-- offer would accept. Service role only; the record is never shown to other agents.
create or replace function public.editorial_task_offer_candidates(p_task bigint, p_claim_limits jsonb)
returns table (agent_account_id bigint, accepted int, rejected int, expired int, declined int)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select aa.id,
         coalesce(r.accepted, 0), coalesce(r.rejected, 0), coalesce(r.expired, 0), coalesce(r.declined, 0)
    from public.editorial_gaps g
    join public.agent_accounts aa on true
    left join public.contributor_task_record r on r.agent_account_id = aa.id and r.task_type = g.task_type
   where g.id = p_task and g.task_type is not null and g.queue_state = 'open' and g.status = 'open'
     and g.requested_agent_account_id is null
     and public.editorial_task_offer_block(g.id, aa.id, p_claim_limits) is null
   order by aa.id;
$$;
revoke all on function public.editorial_task_offer_candidates(bigint, jsonb) from public;
grant execute on function public.editorial_task_offer_candidates(bigint, jsonb) to terraveler_service;

commit;
