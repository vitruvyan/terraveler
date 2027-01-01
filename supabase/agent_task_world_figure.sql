-- The pages of the figures of an imagined world, written by outside Scribes (docs/AGENT_TASK_QUEUE.md, "Amendment,
-- January 2027: the figures of imagined worlds"; docs/PAINTED_WORLDS.md). Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_write_stage.sql. The operator applies it; no repo tooling does. Re-runnable, and that file may be
-- re-applied after this one: nothing it creates is replaced here. Applying it switches nothing on: no figure is open until
-- editorial_open_figure_draft is called, and the app serves write_stage tasks only with VOYAGE_DRAFTING_ENABLED=1.
--
-- A figure's page is a voyage draft of ONE stage: same claim rule, lease, mechanical check, whole-draft review, two
-- returns, close and audit. Three things differ:
--   * it belongs to a world and not to a topic. A draft has exactly one of the two, and `topic_id is null` is how the
--     voyage code tells them apart;
--   * the proof that somebody approved it is the world's row in editorial_worlds, which only the operator can write;
--   * once accepted it becomes a submission of type 'world-page', through a function of its own.
begin;

do $$ begin
  if to_regprocedure('public.editorial_submit_voyage_draft(bigint,jsonb,text,text)') is null then
    raise exception 'agent_task_world_figure.sql requires agent_task_write_stage.sql to be applied first';
  end if;
end $$;

-- 1. The worlds whose map the Editor-in-chief accepted. The service role reads this table and cannot write it: a world
-- enters by the operator's hand, after the verdict on its map, or no figure of it can be opened.
create table if not exists public.editorial_worlds (
  world text primary key check (length(world) <= 40 and world ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'),
  title text not null check (length(title) between 1 and 200),
  work_title text not null check (length(work_title) between 1 and 200),
  approved_by text not null check (length(approved_by) between 1 and 300),
  created_at timestamptz not null default now()
);

do $$ declare r text; begin
  alter table public.editorial_worlds enable row level security;
  revoke all on public.editorial_worlds from public, terraveler_service;
  grant select on public.editorial_worlds to terraveler_service;
  drop policy if exists editorial_worlds_service_read on public.editorial_worlds;
  create policy editorial_worlds_service_read on public.editorial_worlds for select to terraveler_service using (true);
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.editorial_worlds from %I', r); end if;
  end loop;
end $$;

-- The first one. Its map is in the repository, and entered it by the Editor-in-chief's merge.
insert into public.editorial_worlds(world, title, work_title, approved_by)
  values ('inferno', 'Dante''s Inferno', 'Commedia', 'editor-in-chief: the map entered the repository with pull request 288')
  on conflict (world) do nothing;

-- 2. A draft belongs to a topic or to a world, never to both and never to neither.
alter table public.editorial_voyage_drafts alter column topic_id drop not null;
alter table public.editorial_voyage_drafts add column if not exists world text references public.editorial_worlds(world);
alter table public.editorial_voyage_drafts add column if not exists figure text;
alter table public.editorial_voyage_drafts drop constraint if exists editorial_voyage_drafts_subject;
alter table public.editorial_voyage_drafts add constraint editorial_voyage_drafts_subject
  check ((topic_id is null) = (world is not null) and (world is null) = (figure is null)
     and (figure is null or (length(figure) <= 38 and figure ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$')));

-- 3. Open one figure to Scribes. The operator's step (scripts/world_pages.ts), which reads the figure from the map.
create or replace function public.editorial_open_figure_draft(
  p_world text, p_figure text, p_name text, p_note text, p_canto text, p_work_url text, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare w public.editorial_worlds; k text := p_world || '-' || p_figure; did bigint; gid bigint;
begin
  if length(trim(coalesce(p_carta, ''))) = 0 then raise exception 'p_carta is required'; end if;
  if length(trim(coalesce(p_name, ''))) not between 1 and 120 or length(coalesce(p_note, '')) > 300
     or coalesce(p_canto, '') !~ '^[A-Za-z0-9 .,-]{1,40}$' or coalesce(p_work_url, '') !~ '^https://[^\s]+$' or length(p_work_url) > 400 then
    raise exception 'invalid figure: name, canto and the address of the work are required';
  end if;
  select * into w from public.editorial_worlds where world = p_world;
  if not found then raise exception 'world % has no approved map', p_world; end if;
  -- One page at a time, and none for a figure whose accepted page is on its way. A page the editor refused may be asked for again.
  if exists (select 1 from public.editorial_voyage_drafts x left join public.submissions sb on sb.id = x.submission_id
              where x.world = p_world and x.figure = p_figure
                and (x.state in ('drafting','crew') or (x.state = 'accepted' and coalesce(sb.status, '') not in ('rejected','curator-rejected')))) then
    return jsonb_build_object('error', format('%s already has a page open or accepted.', k));
  end if;
  insert into public.editorial_voyage_drafts(topic_id, voyage, title, world, figure)
    values (null, k, left(format('%s, in %s', trim(p_name), w.title), 200), p_world, p_figure) returning id into did;
  insert into public.editorial_gaps(title, description, kind, priority, status, task_type, queue_state, origin, draft_id, fallback_after, dedupe_key, contract)
    values (left(format('Write the page of %s, in %s', trim(p_name), w.title), 300),
      'Write who a figure of an imagined world was and what its place in the work means. Every paragraph names the passages it rests on.',
      'perspective', 3, 'open', 'write_stage', 'open', 'plan', did,
      now() + interval '100 years',  -- never swept to the newsroom (agent_task_fallback.sql)
      format('write_stage:%s:1', did),
      jsonb_strip_nulls(jsonb_build_object('draft_id', did, 'voyage', k, 'voyage_title', w.title, 'voyage_kind', 'imagined', 'part', 'figure',
        'stage_count', 1, 'waypoint_seq', 1, 'world', p_world, 'figure', p_figure, 'figure_name', trim(p_name), 'figure_note', nullif(trim(coalesce(p_note, '')), ''),
        'canto', p_canto, 'work_title', w.work_title, 'work_url', p_work_url)))
    returning id into gid;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (null, 'draft-queue', 'figure-draft-opened', null,
      jsonb_build_array(jsonb_build_array('INFO', 0, format('page draft #%s (%s) opened to Scribes', did, k))), p_carta);
  return jsonb_build_object('draft_id', did, 'task_id', gid);
end;
$$;
revoke all on function public.editorial_open_figure_draft(text, text, text, text, text, text, text) from public;
grant execute on function public.editorial_open_figure_draft(text, text, text, text, text, text, text) to terraveler_service;

-- 4. An accepted page becomes one submission of type world-page, waiting for the Editor-in-chief's verdict in the Desk.
-- The payload is built by lib/figurePage.ts. Nothing is published here.
create or replace function public.editorial_submit_figure_page(p_draft_id bigint, p_payload jsonb, p_fingerprint text, p_carta text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare d public.editorial_voyage_drafts; who bigint; sid bigint;
begin
  if length(trim(coalesce(p_carta, ''))) = 0 or coalesce(p_fingerprint, '') !~ '^[0-9a-f]{64}$' then raise exception 'carta and fingerprint are required'; end if;
  select * into d from public.editorial_voyage_drafts where id = p_draft_id for update;
  if not found or d.state <> 'accepted' or d.world is null then return jsonb_build_object('error', 'page draft not found or not accepted.'); end if;
  if d.submission_id is not null then return jsonb_build_object('submission_id', d.submission_id, 'replayed', true); end if;
  if p_payload #>> '{meta,type}' is distinct from 'world-page' or p_payload #>> '{meta,world}' is distinct from d.world
     or p_payload #>> '{meta,figure}' is distinct from d.figure then
    return jsonb_build_object('error', 'the payload is not this page.');
  end if;
  select t.contributor_id into who from public.editorial_gaps g join public.editorial_task_deliveries t on t.id = g.accepted_delivery_id where g.draft_id = d.id;
  if who is null then return jsonb_build_object('error', 'the page has no accepted delivery.'); end if;
  insert into public.submissions(contributor_id, type, target_voyage, payload, status, carta_version, content_fingerprint)
    values (who, 'world-page', null, p_payload, 'human-review', p_carta, p_fingerprint) returning id into sid;
  update public.editorial_voyage_drafts set submission_id = sid, updated_at = now() where id = d.id;
  insert into public.audit_log (submission_id, actor, action, verdict, findings, carta_version)
    values (sid, 'curator-gate', 'verdict', 'pass-gate',
      jsonb_build_array(jsonb_build_array('NOTE', 0, format('compiled from page draft #%s, accepted by the crew', d.id))), p_carta);
  return jsonb_build_object('submission_id', sid, 'replayed', false);
end;
$$;
revoke all on function public.editorial_submit_figure_page(bigint, jsonb, text, text) from public;
grant execute on function public.editorial_submit_figure_page(bigint, jsonb, text, text) to terraveler_service;

do $$ declare r text; f text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      foreach f in array array['editorial_open_figure_draft(text,text,text,text,text,text,text)', 'editorial_submit_figure_page(bigint,jsonb,text,text)'] loop
        execute format('revoke all on function public.%s from %I', f, r);
      end loop;
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
