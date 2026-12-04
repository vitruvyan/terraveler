import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
// The span-only migration set: editorial_record_delivery refuses proposal evidence, and the source-wait machinery
// (triggers and functions that moved an awaiting_source_approval task on) is dropped. Old rows stay valid.
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_claims', 'agent_task_delivery', 'agent_task_source_wait_remove'];
const [workflow, plans, chartroom, offer, queue, claims, delivery, remove] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));

async function setup() {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role terraveler_anon;create role visitor;create role anon;create role authenticated;create role terraveler_editorial_worker;
 create table submissions(id bigint primary key,status text,payload jsonb);
 create table contributors(id bigint generated always as identity primary key,handle text unique not null,rank text default 'cabin-boy',status text default 'active',api_key_hash text);
 create table agent_accounts(id bigint generated always as identity primary key,public_id text unique not null,contributor_id bigint unique not null references contributors(id),display_name text);
 create table human_agent_links(human_principal_id bigint,agent_account_id bigint,relation text,revoked_at timestamptz);
 create table audit_log(id bigint generated always as identity primary key,submission_id bigint,actor text,action text,verdict text,findings jsonb,carta_version text);
 create table source_proposals(id bigint primary key);
 create table source_policy_decisions(id bigint generated always as identity primary key, proposal_id bigint, decision_outcome text);
 create table editorial_gaps(id bigint generated always as identity primary key,title text not null,description text,
  kind text not null check (kind in ('voyage','waypoint','media','perspective','translation','correction')),priority int not null default 3,
  status text not null default 'open' check (status in ('open','claimed','done')),created_at timestamptz default now(),
  claimed_by text,claimed_at timestamptz,claimed_by_contributor_id bigint);
 alter table editorial_gaps enable row level security;
 alter default privileges in schema public grant all on tables to anon,authenticated,terraveler_editorial_worker;
 create function mcp_contributor(p_contributor_id bigint) returns table (id bigint, handle text, rank text, err text) language plpgsql as $f$
 begin return query select c.id, c.handle, c.rank, null::text from contributors c where c.id = p_contributor_id; end; $f$;`);
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer);
 await db.exec(`insert into contributors(handle) values('anna'),('bot');`);
 await db.exec(queue); await db.exec(claims); await db.exec(delivery);
 return db;
}

test('the removal drops the source-wait machinery, is re-runnable, and works whether or not it exists', async () => {
 const db = await setup();
 try {
  // stand-ins for what the retired file installed
  await db.exec(`create function public.editorial_source_wait_on_decision() returns trigger language plpgsql as $f$ begin return null; end $f$;
   create function public.editorial_source_wait_sweep(p_carta text) returns jsonb language sql as $f$ select '{}'::jsonb $f$;
   create function public.editorial_source_wait_gap_id(p bigint) returns bigint language sql as $f$ select 1::bigint $f$;
   create trigger editorial_source_wait_decision after insert on public.source_policy_decisions for each row execute function public.editorial_source_wait_on_decision();`);
  await db.exec(remove); await db.exec(remove);
  assert.equal((await db.query(`select count(*)::int n from pg_proc where proname like 'editorial_source_wait%'`)).rows[0].n, 0);
  assert.equal((await db.query(`select count(*)::int n from pg_trigger where tgname like 'editorial_source_wait%'`)).rows[0].n, 0);
 } finally { await db.close(); }
});

test('old rows stay valid: the CHECK value, the superseded decision and the proposal column remain', async () => {
 const db = await setup();
 try {
  await db.exec(remove);
  await db.exec(`insert into source_proposals(id) values (25);
   insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin,status) values('t','waypoint','find_source','{"a":1}','awaiting_source_approval','plan','held');
   insert into editorial_task_deliveries(gap_id,contributor_id,evidence,source_proposal_id,check_version,check_passed,check_result,request_id)
     values (1,2,'{"items":[{"kind":"proposal","source_proposal_id":25}]}',25,'taskDelivery/1',true,'{"findings":[]}','req_0000000000000001');
   insert into editorial_task_decisions(delivery_id,decision,actor,reason) values (1,'awaiting_source_approval','mechanical-check','old row');
   insert into editorial_task_decisions(delivery_id,decision,actor,reason) values (1,'superseded','editor-in-chief','old row');`);
  assert.equal((await db.query(`select count(*)::int n from editorial_task_decisions`)).rows[0].n, 2);
 } finally { await db.close(); }
});
