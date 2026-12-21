-- Idea dispatch, live effects (docs/IDEA_DISPATCH.md, slice 2). Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER editorial_workflow.sql, editorial_pipeline.sql, appeals.sql, agent_task_queue.sql,
-- agent_task_supply.sql and agent_task_find_image.sql. The operator applies it; no repo tooling does.
-- Re-runnable. Nothing calls these functions unless the operator runs scripts/dispatch_ideas.ts --apply
-- with IDEA_DISPATCH_ENABLED=1 (ops/editorial/idea-dispatch.sh).
--
-- Carta v0.9 §2: the Curator, or a triage agent under commission, assesses every proposal before work
-- begins. The dispatcher is that agent. It decides; it never publishes. What a commissioned draft becomes
-- is still ruled at the Desk.
--
-- 1. editorial_idea_dispatch: append-only decisions, server-sanitised text only. One per idea, save one case:
--    an idea the dispatcher left to the Desk and the Editor-in-chief then approved is decided again (round 2,
--    and so on), because his approval answers the referral and nothing else would act on it.
-- 2. editorial_record_idea_dispatch: records the decision and applies its status effect in one transaction
--    (reject and merge close the idea; tasks and commission approve it; desk moves it to human-review, the Desk's queue), with
--    an audit row by the dispatcher.
-- 3. editorial_dispatch_attach: attaches a tasks/commission idea to its project. ONE PROJECT PER VOYAGE:
--    every idea about a published voyage joins that voyage's single project (the binding the find_image and
--    find_source supplies already require); a new voyage gets its own project. No proposer words are copied.
-- 4. editorial_dispatch_gate / editorial_dispatch_record_start: a project's commissioned ideas start through the
--    mandatory editorial preparation (Wikipedia orientation via MCP, explicit plan, independent plan review) and
--    plan-pinned dispatch, never the legacy pipeline. The gate refuses while work is queued or running, without a
--    published voyage behind the project, past a rolling 24-hour cap, or unless all three worker roles have beaten
--    in the last 15 minutes. It returns the stored briefs, which the runner hands to the planner as framed data.
begin;

do $$
declare missing text;
begin
  select string_agg(n, ', ') into missing from unnest(array[
    'public.submissions', 'public.audit_log', 'public.voyages', 'public.waypoints', 'public.editorial_topics',
    'public.editorial_topic_submissions', 'public.editorial_pipeline_runs', 'public.editorial_tasks',
    'public.editorial_plans', 'public.editorial_plan_preparations', 'public.editorial_graph_runs']) n
   where to_regclass(n) is null;
  if missing is null and not exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                                      where ns.nspname = 'public' and p.proname = 'editorial_dispatch_plan') then
    missing := 'editorial_dispatch_plan (editorial_plan_dispatch.sql)';
  end if;
  if missing is null and not exists (select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
                                      where ns.nspname = 'public' and p.proname = 'editorial_append_only') then
    missing := 'editorial_append_only';
  end if;
  if missing is not null then
    raise exception 'idea_dispatch.sql requires editorial_workflow.sql, editorial_pipeline.sql, editorial_preparation.sql and editorial_plan_dispatch.sql first: missing %', missing;
  end if;
end $$;

-- ------------------------------------------------------------------ 1. the decisions
create table if not exists public.editorial_idea_dispatch (
  id bigint generated always as identity primary key,
  submission_id bigint not null references public.submissions(id),
  round smallint not null default 1 check (round between 1 and 20),
  decision text not null check (decision in ('reject', 'merge', 'tasks', 'commission', 'desk')),
  reason_code text not null check (reason_code ~ '^[a-z_]{1,40}$'),
  reason text not null check (length(reason) between 1 and 300),
  confidence text not null check (confidence in ('high', 'medium', 'low')),
  merge_into bigint references public.submissions(id),
  voyage text check (voyage is null or voyage ~ '^[a-z0-9][a-z0-9-]{0,98}$'),
  tasks jsonb not null default '[]'::jsonb check (jsonb_typeof(tasks) = 'array' and jsonb_array_length(tasks) <= 12),
  brief text check (brief is null or length(brief) between 1 and 1200),
  dispatcher jsonb not null check (jsonb_typeof(dispatcher) = 'object'),
  request_id text not null unique check (request_id ~ '^[A-Za-z0-9:_-]{8,160}$'),
  carta_version text not null,
  created_at timestamptz not null default clock_timestamp(),
  check ((decision = 'merge') = (merge_into is not null)),
  check ((decision = 'commission') = (brief is not null)),
  check ((decision = 'tasks') = (jsonb_array_length(tasks) > 0))
);

-- Installs from before rounds: one decision per idea was a unique column. A later round follows only a desk
-- referral the Editor-in-chief answered with an approval (editorial_record_idea_dispatch enforces it).
alter table public.editorial_idea_dispatch add column if not exists round smallint not null default 1 check (round between 1 and 20);
alter table public.editorial_idea_dispatch drop constraint if exists editorial_idea_dispatch_submission_id_key;
create unique index if not exists editorial_idea_dispatch_round_key on public.editorial_idea_dispatch(submission_id, round);

-- Which commissioned ideas a pipeline run covers, so each idea is written once.
-- An earlier draft of this table had a run_id column; refuse to build on it rather than drift.
do $$ begin
  if to_regclass('public.editorial_idea_dispatch_starts') is not null and not exists (
       select 1 from information_schema.columns where table_schema = 'public' and table_name = 'editorial_idea_dispatch_starts' and column_name = 'batch') then
    raise exception 'editorial_idea_dispatch_starts has an old shape: drop it (it holds no published state) and apply again';
  end if;
end $$;
create table if not exists public.editorial_idea_dispatch_starts (
  submission_id bigint primary key references public.submissions(id),
  batch text not null check (batch ~ '^idea-dispatch-t[0-9]{1,18}-[0-9a-f]{16}$'),
  topic_id bigint not null references public.editorial_topics(id),
  plan_id bigint,
  graph_run_id bigint,
  outcome text not null check (outcome in ('dispatched', 'plan_not_adequate', 'preparation_failed', 'dispatch_failed')),
  created_at timestamptz not null default clock_timestamp(),
  check ((outcome = 'dispatched') = (graph_run_id is not null))
);
-- A batch is opened by the gate before any preparation, and fixed from then on: whatever the Desk does to one
-- of its ideas later, every retry and the final record refer to the same ideas, so nothing is planned twice.
create table if not exists public.editorial_idea_dispatch_batches (
  batch text primary key check (batch ~ '^idea-dispatch-t[0-9]{1,18}-[0-9a-f]{16}$'),
  topic_id bigint not null references public.editorial_topics(id),
  ideas bigint[] not null check (cardinality(ideas) between 1 and 20),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists editorial_idea_dispatch_starts_time_idx on public.editorial_idea_dispatch_starts(created_at);

do $$ declare n text; r text; begin
  foreach n in array array['editorial_idea_dispatch', 'editorial_idea_dispatch_starts', 'editorial_idea_dispatch_batches'] loop
    execute format('alter table public.%I enable row level security', n);
    execute format('revoke all on public.%I from public, terraveler_service', n);
    foreach r in array array['anon', 'authenticated', 'terraveler_anon', 'terraveler_editorial_worker'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.%I from %I', n, r); end if;
    end loop;
    execute format('grant select on public.%I to terraveler_service', n);
    execute format('drop policy if exists idea_dispatch_service_read on public.%I', n);
    execute format('create policy idea_dispatch_service_read on public.%I for select to terraveler_service using (true)', n);
    execute format('drop trigger if exists idea_dispatch_immutable on public.%I', n);
    execute format('create trigger idea_dispatch_immutable before update or delete or truncate on public.%I for each statement execute function public.editorial_append_only()', n);
  end loop;
end $$;

-- ------------------------------------------------------------------ 2. record a decision and its status effect
create or replace function public.editorial_record_idea_dispatch(
  p_submission_id bigint, p_decision text, p_reason_code text, p_reason text, p_confidence text,
  p_merge_into bigint, p_voyage text, p_tasks jsonb, p_brief text, p_dispatcher jsonb, p_request_id text, p_carta text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare s public.submissions; prior public.editorial_idea_dispatch; t public.submissions; vid bigint;
  e jsonb; new_status text; row_id bigint; level text; last_round int; settled int; referral bigint;
begin
  if p_submission_id is null or p_submission_id <= 0
     or p_decision is null or p_decision not in ('reject', 'merge', 'tasks', 'commission', 'desk')
     or p_reason_code is null or p_reason_code !~ '^[a-z_]{1,40}$'
     or p_reason is null or length(btrim(p_reason)) not between 1 and 300 or p_reason ~ '[<>`{}\\]'
     or p_confidence is null or p_confidence not in ('high', 'medium', 'low')
     or (p_voyage is not null and p_voyage !~ '^[a-z0-9][a-z0-9-]{0,98}$')
     or p_tasks is null or jsonb_typeof(p_tasks) <> 'array' or jsonb_array_length(p_tasks) > 12
     or (p_brief is not null and (length(btrim(p_brief)) not between 1 and 1200 or p_brief ~ '[<>`{}\\]'))
     or p_dispatcher is null or jsonb_typeof(p_dispatcher) <> 'object' or (p_dispatcher ->> 'agent_key') is distinct from 'idea-dispatch'
     or p_request_id is null or p_request_id !~ '^[A-Za-z0-9:_-]{8,160}$'
     or p_carta is null or length(p_carta) not between 1 and 40 then
    raise exception 'invalid idea dispatch';
  end if;
  -- Code executes this decision, so the schema the application enforces is enforced here again.
  if (p_decision = 'merge') <> (p_merge_into is not null)
     or (p_decision = 'commission') <> (p_brief is not null)
     or (p_decision = 'tasks') <> (jsonb_array_length(p_tasks) > 0)
     or (p_decision = 'tasks' and p_voyage is null)
     or (p_decision <> 'desk' and p_confidence = 'low') then
    raise exception 'inconsistent idea dispatch';
  end if;

  select * into prior from public.editorial_idea_dispatch where request_id = p_request_id;
  if found then
    if prior.submission_id <> p_submission_id or prior.decision <> p_decision then raise exception 'idea dispatch idempotency conflict'; end if;
    return jsonb_build_object('id', prior.id, 'replayed', true);
  end if;

  select * into s from public.submissions where id = p_submission_id for update;
  if not found or s.type not in ('idea', 'content-suggestion') then raise exception 'an idea or content suggestion is required'; end if;
  -- One decision per idea, unless every earlier one left it to the Desk and the Editor-in-chief has approved it
  -- since the last referral: his approval answers the referral, so the idea is decided again, as approved.
  select max(d.round), count(*) filter (where d.decision <> 'desk') into last_round, settled
    from public.editorial_idea_dispatch d where d.submission_id = p_submission_id;
  if last_round is not null then
    select max(a.id) into referral from public.audit_log a
     where a.submission_id = p_submission_id and a.actor = 'idea-dispatch' and a.action = 'dispatch' and a.verdict = 'desk';
    if settled > 0 or s.status <> 'approved' or referral is null or last_round >= 20
       or not exists (select 1 from public.audit_log a where a.submission_id = p_submission_id and a.id > referral
                         and a.actor = 'editor-in-chief' and a.verdict = 'approve') then
      raise exception 'idea already dispatched';
    end if;
    -- He approved it after reading the referral: closing it is his call, never the dispatcher's.
    if p_decision = 'reject' then raise exception 'the Editor-in-chief approved this idea after the referral; only he can close it'; end if;
  end if;
  if s.status not in ('submitted', 'human-review', 'approved', 'changes-requested') then raise exception 'idea is not open'; end if;
  if exists (select 1 from public.editorial_topic_submissions where submission_id = p_submission_id) then raise exception 'idea already attached to a project'; end if;
  -- The Editor-in-chief's own approval is not the dispatcher's to overrule on merit: merge, or close on a fact, or carry it out.
  if s.status = 'approved' and p_decision = 'reject' and p_reason_code not in ('already_covered', 'already_satisfied')
     and exists (select 1 from public.audit_log a where a.submission_id = p_submission_id and a.actor = 'editor-in-chief' and a.verdict = 'approve') then
    raise exception 'the Editor-in-chief approved this idea; only he can reject it on merit';
  end if;

  if p_decision = 'merge' then
    if p_merge_into = p_submission_id then raise exception 'an idea cannot merge into itself'; end if;
    select * into t from public.submissions where id = p_merge_into;
    if not found or t.type not in ('idea', 'content-suggestion') or t.status in ('rejected', 'curator-rejected')
       or exists (select 1 from public.editorial_idea_dispatch where submission_id = p_merge_into and decision in ('merge', 'reject')) then
      raise exception 'merge target is not a standing idea';
    end if;
  end if;
  if p_voyage is not null then
    select id into vid from public.voyages where slug = p_voyage;
    if not found then
      -- A new voyage carries no slug; any slug named must be published.
      raise exception 'voyage not found';
    end if;
  end if;
  if p_decision = 'tasks' then
    for e in select * from jsonb_array_elements(p_tasks) loop
      if jsonb_typeof(e) <> 'object' or (e ->> 'kind') not in ('find_image', 'find_source')
         or jsonb_typeof(e -> 'seq') <> 'number' or (e ->> 'seq') !~ '^[0-9]{1,6}$'
         or not exists (select 1 from public.waypoints w where w.voyage_id = vid and w.seq = (e ->> 'seq')::int) then
        raise exception 'invalid dispatch task';
      end if;
    end loop;
  end if;

  insert into public.editorial_idea_dispatch(submission_id, round, decision, reason_code, reason, confidence, merge_into, voyage,
                                             tasks, brief, dispatcher, request_id, carta_version)
  values (p_submission_id, coalesce(last_round, 0) + 1, p_decision, p_reason_code, btrim(p_reason), p_confidence, p_merge_into, p_voyage,
          p_tasks, nullif(btrim(coalesce(p_brief, '')), ''), p_dispatcher, p_request_id, p_carta)
  returning id into row_id;

  new_status := case p_decision when 'reject' then 'rejected' when 'merge' then 'rejected'
                                when 'tasks' then 'approved' when 'commission' then 'approved'
                                -- desk: the idea joins the Desk's decision queue, whatever its status was
                                else 'human-review' end;
  if new_status <> s.status then
    update public.submissions set status = new_status, updated_at = now() where id = s.id;
  end if;
  level := case when p_decision in ('reject', 'merge') then 'ERROR' else 'INFO' end;
  insert into public.audit_log(submission_id, actor, action, verdict, findings, carta_version)
  values (s.id, 'idea-dispatch', 'dispatch', p_decision,
          jsonb_build_array(jsonb_build_array(level, 0, format('%s (%s): %s', p_decision, p_reason_code, btrim(p_reason))))
            || case when p_decision = 'merge' then jsonb_build_array(jsonb_build_array('INFO', 0, format('merged into #%s; the proposer stays credited', p_merge_into)))
                    else '[]'::jsonb end,
          p_carta);
  return jsonb_build_object('id', row_id, 'replayed', false, 'status', new_status, 'round', coalesce(last_round, 0) + 1);
end $$;

-- ------------------------------------------------------------------ 3. one project per voyage
create or replace function public.editorial_dispatch_attach(p_submission_id bigint, p_carta text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare d public.editorial_idea_dispatch; s public.submissions; v public.voyages; topic public.editorial_topics;
  existing bigint; n int; key text; title text; objective text;
begin
  if p_submission_id is null or p_submission_id <= 0 or p_carta is null or length(p_carta) not between 1 and 40 then
    raise exception 'invalid dispatch attach';
  end if;
  select * into d from public.editorial_idea_dispatch where submission_id = p_submission_id order by round desc limit 1;
  if not found or d.decision not in ('tasks', 'commission') then raise exception 'no tasks or commission dispatch for this idea'; end if;
  select * into s from public.submissions where id = p_submission_id for update;
  if s.status <> 'approved' then raise exception 'dispatched idea is no longer approved'; end if;

  select topic_id into existing from public.editorial_topic_submissions where submission_id = p_submission_id;
  if found then return jsonb_build_object('topic_id', existing, 'replayed', true); end if;

  if d.voyage is not null then
    select * into v from public.voyages where slug = d.voyage;
    perform pg_advisory_xact_lock(hashtextextended('editorial-voyage-project:' || d.voyage, 0));
    select count(distinct ts.topic_id), min(ts.topic_id) into n, existing
      from public.editorial_topic_submissions ts where ts.snapshot ->> 'target_voyage' = d.voyage;
    if n > 1 then raise exception 'voyage % has several projects; a human must choose one', d.voyage; end if;
    if n = 1 then
      select * into topic from public.editorial_topics where id = existing;
    else
      key := left('voyage-' || d.voyage, 100);
      title := left(coalesce(nullif(btrim(v.title), ''), d.voyage), 240);
      objective := format('Improve the published voyage %s: the ideas attached here, dispatched automatically, say what to add or correct.', d.voyage);
      select * into topic from public.editorial_topics where topic_key = key;
      if not found then
        insert into public.editorial_topics(topic_key, title, objective) values (key, title, objective) returning * into topic;
      end if;
    end if;
  else
    key := 'idea-' || p_submission_id;
    select * into topic from public.editorial_topics where topic_key = key;
    if not found then
      insert into public.editorial_topics(topic_key, title, objective)
      values (key, format('Proposed voyage (idea #%s)', p_submission_id),
              format('Research and draft the new voyage proposed in idea #%s, following the dispatcher brief.', p_submission_id))
      returning * into topic;
    end if;
  end if;

  -- No proposer words in the snapshot: it is read by agents as dossier material.
  insert into public.editorial_topic_submissions(submission_id, topic_id, snapshot)
  values (s.id, topic.id, jsonb_build_object('id', s.id, 'type', s.type, 'origin', 'idea-dispatch',
                                             'decision', d.decision, 'target_voyage', d.voyage));
  insert into public.audit_log(submission_id, actor, action, verdict, findings, carta_version)
  values (s.id, 'idea-dispatch', 'dispatch-attached', null,
          jsonb_build_array(jsonb_build_array('INFO', 0, format('attached to project %s (%s); nothing published', topic.id, topic.topic_key))),
          p_carta);
  return jsonb_build_object('topic_id', topic.id, 'replayed', false);
end $$;

-- ------------------------------------------------------------------ 4. start the pipeline, under a cap
-- Commissioning goes through the mandatory editorial preparation (AGENTS.md): Wikipedia orientation via MCP,
-- an explicit plan, an independent plan review, then plan-pinned dispatch. This gate decides whether a batch may
-- start and returns the batch's stored briefs for the planner.
-- The runner then prepares and dispatches, and records the outcome with editorial_dispatch_record_start.
create or replace function public.editorial_dispatch_gate(p_topic_id bigint, p_daily_cap int, p_carta text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare ids bigint[]; used int; v_commissions jsonb; batch text; prep_version int; current_version int; v_voyage text;
begin
  if p_topic_id is null or p_topic_id <= 0 or p_daily_cap is null or p_daily_cap not between 0 and 20
     or p_carta is null or length(p_carta) not between 1 and 40 then
    raise exception 'invalid dispatch start';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('editorial-idea-dispatch-start', 0));
  perform 1 from public.editorial_topics where id = p_topic_id for update;
  if not found then raise exception 'topic not found'; end if;

  -- A batch already opened for this project and not yet recorded is resumed as it is.
  select b.batch, b.ideas into batch, ids from public.editorial_idea_dispatch_batches b
   where b.topic_id = p_topic_id and not exists (select 1 from public.editorial_idea_dispatch_starts x where x.batch = b.batch)
   order by b.created_at limit 1;
  if batch is null then
    -- At most 20 ideas per batch (what the planner is shown); the rest form the next batch.
    select array_agg(q.submission_id order by q.submission_id) into ids from (
      select d.submission_id
        from public.editorial_idea_dispatch d
        join public.editorial_topic_submissions ts on ts.submission_id = d.submission_id and ts.topic_id = p_topic_id
        join public.submissions s on s.id = d.submission_id and s.status = 'approved'
       where d.decision = 'commission'
         and not exists (select 1 from public.editorial_idea_dispatch_starts x where x.submission_id = d.submission_id)
         and not exists (select 1 from public.editorial_idea_dispatch_batches b where d.submission_id = any(b.ideas))
       order by d.submission_id limit 20) q;
    if ids is null then return jsonb_build_object('ok', false, 'reason', 'nothing_to_start'); end if;
  end if;
  if to_regclass('public.editorial_graph_runs') is null or to_regclass('public.editorial_plan_preparations') is null then
    return jsonb_build_object('ok', false, 'reason', 'plan_dispatch_not_installed');
  end if;
  -- Plan dispatch reads the voyage corpus: a project with no published voyage behind it cannot be dispatched yet.
  select min(ts.snapshot ->> 'target_voyage') into v_voyage from public.editorial_topic_submissions ts
   where ts.topic_id = p_topic_id and ts.snapshot ->> 'target_voyage' ~ '^[a-z0-9][a-z0-9-]{0,119}$';
  if v_voyage is null then return jsonb_build_object('ok', false, 'reason', 'needs_voyage_corpus'); end if;
  if exists (select 1 from public.editorial_tasks t where t.topic_id = p_topic_id and t.state in ('queued', 'running'))
     or exists (select 1 from public.editorial_pipeline_runs r where r.topic_id = p_topic_id and r.state in ('researching', 'writing', 'reviewing', 'awaiting-editor')) then
    if batch is null then return jsonb_build_object('ok', false, 'reason', 'pipeline_active'); end if;
  end if;
  -- A plan-pinned draft waiting for the editor holds the next one back for a week. The graph has no terminal
  -- state after the editor acts, so the wait is bounded: a project is never closed for good by one draft.
  if batch is null and to_regclass('public.editorial_graph_status') is not null then
    if exists (select 1 from public.editorial_graph_status gs where gs.topic_id = p_topic_id
                and (gs.state in ('queued', 'running') or (gs.state = 'awaiting-editor' and gs.created_at > clock_timestamp() - interval '7 days'))) then
      return jsonb_build_object('ok', false, 'reason', 'draft_awaiting_editor');
    end if;
  end if;
  -- No draft is started into a silent newsroom: it would wait, then fail into attention.
  if to_regclass('public.editorial_worker_heartbeats') is null or (
       select count(distinct h.role) from public.editorial_worker_heartbeats h
        where h.role in ('research', 'writer', 'reviewer') and h.last_seen_at > clock_timestamp() - interval '15 minutes') < 3 then
    return jsonb_build_object('ok', false, 'reason', 'worker_silent');
  end if;
  if batch is null then
    -- The cap counts opened batches: each one costs a preparation.
    select count(*) into used from public.editorial_idea_dispatch_batches b where b.created_at > clock_timestamp() - interval '24 hours';
    if used >= p_daily_cap then return jsonb_build_object('ok', false, 'reason', 'daily_cap'); end if;
    batch := format('idea-dispatch-t%s-%s', p_topic_id, left(md5(array_to_string(ids, ',')), 16));
    insert into public.editorial_idea_dispatch_batches(batch, topic_id, ideas) values (batch, p_topic_id, ids);
  end if;
  -- The stored briefs were sanitised when recorded and carry no proposer quotation. They reach the planner
  -- and the plan reviewer as a separate, framed context field: the project's own objective is immutable history.
  select jsonb_agg(jsonb_build_object('idea', d.submission_id, 'brief', d.brief) order by d.submission_id) into v_commissions
    from public.editorial_idea_dispatch d where d.submission_id = any(ids) and d.decision = 'commission';
  -- A preparation already saved for this batch is replayed at its own version; otherwise the next version is planned.
  select pp.expected_version into prep_version from public.editorial_plan_preparations pp where pp.request_id = batch;
  select coalesce(max(pl.version), 0) into current_version from public.editorial_plans pl where pl.topic_id = p_topic_id;
  return jsonb_build_object('ok', true, 'ideas', to_jsonb(ids), 'batch', batch, 'voyage', v_voyage, 'commissions', v_commissions,
                            'expected_version', coalesce(prep_version, current_version));
end $$;

create or replace function public.editorial_dispatch_record_start(
  p_topic_id bigint, p_batch text, p_outcome text, p_plan_id bigint, p_graph_run_id bigint, p_detail text, p_carta text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare ids bigint[]; sid bigint; note text; prior text;
begin
  if p_topic_id is null or p_topic_id <= 0 or p_batch is null or p_batch !~ '^idea-dispatch-t[0-9]{1,18}-[0-9a-f]{16}$'
     or p_outcome not in ('dispatched', 'plan_not_adequate', 'preparation_failed', 'dispatch_failed')
     or (p_detail is not null and p_detail !~ '^[a-z0-9-]{1,80}$')
     or p_carta is null or length(p_carta) not between 1 and 40 then
    raise exception 'invalid dispatch outcome';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('editorial-idea-dispatch-start', 0));
  -- The ideas are the batch's, fixed when the gate opened it.
  select b.ideas into ids from public.editorial_idea_dispatch_batches b where b.batch = p_batch and b.topic_id = p_topic_id;
  if ids is null then raise exception 'unknown batch'; end if;
  select x.outcome into prior from public.editorial_idea_dispatch_starts x where x.batch = p_batch limit 1;
  if prior is not null then
    if prior <> p_outcome then raise exception 'batch already recorded as %', prior; end if;
    return jsonb_build_object('recorded', 0, 'replayed', true);
  end if;
  if p_plan_id is not null and not exists (select 1 from public.editorial_plans where id = p_plan_id and topic_id = p_topic_id) then
    raise exception 'plan does not belong to the project';
  end if;
  if p_outcome = 'dispatched' and (p_graph_run_id is null or not exists (
       select 1 from public.editorial_graph_runs g where g.id = p_graph_run_id and g.topic_id = p_topic_id and g.plan_id = p_plan_id)) then
    raise exception 'dispatched needs the plan''s graph run';
  end if;
  if p_outcome <> 'dispatched' and p_graph_run_id is not null then raise exception 'only a dispatch has a graph run'; end if;
  note := case p_outcome
    when 'dispatched' then format('plan %s reviewed and dispatched as graph run %s for project %s; nothing published', p_plan_id, p_graph_run_id, p_topic_id)
    when 'plan_not_adequate' then format('plan %s for project %s was not judged adequate by the plan reviewer; the Desk decides', p_plan_id, p_topic_id)
    else format('%s for project %s (%s); the Desk decides', replace(p_outcome, '_', ' '), p_topic_id, coalesce(p_detail, 'no detail')) end;
  -- Anything short of a dispatch is handed to the Desk's decision queue.
  if p_outcome <> 'dispatched' then
    update public.submissions set status = 'human-review', updated_at = now() where id = any(ids) and status = 'approved';
  end if;
  foreach sid in array ids loop
    insert into public.editorial_idea_dispatch_starts(submission_id, batch, topic_id, plan_id, graph_run_id, outcome)
    values (sid, p_batch, p_topic_id, p_plan_id, p_graph_run_id, p_outcome);
    insert into public.audit_log(submission_id, actor, action, verdict, findings, carta_version)
    values (sid, 'idea-dispatch', case when p_outcome = 'dispatched' then 'dispatch-started' else 'dispatch-needs-desk' end, null,
            jsonb_build_array(jsonb_build_array(case when p_outcome = 'dispatched' then 'INFO' else 'WARN' end, 0, note)), p_carta);
  end loop;
  return jsonb_build_object('recorded', cardinality(ids), 'ideas', to_jsonb(ids), 'outcome', p_outcome);
end $$;

drop function if exists public.editorial_dispatch_start(bigint, int, text);

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
            where ns.nspname = 'public' and p.proname in ('editorial_record_idea_dispatch', 'editorial_dispatch_attach', 'editorial_dispatch_gate', 'editorial_dispatch_record_start') loop
    execute format('revoke all on function %s from public', f.sig);
    execute format('grant execute on function %s to terraveler_service', f.sig);
  end loop;
end $$;
notify pgrst, 'reload schema';
commit;
