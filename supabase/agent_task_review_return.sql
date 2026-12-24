-- An unverifiable review returns the task to its producer (docs/AGENT_TASK_QUEUE.md, "Amendment, December 2026:
-- returned for correction"). Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql, agent_task_claims.sql, agent_task_assign.sql, agent_task_delivery.sql,
-- agent_task_review.sql, agent_task_review_crew_only.sql and agent_task_find_image.sql. The operator applies it; no
-- repo tooling does. Re-runnable. It replaces four functions defined earlier, so if any of these is ever re-applied,
-- re-apply THIS file afterwards:
--   agent_task_find_image.sql (or agent_task_review.sql) -> editorial_open_review_task, editorial_record_review
--   agent_task_assign.sql (or agent_task_claims.sql)     -> editorial_reap_stale_claims
--   agent_task_delivery.sql                              -> editorial_record_delivery
--
-- Why. Review is the crew's work, and production has ONE crew reviewer. An `unverifiable` verdict used to open a
-- further review round of the same delivery: the same reviewer, the same model, the same metadata, three times,
-- and meanwhile the task sat held under its producer with nobody asked to fix anything. The Editor-in-chief's
-- ruling (2026-12-09): ask the agent that made the delivery to correct it and deliver again.
--
-- What it does:
--   1. editorial_record_review, `unverifiable`: instead of another review round, the task goes BACK TO ITS PRODUCER
--      (editorial_return_to_producer): claimed again by the same contributor with a fresh lease of the task type's
--      own length, `returned_at` / `return_reason_code` set on the task, a `returned` decision on the delivery
--      (reason_code is the reviewer's closed code, reason a fixed server sentence: no model text), one
--      `task-returned` audit row. The producer's next deliver_task is an ordinary delivery: mechanical check, a new
--      delivery row, a new review task targeting the NEW delivery. `supported` and `contradicted` are unchanged.
--   2. Bounded: at most editorial_task_return_cap() (2) returns per task. The next unverifiable verdict, a producer
--      who is no longer active, a returned task whose lease lapses without a new delivery, or a returned claim that
--      uses up its failed deliveries (editorial_record_delivery), routes the task to the Desk (status 'held',
--      queue_state 'delivered', one `review-needs-desk` audit row), the existing pattern. A returned task never
--      goes back to the open queue: the typed reaper leaves it to the lapsed-returns step.
--   3. A review task nobody eligible can serve never hangs: editorial_open_review_task routes the delivery to the Desk
--      when no active crew reviewer passes editorial_review_refusal for it, and when the delivery has used its three
--      review rounds (counted per DELIVERY: a corrected delivery gets its own review; before, a capped open left the
--      delivery in_review with no review task at all). A review the crew reviewer cannot complete for reasons
--      outside the delivery (a source read or model call that fails) is not charged to the producer:
--      editorial_review_infra_failure counts it on the review task, and after editorial_review_infra_failure_cap()
--      such failures the review task closes and the delivery goes to the Desk.
--   4. Orphans end: a review task whose target was superseded by a newer delivery, or whose task is no longer in
--      review, is closed (queue_state 'rejected', status 'done': "closed" in the Chartroom view) with a
--      `review-task-closed` audit row, by the return itself, by the next open, by editorial_record_review and by the
--      sweep. A review of a superseded delivery can no longer accept it.
--   5. editorial_review_queue_sweep(carta): lapsed returns and unservable or orphaned review tasks, for the crew
--      runner to call each pass. The claim reaper runs the lapsed-returns step first, so a lapsed return goes to the
--      Desk, never back to the open queue.
-- Unchanged: the independence rule, the receipt gate, the image rules, quota, the failure cap and request_id replay
-- of both RPCs, the injection routing, and every accepted path (so the enrichment bridge, which acts only on a
-- delivery whose newest decision is `accepted`, is untouched: a returned delivery is never accepted afterwards).
begin;

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','queue_state','claim_expires_at','offer_expires_at','requested_agent_account_id','parent_gap_id','contract','claimed_by_contributor_id']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or to_regclass('public.editorial_task_deliveries') is null
     or to_regclass('public.editorial_task_decisions') is null
     or to_regclass('public.editorial_crew_reviewers') is null
     or to_regprocedure('public.editorial_task_lease_hours(text)') is null
     or to_regprocedure('public.editorial_task_failure_cap()') is null
     or to_regprocedure('public.editorial_task_offer_expire(text)') is null
     or to_regprocedure('public.editorial_review_refusal(bigint,bigint)') is null
     or to_regprocedure('public.editorial_crew_reviewer_model(bigint)') is null
     or to_regprocedure('public.editorial_contributor_anchored(bigint)') is null
     or to_regprocedure('public.editorial_norm_url(text)') is null
     or to_regprocedure('public.editorial_record_delivery(bigint,bigint,text,jsonb,boolean,jsonb,text,uuid[],bigint,text,jsonb,text)') is null
     or to_regprocedure('public.editorial_record_review(bigint,bigint,text,text,jsonb,boolean,jsonb,text,uuid[],text,text,text,uuid,jsonb,text)') is null
     or to_regprocedure('public.editorial_supply_find_image_tasks(bigint,text,integer,jsonb,text)') is null then
    raise exception 'agent_task_review_return.sql requires agent_task_queue.sql, agent_task_claims.sql, agent_task_assign.sql, agent_task_delivery.sql, agent_task_review.sql, agent_task_review_crew_only.sql and agent_task_find_image.sql to be applied first (missing: %)',
      coalesce(missing, 'a table or function');
  end if;
end $$;

-- 1. Where a return is written.
alter table public.editorial_gaps
  add column if not exists returned_at timestamptz,
  add column if not exists return_reason_code text;
-- Review passes the crew reviewer could not complete for reasons outside the delivery (section 4b).
alter table public.editorial_gaps add column if not exists review_infra_failures int not null default 0;
alter table public.editorial_gaps drop constraint if exists editorial_gaps_return_reason_code_check;
alter table public.editorial_gaps add constraint editorial_gaps_return_reason_code_check
  check (return_reason_code is null or return_reason_code ~ '^[a-z_]{3,40}$');

-- The decision vocabulary gains 'returned'. The table is append-only (statement trigger on update/delete/truncate);
-- adding a column and widening a CHECK touch no row.
alter table public.editorial_task_decisions add column if not exists reason_code text;
alter table public.editorial_task_decisions drop constraint if exists editorial_task_decisions_reason_code_check;
alter table public.editorial_task_decisions add constraint editorial_task_decisions_reason_code_check
  check (reason_code is null or reason_code ~ '^[a-z_]{3,40}$');
alter table public.editorial_task_decisions drop constraint if exists editorial_task_decisions_decision_check;
alter table public.editorial_task_decisions add constraint editorial_task_decisions_decision_check
  check (decision in ('accepted','rejected','awaiting_source_approval','superseded','returned'));

-- Returns per task before the Desk decides. MUST match TASK_RETURN_CAP in lib/agentCapabilities.ts
-- (test/agent-task-review-return-sql.test.mjs asserts the parity). This is the task-level bound: each delivery gets
-- its own review (editorial_open_review_task counts rounds per delivery), so a task sees at most cap + 1 reviewed
-- deliveries before the Desk decides.
create or replace function public.editorial_task_return_cap()
returns int language sql immutable as $$ select 2 $$;
revoke all on function public.editorial_task_return_cap() from public;
grant execute on function public.editorial_task_return_cap() to terraveler_service;

-- Is there an active crew reviewer the independence rule lets review this delivery? (Review is crew-only:
-- agent_task_review_crew_only.sql, so the crew table is the whole candidate set.)
create or replace function public.editorial_review_servable(p_target_delivery_id bigint)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (select 1 from public.editorial_crew_reviewers r
                   join public.contributors c on c.id = r.contributor_id and c.status = 'active'
                  where r.active and public.editorial_review_refusal(r.contributor_id, p_target_delivery_id) is null)
$$;
revoke all on function public.editorial_review_servable(bigint) from public;
grant execute on function public.editorial_review_servable(bigint) to terraveler_service;

-- Closes the outstanding review tasks of a task (all of them, or those not targeting p_keep_delivery_id) and audits
-- each. Returns the closed ids. p_include_claimed=false leaves a review in flight to its own reviewer.
create or replace function public.editorial_close_review_tasks(p_gap_id bigint, p_keep_delivery_id bigint, p_include_claimed boolean, p_why text, p_carta text)
returns bigint[]
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare ids bigint[];
begin
  with c as (
    update public.editorial_gaps set status = 'done', queue_state = 'rejected', claim_expires_at = null
     where parent_gap_id = p_gap_id and task_type = 'review_evidence'
       and queue_state in ('open', 'assigned', 'expired', 'claimed')
       and (p_include_claimed or queue_state <> 'claimed')
       and (p_keep_delivery_id is null or contract ->> 'target_delivery_id' is distinct from p_keep_delivery_id::text)
    returning id, contract ->> 'target_delivery_id' as target
  ), logged as (
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    select null, 'review-queue', 'review-task-closed', null,
           jsonb_build_array(jsonb_build_array('INFO', 0, format('review task #%s (delivery #%s) closed without a review: %s', c.id, c.target, p_why))), p_carta
      from c
    returning 1
  )
  select coalesce(array_agg(id order by id), '{}') into ids from c;
  return ids;
end;
$$;
revoke all on function public.editorial_close_review_tasks(bigint, bigint, boolean, text, text) from public;

-- Routes a task to the Desk (the existing pattern) with one review-needs-desk row. Locks the task and moves it only
-- from a state the review flow owns: 'in_review', or a claim that is the current return (claimed_at <= returned_at).
-- Anything else (accepted, rejected, already at the Desk, reopened, claimed afresh) is left alone and false returned,
-- so a caller working from a stale read can never pull a ruled or re-claimed task to the Desk.
drop function if exists public.editorial_route_task_to_desk(bigint, text, text);
create function public.editorial_route_task_to_desk(p_gap_id bigint, p_why text, p_carta text)
returns boolean
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare s record;
begin
  select queue_state, claimed_at, returned_at into s from public.editorial_gaps where id = p_gap_id for update;
  if not found or not (s.queue_state = 'in_review'
                       or (s.queue_state in ('claimed', 'fallback') and s.returned_at is not null
                           and s.claimed_at is not null and s.claimed_at <= s.returned_at)) then
    return false;
  end if;
  update public.editorial_gaps set status = 'held', queue_state = 'delivered', claim_expires_at = null where id = p_gap_id;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'review-queue', 'review-needs-desk', null, jsonb_build_array(jsonb_build_array('INFO', 0, p_why)), p_carta);
  return true;
end;
$$;
revoke all on function public.editorial_route_task_to_desk(bigint, text, text) from public;

-- 2. The return. Called by editorial_record_review (and by the operator's one-off ops script) with the delivery the
-- crew could not verify, the review delivery that said so, and the reviewer's closed reason code.
create or replace function public.editorial_return_to_producer(
  p_target_delivery_id bigint, p_review_delivery_id bigint, p_reason_code text, p_actor text, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  t public.editorial_task_deliveries; tg record; prod record; used int; cap int := public.editorial_task_return_cap();
  code text; lease int; expires timestamptz;
begin
  code := case when p_reason_code ~ '^[a-z_]{3,40}$' then p_reason_code else 'unspecified' end;
  select * into t from public.editorial_task_deliveries where id = p_target_delivery_id;
  if not found or not t.check_passed then return jsonb_build_object('error', 'target delivery not found or not mechanically passed.'); end if;
  select id, task_type, queue_state into tg from public.editorial_gaps where id = t.gap_id for update;
  if tg.queue_state is distinct from 'in_review' then return jsonb_build_object('error', 'target is not awaiting review.'); end if;
  if exists (select 1 from public.editorial_task_deliveries where gap_id = tg.id and id > t.id and check_passed) then
    return jsonb_build_object('error', 'a newer delivery replaced the target.');
  end if;
  -- No review of this task is outstanding any more: the producer's next delivery gets its own.
  perform public.editorial_close_review_tasks(tg.id, null, true, format('delivery #%s went back to its producer', t.id), p_carta);

  select count(*) into used from public.editorial_task_decisions dc
    join public.editorial_task_deliveries dl on dl.id = dc.delivery_id
   where dl.gap_id = tg.id and dc.decision = 'returned';
  select id, handle, status into prod from public.contributors where id = t.contributor_id;
  if used >= cap or prod.status is distinct from 'active' then
    perform public.editorial_route_task_to_desk(tg.id,
      format('delivery #%s: the crew could not verify it (reason %s) and %s; the Desk (a human) decides', t.id, code,
             case when used >= cap then format('the task was already returned %s time(s) for correction', used)
                  else 'its producer is no longer active' end), p_carta);
    return jsonb_build_object('returned', false, 'routed_to_desk', true, 'task_id', tg.id, 'reason_code', code, 'returns_used', used);
  end if;

  insert into public.editorial_task_decisions(delivery_id, decision, actor, review_delivery_id, reason, reason_code)
    values (t.id, 'returned', p_actor, p_review_delivery_id,
            format('Returned to its producer for correction: the crew review could not verify it (reason %s). Return %s of %s.', code, used + 1, cap),
            code);
  lease := coalesce(public.editorial_task_lease_hours(tg.task_type), 24);
  update public.editorial_gaps
     set status = 'claimed', queue_state = 'claimed', claimed_by = prod.handle, claimed_by_contributor_id = prod.id,
         claimed_at = now(), claim_expires_at = now() + make_interval(hours => lease),
         offer_expires_at = null, requested_agent_account_id = null,
         returned_at = now(), return_reason_code = code
   where id = tg.id
   returning claim_expires_at into expires;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'review-queue', 'task-returned', null,
      jsonb_build_array(
        jsonb_build_array('INFO', 0, format('task #%s returned to contributor #%s for correction: delivery #%s could not be verified (reason %s; return %s of %s; %s-hour lease)',
                                            tg.id, prod.id, t.id, code, used + 1, cap, lease)),
        jsonb_build_array('RETURNED_TO', 0, prod.id::text),
        jsonb_build_array('DELIVERY', 0, t.id::text),
        jsonb_build_array('REASON_CODE', 0, code)), p_carta);
  return jsonb_build_object('returned', true, 'task_id', tg.id, 'contributor_id', prod.id, 'reason_code', code,
    'returns_used', used + 1, 'returns_left', cap - used - 1, 'lease_expires_at', expires);
end;
$$;
revoke all on function public.editorial_return_to_producer(bigint, bigint, text, text, text) from public;

-- 3. A returned task whose lease lapsed with no new delivery goes to the Desk. A return is current while the claim
-- is the one the return made (claimed_at <= returned_at); a later claim by anyone else is an ordinary claim.
create or replace function public.editorial_route_lapsed_returns(p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare ids bigint[];
begin
  with stale as (
    select id from public.editorial_gaps
     where task_type is not null and queue_state in ('claimed', 'fallback')
       and returned_at is not null and claimed_at is not null and claimed_at <= returned_at
       and coalesce(claim_expires_at, '-infinity'::timestamptz) < now()
     order by id
     for update skip locked
  ), moved as (
    update public.editorial_gaps eg set status = 'held', queue_state = 'delivered', claim_expires_at = null
      from stale where eg.id = stale.id
    returning eg.id, eg.claimed_by_contributor_id
  ), logged as (
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    select null, 'review-queue', 'review-needs-desk', null,
           jsonb_build_array(jsonb_build_array('INFO', 0,
             format('task #%s: returned to contributor #%s for correction, the lease lapsed without a new delivery; the Desk (a human) decides on delivery #%s',
                    moved.id, coalesce(moved.claimed_by_contributor_id::text, '?'),
                    coalesce((select max(d.id)::text from public.editorial_task_deliveries d where d.gap_id = moved.id and d.check_passed), '?')))),
           p_carta
      from moved
    returning 1
  )
  select coalesce(array_agg(id order by id), '{}') into ids from moved;
  return jsonb_build_object('routed', coalesce(array_length(ids, 1), 0), 'task_ids', to_jsonb(ids));
end;
$$;
revoke all on function public.editorial_route_lapsed_returns(text) from public;
grant execute on function public.editorial_route_lapsed_returns(text) to terraveler_service;

-- 4. The sweep the crew runner calls before each pass. Returns {lapsed_returns, unservable, orphaned}.
create or replace function public.editorial_review_queue_sweep(p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare r record; lapsed jsonb; unservable int := 0; orphaned int := 0; gap_state text;
begin
  if p_carta is null or length(trim(p_carta)) = 0 then raise exception 'p_carta is required'; end if;
  lapsed := public.editorial_route_lapsed_returns(p_carta);
  for r in
    select rv.id, d.id as target_id, d.gap_id
      from public.editorial_gaps rv
      join public.editorial_task_deliveries d
        on d.id = case when (rv.contract ->> 'target_delivery_id') ~ '^[0-9]{1,18}$' then (rv.contract ->> 'target_delivery_id')::bigint end
     where rv.task_type = 'review_evidence' and rv.queue_state in ('open', 'assigned', 'expired')
     order by rv.id
     for update of rv skip locked
  loop
    -- The parent's state is read under its own lock (a delivery or a review may be moving it): busy, skip it this pass.
    select queue_state into gap_state from public.editorial_gaps where id = r.gap_id for update skip locked;
    if not found then continue; end if;
    if gap_state is distinct from 'in_review'
       or exists (select 1 from public.editorial_task_deliveries where gap_id = r.gap_id and id > r.target_id and check_passed) then
      update public.editorial_gaps set status = 'done', queue_state = 'rejected', claim_expires_at = null where id = r.id;
      insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
        values (null, 'review-queue', 'review-task-closed', null,
          jsonb_build_array(jsonb_build_array('INFO', 0, format('review task #%s (delivery #%s) closed without a review: its task is no longer waiting for this delivery''s review', r.id, r.target_id))), p_carta);
      orphaned := orphaned + 1;
    elsif not public.editorial_review_servable(r.target_id) then
      update public.editorial_gaps set status = 'done', queue_state = 'rejected', claim_expires_at = null where id = r.id;
      insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
        values (null, 'review-queue', 'review-task-closed', null,
          jsonb_build_array(jsonb_build_array('INFO', 0, format('review task #%s (delivery #%s) closed without a review: no eligible reviewer', r.id, r.target_id))), p_carta);
      perform public.editorial_route_task_to_desk(r.gap_id,
        format('delivery #%s: no active crew reviewer may review it; the Desk (a human) decides', r.target_id), p_carta);
      unservable := unservable + 1;
    end if;
  end loop;
  return jsonb_build_object('lapsed_returns', coalesce((lapsed ->> 'routed')::int, 0), 'unservable', unservable, 'orphaned', orphaned);
end;
$$;
revoke all on function public.editorial_review_queue_sweep(text) from public;
grant execute on function public.editorial_review_queue_sweep(text) to terraveler_service;

-- 4b. A review pass the crew reviewer could not complete for reasons outside the delivery: the source or Commons
-- read failed, the model call failed or answered nothing usable, the reviewer's receipt was not recorded. Nothing
-- is recorded against the delivery and nothing is returned to the producer; the review task stays where it is for
-- the next pass. Bounded: after editorial_review_infra_failure_cap() such passes the review task closes and the
-- delivery goes to the Desk. The runner calls this once per failed pass (lib/crewReviewRunner.ts).
create or replace function public.editorial_review_infra_failure_cap()
returns int language sql immutable as $$ select 5 $$;
revoke all on function public.editorial_review_infra_failure_cap() from public;
grant execute on function public.editorial_review_infra_failure_cap() to terraveler_service;

create or replace function public.editorial_review_infra_failure(p_review_task_id bigint, p_reason_code text, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare rv record; code text; n int; cap int := public.editorial_review_infra_failure_cap(); routed boolean := false;
begin
  if p_carta is null or length(trim(p_carta)) = 0 then raise exception 'p_carta is required'; end if;
  code := case when p_reason_code ~ '^[a-z_]{3,40}$' then p_reason_code else 'unspecified' end;
  select id, task_type, queue_state, parent_gap_id, contract ->> 'target_delivery_id' as target into rv
    from public.editorial_gaps where id = p_review_task_id for update;
  if not found or rv.task_type is distinct from 'review_evidence' or rv.queue_state not in ('open', 'assigned', 'expired', 'claimed') then
    return jsonb_build_object('error', 'review task not found or no longer outstanding.');
  end if;
  update public.editorial_gaps set review_infra_failures = review_infra_failures + 1 where id = rv.id
    returning review_infra_failures into n;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'review-queue', 'review-infra-failure', null,
      jsonb_build_array(
        jsonb_build_array('INFO', 0, format('review task #%s (delivery #%s): the crew reviewer could not complete it (%s; %s of %s); nothing is charged to the delivery',
                                            rv.id, coalesce(rv.target, '?'), code, n, cap)),
        jsonb_build_array('REASON_CODE', 0, code)), p_carta);
  if n >= cap then
    update public.editorial_gaps set status = 'done', queue_state = 'rejected', claim_expires_at = null where id = rv.id;
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'review-queue', 'review-task-closed', null,
        jsonb_build_array(jsonb_build_array('INFO', 0, format('review task #%s (delivery #%s) closed without a review: the crew reviewer failed %s times for reasons outside the delivery', rv.id, coalesce(rv.target, '?'), n))), p_carta);
    routed := public.editorial_route_task_to_desk(rv.parent_gap_id,
      format('delivery #%s: the crew reviewer could not complete its review %s times for reasons outside the delivery (last: %s); the Desk (a human) decides',
             coalesce(rv.target, '?'), n, code), p_carta);
  end if;
  return jsonb_build_object('failures', n, 'cap', cap, 'closed', n >= cap, 'routed_to_desk', routed);
end;
$$;
revoke all on function public.editorial_review_infra_failure(bigint, text, text) from public;
grant execute on function public.editorial_review_infra_failure(bigint, text, text) to terraveler_service;

-- 5. The claim reaper: agent_task_assign.sql's body, byte for byte, with two changes (marked RETURN).
create or replace function editorial_reap_stale_claims(p_ttl_days integer, p_carta text)
returns void
language plpgsql
as $$
begin
  -- RETURN: a returned task whose lease lapsed goes to the Desk, never back to the open queue.
  perform public.editorial_route_lapsed_returns(p_carta);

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
       -- RETURN: a current return is the lapsed-returns step's (to the Desk), even if that step skipped it as locked.
       and not (returned_at is not null and claimed_at is not null and claimed_at <= returned_at)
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

-- 6. Open a review task: agent_task_find_image.sql's function with three changes, marked RETURN.
create or replace function public.editorial_open_review_task(p_target_delivery_id bigint, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  t public.editorial_task_deliveries; tg record; item jsonb; rounds int; open_id bigint; new_id bigint; c jsonb; pargs jsonb;
  image boolean;
begin
  select * into t from public.editorial_task_deliveries where id = p_target_delivery_id;
  if not found or not t.check_passed then return jsonb_build_object('error', 'target delivery not found or not mechanically passed.'); end if;
  select id, task_type, queue_state, topic_id, contract into tg from public.editorial_gaps where id = t.gap_id for update;
  if tg.task_type not in ('find_source', 'extract_passage', 'find_image') or tg.queue_state is distinct from 'in_review' then
    return jsonb_build_object('error', 'target is not awaiting review.');
  end if;
  image := tg.task_type = 'find_image';
  if image then
    select e into item from jsonb_array_elements(t.evidence -> 'items') e where e ->> 'kind' = 'commons-image' limit 1;
    if item is null then return jsonb_build_object('error', 'target carries no image evidence.'); end if;
  else
    select e into item from jsonb_array_elements(t.evidence -> 'items') e where e ->> 'kind' = 'span' limit 1;
    if item is null then return jsonb_build_object('error', 'target carries no span evidence.'); end if;
  end if;
  if (item ->> 'injection_flag') = 'true' then
    return jsonb_build_object('error', 'flagged delivery: a human (the Desk) reviews it, not an agent.');
  end if;
  if not image and (item ->> 'consultation_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select arguments into pargs from public.editorial_mcp_consultations where id = (item ->> 'consultation_id')::uuid;
  end if;
  -- RETURN (1 of 3): an unclaimed review of an OLDER delivery of this task is an orphan; only this delivery is reviewed.
  if exists (select 1 from public.editorial_task_deliveries where gap_id = tg.id and id > t.id and check_passed) then
    return jsonb_build_object('error', 'a newer delivery replaced the target.');
  end if;
  perform public.editorial_close_review_tasks(tg.id, t.id, false, format('delivery #%s replaced it', t.id), p_carta);
  select id into open_id from public.editorial_gaps
   where parent_gap_id = tg.id and task_type = 'review_evidence' and queue_state in ('open','assigned','claimed','expired')
     and contract ->> 'target_delivery_id' = t.id::text limit 1;
  if open_id is not null then return jsonb_build_object('created', false, 'task_id', open_id); end if;
  -- RETURN (2 of 3): rounds are counted per DELIVERY, so a corrected delivery gets its own review whatever rounds
  -- the old flow spent on the one before (task #33: #34 and #35 both targeted delivery #6). The task-level bound is
  -- the return cap. Capped used to leave the delivery in_review with no review task: now a human decides.
  select count(*) into rounds from public.editorial_gaps where parent_gap_id = tg.id and task_type = 'review_evidence'
     and contract ->> 'target_delivery_id' = t.id::text;
  if rounds >= 3 then
    perform public.editorial_route_task_to_desk(tg.id,
      format('delivery #%s: it has used its three review rounds; the Desk (a human) decides', t.id), p_carta);
    return jsonb_build_object('created', false, 'capped', true, 'routed_to_desk', true);
  end if;
  if not public.editorial_review_servable(t.id) then
    -- RETURN (3 of 3): a review task nobody eligible may claim would hang. A human decides.
    perform public.editorial_route_task_to_desk(tg.id,
      format('delivery #%s: no active crew reviewer may review it; the Desk (a human) decides', t.id), p_carta);
    return jsonb_build_object('created', false, 'no_eligible_reviewer', true, 'routed_to_desk', true);
  end if;
  if image then
    c := jsonb_strip_nulls(jsonb_build_object(
      'target_delivery_id', t.id, 'topic_id', tg.topic_id,
      'voyage', tg.contract -> 'voyage', 'waypoint_seq', tg.contract -> 'waypoint_seq',
      'place_historical', tg.contract -> 'place_historical', 'place_modern', tg.contract -> 'place_modern',
      'arrival_date', tg.contract -> 'arrival_date', 'navigator', tg.contract -> 'navigator', 'voyage_title', tg.contract -> 'voyage_title',
      'stored_image', jsonb_build_object('consultation_id', item -> 'consultation_id', 'title', item -> 'title', 'page_url', item -> 'page_url',
        'image_url', item -> 'image_url', 'thumb_url', item -> 'thumb_url', 'sha1', item -> 'sha1', 'revision_id', item -> 'revision_id',
        'licence_class', item #> '{licence,class}', 'licence_short_name', item #> '{licence,short_name}',
        'artist', item -> 'artist', 'credit', item -> 'credit', 'date_original', item -> 'date_original',
        'object_name', item -> 'object_name', 'description', item -> 'description',
        'source_response_sha256', item -> 'source_response_sha256'),
      'question', 'Does this Commons file, read from your own fetch_commons_image of the same title, have a PD or CC licence, a stated author and date, and does it depict this stage, this voyage or this traveller? Answer supported or unverifiable.'));
  else
    c := jsonb_strip_nulls(jsonb_build_object(
      'target_delivery_id', t.id, 'topic_id', tg.topic_id,
      'voyage', tg.contract -> 'voyage', 'waypoint_seq', tg.contract -> 'waypoint_seq',
      'place_historical', tg.contract -> 'place_historical', 'place_modern', tg.contract -> 'place_modern',
      'arrival_date', tg.contract -> 'arrival_date', 'language_hints', tg.contract -> 'language_hints',
      'stored_span', jsonb_build_object('consultation_id', item -> 'consultation_id', 'url', item -> 'url', 'title', item -> 'title',
        'text', item -> 'text', 'start_offset', item -> 'start_offset', 'length', item -> 'length',
        'source_response_sha256', item -> 'source_response_sha256', 'rights_class', item -> 'rights_class',
        'source_offset', item -> 'source_offset',
        'receipt_mode', case when item ->> 'receipt_mode' in ('find', 'offset') then item -> 'receipt_mode' end,
        'full_text_sha256', item -> 'full_text_sha256',
        'find', case when jsonb_typeof(pargs -> 'find') = 'string' then pargs -> 'find' end,
        'offset', case when jsonb_typeof(pargs -> 'offset') = 'number' then pargs -> 'offset' end),
      'question', 'Does the stored span, read as a quoted data block, name this place and support a waypoint there? Answer supported, contradicted (with a counter span from a source you fetched) or unverifiable.'));
  end if;
  insert into public.editorial_gaps (title, description, kind, priority, status, task_type, queue_state, origin, topic_id,
                                     parent_gap_id, dedupe_key, contract, context_type, context_voyage, context_waypoint_seq, context_place)
  select format('Review the evidence for delivery #%s', t.id),
         case when image then 'Independent review of a delivered Commons image. You may not review your own delivery.'
              else 'Independent review of a stored span. You may not review your own delivery.' end,
         'waypoint', 3, 'open', 'review_evidence', 'open', 'review', tg.topic_id, tg.id,
         format('review_evidence:d%s:n%s', t.id, rounds + 1), c,
         g.context_type, g.context_voyage, g.context_waypoint_seq, g.context_place
    from public.editorial_gaps g where g.id = tg.id
  on conflict (dedupe_key) where dedupe_key is not null do nothing
  returning id into new_id;
  if new_id is null then return jsonb_build_object('created', false); end if;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'review-queue', 'task-created', null,
      jsonb_build_array(jsonb_build_array('INFO', 0, format('review_evidence task #%s created for delivery #%s (round %s)', new_id, t.id, rounds + 1))), p_carta);
  return jsonb_build_object('created', true, 'task_id', new_id);
end;
$$;
revoke all on function public.editorial_open_review_task(bigint, text) from public;
grant execute on function public.editorial_open_review_task(bigint, text) to terraveler_service;

-- 7. The review itself: agent_task_find_image.sql's function with three changes, marked RETURN.
create or replace function public.editorial_record_review(
  p_reviewer_contributor_id bigint, p_gap_id bigint, p_request_id text, p_verdict text,
  p_counter jsonb, p_check_passed boolean, p_check_result jsonb, p_check_version text,
  p_mcp_consultation_ids uuid[], p_declared_model text, p_reviewer_family text, p_producer_family text,
  p_source_consultation_id uuid, p_quota jsonb, p_carta text
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  a record; g record; t public.editorial_task_deliveries; tg record; d public.editorial_task_deliveries;
  prior public.editorial_task_deliveries;
  cap int := public.editorial_task_failure_cap();
  lim int; used int; failures int; refusal text; agent bigint; target_id bigint; fam_ok boolean; ev jsonb;
  decision text; reason text; has_span boolean; nxt jsonb; crew_model text; actor_prefix text;
  image_title text; code text;
begin
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9_-]{16,100}$' then
    return jsonb_build_object('error', 'request_id must be 16 to 100 characters of letters, digits, _ or -.');
  end if;
  if p_verdict is null or p_verdict not in ('supported', 'contradicted', 'unverifiable')
     or p_check_passed is null or p_check_result is null or coalesce(p_check_version, '') = ''
     or coalesce(p_reviewer_family, '') !~ '^[a-z]{2,20}$' or coalesce(p_producer_family, '') !~ '^[a-z]{2,20}$' then
    return jsonb_build_object('error', 'invalid review record.');
  end if;
  if p_declared_model is not null and p_declared_model <> '' and p_declared_model !~ '^[A-Za-z0-9][A-Za-z0-9 ._:/@+-]{0,79}$' then
    return jsonb_build_object('error', 'declared model must be a short model name.');
  end if;
  select * into a from mcp_contributor(p_reviewer_contributor_id);
  if a.err is not null then return jsonb_build_object('error', a.err); end if;

  perform pg_advisory_xact_lock(hashtextextended('task-delivery-request:' || p_request_id, 0));
  select * into prior from public.editorial_task_deliveries where request_id = p_request_id;
  if found then
    if prior.contributor_id is distinct from a.id or prior.gap_id is distinct from p_gap_id then
      return jsonb_build_object('error', 'request_id was already used for a different delivery.');
    end if;
    select queue_state into g from public.editorial_gaps where id = prior.gap_id;
    return jsonb_build_object('delivery_id', prior.id, 'check_passed', prior.check_passed, 'verdict', prior.evidence ->> 'verdict',
      'queue_state', g.queue_state, 'replayed', true);
  end if;

  crew_model := public.editorial_crew_reviewer_model(a.id);
  actor_prefix := case when crew_model is not null then 'crew-review:' else 'agent-review:' end;
  if crew_model is not null and p_declared_model is distinct from crew_model then
    return jsonb_build_object('error', 'A crew reviewer records the model the operator registered for it; the declared model does not match.');
  end if;

  perform pg_advisory_xact_lock(a.id);
  select id, task_type, queue_state, claimed_by_contributor_id, claimed_at, claim_expires_at, contract, parent_gap_id into g
    from public.editorial_gaps where id = p_gap_id for update;
  if not found or g.task_type is distinct from 'review_evidence' then return jsonb_build_object('error', 'review task not found.'); end if;
  if g.queue_state not in ('claimed', 'fallback') or g.claimed_by_contributor_id is distinct from a.id then
    return jsonb_build_object('error', 'You do not hold the claim on this task.');
  end if;
  if coalesce(g.claim_expires_at, g.claimed_at + make_interval(hours => coalesce(public.editorial_task_lease_hours(g.task_type), 12)), '-infinity'::timestamptz) < now() then
    return jsonb_build_object('error', 'Your lease on this task has expired; claim it again.');
  end if;

  target_id := (g.contract ->> 'target_delivery_id')::bigint;
  select * into t from public.editorial_task_deliveries where id = target_id;
  if not found then return jsonb_build_object('error', 'target delivery not found.'); end if;
  select id, queue_state, task_type into tg from public.editorial_gaps where id = t.gap_id for update;

  refusal := public.editorial_review_refusal(a.id, target_id);
  if refusal is not null then
    update public.editorial_gaps set status = 'open', queue_state = 'open', claim_expires_at = null,
           claimed_by = null, claimed_by_contributor_id = null, claimed_at = null where id = g.id;
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'contributor:' || a.handle, 'review-refused', null,
        jsonb_build_array(jsonb_build_array('INFO', 0, format('review task #%s: contributor refused as reviewer of delivery #%s (not independent)', g.id, target_id))), p_carta);
    return jsonb_build_object('error', refusal, 'refused', true);
  end if;
  -- RETURN (1 of 3): a review of a delivery that a newer one replaced can neither accept nor return anything.
  if exists (select 1 from public.editorial_task_deliveries where gap_id = t.gap_id and id > t.id and check_passed) then
    update public.editorial_gaps set status = 'done', queue_state = 'rejected', claim_expires_at = null where id = g.id;
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'review-queue', 'review-task-closed', null,
        jsonb_build_array(jsonb_build_array('INFO', 0, format('review task #%s (delivery #%s) closed without a review: a newer delivery replaced it', g.id, target_id))), p_carta);
    return jsonb_build_object('error', 'A newer delivery replaced the one this task reviews; the review task is closed.', 'superseded', true);
  end if;
  if tg.queue_state is distinct from 'in_review' then
    return jsonb_build_object('error', 'The target delivery is not awaiting review (flagged deliveries wait for the Desk).');
  end if;
  if exists (select 1 from jsonb_array_elements(t.evidence -> 'items') e where (e ->> 'injection_flag') = 'true') then
    return jsonb_build_object('error', 'The target delivery is flagged; only the Desk (a human) can accept it.');
  end if;

  if crew_model is null and not public.editorial_contributor_anchored(t.contributor_id) then
    update public.editorial_gaps set status = 'held', queue_state = 'delivered', claim_expires_at = null where id = tg.id;
    update public.editorial_gaps set status = 'done', queue_state = 'accepted', claim_expires_at = null where id = g.id;
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'review-queue', 'review-needs-desk', null,
        jsonb_build_array(jsonb_build_array('INFO', 0, format('delivery #%s: its producer is not anchored to a human, so no agent review can accept or reject it; the Desk (a human) decides', t.id))), p_carta);
    return jsonb_build_object('error', 'The producer of this delivery is not linked to a human; it has been routed to the Desk.', 'routed_to_desk', true);
  end if;

  if tg.task_type = 'find_image' then
    if p_verdict = 'contradicted' then
      return jsonb_build_object('error', 'An image delivery is supported or unverifiable; contradicted needs a counter span, which a picture does not have.');
    end if;
    select e ->> 'title' into image_title from jsonb_array_elements(t.evidence -> 'items') e where e ->> 'kind' = 'commons-image' limit 1;
    if p_verdict = 'supported' and not exists (
         select 1 from public.editorial_consultation_owners o
           join public.editorial_mcp_consultations c on c.id = o.consultation_id
          where o.consultation_id = p_source_consultation_id and o.contributor_id = a.id and c.tool = 'fetch_commons_image'
            and coalesce(image_title, '') <> '' and c.arguments ->> 'title' = image_title) then
      return jsonb_build_object('error', 'Read the delivered file with fetch_commons_image while authenticated, and cite that consultation as source_consultation_id.');
    end if;
  elsif p_verdict in ('supported', 'contradicted') and not exists (
       select 1 from public.editorial_consultation_owners o
         join public.editorial_mcp_consultations c on c.id = o.consultation_id
        where o.consultation_id = p_source_consultation_id and o.contributor_id = a.id and c.tool = 'fetch_source_text'
          and public.editorial_norm_url(c.arguments ->> 'url') is not null
          and public.editorial_norm_url(c.arguments ->> 'url') = public.editorial_norm_url((select e ->> 'url' from jsonb_array_elements(t.evidence -> 'items') e where e ->> 'kind' = 'span' limit 1))) then
    return jsonb_build_object('error', 'Fetch the delivery''s source with fetch_source_text while authenticated, and cite that consultation as source_consultation_id.');
  end if;

  select count(*) into failures from public.editorial_task_deliveries
   where gap_id = g.id and contributor_id = a.id and check_passed = false and created_at >= g.claimed_at;
  if failures >= cap then return jsonb_build_object('error', format('This claim has used its %s failed deliveries.', cap)); end if;
  lim := coalesce((p_quota ->> a.rank)::int, (p_quota ->> 'cabin-boy')::int);
  select count(*) into used from public.editorial_task_deliveries where contributor_id = a.id and created_at > now() - interval '24 hours';
  if lim is not null and used >= lim then
    return jsonb_build_object('error', format('Daily delivery limit reached: %s of %s for rank ''%s''.', used, lim, a.rank));
  end if;

  has_span := p_counter is not null and jsonb_typeof(p_counter -> 'items') = 'array'
              and exists (select 1 from jsonb_array_elements(p_counter -> 'items') e where e ->> 'kind' = 'span');
  if p_check_passed and ((p_verdict = 'contradicted' and not has_span) or (p_verdict <> 'contradicted' and has_span)) then
    raise exception 'review evidence does not match the verdict';
  end if;
  fam_ok := p_reviewer_family <> 'unknown' and p_producer_family <> 'unknown' and p_reviewer_family <> p_producer_family;
  ev := jsonb_build_object('kind', 'review', 'verdict', p_verdict, 'target_delivery_id', target_id,
          'items', case when p_check_passed and has_span then p_counter -> 'items' else '[]'::jsonb end);

  select id into agent from public.agent_accounts where contributor_id = a.id;
  insert into public.editorial_task_deliveries(gap_id, contributor_id, agent_account_id, declared_model, model_family, evidence,
      mcp_consultation_ids, check_version, check_passed, check_result, request_id)
    values (g.id, a.id, agent, nullif(left(coalesce(p_declared_model, ''), 80), ''), p_reviewer_family, ev,
      case when tg.task_type = 'find_image' and p_source_consultation_id is not null
           then array(select distinct x from unnest(coalesce(p_mcp_consultation_ids, '{}') || p_source_consultation_id) x)
           else coalesce(p_mcp_consultation_ids, '{}') end,
      p_check_version, p_check_passed,
      p_check_result || jsonb_build_object('family_independent', fam_ok, 'producer_family', p_producer_family,
        'model_verified', crew_model is not null), p_request_id)
    returning * into d;

  if not p_check_passed then
    failures := failures + 1;
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'contributor:' || a.handle, 'task-delivery-failed', null,
        jsonb_build_array(jsonb_build_array('INFO', 0, format('review task #%s delivery #%s failed its mechanical check (%s of %s failures this claim)', g.id, d.id, failures, cap))), p_carta);
    if failures >= cap then
      update public.editorial_gaps set status = 'open', queue_state = 'open', claim_expires_at = null,
             claimed_by = null, claimed_by_contributor_id = null, claimed_at = null where id = g.id;
      return jsonb_build_object('delivery_id', d.id, 'check_passed', false, 'queue_state', 'open', 'replayed', false, 'failures_remaining', 0, 'claim_ended', true);
    end if;
    return jsonb_build_object('delivery_id', d.id, 'check_passed', false, 'queue_state', g.queue_state, 'replayed', false, 'failures_remaining', cap - failures);
  end if;

  update public.editorial_gaps set status = 'done', queue_state = 'accepted', claim_expires_at = null where id = g.id;

  if p_verdict = 'supported' then
    decision := 'accepted';
    reason := format('%s supported the stored %s (review delivery #%s, family_independent=%s).',
      case when crew_model is not null then 'Crew review' else 'Independent review' end,
      case when tg.task_type = 'find_image' then 'image' else 'span' end, d.id, fam_ok::text);
    insert into public.editorial_task_decisions(delivery_id, decision, actor, review_delivery_id, reason, producer_anchored)
      values (t.id, 'accepted', actor_prefix || a.handle, d.id, reason, public.editorial_contributor_anchored(t.contributor_id));
    update public.editorial_gaps set status = 'done', queue_state = 'accepted', accepted_delivery_id = t.id, claim_expires_at = null where id = tg.id;
  elsif p_verdict = 'contradicted' and exists (select 1 from jsonb_array_elements(p_counter -> 'items') e where (e ->> 'injection_flag') = 'true') then
    decision := 'desk';
    update public.editorial_gaps set status = 'held', queue_state = 'delivered', claim_expires_at = null where id = tg.id;
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'review-queue', 'review-needs-desk', null,
        jsonb_build_array(jsonb_build_array('INFO', 0, format('delivery #%s: contradicting review #%s carries an injection-flagged span; the Desk (a human) decides', t.id, d.id))), p_carta);
  elsif p_verdict = 'contradicted' then
    decision := 'rejected';
    reason := format('%s contradicted the stored span with a counter span (review delivery #%s, family_independent=%s).',
      case when crew_model is not null then 'Crew review' else 'Independent review' end, d.id, fam_ok::text);
    insert into public.editorial_task_decisions(delivery_id, decision, actor, review_delivery_id, reason)
      values (t.id, 'rejected', actor_prefix || a.handle, d.id, reason);
    update public.editorial_gaps set status = 'done', queue_state = 'rejected', claim_expires_at = null where id = tg.id;
  else
    -- RETURN (2 of 3): the reviewer's closed reason code (lib/taskReviewTool.ts puts it in check_result; an image
    -- review also keeps it under relevance). Codes only, never the model's sentence.
    code := coalesce(
      case when p_check_result ->> 'reason_code' ~ '^[a-z_]{3,40}$' then p_check_result ->> 'reason_code' end,
      case when p_check_result #>> '{relevance,reason_code}' ~ '^[a-z_]{3,40}$' then p_check_result #>> '{relevance,reason_code}' end,
      'unspecified');
    -- RETURN (3 of 3): not another round with the same reviewer. The producer corrects it, within the cap; then the Desk.
    nxt := public.editorial_return_to_producer(t.id, d.id, code, actor_prefix || a.handle, p_carta);
    decision := case when (nxt ->> 'returned') = 'true' then 'returned' else 'desk' end;
  end if;

  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'contributor:' || a.handle, 'task-reviewed', null,
      jsonb_build_array(jsonb_build_array('INFO', 0,
        format('review task #%s delivery #%s: %s for delivery #%s (%s; family_independent=%s)', g.id, d.id, p_verdict, t.id, decision, fam_ok::text))), p_carta);

  return jsonb_build_object('delivery_id', d.id, 'check_passed', true, 'verdict', p_verdict, 'decision', decision,
    'target_delivery_id', t.id, 'queue_state', 'accepted', 'family_independent', fam_ok, 'replayed', false,
    'returned', nxt);
end;
$$;
revoke all on function public.editorial_record_review(bigint, bigint, text, text, jsonb, boolean, jsonb, text, uuid[], text, text, text, uuid, jsonb, text) from public;
grant execute on function public.editorial_record_review(bigint, bigint, text, text, jsonb, boolean, jsonb, text, uuid[], text, text, text, uuid, jsonb, text) to terraveler_service;

-- 8. Record one delivery: agent_task_delivery.sql's function, byte for byte, with two changes (marked RETURN).
-- The failure cap on a RETURNED claim routes the task to the Desk instead of reopening it.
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
  -- RETURN (1 of 2): returned_at, to tell a returned claim from an ordinary one.
  select id, task_type, queue_state, status, claimed_by_contributor_id, claimed_at, claim_expires_at, title, returned_at into g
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
    if failures >= cap and g.returned_at is not null and g.claimed_at <= g.returned_at then
      -- RETURN (2 of 2): a returned claim is not reopened to the queue (that would drop the producer's return notice
      -- and hand an unverified delivery's task to a stranger as if new). The Desk decides on the delivery the crew
      -- could not verify.
      insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
        values (null, 'contributor:' || a.handle, 'task-failure-cap', null,
          jsonb_build_array(jsonb_build_array('INFO', 0,
            format('task #%s: %s failed deliveries on a claim returned for correction; routed to the Desk', g.id, cap))), p_carta);
      perform public.editorial_route_task_to_desk(g.id,
        format('task #%s: returned to contributor #%s for correction, then %s failed deliveries; the Desk (a human) decides on delivery #%s',
               g.id, a.id, cap,
               coalesce((select max(x.id)::text from public.editorial_task_deliveries x where x.gap_id = g.id and x.check_passed), '?')),
        p_carta);
      return jsonb_build_object('delivery_id', d.id, 'check_passed', false, 'queue_state', 'delivered', 'replayed', false,
        'failures_remaining', 0, 'claim_ended', true, 'routed_to_desk', true);
    end if;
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
      execute format('revoke all on function public.editorial_record_review(bigint, bigint, text, text, jsonb, boolean, jsonb, text, uuid[], text, text, text, uuid, jsonb, text) from %I', r);
      execute format('revoke all on function public.editorial_open_review_task(bigint, text) from %I', r);
      execute format('revoke all on function public.editorial_return_to_producer(bigint, bigint, text, text, text) from %I', r);
      execute format('revoke all on function public.editorial_close_review_tasks(bigint, bigint, boolean, text, text) from %I', r);
      execute format('revoke all on function public.editorial_route_task_to_desk(bigint, text, text) from %I', r);
      execute format('revoke all on function public.editorial_route_lapsed_returns(text) from %I', r);
      execute format('revoke all on function public.editorial_review_queue_sweep(text) from %I', r);
      execute format('revoke all on function public.editorial_review_servable(bigint) from %I', r);
      execute format('revoke all on function public.editorial_task_return_cap() from %I', r);
      execute format('revoke all on function public.editorial_record_delivery(bigint, bigint, text, jsonb, boolean, jsonb, text, uuid[], bigint, text, jsonb, text) from %I', r);
      execute format('revoke all on function public.editorial_review_infra_failure(bigint, text, text) from %I', r);
      execute format('revoke all on function public.editorial_review_infra_failure_cap() from %I', r);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
