// supabase/lifecycle_timestamps.sql and supabase/editorial_worker_heartbeat.sql
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const [lifecycle, heartbeat] = await Promise.all(['lifecycle_timestamps', 'editorial_worker_heartbeat'].map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];

async function base() {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role anon;create role authenticated;create role terraveler_anon;
 create table source_proposals(id bigint generated always as identity primary key,target_url text,status text default 'submitted');
 create table source_proposal_intents(id bigint generated always as identity primary key,proposal_id bigint references source_proposals(id),"timestamp" timestamptz default now());
 create table editorial_pipeline_runs(id bigint generated always as identity primary key,
  state text not null check(state in ('researching','writing','reviewing','awaiting-editor','attention')),
  created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp());`);
 return db;
}

test('source_proposals.created_at: backfilled from the earliest intent, NULL when there is none, default now() after', async () => {
 const db = await base();
 try {
  await db.exec(`insert into source_proposals(target_url) values('a'),('b'),('c');
   insert into source_proposal_intents(proposal_id,"timestamp") values(1,'2026-11-02T10:00:00Z'),(1,'2026-11-01T09:00:00Z'),(2,'2026-11-05T00:00:00Z');`);
  await db.exec(lifecycle); await db.exec(lifecycle);
  const r = (await db.query('select id, created_at from source_proposals order by id')).rows;
  assert.equal(r[0].created_at.toISOString(), '2026-11-01T09:00:00.000Z');
  assert.equal(r[1].created_at.toISOString(), '2026-11-05T00:00:00.000Z');
  assert.equal(r[2].created_at, null, 'no intent, no honest date');
  await db.exec("insert into source_proposals(target_url) values('d')");
  assert.ok(await scalar(db, "select created_at from source_proposals where target_url='d'"));
  await db.exec(lifecycle);
  assert.equal((await db.query('select created_at from source_proposals where id=1')).rows[0].created_at.toISOString(), '2026-11-01T09:00:00.000Z', 'a re-run does not overwrite');
 } finally { await db.close(); }
});

test('editorial_pipeline_runs.state_changed_at: backfill from updated_at, then moved only by a state change', async () => {
 const db = await base();
 try {
  await db.exec(`insert into editorial_pipeline_runs(state,created_at,updated_at) values('researching','2026-11-01T00:00:00Z','2026-11-03T00:00:00Z')`);
  await db.exec(lifecycle); await db.exec(lifecycle);
  const at = async () => (await db.query('select state_changed_at from editorial_pipeline_runs where id=1')).rows[0].state_changed_at;
  assert.equal((await at()).toISOString(), '2026-11-03T00:00:00.000Z');
  await db.exec("update editorial_pipeline_runs set updated_at = now() where id = 1");
  assert.equal((await at()).toISOString(), '2026-11-03T00:00:00.000Z', 'touching another column does not move it');
  await db.exec("update editorial_pipeline_runs set state = 'researching' where id = 1");
  assert.equal((await at()).toISOString(), '2026-11-03T00:00:00.000Z', 'same state, same timestamp');
  await db.exec("update editorial_pipeline_runs set state = 'writing' where id = 1");
  assert.ok((await at()) > new Date('2026-11-04T00:00:00Z'));
  await db.exec("insert into editorial_pipeline_runs(state) values('researching')");
  assert.ok(await scalar(db, 'select state_changed_at from editorial_pipeline_runs where id=2'));
 } finally { await db.close(); }
});

test('worker heartbeat: upsert per worker and role, health read, validation, grants', async () => {
 const db = new PGlite();
 try {
  await db.exec('create role terraveler_service;create role anon;create role authenticated;create role terraveler_anon;create role terraveler_editorial_worker;');
  await db.exec(heartbeat); await db.exec(heartbeat);
  assert.equal(await scalar(db, "select editorial_worker_heartbeat('w1', array['research','writer'], 'abc1234')"), 2);
  assert.equal(await scalar(db, 'select count(*)::int from editorial_worker_heartbeats'), 2);
  const first = await scalar(db, "select min(last_seen_at) from editorial_worker_heartbeats");
  await db.exec("select editorial_worker_heartbeat('w1', array['research'], 'def5678'), editorial_worker_heartbeat('w2', array['reviewer'], null)");
  assert.equal(await scalar(db, 'select count(*)::int from editorial_worker_heartbeats'), 3, 'upsert, not append');
  const health = await scalar(db, 'select desk_worker_health()');
  assert.deepEqual(health.map(w => [w.worker_id, w.roles]), [['w1', ['research', 'writer']], ['w2', ['reviewer']]]);
  assert.ok(new Date(health[0].last_seen_at) >= new Date(first));
  assert.equal(health[1].code_sha, null);
  await assert.rejects(db.query("select editorial_worker_heartbeat('', array['x'])"), /invalid heartbeat/);
  await assert.rejects(db.query("select editorial_worker_heartbeat('w', array[]::text[])"), /invalid heartbeat/);
  await assert.rejects(db.query("select editorial_worker_heartbeat('w', array['x'], 'not a sha!')"), /code_sha/);
  for (const [fn, sig] of [['editorial_worker_heartbeat', 'text,text[],text'], ['desk_worker_health', '']])
   for (const [role, ok] of [['terraveler_service', true], ['terraveler_editorial_worker', fn === 'editorial_worker_heartbeat'], ['anon', false], ['authenticated', false], ['terraveler_anon', false]])
    assert.equal(await scalar(db, `select has_function_privilege('${role}','public.${fn}(${sig})','execute')`), ok, `${fn} ${role}`);
  await db.exec('set role terraveler_editorial_worker'); // the worker role can beat
  assert.equal(await scalar(db, "select editorial_worker_heartbeat('w3', array['writer'], null)"), 1);
  await assert.rejects(db.query('select desk_worker_health()'), /permission denied/);
  await db.exec('reset role');
  assert.equal(await scalar(db, "select has_table_privilege('terraveler_service','public.editorial_worker_heartbeats','select')"), false, 'writes only through the RPC');
 } finally { await db.close(); }
});
