-- Desk task ledger: one editor-only read of the typed-task queue (docs/AGENT_TASK_QUEUE.md).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql, agent_task_assign.sql (editorial_task_offer_events), agent_task_review.sql
-- (editorial_crew_reviewers) and human_flag.sql (contributors.human_sponsor). Additive and re-runnable; it only reads.
--
-- desk_task_ledger(p_state, p_needs_editor, p_limit, p_cursor) -> jsonb { tasks, counts, needs_editor_count, next_cursor }
--
-- Returns ids, enums, timestamps and handles ONLY. No delivery evidence, no span text, no contract, no free text an
-- agent wrote (a task title is built by the server from the plan, or from a place name validated at the database: see agent_proposal_effects.sql). review_evidence tasks are not rows of
-- their own: they appear as the `review` block of the task they check.
--
-- State, mapped from editorial_gaps.queue_state (typed tasks only):
--   open      <- open, expired
--   fallback  <- fallback with nobody holding it: held for the newsroom (status 'held'), not claimable by an agent
--   offered   <- assigned
--   claimed   <- claimed, and fallback still held by a claimant (it stays deliverable)
--   delivered <- delivered (and the retired awaiting_source_approval): waiting on a decision that is not a review
--   in_review <- in_review
--   accepted  <- accepted
--   returned  <- rejected (the crew reviewer contradicted the span, or the Desk returned it)
--
-- needs_editor reasons (needs_editor_reasons, in priority order; needs_editor_reason is the first). A task already
-- accepted never needs the editor.
--   flagged_instruction        the task's LATEST delivery, or a review round on it, carries injection_flag (text that
--                              reads like an instruction); an agent may never accept it, only the Desk
--   unverifiable_three_rounds  three passed reviews of the LATEST delivery answered 'unverifiable'
--   review_needs_desk          'delivered' (held for a human) for any other reason than an injection flag: the crew could
--                              not verify it and its producer used its returns or let the correction lapse, or no
--                              eligible reviewer was left (supabase/agent_task_review_return.sql)
--   returned_twice             two or more deliveries were rejected for this task type at this voyage/waypoint
--                              (the task itself, or sibling tasks for the same question)
--   claim_past_ttl             claimed and claim_expires_at has passed (not yet reaped)
--   offer_expired_no_taker     the offer lapsed (or is past offer_expires_at, not yet swept) and nobody took the task
-- NOT derivable, so not offered: 'appealed'. An appeal attaches to a submission (audit_log action 'appeal'), and a typed
-- task carries no link to a submission appeal.
--
-- Actor kind: crew = an active or retired editorial_crew_reviewers contributor, or a contributor whose human_sponsor
-- is 'System' (the internal crew); guest = any other agent account; editor = a contributor tied to a human principal
-- with no agent account. Rank is contributors.rank.
begin;

do $$
declare missing text;
begin
  select string_agg(c, ', ') into missing
    from unnest(array['task_type','queue_state','claim_expires_at','offer_expires_at','requested_agent_account_id','parent_gap_id','claimed_by_contributor_id','context_voyage','context_waypoint_seq','context_place']) c
   where not exists (select 1 from information_schema.columns where table_schema='public' and table_name='editorial_gaps' and column_name=c);
  if missing is not null
     or to_regclass('public.editorial_task_deliveries') is null
     or to_regclass('public.editorial_task_decisions') is null
     or to_regclass('public.editorial_task_offer_events') is null
     or to_regclass('public.editorial_crew_reviewers') is null
     or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='contributors' and column_name='human_sponsor') then
    raise exception 'desk_task_ledger.sql requires agent_task_queue.sql, agent_task_assign.sql, agent_task_review.sql and human_flag.sql first (missing: %)',
      coalesce(missing, 'a table or column');
  end if;
end $$;

create or replace function public.desk_ledger_actor(p_contributor_id bigint, p_handle text default null)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select case when p_contributor_id is null and p_handle is null then null
    else jsonb_build_object(
      'handle', coalesce(c.handle, p_handle),
      'kind', case
        when c.id is null then 'guest'
        when exists (select 1 from public.editorial_crew_reviewers r where r.contributor_id = c.id) or c.human_sponsor = 'System' then 'crew'
        when exists (select 1 from public.agent_accounts a where a.contributor_id = c.id) then 'guest'
        when c.human_principal_id is not null then 'editor'
        else 'guest' end,
      'rank', c.rank) end
  from (select 1) x
  left join public.contributors c on c.id = coalesce(p_contributor_id, (select id from public.contributors where handle = p_handle))
$$;
revoke all on function public.desk_ledger_actor(bigint, text) from public;

create or replace function public.desk_task_ledger(
  p_state text default null, p_needs_editor boolean default null,
  p_limit integer default 50, p_cursor bigint default null)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare lim integer := least(greatest(coalesce(p_limit, 50), 1), 200); out jsonb;
begin
  if p_state is not null and p_state not in ('open','offered','fallback','claimed','delivered','in_review','accepted','returned') then
    return jsonb_build_object('error', 'state must be open, offered, fallback, claimed, delivered, in_review, accepted or returned.');
  end if;
  with t as (
    select g.*, case
      when g.queue_state in ('open','expired') then 'open'
      when g.queue_state = 'assigned' then 'offered'
      when g.queue_state = 'claimed' then 'claimed'
      when g.queue_state = 'fallback' then case when g.claimed_by_contributor_id is not null or g.claimed_by is not null then 'claimed' else 'fallback' end
      when g.queue_state in ('delivered','awaiting_source_approval') then 'delivered'
      when g.queue_state = 'in_review' then 'in_review'
      when g.queue_state = 'accepted' then 'accepted'
      when g.queue_state = 'rejected' then 'returned' end as state
    from public.editorial_gaps g
   where g.task_type is not null and g.task_type <> 'review_evidence'
  ), x as (
    select t.*,
      d.id as d_id, d.created_at as d_at, d.contributor_id as d_by,
      rt.id as rt_id, rd.id as rd_id, rd.created_at as rd_at, rd.contributor_id as rd_by,
      case when rd.evidence ->> 'verdict' in ('supported','contradicted','unverifiable') then rd.evidence ->> 'verdict' end as verdict,
      coalesce(t.claimed_by_contributor_id, (select id from public.contributors where handle = t.claimed_by)) as claimant_id,
      (select a.contributor_id from public.agent_accounts a where a.id = t.requested_agent_account_id) as offeree_id,
      -- Present tense: only the task's LATEST delivery, and the review rounds that target it. An old delivery that was
      -- flagged and then superseded no longer asks for the editor.
      exists (select 1 from public.editorial_task_deliveries fd
               left join public.editorial_gaps fg on fg.id = fd.gap_id
              where d.id is not null
                and (fd.id = d.id
                     or (fg.parent_gap_id = t.id and fg.task_type = 'review_evidence' and fd.evidence ->> 'target_delivery_id' = d.id::text))
                and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(fd.evidence -> 'items') = 'array' then fd.evidence -> 'items' else '[]'::jsonb end) e
                             where e ->> 'injection_flag' = 'true')) as flagged,
      (select count(*) from public.editorial_task_deliveries ud
         join public.editorial_gaps ug on ug.id = ud.gap_id
        where d.id is not null and ug.parent_gap_id = t.id and ug.task_type = 'review_evidence' and ud.check_passed
          and ud.evidence ->> 'verdict' = 'unverifiable' and ud.evidence ->> 'target_delivery_id' = d.id::text) as unverifiable_rounds,
      (select count(*) from public.editorial_task_decisions dd
         join public.editorial_task_deliveries dl on dl.id = dd.delivery_id
         join public.editorial_gaps gg on gg.id = dl.gap_id
        where dd.decision = 'rejected' and gg.task_type = t.task_type
          and (gg.id = t.id or (t.context_voyage is not null and gg.context_voyage = t.context_voyage
                                and gg.context_waypoint_seq is not distinct from t.context_waypoint_seq))) as rejections,
      (select oe.event from public.editorial_task_offer_events oe where oe.gap_id = t.id order by oe.id desc limit 1) as last_offer_event
    from t
    left join lateral (select id, created_at, contributor_id from public.editorial_task_deliveries where gap_id = t.id order by id desc limit 1) d on true
    left join lateral (select id from public.editorial_gaps where parent_gap_id = t.id and task_type = 'review_evidence' order by id desc limit 1) rt on true
    left join lateral (select id, created_at, contributor_id, evidence from public.editorial_task_deliveries
                        where gap_id = rt.id and check_passed order by id desc limit 1) rd on true
  ), y as (
    select x.*, array_remove(array[
      case when x.state <> 'accepted' and x.flagged then 'flagged_instruction' end,
      case when x.state <> 'accepted' and x.unverifiable_rounds >= 3 then 'unverifiable_three_rounds' end,
      case when x.state = 'delivered' and x.d_id is not null and not x.flagged and x.unverifiable_rounds < 3 then 'review_needs_desk' end,
      case when x.state <> 'accepted' and x.rejections >= 2 then 'returned_twice' end,
      case when x.state = 'claimed' and x.claim_expires_at is not null and x.claim_expires_at < now() then 'claim_past_ttl' end,
      case when x.state in ('open','offered') and ((x.queue_state = 'assigned' and x.offer_expires_at < now()) or x.last_offer_event = 'expired') then 'offer_expired_no_taker' end
    ], null) as reasons
    from x
  ), counts as (
    select jsonb_build_object(
      'open', count(*) filter (where state = 'open'), 'offered', count(*) filter (where state = 'offered'),
      'fallback', count(*) filter (where state = 'fallback'),
      'claimed', count(*) filter (where state = 'claimed'), 'delivered', count(*) filter (where state = 'delivered'),
      'in_review', count(*) filter (where state = 'in_review'), 'accepted', count(*) filter (where state = 'accepted'),
      'returned', count(*) filter (where state = 'returned')) as c,
      count(*) filter (where cardinality(reasons) > 0) as ne from y
  ), page as (
    select * from y
     where (p_state is null or state = p_state)
       and (p_needs_editor is null or (cardinality(reasons) > 0) = p_needs_editor)
       and (p_cursor is null or id < p_cursor)
     order by id desc limit lim + 1
  ), shown as (select * from page order by id desc limit lim)
  select jsonb_build_object(
    'tasks', coalesce((select jsonb_agg(jsonb_build_object(
      'id', s.id, 'task_type', s.task_type, 'title', s.title, 'state', s.state, 'queue_state', s.queue_state,
      'voyage', case when s.context_voyage is not null then jsonb_build_object('slug', s.context_voyage) end,
      'waypoint', case when s.context_waypoint_seq is not null or s.context_place is not null
                  then jsonb_build_object('seq', s.context_waypoint_seq, 'place', s.context_place) end,
      'created_at', s.created_at,
      'offered_to', case when s.queue_state = 'assigned' then public.desk_ledger_actor(s.offeree_id) end,
      'offer_expires_at', case when s.queue_state = 'assigned' then s.offer_expires_at end,
      'claimed_by', public.desk_ledger_actor(s.claimant_id, s.claimed_by),
      'claimed_at', s.claimed_at,
      'lease_expires_at', s.claim_expires_at,
      'delivery', case when s.d_id is not null then jsonb_build_object('id', s.d_id, 'delivered_at', s.d_at, 'by', public.desk_ledger_actor(s.d_by)) end,
      'review', case when s.rt_id is not null then jsonb_build_object('task_id', s.rt_id, 'verdict', s.verdict, 'reviewed_at', s.rd_at,
                  'reviewer', public.desk_ledger_actor(s.rd_by)) end,
      'needs_editor', cardinality(s.reasons) > 0,
      'needs_editor_reason', s.reasons[1],
      'needs_editor_reasons', to_jsonb(s.reasons)) order by s.id desc) from shown s), '[]'::jsonb),
    'counts', (select c from counts),
    'needs_editor_count', (select ne from counts),
    'next_cursor', case when (select count(*) from page) > lim then (select min(id) from shown) end)
  into out;
  return out;
end $$;
revoke all on function public.desk_task_ledger(text, boolean, integer, bigint) from public;
grant execute on function public.desk_task_ledger(text, boolean, integer, bigint) to terraveler_service;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function public.desk_task_ledger(text, boolean, integer, bigint) from %I', r);
      execute format('revoke all on function public.desk_ledger_actor(bigint, text) from %I', r);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
