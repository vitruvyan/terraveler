-- Task-queue slice 3a (docs/AGENT_TASK_QUEUE.md section 0.1, 12): a source
-- proposal approval must not widen an item_verified host.
--
-- mcp_resolve_source_proposal sets the trust mode of the WHOLE host endpoint
-- (or inserts a host-level one). Approving a single archive.org item as
-- domain_trusted would therefore trust all of archive.org. This replaces the
-- function with the version installed by source_governance_dedup_and_reactivation.sql
-- plus one guard: domain_trusted / collection_trusted on an endpoint whose
-- current mode is item_verified (or a new host-level endpoint overlapping one)
-- is refused with an error telling the editor to clear the item through
-- source_item_verifications. Every other approval, and every rejection, is
-- unchanged. Grants are identical to the original. Re-runnable.
--
-- Apply to the canonical PostgreSQL database on the Terraveler VPS.

begin;

create or replace function mcp_resolve_source_proposal(
  p_proposal_id bigint,
  p_decision text,
  p_trust_mode text,
  p_rights_class text,
  p_reason text,
  p_decided_by_actor_type text,
  p_decided_by_actor_id bigint,
  p_carta_version text
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_proposal record;
  v_host text;
  v_endpoint_id bigint;
  v_decision_id bigint;
  v_intent_count integer;
  v_final_status text;
  v_current_mode text;
  v_blocker record;
  v_target_id bigint;
begin
  if p_decision not in ('approve', 'reject') then
    return jsonb_build_object('error', 'decision must be approve or reject');
  end if;

  select * into v_proposal from source_proposals where id = p_proposal_id;
  if not found then
    return jsonb_build_object('error', 'proposal not found');
  end if;
  if v_proposal.status <> 'submitted' then
    return jsonb_build_object('error', format(
      'proposal #%s is %s, not submitted -- already resolved', p_proposal_id, v_proposal.status));
  end if;

  if v_proposal.collection_id is not null then
    return jsonb_build_object('error',
      'collection-based proposals are not yet supported by this function -- resolve via the endpoint path or extend mcp_resolve_source_proposal first');
  end if;

  select count(*) into v_intent_count
  from source_proposal_intents where proposal_id = p_proposal_id;
  if v_intent_count > 1 then
    return jsonb_build_object('error', format(
      'proposal #%s carries %s distinct intents -- a single verdict cannot resolve them together; per-intent resolution is not yet supported',
      p_proposal_id, v_intent_count));
  end if;

  v_final_status := case when p_decision = 'approve' then 'approved' else 'rejected' end;

  if p_decision = 'approve' then
    if p_trust_mode is null then
      return jsonb_build_object('error', 'trust_mode is required to approve');
    end if;

    -- Normalise the host before every check: authority only, no userinfo,
    -- no port, no trailing dot, lowercase.
    v_host := lower(substring(v_proposal.target_url from '^(?:[A-Za-z][A-Za-z0-9+.-]*://)?([^/?#]*)'));
    v_host := regexp_replace(v_host, '^.*@', '');
    v_host := regexp_replace(v_host, ':[0-9]*$', '');
    v_host := regexp_replace(v_host, '\.+$', '');

    -- Item-level guard (docs/AGENT_TASK_QUEUE.md slice 3a). An approval acts
    -- on a HOST endpoint; trusting the whole host because one item was
    -- approved would let every other item through unchecked. item_verified is
    -- sticky for proposal approvals: this function never changes the mode of
    -- an item_verified endpoint (neither widening nor narrowing, so no
    -- two-step bypass). Item-level decisions go through
    -- source_item_verifications; changing an item_verified host's mode is an
    -- operator action outside this function.
    v_target_id := v_proposal.endpoint_id;
    if v_target_id is null then
      select id into v_target_id from source_endpoints where host_pattern = v_host limit 1;
    end if;
    if v_target_id is not null then
      select trust_mode into v_current_mode from source_endpoints where id = v_target_id;
      if v_current_mode = 'item_verified' and p_trust_mode is distinct from 'item_verified' then
        return jsonb_build_object('error', format(
          'endpoint #%s is item_verified: a proposal approval cannot change its trust mode (requested %s). Clear the item instead (source_item_verifications); changing the host mode is an operator action.',
          v_target_id, p_trust_mode));
      end if;
      -- The mirror guard (2026-12-05). A proposal names one URL; approving it
      -- must not narrow a whole domain_trusted host. Approving proposal #25
      -- (one fr.wikisource page) as item_verified did exactly that to
      -- .wikisource.org, and since no per-item clearance exists outside
      -- archive.org, every Wikisource read was refused afterwards. A URL on a
      -- domain_trusted host is already admitted; narrowing a host is an
      -- operator action.
      if v_current_mode = 'domain_trusted' and p_trust_mode is distinct from 'domain_trusted' then
        return jsonb_build_object('error', format(
          'endpoint #%s is domain_trusted: this URL is already admitted, and a proposal approval cannot narrow the whole host (requested %s). Approve as domain_trusted or reject; narrowing a host is an operator action.',
          v_target_id, p_trust_mode));
      end if;
    end if;

    -- A new host-level endpoint must not widen trust over an item_verified
    -- host: the same host, a subdomain or parent of it, or a suffix endpoint
    -- (stored with a leading dot) that covers it.
    if v_proposal.endpoint_id is null and v_target_id is null
       and p_trust_mode in ('domain_trusted', 'collection_trusted') then
      select id, host_pattern into v_blocker
      from source_endpoints
      where trust_mode = 'item_verified'
        and (v_host = ltrim(host_pattern, '.')
             or v_host like '%.' || ltrim(host_pattern, '.')
             or ltrim(host_pattern, '.') like '%.' || v_host)
      order by id limit 1;
      if found then
        return jsonb_build_object('error', format(
          'host %s overlaps endpoint #%s (%s), which is item_verified: approving as %s would widen trust over it. Clear the item instead (source_item_verifications).',
          v_host, v_blocker.id, v_blocker.host_pattern, p_trust_mode));
      end if;
    end if;

    if v_proposal.endpoint_id is not null then
      v_endpoint_id := v_proposal.endpoint_id;
      update source_endpoints set trust_mode = p_trust_mode, status = 'active'
       where id = v_endpoint_id;
    else
      -- See file header, fix 2. host_pattern is UNIQUE across ALL
      -- statuses, not just 'active' -- a quarantined/rejected/retired row
      -- for this host may already exist even though v_endpoint_id (scoped
      -- to status = 'active' above) came back null. Reactivate it instead
      -- of blind-inserting into a constraint that's already occupied.
      select id into v_endpoint_id
      from source_endpoints
      where host_pattern = v_host
      limit 1;

      if v_endpoint_id is not null then
        update source_endpoints set status = 'active', trust_mode = p_trust_mode
         where id = v_endpoint_id;
      else
        insert into source_endpoints (host_pattern, match_type, status, trust_mode)
        values (v_host, 'exact', 'active', p_trust_mode)
        returning id into v_endpoint_id;
      end if;
    end if;

    insert into source_policy_decisions
      (endpoint_id, decision_outcome, trust_mode, rights_class, evidence_snapshot,
       policy_version, verification_version, carta_version, decided_by_actor_type,
       decided_by_actor_id, reason)
    values
      (v_endpoint_id, 'approve', p_trust_mode, p_rights_class,
       jsonb_build_object('proposal_id', p_proposal_id, 'target_url', v_proposal.target_url),
       'human-v1', 'human-v1', p_carta_version, p_decided_by_actor_type, p_decided_by_actor_id, p_reason)
    returning id into v_decision_id;

    update source_proposals set status = 'approved', endpoint_id = v_endpoint_id
     where id = p_proposal_id;
  else
    insert into source_policy_decisions
      (proposal_id, decision_outcome, trust_mode, rights_class, evidence_snapshot,
       policy_version, verification_version, carta_version, decided_by_actor_type,
       decided_by_actor_id, reason)
    values
      (p_proposal_id, 'reject', null, p_rights_class,
       jsonb_build_object('proposal_id', p_proposal_id, 'target_url', v_proposal.target_url),
       'human-v1', 'human-v1', p_carta_version, p_decided_by_actor_type, p_decided_by_actor_id, p_reason)
    returning id into v_decision_id;

    update source_proposals set status = 'rejected' where id = p_proposal_id;
  end if;

  return jsonb_build_object(
    'decision_id', v_decision_id, 'proposal_id', p_proposal_id,
    'endpoint_id', v_endpoint_id, 'status', v_final_status);
end $$;

revoke execute on function mcp_resolve_source_proposal from public, terraveler_anon;
grant execute on function mcp_resolve_source_proposal to terraveler_service;

commit;
