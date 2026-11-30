import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_proposal_triage'];
const [workflow, plans, chartroom, offer, queue, triage] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));

async function setup({ withQueue = true } = {}) {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role terraveler_anon;create role visitor;create role anon;create role authenticated;create role terraveler_editorial_worker;
 create table submissions(id bigint primary key,type text,status text,payload jsonb);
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
 insert into submissions values (1,'idea','human-review','{}'),(2,'new-voyage','submitted','{}');`);
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer);
 if (withQueue) await db.exec(queue);
 return db;
}

const REASONS = JSON.stringify([['error', 'duplicate_of_voyage', 'This matches a voyage that already exists in the atlas. (magellan-1519)']]);
const CHECKS = JSON.stringify({ duplicate: { hit: true, of: 'magellan-1519' } });
const TRIAGER = JSON.stringify({ agent_key: 'deterministic-triage', version: '1', model: null });
const rec = (db, o = {}) => db.query('select editorial_record_proposal_triage($1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6) as r',
 [o.sub ?? 1, o.outcome ?? 'rejected', o.checks ?? CHECKS, o.reasons ?? REASONS, o.triager ?? TRIAGER, o.req ?? 'triage-det-1']).then(r => r.rows[0].r);

test('preflight: refuses to apply before the slice-5 schema', async () => {
 const db = await setup({ withQueue: false });
 try { await assert.rejects(db.exec(triage), /requires agent_task_queue\.sql/); } finally { await db.close(); }
});

test('records one append-only row, idempotent on request id', async () => {
 const db = await setup();
 try {
  await db.exec(triage);
  const a = await rec(db); assert.equal(a.outcome, 'rejected'); assert.equal(a.duplicate, false);
  const b = await rec(db); assert.equal(b.duplicate, true); assert.equal(b.id, a.id);
  const rows = (await db.query('select submission_id,outcome,reasons,triager from editorial_proposal_triage')).rows;
  assert.equal(rows.length, 1); assert.equal(rows[0].reasons[0][1], 'duplicate_of_voyage'); assert.equal(rows[0].triager.model, null);
  await assert.rejects(db.exec(`update editorial_proposal_triage set outcome='accepted'`));
  await assert.rejects(db.exec(`delete from editorial_proposal_triage`));
  await assert.rejects(rec(db, { sub: 2 }), /not an idea|belongs to another/);
 } finally { await db.close(); }
});

test('rejects malformed input', async () => {
 const db = await setup();
 try {
  await db.exec(triage);
  await assert.rejects(rec(db, { outcome: 'duplicate' }), /invalid proposal triage record/);
  await assert.rejects(rec(db, { sub: 99 }), /not an idea/);
  await assert.rejects(rec(db, { req: 'short' }), /invalid proposal triage record/);
  await assert.rejects(rec(db, { reasons: '[]' }), /invalid proposal triage record/);
  await assert.rejects(rec(db, { reasons: JSON.stringify([['error', 'Bad Code!', 'x']]) }), /invalid proposal triage reason/);
  await assert.rejects(rec(db, { reasons: JSON.stringify([['fatal', 'ok_code', 'x']]) }), /invalid proposal triage reason/);
  await assert.rejects(rec(db, { triager: '{}' }), /invalid proposal triage record/);
  await assert.rejects(rec(db, { req: 'triage-det-1' }).then(() => rec(db, { sub: 2, req: 'triage-det-1' })), /not an idea|another submission/);
  assert.equal(Number((await db.query('select count(*) n from editorial_proposal_triage')).rows[0].n), 1);
 } finally { await db.close(); }
});

test('SECURITY DEFINER with pinned search_path; PUBLIC revoked; service granted', async () => {
 const db = await setup();
 try {
  await db.exec(triage);
  const p = (await db.query(`select prosecdef, proconfig from pg_proc where proname='editorial_record_proposal_triage'`)).rows[0];
  assert.equal(p.prosecdef, true); assert.match(p.proconfig.join(','), /search_path=pg_catalog, public, pg_temp/);
  const can = async (role) => (await db.query(`select has_function_privilege($1,'editorial_record_proposal_triage(bigint,text,jsonb,jsonb,jsonb,text)','execute') ok`, [role])).rows[0].ok;
  assert.equal(await can('terraveler_service'), true);
  for (const r of ['anon', 'authenticated', 'visitor', 'terraveler_anon']) assert.equal(await can(r), false, r);
  await db.exec(triage); // re-runnable
 } finally { await db.close(); }
});
