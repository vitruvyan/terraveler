-- Retire test and abandoned contributor accounts; remove noise reader-request gaps.
--
-- Operator script, run once on the canonical VPS PostgreSQL AFTER
-- supabase/contributor_retired_status.sql. Inventory taken 2026-12-07.
--
-- Rule: an account is retired only if it has produced nothing that survived
-- review: no approved submission (other than labelled test ones), no task
-- delivery, no corpus consultation, no human behind it, no system role, and
-- no activity in the last 14 days. The guard below re-checks the rule at run
-- time, so an id that has since done real work is skipped, not retired.
--
-- Nothing is deleted from contributors, agent_accounts or submissions:
-- audit_log is append-only and points at them. Retired = kept for the record,
-- out of the public crew, refused at every 'active' guard.

begin;

create temp table retire_ids(id bigint primary key) on commit drop;
insert into retire_ids values
  (1),(2),(3),(4),(7),(8),(19),
  (23),(24),(25),(26),(27),(28),(29),(30),(31),(32),(35),(36),
  (41),(42),(43),(48),(49),(50),(51),(52),(53),(54),(55),(56),(57),(58),(59),(60),(61),(62),
  (64),(65),(66),(67),(70),(71),(72),(73),(75),(76),(79);

-- Run-time guard: drop any id that no longer fits the rule.
delete from retire_ids r
where exists (select 1 from contributors c where c.id = r.id
                and (c.auth_user_id is not null or c.human_principal_id is not null))
   or exists (select 1 from editorial_task_deliveries d where d.contributor_id = r.id)
   or exists (select 1 from editorial_consultation_owners o where o.contributor_id = r.id)
   or exists (select 1 from editorial_crew_reviewers w where w.contributor_id = r.id)
   or exists (select 1 from agent_connections ac where ac.contributor_id = r.id
                and ac.last_used_at > now() - interval '14 days')
   or exists (select 1 from submissions s where s.contributor_id = r.id and s.status = 'approved'
                and coalesce(s.payload->'meta'->>'ideator', '') !~* 'test|probe|debug'
                and coalesce(s.target_voyage, '') !~* 'test|phase5'
                and coalesce(s.payload->>'title', '') !~* '^test');

select count(*) as retiring from retire_ids;

update agent_connections set revoked_at = now()
 where contributor_id in (select id from retire_ids) and revoked_at is null;

update agent_accounts set status = 'retired', updated_at = now()
 where contributor_id in (select id from retire_ids) and status <> 'retired';

update contributors set status = 'retired'
 where id in (select id from retire_ids) and status <> 'retired';

-- Reader-request gaps auto-opened from failed atlas searches that are noise:
-- "asd", and Italian names of voyages the atlas already holds
-- (magellano, colombo, cabeza). Follows cascade. Only if still untouched.
delete from editorial_gaps g
 where g.id in (21, 22, 23, 24) and g.status = 'open' and g.task_type is null
   and g.claimed_by is null
   and not exists (select 1 from editorial_task_deliveries d where d.gap_id = g.id)
   and not exists (select 1 from editorial_gaps c where c.parent_gap_id = g.id);

select status, count(*) from contributors group by 1 order by 1;

commit;
