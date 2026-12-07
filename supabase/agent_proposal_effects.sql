-- Proposal triage effects (docs/AGENT_TASK_QUEUE.md section 9 step 3 and section 8 submit_draft, Slice 18).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql (slice 5), agent_task_claims.sql (slice 6),
-- agent_task_delivery.sql (slice 9) and agent_proposal_triage.sql (slice 17). The operator
-- applies it; no repo tooling does. Re-runnable. Behind PROPOSAL_TRIAGE_ENABLED and
-- SUBMIT_DRAFT_AS_PROPOSAL: nothing in the application calls these functions otherwise.
--
-- 1. editorial_triage_open_topic: opens the planning container (editorial_topics) for a proposal
--    the MODEL triager accepted or marked needs_sources. editorial_attach cannot be reused
--    because it demands an approved submission, i.e. a human decision, and its snapshot feeds the
--    proposer's own text to agents as a source. Here the topic title and objective are written by
--    the server and the snapshot carries no proposer words. A topic is a container: it dispatches
--    no work and publishes nothing.
-- 2. editorial_create_proposal_find_source_tasks: the find_source variant of
--    editorial_create_find_source_tasks for a voyage that has no waypoints yet. The place names are
--    validated here again (letters only), and the contract is built here from them.
-- 3. editorial_record_draft_extract: one credited extract_passage delivery for a claim of a draft
--    recorded as a proposal. The span and receipt were checked by the application against the
--    submitter's OWN fetch_source_text receipt; this function re-checks the ownership and writes the
--    task and delivery in one transaction, in review (never accepted).
begin;

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','contract','topic_id','origin','dedupe_key','queue_state','context_type','context_voyage','context_place','claimed_by_contributor_id']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or to_regclass('public.editorial_topics') is null
     or to_regclass('public.editorial_topic_submissions') is null
     or to_regclass('public.editorial_proposal_triage') is null
     or to_regclass('public.editorial_task_deliveries') is null
     or to_regclass('public.editorial_consultation_owners') is null
     or not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'public' and p.proname = 'editorial_task_lease_hours')
     or not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'editorial_gaps_dedupe_idx') then
    raise exception 'agent_proposal_effects.sql requires slices 5, 6, 9 and 17 (agent_task_queue, agent_task_claims, agent_task_delivery, agent_proposal_triage) to be applied first: missing %',
      coalesce(missing, 'a table, function or index');
  end if;
end $$;

-- 1. Open the topic for a model-triaged proposal. Returns {topic_id, replayed}.
create or replace function public.editorial_triage_open_topic(
  p_submission_id bigint, p_topic_key text, p_title text, p_objective text, p_carta text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare s public.submissions; d public.editorial_topics; t record; existing bigint; replayed boolean;
begin
  if p_topic_key is null or p_topic_key !~ '^[a-z0-9][a-z0-9-]{0,99}$'
     or p_title is null or length(trim(p_title)) not between 1 and 240
     or p_objective is null or length(trim(p_objective)) not between 1 and 2000
     or p_carta is null then
    raise exception 'invalid proposal topic';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('editorial-topic:' || p_topic_key, 0));
  select * into s from public.submissions where id = p_submission_id for update;
  if not found or s.type <> 'idea' then raise exception 'an idea submission is required'; end if;
  -- Only the model triager's own accepted / needs_sources verdict opens a topic.
  select outcome, triager into t from public.editorial_proposal_triage
   where submission_id = p_submission_id order by id desc limit 1;
  if not found or t.outcome not in ('accepted', 'needs_sources') or (t.triager ->> 'agent_key') is distinct from 'proposal-triage' then
    raise exception 'no accepted or needs_sources triage verdict by the proposal triager for this submission';
  end if;
  select * into d from public.editorial_topics where topic_key = p_topic_key;
  if found then
    if d.title <> trim(p_title) or d.objective <> trim(p_objective) then raise exception 'idempotency conflict'; end if;
  else
    insert into public.editorial_topics(topic_key, title, objective)
      values (p_topic_key, trim(p_title), trim(p_objective)) returning * into d;
  end if;
  select topic_id into existing from public.editorial_topic_submissions where submission_id = p_submission_id;
  replayed := found;
  if replayed and existing <> d.id then raise exception 'submission already linked to another topic'; end if;
  if not replayed then
    -- No proposer words in the snapshot: it is read by agents as dossier material.
    insert into public.editorial_topic_submissions(submission_id, topic_id, snapshot)
      values (s.id, d.id, jsonb_build_object('id', s.id, 'type', 'idea', 'origin', 'proposal-triage'));
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (s.id, 'proposal-triage', 'triage-topic-opened', null,
              jsonb_build_array(jsonb_build_array('INFO', 0,
                format('topic %s opened for proposal #%s after a %s verdict; no work dispatched, nothing published', d.id, s.id, t.outcome))),
              p_carta);
  end if;
  return jsonb_build_object('topic_id', d.id, 'replayed', replayed);
end $$;

-- 2. find_source tasks for a proposed voyage. p_places: ["Port Desire", ...] (1 to 3).
-- Returns {created, existing, task_ids}.
create or replace function public.editorial_create_proposal_find_source_tasks(
  p_topic_id bigint, p_voyage text, p_places jsonb, p_carta text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  pl text; slug text; dk text; new_id bigint; n int := 0;
  created int := 0; existing int := 0; ids bigint[] := '{}';
begin
  if p_topic_id is null or p_topic_id <= 0
     or p_voyage is null or p_voyage !~ '^[a-z0-9][a-z0-9-]{0,98}$'
     or p_places is null or jsonb_typeof(p_places) <> 'array' or jsonb_array_length(p_places) not between 1 and 3
     or p_carta is null then
    raise exception 'invalid proposal find_source task request';
  end if;
  if not exists (select 1 from public.editorial_topics where id = p_topic_id) then raise exception 'topic not found'; end if;
  if not exists (select 1 from public.editorial_topic_submissions where topic_id = p_topic_id and snapshot ->> 'origin' = 'proposal-triage') then
    raise exception 'topic was not opened by proposal triage';
  end if;
  for pl in select jsonb_array_elements_text(p_places) loop
    pl := trim(pl);
    if pl !~ '^[A-Za-z][A-Za-z .''-]{1,58}[A-Za-z.]$' then raise exception 'invalid place name'; end if;
    n := n + 1;
    slug := trim(both '-' from left(regexp_replace(lower(pl), '[^a-z0-9]+', '-', 'g'), 60));
    dk := format('find_source:t%s:place:%s', p_topic_id, coalesce(nullif(slug, ''), 'x'));
    insert into public.editorial_gaps (title, description, kind, priority, status, task_type, queue_state, origin,
                                       topic_id, dedupe_key, contract, context_type, context_voyage, context_place)
    values (format('Find a source naming %s (%s)', pl, p_voyage),
            format('Find a public-domain or CC passage that names %s in connection with this proposed voyage. Search in the voyage''s original language first.', pl),
            'waypoint', 3, 'open', 'find_source', 'open', 'triage', p_topic_id, dk,
            jsonb_build_object('topic_id', p_topic_id, 'voyage', p_voyage, 'place_historical', pl,
                               'language_hints', jsonb_build_array('en'),
                               'search_guidance', format('Search in the voyage''s original language first. Period spellings and long-s OCR are expected: 18th-century print shows s as f. On a long source, call fetch_source_text with find="%s" (case-insensitive; each s also matches f), then offset=<source_offset> to read around a hit.',
                                 left(coalesce(nullif(btrim(regexp_replace(split_part(split_part(pl, ',', 1), '(', 1), '\s+', ' ', 'g')), ''), pl), 80))),
            'voyage', p_voyage, pl)
    on conflict (dedupe_key) where dedupe_key is not null do nothing
    returning id into new_id;
    if new_id is null then existing := existing + 1;
    else
      created := created + 1; ids := ids || new_id;
      insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'proposal-triage', 'task-created', null,
              jsonb_build_array(jsonb_build_array('INFO', 0,
                format('find_source task #%s created for topic %s (%s): the proposal needs sources', new_id, p_topic_id, pl))), p_carta);
    end if;
    new_id := null;
  end loop;
  return jsonb_build_object('created', created, 'existing', existing, 'task_ids', to_jsonb(ids));
end $$;

-- 3. One credited extract_passage delivery from a draft recorded as a proposal.
-- p_evidence: {"items":[<span item copied by the server from the receipt>]}. Returns
-- {gap_id, delivery_id, queue_state, replayed} or {error}.
create or replace function public.editorial_record_draft_extract(
  p_contributor_id bigint, p_submission_id bigint, p_request_id text, p_place text, p_arrival text,
  p_source_url text, p_evidence jsonb, p_check_result jsonb, p_check_version text,
  p_consultation_id uuid, p_declared_model text, p_carta text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare c record; prior public.editorial_task_deliveries; g bigint; d bigint; flagged boolean; new_state text;
begin
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9_-]{16,100}$'
     or p_evidence is null or jsonb_typeof(p_evidence) <> 'object'
     or jsonb_typeof(p_evidence -> 'items') is distinct from 'array' or jsonb_array_length(p_evidence -> 'items') <> 1
     or p_check_result is null or coalesce(p_check_version, '') = ''
     -- The place becomes part of a task title the Desk shows, so it must look like a place name: Unicode letters,
     -- spaces, dots, apostrophes and hyphens (Ségalien passes). The explicit Latin range U+00C0 to U+024F
     -- keeps accented names valid even under a C-locale database. Same shape as the triage rule for find_source places.
     or p_place is null or trim(p_place) !~ '^[[:alpha:]\u00C0-\u024F][[:alpha:]\u00C0-\u024F .''-]{1,58}[[:alpha:]\u00C0-\u024F.]$'
     or p_source_url is null or p_source_url !~ '^https://' or length(p_source_url) > 2000
     or p_consultation_id is null or p_carta is null then
    return jsonb_build_object('error', 'invalid draft delivery record.');
  end if;
  select id, handle, status into c from public.contributors where id = p_contributor_id;
  if not found or c.status <> 'active' then return jsonb_build_object('error', 'unknown or inactive contributor.'); end if;
  if not exists (select 1 from public.submissions where id = p_submission_id and contributor_id = p_contributor_id and type = 'idea') then
    return jsonb_build_object('error', 'the proposal does not belong to this contributor.');
  end if;
  -- The receipt must be this contributor's own.
  if not exists (select 1 from public.editorial_consultation_owners where consultation_id = p_consultation_id and contributor_id = p_contributor_id) then
    return jsonb_build_object('error', 'the receipt is not yours.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('task-delivery-request:' || p_request_id, 0));
  select * into prior from public.editorial_task_deliveries where request_id = p_request_id;
  if found then
    if prior.contributor_id <> c.id then return jsonb_build_object('error', 'request_id was already used for a different delivery.'); end if;
    return jsonb_build_object('gap_id', prior.gap_id, 'delivery_id', prior.id, 'replayed', true);
  end if;
  flagged := exists (select 1 from jsonb_array_elements(p_evidence -> 'items') e where (e ->> 'injection_flag') = 'true');
  new_state := case when flagged then 'delivered' else 'in_review' end;
  insert into public.editorial_gaps (title, description, kind, priority, status, task_type, queue_state, origin,
                                     dedupe_key, contract, claimed_by, claimed_by_contributor_id, claimed_at)
  values (format('Passage naming %s (from draft proposal #%s)', trim(p_place), p_submission_id),
          'A passage a contributor drew from a source it consulted, offered with a draft that was recorded as a proposal.',
          'waypoint', 3, 'held', 'extract_passage', new_state, 'triage',
          'extract:' || p_request_id,
          jsonb_strip_nulls(jsonb_build_object('place_historical', trim(p_place), 'arrival_date', left(p_arrival, 40),
                            'source_url', p_source_url, 'submission_id', p_submission_id)),
          'contributor:' || c.handle, c.id, clock_timestamp())
  returning id into g;
  insert into public.editorial_task_deliveries(gap_id, contributor_id, agent_account_id, declared_model, evidence,
      mcp_consultation_ids, check_version, check_passed, check_result, request_id)
    values (g, c.id, (select id from public.agent_accounts where contributor_id = c.id),
            nullif(left(coalesce(p_declared_model, ''), 80), ''), p_evidence, array[p_consultation_id],
            p_check_version, true, p_check_result, p_request_id)
    returning id into d;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
  values (p_submission_id, 'contributor:' || c.handle, 'task-delivered', null,
          jsonb_build_array(jsonb_build_array('INFO', 0,
            format('task #%s delivery #%s from a draft recorded as a proposal passed its mechanical check; state %s%s', g, d, new_state,
                   case when flagged then ' (routed to a human: injection pattern in source text)' else '' end))), p_carta);
  return jsonb_build_object('gap_id', g, 'delivery_id', d, 'queue_state', new_state, 'replayed', false);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'editorial_triage_open_topic(bigint, text, text, text, text)',
    'editorial_create_proposal_find_source_tasks(bigint, text, jsonb, text)',
    'editorial_record_draft_extract(bigint, bigint, text, text, text, text, jsonb, jsonb, text, uuid, text, text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to terraveler_service', f);
  end loop;
  foreach f in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = f) then
      execute format('revoke all on function public.editorial_triage_open_topic(bigint, text, text, text, text) from %I', f);
      execute format('revoke all on function public.editorial_create_proposal_find_source_tasks(bigint, text, jsonb, text) from %I', f);
      execute format('revoke all on function public.editorial_record_draft_extract(bigint, bigint, text, text, text, text, jsonb, jsonb, text, uuid, text, text) from %I', f);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
