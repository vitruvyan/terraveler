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
  await db.exec(workflow); await db.exec(pipeline);
  // Stand-ins for the preparation and plan-dispatch migrations: only the columns this migration reads.
  await db.exec(`create table editorial_plans(id bigint generated always as identity primary key, topic_id bigint, version int, request_id text unique);
   create table editorial_plan_preparations(request_id text primary key, topic_id bigint, expected_version int, plan_id bigint, resolved_url text, review jsonb, created_at timestamptz default now());
   create table editorial_graph_runs(id bigint generated always as identity primary key, topic_id bigint, plan_id bigint unique, request_id text);
   create table editorial_graph_status(topic_id bigint, state text, created_at timestamptz default now());
   create function editorial_dispatch_plan(bigint,bigint,text) returns jsonb language sql as $$ select '{}'::jsonb $$;`);
  await db.exec(migration);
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
    // desk puts the idea in the Desk's decision queue, even an approved one
    assert.equal((await record(db, 47, 'desk', { code: 'uncertain', confidence: 'low' })).status, 'human-review');
    assert.equal((await record(db, 35, 'desk', { code: 'uncertain', confidence: 'low' })).status, 'human-review');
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

test('gate and record: one batch per project through the plan path, a silent newsroom, the cap, no corpus', async () => {
  const silent = await setup({ heartbeat: false });
  try {
    await record(silent, 42, 'commission', { code: 'revise_published', voyage: 'boudeuse-1766', brief: 'Add French references.' });
    const t = (await one(silent, 'select editorial_dispatch_attach(42,$1)', [CARTA])).topic_id;
    assert.equal((await one(silent, 'select editorial_dispatch_gate($1,2,$2)', [t, CARTA])).reason, 'worker_silent');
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
    // a new voyage has no published corpus for plan dispatch to read
    assert.equal((await one(db, 'select editorial_dispatch_gate($1,2,$2)', [n, CARTA])).reason, 'needs_voyage_corpus');
    const g = await one(db, 'select editorial_dispatch_gate($1,1,$2)', [v, CARTA]);
    assert.equal(g.ok, true); assert.deepEqual(g.ideas, [42, 47]); assert.equal(g.expected_version, 0); assert.equal(g.voyage, 'boudeuse-1766');
    assert.match(g.batch, /^idea-dispatch-t\d+-[0-9a-f]{16}$/);
    await db.exec('reset role');
    assert.deepEqual(g.commissions, [{ idea: 42, brief: 'Add French references.' }, { idea: 47, brief: 'Fix a transcription at Tahiti.' }]);
    // a second gate call before any record resumes the same batch, whatever the Desk did meanwhile
    await db.exec('reset role');
    await db.exec(`update submissions set status='changes-requested' where id=47`);
    await db.exec('set role terraveler_service');
    const again = await one(db, 'select editorial_dispatch_gate($1,1,$2)', [v, CARTA]);
    assert.equal(again.batch, g.batch); assert.deepEqual(again.ideas, [42, 47]);
    // the runner prepared plan 1 and dispatched it as graph run 1
    await db.exec('reset role');
    await db.exec(`insert into editorial_plans(topic_id,version,request_id) values (${v},1,'${g.batch}');
                   insert into editorial_graph_runs(topic_id,plan_id,request_id) values (${v},1,'${g.batch}-run');`);
    await db.exec('set role terraveler_service');
    const rec = (b, o, plan, run) => db.query('select editorial_dispatch_record_start($1,$2,$3,$4,$5,$6,$7) as r', [v, b, o, plan, run, null, CARTA]).then(x => x.rows[0].r);
    await assert.rejects(rec('idea-dispatch-t1-0000000000000000', 'dispatched', 1, 1), /unknown batch/);
    await assert.rejects(rec(g.batch, 'dispatched', 1, null), /graph run/);
    assert.equal((await rec(g.batch, 'dispatched', 1, 1)).recorded, 2);
    assert.equal((await rec(g.batch, 'dispatched', 1, 1)).replayed, true);
    await assert.rejects(rec(g.batch, 'dispatch_failed', 1, null), /already recorded/);
    assert.equal((await one(db, 'select editorial_dispatch_gate($1,5,$2)', [v, CARTA])).reason, 'nothing_to_start');
    await db.exec('reset role');
    assert.equal(await one(db, "select count(*)::int from audit_log where action='dispatch-started'"), 2);
    // the cap counts opened batches: a further batch waits a day
    await record(db, 41, 'commission', { code: 'revise_published', voyage: 'boudeuse-1766', brief: 'Period imagery.' });
    await one(db, 'select editorial_dispatch_attach(41,$1)', [CARTA]);
    assert.equal((await one(db, 'select editorial_dispatch_gate($1,1,$2)', [v, CARTA])).reason, 'daily_cap');
    // a plan-pinned draft waiting for the editor holds the next batch back for a week
    await db.exec('reset role');
    await db.exec(`insert into editorial_graph_status(topic_id,state) values (${v},'awaiting-editor')`);
    assert.equal((await one(db, 'select editorial_dispatch_gate($1,5,$2)', [v, CARTA])).reason, 'draft_awaiting_editor');
    await db.exec(`update editorial_graph_status set created_at = now() - interval '8 days'`);
    assert.equal((await one(db, 'select editorial_dispatch_gate($1,5,$2)', [v, CARTA])).ok, true);
    // a batch that cannot be dispatched hands its ideas to the Desk queue
    const b41 = await one(db, 'select editorial_dispatch_gate($1,5,$2)', [v, CARTA]);
    await db.exec('set role terraveler_service');
    assert.equal((await rec(b41.batch, 'preparation_failed', null, null)).recorded, 1);
    await db.exec('reset role');
    assert.equal(await one(db, 'select status from submissions where id=41'), 'human-review');
    assert.equal(await one(db, "select count(*)::int from audit_log where action='dispatch-needs-desk'"), 1);
  } finally { await db.close(); }
});

test('rounds: a Desk referral the Editor-in-chief approved since is decided again, once per approval', async () => {
  const db = await setup();
  try {
    // An approval given before the referral does not answer it.
    await db.exec(`insert into audit_log(submission_id,actor,action,verdict) values (35,'editor-in-chief','verdict','approve')`);
    assert.equal((await record(db, 35, 'desk', { code: 'looks_like_instruction', confidence: 'low' })).status, 'human-review');
    await db.exec(`update submissions set status='approved' where id=35`);
    await assert.rejects(record(db, 35, 'tasks', { code: 'fills_published_gaps', voyage: 'boudeuse-1766',
      tasks: [{ kind: 'find_image', seq: 12 }], req: 'idea-dispatch:35:v1:r2' }), /already dispatched/);
    // The Editor-in-chief approves after the referral: round 2 is recorded and executed.
    await db.exec(`insert into audit_log(submission_id,actor,action,verdict) values (35,'editor-in-chief','verdict','approve')`);
    await db.exec('set role terraveler_service');
    const r = await record(db, 35, 'tasks', { code: 'fills_published_gaps', voyage: 'boudeuse-1766',
      tasks: [{ kind: 'find_image', seq: 12 }], req: 'idea-dispatch:35:v1:r2' });
    assert.equal(r.round, 2); assert.equal(r.status, 'approved');
    assert.equal((await record(db, 35, 'tasks', { code: 'fills_published_gaps', voyage: 'boudeuse-1766',
      tasks: [{ kind: 'find_image', seq: 12 }], req: 'idea-dispatch:35:v1:r2' })).replayed, true);
    // The latest round is the one attached.
    assert.ok((await one(db, 'select editorial_dispatch_attach(35,$1)', [CARTA])).topic_id);
    // A settled idea is never decided again, whatever the Desk does later.
    await db.exec('reset role');
    await db.exec(`insert into audit_log(submission_id,actor,action,verdict) values (35,'editor-in-chief','verdict','approve')`);
    await assert.rejects(record(db, 35, 'reject', { code: 'already_covered', req: 'idea-dispatch:35:v1:r3' }), /already dispatched/);
    // and a later round never closes an idea he approved after the referral
    await db.exec(`update submissions set status='approved' where id=47`);
    await record(db, 47, 'desk', { code: 'uncertain', confidence: 'low' });
    await db.exec(`update submissions set status='approved' where id=47;
      insert into audit_log(submission_id,actor,action,verdict) values (47,'editor-in-chief','verdict','approve')`);
    await assert.rejects(record(db, 47, 'reject', { code: 'already_covered', req: 'idea-dispatch:47:v1:r2' }), /only he can close it/);
    assert.deepEqual((await db.query('select round, decision from editorial_idea_dispatch where submission_id=35 order by round')).rows,
      [{ round: 1, decision: 'desk' }, { round: 2, decision: 'tasks' }]);
    // Re-applying the migration keeps the rounds.
    await db.exec(migration);
    assert.equal(await one(db, 'select count(*)::int from editorial_idea_dispatch where submission_id=35'), 2);
  } finally { await db.close(); }
});

test('rounds: an install from before rounds is migrated in place', async () => {
  const db = await setup();
  try {
    await record(db, 42, 'desk', { code: 'uncertain', confidence: 'low' });
    // Rebuild the old shape: unique submission_id, no round column.
    await db.exec(`drop index editorial_idea_dispatch_round_key;
      alter table editorial_idea_dispatch drop column round;
      alter table editorial_idea_dispatch add constraint editorial_idea_dispatch_submission_id_key unique (submission_id);`);
    await db.exec(migration);
    assert.equal(await one(db, 'select round from editorial_idea_dispatch where submission_id=42'), 1);
    await db.exec(`update submissions set status='approved' where id=42;
      insert into audit_log(submission_id,actor,action,verdict) values (42,'editor-in-chief','verdict','approve')`);
    assert.equal((await record(db, 42, 'commission', { code: 'revise_published', voyage: 'boudeuse-1766', brief: 'Add French references.',
      req: 'idea-dispatch:42:v1:r2' })).round, 2);
  } finally { await db.close(); }
});
