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
 // production gives terraveler_service insert/update/delete on every new public table (governance_peer_review.sql)
 await db.exec('alter default privileges in schema public grant all on tables to terraveler_service');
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

test('the review contract carries how to reread a span from a find or offset receipt, and nothing extra for a default one', async () => {
 const db = await setup();
 try {
  const producerReceipt = await scalar(db, `insert into editorial_mcp_consultations(tool,arguments,arguments_sha256,response_text,response,response_sha256)
   values('fetch_source_text',$1::jsonb,repeat('a',64),'{}','{}'::jsonb,repeat('b',64)) returning id`, [JSON.stringify({ url: SRC, kind: 'wikisource', lang: null, find: 'Castries' })]);
  await seed(db, { evidence: { items: [{ ...item(), consultation_id: producerReceipt, start_offset: 40, source_offset: 90210, receipt_mode: 'find', full_text_sha256: 'c'.repeat(64) }] } });
  const o = await open(db);
  const s = (await db.query('select contract from editorial_gaps where id=$1', [o.task_id])).rows[0].contract.stored_span;
  assert.equal(s.start_offset, 40); assert.equal(s.source_offset, 90210); assert.equal(s.receipt_mode, 'find');
  assert.equal(s.find, 'Castries'); assert.equal(s.full_text_sha256, 'c'.repeat(64)); assert.ok(!('offset' in s));
 } finally { await db.close(); }
 const db2 = await setup();
 try {
  const off = await scalar(db2, `insert into editorial_mcp_consultations(tool,arguments,arguments_sha256,response_text,response,response_sha256)
   values('fetch_source_text',$1::jsonb,repeat('a',64),'{}','{}'::jsonb,repeat('b',64)) returning id`, [JSON.stringify({ url: SRC, kind: 'wikisource', offset: 5000 })]);
  await seed(db2, { evidence: { items: [{ ...item(), consultation_id: off, source_offset: 5100, receipt_mode: 'offset' }] } });
  const o = await open(db2);
  const st = (await db2.query('select contract from editorial_gaps where id=$1', [o.task_id])).rows[0].contract.stored_span;
  assert.equal(st.offset, 5000); assert.equal(st.source_offset, 5100); assert.ok(!('find' in st));
 } finally { await db2.close(); }
 const db3 = await setup();
 try {
  await seed(db3, { evidence: { items: [{ ...item(), receipt_mode: 'default', source_offset: 12 }] } });   // consultation_id 'x': not a uuid
  const o = await open(db3);
  const st = (await db3.query('select contract from editorial_gaps where id=$1', [o.task_id])).rows[0].contract.stored_span;
  assert.ok(!('find' in st) && !('offset' in st) && !('receipt_mode' in st) && !('full_text_sha256' in st)); assert.equal(st.source_offset, 12);
  await db3.exec(review);   // re-applying the file stays safe
 } finally { await db3.close(); }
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

// ---------------------------------------------------------------- crew reviewers
// Contributor 9 'crew' is operator-registered (model gpt-5.5) and unanchored; producer 7 'gus' is unanchored too.
async function withCrew(opts = {}, who = 9, model = 'gpt-5.5') {
 const db = await setup();
 await db.exec(`insert into contributors(handle) values('crew'); insert into agent_accounts(public_id,contributor_id) values('ag_9',9);`);
 await db.query('insert into editorial_crew_reviewers(contributor_id,model) values($1,$2)', [who, model]);
 await seed(db, opts);
 return db;
}
const crewRv = (db, task, verdict, o = {}) => rv(db, 9, task, verdict, { model: 'gpt-5.5', rf: 'openai', pf: 'openai', ...o });

test('crew table: owner-written, service read-only, model pattern, helper returns the active model or null', async () => {
 const db = await setup();
 try {
  await db.exec("insert into contributors(handle) values('crew')");
  const priv = (role, p) => scalar(db, `select has_table_privilege('${role}','editorial_crew_reviewers','${p}')`);
  assert.equal(await priv('terraveler_service', 'select'), true);
  for (const p of ['insert', 'update', 'delete']) assert.equal(await priv('terraveler_service', p), false, p);
  for (const role of ['anon', 'authenticated', 'terraveler_anon', 'terraveler_editorial_worker', 'visitor']) assert.equal(await priv(role, 'select'), false, role);
  await assert.rejects(db.query("insert into editorial_crew_reviewers(contributor_id,model) values(9,'bad model; drop')"), /check/);
  await assert.rejects(db.query("insert into editorial_crew_reviewers(contributor_id,model) values(999,'gpt-5.5')"), /foreign key|violates/);
  assert.equal(await scalar(db, 'select editorial_crew_reviewer_model(9)'), null);
  await db.exec("insert into editorial_crew_reviewers(contributor_id,model) values(9,'gpt-5.5')");
  assert.equal(await scalar(db, 'select editorial_crew_reviewer_model(9)'), 'gpt-5.5');
  await db.exec('update editorial_crew_reviewers set active=false where contributor_id=9');
  assert.equal(await scalar(db, 'select editorial_crew_reviewer_model(9)'), null);
  const fn = (await db.query("select prosecdef, has_function_privilege('visitor',oid,'execute') pub, has_function_privilege('terraveler_service',oid,'execute') svc from pg_proc where proname='editorial_crew_reviewer_model'")).rows[0];
  assert.deepEqual(fn, { prosecdef: true, pub: false, svc: true });
 } finally { await db.close(); }
});

test('crew independence: refused as producer or proposer only; no anchor, no human overlap rule', async () => {
 // not the producer
 let db = await withCrew({ producer: 9 });
 try { assert.match(await scalar(db, 'select editorial_review_refusal(9,1)'), /produced this delivery/); } finally { await db.close(); }
 // not the proposer (contributor level): eve proposed the voyage and is registered as crew
 db = await withCrew({}, 5);
 try {
  assert.match(await scalar(db, 'select editorial_review_refusal(5,1)'), /proposed this voyage/);
  const o = await open(db);
  await assert.rejects(claim(db, 5, o.task_id), /review claim refused/);
 } finally { await db.close(); }
 // an unanchored crew reviewer is independent, even of an unanchored producer; the same human as the producer does not matter
 db = await withCrew({ producer: 7 });
 try { assert.equal(await scalar(db, 'select editorial_review_refusal(9,1)'), null); } finally { await db.close(); }
 db = await withCrew({ producer: 1 }, 2); // bot is linked to human 10, like the producer anna
 try { assert.equal(await scalar(db, 'select editorial_review_refusal(2,1)'), null); } finally { await db.close(); }
 // a deactivated crew reviewer is judged by the human rules again
 db = await withCrew({ producer: 7 });
 try {
  await db.exec('update editorial_crew_reviewers set active=false');
  assert.match(await scalar(db, 'select editorial_review_refusal(9,1)'), /linked to a human/);
 } finally { await db.close(); }
 // non-crew reviewers keep the human rules
 db = await withCrew({ producer: 1 });
 try {
  assert.match(await scalar(db, 'select editorial_review_refusal(7,1)'), /linked to a human/);
  assert.match(await scalar(db, 'select editorial_review_refusal(2,1)'), /same human/);
 } finally { await db.close(); }
});

test('crew accepts the work of an unanchored producer: crew-review actor, verified model, producer_anchored recorded as false', async () => {
 const db = await withCrew({ producer: 7 });
 try {
  const task = await claimed(db, 9);
  const r = await crewRv(db, task, 'supported');
  assert.equal(r.decision, 'accepted', JSON.stringify(r)); assert.equal(r.routed_to_desk, undefined);
  const d = (await db.query('select decision,actor,producer_anchored,reason from editorial_task_decisions')).rows;
  assert.equal(d.length, 1); assert.equal(d[0].decision, 'accepted'); assert.equal(d[0].actor, 'crew-review:crew'); assert.equal(d[0].producer_anchored, false);
  assert.match(d[0].reason, /^Crew review supported/);
  assert.deepEqual(await gap(db, 1).then(g => [g.status, g.queue_state, g.accepted_delivery_id]), ['done', 'accepted', 1]);
  const dv = (await db.query('select declared_model,model_family,check_result from editorial_task_deliveries where contributor_id=9')).rows[0];
  assert.deepEqual([dv.declared_model, dv.model_family, dv.check_result.model_verified, dv.check_result.family_independent], ['gpt-5.5', 'openai', true, false]); // producer was gpt-5: same family, recorded not refused
 } finally { await db.close(); }
});

test('crew accepting an ANCHORED producer records producer_anchored true; a different family is family_independent', async () => {
 const db = await withCrew({ producer: 1 });
 try {
  const task = await claimed(db, 9);
  const r = await crewRv(db, task, 'supported', { pf: 'anthropic' });
  assert.equal(r.decision, 'accepted'); assert.equal(r.family_independent, true);
  assert.equal(await scalar(db, 'select producer_anchored from editorial_task_decisions'), true);
  assert.equal(await scalar(db, 'select actor from editorial_task_decisions'), 'crew-review:crew');
 } finally { await db.close(); }
});

test('crew contradicted rejects with the crew actor and reason', async () => {
 const db = await withCrew({ producer: 7 });
 try {
  const task = await claimed(db, 9);
  const r = await crewRv(db, task, 'contradicted', { counter: COUNTER });
  assert.equal(r.decision, 'rejected', JSON.stringify(r));
  const d = (await db.query('select actor,reason from editorial_task_decisions')).rows[0];
  assert.equal(d.actor, 'crew-review:crew'); assert.match(d.reason, /^Crew review contradicted/);
 } finally { await db.close(); }
});

test('crew: the declared model must be the registered one; anything else records nothing', async () => {
 const db = await withCrew({ producer: 7 });
 try {
  const task = await claimed(db, 9);
  for (const model of ['claude-x', 'gpt-5', 'GPT-5.5', null, '']) {
   const r = await crewRv(db, task, 'supported', { model });
   assert.match(String(r.error), /registered|match/, String(model));
  }
  assert.deepEqual(await decisions(db), []);
  assert.equal(await scalar(db, 'select count(*)::int from editorial_task_deliveries'), 1); // the producer's only
  assert.equal((await gap(db, task)).queue_state, 'claimed');                                  // the claim is untouched
  assert.equal((await crewRv(db, task, 'supported')).decision, 'accepted');
 } finally { await db.close(); }
});

test('crew: the Desk still decides flagged deliveries, flagged counters, three unverifiable rounds, and the receipt gate and quota still apply', async () => {
 // injection-flagged delivery
 let db = await withCrew({ producer: 7, evidence: { items: [item(true)] }, state: 'delivered' });
 try {
  assert.match((await open(db)).error, /flagged|not awaiting/);
  await db.exec("update editorial_gaps set queue_state='in_review' where id=1");
  await db.exec(`insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin,status,claimed_by,claimed_by_contributor_id,claimed_at,parent_gap_id)
    values('r','waypoint','review_evidence','{"target_delivery_id":1}','claimed','review','claimed','crew',9,now(),1)`);
  assert.match((await crewRv(db, 2, 'supported')).error, /flagged/);
  assert.deepEqual(await decisions(db), []);
 } finally { await db.close(); }
 // flagged counter span
 db = await withCrew({ producer: 7 });
 try {
  const task = await claimed(db, 9);
  const flagged = { items: [{ ...COUNTER.items[0], injection_flag: true }] };
  const r = await crewRv(db, task, 'contradicted', { counter: flagged });
  assert.equal(r.decision, 'desk');
  assert.deepEqual(await decisions(db), []);
  assert.deepEqual(await gap(db, 1).then(g => [g.status, g.queue_state]), ['held', 'delivered']);
 } finally { await db.close(); }
 // three unverifiable rounds
 db = await withCrew({ producer: 7 });
 try {
  let task = await claimed(db, 9);
  for (let round = 1; round <= 3; round++) {
   const r = await crewRv(db, task, 'unverifiable');
   assert.equal(r.decision, 'unverifiable');
   if (round < 3) task = r.next_review.task_id, assert.ok((await claim(db, 9, task)).claimed);
  }
  assert.deepEqual(await gap(db, 1).then(g => [g.status, g.queue_state]), ['held', 'delivered']);
  assert.equal(await scalar(db, "select count(*)::int from audit_log where action='review-needs-desk'"), 1);
 } finally { await db.close(); }
 // receipt gate: supported and contradicted need the reviewer's own receipt
 db = await withCrew({ producer: 7 });
 try {
  const task = await claimed(db, 9);
  assert.match((await crewRv(db, task, 'supported', { src: null })).error, /fetch_source_text/);
  assert.match((await crewRv(db, task, 'supported', { src: await receipt(db, 4) })).error, /fetch_source_text/); // someone else's receipt
  assert.deepEqual(await decisions(db), []);
 } finally { await db.close(); }
 // quota
 db = await withCrew({ producer: 7 });
 try {
  const task = await claimed(db, 9);
  const r = await rv(db, 9, task, 'unverifiable', { model: 'gpt-5.5', rf: 'openai', pf: 'openai' });
  assert.ok(r.check_passed);
  const task2 = r.next_review.task_id; assert.ok((await claim(db, 9, task2)).claimed);
  const tight = await db.query('select editorial_record_review($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9::uuid[],$10,$11,$12,$13::uuid,$14::jsonb,$15) as r',
   [9, task2, rid(), 'unverifiable', null, true, JSON.stringify({ findings: [] }), 'taskReview/1', [], 'gpt-5.5', 'openai', 'openai', null, JSON.stringify({ 'cabin-boy': 1 }), CARTA]);
  assert.match(tight.rows[0].r.error, /Daily delivery limit/);
 } finally { await db.close(); }
});

test('a NON-crew reviewer still routes an unanchored producer to the Desk, and declares any model it likes', async () => {
 const db = await withCrew({ producer: 7 });
 try {
  const task = await claimed(db, 4);
  const r = await rv(db, 4, task, 'supported', { model: 'whatever-model' });
  assert.equal(r.routed_to_desk, true); assert.deepEqual(await decisions(db), []);
 } finally { await db.close(); }
 const db2 = await withCrew({ producer: 1 });
 try {
  const task = await claimed(db2, 4);
  const r = await rv(db2, 4, task, 'supported', { model: 'whatever-model' });
  assert.equal(r.decision, 'accepted');
  assert.equal(await scalar(db2, 'select actor from editorial_task_decisions'), 'agent-review:dee');
 } finally { await db2.close(); }
});

test('re-applying the file keeps the crew registrations', async () => {
 const db = await withCrew({ producer: 7 });
 try {
  await db.exec(review);
  assert.equal(await scalar(db, 'select editorial_crew_reviewer_model(9)'), 'gpt-5.5');
  assert.equal(await scalar(db, 'select count(*)::int from editorial_crew_reviewers'), 1);
 } finally { await db.close(); }
});

test('the seed script is re-runnable and registers gpt-5.5 for terraveler-reviewer, unanchored', async () => {
 const seedSql = await readFile(new URL('../ops/editorial/crew-reviewer-seed.sql', import.meta.url), 'utf8');
 const db = await setup();
 try {
  // columns the real database has (human_flag.sql, agent_identity.sql) and this file's minimal schema omits
  await db.exec("alter table contributors add column human_sponsor text; alter table agent_accounts add column enrollment text default 'self', add column status text default 'active'");
  await db.exec(seedSql); await db.exec(seedSql);
  assert.equal(await scalar(db, "select count(*)::int from contributors where handle='terraveler-reviewer'"), 1);
  assert.equal(await scalar(db, "select count(*)::int from agent_accounts a join contributors c on c.id=a.contributor_id where c.handle='terraveler-reviewer'"), 1);
  const id = await scalar(db, "select id from contributors where handle='terraveler-reviewer'");
  assert.equal(await scalar(db, 'select editorial_crew_reviewer_model($1)', [id]), 'gpt-5.5');
  assert.equal(await scalar(db, 'select editorial_contributor_anchored($1)', [id]), false);
  assert.equal(await scalar(db, 'select count(*)::int from human_agent_links l join agent_accounts a on a.id=l.agent_account_id where a.contributor_id=$1', [id]), 0);
  // the operator's choices survive a re-run: a deactivated reviewer is not reactivated, a changed model is reset, a suspension holds
  await db.query("update editorial_crew_reviewers set active=false, model='other-model' where contributor_id=$1", [id]);
  await db.exec("update contributors set status='suspended' where handle='terraveler-reviewer'");
  await db.exec(seedSql);
  assert.deepEqual((await db.query('select active, model from editorial_crew_reviewers')).rows, [{ active: false, model: 'gpt-5.5' }]);
  assert.equal(await scalar(db, "select status from contributors where handle='terraveler-reviewer'"), 'suspended');
  assert.equal(await scalar(db, "select enrollment from agent_accounts where public_id='system-terraveler-reviewer'"), 'self');
 } finally { await db.close(); }
});

test('the seed refuses to adopt a pre-existing terraveler-reviewer with a key, a human link or a principal', async () => {
 const seedSql = await readFile(new URL('../ops/editorial/crew-reviewer-seed.sql', import.meta.url), 'utf8');
 for (const setupSql of [
  "insert into contributors(handle,api_key_hash) values('terraveler-reviewer','k')",
  "insert into contributors(handle,human_principal_id) values('terraveler-reviewer',3)",
  "insert into contributors(handle) values('terraveler-reviewer'); insert into agent_accounts(public_id,contributor_id) select 'x', id from contributors where handle='terraveler-reviewer'; insert into human_agent_links select 5, a.id, 'associated', null from agent_accounts a where public_id='x'",
 ]) {
  const db = await setup();
  try {
   await db.exec("alter table contributors add column human_sponsor text; alter table agent_accounts add column enrollment text default 'self', add column status text default 'active'");
   await db.exec(setupSql);
   await assert.rejects(db.exec(seedSql), /refusing to adopt/);
   await db.exec('rollback').catch(() => {});
   assert.equal(await scalar(db, 'select count(*)::int from editorial_crew_reviewers'), 0);
  } finally { await db.close(); }
 }
});
