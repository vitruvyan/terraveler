-- Remove xuanzang-629 stop 32 ("Ceylon", c. 412). Its passage is Faxian's stay
-- in Ceylon (Beal's note citing Fa-hian, cap. 40), not Xuanzang's: Xuanzang
-- never crossed to the island. Editor-in-chief's decision, 2026-12-15.
--
-- Deliberately NO renumbering: stops 33-38 keep their numbers, so no
-- (voyage, seq) pointer moves now. The first later insertion renumbers the
-- voyage 1..n through the normal ledger. The removed row stays in git history
-- (data/xuanzang-629.json before this change).
--
-- ORDER: run supabase/xuanzang_remove_stage32_check.sql, then this, and only
-- then merge the PR that drops the stop from data/xuanzang-629.json (a
-- load_bundles run with the new JSON would delete the row without these guards).
--
-- Guarded: aborts if a live record still points at stop 32 (see the check
-- file) or if anything but the expected row would go. Idempotent. Leaves one
-- append-only audit_log row recording the editor's decision.
begin;

-- No task for stop 32 may be opened between the check and the delete.
lock table editorial_gaps in share row exclusive mode;

do $$
declare
  v_voyage bigint;
  v_refs   bigint;
  v_gone   int;
begin
  select id into v_voyage from voyages where slug = 'xuanzang-629';
  if v_voyage is null then raise exception 'voyage xuanzang-629 not found'; end if;

  if not exists (select 1 from waypoints where voyage_id = v_voyage and seq = 32) then
    raise notice 'xuanzang-629 stop 32 already absent: nothing to do';
    return;
  end if;

  select (select count(*) from editorial_gaps g
           where g.status in ('open', 'claimed', 'held')
             and ((g.context_voyage = 'xuanzang-629' and g.context_waypoint_seq = 32)
               or (g.contract ->> 'voyage' = 'xuanzang-629' and g.contract ->> 'waypoint_seq' = '32')))
       + (select count(*) from source_proposal_intents where voyage = 'xuanzang-629' and waypoint = 32)
       + (select count(*) from editorial_stage_enrichments where voyage = 'xuanzang-629' and seq = 32)
       + (select count(*) from sources s join waypoints w on w.id = s.waypoint_id
           where w.voyage_id = v_voyage and w.seq = 32)
       + (select count(*) from submissions s
           where s.target_voyage = 'xuanzang-629'
             and s.status in ('submitted', 'human-review', 'changes-requested')
             and (s.payload ->> 'waypoint' = '32' or s.payload ->> 'target_seq' = '32'
                  or s.payload #>> '{enrichment,target_seq}' = '32'))
    into v_refs;
  if v_refs > 0 then
    raise exception '% live record(s) still point at xuanzang-629 stop 32 (see the _check.sql); not removing it', v_refs;
  end if;

  delete from waypoints
   where voyage_id = v_voyage and seq = 32
     and place_historical = 'Ceylon'
     and diary_excerpt like 'Fa-hian, however, resided in the island%';
  get diagnostics v_gone = row_count;
  if v_gone <> 1 then
    raise exception 'expected to remove 1 row (Ceylon, Fa-hian passage), would remove %', v_gone;
  end if;

  insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
  values (null, 'editor-in-chief', 'stage-removed', null,
          jsonb_build_array(jsonb_build_array('info', 'xuanzang-629 stop 32',
            'Removed "Ceylon" (c. 412): the passage is Faxian''s (Beal''s note, cap. 40), not Xuanzang''s, who never reached Ceylon. No renumbering.')),
          '0.9');
  raise notice 'removed xuanzang-629 stop 32 (Ceylon) and recorded it in audit_log';
end $$;

commit;
