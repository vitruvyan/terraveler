-- RFC 8628 device authorization grant: a headless agent is linked to a human.
--
-- A headless agent self-enrols with client_credentials and stays unlinked, so
-- its rank (which is per human) never leaves cabin-boy. The device flow lets it
-- ask a human to approve it at https://www.terraveler.com/link: the agent
-- shows a short user code, the signed-in human enters it and approves, and the
-- agent's next poll receives tokens on a connection already linked to that
-- human (linkHumanToAgent, the same function the browser approval calls).
--
-- The same table carries one-step linking for an agent that is ALREADY connected
-- (MCP tool link_to_human): kind 'agent-link', bound to the calling agent's own
-- account. Approving it links exactly that agent to the signed-in human
-- (linkHumanToAgent) and touches no connection; it is never exchanged for tokens.
--
-- Until this file is applied the feature is inert: the endpoints answer 503
-- "not enabled" and everything else is untouched.
--
-- Prerequisites: oauth.sql, agent_identity.sql, oauth_atomic.sql and
-- mcp_external_beta_hardening.sql (rate limits) are already applied.
--
--   docker exec -i terraveler_postgres psql -v ON_ERROR_STOP=1 -1 -U terraveler -d terraveler \
--     < supabase/oauth_device.sql

do $$
begin
  if to_regclass('public.oauth_clients') is null
     or to_regclass('public.agent_connections') is null
     or to_regclass('public.human_principals') is null
     or to_regclass('public.agent_accounts') is null then
    raise exception 'oauth_device.sql requires oauth.sql and agent_identity.sql to be applied first';
  end if;
end $$;

-- Only SHA-256 hashes of the two codes are stored: a table of live codes is a
-- table worth stealing.
create table if not exists oauth_device_grants (
  id                 bigint generated always as identity primary key,
  device_code_hash   text not null unique,
  user_code_hash     text not null unique,
  client_id          text not null references oauth_clients(client_id),
  scopes             text[] not null,
  status             text not null default 'pending'
                       check (status in ('pending', 'approved', 'denied', 'consumed')),
  interval_s         integer not null default 5 check (interval_s >= 1),
  last_polled_at     timestamptz,
  human_principal_id bigint references human_principals(id),
  connection_id      bigint references agent_connections(id),
  created_at         timestamptz not null default now(),
  expires_at         timestamptz not null,
  decided_at         timestamptz,
  consumed_at        timestamptz
);

comment on table oauth_device_grants is
  'RFC 8628 device grants, hashed, ten minutes long, single use. A grant is '
  'exchanged for tokens exactly once (device_grant_poll); consumed_at is set '
  'rather than the row deleted so a replayed device_code is detectable.';

-- 'device': RFC 8628, a headless client polls for tokens. 'agent-link': an already
-- connected agent asks its human to link it; no tokens, no connection.
alter table oauth_device_grants add column if not exists kind text not null default 'device';
alter table oauth_device_grants add column if not exists agent_account_id bigint references agent_accounts(id);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'oauth_device_grants_kind_check') then
    alter table oauth_device_grants add constraint oauth_device_grants_kind_check check (
      (kind = 'device' and agent_account_id is null) or (kind = 'agent-link' and agent_account_id is not null));
  end if;
end $$;

create index if not exists oauth_device_grants_expiry_idx
  on oauth_device_grants (expires_at) where status <> 'consumed';

-- The human's decision. One statement: exactly one decision can win a pending,
-- unexpired grant. An approval carries the human; the connection is attached
-- afterwards (device_grant_attach) once the link has been made.
create or replace function device_grant_decide(
  p_user_code_hash text, p_human_principal_id bigint, p_approve boolean
) returns table (id bigint, client_id text, scopes text[])
language sql volatile as $$
  update oauth_device_grants g
     set status = case when p_approve then 'approved' else 'denied' end,
         human_principal_id = case when p_approve then p_human_principal_id else null end,
         decided_at = now()
   where g.user_code_hash = p_user_code_hash
     and g.status = 'pending'
     and g.expires_at > now()
  returning g.id, g.client_id, g.scopes;
$$;

comment on function device_grant_decide(text, bigint, boolean) is
  'Approve or deny a pending, unexpired device grant, or return nothing. Exactly '
  'one concurrent caller can win.';

-- The connection the approval created, attached only to the approval it belongs to.
create or replace function device_grant_attach(
  p_id bigint, p_human_principal_id bigint, p_connection_id bigint
) returns boolean
language sql volatile as $$
  with u as (
    update oauth_device_grants g
       set connection_id = p_connection_id
     where g.id = p_id
       and g.status = 'approved'
       and g.expires_at > now()
       and g.human_principal_id = p_human_principal_id
       and g.connection_id is null
       and g.kind = 'device'
    returning 1)
  select exists (select 1 from u);
$$;

-- An approved agent-link grant, once the human is linked: consumed, by the human who approved it, while it lives.
create or replace function device_grant_complete_link(p_id bigint, p_human_principal_id bigint)
returns bigint
language sql volatile as $$
  update oauth_device_grants g
     set status = 'consumed', consumed_at = now()
   where g.id = p_id
     and g.kind = 'agent-link'
     and g.status = 'approved'
     and g.expires_at > now()
     and g.human_principal_id = p_human_principal_id
  returning g.agent_account_id;
$$;

-- One poll, one transaction. The row lock serialises concurrent polls, so the
-- interval is enforced and the approved -> consumed transition happens for
-- exactly one caller: a device_code is exchanged once.
--
-- outcome: invalid (unknown, another client's, or already exchanged) | expired |
--          slow_down | pending | denied | granted
create or replace function device_grant_poll(p_device_code_hash text, p_client_id text)
returns table (outcome text, connection_id bigint, scopes text[], interval_s integer)
language plpgsql volatile as $$
declare g oauth_device_grants%rowtype; revoked timestamptz; next_interval integer;
begin
  select * into g from oauth_device_grants d
   where d.device_code_hash = p_device_code_hash and d.client_id = p_client_id and d.kind = 'device'
   for update;
  if not found or g.status = 'consumed' then
    return query select 'invalid'::text, null::bigint, null::text[], null::integer; return;
  end if;
  if g.expires_at <= now() then
    return query select 'expired'::text, null::bigint, null::text[], g.interval_s; return;
  end if;
  if g.last_polled_at is not null
     and now() - g.last_polled_at < make_interval(secs => g.interval_s) then
    -- Polling faster than the interval: RFC 8628 3.5, add five seconds.
    next_interval := g.interval_s + 5;
    update oauth_device_grants d set interval_s = next_interval, last_polled_at = now() where d.id = g.id;
    return query select 'slow_down'::text, null::bigint, null::text[], next_interval; return;
  end if;
  update oauth_device_grants d set last_polled_at = now() where d.id = g.id;
  if g.status = 'denied' then
    return query select 'denied'::text, null::bigint, null::text[], g.interval_s; return;
  end if;
  if g.status = 'approved' and g.connection_id is not null then
    select c.revoked_at into revoked from agent_connections c where c.id = g.connection_id;
    if revoked is not null then
      return query select 'denied'::text, null::bigint, null::text[], g.interval_s; return;
    end if;
    update oauth_device_grants d set status = 'consumed', consumed_at = now() where d.id = g.id;
    return query select 'granted'::text, g.connection_id, g.scopes, g.interval_s; return;
  end if;
  return query select 'pending'::text, null::bigint, null::text[], g.interval_s;
end;
$$;

comment on function device_grant_poll(text, text) is
  'The token endpoint''s device_code step as one atomic transaction: enforces '
  'the polling interval, reports pending/denied/expired, and consumes an '
  'approved grant for exactly one caller.';

revoke all on oauth_device_grants from public;
revoke execute on function device_grant_decide(text, bigint, boolean) from public;
revoke execute on function device_grant_attach(bigint, bigint, bigint) from public;
revoke execute on function device_grant_poll(text, text) from public;
revoke execute on function device_grant_complete_link(bigint, bigint) from public;
grant select, insert, update, delete on oauth_device_grants to terraveler_service;
grant usage, select on sequence oauth_device_grants_id_seq to terraveler_service;
grant execute on function device_grant_decide(text, bigint, boolean) to terraveler_service;
grant execute on function device_grant_attach(bigint, bigint, bigint) to terraveler_service;
grant execute on function device_grant_poll(text, text) to terraveler_service;
grant execute on function device_grant_complete_link(bigint, bigint) to terraveler_service;

-- PostgREST must see the new columns and function before the app that uses them is deployed.
notify pgrst, 'reload schema';
