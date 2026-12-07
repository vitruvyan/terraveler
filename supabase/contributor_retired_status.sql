-- A third contributor status: retired.
--
-- Test and abandoned accounts cannot be deleted: audit_log is append-only and
-- its rows point at their submissions, so deleting them would break the
-- "audit everything" guarantee. Retired keeps the row for the record, drops it
-- from the public crew (/api/crew) and refuses it everywhere a contributor must
-- be 'active' (every guard in app, lib and SQL tests status <> 'active').
-- Retired is not a sanction: suspended stays the sanction, with its appeal.
--
-- Idempotent. Run on the canonical VPS PostgreSQL.

begin;

alter table public.contributors drop constraint if exists contributors_status_check;
alter table public.contributors add constraint contributors_status_check
  check (status = any (array['active'::text, 'suspended'::text, 'retired'::text]));

commit;
