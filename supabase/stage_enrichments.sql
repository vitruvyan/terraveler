-- Stage enrichments: an accepted delivery becomes a ready-to-publish change to ONE published stage
-- (docs/AGENT_TASK_QUEUE.md, "Amendment, December 2026: stage enrichments"). Canonical VPS PostgreSQL, not
-- Supabase Auth.
--
-- Apply AFTER agent_task_review.sql, agent_task_find_image.sql, publisher_ledger.sql (audit_log.subject_sha256)
-- and verified_spans.sql. The operator applies it; no repo tooling does. Re-runnable. Nothing calls these
-- functions until the enrichment bridge runs (orchestration/enrich.py, ops/editorial/enrichment-bridge.sh,
-- gated by ENRICHMENT_BRIDGE_ENABLED=1); until then this file changes nothing anyone can see.
--
-- Two narrow classes, nothing else:
--   image      a find_image delivery (a Commons file) for a published stage with no image;
--   quotation  a find_source / extract_passage delivery (a verbatim span) for a published stage with no
--              diary_excerpt.
-- Only tasks with origin 'published-gap' are bridged: their waypoint_seq is the PUBLISHED numbering (a
-- compiler-drop task numbers the stops of a draft).
--
-- 1. editorial_stage_enrichments: which delivery became which submission. Append-only. One per delivery.
-- 2. editorial_open_stage_enrichment(delivery, payload, carta): the bridge. Re-checks everything that
--    decides whether the change may exist (accepted delivery, class, published-gap origin, the stage field
--    still EMPTY) and, in one transaction, creates a 'waypoint-enrichment' submission in 'human-review' (the
--    Desk's queue, the same status the dossier compiler uses), the ledger row and an audit row. It never
--    writes to a published stage: publication stays the Publisher's (orchestration/motus/nodes/publisher.py).
--    The payload is built by the bridge from server rows only; this function checks that it describes the
--    delivery it claims and nothing else.
-- 3. editorial_authorize_stage_enrichment(submission, findings, carta): the auto-publisher's approval.
--    Refused unless the Carta version passed in is at least 0.10 (the amendment that delegates these two
--    classes; the code passes lib/carta.ts / MAGNA_CARTA.md, so an unsigned draft is refused here too), the
--    submission is a registered enrichment still in 'human-review' that no human has ruled on, the stage is
--    still empty, the delivery was accepted by the crew reviewer and carries no injection flag. The flag
--    AUTO_PUBLISH_ENRICHMENTS is the code's to check; the database checks everything it can see. On success:
--    status 'approved' and an audit_log verdict 'approve' by 'auto-publisher', pinned by publisher_ledger.sql's
--    trigger to the payload and verified spans as they stand.
begin;

do $$
begin
  if to_regclass('public.editorial_task_deliveries') is null
     or to_regclass('public.editorial_task_decisions') is null
     or to_regclass('public.verified_spans') is null
     or to_regprocedure('public.editorial_supply_find_image_tasks(bigint,text,integer,jsonb,text)') is null
     or to_regprocedure('public.editorial_append_only()') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'audit_log' and column_name = 'subject_sha256')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'waypoints' and column_name = 'media') then
    raise exception 'stage_enrichments.sql requires agent_task_review.sql, agent_task_find_image.sql, publisher_ledger.sql and verified_spans.sql to be applied first';
  end if;
end $$;

create table if not exists public.editorial_stage_enrichments (
  id bigint generated always as identity primary key,
  delivery_id bigint not null unique references public.editorial_task_deliveries(id),
  task_id bigint not null references public.editorial_gaps(id),
  class text not null check (class in ('image', 'quotation')),
  voyage text not null check (voyage ~ '^[a-z0-9][a-z0-9-]{0,98}$'),
  seq int not null check (seq between 1 and 999999),
  submission_id bigint not null unique references public.submissions(id),
  created_at timestamptz not null default clock_timestamp()
);
drop trigger if exists editorial_stage_enrichments_append_only on public.editorial_stage_enrichments;
create trigger editorial_stage_enrichments_append_only before update or delete or truncate on public.editorial_stage_enrichments
  for each statement execute function public.editorial_append_only();
alter table public.editorial_stage_enrichments enable row level security;
revoke all on public.editorial_stage_enrichments from public;
do $$ declare r text; begin
  if exists (select 1 from pg_roles where rolname = 'terraveler_service') then
    execute 'revoke all on public.editorial_stage_enrichments from terraveler_service';
    execute 'grant select on public.editorial_stage_enrichments to terraveler_service';
    execute 'drop policy if exists editorial_stage_enrichments_service_read on public.editorial_stage_enrichments';
    execute 'create policy editorial_stage_enrichments_service_read on public.editorial_stage_enrichments for select to terraveler_service using (true)';
  end if;
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.editorial_stage_enrichments from %I', r);
    end if;
  end loop;
end $$;

-- Is this field of this published stage empty? The one definition both functions use.
create or replace function public.editorial_stage_field_empty(p_voyage text, p_seq int, p_class text)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select case p_class
    when 'image' then nullif(btrim(coalesce(w.media_url, '')), '') is null
                      and (w.media is null or jsonb_typeof(w.media) <> 'array' or jsonb_array_length(w.media) = 0)
    when 'quotation' then nullif(btrim(coalesce(w.diary_excerpt, '')), '') is null
    else false end
    from public.voyages v join public.waypoints w on w.voyage_id = v.id
   where v.slug = p_voyage and w.seq = p_seq
$$;
revoke all on function public.editorial_stage_field_empty(text, int, text) from public;

-- Is the stop at this seq still the stop the task was opened for? A later publication may renumber stops,
-- and two stops may share a name (Cortes: "Mexico" twice). Place, modern place and date must all still match.
create or replace function public.editorial_stage_matches(p_voyage text, p_seq int, p_contract jsonb)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce((
    select btrim(coalesce(w.place_historical, '')) = btrim(coalesce(p_contract ->> 'place_historical', ''))
       and nullif(left(btrim(coalesce(w.place_modern, '')), 200), '') is not distinct from nullif(btrim(coalesce(p_contract ->> 'place_modern', '')), '')
       and nullif(left(btrim(coalesce(w.arrival_date, '')), 40), '') is not distinct from nullif(btrim(coalesce(p_contract ->> 'arrival_date', '')), '')
       and nullif(btrim(coalesce(p_contract ->> 'arrival_date', '')), '') is not null
      from public.voyages v join public.waypoints w on w.voyage_id = v.id
     where v.slug = p_voyage and w.seq = p_seq), false)
$$;
revoke all on function public.editorial_stage_matches(text, int, jsonb) from public;

-- The delivery's latest decision row (the newest one rules, as everywhere else).
create or replace function public.editorial_latest_decision(p_delivery_id bigint)
returns table (decision text, actor text, review_delivery_id bigint)
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select d.decision, d.actor, d.review_delivery_id from public.editorial_task_decisions d
   where d.delivery_id = p_delivery_id order by d.id desc limit 1
$$;
revoke all on function public.editorial_latest_decision(bigint) from public;

create or replace function public.editorial_open_stage_enrichment(p_delivery_id bigint, p_payload jsonb, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  t public.editorial_task_deliveries; g record; dec record; existing public.editorial_stage_enrichments;
  cls text; v_voyage text; v_seq int; pipeline bigint; sid bigint; enr jsonb; w jsonb;
begin
  if p_delivery_id is null or p_carta is null or length(p_carta) not between 1 and 40 then
    raise exception 'invalid stage enrichment request';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('stage-enrichment:' || p_delivery_id, 0));
  select * into existing from public.editorial_stage_enrichments where delivery_id = p_delivery_id;
  if found then return jsonb_build_object('created', false, 'submission_id', existing.submission_id); end if;

  select * into t from public.editorial_task_deliveries where id = p_delivery_id;
  if not found or not t.check_passed then return jsonb_build_object('created', false, 'reason', 'not_accepted'); end if;
  select * into dec from public.editorial_latest_decision(t.id);
  if dec.decision is distinct from 'accepted' then return jsonb_build_object('created', false, 'reason', 'not_accepted'); end if;
  select id, task_type, origin, contract into g from public.editorial_gaps where id = t.gap_id;
  if g.origin is distinct from 'published-gap' then return jsonb_build_object('created', false, 'reason', 'not_published_gap'); end if;
  cls := case when g.task_type = 'find_image' then 'image'
              when g.task_type in ('find_source', 'extract_passage') then 'quotation' end;
  v_voyage := g.contract ->> 'voyage';
  v_seq := case when (g.contract ->> 'waypoint_seq') ~ '^[0-9]{1,6}$' then (g.contract ->> 'waypoint_seq')::int end;

  -- The payload must describe exactly this delivery, for exactly this stage.
  enr := p_payload #> '{meta,enrichment}';
  w := case when jsonb_typeof(p_payload -> 'waypoints') = 'array' and jsonb_array_length(p_payload -> 'waypoints') = 1
            then p_payload -> 'waypoints' -> 0 end;
  if cls is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' or length(p_payload::text) > 65536
     or p_payload #>> '{meta,type}' is distinct from 'waypoint-enrichment'
     or p_payload #>> '{meta,target_voyage}' is distinct from v_voyage
     or jsonb_typeof(enr) is distinct from 'object'
     or enr ->> 'class' is distinct from cls
     or enr ->> 'delivery_id' is distinct from t.id::text
     or enr ->> 'task_id' is distinct from g.id::text
     or enr ->> 'target_seq' is distinct from v_seq::text
     or w is null or w ->> 'target_seq' is distinct from v_seq::text
     or (cls = 'image' and (jsonb_typeof(w -> 'plates') is distinct from 'array' or jsonb_array_length(w -> 'plates') <> 1 or w ? 'claims'))
     or (cls = 'quotation' and (jsonb_typeof(w -> 'claims') is distinct from 'array' or jsonb_array_length(w -> 'claims') <> 1 or w ? 'plates'))
     or exists (select 1 from jsonb_object_keys(p_payload) k where k not in ('meta', 'waypoints')) then
    return jsonb_build_object('created', false, 'reason', case when cls is null then 'class_mismatch' else 'bad_payload' end);
  end if;
  if v_voyage is null or v_seq is null or not exists (select 1 from public.voyages v join public.waypoints wp on wp.voyage_id = v.id
                                                  where v.slug = v_voyage and wp.seq = v_seq) then
    return jsonb_build_object('created', false, 'reason', 'unknown_stage');
  end if;
  if not public.editorial_stage_matches(v_voyage, v_seq, g.contract) then
    return jsonb_build_object('created', false, 'reason', 'stage_moved');
  end if;
  if not public.editorial_stage_field_empty(v_voyage, v_seq, cls) then
    return jsonb_build_object('created', false, 'reason', 'stage_filled');
  end if;

  select id into pipeline from public.contributors where handle = 'terraveler-pipeline' and status = 'active';
  if pipeline is null then raise exception 'the terraveler-pipeline contributor does not exist or is not active'; end if;

  insert into public.submissions (contributor_id, type, target_voyage, payload, status, carta_version)
    values (pipeline, 'waypoint-enrichment', v_voyage, p_payload, 'human-review', p_carta)
    returning id into sid;
  insert into public.editorial_stage_enrichments (delivery_id, task_id, class, voyage, seq, submission_id)
    values (t.id, g.id, cls, v_voyage, v_seq, sid);
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (sid, 'enrichment-bridge', 'enrichment-proposed', null,
      jsonb_build_array(
        jsonb_build_array('INFO', 0, format('%s for %s stop %s, built from accepted delivery #%s (task #%s, %s)', cls, v_voyage, v_seq, t.id, g.id, dec.actor)),
        jsonb_build_array('DELIVERY', 0, t.id::text), jsonb_build_array('TASK', 0, g.id::text),
        jsonb_build_array('CLASS', 0, cls), jsonb_build_array('DECIDED_BY', 0, coalesce(dec.actor, ''))),
      p_carta);
  return jsonb_build_object('created', true, 'submission_id', sid);
end;
$$;
revoke all on function public.editorial_open_stage_enrichment(bigint, jsonb, text) from public;

create or replace function public.editorial_authorize_stage_enrichment(p_submission_id bigint, p_findings jsonb, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  e public.editorial_stage_enrichments; s record; dec record; t public.editorial_task_deliveries;
  g record; item jsonb; checks jsonb; up timestamptz;
begin
  if p_submission_id is null or p_carta is null or p_carta !~ '^[0-9]{1,3}(\.[0-9]{1,3}){1,2}$'
     or p_findings is null or jsonb_typeof(p_findings) <> 'array' then
    raise exception 'invalid authorization request';
  end if;
  -- The delegation exists only from the amendment that grants it. An unsigned draft is not in force.
  if string_to_array(p_carta, '.')::int[] < array[0, 10] then
    return jsonb_build_object('authorized', false, 'reason', 'carta_not_signed');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('stage-enrichment-authorize:' || p_submission_id, 0));
  select * into e from public.editorial_stage_enrichments where submission_id = p_submission_id;
  if not found then return jsonb_build_object('authorized', false, 'reason', 'not_an_enrichment'); end if;
  -- One stop, one authorization at a time: two enrichments of the same field never both pass.
  perform pg_advisory_xact_lock(hashtextextended('stage-enrichment-stop:' || e.voyage || ':' || e.seq || ':' || e.class, 0));
  select id, status, type into s from public.submissions where id = p_submission_id for update;
  if s.status is distinct from 'human-review' or s.type is distinct from 'waypoint-enrichment' then
    return jsonb_build_object('authorized', false, 'reason', 'not_awaiting');
  end if;
  -- A human who has ruled has ruled: the machine never overrides or races the Editor-in-chief.
  if exists (select 1 from public.audit_log where submission_id = p_submission_id and actor = 'editor-in-chief') then
    return jsonb_build_object('authorized', false, 'reason', 'human_ruled');
  end if;
  if not coalesce(public.editorial_stage_field_empty(e.voyage, e.seq, e.class), false) then
    return jsonb_build_object('authorized', false, 'reason', 'stage_filled');
  end if;
  select id, contract, created_at into g from public.editorial_gaps where id = e.task_id;
  if not public.editorial_stage_matches(e.voyage, e.seq, g.contract) then
    return jsonb_build_object('authorized', false, 'reason', 'stage_moved');
  end if;
  select * into dec from public.editorial_latest_decision(e.delivery_id);
  if dec.decision is distinct from 'accepted' or coalesce(dec.actor, '') not like 'crew-review:%' then
    return jsonb_build_object('authorized', false, 'reason', 'not_accepted_by_crew');
  end if;
  select * into t from public.editorial_task_deliveries where id = e.delivery_id;
  if exists (select 1 from jsonb_array_elements(coalesce(t.evidence -> 'items', '[]'::jsonb)) i where (i ->> 'injection_flag') = 'true') then
    return jsonb_build_object('authorized', false, 'reason', 'injection_flag');
  end if;
  if e.class = 'quotation' and not exists (select 1 from public.verified_spans v where v.submission_id = p_submission_id and v.spans ? '1.1') then
    return jsonb_build_object('authorized', false, 'reason', 'span_not_verified');
  end if;
  if e.class = 'quotation' then
    -- A wiki page can be edited by the agent that then reads it: only a fixed edition is published unseen.
    select i into item from jsonb_array_elements(coalesce(t.evidence -> 'items', '[]'::jsonb)) i where i ->> 'kind' = 'span' limit 1;
    if item is null or coalesce(substring(item ->> 'url' from '^https://([^/:?#]+)'), '') ~* '(^|\.)(wikisource|wikipedia|wikimedia)\.org$'
       or (item ->> 'url') !~ '^https://' then
      return jsonb_build_object('authorized', false, 'reason', 'editable_source');
    end if;
  else
    -- Anyone may upload a file with self-written metadata: only a file on Commons well before the task existed
    -- is published unseen, and only on the crew reviewer's own checks, every one passed.
    select i into item from jsonb_array_elements(coalesce(t.evidence -> 'items', '[]'::jsonb)) i where i ->> 'kind' = 'commons-image' limit 1;
    begin
      up := case when coalesce(item ->> 'uploaded_at', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then (item ->> 'uploaded_at')::timestamptz end;
    exception when others then up := null;
    end;
    if up is null or g.created_at is null or up > g.created_at - interval '30 days' then
      return jsonb_build_object('authorized', false, 'reason', 'file_too_recent');
    end if;
    if item ->> 'licence' is null or (item #>> '{licence,class}') not in ('public_domain', 'cc0', 'cc_by', 'cc_by_sa') then
      return jsonb_build_object('authorized', false, 'reason', 'licence_not_accepted');
    end if;
    select r.check_result -> 'image_checks' into checks from public.editorial_task_deliveries r where r.id = dec.review_delivery_id;
    if checks is null or jsonb_typeof(checks) <> 'object' or exists (
         select 1 from unnest(array['file_exists','licence_accepted','same_file','same_record','credit_present',
                                    'licence_captured','date_present','not_used_on_stage']) k
          where (checks ->> k) is distinct from 'true') then
      return jsonb_build_object('authorized', false, 'reason', 'image_checks_incomplete');
    end if;
  end if;

  update public.submissions set status = 'approved', updated_at = now() where id = p_submission_id;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (p_submission_id, 'auto-publisher', 'verdict', 'approve', p_findings, p_carta);
  return jsonb_build_object('authorized', true);
end;
$$;
revoke all on function public.editorial_authorize_stage_enrichment(bigint, jsonb, text) from public;

do $$ declare r text; begin
  foreach r in array array['terraveler_service','anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      -- The bridge connects as the database owner (like the Publisher); the web app has no business here.
      execute format('revoke all on function public.editorial_open_stage_enrichment(bigint, jsonb, text) from %I', r);
      execute format('revoke all on function public.editorial_authorize_stage_enrichment(bigint, jsonb, text) from %I', r);
      execute format('revoke all on function public.editorial_stage_field_empty(text, int, text) from %I', r);
      execute format('revoke all on function public.editorial_latest_decision(bigint) from %I', r);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
