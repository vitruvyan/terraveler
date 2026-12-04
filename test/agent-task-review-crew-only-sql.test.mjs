// Review is the crew's work only (supabase/agent_task_review_crew_only.sql). agent_task_review-sql.test.mjs keeps pinning the base
// migration; this file pins what the crew-only migration layers on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_claims', 'agent_task_delivery', 'agent_task_review', 'agent_task_review_crew_only'];
const [workflow, plans, chartroom, offer, queue, claims, delivery, review, crewOnly] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const LIMITS = JSON.stringify({ 'cabin-boy': 5, deckhand: 5 });
const QUOTA = { 'cabin-boy': 50, deckhand: 50 };
const CARTA = 'test';
const item = (flag = false) => ({ kind: 'span', consultation_id: 'x', url: 'https://en.wikisource.org/wiki/X', text: 'Baie de Castries', injection_flag: flag });
const COUNTER = { items: [{ ...item(), url: 'https://en.wikisource.org/wiki/Y', text: 'Castries lies elsewhere' }] };

// contributors: 1 anna (producer), 2 bot (agent, linked to human 10), 3 cy (agent, linked to human 10 too),
// 4 dee (agent, no link), 5 eve (agent, proposer of the topic's submission), 6 fay (agent, no link)
async function setup({ apply = true, prereq = true, crew = true } = {}) {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role terraveler_anon;create role visitor;create role anon;create role authenticated;create role terraveler_editorial_worker;
 create table contributors(id bigint generated always as identity primary key,handle text unique not null,rank text default 'cabin-boy',status text default 'active',api_key_hash text,human_principal_id bigint);
 create table submissions(id bigint primary key,status text,payload jsonb,contributor_id bigint);
 create table agent_accounts(id bigint generated always as identity primary key,public_id text unique not null,contributor_id bigint unique not null references contributors(id),display_name text);
 create table human_agent_links(human_principal_id bigint,agent_account_id bigint,relation text,revoked_at timestamptz);
 create table audit_log(id bigint generated always as identity primary key,submission_id bigint,actor text,action text,verdict text,findings jsonb,carta_version text);
 create table source_proposals(id bigint generated always as identity primary key);
 create table editorial_gaps(id bigint generated always as identity primary key,title text not null,description text,
  kind text not null check (kind in ('voyage','waypoint','media','perspective','translation','correction')),priority int not null default 3,
  status text not null default 'open' check (status in ('open','claimed','done')),created_at timestamptz default now(),
  claimed_by text,claimed_at timestamptz,claimed_by_contributor_id bigint);
 alter table editorial_gaps enable row level security;
 create function mcp_contributor(p_contributor_id bigint) returns table (id bigint, handle text, rank text, err text) language plpgsql as $f$
 declare c record; begin select cn.id, cn.handle, cn.rank, cn.status into c from contributors cn where cn.id = p_contributor_id;
  if not found then return query select null::bigint, null::text, null::text, 'no contributor'::text;
  elsif c.status <> 'active' then return query select null::bigint, null::text, null::text, 'suspended'::text;
  else return query select c.id, c.handle, c.rank, null::text; end if; end; $f$;`);
 // production gives terraveler_service insert/update/delete on every new public table (governance_peer_review.sql)
 await db.exec('alter default privileges in schema public grant all on tables to terraveler_service');
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer);
 await db.exec(`insert into contributors(handle,api_key_hash) values('anna','a'),('bot','b'),('cy','c'),('dee','d'),('eve','e'),('fay','f'),('gus','g'),('hal','h');
  insert into agent_accounts(public_id,contributor_id) values('ag_1',1),('ag_2',2),('ag_3',3),('ag_4',4),('ag_5',5),('ag_6',6),('ag_7',7);
  insert into human_agent_links values (10,1,'associated',null),(10,2,'associated',null),(10,3,'associated',null),(11,4,'associated',null),(12,6,'associated',null),(13,5,'associated',null);
  update contributors set human_principal_id = 14 where handle = 'hal';`);
 if (prereq) { await db.exec(queue); await db.exec(claims); await db.exec(delivery); }
 if (apply) await db.exec(review);
 if (apply && crew) await db.exec(crewOnly);
 return db;
}
// A producer task in_review with a delivery by `who`, topic 1 proposed by eve (submission 1).
async function seed(db, { producer = 1, evidence = { items: [item()] }, state = 'in_review' } = {}) {
 await db.exec(`insert into editorial_topics(topic_key,title,objective) values('k','T','O');
  insert into submissions(id,status,contributor_id) values(1,'x',5);
  insert into editorial_topic_submissions(submission_id,topic_id,snapshot) values(1,1,'{}');`);
 await db.exec(`insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin,status,topic_id)
  values('t','waypoint','find_source','{"voyage":"v","waypoint_seq":2,"place_historical":"Baie de Castries","arrival_date":"1787-07-12","language_hints":["fr"]}','${state}','plan','held',1)`);
 await db.query(`insert into editorial_task_deliveries(gap_id,contributor_id,declared_model,evidence,check_version,check_passed,check_result,request_id)
  values(1,$1,'gpt-5',$2::jsonb,'v',true,'{}','req_producer_000001')`, [producer, JSON.stringify(evidence)]);
}
const open = (db, id = 1) => db.query('select editorial_open_review_task($1,$2) as r', [id, CARTA]).then(r => r.rows[0].r);
const claim = (db, who, gap) => db.query('select mcp_claim_gap_oauth($1,$2,$3::jsonb,$4,$5) as r', [who, gap, LIMITS, 7, CARTA]).then(r => r.rows[0].r);
let n = 0;
const rid = () => `rev_${String(++n).padStart(16, '0')}`;
const SRC = 'https://en.wikisource.org/wiki/X';
const receipt = async (db, owner, url = SRC) => {
 const id = await scalar(db, `insert into editorial_mcp_consultations(tool,arguments,arguments_sha256,response_text,response,response_sha256)
  values('fetch_source_text',$1::jsonb,repeat('a',64),'{}','{}'::jsonb,repeat('b',64)) returning id`, [JSON.stringify({ url })]);
 await db.query('insert into editorial_consultation_owners(consultation_id,contributor_id) values($1,$2)', [id, owner]);
 return id;
};
const rv = async (db, who, gap, verdict, { counter = null, passed = true, request = rid(), rf = 'anthropic', pf = 'openai', src = 'auto', model = 'claude-x' } = {}) => {
 const source = src === 'auto' ? (verdict === 'unverifiable' ? null : await receipt(db, who)) : src;
 return db.query('select editorial_record_review($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9::uuid[],$10,$11,$12,$13::uuid,$14::jsonb,$15) as r',
  [who, gap, request, verdict, counter && JSON.stringify(counter), passed, JSON.stringify({ findings: [] }), 'taskReview/1', [], model, rf, pf, source, JSON.stringify(QUOTA), CARTA]).then(r => r.rows[0].r);
};
const gap = async (db, id) => (await db.query('select status,queue_state,accepted_delivery_id,claimed_by_contributor_id from editorial_gaps where id=$1', [id])).rows[0];
const decisions = db => db.query('select delivery_id,decision,actor,review_delivery_id from editorial_task_decisions order by id').then(r => r.rows);

const crewRegister = (db, handle, model = 'claude-x', active = true) => db.query(
 `insert into editorial_crew_reviewers(contributor_id, model, active) select id, $2, $3 from contributors where handle = $1`, [handle, model, active]);
async function claimed(db, who) { const o = await open(db); assert.equal(o.created, true); const c = await claim(db, who, o.task_id); assert.ok(c.claimed, JSON.stringify(c)); return o.task_id; }

test('preflight: refuses to apply before agent_task_review.sql', async () => {
 const db = await setup({ apply: false });
 try { await assert.rejects(db.exec(crewOnly), /requires agent_task_review\.sql/); } finally { await db.close(); }
});

test('an agent linked to a human, independent of the producer, is refused as a reviewer: the refusal names the crew', async () => {
 const db = await setup();
 try {
  await seed(db, { producer: 1 });
  // hal-like independent anchored agent: dee is linked to human 11 only, not the producer's human, not the proposer.
  const why = await scalar(db, 'select editorial_review_refusal(4, 1)');
  assert.match(why, /editorial crew only/);
  // ...and so is every other contributor, whatever its links or rank.
  for (const who of [2, 3, 5, 6, 7, 8]) assert.match(await scalar(db, 'select editorial_review_refusal($1, 1)', [who]), /editorial crew only/, `contributor ${who}`);
 } finally { await db.close(); }
});

test('a review task cannot be CLAIMED by an external agent (the claim-time guard uses the same rule)', async () => {
 const db = await setup();
 try {
  await seed(db, { producer: 1 });
  const o = await open(db);
  await assert.rejects(claim(db, 4, o.task_id), /review claim refused: Review is done by the editorial crew only/);
  assert.equal((await gap(db, o.task_id)).claimed_by_contributor_id, null);
 } finally { await db.close(); }
});

test('even holding a claim from before the migration, an external agent can record nothing and accept nothing', async () => {
 const db = await setup({ crew: false });
 try {
  await seed(db, { producer: 1 });
  const taskId = await claimed(db, 4);
  await db.exec(crewOnly);
  const r = await rv(db, 4, taskId, 'supported');
  assert.equal(r.refused, true); assert.match(r.error, /editorial crew only/);
  assert.deepEqual(await decisions(db), [], 'no decision of any kind');
  assert.equal((await gap(db, 1)).queue_state, 'in_review', 'the target delivery stays in review');
  assert.equal((await gap(db, 1)).accepted_delivery_id, null);
  assert.equal((await gap(db, taskId)).claimed_by_contributor_id, null, 'the claim is released');
  assert.equal(await scalar(db, `select count(*)::int from editorial_task_deliveries where contributor_id = 4`), 0, 'no review delivery recorded');
 } finally { await db.close(); }
});

test('the crew reviewer still reviews and accepts, under its own actor', async () => {
 const db = await setup();
 try {
  await crewRegister(db, 'dee');
  await seed(db, { producer: 1 });
  const taskId = await claimed(db, 4);
  const r = await rv(db, 4, taskId, 'supported');
  assert.equal(r.error, undefined, JSON.stringify(r));
  const d = await decisions(db);
  assert.equal(d.length, 1); assert.equal(d[0].decision, 'accepted'); assert.equal(d[0].actor, 'crew-review:dee');
  assert.equal((await gap(db, 1)).queue_state, 'accepted');
 } finally { await db.close(); }
});

test('a crew reviewer is still refused as the producer and as the proposer of the voyage; a retired one is no reviewer', async () => {
 const db = await setup();
 try {
  await crewRegister(db, 'eve');
  await crewRegister(db, 'anna');
  await crewRegister(db, 'fay', 'claude-x', false);
  await seed(db, { producer: 1 });
  assert.match(await scalar(db, 'select editorial_review_refusal(5, 1)'), /proposed this voyage/);
  assert.match(await scalar(db, 'select editorial_review_refusal(1, 1)'), /produced this delivery/);
  assert.match(await scalar(db, 'select editorial_review_refusal(6, 1)'), /editorial crew only/, 'inactive registration');
 } finally { await db.close(); }
});

test('hygiene: security definer, pinned search_path, executable by the service role only', async () => {
 const db = await setup();
 try {
  const f = (await db.query(`select prosecdef, proconfig from pg_proc where proname = 'editorial_review_refusal'`)).rows[0];
  assert.equal(f.prosecdef, true); assert.ok(f.proconfig.some(c => /search_path=pg_catalog, public, pg_temp/.test(c)));
  assert.equal(await scalar(db, `select has_function_privilege('anon', 'editorial_review_refusal(bigint,bigint)', 'execute')`), false);
  assert.equal(await scalar(db, `select has_function_privilege('terraveler_service', 'editorial_review_refusal(bigint,bigint)', 'execute')`), true);
  await db.exec(crewOnly); // re-runnable
 } finally { await db.close(); }
});
