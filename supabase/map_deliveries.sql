-- Maps of imaginary worlds sent by their authors (docs/DRAW_A_MAP.md), and the Editor-in-chief's answer to each.
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- A delivery is one commit of a public repository, already checked by lib/mapDelivery.ts. Here are kept its JSON file and
-- the SHA-256 of every picture; the pictures stay with their author until the map is accepted. Accepting a whole map
-- requires the pictures themselves, byte for byte the ones that were looked at, so an author who deletes a repository
-- takes nothing away from the readers. What was decided is never rewritten.
--
-- A world several people draw lives in our own repository (docs/WORLDS_REPOSITORY.md). There a delivery is a pull
-- request, or a change found on main, known by the git tree of the world's folder: the same tree is the same map, whoever
-- merged it and when. What readers see is the last row of world_versions, and only an accepted map can become one.
--
-- Applying it switches nothing on: the tools and the pages need MAP_DRAWING_ENABLED=1, the repository needs its key.
--
--   docker exec -i terraveler_postgres psql -v ON_ERROR_STOP=1 -1 -U terraveler -d terraveler \
--     < supabase/map_deliveries.sql
--
-- To undo: drop table public.world_state, public.world_versions, public.map_pictures, public.map_deliveries; and the functions below.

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
  contributor_id bigint references public.contributors(id),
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
  -- Only for a world in our repository. pull is null for a change found on main.
  pull int,
  pull_author text check (length(pull_author) <= 100),
  base_sha text check (base_sha ~ '^[0-9a-f]{40}$'),
  head_sha text check (head_sha ~ '^[0-9a-f]{40}$'),
  tree_sha text check (tree_sha ~ '^[0-9a-f]{40}$'),
  -- When the editor opened it, and the last version of the same proposal the editor had opened before.
  seen_at timestamptz,
  looked_id bigint references public.map_deliveries(id),
  -- When the painter could read the answer on GitHub. Until then it is sent again at each reading.
  told_at timestamptz,
  constraint map_deliveries_from check ((contributor_id is null) = (tree_sha is not null)),
  constraint map_deliveries_decided check ((status in ('waiting', 'replaced')) = (decided_at is null)),
  constraint map_deliveries_once unique (contributor_id, repo, commit_sha, folder, kind)
);
create index if not exists map_deliveries_world on public.map_deliveries (world, id desc);
create index if not exists map_deliveries_waiting on public.map_deliveries (id) where status = 'waiting';
create unique index if not exists map_deliveries_tree on public.map_deliveries (world, coalesce(pull, 0), tree_sha)
  where tree_sha is not null and status <> 'replaced';

-- A map from its author's own repository that the editor took off the site. What was decided about it stays on record.
alter table public.map_deliveries add column if not exists withdrawn_at timestamptz;

-- The copies of accepted maps, each picture once however many versions show it. It arrives in parts, because one request
-- has a size limit, and is never changed once it is whole.
create table if not exists public.map_pictures (
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  part int not null check (part between 0 and 3),
  bytes bytea not null check (length(bytes) between 1 and 600000),
  primary key (sha256, part)
);

-- What readers see of a world: its last row. Going back to an earlier map adds a row, and nothing is erased.
create table if not exists public.world_versions (
  id bigint generated always as identity primary key,
  world text not null,
  delivery_id bigint not null references public.map_deliveries(id),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}$'),
  published_at timestamptz not null default clock_timestamp()
);
create index if not exists world_versions_world on public.world_versions (world, id desc);

-- What the last reading of the repository found, for the Desk.
create table if not exists public.world_state (
  world text primary key,
  main_sha text,
  notes jsonb not null default '[]'::jsonb check (jsonb_typeof(notes) = 'array'),
  checked_at timestamptz not null default clock_timestamp(),
  -- One reader of the repository at a time. dirty: a signal arrived meanwhile, so read once more.
  lease_token text,
  lease_until timestamptz,
  dirty boolean not null default false
);

do $$ declare t text; begin
  foreach t in array array['map_deliveries', 'map_pictures', 'world_versions', 'world_state'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, terraveler_service', t);
    execute format('grant select on public.%I to terraveler_service', t);
    execute format('drop policy if exists %I on public.%I', t || '_service_read', t);
    execute format('create policy %I on public.%I for select to terraveler_service using (true)', t || '_service_read', t);
  end loop;
end $$;

-- Whether a picture is kept whole.
create or replace function public.map_picture_held(p_sha256 text) returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select coalesce((select encode(sha256(string_agg(bytes, ''::bytea order by part)), 'hex') from map_pictures where sha256 = p_sha256) = p_sha256, false)
$$;

-- An author sends a map. The refusals are words the app turns into sentences (lib/mapDeliveries.ts).
create or replace function public.submit_map_delivery(
  p_contributor_id bigint, p_world text, p_title text, p_kind text, p_shared boolean,
  p_repo text, p_commit text, p_folder text, p_manifest jsonb, p_files jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_id bigint; v_status text;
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

  update map_deliveries set status = 'replaced' where world = p_world and contributor_id = p_contributor_id and status = 'waiting';
  insert into map_deliveries (contributor_id, world, title, kind, shared, repo, commit_sha, folder, manifest, files)
    values (p_contributor_id, p_world, p_title, p_kind, p_shared, p_repo, p_commit, p_folder, p_manifest, p_files)
    returning id into v_id;
  return jsonb_build_object('id', v_id, 'status', 'waiting');
end $$;

-- A map found in our repository: a pull request as it would be once merged, or main itself (p_pull null).
create or replace function public.submit_world_delivery(
  p_world text, p_title text, p_repo text, p_commit text, p_manifest jsonb, p_files jsonb,
  p_pull int, p_author text, p_base text, p_head text, p_tree text
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_id bigint; v_status text; v_looked bigint;
begin
  perform pg_advisory_xact_lock(hashtext('map_world:' || p_world));
  select id, status into v_id, v_status from map_deliveries
    where world = p_world and coalesce(pull, 0) = coalesce(p_pull, 0) and tree_sha = p_tree and status <> 'replaced';
  -- Any other version of this proposal is out of date.
  update map_deliveries set status = 'replaced'
    where world = p_world and tree_sha is not null and coalesce(pull, 0) = coalesce(p_pull, 0) and status = 'waiting' and id is distinct from v_id;
  if v_id is not null then
    -- The same map on a newer commit: nothing to look at again.
    update map_deliveries set commit_sha = p_commit, base_sha = p_base, head_sha = p_head where id = v_id and status = 'waiting';
    return jsonb_build_object('id', v_id, 'status', v_status, 'already', true);
  end if;
  select max(id) into v_looked from map_deliveries
    where world = p_world and tree_sha is not null and pull = p_pull and (seen_at is not null or decided_at is not null);
  insert into map_deliveries (world, title, kind, shared, repo, commit_sha, folder, manifest, files, pull, pull_author, base_sha, head_sha, tree_sha, looked_id)
    values (p_world, p_title, 'whole', true, p_repo, p_commit, p_world, p_manifest, p_files, p_pull, p_author, p_base, p_head, p_tree, v_looked)
    returning id into v_id;
  return jsonb_build_object('id', v_id, 'status', 'waiting');
end $$;

-- A proposal that is no longer there: closed by its author, or main went back to what readers see (p_pull null).
create or replace function public.close_world_delivery(p_world text, p_pull int) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare n int;
begin
  update map_deliveries set status = 'replaced'
    where world = p_world and tree_sha is not null and coalesce(pull, 0) = coalesce(p_pull, 0) and status = 'waiting';
  get diagnostics n = row_count;
  return jsonb_build_object('closed', n);
end $$;

create or replace function public.see_map_delivery(p_id bigint) returns void
language sql security definer
set search_path = pg_catalog, public, pg_temp
as $$ update map_deliveries set seen_at = clock_timestamp() where id = p_id and seen_at is null $$;

create or replace function public.told_map_delivery(p_id bigint) returns void
language sql security definer
set search_path = pg_catalog, public, pg_temp
as $$ update map_deliveries set told_at = clock_timestamp() where id = p_id and status in ('changes', 'rejected') $$;

-- Puts an accepted map before the readers. Nothing else can.
create or replace function public.publish_world_version(p_world text, p_delivery bigint, p_commit text) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_id bigint; v_last bigint;
begin
  perform pg_advisory_xact_lock(hashtext('map_world:' || p_world));
  if not exists (select 1 from map_deliveries where id = p_delivery and world = p_world and status = 'accepted' and tree_sha is not null) then
    return jsonb_build_object('error', 'not_accepted');
  end if;
  select delivery_id into v_last from world_versions where world = p_world order by id desc limit 1;
  if v_last = p_delivery then return jsonb_build_object('already', true); end if;
  insert into world_versions (world, delivery_id, commit_sha) values (p_world, p_delivery, p_commit) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.note_world_state(p_world text, p_main text, p_notes jsonb) returns void
language sql security definer
set search_path = pg_catalog, public, pg_temp
as $$
  insert into world_state (world, main_sha, notes) values (p_world, p_main, p_notes)
    on conflict (world) do update set main_sha = coalesce(excluded.main_sha, world_state.main_sha), notes = excluded.notes, checked_at = clock_timestamp()
$$;

-- Takes the world for a while. Somebody else has it: false, and if p_mark they will read again when they finish.
create or replace function public.lease_world(p_world text, p_token text, p_seconds int, p_mark boolean) returns boolean
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into world_state (world) values (p_world) on conflict (world) do nothing;
  update world_state set lease_token = p_token, lease_until = clock_timestamp() + make_interval(secs => least(p_seconds, 300)), dirty = false
    where world = p_world and (lease_until is null or lease_until < clock_timestamp());
  if found then return true; end if;
  if p_mark then update world_state set dirty = true where world = p_world; end if;
  return false;
end $$;

-- Gives it back, and says whether a signal arrived meanwhile.
create or replace function public.release_world(p_world text, p_token text) returns boolean
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_dirty boolean;
begin
  select dirty into v_dirty from world_state where world = p_world and lease_token = p_token for update;
  if not found then return false; end if;
  update world_state set lease_token = null, lease_until = null, dirty = false where world = p_world;
  return v_dirty;
end $$;

-- A picture for the readers: only if a version that was put before them shows it.
create or replace function public.world_picture(p_sha256 text) returns text
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select translate(encode(string_agg(bytes, ''::bytea order by part), 'base64'), E'\n', '') from map_pictures where sha256 = p_sha256
    and (exists (select 1 from world_versions v join map_deliveries d on d.id = v.delivery_id
        where d.files @> jsonb_build_array(jsonb_build_object('sha256', p_sha256)))
      -- A map from its author's own repository is read as soon as it is accepted whole.
      or exists (select 1 from map_deliveries d where d.tree_sha is null and d.kind = 'whole' and d.status = 'accepted' and d.withdrawn_at is null
        and d.files @> jsonb_build_array(jsonb_build_object('sha256', p_sha256))))
$$;

-- One part of one picture, kept just before its map is accepted. A picture already whole is left as it is.
create or replace function public.keep_map_picture(p_id bigint, p_path text, p_part int, p_base64 text) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare v_sha text;
begin
  select f->>'sha256' into v_sha from map_deliveries d, jsonb_array_elements(d.files) f
    where d.id = p_id and d.status = 'waiting' and d.kind = 'whole' and f->>'path' = p_path limit 1;
  if v_sha is null then return jsonb_build_object('error', 'not_expected'); end if;
  perform pg_advisory_xact_lock(hashtext('map_picture:' || v_sha));
  if map_picture_held(v_sha) then return jsonb_build_object('ok', true, 'held', true); end if;
  insert into map_pictures (sha256, part, bytes) values (v_sha, p_part, decode(p_base64, 'base64'))
    on conflict (sha256, part) do update set bytes = excluded.bytes;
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
    select 1 from jsonb_array_elements(d.files) f where not map_picture_held(f->>'sha256')
  ) then return jsonb_build_object('error', 'pictures_missing'); end if;
  update map_deliveries set status = p_verdict, answers = coalesce(p_answers, '[]'::jsonb), reason = coalesce(p_reason, ''),
    decided_at = clock_timestamp() where id = p_id;
  return jsonb_build_object('id', p_id, 'status', p_verdict);
end $$;

-- Takes a world off the site, with every accepted version of it, or puts it back. Not for our repository's own worlds.
create or replace function public.withdraw_map(p_id bigint, p_off boolean) returns boolean
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  update map_deliveries m set withdrawn_at = case when p_off then clock_timestamp() end from map_deliveries d
    where d.id = p_id and d.tree_sha is null and d.kind = 'whole' and d.status = 'accepted'
      and m.world = d.world and m.tree_sha is null and m.kind = 'whole' and m.status = 'accepted';
  return found;
end $$;

do $$ declare f text; r text; begin
  foreach f in array array['submit_map_delivery(bigint,text,text,text,boolean,text,text,text,jsonb,jsonb)',
      'submit_world_delivery(text,text,text,text,jsonb,jsonb,integer,text,text,text,text)', 'close_world_delivery(text,integer)',
      'see_map_delivery(bigint)', 'told_map_delivery(bigint)', 'publish_world_version(text,bigint,text)', 'note_world_state(text,text,jsonb)', 'lease_world(text,text,integer,boolean)', 'release_world(text,text)', 'world_picture(text)',
      'map_picture_held(text)', 'keep_map_picture(bigint,text,integer,text)', 'decide_map_delivery(bigint,text,jsonb,text)', 'withdraw_map(bigint,boolean)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to terraveler_service', f);
    foreach r in array array['anon', 'authenticated', 'terraveler_anon', 'terraveler_editorial_worker'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on function public.%s from %I', f, r);
        execute format('revoke all on public.map_deliveries, public.map_pictures, public.world_versions, public.world_state from %I', r);
      end if;
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';
