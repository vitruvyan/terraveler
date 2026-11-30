-- One task queue for internal and external agents (docs/AGENT_TASK_QUEUE.md §7, Slice 12).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql (Slice 5). The operator applies it; no repo tooling does.
-- Creates typed find_source tasks for waypoints the dossier compiler dropped because no
-- consulted passage names them. The contract is built HERE from public task data only (place
-- names, voyage slug, dates, language hints); any other key in the input is discarded, so
-- dossier text can never reach a task. Idempotent: dedupe_key = 'find_source:t<topic>:seq<n>'.
-- Re-runnable.
begin;

-- Preflight (same reason as agent_task_claims.sql): PL/pgSQL bodies are not checked at create
-- time, so fail the whole transaction instead of breaking every call at run time.
do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','contract','topic_id','origin','dedupe_key','queue_state']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or not exists (select 1 from pg_indexes
                     where schemaname = 'public' and indexname = 'editorial_gaps_dedupe_idx') then
    raise exception 'agent_task_create.sql requires agent_task_queue.sql (slice 5) to be applied first: editorial_gaps is missing %',
      coalesce(missing, 'the editorial_gaps_dedupe_idx index');
  end if;
end $$;

-- p_waypoints: [{seq, place_historical, place_modern?, arrival_date, language_hints?[]}]
-- Returns {created, existing, task_ids}.
create or replace function public.editorial_create_find_source_tasks(
  p_topic_id bigint, p_voyage text, p_waypoints jsonb, p_carta text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  w jsonb; seq int; hist text; modern text; arrival text; hints jsonb; dk text; new_id bigint;
  created int := 0; existing int := 0; ids bigint[] := '{}';
begin
  if p_topic_id is null or p_topic_id <= 0
     or p_voyage is null or p_voyage !~ '^[a-z0-9][a-z0-9-]{0,98}$'
     or p_waypoints is null or jsonb_typeof(p_waypoints) <> 'array' or jsonb_array_length(p_waypoints) > 100
  then raise exception 'invalid find_source task request'; end if;
  if not exists (select 1 from public.editorial_topics where id = p_topic_id) then
    raise exception 'topic not found';
  end if;
  for w in select * from jsonb_array_elements(p_waypoints) loop
    if jsonb_typeof(w) <> 'object' or jsonb_typeof(w->'seq') <> 'number' or (w->>'seq') !~ '^[0-9]{1,6}$'
       or jsonb_typeof(w->'place_historical') <> 'string' or length(trim(w->>'place_historical')) not between 1 and 200
       or jsonb_typeof(w->'arrival_date') <> 'string' or length(w->>'arrival_date') not between 4 and 40
    then raise exception 'invalid waypoint in find_source task request'; end if;
    seq := (w->>'seq')::int;
    hist := trim(w->>'place_historical');
    modern := case when jsonb_typeof(w->'place_modern') = 'string' then left(trim(w->>'place_modern'), 200) end;
    arrival := w->>'arrival_date';
    hints := coalesce((select jsonb_agg(h order by o) from (
               select h, min(o) o from jsonb_array_elements_text(
                 case when jsonb_typeof(w->'language_hints') = 'array' then w->'language_hints' else '[]'::jsonb end)
                 with ordinality t(h, o)
                where h ~ '^[a-z]{2,3}$' group by h order by min(o) limit 6) s), '[]'::jsonb);
    if jsonb_array_length(hints) = 0 then hints := '["en"]'::jsonb; end if;
    dk := format('find_source:t%s:seq%s', p_topic_id, seq);
    insert into public.editorial_gaps (title, description, kind, priority, status, task_type, queue_state, origin,
                                       topic_id, dedupe_key, contract)
    values (format('Find a source naming %s (%s, stop %s)', hist, p_voyage, seq),
            format('Find a public-domain or CC passage that names %s. Search in the voyage''s original language first.', hist),
            'waypoint', 3, 'open', 'find_source', 'open', 'compiler-drop', p_topic_id, dk,
            jsonb_strip_nulls(jsonb_build_object(
              'topic_id', p_topic_id, 'voyage', p_voyage, 'waypoint_seq', seq,
              'place_historical', hist, 'place_modern', modern, 'arrival_date', arrival,
              'language_hints', hints,
              'search_guidance', 'Search in the voyage''s original language first; period spellings and long-s OCR (''Caftries'') are expected')))
    on conflict (dedupe_key) where dedupe_key is not null do nothing
    returning id into new_id;
    if new_id is null then
      existing := existing + 1;
    else
      created := created + 1; ids := ids || new_id;
      insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'compiler-drop', 'task-created', null,
              jsonb_build_array(jsonb_build_array('INFO', 0,
                format('find_source task #%s created for topic %s stop %s (%s): no consulted passage names this place', new_id, p_topic_id, seq, hist))),
              p_carta);
    end if;
    new_id := null;
  end loop;
  return jsonb_build_object('created', created, 'existing', existing, 'task_ids', to_jsonb(ids));
end $$;

revoke all on function public.editorial_create_find_source_tasks(bigint, text, jsonb, text) from public;
grant execute on function public.editorial_create_find_source_tasks(bigint, text, jsonb, text) to terraveler_service;

notify pgrst, 'reload schema';
commit;
