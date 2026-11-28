-- Terraveler Publisher ledger — Phase 1, PR 2 (design: phase1-publisher-design §1.3, §1.4).
-- Run in psql AFTER audit_append_only.sql, events_outbox.sql and
-- events_dead_letter.sql (this file CREATE OR REPLACEs the trigger function
-- they define, so it must come last). Idempotent. Rewrites no ledger row.
--
-- Three additions, all under the append-only ledger:
--
-- 1. audit_log.subject_sha256 — the pin. A verdict or a publish row records
--    the fingerprint (submission_subject_sha256: payload + verified_spans) AS IT STOOD when the row was
--    written. The Publisher refuses to publish a payload whose hash differs
--    from the approving verdict's pin: an approval covers the text that was
--    approved, not whatever the row holds later. The database computes it in a
--    BEFORE INSERT trigger, so no writer (Desk, RPC, script) can forget it or
--    lie about it. Rows written before this migration stay NULL — and a NULL
--    pin is never a pin: legacy approvals must be re-approved to publish.
--
-- 2. emit_event_from_audit v3 — the new ledger words: publish-refused,
--    retract, retracted (announced) and publish-recorded (ledger-only: it
--    records a publication made by hand before 'publish' rows existed and must
--    not wake the Archivist into re-embedding). Every previous mapping is
--    unchanged, line for line.
--
-- 3. voyage_sections — projection of a bundle's diary / editorial / plates /
--    references / provenance, next to what `waypoints` already is. Git holds
--    the truth; dropping this table loses nothing.
--
-- The append-only triggers (audit_log_append_only, audit_log_no_truncate) are
-- not touched: this file only adds a column and a second BEFORE INSERT
-- trigger. Existing rows are never updated, so no backfill is attempted.

begin;

alter table audit_log add column if not exists subject_sha256 text;

-- THE fingerprint of what a publication would be built from. The Publisher
-- builds bundles from submissions.payload AND verified_spans.spans (the only
-- source of quotations), and both are mutable by the service role, so the pin
-- covers both. Canonical form, exactly:
--   sha256( convert_to( jsonb_build_object('payload', <submissions.payload>,
--                                          'spans',   <verified_spans.spans>)::text,
--                       'UTF8' ) ), lower-case hex
-- jsonb text is canonical (keys sorted, normalized spacing), so equal values
-- hash equally within one PG major version; a submission with no verified_spans
-- row hashes 'spans' as JSON null. NULL is returned only for a submission with
-- no row at all or a NULL payload. Callers (trigger, Publisher via RPC) all use
-- this function: nobody re-implements the hash.
create or replace function submission_subject_sha256(p_submission_id bigint)
returns text language sql stable security definer
set search_path = public, pg_temp as $$
  select encode(sha256(convert_to(
           jsonb_build_object('payload', s.payload,
                              'spans',   (select v.spans from verified_spans v
                                           where v.submission_id = s.id))::text,
           'UTF8')), 'hex')
    from submissions s
   where s.id = p_submission_id and s.payload is not null;
$$;
revoke all on function submission_subject_sha256(bigint) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'terraveler_service') then
    grant execute on function submission_subject_sha256(bigint) to terraveler_service;
  end if;
end $$;

create or replace function audit_log_pin_subject()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if new.action in ('verdict', 'publish') then
    -- Always overwritten: a pin the caller supplied would be a pin the caller
    -- chose. The ledger must accept the row, so a failure yields NULL (which
    -- the Publisher treats as "no pin") with a warning, never an error. The
    -- warning carries the error text only, no row data.
    begin
      new.subject_sha256 := submission_subject_sha256(new.submission_id);
    exception when others then
      new.subject_sha256 := null;
      raise warning 'audit_log_pin_subject: pin not computed (%): %', sqlstate, sqlerrm;
    end;
  end if;
  return new;
end $$;

drop trigger if exists audit_log_pins_subject on audit_log;
create trigger audit_log_pins_subject
  before insert on audit_log
  for each row execute function audit_log_pin_subject();

-- ENABLE ALWAYS, like its siblings: a replica-role session must not be the
-- difference between a pinned verdict and an unpinned one.
alter table audit_log enable always trigger audit_log_pins_subject;

create or replace function emit_event_from_audit()
returns trigger language plpgsql as $$
declare
  t text;
  s text := 'editorial';
begin
  -- The map from ledger rows to announcements. Actions not listed are
  -- ledger-only (key rotations, OAuth grants): recorded forever, not
  -- broadcast. An unknown action is therefore silence, not an error —
  -- the ledger must never fail because the bus lacks a word for it.
  if new.action = 'proposal' then
    t := 'idea.proposed';
  elsif new.action in ('suggestion', 'content-suggestion') then
    t := 'idea.proposed';
  elsif new.action = 'verdict' and new.actor = 'curator-gate' then
    -- Exactly the gate's two words (app/api/mcp/route.ts): anything else
    -- from this actor is a vocabulary change and stays silent until mapped.
    if new.verdict = 'reject' then t := 'gate.rejected';
    elsif new.verdict = 'pass-gate' then t := 'draft.submitted';
    else return new;
    end if;
  elsif new.action = 'verdict'
        and new.actor in ('editor-in-chief', 'curator-desk', 'curator-v0') then
    -- curator-v0 is the retired CLI (scripts/curator.py); if it ever rules
    -- again, its verdict changed state and must announce like any other.
    t := 'verdict.issued';
  elsif new.action = 'review' and new.actor = 'curator-desk' then
    t := 'escalation.raised';    -- the desk's "I cannot decide this alone"
  elsif new.action = 'review' then
    t := 'review.recorded';
  elsif new.action = 'peer-review-complete' then
    t := 'reviews.advanced';     -- what wakes the Curator
  elsif new.action = 'appeal' then
    t := 'appeal.filed';         -- straight to the editor; no officer rules
  elsif new.action = 'publish' then
    t := 'submission.published';
  -- Publisher ledger words (v3). Each is announced only from the actor that
  -- owns it; the same word from anyone else is recorded and stays silent, so a
  -- forged 'retract' cannot wake the Publisher.
  elsif new.action = 'publish-refused' and new.actor = 'publisher' then
    t := 'publication.refused';    -- Herald -> editor
  elsif new.action = 'retract' and new.actor = 'editor-in-chief' then
    t := 'retraction.requested';   -- wakes the Publisher's retract graph
  elsif new.action = 'retracted' and new.actor = 'publisher' then
    t := 'submission.retracted';   -- Archivist de-indexes, Herald tells
  -- 'publish-recorded' (editor-in-chief) is deliberately unmapped: a
  -- ledger-only backfill of a hand publication; no event, so no re-embed.
  elsif new.action = 'dead-letter' then
    t := 'dlq.entry';            s := 'ops';
  elsif new.action = 'register' then
    t := 'contributor.registered'; s := 'crew';
  elsif new.action = 'crew-suspend' then
    t := 'contributor.suspended';  s := 'crew';
  elsif new.action = 'crew-reactivate' then
    t := 'contributor.reactivated'; s := 'crew';
  elsif new.action = 'crew-set-rank' then
    t := 'rank.changed';           s := 'crew';
  else
    return new;
  end if;

  insert into events (stream, type, actor, causation_id, carta_version, payload)
  values (s, t, new.actor, new.id, new.carta_version,
    case when new.action = 'dead-letter'
         then coalesce(new.findings, '{}'::jsonb)
         else jsonb_strip_nulls(jsonb_build_object(
                'submission_id', new.submission_id,
                'action',        new.action,
                'verdict',       new.verdict,
                'findings',      new.findings))
    end);
  return new;
end $$;

-- voyage_sections: a projection, replaced per voyage inside the publish
-- transaction. RLS mirrors voyages/waypoints (public read; all of it is
-- public-domain history that a human authorized). Grants follow schema.sql:
-- the service role writes, the anon role reads. Roles are guarded so the file
-- runs to the end on a database lacking either.
create table if not exists voyage_sections (
  voyage_id     bigint not null references voyages(id) on delete cascade,
  kind          text   not null
                check (kind in ('diary','editorial','plates','references','provenance')),
  doc           jsonb  not null,
  submission_id bigint references submissions(id) on delete restrict,
  commit_sha    text,
  updated_at    timestamptz not null default now(),
  primary key (voyage_id, kind)
);

alter table voyage_sections enable row level security;
drop policy if exists "public read voyage_sections" on voyage_sections;
create policy "public read voyage_sections" on voyage_sections
  for select using (true);

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'terraveler_anon') then
    grant select on voyage_sections to terraveler_anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'terraveler_service') then
    grant select, insert, update, delete on voyage_sections to terraveler_service;
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
