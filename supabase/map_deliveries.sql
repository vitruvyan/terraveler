-- Maps of imaginary worlds sent by their authors (docs/DRAW_A_MAP.md), and the Editor-in-chief's answer to each.
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- A delivery is one commit of a public repository, already checked by lib/mapDelivery.ts. Here are kept its JSON file and
-- the SHA-256 of every picture; the pictures stay with their author until the map is accepted. Accepting a whole map
-- requires the pictures themselves, byte for byte the ones that were looked at, so an author who deletes a repository
-- takes nothing away from the readers. What was decided is never rewritten.
--
-- Applying it switches nothing on: the tools and the pages need MAP_DRAWING_ENABLED=1.
--
--   docker exec -i terraveler_postgres psql -v ON_ERROR_STOP=1 -1 -U terraveler -d terraveler \
--     < supabase/map_deliveries.sql
--
-- To undo: drop table public.map_pictures, public.map_deliveries; and the three functions below.

do $$ begin
  if to_regclass('public.contributors') is null then
    raise exception 'map_deliveries.sql requires governance_schema.sql to be applied first';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'terraveler_service') then
    raise exception 'map_deliveries.sql requires the role terraveler_service';
  end if;
end $$;

create table if not exists public.map_deliveries (
  id bigint generated always as identity primary key,
  contributor_id bigint not null references public.contributors(id),
  world text not null check (length(world) <= 60 and world ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text not null check (length(title) between 1 and 300),
  kind text not null check (kind in ('sample', 'whole')),
  -- A world several people draw: nobody owns its name here.
  shared boolean not null default false,
  repo text not null check (length(repo) <= 300 and repo ~ '^https://(github\.com|gitlab\.com|codeberg\.org)/'),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  folder text not null default '' check (length(folder) <= 300),
  manifest jsonb not null check (jsonb_typeof(manifest) = 'object' and length(manifest::text) <= 400000),
  files jsonb not null check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) between 1 and 41),
  status text not null default 'waiting' check (status in ('waiting', 'replaced', 'changes', 'accepted', 'rejected')),
  answers jsonb not null default '[]'::jsonb check (jsonb_typeof(answers) = 'array'),
  reason text not null default '' check (length(reason) <= 2000),
  created_at timestamptz not null default clock_timestamp(),
  decided_at timestamptz,
  constraint map_deliveries_decided check ((status in ('waiting', 'replaced')) = (decided_at is null)),
  constraint map_deliveries_once unique (contributor_id, repo, commit_sha, folder, kind)
);
create index if not exists map_deliveries_world on public.map_deliveries (world, id desc);
create index if not exists map_deliveries_waiting on public.map_deliveries (id) where status = 'waiting';

-- The copies of accepted maps. A picture arrives in parts, because one request has a size limit.
create table if not exists public.map_pictures (
  delivery_id bigint not null references public.map_deliveries(id),
  path text not null check (length(path) <= 300),
  part int not null check (part between 0 and 3),
  bytes bytea not null check (length(bytes) between 1 and 600000),
  primary key (delivery_id, path, part)
);

alter table public.map_deliveries enable row level security;
alter table public.map_pictures enable row level security;
revoke all on public.map_deliveries, public.map_pictures from public, terraveler_service;
grant select on public.map_deliveries, public.map_pictures to terraveler_service;
drop policy if exists map_deliveries_service_read on public.map_deliveries;
create policy map_deliveries_service_read on public.map_deliveries for select to terraveler_service using (true);
drop policy if exists map_pictures_service_read on public.map_pictures;
create policy map_pictures_service_read on public.map_pictures for select to terraveler_service using (true);

-- An author sends a map. The refusals are words the app turns into sentences (lib/mapDeliveries.ts).
create or replace function public.submit_map_delivery(
  p_contributor_id bigint, p_world text, p_title text, p_kind text, p_shared boolean,
  p_repo text, p_commit text, p_folder text, p_manifest jsonb, p_files jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_id bigint; v_status text; v_gone bigint[];
begin
  -- One at a time for a world, and one at a time for an author: both rules below count rows.
  perform pg_advisory_xact_lock(hashtext('map_author:' || p_contributor_id));
  perform pg_advisory_xact_lock(hashtext('map_world:' || p_world));
  if not exists (select 1 from contributors where id = p_contributor_id and status = 'active') then
    return jsonb_build_object('error', 'inactive');
  end if;
  select id, status into v_id, v_status from map_deliveries
    where contributor_id = p_contributor_id and repo = p_repo and commit_sha = p_commit and folder = p_folder and kind = p_kind;
  if found then return jsonb_build_object('id', v_id, 'status', v_status, 'already', true); end if;

  if not p_shared then
    -- Somebody else is drawing it. An accepted map keeps its name. Work in progress keeps it for a while: 60 days after
    -- suggestions, 180 after an accepted first stop. A rejected author holds nothing, or nobody could ever draw it.
    if exists (select 1 from map_deliveries m where m.world = p_world and m.contributor_id <> p_contributor_id
        and (m.status = 'waiting' or (m.status = 'accepted' and m.kind = 'whole')
          or (m.status = 'changes' and m.decided_at > clock_timestamp() - interval '60 days')
          or (m.status = 'accepted' and m.decided_at > clock_timestamp() - interval '180 days'))
        and (m.status = 'accepted' and m.kind = 'whole' or not exists (select 1 from map_deliveries r
          where r.world = p_world and r.contributor_id = m.contributor_id and r.status = 'rejected'))) then
      return jsonb_build_object('error', 'taken');
    end if;
    if exists (select 1 from map_deliveries where world = p_world and contributor_id = p_contributor_id and status = 'rejected') then
      return jsonb_build_object('error', 'rejected_before');
    end if;
    if p_kind = 'whole' and not exists (select 1 from map_deliveries where world = p_world and contributor_id = p_contributor_id and status = 'accepted') then
      return jsonb_build_object('error', 'first_stop_first');
    end if;
  end if;
  if (select count(*) from map_deliveries where contributor_id = p_contributor_id and status = 'waiting' and world <> p_world) >= 2 then
    return jsonb_build_object('error', 'too_many_waiting');
  end if;

  -- The row first, then its pictures: if the editor accepts it at this very moment, it is no longer waiting and keeps them.
  with gone as (update map_deliveries set status = 'replaced'
    where world = p_world and contributor_id = p_contributor_id and status = 'waiting' returning id)
  select array_agg(id) into v_gone from gone;
  delete from map_pictures where delivery_id = any(v_gone);
  insert into map_deliveries (contributor_id, world, title, kind, shared, repo, commit_sha, folder, manifest, files)
    values (p_contributor_id, p_world, p_title, p_kind, p_shared, p_repo, p_commit, p_folder, p_manifest, p_files)
    returning id into v_id;
  return jsonb_build_object('id', v_id, 'status', 'waiting');
end $$;

-- One part of one picture, kept just before its map is accepted.
create or replace function public.keep_map_picture(p_id bigint, p_path text, p_part int, p_base64 text) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  perform 1 from map_deliveries where id = p_id and status = 'waiting' and kind = 'whole'
    and files @> jsonb_build_array(jsonb_build_object('path', p_path)) for share;
  if not found then return jsonb_build_object('error', 'not_expected'); end if;
  insert into map_pictures (delivery_id, path, part, bytes) values (p_id, p_path, p_part, decode(p_base64, 'base64'))
    on conflict (delivery_id, path, part) do update set bytes = excluded.bytes;
  return jsonb_build_object('ok', true);
end $$;

-- The Editor-in-chief's answer. Once, and for good.
create or replace function public.decide_map_delivery(p_id bigint, p_verdict text, p_answers jsonb, p_reason text) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare d map_deliveries%rowtype;
begin
  if p_verdict is null or p_verdict not in ('accepted', 'changes', 'rejected') then return jsonb_build_object('error', 'verdict'); end if;
  select * into d from map_deliveries where id = p_id for update;
  if not found then return jsonb_build_object('error', 'unknown'); end if;
  if d.status <> 'waiting' then return jsonb_build_object('error', 'closed', 'status', d.status); end if;
  if p_verdict = 'accepted' and d.kind = 'whole' and exists (
    select 1 from jsonb_array_elements(d.files) f
    where f->>'sha256' is distinct from (
      select encode(sha256(string_agg(p.bytes, ''::bytea order by p.part)), 'hex') from map_pictures p
      where p.delivery_id = d.id and p.path = f->>'path')
  ) then return jsonb_build_object('error', 'pictures_missing'); end if;
  update map_deliveries set status = p_verdict, answers = coalesce(p_answers, '[]'::jsonb), reason = coalesce(p_reason, ''),
    decided_at = clock_timestamp() where id = p_id;
  if p_verdict <> 'accepted' then delete from map_pictures where delivery_id = p_id; end if;
  return jsonb_build_object('id', p_id, 'status', p_verdict);
end $$;

do $$ declare f text; r text; begin
  foreach f in array array['submit_map_delivery(bigint,text,text,text,boolean,text,text,text,jsonb,jsonb)',
      'keep_map_picture(bigint,text,integer,text)', 'decide_map_delivery(bigint,text,jsonb,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to terraveler_service', f);
    foreach r in array array['anon', 'authenticated', 'terraveler_anon', 'terraveler_editorial_worker'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on function public.%s from %I', f, r);
        execute format('revoke all on public.map_deliveries, public.map_pictures from %I', r);
      end if;
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';
