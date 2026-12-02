-- Retire the source-wait machinery (docs/AGENT_TASK_QUEUE.md section 3.2, path (b) removed).
-- Canonical VPS PostgreSQL, not Supabase Auth. The operator applies it; no repo tooling does. Re-runnable.
--
-- Apply AFTER supabase/agent_task_source_wait_supersede.sql has reopened the one parked task, and
-- together with the new supabase/agent_task_delivery.sql (a delivery that carries a source proposal now
-- raises before anything is recorded).
--
-- A source proposal used to be a delivery for find_source: it parked the task in
-- 'awaiting_source_approval', and the task was accepted when a human approved the proposal, with no span
-- and no independent review. These triggers and functions moved it on. Nothing enters that state any
-- more, and editorial_source_wait_sweep had no caller, so all of it goes.
--
-- Kept on purpose, so old rows stay valid and readable: the 'awaiting_source_approval' value in the
-- queue_state and decision CHECK constraints, the 'superseded' decision, and
-- editorial_task_deliveries.source_proposal_id.
begin;

drop trigger if exists editorial_source_wait_decision on public.source_policy_decisions;
drop trigger if exists editorial_source_wait_verification on public.source_item_verifications;
drop function if exists public.editorial_source_wait_on_decision();
drop function if exists public.editorial_source_wait_on_verification();
drop function if exists public.editorial_source_wait_sweep(text);
drop function if exists public.editorial_source_wait_advance(bigint, text, text, boolean);
drop function if exists public.editorial_source_wait_advance(bigint, text, text);
drop function if exists public.editorial_source_wait_outcome(bigint);
drop function if exists public.editorial_source_wait_gap_id(bigint);

notify pgrst, 'reload schema';
commit;
