-- One task queue for internal and external agents (docs/AGENT_TASK_QUEUE.md §3.2, §4, §12; Slice 11).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql (5), agent_task_claims.sql (6), agent_task_delivery.sql (9),
-- source_governance_schema.sql, source_item_verifications.sql and source_proposal_item_guard.sql
-- (3a). The operator applies it; no repo tooling does. Re-runnable.
--
-- A find_source (b) delivery moves the task to awaiting_source_approval (slice 9). This file
-- is what moves it on once a human has ruled:
--   * proposal APPROVED (or the proposed archive.org item cleared in source_item_verifications):
--       the parent find_source becomes 'accepted' ("source found", delivery credited) and exactly
--       one child extract_passage task is opened (dedupe_key 'extract_passage:from-gap<parent>'),
--       whose contract carries the approved source_url (archive.org: the /details/<id> page and
--       the per-item text URL lib/sourceSearch.ts archiveTextRef maps it to), the parent's
--       place/voyage/seq/language hints (public task data only, never agent text) and the
--       parent's deliverer as contract.credit.source_found_by_contributor_id (derived from the
--       delivery row, never typed) so slice 13 can attribute.
--   * proposal REJECTED: the parent is reopened with the fixed reason code
--       'source_proposal_rejected' (a decision row, an audit row, claim cleared).
--
-- Trigger AND sweep, on purpose. Both target tables are append-only
-- (source_policy_decisions, source_item_verifications), so an AFTER INSERT trigger sees each
-- ruling exactly once and reacts with no polling delay; source_proposals.status is mutable and
-- is NOT trusted as the signal. A trigger running inside a human's governance decision must
-- never abort it, so it traps every error (audit row 'task-source-wait-error') and the sweep
-- editorial_source_wait_sweep(carta) - callable by the fallback cron - re-derives every waiting
-- parent from the same append-only tables and catches whatever a trapped error, a late install
-- or a late clearance left behind. Both go through ONE function, so they cannot disagree, and
-- the child's dedupe_key plus the parent's state lock make a re-run a no-op.
--
-- Linking is by the Gap ID token in the proposal's intent reasons, same grammar as
-- lib/gapRef.ts gapRefIds: the proposal must name exactly ONE gap id (two ids = ignored) and
-- that gap must be an awaiting find_source whose passed delivery carries this proposal.
-- archive.org is item_verified: approving the proposal never changes the host's mode (slice 3a),
-- so for an item host only a verified/cleared ITEM unlocks the child; the approval alone waits.
begin;

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','contract','topic_id','origin','parent_gap_id','dedupe_key','queue_state','claim_expires_at',
                      'accepted_delivery_id','priority','context_type','context_voyage','context_waypoint_seq','context_place']) c
   where not exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = c);
  if missing is not null
     or to_regclass('public.editorial_task_deliveries') is null
     or to_regclass('public.editorial_task_decisions') is null
     or to_regclass('public.audit_log') is null
     or to_regclass('public.source_proposals') is null
     or to_regclass('public.source_proposal_intents') is null
     or to_regclass('public.source_policy_decisions') is null
     or to_regclass('public.source_item_verifications') is null
     or to_regprocedure('public.source_item_verification_for(text,text)') is null
     or to_regprocedure('public.source_item_identifier(text,text)') is null
     or to_regprocedure('public.editorial_record_delivery(bigint,bigint,text,jsonb,boolean,jsonb,text,uuid[],bigint,text,jsonb,text)') is null
     or not exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'editorial_gaps_dedupe_idx') then
    raise exception 'agent_task_source_wait.sql requires agent_task_queue.sql (slice 5), agent_task_claims.sql (slice 6), agent_task_delivery.sql (slice 9), source_item_verifications.sql and the source governance schema to be applied first (missing: %)',
      coalesce(missing, 'a queue, governance or source-verification table, function or index');
  end if;
end $$;

-- The one gap id a proposal's intent reasons name, or null when they name none or several.
-- Grammar = lib/gapRef.ts (test/agent-task-source-wait-sql.test.mjs pins the parity).
create or replace function public.editorial_source_wait_gap_id(p_proposal_id bigint)
returns bigint language sql stable set search_path = pg_catalog, public, pg_temp as $$
  select case when count(*) = 1 and min(g) ~ '^[0-9]{1,15}$' then min(g)::bigint end
  from (select distinct m[1] as g
          from public.source_proposal_intents i,
               lateral regexp_matches(coalesce(i.reason, ''), '\mgap[\s_-]*(?:id)?[\s_-]*#?[\s_-]*0*([0-9]+)\M', 'gi') m
         where i.proposal_id = p_proposal_id) s
$$;
revoke all on function public.editorial_source_wait_gap_id(bigint) from public;

-- The ruling on a proposal, from the append-only decisions (the mutable status is only a
-- fallback for rulings recorded some other way). 'approve' | 'reject' | null.
create or replace function public.editorial_source_wait_outcome(p_proposal_id bigint)
returns text language sql stable set search_path = pg_catalog, public, pg_temp as $$
  select coalesce(
    (select d.decision_outcome from public.source_policy_decisions d
      where d.decision_outcome in ('approve','reject')
        and (d.proposal_id = p_proposal_id
             or (d.evidence_snapshot ->> 'proposal_id') = p_proposal_id::text)
      order by d.id desc limit 1),
    (select case p.status when 'approved' then 'approve' when 'rejected' then 'reject' end
       from public.source_proposals p where p.id = p_proposal_id))
$$;
revoke all on function public.editorial_source_wait_outcome(bigint) from public;

-- Advance one waiting parent. The ruling is ALWAYS re-derived for the proposal this parent's delivery
-- carries (p_outcome is only the caller's hint and is never trusted). A 'reject' wins over everything:
-- it reopens the parent and never spawns, whatever verification rows exist.
-- p_skip_locked: the trigger path must never wait on a lock inside a human's governance write.
-- Returns {gap_id, action: ignored|waiting|spawned|reopened, child_id?}.
drop function if exists public.editorial_source_wait_advance(bigint, text, text);
create or replace function public.editorial_source_wait_advance(p_gap_id bigint, p_outcome text, p_carta text, p_skip_locked boolean default false)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  g record; d public.editorial_task_deliveries; pr record;
  ident text; text_url text; outcome text; spawn boolean := false; via text;
  child_id bigint; c jsonb; hist text; carta text := coalesce(nullif(p_carta, ''), 'source-wait');
begin
  if p_skip_locked then
    select * into g from public.editorial_gaps where id = p_gap_id for update skip locked;
  else
    select * into g from public.editorial_gaps where id = p_gap_id for update;
  end if;
  if not found or g.task_type is distinct from 'find_source' or g.queue_state is distinct from 'awaiting_source_approval' then
    return jsonb_build_object('gap_id', p_gap_id, 'action', 'ignored');
  end if;
  select * into d from public.editorial_task_deliveries
   where gap_id = g.id and check_passed and source_proposal_id is not null order by id desc limit 1;
  if not found then return jsonb_build_object('gap_id', g.id, 'action', 'ignored'); end if;
  select * into pr from public.source_proposals where id = d.source_proposal_id;
  if not found or public.editorial_source_wait_gap_id(pr.id) is distinct from g.id then
    return jsonb_build_object('gap_id', g.id, 'action', 'ignored');
  end if;

  outcome := public.editorial_source_wait_outcome(pr.id);
  if outcome is distinct from 'reject' then
    ident := public.source_item_identifier('archive_org_metadata', pr.target_url);
    if ident is not null then
      text_url := format('https://archive.org/download/%s/%s_djvu.txt', ident, ident);
      if public.source_item_verification_for('archive_org_metadata', ident) is not null then
        spawn := true; via := 'item-clearance';
      end if;
    elsif outcome = 'approve' then
      spawn := true; via := 'proposal-approval';
    end if;
  end if;

  if spawn then
    c := coalesce(g.contract, '{}'::jsonb);
    hist := coalesce(c ->> 'place_historical', g.context_place, 'the place');
    insert into public.editorial_gaps (title, description, kind, priority, status, task_type, queue_state, origin,
                                       topic_id, parent_gap_id, dedupe_key, contract,
                                       context_type, context_voyage, context_waypoint_seq, context_place)
    values (format('Extract a passage naming %s from the approved source (%s, stop %s)', hist,
                   coalesce(c ->> 'voyage', g.context_voyage, '?'), coalesce(c ->> 'waypoint_seq', g.context_waypoint_seq::text, '?')),
            format('Fetch the approved source with fetch_source_text and copy the passage that names %s verbatim.', hist),
            'waypoint', g.priority, 'open', 'extract_passage', 'open', 'source-approval',
            g.topic_id, g.id, format('extract_passage:from-gap%s', g.id),
            jsonb_strip_nulls(jsonb_build_object(
              'topic_id', c -> 'topic_id', 'voyage', c -> 'voyage', 'waypoint_seq', c -> 'waypoint_seq',
              'place_historical', c -> 'place_historical', 'place_modern', c -> 'place_modern',
              'arrival_date', c -> 'arrival_date', 'language_hints', c -> 'language_hints',
              'search_guidance', c -> 'search_guidance',
              'source_url', case when ident is not null then 'https://archive.org/details/' || ident else pr.target_url end,
              'source_text_url', text_url,
              'parent_gap_id', g.id, 'source_proposal_id', pr.id, 'approved_via', via,
              'credit', jsonb_build_object('source_found_by_contributor_id', d.contributor_id))),
            g.context_type, g.context_voyage, g.context_waypoint_seq, g.context_place)
    on conflict (dedupe_key) where dedupe_key is not null do nothing
    returning id into child_id;
    update public.editorial_gaps set status = 'done', queue_state = 'accepted', accepted_delivery_id = d.id,
           claim_expires_at = null where id = g.id;
    insert into public.editorial_task_decisions(delivery_id, decision, actor, reason)
      values (d.id, 'accepted', 'source-approval',
              format('Source proposal #%s cleared (%s): source found; a follow-up extract_passage task is opened.', pr.id, via));
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'source-wait', 'task-source-found', null,
        jsonb_build_array(jsonb_build_array('INFO', 0,
          format('task #%s accepted as source found via %s (proposal #%s, delivery #%s); %s', g.id, via, pr.id, d.id,
                 case when child_id is null then 'extract_passage child already existed' else format('extract_passage task #%s opened', child_id) end))), carta);
    return jsonb_build_object('gap_id', g.id, 'action', 'spawned', 'child_id', child_id);
  end if;

  if outcome = 'reject' then
    update public.editorial_gaps set status = 'open', queue_state = 'open', claim_expires_at = null,
           requested_agent_account_id = null, claimed_by = null, claimed_by_contributor_id = null, claimed_at = null
     where id = g.id;
    insert into public.editorial_task_decisions(delivery_id, decision, actor, reason)
      values (d.id, 'rejected', 'source-approval',
              format('source_proposal_rejected: proposal #%s was rejected by an editor; the task is reopened.', pr.id));
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
      values (null, 'source-wait', 'task-source-rejected', null,
        jsonb_build_array(jsonb_build_array('INFO', 0,
          format('task #%s reopened (source_proposal_rejected): proposal #%s, delivery #%s', g.id, pr.id, d.id))), carta);
    return jsonb_build_object('gap_id', g.id, 'action', 'reopened');
  end if;

  return jsonb_build_object('gap_id', g.id, 'action', 'waiting');
end $$;
revoke all on function public.editorial_source_wait_advance(bigint, text, text, boolean) from public;

-- Sweep: every waiting parent, re-derived from the append-only rulings. Returns {spawned, reopened, waiting}.
create or replace function public.editorial_source_wait_sweep(p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare r record; res jsonb; spawned int := 0; reopened int := 0; waiting int := 0;
begin
  if p_carta is null or length(trim(p_carta)) = 0 then raise exception 'p_carta is required'; end if;
  for r in select id from public.editorial_gaps
            where task_type = 'find_source' and queue_state = 'awaiting_source_approval' order by id
              for update skip locked loop
    res := public.editorial_source_wait_advance(r.id, null, p_carta);
    case res ->> 'action' when 'spawned' then spawned := spawned + 1; when 'reopened' then reopened := reopened + 1;
         when 'waiting' then waiting := waiting + 1; else null; end case;
  end loop;
  return jsonb_build_object('spawned', spawned, 'reopened', reopened, 'waiting', waiting);
end $$;
revoke all on function public.editorial_source_wait_sweep(text) from public;
grant execute on function public.editorial_source_wait_sweep(text) to terraveler_service;

-- Triggers. They never abort the governance write that fired them.
create or replace function public.editorial_source_wait_on_decision()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare pid bigint; r record;
begin
  begin
    if new.decision_outcome in ('approve','reject') then
      pid := coalesce(new.proposal_id,
                      case when (new.evidence_snapshot ->> 'proposal_id') ~ '^[0-9]{1,15}$' then (new.evidence_snapshot ->> 'proposal_id')::bigint end);
      if pid is not null then
        for r in select distinct gap_id from public.editorial_task_deliveries
                  where source_proposal_id = pid and check_passed loop
          perform public.editorial_source_wait_advance(r.gap_id, new.decision_outcome, new.carta_version, true);
        end loop;
      end if;
    end if;
  exception when others then
    begin
      insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
        values (null, 'source-wait', 'task-source-wait-error', null,
          jsonb_build_array(jsonb_build_array('WARN', 0, format('decision #%s: %s; the sweep will retry', new.id, sqlerrm))), coalesce(new.carta_version, 'source-wait'));
    exception when others then null;
    end;
  end;
  return null;
end $$;
revoke all on function public.editorial_source_wait_on_decision() from public;

create or replace function public.editorial_source_wait_on_verification()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare r record;
begin
  begin
    if new.verification_strategy = 'archive_org_metadata' and new.verdict in ('public_domain','creative_commons') then
      for r in select distinct dl.gap_id from public.editorial_task_deliveries dl
                 join public.source_proposals p on p.id = dl.source_proposal_id
                where dl.check_passed
                  and public.source_item_identifier('archive_org_metadata', p.target_url) = new.item_identifier loop
        perform public.editorial_source_wait_advance(r.gap_id, null, 'source-wait', true);
      end loop;
    end if;
  exception when others then
    begin
      insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
        values (null, 'source-wait', 'task-source-wait-error', null,
          jsonb_build_array(jsonb_build_array('WARN', 0, format('verification #%s: %s; the sweep will retry', new.id, sqlerrm))), 'source-wait');
    exception when others then null;
    end;
  end;
  return null;
end $$;
revoke all on function public.editorial_source_wait_on_verification() from public;

drop trigger if exists editorial_source_wait_decision on public.source_policy_decisions;
create trigger editorial_source_wait_decision after insert on public.source_policy_decisions
  for each row execute function public.editorial_source_wait_on_decision();
drop trigger if exists editorial_source_wait_verification on public.source_item_verifications;
create trigger editorial_source_wait_verification after insert on public.source_item_verifications
  for each row execute function public.editorial_source_wait_on_verification();

do $$ declare r text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function public.editorial_source_wait_sweep(text) from %I', r);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
