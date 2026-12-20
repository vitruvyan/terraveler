-- Drake (drake-1577) stop 12: the historical place name was OCR debris ("Lima called ui?m!^''° * -^^ Callao").
-- Sets it to "Callao de Lima", the period name of Lima's port, in the waypoint and in EVERY task row built from it
-- (any type, any state), so that editorial_stage_matches keeps waypoint and task contracts equal and no delivery
-- comes back stage_moved. The JSON side (data/drake-1577.json, gazetteer) ships in the same PR.
-- Guarded and idempotent: changes nothing once the old value is gone. Run on the VPS Postgres.
begin;

do $$
declare old text := 'Lima called ui?m!^''''° * -^^ Callao'; new text := 'Callao de Lima'; nw int; ng int;
begin
  -- No task for this stop may be opened between the waypoint change and the task change.
  lock table public.editorial_gaps in share row exclusive mode;

  update public.waypoints w set place_historical = new
    from public.voyages v
   where v.id = w.voyage_id and v.slug = 'drake-1577' and w.seq = 12 and w.place_historical = old;
  get diagnostics nw = row_count;

  update public.editorial_gaps g
     set title = replace(g.title, old, new),
         description = replace(g.description, old, new),
         context_place = case when g.context_place = old then new else g.context_place end,
         contract = g.contract || jsonb_build_object(
           'place_historical', new,
           'search_guidance', case when g.task_type = 'find_source'
             then $g$Search in the voyage's original language first. Period spellings and long-s OCR are expected. On a long source call fetch_source_text with find="Callao de Lima" (case-insensitive; each s also matches the long-s f); if that finds nothing, try find="callao", then offset=<source_offset> of a window to read around it. The span you deliver must name the place: it must contain one of these words (accents and the long s are read for you): callao, lima.$g$::text
             else replace(coalesce(g.contract->>'search_guidance', ''), old, new) end)
   where g.contract->>'voyage' = 'drake-1577' and g.contract->>'waypoint_seq' = '12'
     and g.contract->>'place_historical' = old;
  get diagnostics ng = row_count;

  if nw + ng > 0 then
    insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'editor-in-chief', 'stage-place-corrected', null,
            jsonb_build_array(jsonb_build_array('info', 'drake-1577 stop 12',
              format('Historical place name was OCR debris; set to "Callao de Lima". Waypoint rows: %s, task rows: %s.', nw, ng))),
            '0.10');
  end if;
  raise notice 'drake-1577 stop 12: % waypoint row(s), % task row(s) corrected', nw, ng;
end $$;

select w.seq, w.place_historical from public.waypoints w join public.voyages v on v.id = w.voyage_id
 where v.slug = 'drake-1577' and w.seq = 12;
select id, task_type, queue_state, title, context_place from public.editorial_gaps
 where contract->>'voyage' = 'drake-1577' and contract->>'waypoint_seq' = '12' order by id;

commit;
