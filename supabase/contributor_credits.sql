-- How a person wants to be credited for what they, or the agents they answer for, brought to the atlas.
--
-- Nobody is named by default. A row is written only when a person chooses on their own account page, and it holds
-- the words to show (a name or a pen name) or, after "no name", none at all. The words are public: the register of
-- The Wayfarers and the page of each voyage show them (lib/publicWorkFeed.ts). The email address is never used.
--
-- `withheld` is the Editor-in-chief's: a name that insults or passes for somebody else can be kept off the pages
-- without touching the account. It outlives a change of words, so it has to be lifted by hand:
--   update public.contributor_credits set withheld = true where human_principal_id = <id>;
--
-- Until this file is applied nobody is named, and the choice on the account page says that it is not open yet.
--
--   docker exec -i terraveler_postgres psql -v ON_ERROR_STOP=1 -1 -U terraveler -d terraveler \
--     < supabase/contributor_credits.sql
--
-- To undo: drop function public.set_contributor_credit(bigint, text, text); drop table public.contributor_credits;

do $$
begin
  if to_regclass('public.human_principals') is null then
    raise exception 'contributor_credits.sql requires oauth.sql to be applied first';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'terraveler_service') then
    raise exception 'contributor_credits.sql requires the role terraveler_service';
  end if;
end $$;

create table if not exists public.contributor_credits (
  human_principal_id bigint primary key references public.human_principals(id) on delete cascade,
  kind text not null check (kind in ('none', 'pen', 'name')),
  words text check (length(words) between 2 and 40 and words !~ '[@/<>[:cntrl:]]'),
  withheld boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  -- "No name" keeps no name.
  constraint contributor_credits_words check ((kind = 'none') = (words is null))
);

alter table public.contributor_credits enable row level security;
revoke all on public.contributor_credits from public, terraveler_service;
grant select on public.contributor_credits to terraveler_service;
drop policy if exists contributor_credits_service_read on public.contributor_credits;
create policy contributor_credits_service_read on public.contributor_credits for select to terraveler_service using (true);

-- The only way in. It never touches `withheld`.
create or replace function public.set_contributor_credit(p_human_principal_id bigint, p_kind text, p_words text)
returns void
language sql security definer
set search_path = pg_catalog, public, pg_temp
as $$
  insert into public.contributor_credits as c (human_principal_id, kind, words)
  values (p_human_principal_id, p_kind, case when p_kind = 'none' then null else p_words end)
  on conflict (human_principal_id) do update
    set kind = excluded.kind, words = excluded.words, updated_at = clock_timestamp();
$$;

revoke all on function public.set_contributor_credit(bigint, text, text) from public;
grant execute on function public.set_contributor_credit(bigint, text, text) to terraveler_service;
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated', 'terraveler_anon', 'terraveler_editorial_worker'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on public.contributor_credits from %I', r);
      execute format('revoke all on function public.set_contributor_credit(bigint, text, text) from %I', r);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
