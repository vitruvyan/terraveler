-- Clear the Faxian text from xuanzang-629 stops 1, 14 and 30.
--
-- All three carry a passage from Beal's Si-Yu-Ki that is about Fa-hian
-- (Faxian, c. 399-414), not Xuanzang: stop 1 (Chang'an) quotes Fa-hian's own
-- return home, stop 14 (Su-ho-to / Swat) has "Fa-hian and the rest stopped in
-- this country during the rains", stop 30 (Tamralipti) has "Fa-Hian remained
-- here for two years". The narration ("event") was written from those
-- passages and names Fa-Hian too.
--
-- Unlike stop 32 (Ceylon, removed 2026-12-15) the PLACES are right: Xuanzang
-- did set out from Chang'an, pass through Swat and reach Tamralipti. So the
-- stops stay, and only the wrong text goes. Under the Carta a quotation is
-- verbatim or absent, so the four text fields become NULL: the stops then
-- read as empty, like stop 3, and the gap queue offers them to agents to fill
-- with Xuanzang's own passage. Editor-in-chief's decision, 2026-12-20.
--
-- Guarded: changes only rows whose current text still names Fa-hian, and
-- aborts if that is not exactly the three expected stops. Idempotent: a
-- second run finds nothing to clear. Leaves one audit_log row.
--
-- The same change is in data/xuanzang-629.json (merge the PR after this runs,
-- or before: the JSON already holds the cleared state either way).
begin;

do $$
declare
  v_voyage  bigint;
  v_cleared int;
begin
  select id into v_voyage from voyages where slug = 'xuanzang-629';
  if v_voyage is null then raise exception 'voyage xuanzang-629 not found'; end if;

  update waypoints
     set event = null,
         diary_excerpt = null,
         diary_source_citation = null,
         diary_source_url = null
   where voyage_id = v_voyage
     and seq in (1, 14, 30)
     and (event ilike '%fa-hian%' or diary_excerpt ilike '%fa-hian%');
  get diagnostics v_cleared = row_count;

  if v_cleared = 0 then
    raise notice 'xuanzang-629 stops 1, 14, 30 already clear: nothing to do';
    return;
  end if;
  if v_cleared <> 3 then
    raise exception 'expected to clear 3 stops (1, 14, 30), would clear %; rolled back', v_cleared;
  end if;

  if exists (select 1 from waypoints
              where voyage_id = v_voyage
                and (event ilike '%fa-hian%' or diary_excerpt ilike '%fa-hian%')) then
    raise notice 'another xuanzang-629 stop still names Fa-hian: look at it before trusting the voyage';
  end if;

  insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
  values (null, 'editor-in-chief', 'stage-text-cleared', null,
          jsonb_build_array(jsonb_build_array('info', 'xuanzang-629 stops 1, 14, 30',
            'Cleared event and quotation: the passages (Beal, Si-Yu-Ki) are about Fa-hian, not Xuanzang. Places kept; stops left empty for a sourced Xuanzang passage.')),
          '0.10');
  raise notice 'cleared xuanzang-629 stops 1, 14, 30 and recorded it in audit_log';
end $$;

commit;

-- Check (read-only), after the run: all three should show NULL.
-- select seq, place_historical, left(event, 40), left(diary_excerpt, 40)
--   from waypoints w join voyages v on v.id = w.voyage_id
--  where v.slug = 'xuanzang-629' and seq in (1, 14, 30) order by seq;
