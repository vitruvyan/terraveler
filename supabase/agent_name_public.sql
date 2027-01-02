-- Whether the name a person typed for their agent may be shown to readers.
--
-- Until 2 January 2027 the page that connects an agent did not say that the name would be public, so those names stay
-- on their owners' pages and readers see "An agent" (lib/agentPublicName.ts). The page now says it, next to the field,
-- and the agents created there from then on carry name_public = true (app/api/oauth/approve/route.ts). Nothing here
-- changes an agent that exists already.
--
-- The Editor-in-chief can take a name off the pages without touching the agent:
--   update public.agent_accounts set name_public = false where public_id = '<agent id>';
--
-- Until this file is applied every typed name stays private, whatever the code says.
--
--   docker exec -i terraveler_postgres psql -v ON_ERROR_STOP=1 -1 -U terraveler -d terraveler \
--     < supabase/agent_name_public.sql
--
-- To undo: alter table public.agent_accounts drop column name_public;

do $$
begin
  if to_regclass('public.agent_accounts') is null then
    raise exception 'agent_name_public.sql requires agent_identity.sql to be applied first';
  end if;
end $$;

alter table public.agent_accounts add column if not exists name_public boolean not null default false;
comment on column public.agent_accounts.name_public is
  'The person who typed display_name was told that readers would see it. False for every older agent.';

notify pgrst, 'reload schema';
