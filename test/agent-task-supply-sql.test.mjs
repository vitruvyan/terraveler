import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_create', 'agent_task_supply'];
const LEASE = `create function editorial_task_lease_hours(p text) returns int language sql as $$ select 24 $$;`;
const [workflow, plans, chartroom, offer, queue, create, supply] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const CARTA = 'test';
const CAPS = { global_open: 30, per_voyage_open: 3, per_request: 2, per_contributor_day: 6 };

async function setup({ withCreate = true } = {}) {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role terraveler_anon;create role visitor;create role anon;create role authenticated;create role terraveler_editorial_worker;
 create table submissions(id bigint primary key,status text,payload jsonb);
 create table contributors(id bigint generated always as identity primary key,handle text unique not null,rank text default 'cabin-boy',status text default 'active',api_key_hash text);
 create table agent_accounts(id bigint generated always as identity primary key,public_id text unique not null,contributor_id bigint unique not null references contributors(id),display_name text);
 create table human_agent_links(human_principal_id bigint,agent_account_id bigint,relation text,revoked_at timestamptz);
 create table audit_log(id bigint generated always as identity primary key,submission_id bigint,actor text,action text,verdict text,findings jsonb,carta_version text,created_at timestamptz default now());
 create table source_proposals(id bigint generated always as identity primary key);
 create table editorial_gaps(id bigint generated always as identity primary key,title text not null,description text,
  kind text not null check (kind in ('voyage','waypoint','media','perspective','translation','correction')),priority int not null default 3,
  status text not null default 'open' check (status in ('open','claimed','done')),created_at timestamptz default now(),
  claimed_by text,claimed_at timestamptz,claimed_by_contributor_id bigint);
 create table navigators(id bigint primary key,name text,nationality text);
 create table voyages(id bigint primary key,slug text unique not null,navigator_id bigint,kind text,body text,evidence_basis text);
 create table waypoints(id bigint generated always as identity primary key,voyage_id bigint not null,seq int not null,place_historical text,place_modern text,arrival_date text,diary_excerpt text);
 alter table editorial_gaps enable row level security;
 alter default privileges in schema public grant all on tables to anon,authenticated,terraveler_editorial_worker;`);
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer); await db.exec(queue); await db.exec(LEASE);
 if (withCreate) await db.exec(create);
 await db.exec(`
  insert into contributors(handle) values ('agent-a'),('agent-b');
  insert into contributors(handle,status) values ('agent-off','suspended');
  insert into navigators values (1,'La Perouse','French'),(2,'Cook','British'),(3,'Dias','Portuguese');
  insert into voyages values (10,'boussole-1785',1),(20,'cook-1768',2),(30,'dias-1487',3);
  insert into waypoints(voyage_id,seq,place_historical,place_modern,arrival_date,diary_excerpt) values
   (10,1,'Brest',null,'1785-08-01','Nous partîmes de Brest'),
   (10,2,'Madeira, Funchal (Portugal)','Funchal','1785-08-13',null),
   (10,3,'Tenerife','Santa Cruz','1785-08-19','  '),
   (10,4,'Trindade',null,null,null),
   (10,5,'Santa Catarina','Florianópolis','1785-11-06',null),
   (10,6,'Concepción',null,'1786-02-23',null),
   (20,1,'Plymouth',null,'1768-08-26',null),
   (30,1,'Lisbon',null,'1487-08',null);
  insert into submissions values (25,'approved','{}'),(26,'approved','{}');
  insert into editorial_topics(id,topic_key,title,objective) overriding system value values (14,'boussole-1785','La Perouse','x'),(2,'dias-1487','Dias','x'),(3,'dias-other','Dias 2','x');
  insert into editorial_topic_submissions(submission_id,topic_id,snapshot) values
   (25,14,'{"target_voyage":"boussole-1785"}'),(26,2,'{"target_voyage":"dias-1487"}');`);
 return db;
}
const supplyCall = (db, who, voyage = null, seq = null, caps = CAPS) =>
 db.query('select editorial_supply_find_source_tasks($1,$2,$3,$4::jsonb,$5) as r', [who, voyage, seq, JSON.stringify(caps), CARTA]).then(r => r.rows[0].r);

test('preflight: refuses to apply before agent_task_create.sql', async () => {
 const db = await setup({ withCreate: false });
 try { await assert.rejects(db.exec(supply), /requires agent_task_queue\.sql/); } finally { await db.close(); }
});

test('opens find_source tasks from published stages with no quotation, built from the published rows only', async () => {
 const db = await setup();
 try {
  await db.exec(supply);
  const r = await supplyCall(db, 1);
  assert.equal(r.created, 2); assert.equal(r.reason, null); assert.equal(r.task_ids.length, 2);
  const rows = (await db.query(`select title,origin,topic_id,dedupe_key,contract,queue_state,status,priority,context_voyage,context_waypoint_seq from editorial_gaps where origin='published-gap' order by id`)).rows;
  // boussole: stop 1 has a quotation; stop 3's is blank, which is none; per_request 2 takes stops 2 and 3
  assert.deepEqual(rows.map(x => x.context_waypoint_seq), [2, 3]);
  for (const x of rows) {
   assert.equal(Number(x.topic_id), 14); assert.equal(x.queue_state, 'open'); assert.equal(x.status, 'open'); assert.equal(x.priority, 4);
   assert.equal(x.contract.voyage, 'boussole-1785'); assert.deepEqual(x.contract.language_hints, ['fr', 'en']);
   assert.deepEqual(Object.keys(x.contract).sort(), ['arrival_date', 'language_hints', 'place_historical', 'place_modern', 'search_guidance', 'topic_id', 'voyage', 'waypoint_seq']);
  }
  assert.equal(rows[0].dedupe_key, 'find_source:t14:seq2:madeira-funchal-portugal');
  assert.match(rows[0].contract.search_guidance, /find="Madeira"/);
  const audit = (await db.query(`select findings from audit_log where actor='task-supply' and action='task-created' order by id`)).rows;
  assert.equal(audit.length, 2);
  assert.deepEqual(audit[0].findings[1], ['REQUESTED_BY', 0, '1']);
  // dias-1487 is bound to topic 2 only, so its task carries that project.
  const d = await supplyCall(db, 1, 'dias-1487');
  assert.equal(d.created, 1);
  assert.deepEqual((await db.query(`select contract->'language_hints' h, topic_id::int topic_id from editorial_gaps where context_voyage='dias-1487'`)).rows[0], { h: ['pt', 'en'], topic_id: 2 });
  // cook-1768 has no Desk project: every published voyage is supplied all the same, with no project.
  const k = await supplyCall(db, 1, 'cook-1768');
  assert.equal(k.created, 1); assert.equal(k.reason, null);
  const cook = (await db.query(`select topic_id, dedupe_key, contract from editorial_gaps where context_voyage='cook-1768'`)).rows[0];
  assert.equal(cook.topic_id, null); assert.equal(cook.dedupe_key, 'find_source:t0:cook-1768:seq1:plymouth');
  assert.equal('topic_id' in cook.contract, false); assert.deepEqual(cook.contract.language_hints, ['en']);
 } finally { await db.close(); }
});

test('without a project, quotation tasks only for terrestrial voyages whose record invites the search', async () => {
 const db = await setup();
 try {
  await db.exec(supply);
  await db.exec(`insert into navigators values (4,'Cabot','Italian'),(5,'Armstrong','American');
   insert into voyages values (40,'cabot-1497',4,null,null,'reconstructed'),(50,'apollo-11',5,'space','moon','contemporary-journal'),(60,'witness-1',4,null,null,'contemporary-testimony');
   insert into waypoints(voyage_id,seq,place_historical,arrival_date) values (40,1,'Bristol','1497-05'),(50,1,'Tranquility Base','1969-07-20'),(60,1,'Cadiz','1500-01-01');`);
  assert.equal((await supplyCall(db, 1, 'cabot-1497')).reason, 'voyage_not_first_hand');
  assert.equal((await supplyCall(db, 1, 'apollo-11')).reason, 'not_terrestrial');
  assert.equal((await supplyCall(db, 1, 'witness-1')).created, 1, 'first-hand testimony invites the search');
  // an editor-opened project overrides: dias (bound to topic 2) is a later chronicle, and is still supplied
  await db.exec(`update voyages set evidence_basis='later-chronicle' where slug='dias-1487'`);
  assert.equal((await supplyCall(db, 1, 'dias-1487')).created, 1);
  // without a voyage, the sweep never reaches cabot or apollo
  for (let i = 0; i < 5; i++) await supplyCall(db, 2, null, null, { ...CAPS, per_request: 5 });
  assert.equal(await db.query(`select count(*)::int n from editorial_gaps where context_voyage in ('cabot-1497','apollo-11')`).then(r => r.rows[0].n), 0);
 } finally { await db.close(); }
});

test('a specific stage is opened only when it really has the gap; the reason says what is true of it', async () => {
 const db = await setup();
 try {
  await db.exec(supply);
  assert.equal((await supplyCall(db, 1, 'boussole-1785', 1)).reason, 'stage_has_quotation');
  assert.equal((await supplyCall(db, 1, 'boussole-1785', 4)).reason, 'stage_not_taskable');
  assert.equal((await supplyCall(db, 1, 'boussole-1785', 99)).reason, 'unknown_stage');
  assert.equal((await supplyCall(db, 1, 'nowhere-1000', 1)).reason, 'unknown_voyage');
  const five = await supplyCall(db, 1, 'boussole-1785', 5);
  assert.equal(five.created, 1);
  const again = await supplyCall(db, 2, 'boussole-1785', 5);
  assert.equal(again.created, 0); assert.equal(again.reason, 'already_tasked'); assert.equal(Number(again.existing_task_id), five.task_ids[0]);
 } finally { await db.close(); }
});

test('a stage the compiler already tasked, in any state, is never re-filed; the dedupe key is the compiler\'s', async () => {
 const db = await setup();
 try {
  await db.exec(supply);
  await db.query(`select editorial_create_find_source_tasks(14,'boussole-1785',$1::jsonb,'t')`,
   [JSON.stringify([{ seq: 2, place_historical: 'Madeira, Funchal (Portugal)', arrival_date: '1785-08-13' }])]);
  await db.exec(`update editorial_gaps set status='done', queue_state='accepted' where origin='compiler-drop'`);
  assert.equal((await supplyCall(db, 1, 'boussole-1785', 2)).reason, 'already_tasked');
  const r = await supplyCall(db, 1, 'boussole-1785');
  assert.deepEqual((await db.query(`select context_waypoint_seq s from editorial_gaps where origin='published-gap' order by id`)).rows.map(x => x.s), [3, 5]);
  assert.equal(r.created, 2);
 } finally { await db.close(); }
});

test('caps: per request, per voyage, global and per contributor per day; bounded whatever the caller sends', async () => {
 const db = await setup();
 try {
  await db.exec(supply);
  const one = await supplyCall(db, 1, null, null, { ...CAPS, per_request: 1 });
  assert.equal(one.created, 1);
  const voyage = await supplyCall(db, 1, 'boussole-1785', null, { ...CAPS, per_voyage_open: 1 });
  assert.equal(voyage.created, 0); assert.equal(voyage.reason, 'voyage_cap');
  const global = await supplyCall(db, 1, null, null, { ...CAPS, global_open: 1 });
  assert.equal(global.created, 0); assert.equal(global.reason, 'global_cap');
  await supplyCall(db, 1, null, null, { ...CAPS, per_contributor_day: 2 });
  const day = await supplyCall(db, 1, null, null, { ...CAPS, per_contributor_day: 2 });
  assert.equal(day.reason, 'contributor_cap');
  assert.equal((await supplyCall(db, 2, null, null, { ...CAPS, per_contributor_day: 2 })).reason !== 'contributor_cap', true, 'the cap is per contributor');
  // claimed, delivered or accepted tasks do not count as open backlog
  const big = await supplyCall(db, 2, null, null, { global_open: 9999, per_voyage_open: 9999, per_request: 9999, per_contributor_day: 9999 });
  assert.deepEqual(big.caps, { global_open: 200, per_voyage_open: 20, per_request: 5, per_contributor_day: 50 });
 } finally { await db.close(); }
});

test('voyage_cap only when the cap passed over a real gap; a capped voyage with no gap left says no_gap', async () => {
 const db = await setup();
 try {
  await db.exec(supply);
  const caps = { ...CAPS, per_voyage_open: 1 };
  // dias-1487 has one gap: fill it, so dias is at cap AND has no gap left
  assert.equal((await supplyCall(db, 1, 'dias-1487', null, caps)).created, 1);
  assert.equal((await supplyCall(db, 1, 'dias-1487', null, caps)).reason, 'no_gap');
  // boussole: open one, then the voyage is at cap with gaps still there
  assert.equal((await supplyCall(db, 1, 'boussole-1785', null, caps)).created, 1);
  assert.equal((await supplyCall(db, 1, 'boussole-1785', null, caps)).reason, 'voyage_cap');
  // cook-1768 (no Desk project) is supplied too: fill its one gap
  assert.equal((await supplyCall(db, 1, 'cook-1768', null, caps)).created, 1);
  // without a voyage, every voyage is capped or done: the cap, not a lack of gaps, is the reason
  assert.equal((await supplyCall(db, 2, null, null, caps)).reason, 'voyage_cap');
  // a quoted stage on a capped voyage is still reported as what it is
  assert.equal((await supplyCall(db, 2, 'boussole-1785', 1, caps)).reason, 'stage_has_quotation');
 } finally { await db.close(); }
});

test('bad input is refused; a suspended contributor cannot cause supply; grants are service-only; re-runnable', async () => {
 const db = await setup();
 try {
  await db.exec(supply);
  await assert.rejects(supplyCall(db, 3), /not active/);
  await assert.rejects(supplyCall(db, 1, 'Bad Slug'), /invalid task supply request/);
  await assert.rejects(supplyCall(db, 1, null, 3), /invalid task supply request/);
  await assert.rejects(supplyCall(db, 1, null, null, { ...CAPS, evil: 1 }), /invalid task supply request/);
  await assert.rejects(supplyCall(db, 1, null, null, { global_open: '30; drop' }), /invalid task supply request/);
  const g = (await db.query(`select has_function_privilege('terraveler_service','editorial_supply_find_source_tasks(bigint,text,int,jsonb,text)','execute') s,
    has_function_privilege('anon','editorial_supply_find_source_tasks(bigint,text,int,jsonb,text)','execute') a,
    has_function_privilege('authenticated','editorial_supply_find_source_tasks(bigint,text,int,jsonb,text)','execute') u`)).rows[0];
  assert.deepEqual(g, { s: true, a: false, u: false });
  await db.exec(supply);
  await db.exec(queue); // re-applying the queue schema keeps the new origin
  assert.equal((await supplyCall(db, 1)).created, 2);
 } finally { await db.close(); }
});

test('the SQL language hints match lib/compilerTasks.ts LANGUAGE_OF', async () => {
 const ts = await readFile(new URL('../lib/compilerTasks.ts', import.meta.url), 'utf8');
 const block = /const LANGUAGE_OF[^{]*\{([^}]*)\}/.exec(ts)[1];
 const tsMap = Object.fromEntries([...block.matchAll(/(\w+):\s*"(\w+)"/g)].map(m => [m[1], m[2]]));
 const sqlMap = Object.fromEntries([...supply.matchAll(/when '(\w+)' then '\["(\w+)"/g)].map(m => [m[1], m[2]]));
 assert.deepEqual(sqlMap, Object.fromEntries(Object.entries(tsMap).filter(([, l]) => l !== 'en')));
});
