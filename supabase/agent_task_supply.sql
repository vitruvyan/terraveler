-- On-demand task supply from published gaps (docs/AGENT_TASK_QUEUE.md, "Never empty-handed").
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql (slice 5), agent_task_claims.sql (slice 6) and agent_task_create.sql.
-- The operator applies it; no repo tooling does. Re-runnable. The app calls it only with
-- TASK_SUPPLY_ENABLED=1, and treats a missing function as "supply is off", so it is safe to deploy the
-- app first.
--
-- What it does: when an agent asks (MCP request_task), open at most a few typed find_source tasks for
-- PUBLISHED stages that have no verbatim quotation (waypoints.diary_excerpt is empty). Everything in a
-- task is read HERE from the published rows (voyage slug, stage seq, place, modern place, arrival date,
-- the navigator's nationality for language hints); the caller passes only a contributor id, an optional
-- voyage slug and stage seq, and the caps. No agent text can reach a task.
--
-- Guardrails:
--   * Every published voyage (Editor-in-chief's decision, 2026-12-16: the whole atlas is open to agents for
--     images and quotations). When exactly one editorial_topics row's attached submission targets the voyage,
--     and that project targets nothing else (the binding the dossier compiler reads), the task carries that
--     topic_id, so an accepted delivery also lands on that project. Otherwise topic_id is null: the task
--     belongs to no project, and an accepted delivery still reaches the stage through the enrichment bridge
--     (stage_enrichments.sql reads origin 'published-gap', never the project). Without a project, a voyage is
--     supplied only when it is terrestrial and its record invites the search (evidence_basis journal or
--     first-hand testimony, or unclassified: lib/evidence.ts). A later chronicle or a reconstruction has no
--     traveller's words to find; there, only an editor opening a project puts it in this pipeline.
--   * This supply never files a stage that already has a find_source or extract_passage task, in ANY
--     state, by voyage and seq (context_voyage, context_waypoint_seq). Its dedupe_key has the compiler's
--     shape ('find_source:t<topic>:seq<n>:<place-slug>'), so neither side can insert the same key twice.
--     The reverse is weaker: the compiler's editorial_create_find_source_tasks dedupes by key only, so it
--     could still file a stop this supply already filed if the draft gives that stop another seq or
--     another place spelling. Not changed here (that function belongs to agent_task_create.sql); the
--     editor sees both tasks on the same project, and the second delivery adds evidence, not a page.
--   * Caps, bounded here whatever the caller sends: open supplied tasks overall (global_open) and per
--     voyage (per_voyage_open), tasks per request (per_request), and tasks one contributor may cause to
--     be opened in 24 hours (per_contributor_day). One advisory lock serialises the count and the insert.
--   * One audit_log row per task opened: actor 'task-supply', action 'task-created', with the
--     requesting contributor as a machine-readable ['REQUESTED_BY', 0, '<contributor id>'] finding.
--   * Tasks are open to every eligible agent, never reserved for the one who asked.
begin;

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','contract','topic_id','origin','dedupe_key','queue_state','context_type','context_voyage','context_waypoint_seq','context_place']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or to_regprocedure('public.editorial_task_lease_hours(text)') is null
     or to_regprocedure('public.editorial_create_find_source_tasks(bigint,text,jsonb,text)') is null
     or not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'editorial_gaps_dedupe_idx')
     or to_regclass('public.editorial_topic_submissions') is null
     or to_regclass('public.voyages') is null
     or to_regclass('public.waypoints') is null
     or to_regclass('public.navigators') is null
     or to_regclass('public.contributors') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'audit_log' and column_name = 'created_at') then
    raise exception 'agent_task_supply.sql requires agent_task_queue.sql (slice 5), agent_task_claims.sql (slice 6) and agent_task_create.sql to be applied first (missing: %)',
      coalesce(missing, 'a table, function, index or column');
  end if;
end $$;

-- A new origin. Keep this list identical to the one in agent_task_queue.sql.
alter table public.editorial_gaps drop constraint if exists editorial_gaps_origin_check;
alter table public.editorial_gaps add constraint editorial_gaps_origin_check check (origin is null or origin in
  ('plan','compiler-drop','triage','review','desk','source-approval','published-gap'));

-- Navigator nationality to the language period sources are written in. MUST match LANGUAGE_OF in
-- lib/compilerTasks.ts (test/agent-task-supply-sql.test.mjs compares them). English is always appended.
create or replace function public.editorial_language_hints(p_nationality text)
returns jsonb
language sql immutable
set search_path = pg_catalog, public, pg_temp
as $$
  select case lower(btrim(coalesce(p_nationality, '')))
    when 'french' then '["fr","en"]' when 'spanish' then '["es","en"]' when 'portuguese' then '["pt","en"]'
    when 'dutch' then '["nl","en"]' when 'italian' then '["it","en"]' when 'venetian' then '["it","en"]'
    when 'genoese' then '["it","en"]' when 'german' then '["de","en"]' when 'russian' then '["ru","en"]'
    when 'danish' then '["da","en"]' when 'swedish' then '["sv","en"]' when 'norwegian' then '["no","en"]'
    else '["en"]' end::jsonb
$$;
revoke all on function public.editorial_language_hints(text) from public;
grant execute on function public.editorial_language_hints(text) to terraveler_service;

-- Returns {created, task_ids, reason, open_supplied, caps}. reason is null when a task was opened, else
-- one code: global_cap | contributor_cap | voyage_cap | unknown_voyage | unknown_stage | stage_has_quotation
-- | stage_not_taskable | already_tasked | not_terrestrial | voyage_not_first_hand | no_gap.
-- The open-atlas rule reads what kind of record a voyage survives through (evidence_basis.sql) and where it is
-- (kind, body: chartroom/space voyages). Refuse cleanly before replacing the function if either is missing.
do $$
begin
  if exists (select 1 from unnest(array['evidence_basis','kind','body']) c
              where not exists (select 1 from information_schema.columns
                                 where table_schema = 'public' and table_name = 'voyages' and column_name = c)) then
    raise exception 'agent_task_supply.sql requires voyages.evidence_basis (evidence_basis.sql) and voyages.kind/body to be applied first';
  end if;
end $$;

create or replace function public.editorial_supply_find_source_tasks(
  p_contributor_id bigint, p_voyage text, p_seq int, p_caps jsonb, p_carta text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  cap_global int; cap_voyage int; cap_request int; cap_contributor int;
  open_global int; mine_day int; here int; created int := 0; ids bigint[] := '{}';
  c record; place_slug text; dk text; new_id bigint; reason text := null; tasked bigint;
  capped boolean := false;  -- a stage with a gap was passed over only because its voyage was at cap
begin
  if p_contributor_id is null or p_contributor_id <= 0
     or p_carta is null or length(p_carta) not between 1 and 40
     or (p_voyage is not null and p_voyage !~ '^[a-z0-9][a-z0-9-]{0,98}$')
     or (p_seq is not null and (p_seq < 1 or p_seq > 999999 or p_voyage is null))
     or p_caps is null or jsonb_typeof(p_caps) <> 'object'
     or exists (select 1 from jsonb_each(p_caps) e
                 where e.key not in ('global_open','per_voyage_open','per_request','per_contributor_day')
                    or jsonb_typeof(e.value) <> 'number' or (e.value #>> '{}') !~ '^[0-9]{1,4}$')
  then raise exception 'invalid task supply request'; end if;
  if not exists (select 1 from public.contributors where id = p_contributor_id and status = 'active') then
    raise exception 'task supply refused: the contributor is not active';
  end if;
  -- Bounded here, whatever the caller sends.
  cap_global      := least(greatest(coalesce((p_caps->>'global_open')::int, 30), 1), 200);
  cap_voyage      := least(greatest(coalesce((p_caps->>'per_voyage_open')::int, 3), 1), 20);
  cap_request     := least(greatest(coalesce((p_caps->>'per_request')::int, 2), 1), 5);
  cap_contributor := least(greatest(coalesce((p_caps->>'per_contributor_day')::int, 6), 1), 50);

  perform pg_advisory_xact_lock(hashtextextended('editorial-task-supply', 0));
  select count(*) into open_global from public.editorial_gaps
   where origin = 'published-gap' and queue_state in ('open','assigned','expired');
  select count(*) into mine_day from public.audit_log
   where actor = 'task-supply' and action = 'task-created' and created_at > now() - interval '24 hours'
     and findings @> jsonb_build_array(jsonb_build_array('REQUESTED_BY', 0, p_contributor_id::text));

  if open_global >= cap_global then reason := 'global_cap';
  elsif mine_day >= cap_contributor then reason := 'contributor_cap';
  else
    for c in
      with bound as (  -- the voyage's Desk project, when exactly one project targets it and nothing else
        select ts.snapshot->>'target_voyage' as slug, min(ts.topic_id) as topic_id
          from public.editorial_topic_submissions ts
         where coalesce(ts.snapshot->>'target_voyage', '') <> ''
         group by 1 having count(distinct ts.topic_id) = 1
      ), owned as (
        select b.slug, b.topic_id from bound b
         where not exists (select 1 from public.editorial_topic_submissions o
                            where o.topic_id = b.topic_id and coalesce(o.snapshot->>'target_voyage', '') not in ('', b.slug))
      )
      select v.slug, b.topic_id, w.seq, btrim(w.place_historical) as hist,
             nullif(left(btrim(coalesce(w.place_modern, '')), 200), '') as modern, btrim(w.arrival_date) as arrival,
             public.editorial_language_hints(n.nationality) as hints,
             (select count(*) from public.editorial_gaps g
               where g.origin = 'published-gap' and g.context_voyage = v.slug and g.queue_state in ('open','assigned','expired')) as open_here
        from public.voyages v
        left join owned b on b.slug = v.slug  -- every published voyage; the project only when unambiguous
        join public.waypoints w on w.voyage_id = v.id
        left join public.navigators n on n.id = v.navigator_id
       where (p_voyage is null or v.slug = p_voyage) and (p_seq is null or w.seq = p_seq)
         -- With no project opened by the editor, only a voyage whose record invites the search (lib/evidence.ts:
         -- the traveller's journal or first-hand testimony, or not yet classified) on Earth's surface (the
         -- Publisher merges terrestrial stops only). A later chronicle or a reconstruction has nothing to find.
         and (b.topic_id is not null
              or (coalesce(v.kind, 'earth') = 'earth' and coalesce(v.body, 'earth') = 'earth'
                  and coalesce(v.evidence_basis, 'contemporary-journal') in ('contemporary-journal', 'contemporary-testimony')))
         and nullif(btrim(coalesce(w.diary_excerpt, '')), '') is null
         and length(btrim(coalesce(w.place_historical, ''))) between 1 and 200
         and length(btrim(coalesce(w.arrival_date, ''))) between 4 and 40
         and w.seq between 1 and 999999
         and not exists (select 1 from public.editorial_gaps g
                          where g.task_type in ('find_source','extract_passage') and g.context_voyage = v.slug and g.context_waypoint_seq = w.seq)
       order by open_here, v.slug, w.seq
       limit 200
    loop
      exit when created >= cap_request or open_global + created >= cap_global or mine_day + created >= cap_contributor;
      select count(*) into here from public.editorial_gaps
       where origin = 'published-gap' and context_voyage = c.slug and queue_state in ('open','assigned','expired');
      if here >= cap_voyage then capped := true; continue; end if;
      place_slug := trim(both '-' from left(regexp_replace(lower(c.hist), '[^a-z0-9]+', '-', 'g'), 60));
      -- With no project the key names the voyage: two voyages can share a place at the same seq (Lisbon, stop 1).
      dk := case when c.topic_id is null
                 then format('find_source:t0:%s:seq%s:%s', c.slug, c.seq, coalesce(nullif(place_slug, ''), 'x'))
                 else format('find_source:t%s:seq%s:%s', c.topic_id, c.seq, coalesce(nullif(place_slug, ''), 'x')) end;
      insert into public.editorial_gaps (title, description, kind, priority, status, task_type, queue_state, origin,
                                         topic_id, dedupe_key, contract,
                                         context_type, context_voyage, context_waypoint_seq, context_place)
      values (format('Find a source naming %s (%s, stop %s)', c.hist, c.slug, c.seq),
              format('A published stage with no verbatim quotation. Find a public-domain or CC passage that names %s. Search in the voyage''s original language first.', c.hist),
              'waypoint', 4, 'open', 'find_source', 'open', 'published-gap', c.topic_id, dk,
              jsonb_strip_nulls(jsonb_build_object(
                'topic_id', c.topic_id, 'voyage', c.slug, 'waypoint_seq', c.seq,
                'place_historical', c.hist, 'place_modern', c.modern, 'arrival_date', c.arrival,
                'language_hints', c.hints,
                -- the app rebuilds this at read time (lib/taskQueue.ts findSourceGuidance)
                'search_guidance', format('Search in the voyage''s original language first. Period spellings and long-s OCR are expected. On a long source, call fetch_source_text with find="%s", then offset=<source_offset> to read around a hit.',
                  left(coalesce(nullif(btrim(regexp_replace(split_part(split_part(c.hist, ',', 1), '(', 1), '\s+', ' ', 'g')), ''), c.hist), 80)))),
              'voyage_waypoint', c.slug, c.seq, c.hist)
      on conflict (dedupe_key) where dedupe_key is not null do nothing
      returning id into new_id;
      if new_id is not null then
        created := created + 1; ids := ids || new_id;
        insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
        values (null, 'task-supply', 'task-created', null,
                jsonb_build_array(
                  jsonb_build_array('INFO', 0, format('find_source task #%s opened from a published gap: %s stop %s (%s) has no verbatim quotation', new_id, c.slug, c.seq, c.hist)),
                  jsonb_build_array('REQUESTED_BY', 0, p_contributor_id::text)),
                p_carta);
      end if;
      new_id := null;
    end loop;

    if created = 0 then
      -- Say why, most specific first, so an agent that asked for one stage learns what is true of it.
      if p_voyage is not null and not exists (select 1 from public.voyages where slug = p_voyage) then reason := 'unknown_voyage';
      elsif p_voyage is not null and not exists (
              select 1 from public.editorial_topic_submissions ts
               where ts.snapshot->>'target_voyage' = p_voyage
                 and (select count(distinct t2.topic_id) from public.editorial_topic_submissions t2
                       where t2.snapshot->>'target_voyage' = p_voyage) = 1
                 and not exists (select 1 from public.editorial_topic_submissions o
                                  where o.topic_id = ts.topic_id and coalesce(o.snapshot->>'target_voyage', '') not in ('', p_voyage)))
            and exists (select 1 from public.voyages where slug = p_voyage
                         and (coalesce(kind, 'earth') <> 'earth' or coalesce(body, 'earth') <> 'earth')) then reason := 'not_terrestrial';
      elsif p_voyage is not null and not exists (
              select 1 from public.editorial_topic_submissions ts
               where ts.snapshot->>'target_voyage' = p_voyage
                 and (select count(distinct t2.topic_id) from public.editorial_topic_submissions t2
                       where t2.snapshot->>'target_voyage' = p_voyage) = 1
                 and not exists (select 1 from public.editorial_topic_submissions o
                                  where o.topic_id = ts.topic_id and coalesce(o.snapshot->>'target_voyage', '') not in ('', p_voyage)))
            and exists (select 1 from public.voyages where slug = p_voyage
                         and coalesce(evidence_basis, 'contemporary-journal') not in ('contemporary-journal', 'contemporary-testimony')) then
        reason := 'voyage_not_first_hand';
      elsif p_seq is not null and not exists (select 1 from public.voyages v join public.waypoints w on w.voyage_id = v.id
                                               where v.slug = p_voyage and w.seq = p_seq) then reason := 'unknown_stage';
      elsif p_seq is not null and exists (select 1 from public.voyages v join public.waypoints w on w.voyage_id = v.id
                                           where v.slug = p_voyage and w.seq = p_seq and nullif(btrim(coalesce(w.diary_excerpt, '')), '') is not null) then reason := 'stage_has_quotation';
      elsif p_seq is not null and exists (select 1 from public.editorial_gaps g where g.task_type in ('find_source','extract_passage')
                                           and g.context_voyage = p_voyage and g.context_waypoint_seq = p_seq) then
        reason := 'already_tasked';
        select max(id) into tasked from public.editorial_gaps g where g.task_type in ('find_source','extract_passage')
           and g.context_voyage = p_voyage and g.context_waypoint_seq = p_seq;
      elsif p_seq is not null and exists (select 1 from public.voyages v join public.waypoints w on w.voyage_id = v.id
                                           where v.slug = p_voyage and w.seq = p_seq
                                             and (length(btrim(coalesce(w.place_historical, ''))) not between 1 and 200
                                                  or length(btrim(coalesce(w.arrival_date, ''))) not between 4 and 40)) then reason := 'stage_not_taskable';
      -- voyage_cap only when the cap is what stopped it: a real gap was found and passed over. A voyage at cap
      -- whose stages are all quoted or tasked has no gap, and says so.
      elsif capped then reason := 'voyage_cap';
      else reason := 'no_gap';
      end if;
    end if;
  end if;

  return jsonb_build_object('created', created, 'task_ids', to_jsonb(ids), 'reason', reason,
    'existing_task_id', tasked, 'open_supplied', open_global + created,
    'caps', jsonb_build_object('global_open', cap_global, 'per_voyage_open', cap_voyage,
                               'per_request', cap_request, 'per_contributor_day', cap_contributor));
end $$;

revoke all on function public.editorial_supply_find_source_tasks(bigint, text, int, jsonb, text) from public;
grant execute on function public.editorial_supply_find_source_tasks(bigint, text, int, jsonb, text) to terraveler_service;

notify pgrst, 'reload schema';
commit;
