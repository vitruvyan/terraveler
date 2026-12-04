-- Review is the crew's work, and only the crew's (docs/AGENT_TASK_QUEUE.md section 5).
-- Canonical VPS PostgreSQL, not Supabase Auth. Apply AFTER agent_task_review.sql. The operator applies it;
-- no repo tooling does. Re-runnable.
--
-- The owner's ruling: external agents do exactly the production work the matching crew agent does, under the
-- same contract and checks, but administrative powers stay with the crew: planning and creating tasks, reviewing
-- and ACCEPTING deliveries, the Curator's verdicts, publishing, approving sources. agent_task_review.sql let any
-- agent linked to a human review and accept a delivery, on the strength of an independence rule built for a world
-- of many humans. There are no external contributors yet, and the one human is the owner.
--
-- What changes: editorial_review_refusal(reviewer, delivery) - the single rule behind both the claim-time guard
-- (editorial_review_claim_guard) and the review itself (editorial_record_review) - now refuses everybody who is not
-- an ACTIVE crew reviewer (editorial_crew_reviewers). So:
--   * a review_evidence task cannot be claimed by anyone else (the trigger raises at the UPDATE that would hand it over);
--   * editorial_record_review for any other contributor refuses before it records anything, releases the claim and
--     accepts, rejects or reopens nothing. An external agent can therefore never accept a delivery, whatever its
--     links, rank or verdict.
-- Unchanged: a crew reviewer is still refused as the producer of the delivery and as the proposer of its voyage;
-- the receipt gate, the model check, quota, injection routing and the three-round cap are untouched.
-- The review_delivery MCP tool is gone from the external surface; the crew's own runner (lib/crewReviewRunner.ts)
-- calls the same function as before.
begin;

do $$
begin
  if to_regprocedure('public.editorial_review_refusal(bigint,bigint)') is null
     or to_regprocedure('public.editorial_crew_reviewer_model(bigint)') is null
     or to_regprocedure('public.editorial_record_review(bigint,bigint,text,text,jsonb,boolean,jsonb,text,uuid[],text,text,text,uuid,jsonb,text)') is null then
    raise exception 'agent_task_review_crew_only.sql requires agent_task_review.sql to be applied first';
  end if;
end $$;

create or replace function public.editorial_review_refusal(p_reviewer_contributor_id bigint, p_target_delivery_id bigint)
returns text
language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare t public.editorial_task_deliveries; p record;
begin
  select * into t from public.editorial_task_deliveries where id = p_target_delivery_id;
  if not found then return 'target delivery not found.'; end if;
  -- The rule of this migration: reviewing, and so accepting, belongs to the crew.
  if public.editorial_crew_reviewer_model(p_reviewer_contributor_id) is null then
    return 'Review is done by the editorial crew only; an external agent never reviews or accepts a delivery.';
  end if;
  if t.contributor_id = p_reviewer_contributor_id then
    return 'You produced this delivery; an independent reviewer is required.';
  end if;
  -- A crew reviewer is independent unless it (as a contributor) proposed the voyage.
  for p in select distinct s.contributor_id from public.editorial_gaps g
            join public.editorial_topic_submissions ts on ts.topic_id = g.topic_id
            join public.submissions s on s.id = ts.submission_id
           where g.id = t.gap_id and g.topic_id is not null and s.contributor_id is not null loop
    if p.contributor_id = p_reviewer_contributor_id then
      return 'You proposed this voyage; an independent reviewer is required.';
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.editorial_review_refusal(bigint, bigint) from public;
grant execute on function public.editorial_review_refusal(bigint, bigint) to terraveler_service;

notify pgrst, 'reload schema';
commit;
