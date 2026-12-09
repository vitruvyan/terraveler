-- One task queue for internal and external agents (docs/AGENT_TASK_QUEUE.md §2, Slice 5).
-- Canonical VPS PostgreSQL, not Supabase Auth.
--
-- Apply AFTER (in any case after the editorial and Chartroom migrations):
--   governance_schema.sql, chartroom_waypoints.sql, chartroom_release_offer.sql,
--   editorial_workflow.sql (editorial_topics, editorial_append_only),
--   editorial_mcp_plans.sql (editorial_plans), source_governance_schema.sql
--   (source_proposals), agent_identity.sql (agent_accounts), and submissions.
--
-- Additive and re-runnable. Nothing reads these objects yet: no application
-- code, no RPC, no flag. Legacy editorial_gaps rows keep task_type NULL and
-- behave exactly as before; mcp_claim_gap / list_gaps are untouched.
--
-- Re-apply note: chartroom_release_offer.sql / chartroom_waypoints.sql also
-- define the chartroom_waypoints view. Re-running either AFTER this file would
-- revert the 'held' -> 'taken' mapping; re-run this file afterwards.
begin;

-- 1. Typed-task columns on the queue of record (all nullable; legacy rows stay null).
alter table editorial_gaps
  add column if not exists task_type text,
  add column if not exists contract jsonb,
  add column if not exists topic_id bigint references public.editorial_topics(id),
  add column if not exists plan_id bigint references public.editorial_plans(id),
  add column if not exists work_item_id text,
  add column if not exists origin text,
  add column if not exists parent_gap_id bigint references editorial_gaps(id),
  add column if not exists dedupe_key text,
  add column if not exists queue_state text,
  add column if not exists claim_expires_at timestamptz,
  add column if not exists offer_expires_at timestamptz,
  add column if not exists fallback_after timestamptz,
  add column if not exists accepted_delivery_id bigint;

-- 2. Legacy status widened by exactly one value, 'held' (delivered work that
--    must not look claimable or stale to old clients and the old reaper).
alter table editorial_gaps drop constraint if exists editorial_gaps_status_check;
alter table editorial_gaps add constraint editorial_gaps_status_check
  check (status in ('open','claimed','done','held'));

alter table editorial_gaps drop constraint if exists editorial_gaps_task_type_check;
alter table editorial_gaps add constraint editorial_gaps_task_type_check check (task_type is null or task_type in
  ('find_source','extract_passage','verify_coordinate','find_image','review_evidence','review_section'));
alter table editorial_gaps drop constraint if exists editorial_gaps_origin_check;
alter table editorial_gaps add constraint editorial_gaps_origin_check check (origin is null or origin in
  ('plan','compiler-drop','triage','review','desk','source-approval','published-gap'));  -- published-gap: agent_task_supply.sql
alter table editorial_gaps drop constraint if exists editorial_gaps_queue_state_check;
alter table editorial_gaps add constraint editorial_gaps_queue_state_check check (queue_state is null or queue_state in
  ('open','assigned','claimed','delivered','awaiting_source_approval','in_review','accepted','rejected','expired','fallback'));
alter table editorial_gaps drop constraint if exists editorial_gaps_typed_shape;
alter table editorial_gaps add constraint editorial_gaps_typed_shape check (task_type is null or
  (contract is not null and jsonb_typeof(contract)='object' and queue_state is not null and origin is not null));
-- Conservative additions that only encode §2's mapping, so a typed row can
-- never disagree with the status that old clients read:
--   open/assigned/expired -> open; claimed -> claimed; delivered,
--   awaiting_source_approval (retired: nothing enters it any more), in_review, fallback -> held; accepted -> done;
--   rejected -> open (reopened) or done (closed).
--   An 'assigned' row must carry requested_agent_account_id, which is what
--   hides it from everyone else in the existing reservation logic.
-- Both apply to typed rows only; legacy rows are unconstrained by them.
alter table editorial_gaps drop constraint if exists editorial_gaps_typed_status_map;
alter table editorial_gaps add constraint editorial_gaps_typed_status_map check (task_type is null or
  (queue_state in ('open','assigned','expired') and status = 'open')
  or (queue_state = 'claimed' and status = 'claimed')
  or (queue_state in ('delivered','awaiting_source_approval','in_review','fallback') and status = 'held')
  or (queue_state = 'accepted' and status = 'done')
  or (queue_state = 'rejected' and status in ('open','done')));
alter table editorial_gaps drop constraint if exists editorial_gaps_assigned_has_agent;
alter table editorial_gaps add constraint editorial_gaps_assigned_has_agent check (
  queue_state is distinct from 'assigned' or requested_agent_account_id is not null);

create unique index if not exists editorial_gaps_dedupe_idx
  on editorial_gaps(dedupe_key) where dedupe_key is not null;
create index if not exists editorial_gaps_typed_open_idx
  on editorial_gaps(task_type, priority, id) where queue_state in ('open','assigned');

-- 3. Deliveries (facts), decisions, proposal triage: append-only.
create table if not exists public.editorial_task_deliveries (
  id bigint generated always as identity primary key,
  gap_id bigint not null references editorial_gaps(id),
  contributor_id bigint not null references contributors(id),
  agent_account_id bigint references agent_accounts(id),
  declared_model text check (declared_model is null or length(declared_model) <= 80),
  model_family text not null default 'unknown',
  evidence jsonb not null check (jsonb_typeof(evidence)='object' and octet_length(evidence::text) <= 16384),
  mcp_consultation_ids uuid[] not null default '{}',
  corpus_consultation_ids uuid[] not null default '{}',
  source_proposal_id bigint references source_proposals(id),
  check_version text not null,
  check_passed boolean not null,
  check_result jsonb not null,
  request_id text unique not null check (request_id ~ '^[A-Za-z0-9_-]{16,100}$'),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists editorial_task_deliveries_gap_idx
  on public.editorial_task_deliveries(gap_id, id);
create index if not exists editorial_task_deliveries_contributor_idx
  on public.editorial_task_deliveries(contributor_id, id);

create table if not exists public.editorial_task_decisions (
  id bigint generated always as identity primary key,
  delivery_id bigint not null references public.editorial_task_deliveries(id),
  decision text not null check (decision in ('accepted','rejected','awaiting_source_approval','superseded')),
  actor text not null,
  review_delivery_id bigint references public.editorial_task_deliveries(id),
  reason text not null check (length(reason) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp(),
  producer_anchored boolean
);
-- Existing databases: an agent review records producer_anchored=true on its accepting decision, and
-- standing counts an accepted delivery only if that was not false (Desk decisions leave it null).
alter table public.editorial_task_decisions add column if not exists producer_anchored boolean;
create index if not exists editorial_task_decisions_delivery_idx
  on public.editorial_task_decisions(delivery_id, id);

create table if not exists public.editorial_proposal_triage (
  id bigint generated always as identity primary key,
  submission_id bigint not null references submissions(id),
  outcome text not null check (outcome in ('accepted','rejected','needs_sources')),
  checks jsonb not null,
  reasons jsonb not null,
  triager jsonb not null,
  topic_id bigint references public.editorial_topics(id),
  request_id text unique not null,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists editorial_proposal_triage_submission_idx
  on public.editorial_proposal_triage(submission_id, id);

-- editorial_gaps -> deliveries (added now that the table exists).
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'editorial_gaps_accepted_delivery_fk'
                  and conrelid = 'public.editorial_gaps'::regclass) then
    alter table editorial_gaps add constraint editorial_gaps_accepted_delivery_fk
      foreign key (accepted_delivery_id) references public.editorial_task_deliveries(id);
  end if;
end $$;

-- Same pattern as editorial_mcp_plans.sql: append-only triggers, RLS, service
-- SELECT only. Writes will arrive through security definer RPCs in later slices.
do $$ declare n text; begin
  foreach n in array array['editorial_task_deliveries','editorial_task_decisions','editorial_proposal_triage'] loop
    execute format('drop trigger if exists editorial_task_queue_immutable on public.%I',n);
    execute format('create trigger editorial_task_queue_immutable before update or delete or truncate on public.%I for each statement execute function public.editorial_append_only()',n);
    execute format('alter table public.%I enable row level security',n);
    execute format('revoke all on public.%I from public,terraveler_service',n);
    execute format('grant select on public.%I to terraveler_service',n);
    execute format('drop policy if exists editorial_task_queue_service_read on public.%I',n);
    execute format('create policy editorial_task_queue_service_read on public.%I for select to terraveler_service using(true)',n);
  end loop;
end $$;
revoke all on sequence public.editorial_task_deliveries_id_seq from public,terraveler_service;
revoke all on sequence public.editorial_task_decisions_id_seq from public,terraveler_service;
revoke all on sequence public.editorial_proposal_triage_id_seq from public,terraveler_service;

-- Override old broad default grants, where these application roles exist
-- (same precedent as editorial_mcp_plans.sql).
do $$ declare r text; n text; begin
  foreach r in array array['anon','authenticated','terraveler_anon','terraveler_editorial_worker'] loop
    if exists(select 1 from pg_roles where rolname=r) then
      foreach n in array array['editorial_task_deliveries','editorial_task_decisions','editorial_proposal_triage'] loop
        execute format('revoke all on public.%I from %I',n,r);
        execute format('revoke all on sequence public.%I from %I',n||'_id_seq',r);
      end loop;
    end if;
  end loop;
end $$;

-- 4. chartroom_waypoints: identical column list and order as
--    chartroom_release_offer.sql; the changes are 'held' -> 'taken' and 'closed' for rejected typed
--    tasks and finished review_evidence tasks (never shown as 'accepted').
create or replace view chartroom_waypoints as
select
  g.id,
  g.title,
  g.description,
  coalesce(g.waypoint_type, case g.kind
    when 'voyage' then 'narrative'
    when 'waypoint' then 'claim'
    when 'media' then 'image'
    when 'perspective' then 'challenge'
    when 'translation' then 'translation'
    when 'correction' then 'review'
    else 'claim'
  end) as type,
  g.priority,
  -- 'closed': a rejected typed task and a finished review_evidence task are not 'accepted' waypoints.
  case
    when g.queue_state = 'rejected' or (g.task_type = 'review_evidence' and g.status = 'done') then 'closed'
    else case g.status
      when 'open' then 'open'
      when 'claimed' then 'taken'
      when 'held' then 'taken'
      when 'done' then 'accepted'
    end
  end as status,
  coalesce(g.claimed_by_contributor_id, c.id) as taken_by_contributor_id,
  g.claimed_at as taken_at,
  g.created_at,
  g.kind as legacy_kind,
  g.status as legacy_status,
  coalesce(c.handle, g.claimed_by) as taken_by_handle,
  g.context_type,
  g.context_voyage,
  g.context_waypoint_seq,
  g.context_place,
  g.created_by_contributor_id,
  g.initiated_by_contributor_id,
  g.requested_agent_account_id,
  ra.public_id as requested_agent_id,
  coalesce(ra.display_name, rc.handle) as requested_agent_name,
  rc.handle as requested_agent_handle,
  g.requested_agent_offered_by_contributor_id,
  g.requested_agent_offered_at
from editorial_gaps g
left join contributors c on c.handle = g.claimed_by
left join agent_accounts ra on ra.id = g.requested_agent_account_id
left join contributors rc on rc.id = ra.contributor_id;

grant select on chartroom_waypoints to terraveler_anon, terraveler_service;

commit;
