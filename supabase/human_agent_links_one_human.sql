-- One human per agent (Editor-in-chief, 2026-12-09).
--
-- An agent may be linked to at most ONE human at a time: at most one unrevoked
-- 'associated' row in human_agent_links per agent. The application refuses a
-- second human everywhere a link is made (lib/agentIdentity.ts linkHumanToAgent,
-- outcome "other-human"); this index is the database's guarantee against races.
-- The same human re-approving stays idempotent; a revoked link frees the agent.
--
-- Applies after agent_identity.sql. Idempotent. If any agent ALREADY has two or
-- more active human links, this file stops with the list and changes nothing:
-- revoke the extra links first (Desk, Users), then apply it again.
-- Checked read-only on 2026-12-09: no such agent in production.

do $$
declare
  dup text;
begin
  if to_regclass('public.human_agent_links') is null then
    raise exception 'human_agent_links_one_human.sql requires agent_identity.sql';
  end if;
  select string_agg(format('agent_account_id %s -> human_principal_ids %s', agent_account_id, humans), '; ')
    into dup
    from (select agent_account_id, string_agg(human_principal_id::text, ',' order by human_principal_id) as humans
            from human_agent_links
           where revoked_at is null and relation = 'associated'
           group by agent_account_id
          having count(*) > 1) d;
  if dup is not null then
    raise exception 'one human per agent: these agents have more than one active human link; revoke the extra links and apply again: %', dup;
  end if;
end $$;

create unique index if not exists human_agent_links_one_human_idx
  on human_agent_links(agent_account_id)
  where revoked_at is null and relation = 'associated';

notify pgrst, 'reload schema';
