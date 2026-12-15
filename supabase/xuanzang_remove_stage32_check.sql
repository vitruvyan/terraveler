-- READ-ONLY. What removing xuanzang-629 stop 32 ("Ceylon", a Faxian passage)
-- would touch. Run before supabase/xuanzang_remove_stage32.sql. Writes nothing.
-- Rows marked live = true block the removal; the others are history.
begin read only;

select w.seq, w.place_historical, w.arrival_date, left(w.diary_excerpt, 80) as excerpt
  from waypoints w join voyages v on v.id = w.voyage_id
 where v.slug = 'xuanzang-629' and w.seq between 31 and 33
 order by w.seq;

select 'sources' as ref, s.id, null::text as state, true as live
  from sources s join waypoints w on w.id = s.waypoint_id join voyages v on v.id = w.voyage_id
 where v.slug = 'xuanzang-629' and w.seq = 32
union all
select 'editorial_gaps', g.id, coalesce(g.queue_state, g.status),
       g.status in ('open', 'claimed', 'held')
  from editorial_gaps g
 where (g.context_voyage = 'xuanzang-629' and g.context_waypoint_seq = 32)
    or (g.contract ->> 'voyage' = 'xuanzang-629' and g.contract ->> 'waypoint_seq' = '32')
union all
select 'source_proposal_intents', i.id, null, true
  from source_proposal_intents i where i.voyage = 'xuanzang-629' and i.waypoint = 32
union all
select 'editorial_stage_enrichments', e.id, null, true
  from editorial_stage_enrichments e where e.voyage = 'xuanzang-629' and e.seq = 32
union all
select 'submissions (' || s.type || ')', s.id, s.status,
       s.status in ('submitted', 'human-review', 'changes-requested')
  from submissions s
 where s.target_voyage = 'xuanzang-629'
   and (s.payload ->> 'waypoint' = '32' or s.payload ->> 'target_seq' = '32'
        or s.payload #>> '{enrichment,target_seq}' = '32')
order by 1, 2;

rollback;
