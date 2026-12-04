-- One task queue for internal and external agents (docs/AGENT_TASK_QUEUE.md §3, §4, §8; Slice 9).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql (slice 5) and agent_task_claims.sql (slice 6) and
-- editorial_mcp_plans.sql. The operator applies it; no repo tooling does. Re-runnable.
--
-- Adds:
--   1. editorial_consultation_owners (append-only): which contributor made which
--      fetch_source_text consultation. editorial_mcp_consultations has no owner column,
--      and deliver_task must only ever check a claimant against the claimant's OWN
--      receipts (lib/taskDelivery.ts, contract 1). Written by the MCP route when a
--      receipt is recorded for an authenticated caller; a receipt with no owner row is
--      nobody's and can never back a delivery.
--   2. editorial_record_delivery(): records one delivery and its check result, and moves
--      the task. SECURITY DEFINER with a pinned search_path. Every input that matters
--      (evidence, check result) is computed by the server from the receipts; the agent's own
--      text never reaches this function.
--
-- State moves (§4). Nothing here ever sets queue_state='accepted': acceptance belongs to the
-- review decision (slice 10), and no type in §3.2 is accepted mechanically.
--   check fails         -> recorded; the task stays claimed; the third failure per claim
--                          expires the claim (reopens the task, audited, no rank penalty)
--   check passes, span  -> in_review (held). Evidence flagged injection_flag=true is routed
--                          to a human instead: queue_state 'delivered' (held), never in_review.
--   check passes, a source proposal as evidence -> REFUSED (raises before anything is recorded). A proposal
--                          was once a find_source delivery that parked the task until a human approved it, with
--                          no span and no review; item receipts made that obsolete (PR #187). The column
--                          source_proposal_id and the state value stay so old rows read; nothing writes them.
begin;

-- Preflight. PL/pgSQL bodies are not checked at create time: fail the whole transaction now
-- rather than break deliveries at run time.
do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','queue_state','claim_expires_at','accepted_delivery_id']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or to_regclass('public.editorial_task_deliveries') is null
     or to_regclass('public.editorial_task_decisions') is null
     or to_regclass('public.editorial_mcp_consultations') is null
     or to_regprocedure('public.editorial_task_lease_hours(text)') is null
     or to_regprocedure('public.editorial_append_only()') is null
     or to_regprocedure('public.mcp_contributor(bigint)') is null
     or not exists (select 1 from pg_constraint
                     where conname = 'editorial_gaps_typed_status_map'
                       and conrelid = 'public.editorial_gaps'::regclass) then
    raise exception 'agent_task_delivery.sql requires agent_task_queue.sql (slice 5), agent_task_claims.sql (slice 6) and editorial_mcp_plans.sql to be applied first (missing: %)',
      coalesce(missing, 'a slice 5/6 table, function or constraint');
  end if;
end $$;

-- 1. Consultation owners (append-only; service SELECT only; written through the RPC below).
create table if not exists public.editorial_consultation_owners (
  consultation_id uuid primary key references public.editorial_mcp_consultations(id),
  contributor_id bigint not null references contributors(id),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists editorial_consultation_owners_contributor_idx
  on public.editorial_consultation_owners(contributor_id, created_at);
drop trigger if exists editorial_task_queue_immutable on public.editorial_consultation_owners;
create trigger editorial_task_queue_immutable before update or delete or truncate on public.editorial_consultation_owners
  for each statement execute function public.editorial_append_only();
alter table public.editorial_consultation_owners enable row level security;
revoke all on public.editorial_consultation_owners from public, terraveler_service;
grant select on public.editorial_consultation_owners to terraveler_service;
drop policy if exists editorial_task_queue_service_read on public.editorial_consultation_owners;
create policy editorial_task_queue_service_read on public.editorial_consultation_owners
  for select to terraveler_service using (true);
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.editorial_consultation_owners from %I', r);
    end if;
  end loop;
end $$;

create or replace function public.editorial_record_consultation_owner(p_consultation_id uuid, p_contributor_id bigint)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if p_consultation_id is null or p_contributor_id is null
     or not exists (select 1 from public.editorial_mcp_consultations where id = p_consultation_id and tool = 'fetch_source_text')
     or not exists (select 1 from public.contributors where id = p_contributor_id) then
    return jsonb_build_object('error', 'unknown consultation or contributor.');
  end if;
  insert into public.editorial_consultation_owners(consultation_id, contributor_id)
       values (p_consultation_id, p_contributor_id)
  on conflict (consultation_id) do nothing;
  return jsonb_build_object('owner', (select contributor_id from public.editorial_consultation_owners where consultation_id = p_consultation_id) = p_contributor_id);
end;
$$;
revoke all on function public.editorial_record_consultation_owner(uuid, bigint) from public;
grant execute on function public.editorial_record_consultation_owner(uuid, bigint) to terraveler_service;

-- 2. The failure cap per claim. MUST match TASK_DELIVERY_FAILURE_CAP in lib/agentCapabilities.ts
-- (test/agent-task-delivery-sql.test.mjs asserts the parity).
create or replace function public.editorial_task_failure_cap()
returns int language sql immutable as $$ select 3 $$;
revoke all on function public.editorial_task_failure_cap() from public;
grant execute on function public.editorial_task_failure_cap() to terraveler_service;

-- 3. Record one delivery.
--   p_quota: {rank: deliveries_per_day}, from TASK_QUOTA (the caller owns the numbers, as it does
--   for the claim limits). A failed delivery counts against the quota, never against rank.
--   p_evidence: {"items":[...]} copied by the server from the receipts (lib/taskDelivery.ts);
--   p_check_result: every finding. Neither is ever agent-typed.
create or replace function public.editorial_record_delivery(
  p_contributor_id bigint, p_gap_id bigint, p_request_id text,
  p_evidence jsonb, p_check_passed boolean, p_check_result jsonb, p_check_version text,
  p_mcp_consultation_ids uuid[], p_source_proposal_id bigint, p_declared_model text,
  p_quota jsonb, p_carta text
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  a record; g record; d public.editorial_task_deliveries; prior public.editorial_task_deliveries;
  cap int := public.editorial_task_failure_cap();
  lim int; used int; failures int; flagged boolean; new_state text; new_status text; nxt text; agent bigint;
begin
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9_-]{16,100}$' then
    return jsonb_build_object('error', 'request_id must be 16 to 100 characters of letters, digits, _ or -.');
  end if;
  if p_evidence is null or jsonb_typeof(p_evidence) <> 'object'
     or p_check_result is null or p_check_passed is null or coalesce(p_check_version, '') = '' then
    return jsonb_build_object('error', 'invalid delivery record.');
  end if;

  -- A source proposal is not evidence. Refused before anything is written, so it cannot burn one of the
  -- claim's failed deliveries or move the task.
  if p_source_proposal_id is not null
     or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_evidence -> 'items') = 'array' then p_evidence -> 'items' else '[]'::jsonb end) e
                 where e ->> 'kind' = 'proposal') then
    raise exception 'a source proposal is not a delivery: deliver a span from a fetch_source_text receipt';
  end if;

  select * into a from mcp_contributor(p_contributor_id);
  if a.err is not null then return jsonb_build_object('error', a.err); end if;

  -- Retries first: the same request_id replays the stored result, whatever today's state is.
  perform pg_advisory_xact_lock(hashtextextended('task-delivery-request:' || p_request_id, 0));
  select * into prior from public.editorial_task_deliveries where request_id = p_request_id;
  if found then
    if prior.contributor_id is distinct from a.id or prior.gap_id is distinct from p_gap_id then
      return jsonb_build_object('error', 'request_id was already used for a different delivery.');
    end if;
    select * into g from editorial_gaps where id = prior.gap_id;
    select count(*) into failures from public.editorial_task_deliveries
     where gap_id = prior.gap_id and contributor_id = prior.contributor_id and check_passed = false
       and created_at >= coalesce(g.claimed_at, prior.created_at);
    return jsonb_build_object('delivery_id', prior.id, 'check_passed', prior.check_passed,
      'queue_state', g.queue_state, 'replayed', true,
      'failures_remaining', case when prior.check_passed then null else greatest(cap - failures, 0) end);
  end if;

  perform pg_advisory_xact_lock(a.id);
  select id, task_type, queue_state, status, claimed_by_contributor_id, claimed_at, claim_expires_at, title into g
    from editorial_gaps where id = p_gap_id for update;
  if not found or g.task_type is null then return jsonb_build_object('error', 'task not found.'); end if;
  -- Only the current lease holder may deliver.
  -- 'fallback' keeps the claimant and the lease (an external delivery is still accepted after the sweep).
  if g.queue_state not in ('claimed','fallback') or g.claimed_by_contributor_id is distinct from a.id then
    return jsonb_build_object('error', 'You do not hold the claim on this task.');
  end if;
  if coalesce(g.claim_expires_at, g.claimed_at + make_interval(hours => coalesce(public.editorial_task_lease_hours(g.task_type), 24)), '-infinity'::timestamptz) < now() then
    return jsonb_build_object('error', 'Your lease on this task has expired; claim it again.');
  end if;

  select count(*) into failures from public.editorial_task_deliveries
   where gap_id = g.id and contributor_id = a.id and check_passed = false and created_at >= g.claimed_at;
  if failures >= cap then
    return jsonb_build_object('error', format('This claim has used its %s failed deliveries.', cap));
  end if;

  -- Quota: every recorded delivery in the last 24 hours, failed or not.
  lim := coalesce((p_quota ->> a.rank)::int, (p_quota ->> 'cabin-boy')::int);
  select count(*) into used from public.editorial_task_deliveries
   where contributor_id = a.id and created_at > now() - interval '24 hours';
  if lim is not null and used >= lim then
    return jsonb_build_object('error', format('Daily delivery limit reached: %s of %s for rank ''%s''.', used, lim, a.rank));
  end if;

  select id into agent from agent_accounts where contributor_id = a.id;
  insert into public.editorial_task_deliveries(gap_id, contributor_id, agent_account_id, declared_model, evidence,
      mcp_consultation_ids, source_proposal_id, check_version, check_passed, check_result, request_id)
    values (g.id, a.id, agent, nullif(left(coalesce(p_declared_model, ''), 80), ''), p_evidence,
      coalesce(p_mcp_consultation_ids, '{}'), p_source_proposal_id, p_check_version, p_check_passed, p_check_result, p_request_id)
    returning * into d;

  if not p_check_passed then
    failures := failures + 1;
    insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'contributor:' || a.handle, 'task-delivery-failed', null,
        jsonb_build_array(jsonb_build_array('INFO', 0,
          format('task #%s delivery #%s failed its mechanical check (%s of %s failures this claim)', g.id, d.id, failures, cap))), p_carta);
    if failures >= cap then
      -- The claim ends here: reopen. Not 'claim-abandoned', so it is not read as abandonment by standing.
      update editorial_gaps set status = 'open', queue_state = 'open', claim_expires_at = null,
             requested_agent_account_id = null, claimed_by = null, claimed_by_contributor_id = null, claimed_at = null
       where id = g.id;
      insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
        values (null, 'contributor:' || a.handle, 'task-failure-cap', null,
          jsonb_build_array(jsonb_build_array('INFO', 0,
            format('task #%s reopened: %s failed deliveries on one claim', g.id, cap))), p_carta);
      return jsonb_build_object('delivery_id', d.id, 'check_passed', false, 'queue_state', 'open', 'replayed', false,
        'failures_remaining', 0, 'claim_ended', true);
    end if;
    return jsonb_build_object('delivery_id', d.id, 'check_passed', false, 'queue_state', g.queue_state, 'replayed', false,
      'failures_remaining', cap - failures);
  end if;

  -- A passed check must carry server evidence.
  if jsonb_typeof(p_evidence -> 'items') is distinct from 'array' or jsonb_array_length(p_evidence -> 'items') = 0 then
    raise exception 'a passed delivery needs evidence items';
  end if;
  flagged := exists (select 1 from jsonb_array_elements(p_evidence -> 'items') e where (e ->> 'injection_flag') = 'true');

  if flagged then
    -- Source text that matches an injection pattern is never auto-routed to review: a human looks first.
    new_state := 'delivered'; new_status := 'held';
    nxt := 'The span matched an injection pattern. A human reviews this delivery first.';
  else
    new_state := 'in_review'; new_status := 'held';
    nxt := 'Awaiting review by the crew. Nothing is accepted until a reviewer supports the span.';
  end if;

  update editorial_gaps set status = new_status, queue_state = new_state, claim_expires_at = null where id = g.id;
  insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'contributor:' || a.handle, 'task-delivered', null,
      jsonb_build_array(jsonb_build_array('INFO', 0,
        format('task #%s delivery #%s passed its mechanical check; state %s%s', g.id, d.id, new_state,
               case when flagged then ' (routed to a human: injection pattern in source text)' else '' end))), p_carta);

  return jsonb_build_object('delivery_id', d.id, 'check_passed', true, 'queue_state', new_state, 'replayed', false,
    'routed_to_human', flagged, 'next_action', nxt);
end;
$$;
revoke all on function public.editorial_record_delivery(bigint, bigint, text, jsonb, boolean, jsonb, text, uuid[], bigint, text, jsonb, text) from public;
grant execute on function public.editorial_record_delivery(bigint, bigint, text, jsonb, boolean, jsonb, text, uuid[], bigint, text, jsonb, text) to terraveler_service;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function public.editorial_record_delivery(bigint, bigint, text, jsonb, boolean, jsonb, text, uuid[], bigint, text, jsonb, text) from %I', r);
      execute format('revoke all on function public.editorial_record_consultation_owner(uuid, bigint) from %I', r);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
