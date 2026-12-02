-- Clean-up of test credentials, for the single-address, sign-in-from-the-first-request MCP server.
-- The OPERATOR runs this by hand, as the database owner, against the canonical VPS PostgreSQL.
-- Nothing in the repository runs it.
--
--   Review first (default: the changes are made, printed, then ROLLED BACK):
--     psql "$DATABASE_URL" -f ops/editorial/cleanup-test-credentials.sql
--   Apply (the same script, committed; ONLY the exact value 1 commits, anything else is a dry run):
--     psql "$DATABASE_URL" -v apply=1 -f ops/editorial/cleanup-test-credentials.sql
--
-- Add handles the operator wants protected beyond the defaults (comma-separated):
--     psql ... -v extra_protected="'some-handle','other-handle'"
--
-- Why. There are no real external contributors yet; every API key and every OAuth connection so far is
-- test traffic. The new server accepts bearer tokens only, so the old keys are dead weight and the old
-- connections should not carry over into it.
--
-- What it changes (and nothing else):
--   1. contributors.api_key_hash       -> NULL        (the retired personal-key lane)
--   2. agent_connections.revoked_at    -> now()       (OAuth connections that are still live)
--   3. oauth_tokens.revoked_at         -> now()       (every live token of those connections, and of any connection
--                                                      already revoked)
--
-- What it NEVER touches: the internal crew. The protected set is, by rule:
--   * every handle in lib/internalAgents.ts DEFAULT_INTERNAL_HANDLES  (terraveler-pipeline, terraveler-reviewer),
--   * contributor 82 'terraveler-reviewer' by id,
--   * every contributor registered in editorial_crew_reviewers (active or not),
--   * any handle passed in :extra_protected (set it if INTERNAL_AGENT_HANDLES names more),
--   * anything whose handle folds to the reserved 'teraveler*' family (lib/internalAgents.ts isReservedHandle).
-- A connection is protected when its contributor OR its agent account's contributor is in that set.
--
-- Idempotent: a second run finds nothing left to change. Targets are explicit rules, listed below, and
-- the dry-run section prints exactly which rows they select before anything is written.

\set ON_ERROR_STOP on
\if :{?extra_protected}
\else
  \set extra_protected '''__none__'''
\endif
-- Commit only when apply is EXACTLY 1. A defined-but-other value (apply=0, apply=true, apply=) is a dry run, and an
-- undefined one is too: psql's "\if :{?apply}" would commit for any defined value, which is what this replaces.
\if :{?apply}
\else
  \set apply 0
\endif
select (:'apply' = '1') as apply_ok \gset

-- ---------------------------------------------------------------------------------------------
-- 0. The protected set.
-- ---------------------------------------------------------------------------------------------
begin;

create temp table protected_contributors on commit drop as
select c.id, c.handle
  from public.contributors c
 where c.id = 82
    or c.handle in ('terraveler-pipeline', 'terraveler-reviewer')
    or c.handle in (:extra_protected)
    or regexp_replace(
         regexp_replace(
           translate(lower(c.handle), '0!|13', 'ollle'), '[^a-z]', '', 'g'),
         '(.)\1+', '\1', 'g') like 'teraveler%'
union
select c.id, c.handle
  from public.contributors c
  join public.editorial_crew_reviewers r on r.contributor_id = c.id;

\echo
\echo '== PROTECTED (never touched) =='
select id, handle from protected_contributors order by id;

-- ---------------------------------------------------------------------------------------------
-- 1. Dry-run: what the rules select.
-- ---------------------------------------------------------------------------------------------
\echo
\echo '== contributors with an api_key_hash that WILL be cleared =='
select c.id, c.handle, c.rank, c.status
  from public.contributors c
 where c.api_key_hash is not null
   and c.id not in (select id from protected_contributors)
 order by c.id;

\echo
\echo '== live OAuth connections that WILL be revoked =='
select k.id as connection_id, k.client_id, k.agent_label, k.created_at, k.last_used_at,
       coalesce(k.contributor_id, a.contributor_id) as contributor_id
  from public.agent_connections k
  left join public.agent_accounts a on a.id = k.agent_account_id
 where k.revoked_at is null
   and coalesce(k.contributor_id, -1) not in (select id from protected_contributors)
   and coalesce(a.contributor_id, -1) not in (select id from protected_contributors)
 order by k.id;

\echo
\echo '== live connections KEPT because they belong to the crew =='
select k.id as connection_id, k.client_id, coalesce(k.contributor_id, a.contributor_id) as contributor_id
  from public.agent_connections k
  left join public.agent_accounts a on a.id = k.agent_account_id
 where k.revoked_at is null
   and (coalesce(k.contributor_id, -1) in (select id from protected_contributors)
        or coalesce(a.contributor_id, -1) in (select id from protected_contributors))
 order by k.id;

-- ---------------------------------------------------------------------------------------------
-- 2. The changes (inside this transaction; rolled back unless -v apply=1).
-- ---------------------------------------------------------------------------------------------
create temp table cleanup_connections on commit drop as
select k.id
  from public.agent_connections k
  left join public.agent_accounts a on a.id = k.agent_account_id
 where k.revoked_at is null
   and coalesce(k.contributor_id, -1) not in (select id from protected_contributors)
   and coalesce(a.contributor_id, -1) not in (select id from protected_contributors);

\echo
\echo '== CHANGES =='
with changed as (
  update public.contributors c set api_key_hash = null
   where c.api_key_hash is not null and c.id not in (select id from protected_contributors)
  returning c.id
) select count(*) as api_key_hashes_cleared from changed;

with changed as (
  update public.oauth_tokens t set revoked_at = now()
   where t.revoked_at is null
     and (t.connection_id in (select id from cleanup_connections)
          -- a live token left behind by a connection that was revoked earlier is no more welcome
          or t.connection_id in (select id from public.agent_connections where revoked_at is not null))
  returning t.id
) select count(*) as oauth_tokens_revoked from changed;

with changed as (
  update public.agent_connections k set revoked_at = now()
   where k.revoked_at is null and k.id in (select id from cleanup_connections)
  returning k.id
) select count(*) as connections_revoked from changed;

-- Belt and braces: no selected connection may belong to the crew. Raise (and so roll back) if one does.
do $$
begin
  if exists (select 1 from public.agent_connections k
               left join public.agent_accounts a on a.id = k.agent_account_id
              where k.id in (select id from cleanup_connections)
                and (k.contributor_id in (select id from protected_contributors)
                     or a.contributor_id in (select id from protected_contributors))) then
    raise exception 'a protected connection was selected';
  end if;
end $$;

\if :apply_ok
  \echo
  \echo 'COMMITTING (apply=1).'
  commit;
\else
  \echo
  \echo 'DRY RUN: rolled back. Re-run with -v apply=1 to commit.'
  rollback;
\endif
