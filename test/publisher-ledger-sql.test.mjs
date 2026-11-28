import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

// The real migrations, in deploy order, over stubs of the live tables they
// attach to (shape read from the live schema, 2026-11-28).
const sql = n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8');
const files = await Promise.all(['audit_append_only','events_outbox','events_correlation','events_dead_letter','publisher_ledger'].map(sql));
const preLedger = files.slice(0, 4);
const ledger = files[4];

async function scalar(db, q, a = []) { return Object.values((await db.query(q, a)).rows[0])[0]; }

async function setup({migrate = true} = {}) {
  const db = new PGlite();
  await db.exec(`
    create role terraveler_service bypassrls; create role terraveler_anon;
    create table submissions(id bigint primary key, status text, payload jsonb);
    create table verified_spans(submission_id bigint primary key references submissions(id), spans jsonb not null, carta_version text not null default 'v0.7');
    alter table submissions enable row level security; alter table verified_spans enable row level security;
    grant select, insert, update, delete on submissions, verified_spans to terraveler_service;
    create table voyages(id bigint primary key);
    create table audit_log(
      id bigint generated always as identity primary key,
      submission_id bigint references submissions(id), actor text not null, action text not null,
      verdict text, findings jsonb, carta_version text,
      created_at timestamptz default now());
    grant insert, select on audit_log to terraveler_service;
    insert into submissions values (1,'approved','{"title":"Cabeza","claims":["a","b"]}');
    insert into verified_spans values (1,'[{"q":"quote one"}]','v0.7');`);
  for (const f of preLedger) await db.exec(f);
  if (migrate) await db.exec(ledger);
  return db;
}
const sha = v => createHash('sha256').update(v, 'utf8').digest('hex');
// documented canonical form: jsonb_build_object('payload',..,'spans',..)::text
const fp = async (db, id = 1) => sha(await scalar(db, `select jsonb_build_object('payload',s.payload,'spans',(select spans from verified_spans where submission_id=s.id))::text from submissions s where id=$1`, [id]));
const ins = (db, actor, action, verdict = null, sid = 1) => db.query(
  `insert into audit_log(submission_id,actor,action,verdict,carta_version) values ($1,$2,$3,$4,'v0.7') returning id, subject_sha256`,
  [sid, actor, action, verdict]);

test('verdict row is pinned to the sha256 of the payload at verdict time; later edits no longer match', async () => {
  const db = await setup();
  try {
    const expected0 = await fp(db);
    const {rows: [v]} = await ins(db, 'editor-in-chief', 'verdict', 'approve');
    assert.equal(v.subject_sha256, expected0);
    assert.match(v.subject_sha256, /^[0-9a-f]{64}$/);
    await db.exec(`update submissions set payload = payload || '{"claims":["a","b","tampered"]}'`);
    const current = await scalar(db, 'select submission_subject_sha256(1)');
    assert.notEqual(current, v.subject_sha256);
    // a later verdict pins the new text; the old pin is immutable
    const {rows: [v2]} = await ins(db, 'editor-in-chief', 'verdict', 'approve');
    assert.equal(v2.subject_sha256, current);
    assert.equal(await scalar(db, 'select subject_sha256 from audit_log where id=$1', [v.id]), v.subject_sha256);
  } finally { await db.close(); }
});

test('publish rows are pinned; other actions and a caller-supplied pin are not trusted', async () => {
  const db = await setup();
  try {
    const expected = await fp(db);
    assert.equal((await ins(db, 'publisher', 'publish')).rows[0].subject_sha256, expected);
    assert.equal((await ins(db, 'editor-in-chief', 'review')).rows[0].subject_sha256, null);
    const {rows: [forged]} = await db.query(
      `insert into audit_log(submission_id,actor,action,verdict,subject_sha256,carta_version) values (1,'x','verdict','approve','deadbeef','v0.7') returning subject_sha256`);
    assert.equal(forged.subject_sha256, expected);
  } finally { await db.close(); }
});

test('editing verified_spans after approval breaks the match', async () => {
  const db = await setup();
  try {
    const {rows: [v]} = await ins(db, 'editor-in-chief', 'verdict', 'approve');
    await db.exec(`update verified_spans set spans='[{"q":"swapped quote"}]' where submission_id=1`);
    assert.notEqual(await scalar(db, 'select submission_subject_sha256(1)'), v.subject_sha256);
    await db.exec(`delete from verified_spans where submission_id=1`);
    assert.notEqual(await scalar(db, 'select submission_subject_sha256(1)'), v.subject_sha256);
    assert.equal(await scalar(db, 'select submission_subject_sha256(1)'), await fp(db));
  } finally { await db.close(); }
});

test('pin works as terraveler_service under RLS; the hash RPC is service-only; a NULL payload gives a NULL pin', async () => {
  const db = await setup();
  try {
    await db.exec(`insert into submissions values (2,'approved',null)`);
    await db.exec('set role terraveler_service');
    const expected = await fp(db);
    const {rows: [v]} = await db.query(`insert into audit_log(submission_id,actor,action,verdict,carta_version) values (1,'editor-in-chief','verdict','approve','v0.7') returning subject_sha256`);
    assert.equal(v.subject_sha256, expected);
    assert.equal(await scalar(db, 'select submission_subject_sha256(1)'), expected);
    const {rows: [n]} = await db.query(`insert into audit_log(submission_id,actor,action,verdict,carta_version) values (2,'editor-in-chief','verdict','approve','v0.7') returning subject_sha256`);
    assert.equal(n.subject_sha256, null);
    await db.exec('reset role; set role terraveler_anon');
    await assert.rejects(db.exec('select submission_subject_sha256(1)'), /permission denied/);
  } finally { await db.close(); }
});

test('a failing pin warns and still records the row', async () => {
  const db = await setup();
  try {
    await db.exec(`create or replace function submission_subject_sha256(p_submission_id bigint) returns text language plpgsql as $$ begin raise exception 'boom'; end $$`);
    const {rows: [r]} = await ins(db, 'editor-in-chief', 'verdict', 'approve');
    assert.equal(r.subject_sha256, null);
  } finally { await db.close(); }
});

test('legacy rows written before the migration stay NULL; the migration is idempotent and rewrites nothing', async () => {
  const db = await setup({migrate: false});
  try {
    const {rows: [old]} = await db.query(`insert into audit_log(submission_id,actor,action,verdict,carta_version) values (1,'editor-in-chief','verdict','approve','v0.7') returning id`);
    await db.exec(ledger); await db.exec(ledger);
    assert.equal(await scalar(db, 'select subject_sha256 from audit_log where id=$1', [old.id]), null);
    assert.equal(await scalar(db, 'select count(*)::int from audit_log'), 1);
  } finally { await db.close(); }
});

test('audit_log stays append-only after the migration', async () => {
  const db = await setup();
  try {
    const {rows: [r]} = await ins(db, 'editor-in-chief', 'verdict', 'approve');
    await assert.rejects(db.query('update audit_log set subject_sha256=$1 where id=$2', ['0'.repeat(64), r.id]), /append-only/);
    await assert.rejects(db.exec('delete from audit_log'), /append-only/);
    await assert.rejects(db.exec('truncate audit_log'), /append-only/);
    const trg = await db.query(`select tgname, tgenabled from pg_trigger where tgrelid='audit_log'::regclass and not tgisinternal order by 1`);
    assert.deepEqual(trg.rows.map(x => x.tgname), ['audit_log_append_only','audit_log_emits_events','audit_log_no_truncate','audit_log_pins_subject']);
    assert.ok(trg.rows.every(x => x.tgenabled === 'A'), 'all four ENABLE ALWAYS');
    // even a replica-role session cannot skip the guard
    await db.exec(`set session_replication_role = replica`);
    await assert.rejects(db.exec('delete from audit_log'), /append-only/);
    await db.exec(`reset session_replication_role`);
  } finally { await db.close(); }
});

async function events(db) { return (await db.query('select stream,type,actor,payload from events order by id')).rows; }

test('new actions are accepted and map to the designed events (and only from their owner)', async () => {
  const db = await setup();
  try {
    await ins(db, 'publisher', 'publish-refused');
    await ins(db, 'editor-in-chief', 'retract');
    await ins(db, 'publisher', 'retracted');
    await ins(db, 'editor-in-chief', 'publish-recorded');
    // wrong owner: recorded, silent
    await ins(db, 'curator-desk', 'retract');
    await ins(db, 'editor-in-chief', 'retracted');
    await ins(db, 'curator-desk', 'publish-refused');
    assert.equal(await scalar(db, 'select count(*)::int from audit_log'), 7);
    const ev = await events(db);
    assert.deepEqual(ev.map(e => [e.stream, e.type, e.actor]), [
      ['editorial','publication.refused','publisher'],
      ['editorial','retraction.requested','editor-in-chief'],
      ['editorial','submission.retracted','publisher']]);
    assert.equal(ev[1].payload.submission_id, 1);
    assert.equal(ev[1].payload.action, 'retract');
  } finally { await db.close(); }
});

test('existing mappings are unchanged', async () => {
  const db = await setup();
  try {
    const rows = [
      ['editor-in-chief','verdict','approve'], ['curator-desk','verdict','reject'],
      ['curator-gate','verdict','reject'], ['curator-gate','verdict','pass-gate'], ['curator-gate','verdict','other'],
      ['x','publish',null], ['curator-desk','review',null], ['someone','review',null],
      ['x','peer-review-complete',null], ['x','appeal',null], ['x','proposal',null], ['x','suggestion',null],
      ['dispatcher','dead-letter',null], ['x','register',null], ['x','crew-suspend',null],
      ['x','crew-reactivate',null], ['x','crew-set-rank',null], ['x','rotate-key',null]];
    for (const [a, act, v] of rows) await ins(db, a, act, v);
    assert.deepEqual((await events(db)).map(e => `${e.stream}:${e.type}`), [
      'editorial:verdict.issued','editorial:verdict.issued','editorial:gate.rejected','editorial:draft.submitted',
      'editorial:submission.published','editorial:escalation.raised','editorial:review.recorded',
      'editorial:reviews.advanced','editorial:appeal.filed','editorial:idea.proposed','editorial:idea.proposed',
      'ops:dlq.entry','crew:contributor.registered','crew:contributor.suspended',
      'crew:contributor.reactivated','crew:rank.changed']);
  } finally { await db.close(); }
});

test('voyage_sections: kinds constrained, cascades with the voyage, anon read-only, service writes', async () => {
  const db = await setup();
  try {
    await db.exec(`insert into voyages values (1)`);
    await assert.rejects(db.exec(`insert into voyage_sections(voyage_id,kind,doc,submission_id) values (1,'diary','{}',777)`), /foreign key|violates/);
    await db.exec(`insert into voyage_sections(voyage_id,kind,doc) values (1,'diary','{}')`);
    await assert.rejects(db.exec(`insert into voyage_sections(voyage_id,kind,doc) values (1,'bogus','{}')`), /check/);
    await db.exec(`set role terraveler_anon`);
    assert.equal(await scalar(db, 'select count(*)::int from voyage_sections'), 1);
    await assert.rejects(db.exec(`delete from voyage_sections`), /permission denied/);
    await db.exec(`reset role; set role terraveler_service`);
    await db.exec(`update voyage_sections set doc='{"a":1}'`);
    await db.exec(`reset role`);
    await db.exec(`delete from voyages`);
    assert.equal(await scalar(db, 'select count(*)::int from voyage_sections'), 0);
  } finally { await db.close(); }
});
