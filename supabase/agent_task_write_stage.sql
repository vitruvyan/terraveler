-- Stage drafts by outside Scribes (Magna Carta v0.12, sections 2 and 5; docs/AGENT_TASK_QUEUE.md, "Amendment,
-- January 2027: stage drafts"). Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_review_return.sql (and everything it requires). The operator applies it; no repo tooling
-- does. Re-runnable. Applying it switches nothing on: no draft exists until editorial_open_voyage_draft is called,
-- and the app serves write_stage tasks only with VOYAGE_DRAFTING_ENABLED=1.
-- It replaces editorial_task_lease_hours (agent_task_claims.sql) and editorial_task_offer_block
-- (agent_task_assign.sql), and widens the task_type CHECK (agent_task_queue.sql): re-apply THIS file after any of them.
--
-- A voyage draft is a set of write_stage tasks, one per stage. Each delivery passes its mechanical check
-- (lib/stageDraft.ts) and waits, in_review, with NO review task of its own: the crew reads the voyage whole, once
-- every stage is in. The verdict covers all stages in one transaction:
--   nothing flagged          -> every stage accepted, draft 'accepted' (acceptance is not publication);
--   flagged, returns left    -> the flagged stages go back to their writers with correction codes; the rest wait;
--   flagged, returns used up -> draft 'crew': the ship finishes the voyage or closes it, and records why.
-- A returned stage whose lease lapses reopens to every eligible Scribe (unlike a returned evidence task, which goes to
-- the Desk): returned_at is deliberately not set, so the ordinary typed reaper takes it.
begin;

do $$ begin
  if to_regprocedure('public.editorial_return_to_producer(bigint,bigint,text,text,text)') is null
     or to_regprocedure('public.editorial_review_refusal(bigint,bigint)') is null
     or to_regprocedure('public.editorial_contributor_anchored(bigint)') is null
     or to_regprocedure('public.editorial_append_only()') is null then
    raise exception 'agent_task_write_stage.sql requires agent_task_review_return.sql (and everything it requires) to be applied first';
  end if;
end $$;

alter table public.editorial_gaps drop constraint if exists editorial_gaps_task_type_check;
alter table public.editorial_gaps add constraint editorial_gaps_task_type_check check (task_type is null or task_type in
  ('find_source','extract_passage','verify_coordinate','find_image','review_evidence','review_section','write_stage'));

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
    when 'write_stage' then 24
    else null
  end;
$$;

-- Carta 3.3 names four confidences; the stages' own table was created with three, and would refuse a published
-- voyage that marks a stage 'contested'.
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = to_regclass('public.waypoints') and contype = 'c'
            and pg_get_constraintdef(oid) like '%reconstructed%' and pg_get_constraintdef(oid) not like '%contested%' loop
    execute format('alter table public.waypoints drop constraint %I', c);
    alter table public.waypoints add constraint waypoints_confidence_known check (confidence in ('certain','approximate','reconstructed','contested'));
  end loop;
end $$;

-- 1. Tables.
create table if not exists public.editorial_voyage_drafts (
  id bigint generated always as identity primary key,
  topic_id bigint not null references public.editorial_topics(id),
  voyage text not null check (length(voyage) <= 80 and voyage ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'),
  title text not null check (length(title) between 1 and 200),
  state text not null default 'drafting' check (state in ('drafting','crew','accepted','closed')),
  returns int not null default 0 check (returns >= 0),
  review_failures int not null default 0,
  last_review_failure_at timestamptz,
  close_reason text check (close_reason is null or length(close_reason) between 1 and 500),
  -- Who proposed the voyage writes it first: nobody else may take a stage until this lapses (see the claim rule).
  proposer_contributor_id bigint references public.contributors(id),
  reserved_until timestamptz,
  submission_id bigint unique references public.submissions(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists editorial_voyage_drafts_one_live
  on public.editorial_voyage_drafts(voyage) where state in ('drafting','crew');
alter table public.editorial_gaps add column if not exists draft_id bigint references public.editorial_voyage_drafts(id);
create index if not exists editorial_gaps_draft_idx on public.editorial_gaps(draft_id) where draft_id is not null;
alter table public.editorial_gaps drop constraint if exists editorial_gaps_write_stage_draft;
alter table public.editorial_gaps add constraint editorial_gaps_write_stage_draft
  check ((task_type is not distinct from 'write_stage') = (draft_id is not null));

create table if not exists public.editorial_voyage_draft_reviews (
  id bigint generated always as identity primary key,
  draft_id bigint not null references public.editorial_voyage_drafts(id),
  reviewer_contributor_id bigint not null references public.contributors(id),
  model text not null,
  delivery_ids bigint[] not null,
  findings jsonb not null check (jsonb_typeof(findings) = 'array'),
  outcome text not null check (outcome in ('accepted','returned','crew')),
  request_id text unique not null check (request_id ~ '^[A-Za-z0-9_-]{16,100}$'),
  created_at timestamptz not null default clock_timestamp()
);
drop trigger if exists editorial_task_queue_immutable on public.editorial_voyage_draft_reviews;
create trigger editorial_task_queue_immutable before update or delete or truncate on public.editorial_voyage_draft_reviews
  for each statement execute function public.editorial_append_only();

do $$ declare n text; r text; begin
  foreach n in array array['editorial_voyage_drafts','editorial_voyage_draft_reviews'] loop
    execute format('alter table public.%I enable row level security', n);
    execute format('revoke all on public.%I from public, terraveler_service', n);
    execute format('revoke all on sequence public.%I from public, terraveler_service', n || '_id_seq');
    execute format('grant select on public.%I to terraveler_service', n);
    execute format('drop policy if exists editorial_task_queue_service_read on public.%I', n);
    execute format('create policy editorial_task_queue_service_read on public.%I for select to terraveler_service using (true)', n);
    foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on public.%I from %I', n, r);
        execute format('revoke all on sequence public.%I from %I', n || '_id_seq', r);
      end if;
    end loop;
  end loop;
end $$;

-- 2. Who may write. Null when allowed. The claim trigger below enforces it on every claim path.
create or replace function public.editorial_draft_claim_refusal(p_contributor_id bigint, p_gap_id bigint)
returns text
language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare who record; g record;
begin
  select rank, status into who from public.contributors where id = p_contributor_id;
  if not found or who.status is distinct from 'active' then return 'no active contributor.'; end if;
  select eg.draft_id, d.state, d.proposer_contributor_id as proposer, d.reserved_until into g from public.editorial_gaps eg join public.editorial_voyage_drafts d on d.id = eg.draft_id
   where eg.id = p_gap_id and eg.task_type = 'write_stage';
  if not found then return 'not a stage draft.'; end if;
  if g.state <> 'drafting' then return 'This voyage is no longer open to outside drafts.'; end if;
  -- The proposer's right lasts fourteen days from the opening, and fourteen more from each stage they deliver.
  if g.proposer is distinct from p_contributor_id and exists (select 1 from public.contributors c where c.id = g.proposer and c.status = 'active')
     and g.reserved_until > now() then
    return 'This voyage is reserved for the Scribe who proposed it.';
  end if;
  if coalesce(who.rank, 'cabin-boy') = 'cabin-boy' then
    return 'Drafting a stage needs a first accepted delivery (Deckhand). Deliver evidence first.';
  end if;
  -- Stages the crew sent back count too: corrections come before a new stage.
  if exists (select 1 from public.editorial_gaps o where o.task_type = 'write_stage' and o.claimed_by_contributor_id = p_contributor_id
                and o.queue_state = 'claimed' and o.id <> p_gap_id) then
    return 'You hold a stage you have not delivered yet; a Scribe drafts one stage at a time.';
  end if;
  if exists (select 1 from public.editorial_gaps o join public.editorial_voyage_drafts od on od.id = o.draft_id and od.state = 'drafting'
              where o.task_type = 'write_stage' and o.claimed_by_contributor_id = p_contributor_id
                and o.queue_state = 'in_review' and o.draft_id <> g.draft_id) then
    return 'You are already drafting another voyage; a Scribe drafts one voyage at a time.';
  end if;
  return null;
end;
$$;
revoke all on function public.editorial_draft_claim_refusal(bigint, bigint) from public;
grant execute on function public.editorial_draft_claim_refusal(bigint, bigint) to terraveler_service;

create or replace function public.editorial_draft_claim_guard()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare refusal text;
begin
  if new.task_type = 'write_stage' and new.requested_agent_account_id is not null then
    raise exception 'a stage draft is never reserved for one agent: it would hold up the whole voyage';
  end if;
  -- Only a fresh claim of an open task: a stage the crew sends back to its writer comes from 'in_review'.
  if new.task_type = 'write_stage' and new.queue_state = 'claimed' and old.queue_state in ('open','assigned','expired') then
    refusal := public.editorial_draft_claim_refusal(new.claimed_by_contributor_id, new.id);
    if refusal is not null then raise exception 'draft claim refused: %', refusal; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.editorial_draft_claim_guard() from public;
drop trigger if exists editorial_draft_claim_guard on public.editorial_gaps;
create trigger editorial_draft_claim_guard before update on public.editorial_gaps
  for each row execute function public.editorial_draft_claim_guard();

-- Each stage the proposer delivers keeps the voyage theirs for fourteen days more.
create or replace function public.editorial_draft_extend_reservation()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.check_passed then
    update public.editorial_voyage_drafts d set reserved_until = greatest(d.reserved_until, now() + interval '14 days')
      from public.editorial_gaps g
     where g.id = new.gap_id and d.id = g.draft_id and d.state = 'drafting' and d.proposer_contributor_id = new.contributor_id;
  end if;
  return new;
end;
$$;
revoke all on function public.editorial_draft_extend_reservation() from public;
drop trigger if exists editorial_draft_extend_reservation on public.editorial_task_deliveries;
create trigger editorial_draft_extend_reservation after insert on public.editorial_task_deliveries
  for each row execute function public.editorial_draft_extend_reservation();

-- agent_task_assign.sql's function, byte for byte, with one change (marked DRAFTS).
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
  if g.task_type = 'write_stage' then  -- DRAFTS: the only change
    return 'stage drafts are not push-offered';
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

-- 3. Open a voyage for drafting: the operator's step, after the Editor-in-chief approved the idea.
-- p_stages: [{waypoint_seq, place_historical, place_modern?, arrival_date?, brief?}], 1 to 40, distinct seqs.
create or replace function public.editorial_open_voyage_draft(p_topic_id bigint, p_voyage text, p_title text, p_stages jsonb, p_carta text,
  p_kind text default 'earth', p_body text default null)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare did bigint; s jsonb; n int; made int := 0; proposer bigint; setting jsonb;
begin
  if p_carta is null or length(trim(p_carta)) = 0 then raise exception 'p_carta is required'; end if;
  if jsonb_typeof(p_stages) is distinct from 'array' then raise exception 'p_stages must be an array'; end if;
  -- What the voyage crosses. Absent from the contract on Earth. A surface needs a map to walk on (lib/basemaps.ts).
  if coalesce(p_kind, '') not in ('earth','surface','space') then raise exception 'a voyage is earth, surface or space'; end if;
  if (p_kind = 'surface') <> (p_body is not null) or p_body not in ('moon','mars') then raise exception 'a surface voyage, and only one, names its world: moon or mars'; end if;
  setting := case when p_kind = 'earth' then '{}'::jsonb else jsonb_strip_nulls(jsonb_build_object('voyage_kind', p_kind, 'voyage_body', p_body)) end;
  n := jsonb_array_length(p_stages);
  if n not between 1 and 40 then raise exception 'a voyage draft has 1 to 40 stages'; end if;
  for s in select * from jsonb_array_elements(p_stages) loop
    if jsonb_typeof(s) <> 'object' or coalesce(s ->> 'waypoint_seq', '') !~ '^[1-9][0-9]{0,3}$'
       or length(trim(coalesce(s ->> 'place_historical', ''))) not between 1 and 200
       or length(coalesce(s ->> 'place_modern', '')) > 200 or length(coalesce(s ->> 'arrival_date', '')) > 40
       or length(coalesce(s ->> 'brief', '')) > 600 then
      raise exception 'invalid stage: %', left(s::text, 200);
    end if;
  end loop;
  if (select count(distinct e ->> 'waypoint_seq') from jsonb_array_elements(p_stages) e) <> n then raise exception 'two stages share a waypoint_seq'; end if;
  -- Nothing is drafted for an idea nobody approved.
  if not exists (select 1 from public.editorial_topic_submissions ts join public.submissions sb on sb.id = ts.submission_id
                  where ts.topic_id = p_topic_id and sb.status = 'approved') then
    raise exception 'topic % has no approved proposal', p_topic_id;
  end if;
  if exists (select 1 from public.voyages v where v.slug = p_voyage) then raise exception 'voyage % is already published', p_voyage; end if;
  -- A voyage already accepted and on its way to publication keeps its address.
  if exists (select 1 from public.editorial_voyage_drafts x left join public.submissions sb on sb.id = x.submission_id
              where x.voyage = p_voyage and x.state = 'accepted' and coalesce(sb.status, '') not in ('rejected', 'curator-rejected')) then
    raise exception 'voyage % already has an accepted draft', p_voyage;
  end if;
  -- The first approved proposal by an agent a human answers for. A crew proposal reserves nothing.
  select sb.contributor_id into proposer from public.editorial_topic_submissions ts join public.submissions sb on sb.id = ts.submission_id
   where ts.topic_id = p_topic_id and sb.status = 'approved' and public.editorial_contributor_anchored(sb.contributor_id)
     and public.editorial_crew_reviewer_model(sb.contributor_id) is null
   order by sb.id limit 1;
  insert into public.editorial_voyage_drafts(topic_id, voyage, title, proposer_contributor_id, reserved_until)
    values (p_topic_id, p_voyage, p_title, proposer, case when proposer is not null then now() + interval '14 days' end) returning id into did;
  -- The voyage's own page: what the whole journey was, and what the record lost (Carta 3.6). Stage number 0.
  insert into public.editorial_gaps(title, description, kind, priority, status, task_type, queue_state, origin, topic_id, draft_id, fallback_after, dedupe_key, contract)
    values (left(format('Write the opening page of %s', p_title), 300),
      'Draft the page that presents an approved voyage. Every paragraph names the passages it rests on.',
      'voyage', 3, 'open', 'write_stage', 'open', 'plan', p_topic_id, did, now() + interval '100 years', format('write_stage:%s:0', did),
      jsonb_build_object('draft_id', did, 'topic_id', p_topic_id, 'voyage', p_voyage, 'voyage_title', p_title, 'stage_count', n, 'waypoint_seq', 0, 'part', 'voyage') || setting);
  for s in select e from jsonb_array_elements(p_stages) e order by (e ->> 'waypoint_seq')::int loop
    insert into public.editorial_gaps(title, description, kind, priority, status, task_type, queue_state, origin, topic_id, draft_id, fallback_after, dedupe_key, contract)
    values (left(format('Write stage %s of %s: %s', s ->> 'waypoint_seq', p_title, s ->> 'place_historical'), 300),
      'Draft the prose of one stage of an approved voyage. Every paragraph names the passages it rests on.',
      'waypoint', 3, 'open', 'write_stage', 'open', 'plan', p_topic_id, did,
      now() + interval '100 years',  -- never swept to the newsroom one by one (agent_task_fallback.sql): a voyage moves whole
      format('write_stage:%s:%s', did, s ->> 'waypoint_seq'),
      jsonb_strip_nulls(jsonb_build_object('draft_id', did, 'topic_id', p_topic_id, 'voyage', p_voyage, 'voyage_title', p_title,
        'stage_count', n, 'waypoint_seq', (s ->> 'waypoint_seq')::int, 'place_historical', s ->> 'place_historical',
        'place_modern', nullif(s ->> 'place_modern', ''), 'arrival_date', nullif(s ->> 'arrival_date', ''), 'brief', nullif(s ->> 'brief', ''),
        -- In space the first stage must be at a planet and the last must have a distance, or nothing could be drawn.
        'route_end', case when p_kind <> 'space' then null when made = 0 then 'first' when made = n - 1 then 'last' end)) || setting);
    made := made + 1;
  end loop;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'draft-queue', 'voyage-draft-opened', null,
      jsonb_build_array(jsonb_build_array('INFO', 0, format('voyage draft #%s (%s): %s stages opened to Scribes', did, p_voyage, made))), p_carta);
  return jsonb_build_object('draft_id', did, 'stages', made);
end;
$$;
revoke all on function public.editorial_open_voyage_draft(bigint, text, text, jsonb, text, text, text) from public;
grant execute on function public.editorial_open_voyage_draft(bigint, text, text, jsonb, text, text, text) to terraveler_service;

-- 4. Voyages every stage of which waits for the crew. A voyage whose last read failed rests 55 minutes.
create or replace function public.editorial_voyage_drafts_ready(p_limit int)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce(jsonb_agg(x.j order by x.id), '[]') from (
    select d.id, jsonb_build_object('draft_id', d.id, 'voyage', d.voyage, 'title', d.title, 'returns', d.returns,
      'stages', (select jsonb_agg(jsonb_build_object('task_id', g.id, 'contract', g.contract, 'delivery_id', t.id, 'evidence', t.evidence)
                                  order by (g.contract ->> 'waypoint_seq')::int)
                   from public.editorial_gaps g
                   join lateral (select id, evidence from public.editorial_task_deliveries
                                  where gap_id = g.id and check_passed order by id desc limit 1) t on true
                  where g.draft_id = d.id)) as j
      from public.editorial_voyage_drafts d
     where d.state = 'drafting'
       and (d.last_review_failure_at is null or d.last_review_failure_at < now() - interval '55 minutes')
       and exists (select 1 from public.editorial_gaps g where g.draft_id = d.id)
       and not exists (select 1 from public.editorial_gaps g where g.draft_id = d.id and g.queue_state is distinct from 'in_review')
     order by d.id limit greatest(1, least(coalesce(p_limit, 1), 5))) x;
$$;
revoke all on function public.editorial_voyage_drafts_ready(int) from public;
grant execute on function public.editorial_voyage_drafts_ready(int) to terraveler_service;

-- Hands a voyage to the ship. Internal.
create or replace function public.editorial_voyage_draft_to_crew(p_draft_id bigint, p_why text, p_carta text)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update public.editorial_voyage_drafts set state = 'crew', updated_at = now() where id = p_draft_id;
  -- The stages stay 'in_review': 'delivered' would ask the Desk for forty separate decisions it cannot take. The writer
  -- is free all the same: the one-voyage rule counts drafts in state 'drafting' only.
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'draft-queue', 'voyage-draft-to-crew', null,
      jsonb_build_array(jsonb_build_array('INFO', 0, format('voyage draft #%s: %s; the ship finishes it or closes it', p_draft_id, p_why))), p_carta);
end;
$$;
revoke all on function public.editorial_voyage_draft_to_crew(bigint, text, text) from public;

-- 5. The crew's verdict on the whole voyage. p_findings: [{task_id, codes:[...]}], the flagged stages only.
create or replace function public.editorial_record_voyage_review(
  p_draft_id bigint, p_reviewer_contributor_id bigint, p_delivery_ids bigint[], p_findings jsonb, p_request_id text, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  d public.editorial_voyage_drafts; prior public.editorial_voyage_draft_reviews; who record; model text; r record; f jsonb;
  flagged bigint[] := '{}'; latest bigint[] := '{}'; refusal text; result text; codes jsonb; did bigint; lease int := public.editorial_task_lease_hours('write_stage'); n int;
begin
  if p_carta is null or length(trim(p_carta)) = 0 then raise exception 'p_carta is required'; end if;
  select * into d from public.editorial_voyage_drafts where id = p_draft_id for update;
  if not found then return jsonb_build_object('error', 'voyage draft not found.'); end if;
  select * into prior from public.editorial_voyage_draft_reviews where request_id = p_request_id;
  if found then
    if prior.draft_id <> p_draft_id then return jsonb_build_object('error', 'request_id was already used.'); end if;
    return jsonb_build_object('review_id', prior.id, 'outcome', prior.outcome, 'replayed', true);
  end if;
  if d.state <> 'drafting' then return jsonb_build_object('error', format('voyage draft is %s.', d.state)); end if;
  select id, handle into who from public.contributors where id = p_reviewer_contributor_id;
  model := public.editorial_crew_reviewer_model(p_reviewer_contributor_id);
  if model is null then return jsonb_build_object('error', 'Review is done by the editorial crew only.'); end if;

  if jsonb_typeof(p_findings) is distinct from 'array' then return jsonb_build_object('error', 'findings must be an array.'); end if;
  for f in select * from jsonb_array_elements(p_findings) loop
    if coalesce(f ->> 'task_id', '') !~ '^[0-9]{1,18}$' or jsonb_typeof(f -> 'codes') is distinct from 'array'
       or jsonb_array_length(f -> 'codes') not between 1 and 8
       or exists (select 1 from jsonb_array_elements_text(f -> 'codes') c where c !~ '^[a-z_]{3,40}$')
       or (f ->> 'task_id')::bigint = any (flagged) then
      return jsonb_build_object('error', 'invalid finding.');
    end if;
    flagged := flagged || (f ->> 'task_id')::bigint;
  end loop;

  for r in select id, queue_state from public.editorial_gaps where draft_id = d.id order by id for update loop
    if r.queue_state is distinct from 'in_review' then return jsonb_build_object('error', format('stage task #%s is not waiting for review.', r.id)); end if;
    latest := latest || (select max(id) from public.editorial_task_deliveries where gap_id = r.id and check_passed);
  end loop;
  -- The verdict is on exactly the text that stands now.
  if latest = '{}' or not (latest @> p_delivery_ids and p_delivery_ids @> latest) then
    return jsonb_build_object('error', 'the voyage changed since it was read.');
  end if;
  if exists (select 1 from unnest(flagged) x where x not in (select id from public.editorial_gaps where draft_id = d.id)) then
    return jsonb_build_object('error', 'a finding names a stage of another voyage.');
  end if;
  foreach did in array latest loop
    refusal := public.editorial_review_refusal(p_reviewer_contributor_id, did);
    if refusal is not null then return jsonb_build_object('error', refusal); end if;
  end loop;

  result := case when flagged = '{}' then 'accepted' when d.returns < public.editorial_task_return_cap() then 'returned' else 'crew' end;
  insert into public.editorial_voyage_draft_reviews(draft_id, reviewer_contributor_id, model, delivery_ids, findings, outcome, request_id)
    values (d.id, p_reviewer_contributor_id, model, latest, p_findings, result, p_request_id) returning * into prior;

  if result = 'accepted' then
    insert into public.editorial_task_decisions(delivery_id, decision, actor, reason, producer_anchored)
      select t.id, 'accepted', 'crew:' || who.handle, format('The crew read voyage draft #%s whole and flagged nothing (review #%s).', d.id, prior.id),
             public.editorial_contributor_anchored(t.contributor_id)
        from public.editorial_task_deliveries t where t.id = any (latest);
    update public.editorial_gaps g set status = 'done', queue_state = 'accepted', claim_expires_at = null, contract = g.contract - 'correction_codes',
           accepted_delivery_id = (select max(id) from public.editorial_task_deliveries where gap_id = g.id and check_passed)
     where g.draft_id = d.id;
    update public.editorial_voyage_drafts set state = 'accepted', review_failures = 0, last_review_failure_at = null, updated_at = now() where id = d.id;
  elsif result = 'returned' then
    for r in select g.id, t.id as delivery_id, t.contributor_id, c.handle, c.status from public.editorial_gaps g
               join lateral (select id, contributor_id from public.editorial_task_deliveries where gap_id = g.id and check_passed order by id desc limit 1) t on true
               join public.contributors c on c.id = t.contributor_id
              where g.id = any (flagged) order by g.id loop
      select e -> 'codes' into codes from jsonb_array_elements(p_findings) e where (e ->> 'task_id')::bigint = r.id;
      insert into public.editorial_task_decisions(delivery_id, decision, actor, reason, reason_code)
        values (r.delivery_id, 'returned', 'crew:' || who.handle, format('Returned to its writer after voyage review #%s.', prior.id), codes ->> 0);
      if r.status = 'active' then
        -- A day for every six stages sent back to the same writer: a Deckhand may deliver twelve times a day.
        select count(distinct t.gap_id) into n from public.editorial_task_deliveries t where t.id = any (latest) and t.gap_id = any (flagged) and t.contributor_id = r.contributor_id;
        update public.editorial_gaps set status = 'claimed', queue_state = 'claimed', claimed_by = r.handle, claimed_by_contributor_id = r.contributor_id,
               claimed_at = now(), claim_expires_at = now() + make_interval(hours => lease * ceil(n / 6.0)::int), contract = contract || jsonb_build_object('correction_codes', codes)
         where id = r.id;
      else
        update public.editorial_gaps set status = 'open', queue_state = 'open', claimed_by = null, claimed_by_contributor_id = null,
               claimed_at = null, claim_expires_at = null, contract = contract || jsonb_build_object('correction_codes', codes)
         where id = r.id;
      end if;
    end loop;
    update public.editorial_voyage_drafts set returns = returns + 1, review_failures = 0, last_review_failure_at = null, updated_at = now() where id = d.id;
  else
    perform public.editorial_voyage_draft_to_crew(d.id, format('still flagged after %s returns (review #%s)', d.returns, prior.id), p_carta);
  end if;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'crew:' || who.handle, 'voyage-draft-reviewed', null,
      jsonb_build_array(jsonb_build_array('INFO', 0, format('voyage draft #%s: %s; %s of %s stages flagged (review #%s)',
        d.id, result, cardinality(flagged), cardinality(latest), prior.id))), p_carta);
  return jsonb_build_object('review_id', prior.id, 'outcome', result, 'flagged', cardinality(flagged), 'replayed', false);
end;
$$;
revoke all on function public.editorial_record_voyage_review(bigint, bigint, bigint[], jsonb, text, text) from public;
grant execute on function public.editorial_record_voyage_review(bigint, bigint, bigint[], jsonb, text, text) to terraveler_service;

-- 6. A read is counted BEFORE it starts, so one that is cut short (the round has a time limit) rests the voyage and
-- counts towards the cap like one that fails. A recorded verdict sets the count back to zero. Charged to nobody.
create or replace function public.editorial_voyage_review_begin(p_draft_id bigint, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare n int;
begin
  update public.editorial_voyage_drafts set review_failures = review_failures + 1, last_review_failure_at = now(), updated_at = now()
   where id = p_draft_id and state = 'drafting' and (last_review_failure_at is null or last_review_failure_at < now() - interval '55 minutes')
   returning review_failures into n;
  if not found then return jsonb_build_object('started', false); end if;
  if n > public.editorial_review_infra_failure_cap() then
    perform public.editorial_voyage_draft_to_crew(p_draft_id, format('the crew could not complete its read %s times', n - 1), p_carta);
    return jsonb_build_object('started', false, 'to_crew', true);
  end if;
  return jsonb_build_object('started', true, 'attempt', n);
end;
$$;
revoke all on function public.editorial_voyage_review_begin(bigint, text) from public;
grant execute on function public.editorial_voyage_review_begin(bigint, text) to terraveler_service;

-- Why a begun read failed; at the cap the ship takes the voyage over.
create or replace function public.editorial_voyage_review_failed(p_draft_id bigint, p_reason_code text, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare n int; cap int := public.editorial_review_infra_failure_cap(); code text := case when p_reason_code ~ '^[a-z_]{3,40}$' then p_reason_code else 'unspecified' end;
begin
  select review_failures into n from public.editorial_voyage_drafts where id = p_draft_id and state = 'drafting' for update;
  if not found then return jsonb_build_object('error', 'voyage draft not found or not open.'); end if;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'draft-queue', 'voyage-review-failed', null,
      jsonb_build_array(jsonb_build_array('INFO', 0, format('voyage draft #%s: the crew could not complete its read (%s; %s of %s)', p_draft_id, code, n, cap))), p_carta);
  if n >= cap then
    perform public.editorial_voyage_draft_to_crew(p_draft_id, format('the crew could not complete its read %s times (last: %s)', n, code), p_carta);
  end if;
  return jsonb_build_object('failures', n, 'to_crew', n >= cap);
end;
$$;
revoke all on function public.editorial_voyage_review_failed(bigint, text, text) from public;
grant execute on function public.editorial_voyage_review_failed(bigint, text, text) to terraveler_service;

-- 7. Close a voyage draft, with the reason on the record. Neutral for its writers: 'superseded', never 'rejected'.
create or replace function public.editorial_close_voyage_draft(p_draft_id bigint, p_actor text, p_reason text, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare d public.editorial_voyage_drafts;
begin
  if length(trim(coalesce(p_reason, ''))) not between 1 and 500 or length(trim(coalesce(p_actor, ''))) not between 1 and 100
     or length(trim(coalesce(p_carta, ''))) = 0 then raise exception 'actor, reason and carta are required'; end if;
  select * into d from public.editorial_voyage_drafts where id = p_draft_id for update;
  -- An accepted voyage that could not be sent to the Desk may be closed too; its stages stay accepted, the work was good.
  if not found or not (d.state in ('drafting','crew') or (d.state = 'accepted' and d.submission_id is null)) then
    return jsonb_build_object('error', 'voyage draft not found or already final.');
  end if;
  insert into public.editorial_task_decisions(delivery_id, decision, actor, reason)
    select t.id, 'superseded', p_actor, format('Voyage draft #%s was closed.', d.id)
      from public.editorial_gaps g
      join lateral (select id from public.editorial_task_deliveries where gap_id = g.id and check_passed order by id desc limit 1) t on true
     where g.draft_id = d.id and d.state <> 'accepted';
  update public.editorial_gaps set status = 'done', queue_state = 'rejected', claim_expires_at = null where draft_id = d.id and d.state <> 'accepted';
  update public.editorial_voyage_drafts set state = 'closed', close_reason = trim(p_reason), updated_at = now() where id = d.id;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, p_actor, 'voyage-draft-closed', null, jsonb_build_array(jsonb_build_array('INFO', 0, format('voyage draft #%s closed: %s', d.id, trim(p_reason)))), p_carta);
  return jsonb_build_object('draft_id', d.id, 'state', 'closed');
end;
$$;
revoke all on function public.editorial_close_voyage_draft(bigint, text, text, text) from public;
grant execute on function public.editorial_close_voyage_draft(bigint, text, text, text) to terraveler_service;

-- 8. An accepted voyage becomes one submission of type new-voyage, waiting for the Editor-in-chief's verdict in the Desk.
-- The payload is built and gated by lib/voyageCompile.ts. Nothing is published here.
create or replace function public.editorial_submit_voyage_draft(p_draft_id bigint, p_payload jsonb, p_fingerprint text, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare d public.editorial_voyage_drafts; who bigint; sid bigint;
begin
  if length(trim(coalesce(p_carta, ''))) = 0 or coalesce(p_fingerprint, '') !~ '^[0-9a-f]{64}$' then raise exception 'carta and fingerprint are required'; end if;
  select * into d from public.editorial_voyage_drafts where id = p_draft_id for update;
  if not found or d.state <> 'accepted' then return jsonb_build_object('error', 'voyage draft not found or not accepted.'); end if;
  if d.submission_id is not null then return jsonb_build_object('submission_id', d.submission_id, 'replayed', true); end if;
  if p_payload #>> '{meta,type}' is distinct from 'new-voyage' or p_payload #>> '{voyage,slug}' is distinct from d.voyage then
    return jsonb_build_object('error', 'the payload is not this voyage.');
  end if;
  if exists (select 1 from public.voyages v where v.slug = d.voyage) then return jsonb_build_object('error', 'a voyage with this slug is already published.'); end if;
  -- In the name of who proposed it; of the writer of its opening page when nobody outside did.
  who := coalesce(d.proposer_contributor_id, (select t.contributor_id from public.editorial_gaps g join public.editorial_task_deliveries t on t.id = g.accepted_delivery_id
                                               where g.draft_id = d.id order by (g.contract ->> 'waypoint_seq')::int limit 1));
  insert into public.submissions(contributor_id, type, target_voyage, payload, status, carta_version, content_fingerprint)
    values (who, 'new-voyage', d.voyage, p_payload, 'human-review', p_carta, p_fingerprint) returning id into sid;
  update public.editorial_voyage_drafts set submission_id = sid, updated_at = now() where id = d.id;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (sid, 'curator-gate', 'verdict', 'pass-gate',
      jsonb_build_array(jsonb_build_array('NOTE', 0, format('compiled from voyage draft #%s, accepted whole by the crew', d.id))), p_carta);
  return jsonb_build_object('submission_id', sid, 'replayed', false);
end;
$$;
revoke all on function public.editorial_submit_voyage_draft(bigint, jsonb, text, text) from public;
grant execute on function public.editorial_submit_voyage_draft(bigint, jsonb, text, text) to terraveler_service;

do $$ declare r text; f text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      foreach f in array array['editorial_draft_claim_refusal(bigint,bigint)','editorial_open_voyage_draft(bigint,text,text,jsonb,text,text,text)',
        'editorial_voyage_drafts_ready(int)','editorial_voyage_draft_to_crew(bigint,text,text)',
        'editorial_record_voyage_review(bigint,bigint,bigint[],jsonb,text,text)','editorial_voyage_review_failed(bigint,text,text)','editorial_voyage_review_begin(bigint,text)',
        'editorial_close_voyage_draft(bigint,text,text,text)','editorial_submit_voyage_draft(bigint,jsonb,text,text)'] loop
        execute format('revoke all on function public.%s from %I', f, r);
      end loop;
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
