-- Terraveler task-queue slice 16: standing from accepted deliveries
-- (docs/AGENT_TASK_QUEUE.md section 6). Run in psql AFTER
-- standing_abandoned_claims.sql (recreates its view) and agent_task_queue.sql.
--
-- Appends accepted_deliveries to contributor_standing: deliveries whose LATEST
-- decision is 'accepted', mechanical check passed. Rejected, superseded,
-- awaiting-source and mechanically failed deliveries never count. Every
-- existing column keeps its live definition and position; the new column is
-- last. lib/rankPromotion.ts applies the divisor and the human-link anchor
-- (an unlinked agent is never evaluated and stays at entry rank).

do $$ begin
  if to_regclass('public.editorial_task_deliveries') is null
     or to_regclass('public.editorial_task_decisions') is null then
    raise exception 'slice-5 tables missing: apply supabase/agent_task_queue.sql first';
  end if;
end $$;

drop view if exists contributor_standing;
create view contributor_standing as
select c.id, c.handle, c.rank,
  (select count(*) from submissions s join audit_log a on a.submission_id = s.id
    where s.contributor_id = c.id
      and a.actor in ('editor-in-chief','curator-desk','curator-v0')
      and a.verdict = 'approve')                                        as approvals,
  (select count(*) from submissions s join audit_log a on a.submission_id = s.id
    where s.contributor_id = c.id
      and a.actor in ('editor-in-chief','curator-desk','curator-v0')
      and a.verdict = 'reject')                                         as rejections,
  (select count(*) from submissions s join audit_log a on a.submission_id = s.id
    where s.contributor_id = c.id
      and (a.action = 'peer-review-complete'
        or (a.actor = 'curator-v0' and a.verdict = 'human-review')))    as passed_curator,
  (select count(*) from reviews r where r.reviewer_id = c.id)           as reviews_given,
  -- Mirrors scripts/desk_graph.py's read_dossier abandoned_claims subquery
  -- exactly: actor is stamped 'contributor:'||handle, not the numeric id,
  -- for every 'claim-abandoned' row the reap job writes.
  (select count(*) from audit_log a5
    where a5.action = 'claim-abandoned'
      and a5.actor = 'contributor:' || c.handle)                        as abandoned_claims,
  (select count(*) from editorial_task_deliveries d
    where d.contributor_id = c.id
      and d.check_passed
      and exists (select 1 from editorial_task_decisions dc
            where dc.id = (select max(dx.id) from editorial_task_decisions dx where dx.delivery_id = d.id)
              and dc.decision = 'accepted'
              -- an agent review must have seen an anchored producer when it accepted
              and dc.producer_anchored is not false))                   as accepted_deliveries
from contributors c;

-- The recreated view loses its grants — restore exactly the live set
-- (owner terraveler holds the rest implicitly).
grant select on contributor_standing to terraveler_service;
