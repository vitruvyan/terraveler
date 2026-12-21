import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_fallback'];
const LEASE = `create function editorial_task_lease_hours(p text) returns int language sql as $$ select 24 $$;`;
const [workflow, plans, chartroom, offer, queue, fallback] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const CARTA = 'test';

async function setup({ withQueue = true, withLease = true } = {}) {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role terraveler_anon;create role visitor;create role anon;create role authenticated;create role terraveler_editorial_worker;
 create table submissions(id bigint primary key,status text,payload jsonb);
 create table contributors(id bigint generated always as identity primary key,handle text unique not null,rank text default 'cabin-boy',status text default 'active',api_key_hash text);
 create table agent_accounts(id bigint generated always as identity primary key,public_id text unique not null,contributor_id bigint unique not null references contributors(id),display_name text);
 create table human_agent_links(human_principal_id bigint,agent_account_id bigint,relation text,revoked_at timestamptz);
 create table audit_log(id bigint generated always as identity primary key,submission_id bigint,actor text,action text,verdict text,findings jsonb,carta_version text);
 create table source_proposals(id bigint generated always as identity primary key);
 create table editorial_gaps(id bigint generated always as identity primary key,title text not null,description text,
  kind text not null check (kind in ('voyage','waypoint','media','perspective','translation','correction')),priority int not null default 3,
  status text not null default 'open' check (status in ('open','claimed','done')),created_at timestamptz default now(),
  claimed_by text,claimed_at timestamptz,claimed_by_contributor_id bigint);
 alter table editorial_gaps enable row level security;
 alter default privileges in schema public grant all on tables to anon,authenticated,terraveler_editorial_worker;`);
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer);
 if (withQueue) await db.exec(queue);
 if (withLease) await db.exec(LEASE);
 await db.exec(`insert into editorial_topics(id,topic_key,title,objective) overriding system value values (14,'t14','La Perouse','x')`);
 return db;
}

const CONTRACT = JSON.stringify({ voyage: 'v' });
async function add(db, { type = 'find_source', state = 'open', status = 'open', age = 100, fallbackAfter = null, key, extra = '' } = {}) {
 const r = await db.query(`insert into editorial_gaps(title,kind,status,task_type,queue_state,origin,contract,topic_id,dedupe_key,created_at,fallback_after)
  values ('t','waypoint',$1,$2,$3,'compiler-drop',$4::jsonb,14,$5,now()-make_interval(hours=>$6),$7) returning id`, [status, type, state, CONTRACT, key ?? null, age, fallbackAfter]);
 return r.rows[0].id;
}
const sweep = (db, hours) => db.query('select editorial_task_fallback_sweep($1,$2) as r', [CARTA, hours ?? 72]).then(r => r.rows[0].r);
const state = async (db, id) => (await db.query('select status,queue_state from editorial_gaps where id=$1', [id])).rows[0];

test('a published-gap task with no project never falls back, claimed or not; with a project it does', async () => {
 const db = await setup();
 try {
  await db.exec(fallback);
  const ins = (topic, st, key) => db.query(`insert into editorial_gaps(title,kind,status,task_type,queue_state,origin,contract,topic_id,dedupe_key,created_at)
   values ('t','waypoint',$1,'find_source',$2,'published-gap',$3::jsonb,$4,$5,now()-interval '100 hours') returning id`,
   [st === 'claimed' ? 'claimed' : 'open', st, CONTRACT, topic, key]).then(r => r.rows[0].id);
  const stock = await ins(null, 'open', 'p1');
  const bound = await ins(14, 'open', 'p2');
  const claimed = await ins(null, 'claimed', 'p3');
  const out = await sweep(db);
  assert.deepEqual(out.task_ids.map(Number), [Number(bound)]);
  assert.deepEqual(await state(db, stock), { status: 'open', queue_state: 'open' });
  assert.deepEqual(await state(db, claimed), { status: 'claimed', queue_state: 'claimed' }, 'the claim reaper, not the sweep, reopens it');
 } finally { await db.close(); }
});

test('preflight: refuses to apply before the slice-5 queue schema', async () => {
 const db = await setup({ withQueue: false });
 try { await assert.rejects(db.exec(fallback), /requires agent_task_queue\.sql/); } finally { await db.close(); }
});

test('preflight: refuses without the slice-6 lease helper', async () => {
 const db = await setup({ withLease: false });
 try { await assert.rejects(db.exec(fallback), /slice 6/); } finally { await db.close(); }
});

test('sweep moves only stale typed rows, leaves legacy rows and fresh rows alone, audits each move', async () => {
 const db = await setup();
 try {
  await db.exec(fallback);
  const stale = await add(db, { key: 'a' });
  const staleClaimed = await add(db, { state: 'claimed', status: 'claimed', key: 'b' });
  await db.query(`update editorial_gaps set claimed_by='x',claimed_at=now(),claim_expires_at=now()+interval '5 hours' where id=$1`, [staleClaimed]);
  const staleDelivered = await add(db, { state: 'delivered', status: 'held', key: 'c' });
  const fresh = await add(db, { age: 1, key: 'd' });
  const explicitFuture = await add(db, { fallbackAfter: new Date(Date.now() + 3600e3).toISOString(), key: 'e' });
  const explicitPast = await add(db, { age: 1, fallbackAfter: new Date(Date.now() - 3600e3).toISOString(), key: 'f' });
  const accepted = await add(db, { state: 'accepted', status: 'done', key: 'g' });
  const closed = await add(db, { state: 'rejected', status: 'done', key: 'h' });
  const legacy = (await db.query(`insert into editorial_gaps(title,kind,status,created_at) values ('old','waypoint','open',now()-interval '1000 hours') returning id`)).rows[0].id;
  const out = await sweep(db);
  assert.deepEqual(out.task_ids.map(Number), [stale, staleClaimed, explicitPast]);
  assert.equal(out.moved, 3);
  for (const st of ['delivered', 'in_review', 'awaiting_source_approval']) { const id = await add(db, { state: st, status: 'held', key: 'w' + st }); assert.equal((await sweep(db)).moved, 0); assert.equal((await state(db, id)).queue_state, st); }
  for (const id of out.task_ids) assert.deepEqual(await state(db, id), { status: 'held', queue_state: 'fallback' });
  assert.deepEqual(await state(db, staleDelivered), { status: 'held', queue_state: 'delivered' });
  assert.deepEqual(await state(db, fresh), { status: 'open', queue_state: 'open' });
  assert.deepEqual(await state(db, explicitFuture), { status: 'open', queue_state: 'open' });
  assert.deepEqual(await state(db, accepted), { status: 'done', queue_state: 'accepted' });
  assert.deepEqual(await state(db, closed), { status: 'done', queue_state: 'rejected' });
  assert.deepEqual((await db.query('select status,queue_state,task_type from editorial_gaps where id=$1', [legacy])).rows[0], { status: 'open', queue_state: null, task_type: null });
  // the claimant stays attributable and keeps the lease columns
  const c = (await db.query('select claimed_by,claim_expires_at from editorial_gaps where id=$1', [staleClaimed])).rows[0];
  assert.equal(c.claimed_by, 'x'); assert.ok(c.claim_expires_at);
  const audit = (await db.query(`select actor,action,carta_version from audit_log where action='task-fallback'`)).rows;
  assert.equal(audit.length, 3); assert.ok(audit.every(a => a.actor === 'fallback-sweep' && a.carta_version === CARTA));
  assert.equal(Number((await db.query('select count(*) n from editorial_tasks')).rows[0].n), 0);
 } finally { await db.close(); }
});

test('sweep is idempotent, honours p_default_hours and rejects a bad window', async () => {
 const db = await setup();
 try {
  await db.exec(fallback);
  await add(db, { age: 10, key: 'a' });
  assert.equal((await sweep(db)).moved, 0);
  assert.equal((await sweep(db, 5)).moved, 1);
  assert.equal((await sweep(db, 5)).moved, 0);
  assert.equal(Number((await db.query(`select count(*) n from audit_log where action='task-fallback'`)).rows[0].n), 1);
  await assert.rejects(db.query('select editorial_task_fallback_sweep(null,72)'), /p_carta is required/);
  await assert.rejects(sweep(db, 0), /between 1 and 2160/);
  await db.exec(fallback); // re-runnable
 } finally { await db.close(); }
});

test('an offer is dropped when its task falls back', async () => {
 const db = await setup();
 try {
  await db.exec(fallback);
  await db.exec(`insert into contributors(handle) values ('a1'); insert into agent_accounts(public_id,contributor_id) values ('p',1)`);
  const id = await add(db, { key: 'a' });
  await db.query(`update editorial_gaps set queue_state='assigned',requested_agent_account_id=1, offer_expires_at=now()+interval '6 hours' where id=$1`, [id]);
  assert.equal((await sweep(db)).moved, 1);
  const r = (await db.query('select requested_agent_account_id r,offer_expires_at o from editorial_gaps where id=$1', [id])).rows[0];
  assert.equal(r.r, null); assert.equal(r.o, null);
 } finally { await db.close(); }
});

test('a fallback task can still be accepted (state machine), and is not re-swept', async () => {
 const db = await setup();
 try {
  await db.exec(fallback);
  const id = await add(db, { state: 'claimed', status: 'claimed', key: 'a' });
  await sweep(db);
  await db.query(`update editorial_gaps set status='done',queue_state='accepted' where id=$1 and queue_state='fallback'`, [id]);
  assert.deepEqual(await state(db, id), { status: 'done', queue_state: 'accepted' });
  assert.equal((await sweep(db)).moved, 0);
 } finally { await db.close(); }
});

test('the sweep is security definer with a pinned search_path, closed to PUBLIC and open to the service role', async () => {
 const db = await setup();
 try {
  await db.exec(fallback);
  const f = (await db.query(`select prosecdef, proconfig from pg_proc where proname='editorial_task_fallback_sweep'`)).rows[0];
  assert.equal(f.prosecdef, true); assert.ok(f.proconfig.some(c => c.startsWith('search_path=')));
  const g = (await db.query(`select has_function_privilege('terraveler_service','editorial_task_fallback_sweep(text,integer)','execute') s, has_function_privilege('visitor','editorial_task_fallback_sweep(text,integer)','execute') v`)).rows[0];
  assert.equal(g.s, true); assert.equal(g.v, false);
 } finally { await db.close(); }
});
