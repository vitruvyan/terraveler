-- PARES legacy host (pares.mcu.es): make the approved endpoint say what the code does.
--
-- On 2026-12-09 the editor approved proposal 26 (the PARES search servlet at
-- https://pares.mcu.es/ParesBusquedas/servlet/inicio) and the registry got
-- source_endpoints #22: host pares.mcu.es, exact, active, trust_mode
-- collection_trusted. lib/source-governance.ts ignored collection_trusted, so every
-- fetch_source_text refused it. The code now honours collection_trusted as
-- item_verified (per item, never wholesale, no raw retention) in both
-- lib/source-governance.ts and ingest/source_governance_shadow.py. This file records
-- the same level in the row itself, so the table and the code agree and no future
-- reader has to know the downgrade rule.
--
-- It narrows trust (collection_trusted -> item_verified); it never widens. Idempotent.
-- Note what this does NOT give you: the only PARES text fetcher (kind=pares) reads a
-- record description on pares.cultura.gob.es (endpoint #21, already item_verified with
-- the pares_description verifier). pares.mcu.es is the legacy portal and its search
-- servlet is not a record, so row #22 governs the host but yields no text by itself.

-- 1. Read-only: what the approval recorded. rights_class must be non-null on the newest
--    decision, and that decision must be an approve, or the row is inert.
select e.id, e.host_pattern, e.status, e.trust_mode,
       d.id as decision_id, d.decision_outcome, d.rights_class, d.timestamp
from source_endpoints e
left join lateral (
  select * from source_policy_decisions
  where endpoint_id = e.id order by timestamp desc nulls last, id desc limit 1
) d on true
where e.host_pattern = 'pares.mcu.es' and e.match_type = 'exact';

-- 2. Align the mode.
update source_endpoints
   set trust_mode = 'item_verified'
 where host_pattern = 'pares.mcu.es'
   and match_type = 'exact'
   and status = 'active'
   and trust_mode = 'collection_trusted';
