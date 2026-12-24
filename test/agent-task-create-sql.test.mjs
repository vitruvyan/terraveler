import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_create'];
const LEASE = `create function editorial_task_lease_hours(p text) returns int language sql as $$ select 24 $$;`;
const [workflow, plans, chartroom, offer, queue, create] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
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
const WP = [
 { seq: 13, place_historical: 'Baie de Castries', place_modern: 'De-Kastri Bay', arrival_date: '1787-07', language_hints: ['fr', 'en'] },
 { seq: 14, place_historical: 'Baie de Langle', arrival_date: '1787-07-12', language_hints: ['fr', 'en'] },
 { seq: 16, place_historical: 'Maouna', arrival_date: '1787-12-06', language_hints: ['fr', 'en'] },
];
const call = (db, topic, wps) => db.query('select editorial_create_find_source_tasks($1,$2,$3::jsonb,$4) as r', [topic, 'boussole-1785', JSON.stringify(wps), CARTA]).then(r => r.rows[0].r);

test('a stop a live task without this project already covers (e.g. stock) is not filed twice; a settled one is', async () => {
 const db = await setup();
 try {
  await db.exec(create);
  const stock = (await db.query(`insert into editorial_gaps(title,kind,status,task_type,queue_state,origin,topic_id,dedupe_key,context_type,context_voyage,context_waypoint_seq,context_place,contract)
   values ('t','waypoint','open','find_source','open','published-gap',null,'find_source:t0:seq13:baie-de-castries','voyage_waypoint','boussole-1785',13,'Baie de Castries','{}'::jsonb) returning id`)).rows[0].id;
  const r = await call(db, 14, WP);
  assert.equal(r.created, 2); assert.equal(r.existing, 1);
  assert.equal(Number((await db.query(`select count(*) from editorial_gaps where context_waypoint_seq=13`)).rows[0].count), 1);
  await db.query(`update editorial_gaps set queue_state='rejected', status='done' where id=$1`, [stock]);
  assert.equal((await call(db, 14, WP)).created, 1, 'once the stock task is settled, the project files its own');
 } finally { await db.close(); }
});

test('preflight: refuses to apply before the slice-5 queue schema', async () => {
 const db = await setup({ withQueue: false });
 try { await assert.rejects(db.exec(create), /requires agent_task_queue\.sql/); } finally { await db.close(); }
});

test('preflight: refuses without the slice-6 lease helper', async () => {
 const db = await setup({ withLease: false });
 try { await assert.rejects(db.exec(create), /slice 6/); } finally { await db.close(); }
});

test('creates typed find_source rows, deduplicates a rerun, audits each creation', async () => {
 const db = await setup();
 try {
  await db.exec(create);
  const first = await call(db, 14, WP);
  assert.equal(first.created, 3); assert.equal(first.existing, 0);
  const rows = (await db.query(`select context_type,context_voyage,context_waypoint_seq,context_place,title,status,queue_state,origin,task_type,topic_id,dedupe_key,contract from editorial_gaps where task_type='find_source' order by dedupe_key`)).rows;
  assert.deepEqual(rows.map(r => r.dedupe_key), ['find_source:t14:seq13:baie-de-castries', 'find_source:t14:seq14:baie-de-langle', 'find_source:t14:seq16:maouna']);
  for (const r of rows) {
   assert.equal(r.context_type, 'voyage_waypoint'); assert.equal(r.context_voyage, 'boussole-1785'); assert.equal(r.context_waypoint_seq, r.contract.waypoint_seq); assert.equal(r.context_place, r.contract.place_historical);
   assert.equal(r.status, 'open'); assert.equal(r.queue_state, 'open'); assert.equal(r.origin, 'compiler-drop'); assert.equal(Number(r.topic_id), 14);
   assert.deepEqual(Object.keys(r.contract).sort(), r.contract.place_modern ? ['arrival_date', 'language_hints', 'place_historical', 'place_modern', 'search_guidance', 'topic_id', 'voyage', 'waypoint_seq'] : ['arrival_date', 'language_hints', 'place_historical', 'search_guidance', 'topic_id', 'voyage', 'waypoint_seq']);
   assert.deepEqual(r.contract.language_hints, ['fr', 'en']); assert.equal(r.contract.voyage, 'boussole-1785');
   assert.match(r.contract.search_guidance, /original language first.*long-s OCR/);
   assert.ok(r.contract.search_guidance.includes(`find="${r.contract.place_historical}"`), 'a short place name is searched as it stands');
  }
  const again = await call(db, 14, WP);
  assert.equal(again.created, 0); assert.equal(again.existing, 3);
  assert.equal(Number((await db.query(`select count(*) from editorial_gaps where task_type='find_source'`)).rows[0].count), 3);
  assert.equal((await db.query(`select 1 from audit_log where action='task-created' and actor='compiler-drop'`)).rows.length, 3);
  // renumbered draft: same seq, other place -> new task; the same place under a new seq too
  assert.equal((await call(db, 14, [{ seq: 13, place_historical: 'Baie de Langle', arrival_date: '1787-07' }])).created, 1);
  // a done task is not re-filed
  await db.exec("update editorial_gaps set status='done', queue_state='accepted' where dedupe_key='find_source:t14:seq16:maouna'");
  assert.equal((await call(db, 14, [WP[2]])).created, 0);
  // a new stop on a later compile is created, the old ones are not
  const more = await call(db, 14, [...WP, { seq: 20, place_historical: 'Botany Bay', arrival_date: '1788-01-24' }]);
  assert.equal(more.created, 1); assert.equal(more.existing, 3); // (seq 13 Castries/14/16 exist; seq 20 new)
  assert.deepEqual((await db.query(`select contract->'language_hints' h from editorial_gaps where dedupe_key='find_source:t14:seq20:botany-bay'`)).rows[0].h, ['en']);
 } finally { await db.close(); }
});

test('only public task data reaches the contract; bad input is refused; grants are service-only', async () => {
 const db = await setup();
 try {
  await db.exec(create);
  await call(db, 14, [{ ...WP[0], event: 'SECRET dossier prose', draft: 'x', source_ids: ['rag:1'] }]);
  const c = (await db.query(`select contract::text t from editorial_gaps where task_type='find_source'`)).rows[0].t;
  assert.ok(!/SECRET|rag:1/.test(c));
  await assert.rejects(call(db, 999, WP), /topic not found/);
  await assert.rejects(call(db, 14, [{ seq: 'x', place_historical: 'A', arrival_date: '1787' }]), /invalid waypoint/);
  await assert.rejects(call(db, 14, [{ seq: 1, place_historical: '', arrival_date: '1787' }]), /invalid waypoint/);
  await assert.rejects(db.query(`select editorial_create_find_source_tasks(14,'Bad Slug','[]'::jsonb,'t')`), /invalid find_source task request/);
  const g = (await db.query(`select has_function_privilege('terraveler_service','editorial_create_find_source_tasks(bigint,text,jsonb,text)','execute') s,
    has_function_privilege('anon','editorial_create_find_source_tasks(bigint,text,jsonb,text)','execute') a,
    has_function_privilege('authenticated','editorial_create_find_source_tasks(bigint,text,jsonb,text)','execute') u`)).rows[0];
  assert.deepEqual(g, { s: true, a: false, u: false });
  await db.exec(create); // re-runnable
 } finally { await db.close(); }
});

test('the search guidance names the SHORT place: nothing after the first comma or parenthesis reaches find=', async () => {
 const db = await setup();
 try {
  await db.exec(create);
  await call(db, 14, [
   { seq: 14, place_historical: 'Baie de Langle, Tchoka (Ségalien) Island', arrival_date: '1787-07-12', language_hints: ['fr'] },
   { seq: 16, place_historical: 'Maouna (Opoun) Island', arrival_date: '1787-12-06', language_hints: ['fr'] },
  ]);
  const g = (await db.query(`select contract->>'place_historical' as p, contract->>'search_guidance' as g from editorial_gaps where task_type='find_source' order by id`)).rows;
  assert.match(g[0].g, /find="Baie de Langle"/); assert.ok(!g[0].g.includes('Tchoka'));
  assert.match(g[1].g, /find="Maouna"/); assert.ok(!g[1].g.includes('Opoun'));
  assert.equal(g[0].p, 'Baie de Langle, Tchoka (Ségalien) Island', 'the contract still carries the whole place');
 } finally { await db.close(); }
});
