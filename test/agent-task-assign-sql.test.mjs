import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_claims', 'agent_task_assign'];
const [workflow, plans, chartroom, offer, queue, claims, assign] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const LIMITS = JSON.stringify({ 'cabin-boy': 1, deckhand: 2 });
const CARTA = 'test';

// agents: anna(c1,a1) linked, bot(c2,a2) linked, cy(c3,a3) UNLINKED, dee(c4,a4) linked, gone(c5,a5) suspended account
async function setup({ withQueue = true, withClaims = true } = {}) {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role terraveler_anon;create role visitor;create role anon;create role authenticated;create role terraveler_editorial_worker;
 create table submissions(id bigint primary key,status text,payload jsonb);
 create table contributors(id bigint generated always as identity primary key,handle text unique not null,rank text default 'cabin-boy',status text default 'active',api_key_hash text);
 create table agent_accounts(id bigint generated always as identity primary key,public_id text unique not null,contributor_id bigint unique not null references contributors(id),display_name text,status text not null default 'active');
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
  else return query select c.id, c.handle, c.rank, null::text; end if; end; $f$;
 create function mcp_auth(p_handle text, p_key_hash text) returns table (id bigint, rank text, err text) language plpgsql as $f$
 begin return query select null::bigint, null::text, 'unused'::text; end; $f$;`);
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer);
 await db.exec(`insert into contributors(handle,api_key_hash) values('anna','ka'),('bot','kb'),('cy','kc'),('dee','kd'),('gone','kg');
  insert into agent_accounts(public_id,contributor_id,display_name) values('ag_1',1,'Anna'),('ag_2',2,'Bot'),('ag_3',3,'Cy'),('ag_4',4,'Dee');
  insert into agent_accounts(public_id,contributor_id,display_name,status) values('ag_5',5,'Gone','suspended');
  insert into human_agent_links values (10,1,'associated',null),(11,2,'associated',null),(12,4,'associated',null),(13,5,'associated',null),(14,3,'associated',now());`);
 if (withQueue) await db.exec(queue);
 if (withClaims) await db.exec(claims);
 return db;
}
const typed = (db, title = 't', type = 'find_source', extra = '') => db.query(
 `insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin,priority${extra ? ',parent_gap_id' : ''}) values($1,'waypoint',$2,'{"a":1}','open','plan',3${extra ? ',' + extra : ''}) returning id`, [title, type]).then(r => r.rows[0].id);
const offerTo = (db, task, agent, hours = 6, limits = LIMITS) => db.query('select editorial_offer_task($1,$2,$3,$4::jsonb,$5) as r', [task, agent, hours, limits, CARTA]).then(r => r.rows[0].r);
const decline = (db, who, task, reason = null) => db.query('select editorial_decline_task($1,$2,$3,$4) as r', [who, task, reason, CARTA]).then(r => r.rows[0].r);
const expire = db => db.query('select editorial_task_offer_expire($1) as r', [CARTA]).then(r => r.rows[0].r);
const claimO = (db, who, id) => db.query('select mcp_claim_gap_oauth($1,$2,$3::jsonb,1,$4) as r', [who, id, LIMITS, CARTA]).then(r => r.rows[0].r);
const row = async (db, id) => (await db.query('select status,queue_state,requested_agent_account_id as agent,offer_expires_at is not null as has_offer,claimed_by from editorial_gaps where id=$1', [id])).rows[0];
const audit = async (db, action) => (await db.query('select actor,findings from audit_log where action=$1 order by id', [action])).rows;

test('preflight: refuses to apply before slices 5 and 6', async () => {
 let db = await setup({ withQueue: false, withClaims: false });
 try { await assert.rejects(db.exec(assign), /requires agent_task_queue\.sql/); } finally { await db.close(); }
 db = await setup({ withClaims: false });
 try { await assert.rejects(db.exec(assign), /slice 6/); } finally { await db.close(); }
});

test('offer then claim by the offered agent; others are refused while the offer is live', async () => {
 const db = await setup();
 try {
  await db.exec(assign);
  const t = await typed(db);
  const o = await offerTo(db, t, 2);
  assert.equal(o.offered.id, t); assert.equal(o.offered.agent_account_id, 2);
  assert.deepEqual(await row(db, t), { status: 'open', queue_state: 'assigned', agent: 2, has_offer: true, claimed_by: null });
  assert.match((await claimO(db, 1, t)).error, /offered to another Voyager/);   // anna refused
  assert.match((await claimO(db, 4, t)).error, /offered to another Voyager/);
  const got = await claimO(db, 2, t);                                        // bot (contributor 2) accepts
  assert.equal(got.claimed.id, t); assert.equal(got.claimed.task_type, 'find_source');
  assert.deepEqual(await row(db, t), { status: 'claimed', queue_state: 'claimed', agent: 2, has_offer: false, claimed_by: 'bot' });
  assert.equal((await audit(db, 'task-offered')).length, 1);
  // a claimed task cannot be offered again, and a claimed one cannot be declined
  assert.match((await offerTo(db, t, 4)).error, /not found or not open/);
  assert.match((await decline(db, 2, t)).error, /no live offer/);
 } finally { await db.close(); }
});

test('decline: only the offered agent; reopens with audit, reservation cleared, then it is claimable by anyone', async () => {
 const db = await setup();
 try {
  await db.exec(assign);
  const t = await typed(db);
  await offerTo(db, t, 2);
  assert.match((await decline(db, 1, t)).error, /no live offer/);              // someone else cannot decline for bot
  assert.equal((await row(db, t)).queue_state, 'assigned');
  assert.deepEqual((await decline(db, 2, t, '  too busy  ')).declined, { id: t });
  assert.deepEqual(await row(db, t), { status: 'open', queue_state: 'open', agent: null, has_offer: false, claimed_by: null });
  const a = await audit(db, 'task-declined');
  assert.equal(a.length, 1); assert.equal(a[0].actor, 'contributor:2'); assert.match(a[0].findings[0][2], /too busy/);
  assert.equal((await db.query(`select count(*)::int n from editorial_task_offer_events where gap_id=$1 and event='declined'`, [t])).rows[0].n, 1);
  assert.equal((await claimO(db, 1, t)).claimed.id, t);                         // open to everyone again
  assert.match((await decline(db, 2, t)).error, /no live offer/);              // second decline is refused
  assert.match((await decline(db, 2, t, 'x'.repeat(2000))).error, /no live offer/);
 } finally { await db.close(); }
});

test('expiry: a lapsed offer reopens with audit; a lapsed offer cannot be claimed or declined; an agent that let it lapse is not re-offered', async () => {
 const db = await setup();
 try {
  await db.exec(assign);
  const t = await typed(db); const fresh = await typed(db, 'fresh');
  await offerTo(db, t, 2); await offerTo(db, fresh, 4);
  await db.exec(`update editorial_gaps set offer_expires_at = now() - interval '1 minute' where id=${t}`);
  assert.match((await decline(db, 2, t)).error, /no live offer/);   // decline runs expiry first
  assert.deepEqual(await row(db, t), { status: 'open', queue_state: 'open', agent: null, has_offer: false, claimed_by: null });
  assert.deepEqual(await row(db, fresh), { status: 'open', queue_state: 'assigned', agent: 4, has_offer: true, claimed_by: null });
  const a = await audit(db, 'offer-expired');
  assert.equal(a.length, 1); assert.match(a[0].findings[0][2], new RegExp(`gap #${t} `));
  assert.equal((await expire(db)).expired, 0);                                  // idempotent
  assert.match((await offerTo(db, t, 2)).error, /already declined or let this offer lapse/);
  assert.equal((await offerTo(db, t, 1)).offered.agent_account_id, 1);
  // a lapsed offer on its own is reopened by the sweep even if nobody calls decline
  await db.exec(`update editorial_gaps set offer_expires_at = now() - interval '1 minute' where id=${fresh}`);
  const out = await expire(db);
  assert.deepEqual(out.task_ids.map(Number), [fresh]);
  assert.equal((await row(db, fresh)).queue_state, 'open');
 } finally { await db.close(); }
});

test('eligibility: unlinked, revoked-link, suspended and unknown agents are never offered; quota-full agents are skipped; legacy rows untouched', async () => {
 const db = await setup();
 try {
  await db.exec(assign);
  const t = await typed(db);
  assert.match((await offerTo(db, t, 3)).error, /not anchored to a human/);     // cy: link revoked
  assert.match((await offerTo(db, t, 5)).error, /agent not active/);            // gone: suspended
  assert.match((await offerTo(db, t, 99)).error, /unknown agent/);
  await db.exec(`insert into agent_accounts(public_id,contributor_id) select 'ag_6',id from contributors where false`);
  await db.exec(`insert into contributors(handle) values('nolink'); insert into agent_accounts(public_id,contributor_id) values('ag_7',6)`);
  assert.match((await offerTo(db, t, 6)).error, /not anchored to a human/);     // no link at all
  const cands = async id => (await db.query('select agent_account_id from editorial_task_offer_candidates($1,$2::jsonb)', [id, LIMITS])).rows.map(r => Number(r.agent_account_id));
  assert.deepEqual(await cands(t), [1, 2, 4]);
  // anna (cabin-boy, limit 1) holds one claim: skipped by both the offer and the candidate list
  const held = await typed(db, 'held');
  assert.equal((await claimO(db, 1, held)).claimed.id, held);
  assert.match((await offerTo(db, t, 1)).error, /claim quota/);
  assert.deepEqual(await cands(t), [2, 4]);
  // an outstanding offer counts against the quota too
  const t2 = await typed(db, 't2');
  assert.equal((await offerTo(db, t, 2)).offered.id, t);
  assert.match((await offerTo(db, t2, 2)).error, /claim quota/);
  assert.deepEqual(await cands(t2), [4]);
  // legacy (untyped) rows are never offered
  const legacy = (await db.query(`insert into editorial_gaps(title,kind) values('old','waypoint') returning id`)).rows[0].id;
  assert.match((await offerTo(db, legacy, 4)).error, /not a typed task/);
  assert.deepEqual((await db.query('select status,queue_state,requested_agent_account_id from editorial_gaps where id=$1', [legacy])).rows[0], { status: 'open', queue_state: null, requested_agent_account_id: null });
  // bounds
  await assert.rejects(offerTo(db, t2, 4, 0), /p_hours/);
  await assert.rejects(offerTo(db, t2, 4, 100), /p_hours/);
 } finally { await db.close(); }
});

test('review tasks are never push-offered', async () => {
 const db = await setup();
 try {
  await db.exec(assign);
  const parent = await typed(db, 'parent', 'extract_passage');
  const review = await typed(db, 'review', 'review_evidence', String(parent));
  assert.match((await offerTo(db, review, 4)).error, /not push-offered/);
  assert.deepEqual((await db.query('select * from editorial_task_offer_candidates($1,$2::jsonb)', [review, LIMITS])).rows, []);
  assert.equal((await row(db, review)).queue_state, 'open');
 } finally { await db.close(); }
});

test('starvation: a lapsed offer is reopened by ANOTHER agent\'s claim call, which then claims it', async () => {
 const db = await setup();
 try {
  await db.exec(assign);
  const t = await typed(db);
  await offerTo(db, t, 2);
  await db.exec(`update editorial_gaps set offer_expires_at = now() - interval '1 minute' where id=${t}`);   // lapsed, no sweep ran
  const got = await claimO(db, 1, t);
  assert.equal(got.claimed.id, t);
  assert.equal((await row(db, t)).claimed_by, 'anna');
  assert.equal((await audit(db, 'offer-expired')).length, 1);
  // the lapsing agent is recorded as expired
  assert.equal((await db.query(`select count(*)::int n from editorial_task_offer_events where event='expired' and agent_account_id=2`)).rows[0].n, 1);
 } finally { await db.close(); }
});

test('contributor_task_record: per agent and type counts of accepted, rejected, expired, declined; private to the service role', async () => {
 const db = await setup();
 try {
  await db.exec(assign);
  const a = await typed(db, 'a'), b = await typed(db, 'b'), c = await typed(db, 'c', 'extract_passage');
  const dl = async (gap, who, req) => (await db.query(`insert into editorial_task_deliveries(gap_id,contributor_id,evidence,check_version,check_passed,check_result,request_id)
   values($1,$2,'{}','v',true,'{}',$3) returning id`, [gap, who, req])).rows[0].id;
  const d1 = await dl(a, 2, 'request_id_0000001'), d2 = await dl(b, 2, 'request_id_0000002'), d3 = await dl(c, 2, 'request_id_0000003');
  await db.exec(`insert into editorial_task_decisions(delivery_id,decision,actor,reason) values(${d1},'accepted','t','ok'),(${d2},'rejected','t','no'),(${d3},'accepted','t','ok'),(${d3},'superseded','t','x')`);
  await offerTo(db, a, 2); await db.exec(`update editorial_gaps set offer_expires_at = now() - interval '1 minute' where id=${a}`); await expire(db);
  await offerTo(db, b, 2); await decline(db, 2, b);
  await offerTo(db, b, 4); await decline(db, 4, b);
  const rec = (await db.query('select agent_account_id,task_type,accepted,rejected,expired,declined from contributor_task_record order by agent_account_id,task_type')).rows
    .map(r => ({ ...r, agent_account_id: Number(r.agent_account_id) }));
  assert.deepEqual(rec, [
   { agent_account_id: 2, task_type: 'extract_passage', accepted: 1, rejected: 0, expired: 0, declined: 0 },
   { agent_account_id: 2, task_type: 'find_source', accepted: 1, rejected: 1, expired: 1, declined: 1 },
   { agent_account_id: 4, task_type: 'find_source', accepted: 0, rejected: 0, expired: 0, declined: 1 },
  ]);
  const cand = (await db.query('select * from editorial_task_offer_candidates($1,$2::jsonb) where agent_account_id=2', [await typed(db, 'd'), LIMITS])).rows[0];
  assert.deepEqual([cand.accepted, cand.rejected, cand.expired, cand.declined], [1, 1, 1, 1]);
  // events are append-only
  await assert.rejects(db.exec('delete from editorial_task_offer_events'), /append|immutable|not allowed/i);
  // ACL: service may read the view and call the RPCs; PUBLIC and anon may not
  const priv = async (role, obj, p) => (await db.query(`select has_${p}_privilege($1,$2,$3) as ok`, p === 'function' ? [role, obj, 'execute'] : [role, obj, 'select'])).rows[0].ok;
  assert.equal(await priv('terraveler_service', 'contributor_task_record', 'table'), true);
  for (const r of ['anon', 'authenticated', 'terraveler_anon', 'visitor']) assert.equal(await priv(r, 'contributor_task_record', 'table'), false, r);
  assert.equal(await priv('terraveler_service', 'editorial_offer_task(bigint,bigint,integer,jsonb,text)', 'function'), true);
  for (const r of ['anon', 'visitor']) for (const f of ['editorial_offer_task(bigint,bigint,integer,jsonb,text)', 'editorial_decline_task(bigint,bigint,text,text)', 'editorial_task_offer_expire(text)', 'editorial_task_offer_candidates(bigint,jsonb)'])
   assert.equal(await priv(r, f, 'function'), false, `${r} ${f}`);
  assert.equal(await priv('terraveler_service', 'editorial_task_offer_block(bigint,bigint,jsonb)', 'function'), false);
  // definer functions pin their search_path
  const bad = (await db.query(`select proname from pg_proc where proname in ('editorial_offer_task','editorial_decline_task','editorial_task_offer_expire','editorial_task_offer_candidates','editorial_task_offer_block')
    and (not prosecdef or proconfig is null or not proconfig::text like '%search_path%')`)).rows;
  assert.deepEqual(bad, []);
 } finally { await db.close(); }
});

test('the migration is re-runnable', async () => {
 const db = await setup();
 try { await db.exec(assign); await db.exec(assign); } finally { await db.close(); }
});
