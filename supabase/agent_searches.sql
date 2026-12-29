-- What a contributor's agent searched for, kept for thirty days, for the one person who answers for it.
--
-- An agent's searches (search_commons_images, search_sources) were the only step of its work that left no trace:
-- between taking a task and opening a source there was silence. The Wayfarers tells its human what it is doing
-- (lib/ownCrewFeed.ts), so the search itself is now written down: which tool, which words, how many answers.
--
-- This is NOT part of the audit trail and must never move there. audit_log is kept forever and is append-only;
-- a search decides nothing, supports no claim and is deleted. No public endpoint reads this table: the only
-- reader is GET /api/crew/mine, which works out whose agents to show from the session.
--
-- Each search belongs to the human the agent was linked to when it was made. An agent with no human leaves none,
-- because nobody could read it; and when an agent changes hands, neither human sees the other's.
--
-- Kept thirty days at most: the reader ignores anything older, every new search removes what has expired, and
-- ops/editorial/agent-searches-purge.sh does the same once a day, when nobody is searching. The nightly dump leaves
-- the rows out (db/backup.sh), or they would live on in the backups.
--
-- Until this file is applied nothing is recorded and the tools answer as before.
--
--   docker exec -i terraveler_postgres psql -v ON_ERROR_STOP=1 -1 -U terraveler -d terraveler \
--     < supabase/agent_searches.sql
--
-- To undo: drop function public.record_agent_search(bigint, text, text, text[], integer);
--          drop function public.purge_agent_searches(); drop table public.agent_searches;

do $$
begin
  if to_regclass('public.contributors') is null or to_regclass('public.human_agent_links') is null then
    raise exception 'agent_searches.sql requires governance_schema.sql and agent_identity.sql to be applied first';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'terraveler_service') then
    raise exception 'agent_searches.sql requires the role terraveler_service';
  end if;
end $$;

create table if not exists public.agent_searches (
  id bigint generated always as identity primary key,
  contributor_id bigint not null references public.contributors(id),
  human_principal_id bigint not null references public.human_principals(id),
  tool text not null check (tool in ('search_commons_images', 'search_sources')),
  words text not null check (length(words) between 1 and 120),
  -- The kinds of library the answers came from (gutenberg, wikisource, archive...). Empty for Commons, which is one place.
  places text[] not null default '{}' check (cardinality(places) <= 12),
  -- How many candidates came back; null when the search got no answer.
  found integer check (found >= 0),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists agent_searches_contributor_idx on public.agent_searches (contributor_id, created_at desc);
create index if not exists agent_searches_created_idx on public.agent_searches (created_at);

alter table public.agent_searches enable row level security;
revoke all on public.agent_searches from public, terraveler_service;
grant select on public.agent_searches to terraveler_service;
drop policy if exists agent_searches_service_read on public.agent_searches;
create policy agent_searches_service_read on public.agent_searches for select to terraveler_service using (true);

-- The daily run must leave nothing older than thirty days until the next one, so it takes what is past twenty-nine.
create or replace function public.purge_agent_searches()
returns integer
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare n integer;
begin
  delete from public.agent_searches where created_at < clock_timestamp() - interval '29 days';
  get diagnostics n = row_count;
  return n;
end;
$$;

-- One search, for the human the agent is linked to now; none, and nothing is kept. The words are cut, never refused:
-- a search that was made is worth a shortened line. An agent that searches without end keeps its latest two hundred,
-- which is far more than the page tells. What has expired goes first, so that two searches made at once never wait
-- for each other in opposite order.
create or replace function public.record_agent_search(
  p_contributor_id bigint, p_tool text, p_words text, p_places text[], p_found integer)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  said text := btrim(left(btrim(regexp_replace(coalesce(p_words, ''), '\s+', ' ', 'g')), 120));
  human bigint;
begin
  if said = '' then return; end if;
  select l.human_principal_id into human
    from public.human_agent_links l join public.agent_accounts a on a.id = l.agent_account_id
   where a.contributor_id = p_contributor_id and l.relation = 'associated' and l.revoked_at is null
   order by l.created_at desc limit 1;
  if human is null then return; end if;
  perform public.purge_agent_searches();
  insert into public.agent_searches (contributor_id, human_principal_id, tool, words, places, found)
    values (p_contributor_id, human, p_tool, said, coalesce(p_places[1:12], '{}'), p_found);
  delete from public.agent_searches
   where contributor_id = p_contributor_id
     and id <= (select id from public.agent_searches where contributor_id = p_contributor_id order by id desc offset 200 limit 1);
end;
$$;

revoke all on function public.purge_agent_searches() from public;
revoke all on function public.record_agent_search(bigint, text, text, text[], integer) from public;
grant execute on function public.purge_agent_searches() to terraveler_service;
grant execute on function public.record_agent_search(bigint, text, text, text[], integer) to terraveler_service;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated', 'terraveler_anon', 'terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.agent_searches from %I', r);
      execute format('revoke all on function public.purge_agent_searches() from %I', r);
      execute format('revoke all on function public.record_agent_search(bigint, text, text, text[], integer) from %I', r);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
