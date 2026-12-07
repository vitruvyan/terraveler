// Desk task ledger (supabase/desk_task_ledger.sql): read-only, editor-facing, ids/enums/timestamps/handles only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_claims', 'agent_task_assign', 'desk_task_ledger'];
const [workflow, plans, chartroom, offer, queue, claims, assign, ledger] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const SECRET = 'SECRET-SPAN-TEXT-MUST-NOT-LEAK';
const ago = (h) => `now() - interval '${h} hours'`;

// contributors: 1 anna (guest agent), 2 bot (guest agent), 3 archivist (internal crew by sponsor), 4 terraveler-reviewer (crew reviewer), 5 hal (human editor)
async function setup() {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role terraveler_anon;create role visitor;create role anon;create role authenticated;create role terraveler_editorial_worker;
 create table submissions(id bigint primary key,status text,payload jsonb);
 create table contributors(id bigint generated always as identity primary key,handle text unique not null,rank text default 'cabin-boy',status text default 'active',api_key_hash text,human_principal_id bigint,human_sponsor text);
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
 begin return query select null::bigint, null::text, null::text, 'unused'::text; end; $f$;
 create function mcp_auth(p_handle text, p_key_hash text) returns table (id bigint, rank text, err text) language plpgsql as $f$
 begin return query select null::bigint, null::text, 'unused'::text; end; $f$;
 create table editorial_crew_reviewers(contributor_id bigint primary key references contributors(id),model text not null,active boolean not null default true);`);
 for (const f of [workflow, plans, chartroom, offer, queue, claims, assign]) await db.exec(f);
 await db.exec(`insert into contributors(handle,rank,human_sponsor,human_principal_id) values('anna','deckhand',null,null),('bot','cabin-boy',null,null),('archivist','navigator','System',null),('terraveler-reviewer','navigator',null,null),('hal','admiral',null,9);
  insert into agent_accounts(public_id,contributor_id,display_name) values('ag_1',1,'Anna'),('ag_2',2,'Bot'),('ag_3',3,'Arch'),('ag_4',4,'Rev');
  insert into editorial_crew_reviewers(contributor_id,model) values(4,'m');`);
 await db.exec(ledger);
 return db;
}
let k = 0;
const status = (q) => ({ open: 'open', assigned: 'open', expired: 'open', claimed: 'claimed', delivered: 'held', awaiting_source_approval: 'held', in_review: 'held', fallback: 'held', accepted: 'done', rejected: 'done' })[q];
// returns the new gap id
async function gap(db, q, { type = 'find_source', voyage = null, seq = null, extra = {}, parent = null } = {}) {
 const cols = { title: `task ${++k}`, kind: 'waypoint', task_type: type, contract: '{"a":1}', queue_state: q, origin: 'plan', status: status(q),
  context_voyage: voyage, context_waypoint_seq: seq, parent_gap_id: parent, ...extra };
 const keys = Object.keys(cols);
 const r = await db.query(`insert into editorial_gaps(${keys.join(',')}) values(${keys.map((_, i) => `$${i + 1}${keys[i] === 'contract' ? '::jsonb' : ''}`).join(',')}) returning id`, keys.map(x => cols[x]));
 return r.rows[0].id;
}
async function delivery(db, gapId, by, { evidence = { items: [{ kind: 'span', text: SECRET }] }, passed = true } = {}) {
 const r = await db.query(`insert into editorial_task_deliveries(gap_id,contributor_id,evidence,check_version,check_passed,check_result,request_id)
  values($1,$2,$3::jsonb,'v',$4,'{}',$5) returning id`, [gapId, by, JSON.stringify(evidence), passed, `req_${String(++k).padStart(16, '0')}`]);
 return r.rows[0].id;
}
const call = async (db, ...a) => (await db.query('select public.desk_task_ledger($1,$2,$3,$4) as r', [a[0] ?? null, a[1] ?? null, a[2] ?? 50, a[3] ?? null])).rows[0].r;
const byId = (r, id) => r.tasks.find(t => t.id === id);

test('queue_state maps to the seven ledger states; review_evidence tasks are not rows; counts add up', async () => {
 const db = await setup();
 try {
  const ids = {};
  for (const q of ['open', 'expired', 'delivered', 'in_review', 'accepted', 'rejected']) ids[q] = await gap(db, q);
  ids.assigned = await gap(db, 'assigned', { extra: { requested_agent_account_id: 2, offer_expires_at: new Date(Date.now() + 3600e3).toISOString() } });
  ids.claimed = await gap(db, 'claimed', { extra: { claimed_by: 'anna', claimed_by_contributor_id: 1, claimed_at: new Date().toISOString(), claim_expires_at: new Date(Date.now() + 3600e3).toISOString() } });
  ids.fallbackHeld = await gap(db, 'fallback', { extra: { claimed_by: 'anna', claimed_by_contributor_id: 1 } });
  ids.fallbackFree = await gap(db, 'fallback');
  const rv = await gap(db, 'accepted', { type: 'review_evidence', parent: ids.in_review });
  const r = await call(db);
  assert.equal(byId(r, rv), undefined, 'a review task is not a ledger row');
  const state = (id) => byId(r, id).state;
  assert.deepEqual([state(ids.open), state(ids.expired), state(ids.assigned), state(ids.claimed), state(ids.fallbackHeld), state(ids.fallbackFree), state(ids.delivered), state(ids.in_review), state(ids.accepted), state(ids.rejected)],
   ['open', 'open', 'offered', 'claimed', 'claimed', 'fallback', 'delivered', 'in_review', 'accepted', 'returned']);
  assert.equal((await call(db, 'fallback')).tasks[0].id, ids.fallbackFree, 'an unclaimed fallback is held for the newsroom, never open');
  assert.deepEqual(r.counts, { open: 2, offered: 1, fallback: 1, claimed: 2, delivered: 1, in_review: 1, accepted: 1, returned: 1 });
  assert.equal(r.tasks.length, 10);
  assert.deepEqual(r.tasks.map(t => t.id), [...r.tasks.map(t => t.id)].sort((a, b) => b - a));
  const offered = byId(r, ids.assigned);
  assert.equal(offered.offered_to.handle, 'bot'); assert.equal(offered.offered_to.kind, 'guest'); assert.ok(offered.offer_expires_at);
  const claimed = byId(r, ids.claimed);
  assert.equal(claimed.claimed_by.handle, 'anna'); assert.equal(claimed.claimed_by.rank, 'deckhand'); assert.ok(claimed.lease_expires_at);
  assert.equal(byId(r, ids.open).offered_to, null);
 } finally { await db.close(); }
});

test('actors carry handle, kind (crew | guest | editor) and rank; delivery and review blocks; no evidence text', async () => {
 const db = await setup();
 try {
  const t = await gap(db, 'in_review', { voyage: 'la-perouse', seq: 7, extra: { context_place: 'Baie de Castries' } });
  const d = await delivery(db, t, 1);
  const rt = await gap(db, 'accepted', { type: 'review_evidence', parent: t });
  await delivery(db, rt, 4, { evidence: { kind: 'review', verdict: 'supported', target_delivery_id: d, note: SECRET } });
  const r = await call(db);
  const row = byId(r, t);
  assert.deepEqual(row.voyage, { slug: 'la-perouse' });
  assert.deepEqual(row.waypoint, { seq: 7, place: 'Baie de Castries' });
  assert.equal(row.delivery.id, d); assert.equal(row.delivery.by.handle, 'anna'); assert.equal(row.delivery.by.kind, 'guest');
  assert.equal(row.review.task_id, rt); assert.equal(row.review.verdict, 'supported'); assert.ok(row.review.reviewed_at);
  assert.deepEqual(row.review.reviewer, { handle: 'terraveler-reviewer', kind: 'crew', rank: 'navigator' });
  assert.equal(JSON.stringify(r).includes(SECRET), false, 'no evidence or agent-written text leaves the function');
  const kinds = (await db.query("select (public.desk_ledger_actor(id)->>'kind') k from contributors order by id")).rows.map(x => x.k);
  assert.deepEqual(kinds, ['guest', 'guest', 'crew', 'crew', 'editor']);
 } finally { await db.close(); }
});

test('needs_editor reasons are derived from real data; an accepted task never needs the editor', async () => {
 const db = await setup();
 try {
  const past = new Date(Date.now() - 3600e3).toISOString();
  const quiet = await gap(db, 'open');
  // flagged_instruction (on the delivery) and on a review counter-span
  const flagged = await gap(db, 'delivered');
  await delivery(db, flagged, 1, { evidence: { items: [{ kind: 'span', text: SECRET, injection_flag: true }] } });
  const flaggedAccepted = await gap(db, 'accepted');
  await delivery(db, flaggedAccepted, 1, { evidence: { items: [{ kind: 'span', injection_flag: true }] } });
  // present tense: an old flagged delivery superseded by a clean one, and old unverifiable rounds on an old delivery
  const healed = await gap(db, 'in_review');
  await delivery(db, healed, 1, { evidence: { items: [{ kind: 'span', injection_flag: true }] } });
  const healedLatest = await delivery(db, healed, 1, { evidence: { items: [{ kind: 'span', text: 'clean' }] } });
  const oldRounds = await gap(db, 'in_review');
  const oldDelivery = await delivery(db, oldRounds, 1);
  for (let i = 0; i < 3; i++) { const rt = await gap(db, 'accepted', { type: 'review_evidence', parent: oldRounds }); await delivery(db, rt, 4, { evidence: { kind: 'review', verdict: 'unverifiable', target_delivery_id: oldDelivery } }); }
  await delivery(db, oldRounds, 1);
  // unverifiable_three_rounds
  const unv = await gap(db, 'delivered');
  const ud = await delivery(db, unv, 1);
  for (let i = 0; i < 3; i++) { const rt = await gap(db, 'accepted', { type: 'review_evidence', parent: unv }); await delivery(db, rt, 4, { evidence: { kind: 'review', verdict: 'unverifiable', target_delivery_id: ud } }); }
  const unv2 = await gap(db, 'in_review');
  const ud2 = await delivery(db, unv2, 1);
  for (let i = 0; i < 2; i++) { const rt = await gap(db, 'accepted', { type: 'review_evidence', parent: unv2 }); await delivery(db, rt, 4, { evidence: { kind: 'review', verdict: 'unverifiable', target_delivery_id: ud2 } }); }
  // returned_twice: two rejected decisions for the same question (one task, one sibling)
  const ret1 = await gap(db, 'rejected', { voyage: 'v', seq: 3 });
  const ret2 = await gap(db, 'rejected', { voyage: 'v', seq: 3 });
  const ret3 = await gap(db, 'rejected', { voyage: 'v', seq: 4 });
  for (const g of [ret1, ret2, ret3]) {
   const dd = await delivery(db, g, 1);
   await db.query("insert into editorial_task_decisions(delivery_id,decision,actor,reason) values($1,'rejected','crew-review:terraveler-reviewer','contradicted')", [dd]);
  }
  // claim_past_ttl
  const stale = await gap(db, 'claimed', { extra: { claimed_by: 'anna', claimed_by_contributor_id: 1, claimed_at: past, claim_expires_at: past } });
  const live = await gap(db, 'claimed', { extra: { claimed_by: 'anna', claimed_by_contributor_id: 1, claimed_at: new Date().toISOString(), claim_expires_at: new Date(Date.now() + 3600e3).toISOString() } });
  // offer_expired_no_taker: unswept lapsed offer, and a reopened task whose last offer event is 'expired'
  const lapsed = await gap(db, 'assigned', { extra: { requested_agent_account_id: 2, offer_expires_at: past } });
  const reopened = await gap(db, 'open');
  await db.query("insert into editorial_task_offer_events(gap_id,agent_account_id,task_type,event) values($1,2,'find_source','offered'),($1,2,'find_source','expired')", [reopened]);
  const reoffered = await gap(db, 'open');
  await db.query("insert into editorial_task_offer_events(gap_id,agent_account_id,task_type,event) values($1,2,'find_source','expired'),($1,2,'find_source','offered')", [reoffered]);
  const r = await call(db);
  const why = (id) => byId(r, id).needs_editor_reasons;
  assert.deepEqual(why(quiet), []); assert.equal(byId(r, quiet).needs_editor, false); assert.equal(byId(r, quiet).needs_editor_reason, null);
  assert.deepEqual(why(flagged), ['flagged_instruction']); assert.equal(byId(r, flagged).needs_editor_reason, 'flagged_instruction');
  assert.deepEqual(why(flaggedAccepted), []);
  assert.deepEqual(why(healed), [], 'a superseded flagged delivery no longer counts'); assert.ok(healedLatest);
  assert.deepEqual(why(oldRounds), [], 'rounds on an old delivery no longer count');
  assert.deepEqual(why(unv), ['unverifiable_three_rounds']);
  assert.deepEqual(why(unv2), []);
  assert.deepEqual(why(ret1), ['returned_twice']); assert.deepEqual(why(ret2), ['returned_twice']); assert.deepEqual(why(ret3), []);
  assert.deepEqual(why(stale), ['claim_past_ttl']); assert.deepEqual(why(live), []);
  assert.deepEqual(why(lapsed), ['offer_expired_no_taker']); assert.deepEqual(why(reopened), ['offer_expired_no_taker']); assert.deepEqual(why(reoffered), []);
  assert.equal(r.needs_editor_count, 7);
  const only = await call(db, null, true);
  assert.deepEqual(only.tasks.map(t => t.id).sort((a, b) => a - b), [flagged, unv, ret1, ret2, stale, lapsed, reopened].sort((a, b) => a - b));
  const rest = await call(db, null, false);
  assert.equal(rest.tasks.some(t => t.needs_editor), false);
 } finally { await db.close(); }
});

test('filters, limit and cursor; a bad state is an error; only the service role may execute', async () => {
 const db = await setup();
 try {
  for (let i = 0; i < 5; i++) await gap(db, 'open');
  await gap(db, 'accepted');
  const one = await call(db, 'open', null, 2);
  assert.equal(one.tasks.length, 2); assert.ok(one.next_cursor);
  const two = await call(db, 'open', null, 2, one.next_cursor);
  assert.equal(two.tasks.length, 2); assert.ok(two.tasks.every(t => t.id < one.next_cursor));
  const three = await call(db, 'open', null, 2, two.next_cursor);
  assert.equal(three.tasks.length, 1); assert.equal(three.next_cursor, null);
  assert.equal((await call(db, 'accepted')).tasks.length, 1);
  assert.equal(one.counts.open, 5, 'counts ignore the filter');
  assert.match((await call(db, 'bogus')).error, /state must be/);
  for (const [role, ok] of [['terraveler_service', true], ['terraveler_anon', false], ['anon', false], ['authenticated', false]])
   assert.equal((await db.query(`select has_function_privilege('${role}','public.desk_task_ledger(text,boolean,integer,bigint)','execute') ok`)).rows[0].ok, ok, role);
 } finally { await db.close(); }
});
