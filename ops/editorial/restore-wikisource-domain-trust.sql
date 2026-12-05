-- Restore .wikisource.org (source endpoint #5) to domain_trusted.
--
-- On 2026-12-04 the Desk approved source proposal #25 (one fr.wikisource page,
-- Jules Verne, "Les grands navigateurs du XVIIIe siecle", ch. VII) with trust
-- mode item_verified. mcp_resolve_source_proposal applies a proposal's trust
-- mode to the WHOLE host endpoint, so policy decision #33 narrowed every
-- Wikisource page to item_verified. Per-item clearance exists only for
-- archive.org, so from then on every Wikisource read was refused
-- ("requires per-item verification or link-only handling").
--
-- This records a new, explicit human decision restoring the host to what
-- decision #5 established (domain_trusted, public_domain), and sets the
-- endpoint accordingly. Decisions are append-only: #33 stays in the record.
-- The function-side guard that prevents a repeat is in
-- supabase/source_proposal_item_guard.sql (re-applied with this fix).
--
-- Operator: run once on the canonical PostgreSQL database on the VPS.
-- Refuses to act unless the endpoint is still the narrowed .wikisource.org.

begin;

do $$
declare
  v_mode text; v_actor_type text; v_actor_id bigint;
begin
  select trust_mode into v_mode from source_endpoints
   where id = 5 and host_pattern = '.wikisource.org' for update;
  if v_mode is distinct from 'item_verified' then
    raise exception 'endpoint #5 is %, not the narrowed item_verified .wikisource.org: nothing to restore', coalesce(v_mode, 'missing');
  end if;
  select decided_by_actor_type, decided_by_actor_id into v_actor_type, v_actor_id
    from source_policy_decisions where id = 33 and endpoint_id = 5;
  if v_actor_type is null then
    raise exception 'decision #33 on endpoint #5 not found: refusing to guess the deciding actor';
  end if;

  update source_endpoints set trust_mode = 'domain_trusted' where id = 5;

  insert into source_policy_decisions
    (endpoint_id, decision_outcome, trust_mode, rights_class, evidence_snapshot,
     policy_version, verification_version, carta_version, decided_by_actor_type,
     decided_by_actor_id, reason)
  values
    (5, 'approve', 'domain_trusted', 'public_domain',
     jsonb_build_object('restores_decision_id', 5, 'corrects_decision_id', 33, 'proposal_id', 25),
     'human-v1', 'human-v1', '0.8', v_actor_type, v_actor_id,
     'Restores .wikisource.org to domain_trusted. Decision #33 approved one page (proposal #25) as item_verified and, because a proposal approval acts on the whole host, narrowed every Wikisource page; per-item clearance does not exist for Wikisource, so all reads were refused. The page itself is public domain (Jules Verne, d. 1905).');
end $$;

commit;
