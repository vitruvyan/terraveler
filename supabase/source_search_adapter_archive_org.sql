-- Slice 20 of docs/AGENT_TASK_QUEUE.md: an archive.org metadata search adapter
-- for search_sources (lib/sourceSearch.ts::archiveOrgSearch).
--
-- Candidates only. archive.org is item_verified: a search hit proves nothing
-- about rights, and no candidate is ever a receipt. Retaining an item's text
-- still needs a standing per-item clearance (source_item_verifications).
--
-- The row is inserted DISABLED. A human enables it deliberately:
--   update source_search_adapters set enabled = true where adapter = 'archive_org_search';
-- Re-runnable: the insert is skipped when the adapter already has a row.
--
-- Apply to the canonical PostgreSQL database on the Terraveler VPS:
--   docker exec -i terraveler_postgres psql -U terraveler -d terraveler \
--     -v ON_ERROR_STOP=1 < supabase/source_search_adapter_archive_org.sql

begin;

-- Hooked by institution (4 = archive-org), like gutendex: one search surface
-- over the archive.org endpoints. Distinct from the verify_only
-- 'archive_org_metadata' row, which stays as it is.
insert into source_search_adapters
  (institution_id, adapter, config, capability, enabled, priority, max_candidates, notes)
select 4, 'archive_org_search', '{}'::jsonb, 'search', false, 50, 5,
  'archive.org advancedsearch metadata. Candidates only, never receipts; '
  'item_verified: text needs per-item clearance. Disabled until a human enables it.'
where not exists (select 1 from source_search_adapters where adapter = 'archive_org_search');

commit;
