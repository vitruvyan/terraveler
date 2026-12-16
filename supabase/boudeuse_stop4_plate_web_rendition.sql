-- boudeuse-1766 stop 4 (Rio-Janeiro): replace the published plate's url, the Commons TIFF
-- original (browsers do not render it), with the 1280px web rendition that the SAME receipt
-- (consultation 33a4dfef-d451-4cf3-b44a-164f2b17f346, field thumb_url) returned. Manual
-- correction of submission 116, published by the automatic Publisher in PR #239.
-- Changes only media[0].url of that one row; every other field, the receipt and the waypoint
-- itself are untouched (no delete/reinsert, so no cascade). Refuses unless the row still holds
-- exactly the TIFF url and exactly one plate. Idempotent: a second run says so and changes nothing.
begin;

do $$
declare
  v_old text := 'https://upload.wikimedia.org/wikipedia/commons/2/2b/Plano_del_Rio_Geneyro_situado_en_la_latd._S_de_23_gs._en_longd._12_en_el_ste_pureto_se_puede_darfon_do_fuera_de_las_fortale_as_entre_las_yslas_..._LOC_90682560.tif';
  v_new text := 'https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2b/Plano_del_Rio_Geneyro_situado_en_la_latd._S_de_23_gs._en_longd._12_en_el_ste_pureto_se_puede_darfon_do_fuera_de_las_fortale_as_entre_las_yslas_..._LOC_90682560.tif/lossy-page1-1280px-thumbnail.tif.jpg';
  v_id bigint;
  v_media jsonb;
begin
  select w.id, w.media into v_id, v_media
    from waypoints w join voyages v on v.id = w.voyage_id
   where v.slug = 'boudeuse-1766' and w.seq = 4
   for update of w;
  if v_id is null then raise exception 'boudeuse-1766 stop 4 not found'; end if;
  if v_media->0->>'url' = v_new then raise notice 'already corrected, nothing to do'; return; end if;
  if jsonb_array_length(v_media) <> 1 or v_media->0->>'url' is distinct from v_old
     or v_media->0->>'receipt_id' is distinct from '33a4dfef-d451-4cf3-b44a-164f2b17f346' then
    raise exception 'stop 4 media is not the expected single TIFF plate: %', v_media;
  end if;
  if not exists (select 1 from editorial_mcp_consultations
                  where id = '33a4dfef-d451-4cf3-b44a-164f2b17f346'
                    and jsonb_path_query_first(response, '$.**.thumb_url') #>> '{}' = v_new) then
    raise exception 'the receipt does not carry this thumb_url';
  end if;

  update waypoints set media = jsonb_set(media, '{0,url}', to_jsonb(v_new)) where id = v_id;

  insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
  values (116, 'editor-in-chief', 'plate-url-corrected', null,
          jsonb_build_array(jsonb_build_array('info', 'boudeuse-1766 stop 4',
            'Plate url changed from the Commons TIFF original to the thumb_url of the same receipt (33a4dfef), so browsers can show it. Nothing else changed.')),
          '0.10');
  raise notice 'corrected boudeuse-1766 stop 4 plate url and recorded it in audit_log';
end $$;

commit;
