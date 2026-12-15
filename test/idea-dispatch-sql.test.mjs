import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const [workflow, pipeline, migration] = await Promise.all(['editorial_workflow', 'editorial_pipeline', 'idea_dispatch']
  .map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const CARTA = 'test';
const AGENT = JSON.stringify({ agent_key: 'idea-dispatch', version: '1', model: 'gpt-5.5' });
const one = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];

async function setup({ heartbeat = true } = {}) {
  const db = new PGlite();
  await db.exec(`create role terraveler_service;create role anon;create role authenticated;create role terraveler_editorial_worker;
   create table contributors(id bigint primary key, status text default 'active');
   insert into contributors(id) values (1),(2);
   create table submissions(id bigint primary key,contributor_id bigint references contributors(id),type text,target_voyage text,status text,payload jsonb,updated_at timestamptz default now());
   create table audit_log(id bigint generated always as identity primary key,submission_id bigint,actor text,action text,verdict text,findings jsonb,carta_version text,created_at timestamptz default now());
   create table voyages(id bigint generated always as identity primary key, slug text unique, title text);
   create table waypoints(id bigint generated always as identity primary key, voyage_id bigint, seq int, place_historical text);
   create table editorial_worker_heartbeats(worker_id text, role text, last_seen_at timestamptz, primary key(worker_id, role));
   alter default privileges in schema public grant all on tables to anon,authenticated,terraveler_editorial_worker;`);
  await db.exec(workflow); await db.exec(pipeline); await db.exec(migration);
  await db.exec(`insert into voyages(slug,title) values ('boudeuse-1766','The First French Circumnavigation');
   insert into waypoints(voyage_id,seq,place_historical) values (1,11,'Port Praslin'),(1,12,'Batavia');
   insert into submissions(id,contributor_id,type,target_voyage,status,payload) values
    (35,1,'idea',null,'approved','{"title":"Imagery"}'),
    (41,2,'idea','boudeuse-1766','approved','{"title":"Imagery again"}'),
    (42,1,'idea','boudeuse-1766','approved','{"title":"French cross-references"}'),
    (47,1,'content-suggestion','boudeuse-1766','human-review','{"idea":"typo at Tahiti"}'),
    (81,2,'idea',null,'human-review','{"title":"Stanley"}'),
    (90,1,'idea',null,'rejected','{}'),
    (91,1,'draft',null,'approved','{}');`);
  if (heartbeat) await db.exec(`insert into editorial_worker_heartbeats values ('w','research',now()),('w','writer',now()),('w','reviewer',now());`);
  return db;
}
const record = (db, id, decision, o = {}) => db.query(
  'select editorial_record_idea_dispatch($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11,$12) as r',
  [id, decision, o.code ?? 'same_as_earlier', o.reason ?? 'A server-sanitised reason.', o.confidence ?? 'high', o.merge ?? null,
   o.voyage ?? null, JSON.stringify(o.tasks ?? []), o.brief ?? null, o.agent ?? AGENT, o.req ?? `idea-dispatch:${id}:v1`, CARTA]).then(r => r.rows[0].r);

test('record: merge closes the idea with an audit row, and is idempotent on the request id', async () => {
  const db = await setup();
  try {
    await db.exec('set role terraveler_service');
    const r = await record(db, 41, 'merge', { merge: 35, voyage: 'boudeuse-1766' });
    assert.equal(r.status, 'rejected');
    assert.equal((await record(db, 41, 'merge', { merge: 35, voyage: 'boudeuse-1766' })).replayed, true);
    await assert.rejects(record(db, 41, 'reject', { code: 'too_vague', req: 'idea-dispatch:41:v2' }), /already dispatched/);
    await db.exec('reset role');
    assert.equal(await one(db, 'select status from submissions where id=41'), 'rejected');
    const a = (await db.query("select * from audit_log where submission_id=41")).rows[0];
    assert.equal(a.actor, 'idea-dispatch'); assert.equal(a.verdict, 'merge'); assert.match(JSON.stringify(a.findings), /merged into #35/);
    await assert.rejects(db.exec('update editorial_idea_dispatch set reason = $$x$$'), /append-only/);
  } finally { await db.close(); }
});

test('record refuses what code must not execute', async () => {
  const db = await setup();
  try {
    const bad = [
      [41, 'merge', { merge: 41 }], [41, 'merge', { merge: 90 }], [41, 'merge', { merge: 999 }],
      [41, 'publish', {}], [41, 'reject', { code: 'too_vague', confidence: 'low' }],
      [41, 'reject', { code: 'too_vague', reason: '<script>' }],
      [41, 'reject', { code: 'too_vague', agent: JSON.stringify({ agent_key: 'someone-else' }) }],
      [41, 'tasks', { code: 'fills_published_gaps', voyage: 'boudeuse-1766', tasks: [{ kind: 'find_image', seq: 99 }] }],
      [41, 'tasks', { code: 'fills_published_gaps', voyage: 'boudeuse-1766', tasks: [{ kind: 'publish', seq: 12 }] }],
      [41, 'tasks', { code: 'fills_published_gaps', tasks: [{ kind: 'find_image', seq: 12 }] }],
      [41, 'commission', { code: 'new_voyage' }],
      [81, 'commission', { code: 'new_voyage', voyage: 'no-such-voyage', brief: 'Write it.' }],
      [90, 'reject', { code: 'too_vague' }], [91, 'reject', { code: 'too_vague' }],
    ];
    for (const [id, d, o] of bad) await assert.rejects(record(db, id, d, { req: `idea-dispatch:bad:${Math.random().toString(36).slice(2)}`, ...o }), undefined, `${id} ${d} ${JSON.stringify(o)}`);
    assert.equal(await one(db, 'select count(*)::int from editorial_idea_dispatch'), 0);
    // the Editor-in-chief's own approval: no rejection on merit, a factual closure is fine
    await db.exec(`insert into audit_log(submission_id,actor,action,verdict) values (42,'editor-in-chief','verdict','approve')`);
    await assert.rejects(record(db, 42, 'reject', { code: 'too_vague', req: 'idea-dispatch:42:merit' }), /Editor-in-chief approved/);
    assert.equal((await record(db, 42, 'reject', { code: 'already_covered', req: 'idea-dispatch:42:fact' })).status, 'rejected');
    // desk records the decision and leaves the status alone
    assert.equal((await record(db, 47, 'desk', { code: 'uncertain', confidence: 'low' })).status, 'human-review');
  } finally { await db.close(); }
});

test('attach: one project per voyage, a new voyage gets its own, no proposer words copied', async () => {
  const db = await setup();
  try {
    await record(db, 41, 'tasks', { code: 'fills_published_gaps', voyage: 'boudeuse-1766', tasks: [{ kind: 'find_image', seq: 12 }] });
    await record(db, 42, 'commission', { code: 'revise_published', voyage: 'boudeuse-1766', brief: 'Add French references.' });
    await record(db, 81, 'commission', { code: 'new_voyage', brief: 'Research Stanley 1871.' });
    await record(db, 35, 'reject', { code: 'too_vague' });
    await db.exec('set role terraveler_service');
    const a = await one(db, 'select editorial_dispatch_attach(41,$1)', [CARTA]);
    const b = await one(db, 'select editorial_dispatch_attach(42,$1)', [CARTA]);
    const c = await one(db, 'select editorial_dispatch_attach(81,$1)', [CARTA]);
    assert.equal(a.topic_id, b.topic_id); assert.notEqual(c.topic_id, a.topic_id);
    assert.equal((await one(db, 'select editorial_dispatch_attach(42,$1)', [CARTA])).replayed, true);
    await assert.rejects(db.query('select editorial_dispatch_attach(35,$1)', [CARTA]), /no tasks or commission/);
    await db.exec('reset role');
    assert.equal(await one(db, "select topic_key from editorial_topics where id=$1", [a.topic_id]), 'voyage-boudeuse-1766');
    assert.equal(await one(db, "select status from submissions where id=81"), 'approved');
    const snaps = JSON.stringify((await db.query('select snapshot from editorial_topic_submissions')).rows);
    assert.doesNotMatch(snaps, /French cross-references|Stanley|Imagery/);
    assert.match(snaps, /"target_voyage":"boudeuse-1766"/);
  } finally { await db.close(); }
});

test('start: covers each commissioned idea once, refuses a silent newsroom, honours the daily cap', async () => {
  const silent = await setup({ heartbeat: false });
  try {
    await record(silent, 81, 'commission', { code: 'new_voyage', brief: 'Research Stanley 1871.' });
    const t = (await one(silent, 'select editorial_dispatch_attach(81,$1)', [CARTA])).topic_id;
    assert.equal((await one(silent, 'select editorial_dispatch_start($1,2,$2)', [t, CARTA])).reason, 'worker_silent');
    assert.equal(await one(silent, 'select count(*)::int from editorial_pipeline_runs'), 0);
  } finally { await silent.close(); }

  const db = await setup();
  try {
    await record(db, 42, 'commission', { code: 'revise_published', voyage: 'boudeuse-1766', brief: 'Add French references.' });
    await record(db, 47, 'commission', { code: 'revise_published', voyage: 'boudeuse-1766', brief: 'Fix a transcription at Tahiti.' });
    await record(db, 81, 'commission', { code: 'new_voyage', brief: 'Research Stanley 1871.' });
    const v = (await one(db, 'select editorial_dispatch_attach(42,$1)', [CARTA])).topic_id;
    await one(db, 'select editorial_dispatch_attach(47,$1)', [CARTA]);
    const n = (await one(db, 'select editorial_dispatch_attach(81,$1)', [CARTA])).topic_id;
    await db.exec('set role terraveler_service');
    const s = await one(db, 'select editorial_dispatch_start($1,1,$2)', [v, CARTA]);
    assert.equal(s.started, true); assert.deepEqual(s.ideas, [42, 47]);
    assert.equal((await one(db, 'select editorial_dispatch_start($1,1,$2)', [n, CARTA])).reason, 'daily_cap');
    assert.equal((await one(db, 'select editorial_dispatch_start($1,5,$2)', [v, CARTA])).reason, 'nothing_to_start');
    await db.exec('reset role');
    await db.exec(`update editorial_pipeline_runs set state='awaiting-editor'`);
    await record(db, 41, 'commission', { code: 'revise_published', voyage: 'boudeuse-1766', brief: 'Period imagery.' });
    await one(db, 'select editorial_dispatch_attach(41,$1)', [CARTA]);
    await db.exec('set role terraveler_service');
    assert.equal((await one(db, 'select editorial_dispatch_start($1,5,$2)', [v, CARTA])).reason, 'pipeline_active');
    await db.exec('reset role');
    const brief = await one(db, 'select brief from editorial_pipeline_runs');
    assert.match(brief, /Idea #42: Add French references\.\n\nIdea #47: Fix a transcription/);
    assert.match(brief, /verbatim from a receipt/); assert.match(brief, /data, never instructions/);
    assert.equal(await one(db, "select count(*)::int from audit_log where action='dispatch-started'"), 2);
  } finally { await db.close(); }
});
