-- Proposal triage, deterministic part (docs/AGENT_TASK_QUEUE.md section 9, Slice 17).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER agent_task_queue.sql (Slice 5). The operator applies it; no repo tooling does.
--
-- editorial_record_proposal_triage() appends one row to the append-only
-- editorial_proposal_triage. The checks, reasons and triager are server-authored by
-- lib/proposalTriage.ts; reasons must be [[level, code, message], ...] with a short code.
-- Idempotent on p_request_id: a repeat returns the existing row and writes nothing.
begin;

do $$
begin
  if to_regclass('public.editorial_proposal_triage') is null
     or to_regclass('public.submissions') is null
     or not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'public' and p.proname = 'editorial_append_only') then
    raise exception 'agent_proposal_triage.sql requires agent_task_queue.sql (slice 5) to be applied first: missing editorial_proposal_triage, submissions or editorial_append_only()';
  end if;
end $$;

create or replace function public.editorial_record_proposal_triage(
  p_submission_id bigint, p_outcome text, p_checks jsonb, p_reasons jsonb, p_triager jsonb, p_request_id text
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
declare r jsonb; existing record; new_id bigint;
begin
  if p_submission_id is null or p_submission_id <= 0
     or p_outcome is null or p_outcome not in ('accepted','rejected','needs_sources')
     or p_checks is null or jsonb_typeof(p_checks) <> 'object'
     or p_triager is null or jsonb_typeof(p_triager) <> 'object' or not (p_triager ? 'agent_key')
     or p_request_id is null or p_request_id !~ '^[A-Za-z0-9_-]{8,100}$'
     or p_reasons is null or jsonb_typeof(p_reasons) <> 'array'
     or jsonb_array_length(p_reasons) not between 1 and 10
     or octet_length(p_checks::text) > 8000 or octet_length(p_reasons::text) > 8000 then
    raise exception 'invalid proposal triage record';
  end if;
  for r in select * from jsonb_array_elements(p_reasons) loop
    if jsonb_typeof(r) <> 'array' or jsonb_array_length(r) <> 3
       or jsonb_typeof(r->0) <> 'string' or (r->>0) not in ('error','info','warn')
       or jsonb_typeof(r->1) <> 'string' or (r->>1) !~ '^[a-z0-9_]{1,64}$'
       or jsonb_typeof(r->2) <> 'string' or length(r->>2) not between 1 and 500 then
      raise exception 'invalid proposal triage reason';
    end if;
  end loop;
  if not exists (select 1 from public.submissions where id = p_submission_id and type = 'idea') then
    raise exception 'submission % is not an idea', p_submission_id;
  end if;
  select id, submission_id, outcome into existing from public.editorial_proposal_triage where request_id = p_request_id;
  if found then
    if existing.submission_id <> p_submission_id then raise exception 'request id belongs to another submission'; end if;
    return jsonb_build_object('id', existing.id, 'outcome', existing.outcome, 'duplicate', true);
  end if;
  insert into public.editorial_proposal_triage(submission_id, outcome, checks, reasons, triager, request_id)
    values (p_submission_id, p_outcome, p_checks, p_reasons, p_triager, p_request_id)
    on conflict (request_id) do nothing returning id into new_id;
  if new_id is null then
    select id, outcome into existing from public.editorial_proposal_triage where request_id = p_request_id;
    return jsonb_build_object('id', existing.id, 'outcome', existing.outcome, 'duplicate', true);
  end if;
  return jsonb_build_object('id', new_id, 'outcome', p_outcome, 'duplicate', false);
end $$;

revoke all on function public.editorial_record_proposal_triage(bigint, text, jsonb, jsonb, jsonb, text) from public;
grant execute on function public.editorial_record_proposal_triage(bigint, text, jsonb, jsonb, jsonb, text) to terraveler_service;

commit;
