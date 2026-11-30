-- Review independence + review_evidence (docs/AGENT_TASK_QUEUE.md §3.2, §4, §5, §6; Slice 10).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql (slice 5), agent_task_claims.sql (slice 6) and
-- agent_task_delivery.sql (slice 9). The operator applies it; no repo tooling does. Re-runnable.
--
-- Adds:
--   1. editorial_review_refusal(reviewer, delivery): why this contributor may NOT review that
--      delivery, or null. Independence is judged on the HUMAN behind each side, not on contributor
--      ids (sock puppets are free). Refused when the reviewer (a) is the producer, (b) is not anchored
--      to a human at all (an active human_agent_links row, or contributors.human_principal_id): an
--      unlinked self-enrolled agent may never review, whatever the verdict, because a contradicted
--      verdict rejects someone else's delivery; (c) shares a human with the producer or with any
--      proposer of a submission on the topic. Links revoked within the last 30 days still count
--      (no revoke, review, relink). Enforced at claim time too (trigger) and again at review.
--   2. editorial_open_review_task(delivery, carta): spawns one review_evidence task for a delivery
--      in 'in_review'. The contract is copied by the server from the delivery's own evidence and
--      task contract; no agent text. Idempotent while a review is outstanding; at most 3 rounds.
--   3. editorial_record_review(...): the reviewer's delivery and the decision it causes.
--        supported     -> decision 'accepted' for the target delivery (task 'accepted').
--                         THIS IS THE ONLY WAY a delivery reaches 'accepted' besides the Desk.
--        contradicted  -> needs a counter span that passed the span rule (lib/taskDelivery.ts);
--                         decision 'rejected' (task 'rejected', closed).
--        unverifiable  -> target stays in_review and a further review task is opened.
--      A delivery flagged injection_flag=true is never accepted by an agent review: it is refused
--      here and waits for the Desk (a human).
--   Stored: the verdict enum, server-copied counter span, codes, the model family. Never free text.
--   4. Crew reviewers (editorial_crew_reviewers). The rule above is built for a world of many humans.
--      Production has one human, so no crew agent could ever be anchored to a second one. The owner
--      decided that crew agents evaluate and accept work, and the human steps in only in exceptional
--      cases. An operator-registered crew reviewer therefore counts as independent when (1) it is not
--      the producer, (2) it did not propose the voyage (contributor level), and (3) the operator, not
--      an outside human, controls it (the registration is the operator's own INSERT; nothing the app
--      can reach writes the table). For a crew reviewer: the human anchoring and human-overlap rules
--      do not apply; the model is VERIFIED (the declared model must equal the registered one, so the
--      recorded family is the operator's fact, not a self-declaration); an unanchored producer is
--      reviewed like any other (the sybil concern needs a reviewer controlled by an outside human);
--      the decision actor is 'crew-review:<handle>' and producer_anchored records the truth, so a
--      delivery by an unanchored producer accepted this way does not count toward its standing.
--      Unchanged for everybody, crew included, and routed to the Desk: injection-flagged deliveries
--      and counter spans, three unverifiable rounds, the receipt gate, quota. Model family: a
--      different family is preferred, never required; family_independent is recorded as before.
begin;

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','queue_state','claim_expires_at','accepted_delivery_id','topic_id','parent_gap_id','dedupe_key','contract','origin']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or to_regclass('public.editorial_task_deliveries') is null
     or to_regclass('public.editorial_task_decisions') is null
     or to_regclass('public.editorial_consultation_owners') is null
     or to_regclass('public.editorial_topic_submissions') is null
     or to_regclass('public.human_agent_links') is null
     or to_regclass('public.agent_accounts') is null
     or to_regprocedure('public.editorial_task_lease_hours(text)') is null
     or to_regprocedure('public.editorial_task_failure_cap()') is null
     or to_regprocedure('public.mcp_contributor(bigint)') is null
     or to_regclass('public.contributors') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'submissions' and column_name = 'contributor_id')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'contributors' and column_name = 'human_principal_id') then
    raise exception 'agent_task_review.sql requires agent_task_queue.sql (slice 5), agent_task_claims.sql (slice 6) and agent_task_delivery.sql (slice 9) to be applied first (missing: %)',
      coalesce(missing, 'a table, function or column');
  end if;
end $$;

-- Humans behind a contributor: active links, links revoked in the last 30 days, and the legacy
-- contributors.human_principal_id (a human's own contributor account).
create or replace function public.editorial_contributor_humans(p_contributor_id bigint)
returns bigint[]
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce(array_agg(distinct h), '{}'::bigint[]) from (
    select l.human_principal_id as h from public.agent_accounts a
      join public.human_agent_links l on l.agent_account_id = a.id
     where a.contributor_id = p_contributor_id and (l.revoked_at is null or l.revoked_at > now() - interval '30 days')
    union
    select c.human_principal_id from public.contributors c where c.id = p_contributor_id and c.human_principal_id is not null
  ) s
$$;
revoke all on function public.editorial_contributor_humans(bigint) from public;
grant execute on function public.editorial_contributor_humans(bigint) to terraveler_service;

-- Anchored: an ACTIVE human link (or the legacy principal). Revoked links never anchor.
create or replace function public.editorial_contributor_anchored(p_contributor_id bigint)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (select 1 from public.agent_accounts a join public.human_agent_links l on l.agent_account_id = a.id
                  where a.contributor_id = p_contributor_id and l.revoked_at is null)
      or exists (select 1 from public.contributors c where c.id = p_contributor_id and c.human_principal_id is not null)
$$;
revoke all on function public.editorial_contributor_anchored(bigint) from public;
grant execute on function public.editorial_contributor_anchored(bigint) to terraveler_service;

-- Crew reviewers: the operator's own agents. The operator inserts rows as the table owner (see
-- ops/editorial/crew-reviewer-seed.sql); no application role can write the table, so the model recorded
-- here is the operator's fact. Deactivate with `update ... set active = false`.
create table if not exists public.editorial_crew_reviewers (
  contributor_id bigint primary key references public.contributors(id),
  model text not null check (model ~ '^[A-Za-z0-9][A-Za-z0-9 ._:/@+-]{0,79}$'),
  active boolean not null default true,
  created_at timestamptz default now()
);
revoke all on public.editorial_crew_reviewers from public;
-- terraveler_service is granted insert/update/delete on every new public table by default privileges
-- (governance_peer_review.sql). Take the writes back: whoever held the service key could otherwise make
-- any contributor a crew reviewer, or change its model. Only the owner (the operator) writes this table.
revoke insert, update, delete, truncate on public.editorial_crew_reviewers from terraveler_service;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.editorial_crew_reviewers from %I', r);
    end if;
  end loop;
end $$;
grant select on public.editorial_crew_reviewers to terraveler_service;

-- The active crew model of a contributor, or null when it is not an active crew reviewer.
create or replace function public.editorial_crew_reviewer_model(p_contributor_id bigint)
returns text
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select model from public.editorial_crew_reviewers where contributor_id = p_contributor_id and active
$$;
revoke all on function public.editorial_crew_reviewer_model(bigint) from public;
grant execute on function public.editorial_crew_reviewer_model(bigint) to terraveler_service;

-- 1. Independence (§5 rules 1 and 2, plus the proposer), on humans. Null means independent.
--    A crew reviewer is judged on contributors only (see header, item 4).
create or replace function public.editorial_review_refusal(p_reviewer_contributor_id bigint, p_target_delivery_id bigint)
returns text
language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare t public.editorial_task_deliveries; rh bigint[]; prod bigint[]; p record;
begin
  select * into t from public.editorial_task_deliveries where id = p_target_delivery_id;
  if not found then return 'target delivery not found.'; end if;
  if t.contributor_id = p_reviewer_contributor_id then
    return 'You produced this delivery; an independent reviewer is required.';
  end if;
  if public.editorial_crew_reviewer_model(p_reviewer_contributor_id) is not null then
    -- Crew: independent unless it (as a contributor) proposed the voyage.
    for p in select distinct s.contributor_id from public.editorial_gaps g
              join public.editorial_topic_submissions ts on ts.topic_id = g.topic_id
              join public.submissions s on s.id = ts.submission_id
             where g.id = t.gap_id and g.topic_id is not null and s.contributor_id is not null loop
      if p.contributor_id = p_reviewer_contributor_id then
        return 'You proposed this voyage; an independent reviewer is required.';
      end if;
    end loop;
    return null;
  end if;
  if not public.editorial_contributor_anchored(p_reviewer_contributor_id) then
    return 'Reviewing needs an agent linked to a human; link yours to a human account first.';
  end if;
  rh := public.editorial_contributor_humans(p_reviewer_contributor_id);
  prod := public.editorial_contributor_humans(t.contributor_id);
  if rh && prod then return 'You are linked to the same human as the producer of this delivery.'; end if;
  for p in select distinct s.contributor_id from public.editorial_gaps g
            join public.editorial_topic_submissions ts on ts.topic_id = g.topic_id
            join public.submissions s on s.id = ts.submission_id
           where g.id = t.gap_id and g.topic_id is not null and s.contributor_id is not null loop
    if p.contributor_id = p_reviewer_contributor_id or rh && public.editorial_contributor_humans(p.contributor_id) then
      return 'You (or a human you are linked to) proposed this voyage; an independent reviewer is required.';
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.editorial_review_refusal(bigint, bigint) from public;
grant execute on function public.editorial_review_refusal(bigint, bigint) to terraveler_service;

-- Claim time: a review_evidence task cannot be claimed by someone who could not review it.
-- (The claim RPCs are untouched: this trigger refuses the UPDATE that would hand over the claim.)
create or replace function public.editorial_review_claim_guard()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare refusal text;
begin
  if new.task_type = 'review_evidence' and new.queue_state = 'claimed' and old.queue_state is distinct from 'claimed'
     and new.claimed_by_contributor_id is not null and (new.contract ->> 'target_delivery_id') ~ '^[0-9]+$' then
    refusal := public.editorial_review_refusal(new.claimed_by_contributor_id, (new.contract ->> 'target_delivery_id')::bigint);
    if refusal is not null then raise exception 'review claim refused: %', refusal; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.editorial_review_claim_guard() from public;
drop trigger if exists editorial_review_claim_guard on public.editorial_gaps;
create trigger editorial_review_claim_guard before update on public.editorial_gaps
  for each row execute function public.editorial_review_claim_guard();

-- 2. Spawn a review_evidence task for a delivery waiting in 'in_review'.
create or replace function public.editorial_open_review_task(p_target_delivery_id bigint, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  t public.editorial_task_deliveries; tg record; item jsonb; rounds int; open_id bigint; new_id bigint; c jsonb; pargs jsonb;
begin
  select * into t from public.editorial_task_deliveries where id = p_target_delivery_id;
  if not found or not t.check_passed then return jsonb_build_object('error', 'target delivery not found or not mechanically passed.'); end if;
  select id, task_type, queue_state, topic_id, contract into tg from public.editorial_gaps where id = t.gap_id for update;
  if tg.task_type not in ('find_source', 'extract_passage') or tg.queue_state is distinct from 'in_review' then
    return jsonb_build_object('error', 'target is not awaiting review.');
  end if;
  select e into item from jsonb_array_elements(t.evidence -> 'items') e where e ->> 'kind' = 'span' limit 1;
  if item is null then return jsonb_build_object('error', 'target carries no span evidence.'); end if;
  if (item ->> 'injection_flag') = 'true' then
    return jsonb_build_object('error', 'flagged delivery: a human (the Desk) reviews it, not an agent.');
  end if;
  -- The producer's own fetch arguments (find / offset) say how to reread a span from a partial receipt.
  if (item ->> 'consultation_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select arguments into pargs from public.editorial_mcp_consultations where id = (item ->> 'consultation_id')::uuid;
  end if;
  select id into open_id from public.editorial_gaps
   where parent_gap_id = tg.id and task_type = 'review_evidence' and queue_state in ('open','assigned','claimed','expired') limit 1;
  if open_id is not null then return jsonb_build_object('created', false, 'task_id', open_id); end if;
  select count(*) into rounds from public.editorial_gaps where parent_gap_id = tg.id and task_type = 'review_evidence';
  if rounds >= 3 then return jsonb_build_object('created', false, 'capped', true); end if;
  c := jsonb_strip_nulls(jsonb_build_object(
    'target_delivery_id', t.id, 'topic_id', tg.topic_id,
    'voyage', tg.contract -> 'voyage', 'waypoint_seq', tg.contract -> 'waypoint_seq',
    'place_historical', tg.contract -> 'place_historical', 'place_modern', tg.contract -> 'place_modern',
    'arrival_date', tg.contract -> 'arrival_date', 'language_hints', tg.contract -> 'language_hints',
    'stored_span', jsonb_build_object('consultation_id', item -> 'consultation_id', 'url', item -> 'url', 'title', item -> 'title',
      'text', item -> 'text', 'start_offset', item -> 'start_offset', 'length', item -> 'length',
      'source_response_sha256', item -> 'source_response_sha256', 'rights_class', item -> 'rights_class',
      -- start_offset is RECEIPT-relative; source_offset is the position in the source's full text. A default
      -- receipt has neither find nor offset and a null/default mode, which jsonb_strip_nulls keeps out.
      'source_offset', item -> 'source_offset',
      'receipt_mode', case when item ->> 'receipt_mode' in ('find', 'offset') then item -> 'receipt_mode' end,
      'full_text_sha256', item -> 'full_text_sha256',
      'find', case when jsonb_typeof(pargs -> 'find') = 'string' then pargs -> 'find' end,
      'offset', case when jsonb_typeof(pargs -> 'offset') = 'number' then pargs -> 'offset' end),
    'question', 'Does the stored span, read as a quoted data block, name this place and support a waypoint there? Answer supported, contradicted (with a counter span from a source you fetched) or unverifiable.'));
  insert into public.editorial_gaps (title, description, kind, priority, status, task_type, queue_state, origin, topic_id,
                                     parent_gap_id, dedupe_key, contract, context_type, context_voyage, context_waypoint_seq, context_place)
  select format('Review the evidence for delivery #%s', t.id), 'Independent review of a stored span. You may not review your own delivery.',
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

-- URL comparison for the receipt check: lowercase scheme and host, trailing slashes stripped, nothing
-- else. MUST equal normUrl() in lib/taskReviewTool.ts. Null (not http/https, empty host) fails closed.
create or replace function public.editorial_norm_url(p_url text)
returns text language sql immutable
set search_path = pg_catalog, public, pg_temp
as $$
  select case when m is null or m[2] = '' then null
    else rtrim(lower(m[1]) || '://' || lower(m[2]) || m[3], '/') end
  from (select regexp_match(p_url, '^(https?)://([^/?#]*)(.*)$', 'i') as m) x
$$;
revoke all on function public.editorial_norm_url(text) from public;
grant execute on function public.editorial_norm_url(text) to terraveler_service;

-- The 14-argument form (before p_source_consultation_id) had no receipt gate: never leave it callable.
drop function if exists public.editorial_record_review(bigint, bigint, text, text, jsonb, boolean, jsonb, text, uuid[], text, text, text, jsonb, text);

-- 3. The review itself.
--   p_counter: {"items":[span evidence]} copied by the server from the receipt (contradicted only).
--   p_producer_family / p_reviewer_family: derived by the server from declared_model via
--   vocab/model_families.json. Self-declared and unverifiable: recorded, never a guarantee. For a crew
--   reviewer the declared model must equal its registered model, so its family is verified.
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
begin
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9_-]{16,100}$' then
    return jsonb_build_object('error', 'request_id must be 16 to 100 characters of letters, digits, _ or -.');
  end if;
  if p_verdict is null or p_verdict not in ('supported', 'contradicted', 'unverifiable')
     or p_check_passed is null or p_check_result is null or coalesce(p_check_version, '') = ''
     or coalesce(p_reviewer_family, '') !~ '^[a-z]{2,20}$' or coalesce(p_producer_family, '') !~ '^[a-z]{2,20}$' then
    return jsonb_build_object('error', 'invalid review record.');
  end if;
  -- Same pattern as lib/taskReviewTool.ts (MODEL): the model name is a label, never free text.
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

  -- Independence is checked first and refuses outright: nothing is recorded, the claim is released.
  refusal := public.editorial_review_refusal(a.id, target_id);
  if refusal is not null then
    update public.editorial_gaps set status = 'open', queue_state = 'open', claim_expires_at = null,
           claimed_by = null, claimed_by_contributor_id = null, claimed_at = null where id = g.id;
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'contributor:' || a.handle, 'review-refused', null,
        jsonb_build_array(jsonb_build_array('INFO', 0, format('review task #%s: contributor refused as reviewer of delivery #%s (not independent)', g.id, target_id))), p_carta);
    return jsonb_build_object('error', refusal, 'refused', true);
  end if;
  if tg.queue_state is distinct from 'in_review' then
    return jsonb_build_object('error', 'The target delivery is not awaiting review (flagged deliveries wait for the Desk).');
  end if;
  if exists (select 1 from jsonb_array_elements(t.evidence -> 'items') e where (e ->> 'injection_flag') = 'true') then
    return jsonb_build_object('error', 'The target delivery is flagged; only the Desk (a human) can accept it.');
  end if;

  -- A producer with no human anchor cannot be independently reviewed (the overlap test would be vacuous:
  -- one human could self-enrol an unlinked producer, review with a linked agent, link it later). A human decides.
  -- (A crew reviewer is operator-registered, so no outside human controls it: the concern does not arise.)
  if crew_model is null and not public.editorial_contributor_anchored(t.contributor_id) then
    update public.editorial_gaps set status = 'held', queue_state = 'delivered', claim_expires_at = null where id = tg.id;
    update public.editorial_gaps set status = 'done', queue_state = 'accepted', claim_expires_at = null where id = g.id;
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'review-queue', 'review-needs-desk', null,
        jsonb_build_array(jsonb_build_array('INFO', 0, format('delivery #%s: its producer is not anchored to a human, so no agent review can accept or reject it; the Desk (a human) decides', t.id))), p_carta);
    return jsonb_build_object('error', 'The producer of this delivery is not linked to a human; it has been routed to the Desk.', 'routed_to_desk', true);
  end if;

  -- Nobody judges a span without having opened its source: supported and contradicted must cite the
  -- reviewer's OWN fetch_source_text receipt of the target's source URL (owner rows, slice 9).
  if p_verdict in ('supported', 'contradicted') and not exists (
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
  -- contradicted must carry a counter span that passed; the other verdicts carry none.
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
      coalesce(p_mcp_consultation_ids, '{}'), p_check_version, p_check_passed,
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

  -- The review task itself is done whatever the verdict (no rank, no decision row of its own).
  update public.editorial_gaps set status = 'done', queue_state = 'accepted', claim_expires_at = null where id = g.id;

  if p_verdict = 'supported' then
    decision := 'accepted';
    reason := format('%s supported the stored span (review delivery #%s, family_independent=%s).',
      case when crew_model is not null then 'Crew review' else 'Independent review' end, d.id, fam_ok::text);
    -- Anchored: for a non-crew reviewer an unanchored producer was routed to the Desk above, so this is true;
    -- for a crew reviewer it is the truth, and standing counts the delivery only if that was not false.
    insert into public.editorial_task_decisions(delivery_id, decision, actor, review_delivery_id, reason, producer_anchored)
      values (t.id, 'accepted', actor_prefix || a.handle, d.id, reason, public.editorial_contributor_anchored(t.contributor_id));
    update public.editorial_gaps set status = 'done', queue_state = 'accepted', accepted_delivery_id = t.id, claim_expires_at = null where id = tg.id;
  elsif p_verdict = 'contradicted' and exists (select 1 from jsonb_array_elements(p_counter -> 'items') e where (e ->> 'injection_flag') = 'true') then
    -- A counter span that resembles an instruction never rejects another's delivery by itself: a human decides.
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
    -- status 'done' (closed): an 'open' row would be claimable again by the legacy claim path.
    update public.editorial_gaps set status = 'done', queue_state = 'rejected', claim_expires_at = null where id = tg.id;
  else
    decision := 'unverifiable';
    nxt := public.editorial_open_review_task(t.id, p_carta);
    if (nxt ->> 'capped') = 'true' then
      -- Three unverifiable rounds: flag it for the Desk and take it off the review path.
      update public.editorial_gaps set status = 'held', queue_state = 'delivered', claim_expires_at = null where id = tg.id;
      insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
        values (null, 'review-queue', 'review-needs-desk', null,
          jsonb_build_array(jsonb_build_array('INFO', 0, format('delivery #%s: three independent reviews could not verify it; the Desk (a human) decides', t.id))), p_carta);
    end if;
  end if;

  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'contributor:' || a.handle, 'task-reviewed', null,
      jsonb_build_array(jsonb_build_array('INFO', 0,
        format('review task #%s delivery #%s: %s for delivery #%s (%s; family_independent=%s)', g.id, d.id, p_verdict, t.id, decision, fam_ok::text))), p_carta);

  return jsonb_build_object('delivery_id', d.id, 'check_passed', true, 'verdict', p_verdict, 'decision', decision,
    'target_delivery_id', t.id, 'queue_state', 'accepted', 'family_independent', fam_ok, 'replayed', false,
    'next_review', nxt);
end;
$$;
revoke all on function public.editorial_record_review(bigint, bigint, text, text, jsonb, boolean, jsonb, text, uuid[], text, text, text, uuid, jsonb, text) from public;
grant execute on function public.editorial_record_review(bigint, bigint, text, text, jsonb, boolean, jsonb, text, uuid[], text, text, text, uuid, jsonb, text) to terraveler_service;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function public.editorial_record_review(bigint, bigint, text, text, jsonb, boolean, jsonb, text, uuid[], text, text, text, uuid, jsonb, text) from %I', r);
      execute format('revoke all on function public.editorial_open_review_task(bigint, text) from %I', r);
      execute format('revoke all on function public.editorial_review_refusal(bigint, bigint) from %I', r);
      execute format('revoke all on function public.editorial_crew_reviewer_model(bigint) from %I', r);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
