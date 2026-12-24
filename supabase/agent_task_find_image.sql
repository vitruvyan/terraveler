-- find_image tasks from published gaps, delivered from the agent's own Commons receipt and reviewed by the crew
-- (docs/AGENT_TASK_QUEUE.md, "Amendment, December 2026: stage enrichments"). Canonical VPS PostgreSQL, not
-- Supabase Auth.
--
-- Apply AFTER agent_task_supply.sql, agent_task_delivery.sql, agent_task_review.sql,
-- agent_task_review_crew_only.sql and editorial_commons_images.sql. The operator applies it; no repo tooling
-- does. Re-runnable. If agent_task_review.sql is ever re-applied, re-apply THIS file afterwards: it replaces
-- editorial_open_review_task and editorial_record_review with versions that know a find_image delivery.
--
-- Until it is applied the app stays inert: request_task {kind:"image"} answers that image tasks are not open
-- on this server (a missing function is "off", never an error), fetch_commons_image records no owner row (so a
-- find_image delivery would find no receipt), and nothing else changes.
--
-- What it does:
--   1. editorial_record_consultation_owner accepts a fetch_commons_image consultation as well as a
--      fetch_source_text one, so the Commons file an agent read is ITS receipt, exactly as a text read is.
--   2. editorial_supply_find_image_tasks: the find_source supply's twin (agent_task_supply.sql) for PUBLISHED
--      stages with no image (waypoints.media_url empty and waypoints.media empty). Same guardrails: every published
--      voyage, with its Desk project's topic_id only when unambiguous; everything in a task is read here from published rows; caps bounded
--      here; one advisory lock (the same one as the find_source supply, so the two cannot race each other's
--      counts); one audit row per task with the requesting contributor as a machine-readable finding; tasks
--      are open to every eligible agent. Terrestrial voyages only: the Publisher merges terrestrial stops only.
--   3. editorial_open_review_task: a find_image delivery in 'in_review' gets a review_evidence task whose
--      contract carries `stored_image` (copied by the server from the delivery's evidence, no agent text).
--      The find_source / extract_passage branch is unchanged, line for line.
--   4. editorial_record_review: for a find_image target, `supported` must cite the reviewer's OWN
--      fetch_commons_image receipt of the same file (same title), and `contradicted` is refused (a counter
--      SPAN has no meaning against a picture: an image the crew cannot support is unverifiable, and three
--      unverifiable rounds go to the Desk as before). Everything else is unchanged, line for line.
begin;

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','contract','topic_id','origin','dedupe_key','queue_state','context_type','context_voyage','context_waypoint_seq','context_place']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or to_regprocedure('public.editorial_supply_find_source_tasks(bigint,text,integer,jsonb,text)') is null
     or to_regprocedure('public.editorial_language_hints(text)') is null
     or to_regprocedure('public.editorial_record_consultation_owner(uuid,bigint)') is null
     or to_regprocedure('public.editorial_open_review_task(bigint,text)') is null
     or to_regprocedure('public.editorial_review_refusal(bigint,bigint)') is null
     or to_regprocedure('public.editorial_crew_reviewer_model(bigint)') is null
     or to_regprocedure('public.editorial_contributor_anchored(bigint)') is null
     or to_regprocedure('public.editorial_norm_url(text)') is null
     or to_regclass('public.editorial_consultation_owners') is null
     or to_regclass('public.editorial_mcp_consultations') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'waypoints' and column_name = 'media')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'waypoints' and column_name = 'media_url') then
    raise exception 'agent_task_find_image.sql requires agent_task_supply.sql, agent_task_delivery.sql, agent_task_review.sql (and agent_task_review_crew_only.sql) and voyage_kinds_and_media.sql to be applied first (missing: %)',
      coalesce(missing, 'a table, function or column');
  end if;
end $$;

-- 1. A Commons read is a receipt too.
create or replace function public.editorial_record_consultation_owner(p_consultation_id uuid, p_contributor_id bigint)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if p_consultation_id is null or p_contributor_id is null
     or not exists (select 1 from public.editorial_mcp_consultations where id = p_consultation_id and tool in ('fetch_source_text', 'fetch_commons_image'))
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

-- 2. Supply. Returns {created, task_ids, reason, existing_task_id, open_supplied, caps}. reason is null when a
-- task was opened, else one code: global_cap | contributor_cap | voyage_cap | unknown_voyage | unknown_stage |
-- stage_has_image | stage_not_taskable | not_terrestrial | already_tasked | no_gap.
create or replace function public.editorial_supply_find_image_tasks(
  p_contributor_id bigint, p_voyage text, p_seq int, p_caps jsonb, p_carta text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  cap_global int; cap_voyage int; cap_request int; cap_contributor int;
  open_global int; mine_day int; here int; created int := 0; ids bigint[] := '{}';
  c record; place_slug text; dk text; new_id bigint; reason text := null; tasked bigint;
  capped boolean := false;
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
  cap_global      := least(greatest(coalesce((p_caps->>'global_open')::int, 30), 1), 200);
  cap_voyage      := least(greatest(coalesce((p_caps->>'per_voyage_open')::int, 3), 1), 20);
  cap_request     := least(greatest(coalesce((p_caps->>'per_request')::int, 2), 1), 5);
  cap_contributor := least(greatest(coalesce((p_caps->>'per_contributor_day')::int, 6), 1), 50);

  -- The find_source supply's lock: the per-contributor day count below is shared by both supplies.
  perform pg_advisory_xact_lock(hashtextextended('editorial-task-supply', 0));
  select count(*) into open_global from public.editorial_gaps
   where origin = 'published-gap' and task_type = 'find_image' and queue_state in ('open','assigned','expired');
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
             nullif(left(btrim(coalesce(w.place_modern, '')), 200), '') as modern,
             nullif(left(btrim(coalesce(w.arrival_date, '')), 40), '') as arrival,
             nullif(left(btrim(coalesce(n.name, '')), 120), '') as navigator,
             nullif(left(btrim(coalesce(v.title, '')), 200), '') as voyage_title,
             (select count(*) from public.editorial_gaps g
               where g.origin = 'published-gap' and g.task_type = 'find_image' and g.context_voyage = v.slug
                 and g.queue_state in ('open','assigned','expired')) as open_here
        from public.voyages v
        left join owned b on b.slug = v.slug  -- every published voyage; the project only when unambiguous
        join public.waypoints w on w.voyage_id = v.id
        left join public.navigators n on n.id = v.navigator_id
       where (p_voyage is null or v.slug = p_voyage) and (p_seq is null or w.seq = p_seq)
         and coalesce(v.kind, 'earth') = 'earth' and coalesce(v.body, 'earth') = 'earth'
         and nullif(btrim(coalesce(w.media_url, '')), '') is null
         and (w.media is null or jsonb_typeof(w.media) <> 'array' or jsonb_array_length(w.media) = 0)
         and length(btrim(coalesce(w.place_historical, ''))) between 1 and 200
         -- an undated stop cannot be told from its namesakes (Cortes stops 11 and 12 are both "Mexico"),
         -- so the enrichment bridge would never publish to it: no task is opened that can never land
         and nullif(btrim(coalesce(w.arrival_date, '')), '') is not null
         and w.seq between 1 and 999999
         and not exists (select 1 from public.editorial_gaps g
                          where g.task_type = 'find_image' and g.context_voyage = v.slug and g.context_waypoint_seq = w.seq)
       order by open_here, v.slug, w.seq
       limit 200
    loop
      exit when created >= cap_request or open_global + created >= cap_global or mine_day + created >= cap_contributor;
      select count(*) into here from public.editorial_gaps
       where origin = 'published-gap' and task_type = 'find_image' and context_voyage = c.slug and queue_state in ('open','assigned','expired');
      if here >= cap_voyage then capped := true; continue; end if;
      place_slug := trim(both '-' from left(regexp_replace(lower(c.hist), '[^a-z0-9]+', '-', 'g'), 60));
      -- With no project the key names the voyage: two voyages can share a place at the same seq (Lisbon, stop 1).
      dk := case when c.topic_id is null
                 then format('find_image:t0:%s:seq%s:%s', c.slug, c.seq, coalesce(nullif(place_slug, ''), 'x'))
                 else format('find_image:t%s:seq%s:%s', c.topic_id, c.seq, coalesce(nullif(place_slug, ''), 'x')) end;
      insert into public.editorial_gaps (title, description, kind, priority, status, task_type, queue_state, origin,
                                         topic_id, dedupe_key, contract,
                                         context_type, context_voyage, context_waypoint_seq, context_place)
      values (format('Find an image for %s (%s, stop %s)', c.hist, c.slug, c.seq),
              format('A published stage with no image. Find a public-domain or CC Wikimedia Commons file that depicts %s, this voyage or its traveller, with its author, date and licence stated on Commons.', c.hist),
              'media', 4, 'open', 'find_image', 'open', 'published-gap', c.topic_id, dk,
              jsonb_strip_nulls(jsonb_build_object(
                'topic_id', c.topic_id, 'voyage', c.slug, 'waypoint_seq', c.seq,
                'place_historical', c.hist, 'place_modern', c.modern, 'arrival_date', c.arrival,
                'navigator', c.navigator, 'voyage_title', c.voyage_title,
                -- built from the stage's own place name; served as stored
                'search_guidance', format('search_commons_images with the place, the traveller or the voyage (e.g. "%s"), then fetch_commons_image on one usable candidate: that read is your receipt. Deliver {consultation_id}.',
                  left(coalesce(nullif(btrim(regexp_replace(split_part(split_part(c.hist, ',', 1), '(', 1), '\s+', ' ', 'g')), ''), c.hist), 80)))),
              'voyage_waypoint', c.slug, c.seq, c.hist)
      on conflict (dedupe_key) where dedupe_key is not null do nothing
      returning id into new_id;
      if new_id is not null then
        created := created + 1; ids := ids || new_id;
        insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
        values (null, 'task-supply', 'task-created', null,
                jsonb_build_array(
                  jsonb_build_array('INFO', 0, format('find_image task #%s opened from a published gap: %s stop %s (%s) has no image', new_id, c.slug, c.seq, c.hist)),
                  jsonb_build_array('REQUESTED_BY', 0, p_contributor_id::text)),
                p_carta);
      end if;
      new_id := null;
    end loop;

    if created = 0 then
      if p_voyage is not null and not exists (select 1 from public.voyages where slug = p_voyage) then reason := 'unknown_voyage';
      elsif p_voyage is not null and exists (select 1 from public.voyages where slug = p_voyage
                                              and (coalesce(kind, 'earth') <> 'earth' or coalesce(body, 'earth') <> 'earth')) then reason := 'not_terrestrial';
      elsif p_seq is not null and not exists (select 1 from public.voyages v join public.waypoints w on w.voyage_id = v.id
                                               where v.slug = p_voyage and w.seq = p_seq) then reason := 'unknown_stage';
      elsif p_seq is not null and exists (select 1 from public.voyages v join public.waypoints w on w.voyage_id = v.id
                                           where v.slug = p_voyage and w.seq = p_seq
                                             and (nullif(btrim(coalesce(w.media_url, '')), '') is not null
                                                  or (jsonb_typeof(w.media) = 'array' and jsonb_array_length(w.media) > 0))) then reason := 'stage_has_image';
      elsif p_seq is not null and exists (select 1 from public.editorial_gaps g where g.task_type = 'find_image'
                                           and g.context_voyage = p_voyage and g.context_waypoint_seq = p_seq) then
        reason := 'already_tasked';
        select max(id) into tasked from public.editorial_gaps g where g.task_type = 'find_image'
           and g.context_voyage = p_voyage and g.context_waypoint_seq = p_seq;
      elsif p_seq is not null and exists (select 1 from public.voyages v join public.waypoints w on w.voyage_id = v.id
                                           where v.slug = p_voyage and w.seq = p_seq
                                             and length(btrim(coalesce(w.place_historical, ''))) not between 1 and 200) then reason := 'stage_not_taskable';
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
revoke all on function public.editorial_supply_find_image_tasks(bigint, text, int, jsonb, text) from public;
grant execute on function public.editorial_supply_find_image_tasks(bigint, text, int, jsonb, text) to terraveler_service;

-- 3. A review task for a delivery waiting in 'in_review'. The span branch is agent_task_review.sql's, unchanged.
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
  select id into open_id from public.editorial_gaps
   where parent_gap_id = tg.id and task_type = 'review_evidence' and queue_state in ('open','assigned','claimed','expired') limit 1;
  if open_id is not null then return jsonb_build_object('created', false, 'task_id', open_id); end if;
  select count(*) into rounds from public.editorial_gaps where parent_gap_id = tg.id and task_type = 'review_evidence';
  if rounds >= 3 then return jsonb_build_object('created', false, 'capped', true); end if;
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

-- 4. The review itself: agent_task_review.sql's function with exactly two changes, both marked IMAGE below.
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
  image_title text;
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
    -- IMAGE (1 of 2): nobody judges a file without having read its Commons record: supported cites the reviewer's
    -- OWN fetch_commons_image receipt of the same file title. A counter span has no meaning against a picture.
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
  -- IMAGE (2 of 2): the reviewer's own receipt is recorded with the review, so the gate can find it.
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
    decision := 'unverifiable';
    nxt := public.editorial_open_review_task(t.id, p_carta);
    if (nxt ->> 'capped') = 'true' then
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
      execute format('revoke all on function public.editorial_supply_find_image_tasks(bigint, text, int, jsonb, text) from %I', r);
      execute format('revoke all on function public.editorial_record_consultation_owner(uuid, bigint) from %I', r);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
