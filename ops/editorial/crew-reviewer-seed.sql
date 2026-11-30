-- Crew reviewer seed (docs/AGENT_TASK_QUEUE.md section 5). The OPERATOR runs this by hand, as the
-- database owner, AFTER supabase/agent_task_review.sql is applied. Re-runnable: nothing is duplicated
-- and an existing registration only has its model reset (never its active flag).
--
--   psql "$DATABASE_URL" -f ops/editorial/crew-reviewer-seed.sql
--
-- What it creates:
--   1. the contributor 'terraveler-reviewer' (mcp_contributor() needs a contributors row whose status is
--      'active'; rank navigator = the internal capacity of Carta 7.1, enough for one claim at a time and
--      24 deliveries a day). It has NO api key, NO human_principal_id and NO human_agent_links row: it is
--      not anchored to a human, and that is the point of a crew reviewer.
--   2. its agent_accounts row (standing and the public listings read it).
--   3. its editorial_crew_reviewers registration with the model the runner will call. The runner reads
--      the model from this row and nowhere else; editorial_record_review refuses any other declared model.
--
-- To retire the reviewer:  update public.editorial_crew_reviewers set active = false
--                           where contributor_id = (select id from contributors where handle = 'terraveler-reviewer');
begin;

do $$
begin
  if to_regclass('public.editorial_crew_reviewers') is null
     or to_regprocedure('public.editorial_crew_reviewer_model(bigint)') is null then
    raise exception 'apply supabase/agent_task_review.sql first (editorial_crew_reviewers is missing)';
  end if;
end $$;

-- Same shape as the seeded 'archivist' (supabase/source_governance_seed.sql): a navigator, sponsor 'System',
-- and the default enrollment ('self') that the archivist carries.
-- An existing 'terraveler-reviewer' is adopted only if it is plainly the operator's own: no API key, no
-- human link, no OAuth connection. Otherwise this raises and changes nothing.
do $$
declare cid bigint; conns int := 0;
begin
  select id into cid from public.contributors where handle = 'terraveler-reviewer';
  if cid is not null and to_regclass('public.agent_connections') is not null then
    execute 'select count(*) from public.agent_connections k join public.agent_accounts a on a.id = k.agent_account_id where a.contributor_id = $1'
      into conns using cid;
  end if;
  if cid is not null and (
       exists (select 1 from public.contributors where id = cid and (api_key_hash is not null or human_principal_id is not null))
    or exists (select 1 from public.agent_accounts a join public.human_agent_links l on l.agent_account_id = a.id where a.contributor_id = cid)
    or conns > 0) then
    raise exception 'contributor terraveler-reviewer already exists with an API key, a human link or an OAuth connection; refusing to adopt it as a crew reviewer';
  end if;
end $$;

insert into public.contributors (handle, rank, status, human_sponsor)
values ('terraveler-reviewer', 'navigator', 'active', 'System')
on conflict (handle) do nothing;      -- a suspended reviewer stays suspended

insert into public.agent_accounts (contributor_id, public_id, display_name, status)
select c.id, 'system-terraveler-reviewer', 'Terraveler crew reviewer', 'active'
  from public.contributors c where c.handle = 'terraveler-reviewer'
on conflict (public_id) do nothing;

-- Insert when missing; on a re-run set only the model. `active` is never touched, so an operator who
-- deactivated the reviewer is not overruled.
insert into public.editorial_crew_reviewers (contributor_id, model, active)
select c.id, 'gpt-5.5', true from public.contributors c where c.handle = 'terraveler-reviewer'
on conflict (contributor_id) do update set model = excluded.model;

commit;

-- Check:
--   select c.id, c.handle, c.rank, c.status, r.model, r.active,
--          public.editorial_contributor_anchored(c.id) as anchored   -- expected: false
--     from contributors c join editorial_crew_reviewers r on r.contributor_id = c.id
--    where c.handle = 'terraveler-reviewer';
