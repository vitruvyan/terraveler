import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'chartroom_waypoints_task_type'];
const [workflow, plans, chartroom, offer, queue, migration] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));

test('chartroom_waypoints gains task_type last; existing columns, rows and grants are unchanged', async () => {
 const db = new PGlite();
 try {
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
  for (const f of [workflow, plans, chartroom, offer, queue]) await db.exec(f);
  await db.exec(`insert into editorial_gaps(title,kind,status) values('legacy','waypoint','open');
   insert into editorial_gaps(title,kind,status,task_type,contract,queue_state,origin) values('typed','waypoint','open','find_source','{"a":1}','open','plan');`);
  const cols = async () => (await db.query("select column_name from information_schema.columns where table_name='chartroom_waypoints' order by ordinal_position")).rows.map(r => r.column_name);
  const before = await cols();
  const rowsBefore = (await db.query('select * from chartroom_waypoints order by id')).rows;
  await db.exec(migration); await db.exec(migration);
  const after = await cols();
  assert.deepEqual(after.slice(0, before.length), before, 'existing columns keep name and position');
  assert.deepEqual(after.slice(before.length), ['task_type']);
  const rows = (await db.query('select * from chartroom_waypoints order by id')).rows;
  assert.deepEqual(rows.map(({ task_type, ...r }) => r), rowsBefore);
  assert.deepEqual(rows.map(r => r.task_type), [null, 'find_source']);
  for (const role of ['terraveler_anon', 'terraveler_service'])
   assert.equal((await db.query(`select has_table_privilege('${role}','chartroom_waypoints','select') ok`)).rows[0].ok, true, role);
 } finally { await db.close(); }
});
