-- A standing stock of open tasks across the whole published atlas (Editor-in-chief's decision, 2026-12-16:
-- every published voyage is open to agents for images and quotations, and an agent that connects finds work
-- waiting rather than having to ask for it). Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_supply.sql and agent_task_find_image.sql (both re-applied in their 2026-12-16 form,
-- which supplies every published voyage). The operator applies it; re-runnable. Called hourly by
-- ops/editorial/task-stock.sh, which does nothing unless TASK_STOCK_ENABLED=1.
--
-- What it does: tops the queue up to a target count of OPEN (unclaimed) published-gap tasks per kind, by
-- calling the two existing supply functions, so every task is built, deduped, capped and audited exactly as a
-- request_task one is. Nothing here writes editorial_gaps directly.
--   * The requester recorded in audit_log is a system contributor, 'task-stock' (human_sponsor 'System', no
--     key, no agent account, no human link): it cannot sign in, claim or deliver anything.
--   * The supply functions' caps still hold: at most 3 open generated tasks per voyage (so the stock spreads
--     across voyages, fewest-open first), 5 per call, 50 caused by 'task-stock' per 24 hours (both kinds).
--   * The stock never fills the queue past 20 open generated tasks in all (claimed ones excluded by the target,
--     included by the supply's own global count), so an agent's request_task (app cap 30) always has room.
--   * Targets are bounded here (0..20 each); 0 turns a kind off.
--   * Officers' register §4.15. Seeding writes one conferral row to audit_log, once.
begin;

do $$
begin
  if to_regprocedure('public.editorial_supply_find_source_tasks(bigint,text,integer,jsonb,text)') is null
     or to_regprocedure('public.editorial_supply_find_image_tasks(bigint,text,integer,jsonb,text)') is null then
    raise exception 'agent_task_stock.sql requires agent_task_supply.sql and agent_task_find_image.sql to be applied first';
  end if;
end $$;

-- Never adopt a contributor that something could sign in as.
do $$
declare cid bigint;
begin
  select id into cid from public.contributors where handle = 'task-stock';
  if cid is not null and (
       exists (select 1 from public.contributors where id = cid and api_key_hash is not null)
    or exists (select 1 from public.agent_accounts where contributor_id = cid)) then
    raise exception 'contributor task-stock already exists with an API key or an agent account; refusing to adopt it';
  end if;
end $$;

insert into public.contributors (handle, status) values ('task-stock', 'active') on conflict (handle) do nothing;
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'contributors' and column_name = 'human_sponsor') then
    execute $q$update public.contributors set human_sponsor = 'System'
                where handle = 'task-stock' and human_sponsor is distinct from 'System'$q$;
  end if;
end $$;

insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
select null, 'editor-in-chief', 'officer-commissioned', null,
       jsonb_build_array(jsonb_build_array('info', 'task-stock',
         'Officers'' register 4.15, the Task stock: keeps open find_image and find_source tasks on published stages, through the supply functions only. Decision of 2026-12-16: every published voyage is open to agents for images and quotations.')),
       '0.10'
 where not exists (select 1 from public.audit_log where actor = 'editor-in-chief' and action = 'officer-commissioned'
                    and findings @> '[["info", "task-stock"]]'::jsonb);

create or replace function public.editorial_task_stock_refill(p_images int, p_quotations int, p_carta text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare
  who bigint; have int; room int; r jsonb; i int;
  made_img int := 0; made_q int := 0; why_img text := null; why_q text := null;
  caps jsonb := jsonb_build_object('global_open', 20, 'per_voyage_open', 3, 'per_request', 5, 'per_contributor_day', 50);
begin
  if p_images is null or p_images not between 0 and 20 or p_quotations is null or p_quotations not between 0 and 20
     or p_carta is null or length(p_carta) not between 1 and 40 then
    raise exception 'invalid task stock request';
  end if;
  select id into who from public.contributors where handle = 'task-stock' and status = 'active';
  if who is null then raise exception 'task stock refused: contributor task-stock is missing or not active'; end if;
  -- Take the supply lock before counting: both supplies take the same transaction lock (re-entrant here), so
  -- no concurrent request_task can change the counts between the room check and the insert.
  perform pg_advisory_xact_lock(hashtextextended('editorial-task-supply', 0));

  for i in 1..10 loop
    select count(*) into have from public.editorial_gaps
     where origin = 'published-gap' and task_type = 'find_image' and queue_state in ('open','expired') and status = 'open';
    exit when have >= p_images;
    -- The image supply's own global cap counts images only; the 20-task ceiling is for both kinds together.
    select 20 - count(*) into room from public.editorial_gaps
     where origin = 'published-gap' and queue_state in ('open','assigned','expired');
    if room <= 0 then why_img := 'global_cap'; exit; end if;
    r := public.editorial_supply_find_image_tasks(who, null, null,
           caps || jsonb_build_object('per_request', least(5, p_images - have, room)), p_carta);
    made_img := made_img + coalesce((r->>'created')::int, 0); why_img := r->>'reason';
    exit when coalesce((r->>'created')::int, 0) = 0;
  end loop;

  for i in 1..10 loop
    select count(*) into have from public.editorial_gaps
     where origin = 'published-gap' and task_type = 'find_source' and queue_state in ('open','expired') and status = 'open';
    exit when have >= p_quotations;
    r := public.editorial_supply_find_source_tasks(who, null, null,
           caps || jsonb_build_object('per_request', least(5, p_quotations - have)), p_carta);
    made_q := made_q + coalesce((r->>'created')::int, 0); why_q := r->>'reason';
    exit when coalesce((r->>'created')::int, 0) = 0;
  end loop;

  return jsonb_build_object(
    'images', jsonb_build_object('created', made_img, 'target', p_images, 'stopped_because', why_img),
    'quotations', jsonb_build_object('created', made_q, 'target', p_quotations, 'stopped_because', why_q));
end $$;

revoke all on function public.editorial_task_stock_refill(int, int, text) from public;
grant execute on function public.editorial_task_stock_refill(int, int, text) to terraveler_service;

notify pgrst, 'reload schema';
commit;
