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
-- Pigafetta's search index (rag_docs) holds the same passages twice: the
-- narrative row per stop ("… — waypoint N") and the verified-quotation row
-- ("wpN.claim1 — verified quotation"). Both go for stops 1, 14, 30, and for
-- stop 32 (Ceylon, removed 2026-12-15), whose quotation row a re-embed never
-- deletes because the stop no longer produces one. The bulk-ingested text of
-- Beal's book stays: it is the source itself, and it does mention Fa-hian.
--
-- ORDER: merge the PR first, then run this straight away. The Publisher
-- rebuilds a voyage's stops from main's data/xuanzang-629.json, so running
-- this while main still holds the old text lets the next publish put it back.
--
-- Guarded: changes only rows whose current text still names Fa-hian, and
-- aborts if that is not exactly the three expected stops (a partly cleared
-- state stops the script and changes nothing: look before forcing it).
-- Idempotent: a second run clears nothing and records nothing twice. Leaves
-- one audit_log row, also if a publish had already cleared the stops.
begin;

do $$
declare
  v_voyage  bigint;
  v_cleared int;
  v_spans   int;
  v_narr    int;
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

  if v_cleared not in (0, 3) then
    raise exception 'expected to clear 3 stops (1, 14, 30), would clear %; rolled back', v_cleared;
  end if;

  if exists (select 1 from waypoints
              where voyage_id = v_voyage
                and (event ilike '%fa-hian%' or diary_excerpt ilike '%fa-hian%')) then
    raise notice 'another xuanzang-629 stop still names Fa-hian: look at it before trusting the voyage';
  end if;

  delete from rag_docs
   where voyage_slug = 'xuanzang-629'
     and title in ('wp1.claim1 — verified quotation', 'wp14.claim1 — verified quotation',
                   'wp30.claim1 — verified quotation', 'wp32.claim1 — verified quotation');
  get diagnostics v_spans = row_count;
  delete from rag_docs
   where voyage_slug = 'xuanzang-629'
     and (title like '% — waypoint 1' or title like '% — waypoint 14'
          or title like '% — waypoint 30' or title like '% — waypoint 32');
  get diagnostics v_narr = row_count;

  if not exists (select 1 from audit_log
                  where action = 'stage-text-cleared'
                    and findings::text like '%xuanzang-629 stops 1, 14, 30%') then
    insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'editor-in-chief', 'stage-text-cleared', null,
            jsonb_build_array(jsonb_build_array('info', 'xuanzang-629 stops 1, 14, 30',
              'Cleared event and quotation: the passages (Beal, Si-Yu-Ki) are about Fa-hian, not Xuanzang. Places kept; stops left empty for a sourced Xuanzang passage. Their rag_docs rows (and stop 32''s) removed.')),
            '0.10');
  end if;
  raise notice 'xuanzang-629: % stop(s) cleared, % quotation and % narrative index row(s) removed, decision in audit_log',
    v_cleared, v_spans, v_narr;
end $$;

commit;

-- Check (read-only), after the run: all three should show NULL, and the
-- second query should return nothing.
-- select seq, place_historical, left(event, 40), left(diary_excerpt, 40)
--   from waypoints w join voyages v on v.id = w.voyage_id
--  where v.slug = 'xuanzang-629' and seq in (1, 14, 30) order by seq;
-- select title from rag_docs where voyage_slug = 'xuanzang-629'
--    and (title like 'wp%.claim%' or title like '% — waypoint %')
--    and content ilike '%fa-hian%';
