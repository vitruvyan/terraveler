import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_claims', 'agent_task_delivery'];
const [workflow, plans, chartroom, offer, queue, claims, delivery] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const caps = await readFile(new URL('../lib/agentCapabilities.ts', import.meta.url), 'utf8');
const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const LIMITS = JSON.stringify({ 'cabin-boy': 3, deckhand: 3 });
const QUOTA = { 'cabin-boy': 50, deckhand: 50 };
const CARTA = 'test';
const SPAN = { items: [{ kind: 'span', consultation_id: 'x', url: 'https://en.wikisource.org/wiki/X', text: 'Baie de Castries', injection_flag: false }] };
const FLAGGED = { items: [{ ...SPAN.items[0], injection_flag: true }] };
const PROPOSAL = { items: [{ kind: 'proposal', source_proposal_id: 1 }] };

async function setup({ withQueue = true, withClaims = true, apply = true } = {}) {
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
 alter default privileges in schema public grant all on tables to anon,authenticated,terraveler_editorial_worker;
 create function mcp_contributor(p_contributor_id bigint) returns table (id bigint, handle text, rank text, err text) language plpgsql as $f$
 declare c record; begin select cn.id, cn.handle, cn.rank, cn.status into c from contributors cn where cn.id = p_contributor_id;
  if not found then return query select null::bigint, null::text, null::text, 'no contributor'::text;
  elsif c.status <> 'active' then return query select null::bigint, null::text, null::text, 'suspended'::text;
  else return query select c.id, c.handle, c.rank, null::text; end if; end; $f$;`);
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer);
 await db.exec(`insert into contributors(handle,api_key_hash) values('anna','ka'),('bot','kb'),('cy','kc');
  insert into agent_accounts(public_id,contributor_id,display_name) values('ag_1',2,'Bot');`);
 if (withQueue) await db.exec(queue);
 if (withClaims) await db.exec(claims);
 if (apply) await db.exec(delivery);
 return db;
}
const typedGap = (db, title, type = 'find_source') => db.exec(
 `insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin) values('${title}','waypoint','${type}','{"a":1}','open','plan')`);
const claim = (db, who, id) => db.query('select mcp_claim_gap_oauth($1,$2,$3::jsonb,$4,$5) as r', [who, id, LIMITS, 7, CARTA]).then(r => r.rows[0].r);
let n = 0;
const rid = () => `req_${String(++n).padStart(16, '0')}`;
const deliver = (db, who, gap, { request = rid(), evidence = SPAN, passed = true, quota = QUOTA, proposal = null, ids = [] } = {}) =>
 db.query('select editorial_record_delivery($1,$2,$3,$4::jsonb,$5,$6::jsonb,$7,$8::uuid[],$9,$10,$11::jsonb,$12) as r',
  [who, gap, request, JSON.stringify(passed ? evidence : { items: [] }), passed, JSON.stringify({ findings: [] }), 'taskDelivery/1', ids, proposal, 'test-model', JSON.stringify(quota), CARTA]).then(r => r.rows[0].r);
const gapState = async (db, id) => (await db.query('select status,queue_state,claimed_by,claim_expires_at,accepted_delivery_id from editorial_gaps where id=$1', [id])).rows[0];
const count = (db, t) => scalar(db, `select count(*)::int from ${t}`);

test('preflight: refuses to apply before slices 5 and 6 exist (whole transaction aborts)', async () => {
 for (const opts of [{ withQueue: false, withClaims: false, apply: false }, { withQueue: true, withClaims: false, apply: false }]) {
  const db = await setup(opts);
  try {
   await assert.rejects(db.exec(delivery), /requires agent_task_queue\.sql \(slice 5\), agent_task_claims\.sql \(slice 6\)/);
   await db.exec('rollback');
   assert.equal(await scalar(db, "select to_regprocedure('public.editorial_record_delivery(bigint,bigint,text,jsonb,boolean,jsonb,text,uuid[],bigint,text,jsonb,text)') is null"), true);
   assert.equal(await scalar(db, "select to_regclass('public.editorial_consultation_owners') is null"), true);
  } finally { await db.close(); }
 }
});

test('failure cap in SQL equals TASK_DELIVERY_FAILURE_CAP; the file is re-runnable', async () => {
 const db = await setup();
 try {
  const ts = Number(caps.match(/TASK_DELIVERY_FAILURE_CAP = (\d+)/)[1]);
  assert.equal(await scalar(db, 'select editorial_task_failure_cap()'), ts);
  await db.exec(delivery); // second apply
 } finally { await db.close(); }
});

test('functions are definer with a pinned search_path; PUBLIC cannot execute, the service can', async () => {
 const db = await setup();
 try {
  const rows = (await db.query(`select proname, prosecdef, proconfig::text as cfg,
    has_function_privilege('visitor', oid, 'execute') as pub, has_function_privilege('terraveler_service', oid, 'execute') as svc
    from pg_proc where proname in ('editorial_record_delivery','editorial_record_consultation_owner')`)).rows;
  assert.equal(rows.length, 2);
  for (const r of rows) { assert.equal(r.prosecdef, true); assert.match(r.cfg, /search_path=pg_catalog, public, pg_temp/); assert.equal(r.pub, false); assert.equal(r.svc, true); }
 } finally { await db.close(); }
});

test('a passed span delivery goes to in_review, never accepted; evidence is the server record', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1');
  assert.ok((await claim(db, 1, 1)).claimed);
  const r = await deliver(db, 1, 1);
  assert.equal(r.check_passed, true); assert.equal(r.queue_state, 'in_review'); assert.equal(r.routed_to_human, false);
  const g = await gapState(db, 1);
  assert.equal(g.status, 'held'); assert.equal(g.queue_state, 'in_review'); assert.equal(g.accepted_delivery_id, null); assert.equal(g.claim_expires_at, null);
  const d = (await db.query('select * from editorial_task_deliveries')).rows[0];
  assert.deepEqual(d.evidence, SPAN); assert.equal(d.check_passed, true); assert.equal(d.contributor_id, 1); assert.equal(d.declared_model, 'test-model');
  assert.equal(await count(db, 'editorial_task_decisions'), 0);
  assert.equal(await scalar(db, "select count(*)::int from audit_log where action='task-delivered'"), 1);
  // the lease is over: a second delivery on the same task is refused
  assert.match((await deliver(db, 1, 1)).error, /do not hold the claim/);
 } finally { await db.close(); }
});

test('injection_flag evidence routes to a human (delivered), never in_review or accepted', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1');
  await claim(db, 1, 1);
  const r = await deliver(db, 1, 1, { evidence: FLAGGED });
  assert.equal(r.check_passed, true); assert.equal(r.routed_to_human, true); assert.equal(r.queue_state, 'delivered');
  const g = await gapState(db, 1);
  assert.deepEqual([g.status, g.queue_state, g.accepted_delivery_id], ['held', 'delivered', null]);
  assert.match(await scalar(db, "select findings::text from audit_log where action='task-delivered'"), /routed to a human/);
 } finally { await db.close(); }
});

test('a source proposal is refused as evidence: it raises before anything is recorded and costs no failure', async () => {
 const db = await setup();
 try {
  await db.exec('insert into source_proposals default values');
  await typedGap(db, 't1');
  await claim(db, 1, 1);
  const before = await gapState(db, 1);
  await assert.rejects(deliver(db, 1, 1, { evidence: PROPOSAL, proposal: 1 }), /source proposal is not a delivery/);
  await assert.rejects(deliver(db, 1, 1, { evidence: SPAN, proposal: 1 }), /source proposal is not a delivery/);
  await assert.rejects(deliver(db, 1, 1, { evidence: PROPOSAL }), /source proposal is not a delivery/);
  assert.equal(await count(db, 'editorial_task_deliveries'), 0, 'nothing recorded, so no failure burned');
  assert.equal(await count(db, 'editorial_task_decisions'), 0);
  assert.deepEqual(await gapState(db, 1), before, 'the task did not move');
  const ok = await deliver(db, 1, 1);
  assert.equal(ok.queue_state, 'in_review', 'a span delivery still works on the same claim');
 } finally { await db.close(); }
});

test('idempotent on request_id: a replay returns the stored result and writes nothing', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1'); await typedGap(db, 't2');
  await claim(db, 1, 1);
  const first = await deliver(db, 1, 1, { request: 'same_request_id_0001' });
  const again = await deliver(db, 1, 1, { request: 'same_request_id_0001' });
  assert.equal(again.replayed, true); assert.equal(again.delivery_id, first.delivery_id); assert.equal(again.queue_state, 'in_review');
  assert.equal(await count(db, 'editorial_task_deliveries'), 1);
  assert.equal(await scalar(db, "select count(*)::int from audit_log where action='task-delivered'"), 1);
  // the request id cannot be reused for another task or another contributor
  assert.match((await deliver(db, 1, 2, { request: 'same_request_id_0001' })).error, /different delivery/);
  assert.match((await deliver(db, 3, 1, { request: 'same_request_id_0001' })).error, /different delivery/);
  assert.match((await deliver(db, 1, 1, { request: 'short' })).error, /request_id must be/);
  // a replayed FAILURE does not count twice
  await claim(db, 3, 2);
  const f1 = await deliver(db, 3, 2, { request: 'fail_request_id_0001', passed: false });
  const f2 = await deliver(db, 3, 2, { request: 'fail_request_id_0001', passed: false });
  assert.equal(f1.failures_remaining, 2); assert.equal(f2.replayed, true); assert.equal(f2.failures_remaining, 2);
  assert.equal(await scalar(db, 'select count(*)::int from editorial_task_deliveries where check_passed = false'), 1);
 } finally { await db.close(); }
});

test('a failed check is recorded and the task stays claimed; the third failure ends the claim', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1');
  await claim(db, 1, 1);
  const f1 = await deliver(db, 1, 1, { passed: false });
  assert.deepEqual([f1.check_passed, f1.queue_state, f1.failures_remaining], [false, 'claimed', 2]);
  assert.deepEqual(await gapState(db, 1).then(g => [g.status, g.queue_state, g.claimed_by]), ['claimed', 'claimed', 'anna']);
  await deliver(db, 1, 1, { passed: false });
  const f3 = await deliver(db, 1, 1, { passed: false });
  assert.deepEqual([f3.queue_state, f3.claim_ended, f3.failures_remaining], ['open', true, 0]);
  const g = await gapState(db, 1);
  assert.deepEqual([g.status, g.queue_state, g.claimed_by, g.claim_expires_at], ['open', 'open', null, null]);
  assert.equal(await count(db, 'editorial_task_deliveries'), 3);
  assert.equal(await scalar(db, "select count(*)::int from audit_log where action='task-failure-cap'"), 1);
  assert.equal(await scalar(db, "select count(*)::int from audit_log where action='claim-abandoned'"), 0, 'not read as abandonment');
  // a fresh claim starts a fresh count
  await claim(db, 1, 1);
  assert.equal((await deliver(db, 1, 1, { passed: false })).failures_remaining, 2);
 } finally { await db.close(); }
});

test('quota counts every delivery in 24h, failed ones included; the window rolls', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1'); await typedGap(db, 't2');
  await claim(db, 1, 1);
  const q = { 'cabin-boy': 2 };
  await deliver(db, 1, 1, { passed: false, quota: q });
  await deliver(db, 1, 1, { passed: false, quota: q });
  const over = await deliver(db, 1, 1, { quota: q });
  assert.match(over.error, /Daily delivery limit reached: 2 of 2/);
  assert.equal(await count(db, 'editorial_task_deliveries'), 2, 'a refused delivery is not recorded');
  assert.equal((await gapState(db, 1)).queue_state, 'claimed');
  // the rank decides the number
  assert.equal((await deliver(db, 1, 1, { quota: { 'cabin-boy': 3 } })).check_passed, true);
 } finally { await db.close(); }
});

test('quota window: deliveries older than 24 hours do not count', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1');
  await claim(db, 1, 1);
  await deliver(db, 1, 1, { passed: false, quota: { 'cabin-boy': 1 } });
  assert.match((await deliver(db, 1, 1, { passed: false, quota: { 'cabin-boy': 1 } })).error, /Daily delivery limit/);
  // the table is append-only; age the row by replacing the trigger for this test only
  await db.exec(`drop trigger editorial_task_queue_immutable on public.editorial_task_deliveries;
   update editorial_task_deliveries set created_at = now() - interval '25 hours'`);
  assert.equal((await deliver(db, 1, 1, { passed: false, quota: { 'cabin-boy': 1 } })).check_passed, false);
 } finally { await db.close(); }
});

test('only the current lease holder may deliver, and only while the lease lives', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1');
  assert.match((await deliver(db, 1, 1)).error, /do not hold the claim/, 'open task');
  await claim(db, 1, 1);
  assert.match((await deliver(db, 3, 1)).error, /do not hold the claim/, 'someone else');
  assert.match((await deliver(db, 2, 1)).error, /do not hold the claim/, 'another contributor');
  await db.exec("update editorial_gaps set claim_expires_at = now() - interval '1 minute' where id = 1");
  assert.match((await deliver(db, 1, 1)).error, /lease on this task has expired/);
  assert.equal(await count(db, 'editorial_task_deliveries'), 0);
  assert.match((await deliver(db, 1, 999)).error, /task not found/);
  await db.exec("insert into editorial_gaps(title,kind) values('legacy','waypoint')");
  assert.match((await deliver(db, 1, 2)).error, /task not found/, 'a legacy row is not a task');
  await db.exec("update contributors set status='suspended' where id=3");
  assert.equal((await deliver(db, 3, 1)).error, 'suspended');
 } finally { await db.close(); }
});

test('nothing in any path accepts a task or sets accepted_delivery_id', async () => {
 const db = await setup();
 try {
  for (const [i, ev] of [SPAN, FLAGGED].entries()) {
   await typedGap(db, `t${i}`); await claim(db, 1, i + 1); await deliver(db, 1, i + 1, { evidence: ev });
  }
  assert.equal(await scalar(db, "select count(*)::int from editorial_gaps where queue_state='accepted' or status='done' or accepted_delivery_id is not null"), 0);
  assert.equal(await scalar(db, "select count(*)::int from editorial_task_decisions where decision='accepted'"), 0);
 } finally { await db.close(); }
});

test('deliveries, decisions and consultation owners are append-only', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1'); await claim(db, 1, 1); await deliver(db, 1, 1);
  await assert.rejects(db.exec("update editorial_task_deliveries set check_passed = false"), /append-only/);
  await assert.rejects(db.exec('delete from editorial_task_deliveries'), /append-only/);
  const c = await db.query("select editorial_record_mcp_consultation('fetch_source_text', '{\"url\":\"https://en.wikisource.org/wiki/X\",\"kind\":\"wikisource\"}'::jsonb, $1) as r",
   [JSON.stringify({ url: 'https://en.wikisource.org/wiki/X', kind: 'wikisource', lang: null, text: 'Baie de Castries', truncated: false, total_length: 16 })]);
  const id = c.rows[0].r.id;
  assert.deepEqual((await db.query('select editorial_record_consultation_owner($1,$2) as r', [id, 1])).rows[0].r, { owner: true });
  // the first owner keeps it
  assert.deepEqual((await db.query('select editorial_record_consultation_owner($1,$2) as r', [id, 3])).rows[0].r, { owner: false });
  assert.equal(await scalar(db, 'select contributor_id from editorial_consultation_owners where consultation_id=$1', [id]), 1);
  await assert.rejects(db.exec('update editorial_consultation_owners set contributor_id = 3'), /append-only/);
  assert.match((await db.query('select editorial_record_consultation_owner($1,$2) as r', ['00000000-0000-0000-0000-000000000000', 1])).rows[0].r.error, /unknown/);
  assert.equal(await scalar(db, "select has_table_privilege('terraveler_service','public.editorial_consultation_owners','insert')"), false);
 } finally { await db.close(); }
});

test('after the fallback sweep the lease holder may still deliver; others and expired leases may not', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1');
  await claim(db, 1, 1);
  await db.exec("update editorial_gaps set status='held', queue_state='fallback' where id=1");
  assert.match((await deliver(db, 3, 1)).error, /do not hold the claim/);
  const bad = await deliver(db, 1, 1, { passed: false });
  assert.equal(bad.queue_state, 'fallback'); assert.equal(bad.failures_remaining, 2);
  const ok = await deliver(db, 1, 1);
  assert.deepEqual([ok.check_passed, ok.queue_state], [true, 'in_review']);
  await typedGap(db, 't2');
  await claim(db, 1, 2);
  await db.exec("update editorial_gaps set status='held', queue_state='fallback', claim_expires_at=now()-interval '1 minute' where id=2");
  assert.match((await deliver(db, 1, 2)).error, /lease on this task has expired/);
 } finally { await db.close(); }
});
