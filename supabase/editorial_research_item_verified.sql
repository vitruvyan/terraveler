-- Canonical VPS PostgreSQL. Apply AFTER editorial_research_primary_weight.sql
-- and source_item_verifications.sql.
--
-- Item-verified hosts, admitted item by item.
--
-- The read admitted only domain_trusted hosts, so every archive.org chunk was
-- refused: 18,361 rows, whole dossiers (Pizarro, Cartier, Drake, Xuanzang,
-- Boussole). archive.org is approved as item_verified: the host proves nothing,
-- each item must. Now an item_verified host's chunk is admitted only when
--   - the endpoint is active, its latest policy decision approves it as
--     item_verified (rights public_domain, creative_commons or mixed — mixed is
--     what "decided per item" means), and it has exactly one verification
--     strategy whose allowed hosts include this host;
--   - the chunk's URL names an item under that strategy;
--   - public.source_item_verification_for() returns an admitting verification
--     (latest machine verdict accepted, or a held verdict a human cleared;
--     never revoked by a human), whose verdict agrees with the licence label
--     the chunk carries. A needs_human_review hold admits nothing.
-- The receipt records which verification admitted it, and
-- editorial_graph_check_reference re-checks the item at every downstream use.
-- domain_trusted hosts, ranking, caps, budget and receipts are unchanged.
begin;
create or replace function public.editorial_read_mcp_corpus(p_task_id bigint,p_attempt integer,p_worker text,p_query_embedding text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare task public.editorial_tasks; stored public.editorial_corpus_consultations;
 scopes text[]; item record; ep public.source_endpoints; policy public.source_policy_decisions;
 host text; strategy text; ident text; itemv public.source_item_verifications; governance jsonb; ref jsonb; refs jsonb:='[]'::jsonb; picks jsonb:='[]'::jsonb; per_work jsonb:='{}'::jsonb; per_host jsonb:='{}'::jsonb;
 mode text; question text; dims integer; candidates text;
 budget constant integer:=18000; work_cap constant integer:=8; secondary_work_cap constant integer:=2;
 host_cap constant integer:=10; secondary_cap constant integer:=5; max_refs constant integer:=24; secondary boolean;
begin
 if p_task_id is null or p_task_id<=0 or p_attempt is null or p_attempt<=0 or p_worker is null or length(p_worker) not between 1 and 120
 then raise exception 'invalid corpus request'; end if;
 select * into task from public.editorial_tasks where id=p_task_id for update;
 if not found or task.role<>'research' or task.state<>'running' or task.attempt<>p_attempt
  or task.worker is distinct from p_worker or task.lease_expires_at<=clock_timestamp()
 then raise exception 'active research task required'; end if;
 if (select count(*) from public.editorial_corpus_consultations where task_id=task.id and attempt=task.attempt)>=3
 then raise exception 'corpus consultation limit reached'; end if;
 question:=left(task.input->'work_item'->>'question',2000);
 if p_query_embedding is null then mode:='diversity';
 else
  -- The vector type is touched only through dynamic SQL, in this branch.
  if length(p_query_embedding)>40000 or p_query_embedding !~ '^\[[-+0-9.eE, ]+\]$' or question is null or question !~ '[^[:space:]]'
  then raise exception 'invalid query embedding'; end if;
  begin execute 'select vector_dims($1::vector)' into dims using p_query_embedding;
  exception when others then raise exception 'invalid query embedding'; end;
  if dims<>768 then raise exception 'invalid query embedding'; end if;
  mode:='relevance';
 end if;
 select array_agg(distinct snapshot->>'target_voyage') into scopes from public.editorial_topic_submissions
 where topic_id=task.topic_id and snapshot->>'target_voyage' ~ '^[a-z0-9][a-z0-9-]{0,119}$';
 if coalesce(cardinality(scopes),0)>20 then raise exception 'governed dossier sources or voyage corpus scope required'; end if;
 -- Editor-attached receipts first, all of them (bounded upstream at 10,500).
 for ref in select value from jsonb_array_elements(public.editorial_topic_receipt_sources(task.topic_id)) loop
  refs:=refs||jsonb_build_array(ref);
  picks:=picks||jsonb_build_array(jsonb_build_object('id',ref->>'id','work','receipt:'||(ref->>'url')));
 end loop;
 if coalesce(cardinality(scopes),0)=0 and jsonb_array_length(refs)=0 then raise exception 'governed dossier sources or voyage corpus scope required'; end if;
 if coalesce(cardinality(scopes),0)>0 then
  candidates:=format($q$
   select id,title,content,source_url,license,work,distance from (
    select d.id,d.title,left(d.content,2500) as content,d.source_url,d.license,
     coalesce(nullif(d.work_id,''),'url:'||d.source_url) as work,
     %s as distance,
     row_number() over (partition by coalesce(nullif(d.work_id,''),'url:'||d.source_url) order by d.chunk_index nulls last,d.id) as nth
    from public.rag_docs d
    where d.type='text' and d.voyage_slug=any($1) %s
     and trim(d.license) ~* '^(Public domain|CC0( 1[.]0)?|CC BY(-SA)?( [1-4][.]0)?)$') ranked
   order by %s limit 600$q$,
   case when mode='relevance' then '(d.embedding <=> $2::vector)' else 'null::double precision' end,
   case when mode='relevance' then 'and d.embedding is not null' else '' end,
   case when mode='relevance' then 'distance,id' else 'nth,work,id' end);
  for item in execute candidates using scopes,p_query_embedding loop
   exit when jsonb_array_length(refs)>=max_refs or octet_length(refs::text)>budget-500;
   if item.title is null or trim(item.title)='' or item.content is null or trim(item.content)='' or item.source_url is null
    or length(item.source_url)>2000 or item.source_url !~ '^https?://[A-Za-z0-9.-]+(/[^?#[:cntrl:]]*)?$' then continue; end if;
   host:=lower(substring(item.source_url from '^https?://([A-Za-z0-9.-]+)'));
   -- Wikipedia orients; it is not the research. Every article counted as its
   -- own work under a flat per-work cap, so encyclopaedia chunks outnumbered
   -- the primary account about 3:1 (Cortes: 40 to Bernal Diaz's 12).
   secondary:=host='wikipedia.org' or host like '%.wikipedia.org';
   if coalesce((per_work->>item.work)::integer,0)>=(case when secondary then secondary_work_cap else work_cap end) then continue; end if;
   if coalesce((per_host->>(case when secondary then 'wikipedia' else host end))::integer,0)>=(case when secondary then secondary_cap else host_cap end) then continue; end if;
   -- A more specific retired/denied endpoint cannot fall through to an allowed
   -- suffix. Live policy only; no cached or seed fallback.
   select * into ep from public.source_endpoints e where
    (e.match_type='exact' and e.host_pattern=host and e.host_pattern ~ '^[a-z0-9]+([a-z0-9-]*[a-z0-9])?([.][a-z0-9]+([a-z0-9-]*[a-z0-9])?)+$')
     or (e.match_type='suffix' and e.host_pattern ~ '^[.][a-z0-9]+([a-z0-9-]*[a-z0-9])?([.][a-z0-9]+([a-z0-9-]*[a-z0-9])?)+$' and right(host,length(e.host_pattern))=e.host_pattern)
    order by (e.match_type='exact') desc,length(e.host_pattern) desc,e.id limit 1;
   if not found or ep.status<>'active' or ep.trust_mode is null or ep.trust_mode not in ('domain_trusted','item_verified') then continue; end if;
   select * into policy from public.source_policy_decisions where endpoint_id=ep.id order by timestamp desc nulls last,id desc limit 1;
   if not found or policy.decision_outcome<>'approve' or policy.trust_mode is distinct from ep.trust_mode then continue; end if;
   if ep.trust_mode='domain_trusted' then
    if policy.rights_class not in ('public_domain','creative_commons') then continue; end if;
    governance:=jsonb_build_object('endpoint_id',ep.id,'policy_decision_id',policy.id,'rights_class',policy.rights_class,'trust_mode',ep.trust_mode);
   else
    -- The host proves nothing; the item must. One strategy per endpoint, or none.
    if policy.rights_class not in ('public_domain','creative_commons','mixed') then continue; end if;
    strategy:=public.source_endpoint_item_strategy(ep.id,host);
    if strategy is null then continue; end if;
    ident:=public.source_item_identifier(strategy,item.source_url);
    if ident is null then continue; end if;
    itemv:=public.source_item_verification_for(strategy,ident);
    if itemv.id is null then continue; end if;
    if (itemv.verdict='public_domain' and trim(item.license) !~* '^(Public domain|CC0( 1[.]0)?)$')
     or (itemv.verdict='creative_commons' and trim(item.license) !~* '^CC BY(-SA)?( [1-4][.]0)?$') then continue; end if;
    governance:=jsonb_build_object('endpoint_id',ep.id,'policy_decision_id',policy.id,'rights_class',itemv.verdict,'trust_mode',ep.trust_mode,
     'item_identifier',ident,'item_verification_id',itemv.id,'verifier_version',itemv.verifier_version);
   end if;
   ref:=jsonb_build_object('id','rag:'||item.id,'title',left(item.title,500),'text',item.content,'url',item.source_url,'rights',item.license,
    'governance',governance);
   if octet_length((refs||jsonb_build_array(ref))::text)>budget then continue; end if;
   refs:=refs||jsonb_build_array(ref);
   per_work:=per_work||jsonb_build_object(item.work,coalesce((per_work->>item.work)::integer,0)+1);
   per_host:=per_host||jsonb_build_object(case when secondary then 'wikipedia' else host end,
    coalesce((per_host->>(case when secondary then 'wikipedia' else host end))::integer,0)+1);
   picks:=picks||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id','rag:'||item.id,'work',left(item.work,300),
    'distance',round(item.distance::numeric,4))));
  end loop;
 end if;
 if jsonb_array_length(refs)=0 then raise exception 'no approved corpus sources'; end if;
 if task.lease_expires_at<=clock_timestamp() then raise exception 'active research task required'; end if;
 insert into public.editorial_corpus_consultations(task_id,attempt,snapshot,snapshot_sha256,retrieval)
 values(task.id,task.attempt,refs,encode(sha256(convert_to(refs::text,'UTF8')),'hex'),
  jsonb_strip_nulls(jsonb_build_object('mode',mode,'question',question,
   'query_embedding_sha256',case when p_query_embedding is not null then encode(sha256(convert_to(p_query_embedding,'UTF8')),'hex') end,
   'embedding_model',case when p_query_embedding is not null then 'nomic-embed-text-v1.5' end,'per_work_cap',work_cap,'secondary_work_cap',secondary_work_cap,'per_host_cap',host_cap,'secondary_cap',secondary_cap,'budget_octets',budget,
   'works',(select count(distinct value->>'work') from jsonb_array_elements(picks)),'picks',picks))) returning * into stored;
 return jsonb_build_object('task_id',task.id,'attempt',task.attempt,'sources',stored.snapshot,
  'retrieval',jsonb_build_object('mode',mode,'works',stored.retrieval->'works'),
  'consultation',jsonb_build_object('id',stored.id,'snapshot_sha256',stored.snapshot_sha256,'created_at',stored.created_at));
end $$;


-- Downstream uses re-check the live decision (writer, copy editor, fact
-- checker). For an item_verified source that now includes the item: a human
-- revocation or a machine re-verification that refuses the item stops every
-- later stage that would use it ("source policy changed or receipt invalid").
create or replace function public.editorial_graph_check_reference(v jsonb,p_run_id bigint,p_research_task bigint default null,p_attempt integer default null)
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists(select 1 from public.editorial_corpus_consultations c
 join public.editorial_graph_tasks g on g.task_id=c.task_id
 cross join lateral jsonb_array_elements(c.snapshot) s
 join public.source_endpoints e on e.id::text=s.value->'governance'->>'endpoint_id'
 join lateral (select d.* from public.source_policy_decisions d where d.endpoint_id=e.id order by d.timestamp desc nulls last,d.id desc limit 1) d on true
 where g.run_id=p_run_id and (p_research_task is null or c.task_id=p_research_task) and (p_attempt is null or c.attempt=p_attempt)
 and c.id::text=v->'governance'->>'mcp_consultation_id' and c.snapshot_sha256=v->'governance'->>'mcp_snapshot_sha256'
 and s.value=(v||jsonb_build_object('governance',(v->'governance')-'mcp_consultation_id'-'mcp_snapshot_sha256'))
 and e.id=(select e2.id from public.source_endpoints e2 where
  (e2.match_type='exact' and e2.host_pattern=lower(substring(s.value->>'url' from '^https?://([A-Za-z0-9.-]+)')))
  or (e2.match_type='suffix' and e2.host_pattern ~ '^[.][a-z0-9]+([a-z0-9-]*[a-z0-9])?([.][a-z0-9]+([a-z0-9-]*[a-z0-9])?)+$' and right(lower(substring(s.value->>'url' from '^https?://([A-Za-z0-9.-]+)')),length(e2.host_pattern))=e2.host_pattern)
  order by (e2.match_type='exact') desc,length(e2.host_pattern) desc,e2.id limit 1)
 and e.status='active' and d.id::text=s.value->'governance'->>'policy_decision_id' and d.decision_outcome='approve'
 and e.trust_mode in ('domain_trusted','item_verified') and d.trust_mode=e.trust_mode and s.value->'governance'->>'trust_mode'=e.trust_mode
 and ((e.trust_mode='domain_trusted' and d.rights_class in ('public_domain','creative_commons'))
  or (e.trust_mode='item_verified' and d.rights_class in ('public_domain','creative_commons','mixed')
   and exists(select 1 from (select public.source_endpoint_item_strategy(e.id,lower(substring(s.value->>'url' from '^https?://([A-Za-z0-9.-]+)'))) as strategy) st
    where st.strategy is not null
     and public.source_item_identifier(st.strategy,s.value->>'url')=s.value->'governance'->>'item_identifier'
     and (public.source_item_verification_for(st.strategy,s.value->'governance'->>'item_identifier')).verdict=s.value->'governance'->>'rights_class'))))
$$;

do $$ declare r text; begin
 revoke all on function public.editorial_read_mcp_corpus(bigint,integer,text,text) from public,terraveler_service;
 foreach r in array array['anon','authenticated','terraveler_editorial_worker'] loop
  if exists(select 1 from pg_roles where rolname=r) then
   execute format('revoke all on function public.editorial_read_mcp_corpus(bigint,integer,text,text) from %I',r);
  end if;
 end loop;
 grant execute on function public.editorial_read_mcp_corpus(bigint,integer,text,text) to terraveler_service;
 revoke all on function public.editorial_graph_check_reference(jsonb,bigint,bigint,integer) from public,terraveler_service;
 foreach r in array array['anon','authenticated','terraveler_editorial_worker'] loop
  if exists(select 1 from pg_roles where rolname=r) then
   execute format('revoke all on function public.editorial_graph_check_reference(jsonb,bigint,bigint,integer) from %I',r);
  end if;
 end loop;
end $$;
notify pgrst,'reload schema';
commit;
