-- Supersede a find_source task that is parked in awaiting_source_approval.
-- Canonical VPS PostgreSQL, not Supabase Auth. The operator applies it; no repo tooling does.
--
-- Why. Until PR #187 a find_source task could be delivered as {source_proposal_id}: the task then
-- waited in 'awaiting_source_approval' and was ACCEPTED when a human approved the proposal, with no
-- span and no independent review. Item receipts are recordable now, so that path is gone
-- (supabase/agent_task_span_only.sql). One task is still parked there: gap 26, delivery 3, waiting on
-- source proposal 25.
--
-- What this does, for one gap:
--   * records the decision 'superseded' on the awaiting delivery (the value is already allowed by
--     editorial_task_decisions; standing does not count it for or against the contributor),
--   * reopens the task: queue_state 'open', status 'open' (the typed status map), the claim cleared,
--   * writes an audit_log row saying why.
--
-- What it deliberately does NOT do: approve or reject source proposal 25. Approving would accept the
-- task unreviewed, rejecting would count against the proposing agent. After this the editor may close
-- proposal 25 as redundant (the host is already whitelisted) from the Desk; that is an editorial act
-- and stays a human one.
--
-- Standalone: it needs only the Slice 5 tables, not the source-wait functions that
-- agent_task_span_only.sql removes. Re-runnable: a task that is no longer waiting is reported, not
-- touched.
begin;

do $$
begin
  if to_regclass('public.editorial_gaps') is null
     or to_regclass('public.editorial_task_deliveries') is null
     or to_regclass('public.editorial_task_decisions') is null
     or to_regclass('public.audit_log') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'editorial_gaps' and column_name = 'queue_state') then
    raise exception 'agent_task_source_wait_supersede.sql requires agent_task_queue.sql (slice 5) to be applied first';
  end if;
end $$;

create or replace function public.editorial_supersede_source_wait(p_gap bigint, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare g record; d public.editorial_task_deliveries; carta text := coalesce(nullif(trim(p_carta), ''), 'source-wait-supersede');
begin
  select id, task_type, queue_state into g from public.editorial_gaps where id = p_gap for update;
  if not found or g.task_type is null then
    return jsonb_build_object('gap_id', p_gap, 'action', 'ignored', 'reason', 'no such typed task');
  end if;
  if g.queue_state is distinct from 'awaiting_source_approval' then
    return jsonb_build_object('gap_id', p_gap, 'action', 'ignored', 'reason', format('task is %s, not awaiting_source_approval', g.queue_state));
  end if;

  -- The delivery that parked the task: the latest passed one carrying a source proposal.
  select * into d from public.editorial_task_deliveries
   where gap_id = g.id and check_passed and source_proposal_id is not null
   order by id desc limit 1;
  if not found then
    return jsonb_build_object('gap_id', p_gap, 'action', 'ignored', 'reason', 'no awaiting delivery found');
  end if;

  insert into public.editorial_task_decisions(delivery_id, decision, actor, reason)
    values (d.id, 'superseded', 'editor-in-chief',
            format('Superseded: a source proposal is no longer a delivery. The task is reopened for a span from a fetch_source_text receipt; source proposal #%s is left for the editor.', d.source_proposal_id));

  update public.editorial_gaps
     set status = 'open', queue_state = 'open', claim_expires_at = null,
         requested_agent_account_id = null, claimed_by = null, claimed_by_contributor_id = null, claimed_at = null
   where id = g.id;

  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'source-wait', 'task-source-wait-superseded', null,
      jsonb_build_array(jsonb_build_array('INFO', 0,
        format('task #%s reopened: delivery #%s (source proposal #%s) superseded; proposal-as-evidence is retired. The proposal was neither approved nor rejected.',
               g.id, d.id, d.source_proposal_id))), carta);

  return jsonb_build_object('gap_id', g.id, 'action', 'reopened', 'delivery_id', d.id, 'source_proposal_id', d.source_proposal_id);
end $$;
revoke all on function public.editorial_supersede_source_wait(bigint, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'terraveler_service') then
    grant execute on function public.editorial_supersede_source_wait(bigint, text) to terraveler_service;
  end if;
end $$;

-- The one-off: gap 26 (delivery 3, waiting on source proposal 25).
select public.editorial_supersede_source_wait(26, 'source-wait-supersede-2026-12') as superseded_gap_26;

notify pgrst, 'reload schema';
commit;
