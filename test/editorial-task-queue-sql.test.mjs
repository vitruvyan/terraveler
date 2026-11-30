import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue'];
const [workflow, plans, chartroom, offer, migration] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const contract = { voyage: 'la-perouse', waypoint_seq: 7 };
const typed = (extra = '') => `insert into editorial_gaps(title,kind,status,task_type,contract,queue_state,origin${extra ? ',' + extra.split('|')[0] : ''}) values('t','waypoint',%S,'find_source','{"a":1}',%Q,'plan'${extra ? ',' + extra.split('|')[1] : ''})`;
const addTyped = (db, status, state, extra) => db.exec(typed(extra).replace('%S', `'${status}'`).replace('%Q', `'${state}'`));

async function setup({ apply = true } = {}) {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role terraveler_anon;create role visitor;create role anon;create role authenticated;create role terraveler_editorial_worker;
 create table submissions(id bigint primary key,status text,payload jsonb);
 create table contributors(id bigint generated always as identity primary key,handle text unique not null,rank text default 'cabin-boy');
 create table agent_accounts(id bigint generated always as identity primary key,public_id text unique not null,contributor_id bigint unique not null references contributors(id),display_name text);
 create table human_agent_links(human_principal_id bigint,agent_account_id bigint,relation text,revoked_at timestamptz);
 create table audit_log(id bigint generated always as identity primary key);
 create table source_proposals(id bigint generated always as identity primary key);
 create table editorial_gaps(id bigint generated always as identity primary key,title text not null,description text,
  kind text not null check (kind in ('voyage','waypoint','media','perspective','translation','correction')),priority int not null default 3,
  status text not null default 'open' check (status in ('open','claimed','done')),created_at timestamptz default now(),claimed_by text,claimed_at timestamptz);
 alter table editorial_gaps enable row level security;
 alter default privileges in schema public grant all on tables to anon,authenticated,terraveler_editorial_worker;`);
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer);
 await db.exec(`insert into contributors(handle) values('anna'),('bot'); insert into agent_accounts(public_id,contributor_id,display_name) values('ag_1',2,'Bot');
  insert into editorial_topics(topic_key,title,objective) values('example','Example','Research');
  insert into editorial_gaps(title,kind,status,claimed_by) values('a','waypoint','open',null),('b','media','claimed','anna'),('c','voyage','done',null);`);
 if (apply) await db.exec(migration);
 return db;
}

test('migration is re-runnable and legacy rows are unchanged', async () => {
 const before = await setup({ apply: false });
 const legacy = 'select id,title,description,kind,priority,status,claimed_by,claimed_at from editorial_gaps order by id';
 const snap = (await before.query(legacy)).rows;
 const viewBefore = (await before.query('select * from chartroom_waypoints order by id')).rows;
 try {
  await before.exec(migration); await before.exec(migration);
  assert.deepEqual((await before.query(legacy)).rows, snap);
  assert.deepEqual((await before.query('select * from chartroom_waypoints order by id')).rows, viewBefore, 'view rows identical for legacy data, same columns and order');
  const typedCols = await scalar(before, 'select count(*)::int from editorial_gaps where task_type is not null or contract is not null or queue_state is not null or dedupe_key is not null');
  assert.equal(typedCols, 0);
 } finally { await before.close(); }
});

test('typed-row constraints', async () => {
 const db = await setup();
 try {
  await addTyped(db, 'open', 'open');
  await assert.rejects(db.exec("insert into editorial_gaps(title,kind,task_type) values('x','waypoint','bogus')"), /task_type_check/);
  await assert.rejects(db.exec("insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin) values('x','waypoint','find_source','{}','nope','plan')"), /queue_state_check|typed_/);
  await assert.rejects(db.exec("insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin) values('x','waypoint','find_source','{}','open','nowhere')"), /origin_check/);
  for (const q of [
   "insert into editorial_gaps(title,kind,task_type,queue_state,origin) values('x','waypoint','find_source','open','plan')",            // no contract
   "insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin) values('x','waypoint','find_source','[]','open','plan')", // contract not an object
   "insert into editorial_gaps(title,kind,task_type,contract,origin) values('x','waypoint','find_source','{}','plan')",                     // no queue_state
   "insert into editorial_gaps(title,kind,task_type,contract,queue_state) values('x','waypoint','find_source','{}','open')",               // no origin
  ]) await assert.rejects(db.exec(q), /typed_shape/);
  await assert.rejects(db.exec("insert into editorial_gaps(title,kind,status) values('x','waypoint','weird')"), /status_check/);
  // status/queue_state coherence (typed rows only)
  await assert.rejects(addTyped(db, 'claimed', 'delivered'), /typed_status_map/);
  await assert.rejects(addTyped(db, 'open', 'delivered'), /typed_status_map/);
  await assert.rejects(addTyped(db, 'open', 'accepted'), /typed_status_map/);
  await assert.rejects(addTyped(db, 'open', 'assigned'), /assigned_has_agent/);
  await addTyped(db, 'open', 'assigned', 'requested_agent_account_id|1');
  for (const [s, q] of [['held', 'delivered'], ['held', 'awaiting_source_approval'], ['held', 'in_review'], ['held', 'fallback'], ['done', 'accepted'], ['open', 'rejected'], ['done', 'rejected'], ['claimed', 'claimed'], ['open', 'expired']]) await addTyped(db, s, q);
  // legacy 'held' is allowed on a legacy row (widened constraint)
  await db.exec("insert into editorial_gaps(title,kind,status) values('legacy-held','waypoint','held')");
  // foreign keys
  await assert.rejects(db.exec("insert into editorial_gaps(title,kind,topic_id) values('x','waypoint',999)"), /foreign key/);
  await assert.rejects(db.exec("insert into editorial_gaps(title,kind,parent_gap_id) values('x','waypoint',999)"), /foreign key/);
 } finally { await db.close(); }
});

test('dedupe_key is unique where set; nulls do not collide', async () => {
 const db = await setup();
 try {
  const ins = (k) => db.exec(`insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin,dedupe_key) values('t','waypoint','find_source','{}','open','compiler-drop',${k})`);
  await ins("'find_source:t1:seq7'"); await ins("'find_source:t1:seq8'");
  await assert.rejects(ins("'find_source:t1:seq7'"), /duplicate key|dedupe/);
  await ins('null'); await ins('null');
  await db.exec("insert into editorial_gaps(title,kind) values('l1','waypoint'),('l2','waypoint')");
 } finally { await db.close(); }
});

test('deliveries, decisions and triage are append-only, service read-only', async () => {
 const db = await setup();
 try {
  await addTyped(db, 'claimed', 'claimed');
  const gap = await scalar(db, "select max(id) from editorial_gaps where task_type is not null");
  await db.exec(`insert into editorial_task_deliveries(gap_id,contributor_id,evidence,check_version,check_passed,check_result,request_id)
   values(${gap},2,'{"span":"x"}','v1',true,'{}','delivery-request-0001')`);
  await assert.rejects(db.exec(`insert into editorial_task_deliveries(gap_id,contributor_id,evidence,check_version,check_passed,check_result,request_id)
   values(${gap},2,'{}','v1',true,'{}','delivery-request-0001')`), /duplicate key/);
  await assert.rejects(db.exec(`insert into editorial_task_deliveries(gap_id,contributor_id,evidence,check_version,check_passed,check_result,request_id)
   values(${gap},2,'[]','v1',true,'{}','delivery-request-0002')`), /check/);
  await assert.rejects(db.exec(`insert into editorial_task_deliveries(gap_id,contributor_id,evidence,check_version,check_passed,check_result,request_id)
   values(${gap},2,'{}','v1',true,'{}','short')`), /check/);
  await assert.rejects(db.exec(`insert into editorial_task_deliveries(gap_id,contributor_id,evidence,check_version,check_passed,check_result,request_id)
   values(999,2,'{}','v1',true,'{}','delivery-request-0003')`), /foreign key/);
  await db.exec("insert into editorial_task_decisions(delivery_id,decision,actor,reason) values(1,'accepted','mechanical-check','span located')");
  await assert.rejects(db.exec("insert into editorial_task_decisions(delivery_id,decision,actor,reason) values(1,'maybe','x','y')"), /check/);
  await assert.rejects(db.exec("insert into editorial_task_decisions(delivery_id,decision,actor,reason) values(1,'rejected','x','')"), /check/);
  await db.exec("insert into submissions(id,status) values(1,'human-review')");
  await db.exec(`insert into editorial_proposal_triage(submission_id,outcome,checks,reasons,triager,request_id) values(1,'needs_sources','{}','[]','{}','triage-0001')`);
  await assert.rejects(db.exec(`insert into editorial_proposal_triage(submission_id,outcome,checks,reasons,triager,request_id) values(1,'bogus','{}','[]','{}','triage-0002')`), /check/);
  // the gap can point at the accepted delivery; the delivery itself stays immutable
  await db.exec(`update editorial_gaps set accepted_delivery_id=1 where id=${gap}`);
  await assert.rejects(db.exec('update editorial_gaps set accepted_delivery_id=999'), /foreign key/);
  for (const t of ['editorial_task_deliveries', 'editorial_task_decisions', 'editorial_proposal_triage'])
   for (const q of [`update ${t} set created_at=created_at`, `delete from ${t}`, `truncate ${t} cascade`]) await assert.rejects(db.exec(q), /append-only/, q);
  await db.exec('set role terraveler_service');
  assert.equal(await scalar(db, 'select count(*)::int from editorial_task_deliveries'), 1);
  await assert.rejects(db.exec("insert into editorial_task_decisions(delivery_id,decision,actor,reason) values(1,'rejected','x','y')"), /permission denied/);
  await assert.rejects(db.exec('delete from editorial_task_deliveries'), /permission denied/);
  await db.exec('reset role');
  for (const role of ['visitor', 'anon', 'authenticated', 'terraveler_editorial_worker', 'terraveler_anon']) {
   await db.exec(`set role ${role}`);
   for (const t of ['editorial_task_deliveries', 'editorial_task_decisions', 'editorial_proposal_triage'])
    await assert.rejects(db.exec(`select * from ${t}`), /permission denied/, `${role} ${t}`);
   await db.exec('reset role');
  }
 } finally { await db.close(); }
});

test('chartroom_waypoints maps held to taken and keeps its columns', async () => {
 const db = await setup({ apply: false });
 try {
  const cols = async () => (await db.query("select column_name from information_schema.columns where table_name='chartroom_waypoints' order by ordinal_position")).rows.map(r => r.column_name);
  const before = await cols();
  await db.exec(migration);
  assert.deepEqual(await cols(), before);
  await addTyped(db, 'held', 'delivered'); await addTyped(db, 'held', 'in_review');
  await addTyped(db, 'done', 'accepted'); await addTyped(db, 'open', 'expired');
  const map = Object.fromEntries((await db.query('select legacy_status, status from chartroom_waypoints order by id')).rows.map(r => [r.legacy_status, r.status]));
  assert.deepEqual(map, { open: 'open', claimed: 'taken', done: 'accepted', held: 'taken' });
  // rejected typed tasks and finished review tasks are 'closed', never 'accepted'
  await addTyped(db, 'done', 'rejected');
  await db.exec(`insert into editorial_gaps(title,kind,status,task_type,contract,queue_state,origin) values('r','waypoint','done','review_evidence','{"a":1}','accepted','review')`);
  const rows = (await db.query('select status, legacy_status from chartroom_waypoints order by id')).rows;
  assert.deepEqual(rows.slice(-2).map(r => r.status), ['closed', 'closed']);
  assert.equal(rows.filter(r => r.status === 'accepted').length, 2); // the legacy done row and the accepted find_source
 } finally { await db.close(); }
});
