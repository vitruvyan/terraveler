-- chartroom_waypoints: expose task_type (appended as the LAST column, so every existing column keeps its name,
-- type and position; CREATE OR REPLACE VIEW allows nothing else).
--
-- Apply AFTER supabase/agent_task_queue.sql (which defines the typed-task columns and the current view). Additive and
-- re-runnable. Re-running chartroom_waypoints.sql, chartroom_release_offer.sql or agent_task_queue.sql afterwards
-- would revert the view: re-run this file after them.
begin;

create or replace view chartroom_waypoints as
select
  g.id,
  g.title,
  g.description,
  coalesce(g.waypoint_type, case g.kind
    when 'voyage' then 'narrative'
    when 'waypoint' then 'claim'
    when 'media' then 'image'
    when 'perspective' then 'challenge'
    when 'translation' then 'translation'
    when 'correction' then 'review'
    else 'claim'
  end) as type,
  g.priority,
  -- 'closed': a rejected typed task and a finished review_evidence task are not 'accepted' waypoints.
  case
    when g.queue_state = 'rejected' or (g.task_type = 'review_evidence' and g.status = 'done') then 'closed'
    else case g.status
      when 'open' then 'open'
      when 'claimed' then 'taken'
      when 'held' then 'taken'
      when 'done' then 'accepted'
    end
  end as status,
  coalesce(g.claimed_by_contributor_id, c.id) as taken_by_contributor_id,
  g.claimed_at as taken_at,
  g.created_at,
  g.kind as legacy_kind,
  g.status as legacy_status,
  coalesce(c.handle, g.claimed_by) as taken_by_handle,
  g.context_type,
  g.context_voyage,
  g.context_waypoint_seq,
  g.context_place,
  g.created_by_contributor_id,
  g.initiated_by_contributor_id,
  g.requested_agent_account_id,
  ra.public_id as requested_agent_id,
  coalesce(ra.display_name, rc.handle) as requested_agent_name,
  rc.handle as requested_agent_handle,
  g.requested_agent_offered_by_contributor_id,
  g.requested_agent_offered_at,
  g.task_type
from editorial_gaps g
left join contributors c on c.handle = g.claimed_by
left join agent_accounts ra on ra.id = g.requested_agent_account_id
left join contributors rc on rc.id = ra.contributor_id;

grant select on chartroom_waypoints to terraveler_anon, terraveler_service;

commit;
