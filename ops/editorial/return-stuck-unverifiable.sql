-- Return the deliveries the old review flow left waiting on a further review round to their producers.
-- The OPERATOR runs this by hand, as the database owner, against the canonical VPS PostgreSQL, AFTER
-- supabase/agent_task_review_return.sql. Nothing in the repository runs it.
--
--   Review first (default: the changes are made, printed, then ROLLED BACK):
--     psql "$DATABASE_URL" -f ops/editorial/return-stuck-unverifiable.sql
--   Apply (the same script, committed; ONLY the exact value 1 commits, anything else is a dry run):
--     psql "$DATABASE_URL" -v apply=1 -f ops/editorial/return-stuck-unverifiable.sql
--   The Carta version recorded on the audit rows defaults to 0.9 (lib/carta.ts CARTA_VERSION); override with
--     -v carta=0.10
--
-- Why. Before agent_task_review_return.sql an `unverifiable` crew review opened a further review round of the SAME
-- delivery, for the same (and only) crew reviewer. The live case, 2026-12-09: find_image task #33 (cortes-1519 stop 4),
-- delivery #6 by contributor #89; review task #34 answered unverifiable (reason `unrelated`) and opened review task #35.
--
-- The rule (generic, not a list of ids): a typed task whose NEWEST passed delivery already has at least one passed
-- `unverifiable` review, has no decision of its own, is not injection-flagged, and is either
--   * 'in_review' (waiting on a further round: #33 with #35 open, or with a round-3 task if the hourly crew run
--     reviewed #35 under the old code first), or
--   * 'delivered' because the OLD flow sent it to the Desk after three unverifiable rounds (its review-needs-desk row
--     says so) and nobody has ruled on it yet: likely for #33 if the crew cron ran twice more before this script.
--     The script takes it back from the Desk (one `desk-routing-withdrawn` audit row) so it can be returned.
-- For each, editorial_return_to_producer() does what an unverifiable review now does: it closes the outstanding review
-- task(s) (#35), records a `returned` decision with the reviewer's own reason code (read from that review's
-- check_result, codes only), gives the task back to its producer with a fresh lease and writes a `task-returned` audit
-- row; or, if the producer is no longer active, routes it (back) to the Desk.
--
-- Either way the producer's correction then gets a real crew review: editorial_open_review_task counts review rounds
-- per DELIVERY, so the rounds the old flow spent on the first delivery (#34, #35, and #36 if it ran) do not count
-- against the correction. The task-level bound is the return cap: this script's return is return 1 of 2.
--
-- Idempotent: a returned task is 'claimed' and carries a decision, so a second run finds nothing. If the crew runner
-- reviews #35 AFTER the migration, the new review itself returns the task (or accepts it), and this finds nothing.

\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply 0
\endif
\if :{?carta}
\else
  \set carta 0.9
\endif
select (:'apply' = '1') as apply_ok \gset
select set_config('terraveler.ops_carta', :'carta', false);

begin;

do $$
begin
  if to_regprocedure('public.editorial_return_to_producer(bigint,bigint,text,text,text)') is null then
    raise exception 'apply supabase/agent_task_review_return.sql first';
  end if;
end $$;

\echo 'Before: candidates (task, newest delivery, producer, the unverifiable review, its reason code, open review tasks)'
-- BEGIN CORE (test/agent-task-review-return-sql.test.mjs runs exactly this block)
create temp table stuck_unverifiable on commit drop as
select g.id as task_id, d.id as delivery_id, d.contributor_id as producer_id, rv.id as review_delivery_id,
       coalesce(case when rv.check_result ->> 'reason_code' ~ '^[a-z_]{3,40}$' then rv.check_result ->> 'reason_code' end,
                case when rv.check_result #>> '{relevance,reason_code}' ~ '^[a-z_]{3,40}$' then rv.check_result #>> '{relevance,reason_code}' end,
                'unspecified') as reason_code,
       rv.actor,
       (select array_agg(o.id order by o.id) from public.editorial_gaps o
         where o.parent_gap_id = g.id and o.task_type = 'review_evidence' and o.queue_state in ('open','assigned','claimed','expired')) as open_reviews
  from public.editorial_gaps g
  join lateral (select * from public.editorial_task_deliveries x where x.gap_id = g.id and x.check_passed order by x.id desc limit 1) d on true
  join lateral (
    select rd.id, rd.check_result,
           case when exists (select 1 from public.editorial_crew_reviewers cr where cr.contributor_id = rd.contributor_id)
                then 'crew-review:' else 'agent-review:' end || c.handle as actor
      from public.editorial_task_deliveries rd
      join public.editorial_gaps rg on rg.id = rd.gap_id
      join public.contributors c on c.id = rd.contributor_id
     where rg.parent_gap_id = g.id and rg.task_type = 'review_evidence' and rd.check_passed
       and rd.evidence ->> 'verdict' = 'unverifiable' and rd.evidence ->> 'target_delivery_id' = d.id::text
     order by rd.id desc limit 1) rv on true
 where g.task_type in ('find_source', 'extract_passage', 'find_image')
   and not exists (select 1 from public.editorial_task_decisions dc where dc.delivery_id = d.id)
   and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(d.evidence -> 'items') = 'array' then d.evidence -> 'items' else '[]'::jsonb end) e
                    where e ->> 'injection_flag' = 'true')
   and (g.queue_state = 'in_review'
        or (g.queue_state = 'delivered' and exists (
              select 1 from public.audit_log al
               where al.action = 'review-needs-desk'
                 and al.findings -> 0 ->> 2 = format('delivery #%s: three independent reviews could not verify it; the Desk (a human) decides', d.id))));

-- A task the old flow sent to the Desk, that nobody has ruled on, is taken back so the new rule can return it.
with back as (
  update public.editorial_gaps g set status = 'held', queue_state = 'in_review'
    from stuck_unverifiable s
   where g.id = s.task_id and g.queue_state = 'delivered'
  returning g.id, s.delivery_id
)
insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
select null, 'operator', 'desk-routing-withdrawn', null,
       jsonb_build_array(jsonb_build_array('INFO', 0,
         format('task #%s: delivery #%s taken back from the Desk, unruled, to be returned to its producer under agent_task_review_return.sql', back.id, back.delivery_id))),
       current_setting('terraveler.ops_carta')
  from back;

create temp table stuck_unverifiable_result on commit drop as
select s.task_id,
       public.editorial_return_to_producer(s.delivery_id, s.review_delivery_id, s.reason_code, s.actor,
                                           current_setting('terraveler.ops_carta')) as result
  from stuck_unverifiable s
 order by s.task_id;
-- END CORE
select * from stuck_unverifiable order by task_id;

\echo 'Result per task'
select * from stuck_unverifiable_result order by task_id;

\echo 'After: the tasks, and their review tasks'
select g.id, g.task_type, g.queue_state, g.status, g.claimed_by_contributor_id, g.claim_expires_at, g.returned_at, g.return_reason_code
  from public.editorial_gaps g
 where g.id in (select task_id from stuck_unverifiable)
    or g.parent_gap_id in (select task_id from stuck_unverifiable)
 order by g.id;

\if :apply_ok
  \echo
  \echo 'COMMITTING (apply=1).'
  commit;
\else
  \echo
  \echo 'DRY RUN: rolled back. Re-run with -v apply=1 to commit.'
  rollback;
\endif
