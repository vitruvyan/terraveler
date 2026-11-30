import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_claims', 'agent_task_delivery', 'agent_task_review'];
const [workflow, plans, chartroom, offer, queue, claims, delivery, review] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const LIMITS = JSON.stringify({ 'cabin-boy': 5, deckhand: 5 });
const QUOTA = { 'cabin-boy': 50, deckhand: 50 };
const CARTA = 'test';
const item = (flag = false) => ({ kind: 'span', consultation_id: 'x', url: 'https://en.wikisource.org/wiki/X', text: 'Baie de Castries', injection_flag: flag });
const COUNTER = { items: [{ ...item(), url: 'https://en.wikisource.org/wiki/Y', text: 'Castries lies elsewhere' }] };

// contributors: 1 anna (producer), 2 bot (agent, linked to human 10), 3 cy (agent, linked to human 10 too),
// 4 dee (agent, no link), 5 eve (agent, proposer of the topic's submission), 6 fay (agent, no link)
async function setup({ apply = true, prereq = true } = {}) {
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
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer);
 await db.exec(`insert into contributors(handle,api_key_hash) values('anna','a'),('bot','b'),('cy','c'),('dee','d'),('eve','e'),('fay','f'),('gus','g'),('hal','h');
  insert into agent_accounts(public_id,contributor_id) values('ag_1',1),('ag_2',2),('ag_3',3),('ag_4',4),('ag_5',5),('ag_6',6),('ag_7',7);
  insert into human_agent_links values (10,1,'associated',null),(10,2,'associated',null),(10,3,'associated',null),(11,4,'associated',null),(12,6,'associated',null),(13,5,'associated',null);
  update contributors set human_principal_id = 14 where handle = 'hal';`);
 if (prereq) { await db.exec(queue); await db.exec(claims); await db.exec(delivery); }
 if (apply) await db.exec(review);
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
// open the review task and have `who` claim it
async function claimed(db, who) { const o = await open(db); assert.equal(o.created, true); const c = await claim(db, who, o.task_id); assert.ok(c.claimed, JSON.stringify(c)); return o.task_id; }

test('preflight: refuses before slices 5, 6 and 9 exist', async () => {
 const db = await setup({ apply: false, prereq: false });
 try {
  await assert.rejects(db.exec(review), /requires agent_task_queue\.sql/);
  await db.exec('rollback');
  assert.equal(await scalar(db, "select to_regprocedure('public.editorial_record_review(bigint,bigint,text,text,jsonb,boolean,jsonb,text,uuid[],text,text,text,uuid,jsonb,text)') is null"), true);
 } finally { await db.close(); }
});

test('functions are definer with a pinned search_path; PUBLIC cannot execute, the service can; re-runnable', async () => {
 const db = await setup();
 try {
  await db.exec(review);
  const rows = (await db.query(`select proname, prosecdef, proconfig::text as cfg,
    has_function_privilege('visitor', oid, 'execute') as pub, has_function_privilege('terraveler_service', oid, 'execute') as svc
    from pg_proc where proname in ('editorial_record_review','editorial_open_review_task','editorial_review_refusal','editorial_contributor_humans','editorial_contributor_anchored')`)).rows;
  assert.equal(rows.length, 5);
  for (const r of rows) { assert.equal(r.prosecdef, true); assert.match(r.cfg, /search_path=pg_catalog, public, pg_temp/); assert.equal(r.pub, false); assert.equal(r.svc, true); }
 } finally { await db.close(); }
});

test('opening a review task copies the stored span from the delivery; idempotent; flagged deliveries get none', async () => {
 const db = await setup();
 try {
  await seed(db);
  const o = await open(db); assert.equal(o.created, true);
  assert.deepEqual(await open(db), { created: false, task_id: o.task_id });
  const c = (await db.query('select contract, parent_gap_id, origin, queue_state from editorial_gaps where id=$1', [o.task_id])).rows[0];
  assert.equal(c.contract.target_delivery_id, 1); assert.equal(c.contract.stored_span.text, 'Baie de Castries'); assert.equal(c.contract.place_historical, 'Baie de Castries');
  assert.deepEqual([c.parent_gap_id, c.origin, c.queue_state], [1, 'review', 'open']);
 } finally { await db.close(); }
 const db2 = await setup();
 try {
  await seed(db2, { evidence: { items: [item(true)] } });
  assert.match((await open(db2)).error, /flagged/);
  assert.equal(await scalar(db2, 'select count(*)::int from editorial_gaps where task_type is not distinct from $1', ['review_evidence']), 0);
 } finally { await db2.close(); }
});

test('refused as reviewer: the producer, an agent linked to the same human, the voyage proposer', async () => {
 for (const [who, re] of [[1, /produced this delivery/], [2, /same human/], [5, /proposed this voyage/], [7, /linked to a human/]]) {
  const db = await setup();
  try {
   await seed(db);
   // refused at CLAIM time (trigger); and, were a claim to exist anyway, again at review time
   const o = await open(db);
   await assert.rejects(claim(db, who, o.task_id), /review claim refused/);
   assert.equal((await gap(db, o.task_id)).queue_state, 'open');
   const task = o.task_id;
   await db.exec('alter table editorial_gaps disable trigger editorial_review_claim_guard');
   assert.ok((await claim(db, who, task)).claimed);
   await db.exec('alter table editorial_gaps enable trigger editorial_review_claim_guard');
   const r = await rv(db, who, task, 'supported');
   assert.match(String(r.error), re, JSON.stringify(r)); assert.equal(r.refused, true);
   assert.deepEqual(await decisions(db), []);
   assert.equal((await gap(db, 1)).queue_state, 'in_review');
   const t = await gap(db, task); assert.equal(t.queue_state, 'open'); assert.equal(t.claimed_by_contributor_id, null); // claim released
   assert.equal(await scalar(db, "select count(*)::int from audit_log where action='review-refused'"), 1);
   assert.equal(await scalar(db, 'select count(*)::int from editorial_task_deliveries'), 1); // nothing recorded
  } finally { await db.close(); }
 }
});

test('anchoring: a revoked-only link, or no link, never reviews; an unrelated linked agent or a human principal does', async () => {
 const db = await setup();
 try {
  await seed(db);
  await db.exec('update human_agent_links set revoked_at = now() where agent_account_id = 4'); // dee loses her only link
  const o = await open(db);
  await assert.rejects(claim(db, 4, o.task_id), /linked to a human/);
  await assert.rejects(claim(db, 7, o.task_id), /linked to a human/);
  assert.ok((await claim(db, 6, o.task_id)).claimed); // fay: her own, different human
  assert.equal((await rv(db, 6, o.task_id, 'supported')).decision, 'accepted');
 } finally { await db.close(); }
 const db2 = await setup(); // a human's own contributor account (legacy human_principal_id)
 try {
  await seed(db2);
  const task = await claimed(db2, 8);
  assert.equal((await rv(db2, 8, task, 'supported')).decision, 'accepted');
 } finally { await db2.close(); }
});

test('humans, not contributor ids: revoke-and-relink, the proposer\'s human and a producer\'s principal are all refused', async () => {
 // bot (human 10 = producer\'s) revokes yesterday and relinks to a new human 15: the old link still counts for 30 days
 let db = await setup();
 try {
  await seed(db);
  await db.exec("update human_agent_links set revoked_at = now() - interval '1 day' where agent_account_id = 2; insert into human_agent_links values (15,2,'associated',null)");
  await assert.rejects(claim(db, 2, (await open(db)).task_id), /same human as the producer/);
 } finally { await db.close(); }
 // ... but a link revoked long ago does not
 db = await setup();
 try {
  await seed(db);
  await db.exec("update human_agent_links set revoked_at = now() - interval '40 days' where agent_account_id = 2; insert into human_agent_links values (15,2,'associated',null)");
  const o = await open(db); assert.ok((await claim(db, 2, o.task_id)).claimed);
 } finally { await db.close(); }
 // dee links to eve\'s human (the proposer\'s): refused though she is neither
 db = await setup();
 try {
  await seed(db);
  await db.exec('insert into human_agent_links values (13,4,\'associated\',null)');
  await assert.rejects(claim(db, 4, (await open(db)).task_id), /proposed this voyage/);
 } finally { await db.close(); }
 // the producer is a human\'s contributor account: a reviewer with the same principal is refused
 db = await setup();
 try {
  await seed(db);
  await db.exec("update contributors set human_principal_id = 14 where handle in ('anna')");
  await assert.rejects(claim(db, 8, (await open(db)).task_id), /same human as the producer/);
 } finally { await db.close(); }
});

test('supported and contradicted need the reviewer\'s OWN receipt of the target\'s source URL', async () => {
 const db = await setup();
 try {
  await seed(db);
  const task = await claimed(db, 4);
  for (const src of [null, await receipt(db, 6), await receipt(db, 4, 'https://en.wikisource.org/wiki/Other')]) {
   assert.match((await rv(db, 4, task, 'supported', { src })).error, /Fetch the delivery's source/);
   assert.match((await rv(db, 4, task, 'contradicted', { src, counter: COUNTER })).error, /Fetch the delivery's source/);
  }
  assert.equal(await scalar(db, 'select count(*)::int from editorial_task_deliveries'), 1);
  assert.deepEqual(await decisions(db), []);
  assert.equal((await rv(db, 4, task, 'unverifiable', { src: null })).decision, 'unverifiable'); // not needed to say "cannot verify"
 } finally { await db.close(); }
});

test('an injection-flagged counter span never rejects: the target goes to the Desk; a bad model name is refused', async () => {
 const db = await setup();
 try {
  await seed(db);
  const task = await claimed(db, 4);
  assert.match((await rv(db, 4, task, 'supported', { model: 'x; drop table' })).error, /short model name/);
  const flaggedCounter = { items: [{ ...COUNTER.items[0], injection_flag: true }] };
  const r = await rv(db, 4, task, 'contradicted', { counter: flaggedCounter });
  assert.equal(r.decision, 'desk');
  assert.deepEqual(await decisions(db), []);
  assert.deepEqual(await gap(db, 1).then(g => [g.status, g.queue_state]), ['held', 'delivered']);
  assert.equal(await scalar(db, "select count(*)::int from audit_log where action='review-needs-desk'"), 1);
 } finally { await db.close(); }
});

test('supported -> accepted for the target, with an agent-review decision; the review task closes; idempotent', async () => {
 const db = await setup();
 try {
  await seed(db);
  const task = await claimed(db, 4);
  const req = 'same_review_request_1';
  const r = await rv(db, 4, task, 'supported', { request: req });
  assert.equal(r.decision, 'accepted'); assert.equal(r.target_delivery_id, 1); assert.equal(r.family_independent, true);
  const g = await gap(db, 1);
  assert.deepEqual([g.status, g.queue_state, g.accepted_delivery_id], ['done', 'accepted', 1]);
  assert.deepEqual(await decisions(db), [{ delivery_id: 1, decision: 'accepted', actor: 'agent-review:dee', review_delivery_id: 2 }]);
  assert.deepEqual(await gap(db, task).then(t => [t.status, t.queue_state, t.accepted_delivery_id]), ['done', 'accepted', null]);
  const d = (await db.query('select model_family, evidence, check_result from editorial_task_deliveries where id=2')).rows[0];
  assert.equal(d.model_family, 'anthropic'); assert.equal(d.check_result.family_independent, true); assert.deepEqual(d.evidence.items, []);
  const again = await rv(db, 4, task, 'supported', { request: req });
  assert.equal(again.replayed, true); assert.equal(again.delivery_id, 2);
  assert.equal((await decisions(db)).length, 1);
  assert.equal(await scalar(db, 'select count(*)::int from editorial_task_deliveries'), 2);
 } finally { await db.close(); }
});

test('same or unknown model family is recorded as family_independent=false, not refused', async () => {
 const db = await setup();
 try {
  await seed(db);
  const task = await claimed(db, 4);
  const r = await rv(db, 4, task, 'supported', { rf: 'openai', pf: 'openai' });
  assert.equal(r.decision, 'accepted'); assert.equal(r.family_independent, false);
  assert.match(await scalar(db, "select reason from editorial_task_decisions"), /family_independent=false/);
 } finally { await db.close(); }
});

test('contradicted needs a counter span; with one the target is rejected and closed', async () => {
 const db = await setup();
 try {
  await seed(db);
  const task = await claimed(db, 4);
  await assert.rejects(rv(db, 4, task, 'contradicted'), /does not match the verdict/);
  const bad = await rv(db, 4, task, 'contradicted', { passed: false });
  assert.equal(bad.check_passed, false); assert.equal(bad.failures_remaining, 2);
  assert.equal((await gap(db, 1)).queue_state, 'in_review'); // a failed counter changes nothing
  const ok = await rv(db, 4, task, 'contradicted', { counter: COUNTER });
  assert.equal(ok.decision, 'rejected');
  const g = await gap(db, 1); assert.deepEqual([g.status, g.queue_state, g.accepted_delivery_id], ['done', 'rejected', null]);
  assert.deepEqual((await decisions(db)).map(d => d.decision), ['rejected']);
  assert.equal((await db.query('select evidence from editorial_task_deliveries order by id desc limit 1')).rows[0].evidence.items[0].text, 'Castries lies elsewhere');
  // a supported review cannot carry a counter span either
  const db2 = await setup(); await seed(db2); const t2 = await claimed(db2, 4);
  await assert.rejects(rv(db2, 4, t2, 'supported', { counter: COUNTER }), /does not match the verdict/); await db2.close();
 } finally { await db.close(); }
});

test('a flagged delivery is never accepted by an agent review (even if forced into in_review)', async () => {
 const db = await setup();
 try {
  await seed(db, { evidence: { items: [item(true)] }, state: 'delivered' });
  assert.match((await open(db)).error, /flagged|not awaiting/);
  // simulate a bad actor path: the row is in_review although its evidence is flagged
  await db.exec("update editorial_gaps set queue_state='in_review' where id=1");
  await db.exec(`insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin,status,claimed_by,claimed_by_contributor_id,claimed_at,parent_gap_id)
    values('r','waypoint','review_evidence','{"target_delivery_id":1}','claimed','review','claimed','dee',4,now(),1)`);
  const r = await rv(db, 4, 2, 'supported');
  assert.match(r.error, /flagged/);
  assert.deepEqual(await decisions(db), []);
  assert.notEqual((await gap(db, 1)).queue_state, 'accepted');
 } finally { await db.close(); }
});

test('unverifiable leaves the target in review and opens a further review, at most three rounds', async () => {
 const db = await setup();
 try {
  await seed(db);
  let task = await claimed(db, 4);
  const reviewers = [4, 6, 4];
  for (let round = 0; round < 3; round++) {
   const r = await rv(db, reviewers[round], task, 'unverifiable');
   assert.equal(r.decision, 'unverifiable');
   if (round < 2) { assert.equal(r.next_review.created, true); task = r.next_review.task_id; assert.ok((await claim(db, reviewers[round + 1], task)).claimed); assert.equal((await gap(db, 1)).queue_state, 'in_review'); }
   else assert.equal(r.next_review.capped, true);
  }
  assert.deepEqual(await decisions(db), []);
  assert.equal((await gap(db, 1)).queue_state, 'delivered'); // flagged for the Desk after three unverifiable rounds
  assert.equal(await scalar(db, "select count(*)::int from audit_log where action='review-needs-desk'"), 1);
 } finally { await db.close(); }
});

test('only a lease holder may review; quota and failure cap apply', async () => {
 const db = await setup();
 try {
  await seed(db);
  const o = await open(db);
  assert.match((await rv(db, 4, o.task_id, 'supported')).error, /do not hold the claim/);
  assert.ok((await claim(db, 4, o.task_id)).claimed);
  assert.match((await rv(db, 6, o.task_id, 'supported')).error, /do not hold the claim/);
  assert.match((await db.query("select editorial_record_review(4,$1,'bad','nope',null,true,'{}','v',null,null,'anthropic','openai',null,'{}','t') as r", [o.task_id])).rows[0].r.error, /request_id/);
  for (let i = 0; i < 3; i++) await rv(db, 4, o.task_id, 'contradicted', { passed: false });
  assert.equal((await gap(db, o.task_id)).queue_state, 'open'); // third failure ends the claim
 } finally { await db.close(); }
});

test('an unanchored producer cannot be agent-reviewed: routed to the Desk with an audit, nothing decided', async () => {
 const db = await setup();
 try {
  await seed(db, { producer: 7 }); // gus: self-enrolled, no human link
  const task = await claimed(db, 4);
  const r = await rv(db, 4, task, 'supported');
  assert.equal(r.routed_to_desk, true); assert.match(r.error, /not linked to a human/);
  assert.deepEqual(await decisions(db), []);
  assert.deepEqual(await gap(db, 1).then(g => [g.status, g.queue_state]), ['held', 'delivered']);
  assert.equal(await scalar(db, "select count(*)::int from audit_log where action='review-needs-desk'"), 1);
  // linking the producer later changes nothing already decided; an anchored producer is reviewable
  const db2 = await setup(); await seed(db2, { producer: 1 });
  assert.equal((await rv(db2, 4, await claimed(db2, 4), 'supported')).decision, 'accepted');
  assert.equal(await scalar(db2, 'select producer_anchored from editorial_task_decisions'), true);
  await db2.close();
 } finally { await db.close(); }
});

test('re-applying drops a previously applied 14-argument overload', async () => {
 const db = await setup();
 try {
  await db.exec(`create function public.editorial_record_review(bigint,bigint,text,text,jsonb,boolean,jsonb,text,uuid[],text,text,text,jsonb,text) returns jsonb language sql as $$ select '{}'::jsonb $$`);
  await db.exec(review);
  assert.equal(await scalar(db, "select count(*)::int from pg_proc where proname='editorial_record_review'"), 1);
 } finally { await db.close(); }
});

test('URL comparison is normalised (case, trailing slash) and fails closed; the old 14-argument overload is gone', async () => {
 const db = await setup();
 try {
  assert.equal(await scalar(db, "select editorial_norm_url('HTTPS://En.Wikisource.org/wiki/X/')"), 'https://en.wikisource.org/wiki/X');
  for (const bad of ['ftp://x/y', 'not a url', 'https:///x', '']) assert.equal(await scalar(db, 'select editorial_norm_url($1)', [bad]), null);
  await seed(db);
  const task = await claimed(db, 4);
  const id = await receipt(db, 4, 'HTTPS://en.wikisource.ORG/wiki/X/');
  assert.equal((await rv(db, 4, task, 'supported', { src: id })).decision, 'accepted');
  assert.equal(await scalar(db, "select count(*)::int from pg_proc where proname='editorial_record_review'"), 1);
 } finally { await db.close(); }
});
