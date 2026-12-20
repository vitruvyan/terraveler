-- Placements: the Editor-in-chief puts an approved, stage-bound idea in its place on a published stage
-- (docs/DESK_PLACEMENTS.md). Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_supply.sql, agent_task_find_image.sql and stage_enrichments.sql. The operator applies
-- it; no repo tooling does. Re-runnable. Until it is applied the Desk's "Place it here" answers that placements
-- are not installed, the voyage endpoints show no placements, and the idea dispatcher behaves exactly as before.
--
-- Why. Approving an idea used to set submissions.status and nothing else: nothing said that idea #115 (a 1594
-- woodcut of Cortés) now belongs to cortes-1519 stage 11's plate, and the find_image task that would put it there
-- opened later, on the dispatcher's cron, only if a model agreed, and without the file the idea named.
--
-- 1. editorial_placements: one row per placed idea, append-only (a withdrawal is the one change, once).
-- 2. editorial_place_idea(submission, field, mode, hint, placed_by, carta): the Desk's verdict, in one
--    transaction. It re-checks everything (a stage-bound idea that is still open, the stage exists, and for a
--    fill the field is still EMPTY on the published stage: otherwise 'slot_filled' and nothing is recorded).
--      plate / quotation, fill: opens the stage's find_image / find_source task at once through the existing
--        supplies (or attaches to the one already open), and adds the idea's named file as `suggested_file`, a
--        HINT in the task contract: the agent still fetches it and delivers its own receipt. The task keeps the
--        origin 'published-gap', so the crew review, the enrichment bridge and the automatic publisher (Carta
--        v0.10) treat it exactly as any other gap fill. Nothing in the publication path changes.
--      narration, or a replacement of a filled field: not a gap fill. The placement is recorded with route
--        'commission'; the idea dispatcher (lib/ideaDispatchRunner.ts) commissions it through the existing
--        mandatory preparation, and the draft waits for the Editor-in-chief. It never publishes by itself.
--    The idea becomes 'approved' with the Editor-in-chief's verdict row, exactly as a Desk approval writes it.
-- 3. editorial_withdraw_placement(submission, reason, carta): marks a placement withdrawn. It closes nothing
--    else: an open task stays open for the atlas, as any published-gap task.
--
-- The step a placement has reached (placed, task_open, delivered, accepted, online) is never stored: the Desk
-- reads it from the rows that already exist (lib/deskPlacements.ts). No new writer touches publication.
begin;

do $$
begin
  if to_regclass('public.submissions') is null or to_regclass('public.audit_log') is null
     or to_regclass('public.voyages') is null or to_regclass('public.waypoints') is null
     or to_regclass('public.editorial_gaps') is null
     or to_regprocedure('public.editorial_supply_find_source_tasks(bigint,text,integer,jsonb,text)') is null
     or to_regprocedure('public.editorial_supply_find_image_tasks(bigint,text,integer,jsonb,text)') is null
     or to_regprocedure('public.editorial_stage_field_empty(text,integer,text)') is null
     or to_regprocedure('public.editorial_append_only()') is null then
    raise exception 'editorial_placements.sql requires agent_task_supply.sql, agent_task_find_image.sql and stage_enrichments.sql to be applied first';
  end if;
end $$;

-- ------------------------------------------------------------------ 1. the registry
create table if not exists public.editorial_placements (
  id bigint generated always as identity primary key,
  submission_id bigint not null unique references public.submissions(id),
  voyage text not null check (voyage ~ '^[a-z0-9][a-z0-9-]{0,98}$'),
  seq int not null check (seq between 1 and 999999),
  field text not null check (field in ('plate', 'quotation', 'narration')),
  mode text not null check (mode in ('fill', 'replace')),
  route text not null check (route in ('task', 'commission')),
  placed_by text not null check (placed_by ~ '^[a-z0-9-]{1,40}$'),
  placed_at timestamptz not null default clock_timestamp(),
  task_id bigint references public.editorial_gaps(id),
  suggested_file text check (suggested_file is null or length(suggested_file) between 6 and 300),
  withdrawn_at timestamptz,
  withdrawn_reason text check (withdrawn_reason is null or length(withdrawn_reason) between 1 and 300),
  check ((route = 'task') = (task_id is not null)),
  check (route = 'commission' or (field <> 'narration' and mode = 'fill')),
  check ((withdrawn_at is null) = (withdrawn_reason is null))
);
create index if not exists editorial_placements_stage_idx on public.editorial_placements(voyage, seq);

-- Append-only, with one exception: a withdrawal, once, touching nothing else.
create or replace function public.editorial_placement_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op <> 'UPDATE' then raise exception 'editorial_placements is append-only'; end if;
  if old.withdrawn_at is not null or new.withdrawn_at is null
     or (to_jsonb(new) - 'withdrawn_at' - 'withdrawn_reason') is distinct from (to_jsonb(old) - 'withdrawn_at' - 'withdrawn_reason') then
    raise exception 'editorial_placements is append-only: only a withdrawal may be recorded, once';
  end if;
  return new;
end $$;
revoke all on function public.editorial_placement_guard() from public;
drop trigger if exists editorial_placements_guard on public.editorial_placements;
create trigger editorial_placements_guard before update or delete on public.editorial_placements
  for each row execute function public.editorial_placement_guard();
drop trigger if exists editorial_placements_no_truncate on public.editorial_placements;
create trigger editorial_placements_no_truncate before truncate on public.editorial_placements
  for each statement execute function public.editorial_append_only();
-- As audit_log's own guards: a replica session role does not switch them off.
alter table public.editorial_placements enable always trigger editorial_placements_guard;
alter table public.editorial_placements enable always trigger editorial_placements_no_truncate;

alter table public.editorial_placements enable row level security;
revoke all on public.editorial_placements from public;
do $$ declare r text; begin
  foreach r in array array['terraveler_service', 'anon', 'authenticated', 'terraveler_anon', 'terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.editorial_placements from %I', r); end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'terraveler_service') then
    execute 'grant select on public.editorial_placements to terraveler_service';
    execute 'drop policy if exists editorial_placements_service_read on public.editorial_placements';
    execute 'create policy editorial_placements_service_read on public.editorial_placements for select to terraveler_service using (true)';
  end if;
end $$;

-- ------------------------------------------------------------------ 2. place an idea
-- Returns {ok: true, placement_id, route, task_id, replayed} or {ok: false, reason}. A refusal writes nothing.
-- reasons: not_stage_bound | idea_closed | unknown_stage | slot_filled | already_placed | withdrawn
--          | proposer_inactive | already_dispatched | task_closed | task_not_gap_fill
--          | task_<supply reason> (e.g. task_not_terrestrial, task_stage_not_taskable)
create or replace function public.editorial_place_idea(
  p_submission_id bigint, p_field text, p_mode text, p_hint text, p_placed_by text, p_carta text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare s public.submissions; p public.editorial_placements; v_voyage text; v_seq int; v_class text; v_mode text;
  v_route text; r jsonb; tid bigint; requester bigint; t_state text; t_origin text; t_match boolean; rn record; prior_decision text; has_commission boolean; only_desk boolean; pid bigint; caps jsonb; was text;
begin
  if p_submission_id is null or p_submission_id <= 0
     or p_field is null or p_field not in ('plate', 'quotation', 'narration')
     or p_mode is null or p_mode not in ('fill', 'replace')
     or p_placed_by is null or p_placed_by !~ '^[a-z0-9-]{1,40}$'
     or p_carta is null or length(p_carta) not between 1 and 40
     -- The hint is a Commons file title or an https URL, shaped by the app (lib/deskPlacements.ts) and checked again here.
     or (p_hint is not null and (length(p_hint) not between 6 and 300
          or not (p_hint ~ '^File:[^#<>\[\]{}|\x01-\x1f]{1,250}$' or p_hint ~ '^https://[a-z0-9.-]+\.[a-z]{2,}(/[^[:space:]<>"''`{}\\|^]*)?$'))) then
    raise exception 'invalid placement';
  end if;

  select * into s from public.submissions where id = p_submission_id for update;
  if not found or s.type not in ('idea', 'content-suggestion') then raise exception 'an idea or content suggestion is required'; end if;

  select * into p from public.editorial_placements where submission_id = s.id;
  if found then
    if p.withdrawn_at is not null then return jsonb_build_object('ok', false, 'reason', 'withdrawn'); end if;
    -- A replace that fell back to a fill is replayed as the same click.
    if p.field = p_field and (p.mode = p_mode or (p_mode = 'replace' and p.mode = 'fill')) then
      return jsonb_build_object('ok', true, 'replayed', true, 'placement_id', p.id, 'route', p.route, 'task_id', p.task_id,
                                'task_state', (select queue_state from public.editorial_gaps where id = p.task_id),
                                'voyage', p.voyage, 'seq', p.seq, 'field', p.field);
    end if;
    return jsonb_build_object('ok', false, 'reason', 'already_placed');
  end if;

  v_voyage := coalesce(nullif(s.target_voyage, ''), s.payload ->> 'voyage');
  v_seq := case when coalesce(s.payload ->> 'waypoint', s.payload ->> 'waypoint_seq') ~ '^[0-9]{1,6}$'
                then coalesce(s.payload ->> 'waypoint', s.payload ->> 'waypoint_seq')::int end;
  if v_voyage is null or v_voyage !~ '^[a-z0-9][a-z0-9-]{0,98}$' or v_seq is null or v_seq < 1 then
    return jsonb_build_object('ok', false, 'reason', 'not_stage_bound');
  end if;
  -- The suggestion's stop number is as written and may not be rewritten (its verdict covers it): a renumbering
  -- applied since then carries it to today's numbering, oldest first (lib/waypointRenumbering.ts, the publisher's
  -- translate_seq).
  if to_regclass('public.waypoint_renumberings') is not null then
    for rn in execute 'select old_to_new from public.waypoint_renumberings where voyage_slug = $1 and applied_at > $2 order by id'
              using v_voyage, s.created_at loop
      if (rn.old_to_new ->> v_seq::text) ~ '^[0-9]{1,6}$' then v_seq := (rn.old_to_new ->> v_seq::text)::int; end if;
    end loop;
  end if;
  if s.status not in ('submitted', 'human-review', 'approved', 'changes-requested') then
    return jsonb_build_object('ok', false, 'reason', 'idea_closed');
  end if;
  if not exists (select 1 from public.voyages v join public.waypoints w on w.voyage_id = v.id where v.slug = v_voyage and w.seq = v_seq) then
    return jsonb_build_object('ok', false, 'reason', 'unknown_stage');
  end if;

  v_mode := p_mode;
  if p_field in ('plate', 'quotation') then
    v_class := case p_field when 'plate' then 'image' else 'quotation' end;
    if public.editorial_stage_field_empty(v_voyage, v_seq, v_class) then
      v_mode := 'fill';  -- nothing to replace: it is a gap fill after all
    elsif p_mode = 'fill' then
      return jsonb_build_object('ok', false, 'reason', 'slot_filled');
    end if;
  end if;
  v_route := case when p_field = 'narration' or v_mode = 'replace' then 'commission' else 'task' end;

  -- A revision is commissioned by the idea dispatcher. An idea it already carried out otherwise (tasks, merge, reject)
  -- cannot be commissioned through it: say so now, rather than record a placement that would never move. An idea it
  -- only left to the Desk is decided again once the Editor-in-chief approves it, where idea_dispatch.sql has rounds
  -- (PR 244, column `round`): this placement's approval is that answer. Without rounds it would never move either.
  if v_route = 'commission' and to_regclass('public.editorial_idea_dispatch') is not null then
    execute 'select string_agg(distinct decision, '','') filter (where decision not in (''desk'', ''commission'')),
                    bool_or(decision = ''commission''), bool_and(decision = ''desk'')
               from public.editorial_idea_dispatch where submission_id = $1'
      into prior_decision, has_commission, only_desk using s.id;
    if prior_decision is not null then
      return jsonb_build_object('ok', false, 'reason', 'already_dispatched', 'decision', prior_decision);
    end if;
    if only_desk and not coalesce(has_commission, false) and not exists (
         select 1 from information_schema.columns where table_schema = 'public' and table_name = 'editorial_idea_dispatch' and column_name = 'round') then
      return jsonb_build_object('ok', false, 'reason', 'already_dispatched', 'decision', 'desk');
    end if;
  end if;

  if v_route = 'task' then
    -- The existing supply opens the task from the published row; the proposer is the requester, as when the
    -- dispatcher opens one. The Editor-in-chief's decision is one task, so the stock caps are lifted to their bounds.
    -- A proposer no longer active is replaced by the ship's own requester, task-stock (agent_task_stock.sql).
    select id into requester from public.contributors where id = s.contributor_id and status = 'active';
    if requester is null then
      select id into requester from public.contributors where handle = 'task-stock' and status = 'active';
    end if;
    if requester is null then return jsonb_build_object('ok', false, 'reason', 'proposer_inactive'); end if;
    caps := jsonb_build_object('per_request', 1, 'per_voyage_open', 20, 'global_open', 200, 'per_contributor_day', 50);
    r := case p_field
           when 'plate' then public.editorial_supply_find_image_tasks(requester, v_voyage, v_seq, caps, p_carta)
           else public.editorial_supply_find_source_tasks(requester, v_voyage, v_seq, caps, p_carta) end;
    if coalesce((r ->> 'created')::int, 0) > 0 then
      tid := (r -> 'task_ids' ->> 0)::bigint;
    elsif r ->> 'reason' = 'already_tasked' and (r ->> 'existing_task_id') ~ '^[0-9]+$' then
      tid := (r ->> 'existing_task_id')::bigint;
      -- The supplies name the stage's latest task in ANY state and of any origin, and never open a second one.
      -- Only a live gap-fill task can carry the placement: a closed one would strand it, and another origin's task
      -- does not lead to the stage (the enrichment bridge reads published-gap only).
      select queue_state, origin into t_state, t_origin from public.editorial_gaps where id = tid;
      if t_origin is distinct from 'published-gap' then return jsonb_build_object('ok', false, 'reason', 'task_not_gap_fill', 'existing_task_id', tid); end if;
      if t_state = 'rejected' then return jsonb_build_object('ok', false, 'reason', 'task_closed', 'existing_task_id', tid); end if;
      -- A task opened for an earlier version of this stop (renumbered or renamed since) would be refused at delivery
      -- (stage_moved in editorial_open_stage_enrichment): it cannot carry the placement either.
      if to_regprocedure('public.editorial_stage_matches(text,integer,jsonb)') is not null then
        execute 'select public.editorial_stage_matches($1, $2, (select contract from public.editorial_gaps where id = $3))'
           into t_match using v_voyage, v_seq, tid;
        if not coalesce(t_match, false) then return jsonb_build_object('ok', false, 'reason', 'task_stage_moved', 'existing_task_id', tid); end if;
      end if;
    elsif r ->> 'reason' in ('stage_has_image', 'stage_has_quotation') then
      return jsonb_build_object('ok', false, 'reason', 'slot_filled');
    else
      return jsonb_build_object('ok', false, 'reason', 'task_' || coalesce(r ->> 'reason', 'not_opened'));
    end if;
    -- The hint joins the contract of a task still waiting for its delivery. It is data for the agent, never evidence.
    update public.editorial_gaps
       set contract = contract || jsonb_strip_nulls(jsonb_build_object('suggested_file', p_hint, 'placed_submission_id', s.id))
     where id = tid and queue_state in ('open', 'assigned', 'expired', 'claimed');
  end if;

  insert into public.editorial_placements(submission_id, voyage, seq, field, mode, route, placed_by, task_id, suggested_file)
  values (s.id, v_voyage, v_seq, p_field, v_mode, v_route, p_placed_by, tid, p_hint)
  returning id into pid;

  was := s.status;
  if s.status <> 'approved' then
    update public.submissions set status = 'approved', updated_at = now() where id = s.id;
    insert into public.audit_log(submission_id, actor, action, verdict, findings, carta_version)
    values (s.id, 'editor-in-chief', 'verdict', 'approve',
            jsonb_build_array(jsonb_build_array('INFO', 4, 'recorded via desk-placement')), p_carta);
  end if;
  insert into public.audit_log(submission_id, actor, action, verdict, findings, carta_version)
  values (s.id, 'editor-in-chief', 'placed', null,
          jsonb_build_array(jsonb_build_array('INFO', 0, format('placed on %s stage %s (%s, %s); %s', v_voyage, v_seq, p_field, v_mode,
            case when v_route = 'task' then format('task #%s carries it; nothing published', tid)
                 else 'a draft will be commissioned for the Editor-in-chief''s decision; nothing published' end))),
          p_carta);

  return jsonb_build_object('ok', true, 'replayed', false, 'placement_id', pid, 'route', v_route, 'task_id', tid,
                            'task_state', (select queue_state from public.editorial_gaps where id = tid),
                            'voyage', v_voyage, 'seq', v_seq, 'field', p_field, 'mode', v_mode, 'previous_status', was);
end $$;

-- ------------------------------------------------------------------ 3. withdraw
create or replace function public.editorial_withdraw_placement(p_submission_id bigint, p_reason text, p_carta text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare p public.editorial_placements;
begin
  if p_submission_id is null or p_submission_id <= 0 or p_reason is null or length(btrim(p_reason)) not between 1 and 300
     or p_reason ~ '[<>`{}\\]' or p_carta is null or length(p_carta) not between 1 and 40 then
    raise exception 'invalid withdrawal';
  end if;
  select * into p from public.editorial_placements where submission_id = p_submission_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_placed'); end if;
  if p.withdrawn_at is not null then return jsonb_build_object('ok', true, 'replayed', true, 'placement_id', p.id); end if;
  update public.editorial_placements set withdrawn_at = clock_timestamp(), withdrawn_reason = btrim(p_reason) where id = p.id;
  insert into public.audit_log(submission_id, actor, action, verdict, findings, carta_version)
  values (p_submission_id, 'editor-in-chief', 'placement-withdrawn', null,
          jsonb_build_array(jsonb_build_array('INFO', 0, format('placement on %s stage %s (%s) withdrawn: %s', p.voyage, p.seq, p.field, btrim(p_reason)))),
          p_carta);
  return jsonb_build_object('ok', true, 'replayed', false, 'placement_id', p.id);
end $$;

-- The dispatcher reads placements once per run and asks a model in between, so a placement made meanwhile could
-- meet a decision the dispatcher took without it. Both sides lock the submission row first
-- (editorial_record_idea_dispatch, editorial_place_idea), so this check at insert time sees every placement that
-- came first: an idea placed on a task is not the dispatcher's any more, and an idea placed as a revision can only
-- be commissioned on the voyage it was placed on, or left to the Desk.
create or replace function public.editorial_dispatch_respects_placement()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare p public.editorial_placements;
begin
  select * into p from public.editorial_placements where submission_id = new.submission_id and withdrawn_at is null;
  if not found then return new; end if;
  if p.route = 'task' then
    raise exception 'idea placed by the editor-in-chief on a task' using errcode = 'check_violation';
  end if;
  if new.decision not in ('desk', 'commission') or (new.decision = 'commission' and new.voyage is distinct from p.voyage) then
    raise exception 'idea placed by the editor-in-chief as a revision of %: only a commission on that voyage or the desk', p.voyage
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
revoke all on function public.editorial_dispatch_respects_placement() from public;
do $$ begin
  if to_regclass('public.editorial_idea_dispatch') is not null then
    execute 'drop trigger if exists editorial_idea_dispatch_placement on public.editorial_idea_dispatch';
    execute 'create trigger editorial_idea_dispatch_placement before insert on public.editorial_idea_dispatch
               for each row execute function public.editorial_dispatch_respects_placement()';
    execute 'alter table public.editorial_idea_dispatch enable always trigger editorial_idea_dispatch_placement';
  end if;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
            where ns.nspname = 'public' and p.proname in ('editorial_place_idea', 'editorial_withdraw_placement') loop
    execute format('revoke all on function %s from public', f.sig);
    if exists (select 1 from pg_roles where rolname = 'terraveler_service') then
      execute format('grant execute on function %s to terraveler_service', f.sig);
    end if;
  end loop;
end $$;
notify pgrst, 'reload schema';
commit;
