import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_claims', 'agent_task_delivery', 'source_item_verifications', 'agent_task_source_wait'];
const [workflow, plans, chartroom, offer, queue, claims, delivery, items, wait] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const gapRefTs = await readFile(new URL('../lib/gapRef.ts', import.meta.url), 'utf8');
const LIMITS = JSON.stringify({ 'cabin-boy': 5, deckhand: 5 });
const QUOTA = { 'cabin-boy': 50, deckhand: 50 };
const CARTA = 'test';
const PROPOSAL = id => ({ items: [{ kind: 'proposal', source_proposal_id: id }] });
const CONTRACT = { topic_id: 14, voyage: 'la-perouse', waypoint_seq: 7, place_historical: 'Baie de Castries', arrival_date: '1787-07-12', language_hints: ['fr', 'en'], search_guidance: 'x' };

async function setup({ apply = true, withItems = true } = {}) {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role terraveler_anon;create role visitor;create role anon;create role authenticated;create role terraveler_editorial_worker;
 create table submissions(id bigint primary key,status text,payload jsonb);
 create table contributors(id bigint generated always as identity primary key,handle text unique not null,rank text default 'cabin-boy',status text default 'active',api_key_hash text);
 create table agent_accounts(id bigint generated always as identity primary key,public_id text unique not null,contributor_id bigint unique not null references contributors(id),display_name text);
 create table human_agent_links(human_principal_id bigint,agent_account_id bigint,relation text,revoked_at timestamptz);
 create table audit_log(id bigint generated always as identity primary key,submission_id bigint,actor text,action text,verdict text,findings jsonb,carta_version text);
 create table source_proposals(id bigint generated always as identity primary key,target_url text,status text default 'submitted',endpoint_id bigint,collection_id bigint);
 create table source_proposal_intents(id bigint generated always as identity primary key,proposal_id bigint references source_proposals(id),reason text);
 create table source_policy_decisions(id bigint generated always as identity primary key,endpoint_id bigint,proposal_id bigint,
  decision_outcome text,trust_mode text,rights_class text,evidence_snapshot jsonb,policy_version text,verification_version text,
  carta_version text,decided_by_actor_type text,decided_by_actor_id bigint,reason text);
 create table source_access_rules(endpoint_id bigint,collection_id bigint,allowed_hosts text[],verification_strategy text);
 create function source_governance_is_append_only() returns trigger language plpgsql as $f$ begin raise exception 'append-only'; end; $f$;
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
  else return query select c.id, c.handle, c.rank, null::text; end if; end; $f$;`);
 for (const s of [workflow, plans, chartroom, offer]) await db.exec(s);
 await db.exec(`insert into contributors(handle,api_key_hash) values('anna','ka'),('bot','kb');
  insert into agent_accounts(public_id,contributor_id,display_name) values('ag_1',2,'Bot');
  insert into editorial_topics(id,topic_key,title,objective) overriding system value values (14,'t14','La Perouse','x');`);
 await db.exec(queue); await db.exec(claims); await db.exec(delivery);
 if (withItems) await db.exec(items);
 if (apply) await db.exec(wait);
 return db;
}
const q = (db, sql, a = []) => db.query(sql, a).then(r => r.rows);
const scalar = async (db, sql, a = []) => Object.values((await q(db, sql, a))[0])[0];
let n = 0;
const rid = () => `req_${String(++n).padStart(16, '0')}`;

// A find_source task claimed by bot (contributor 2) and delivered as a proposal (b).
async function awaiting(db, { url, reason, proposals = 1 } = {}) {
 const gap = await scalar(db, `insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin,priority,topic_id,context_type,context_voyage,context_waypoint_seq,context_place)
  values('Find','waypoint','find_source',$1::jsonb,'open','plan',2,14,'voyage_waypoint','la-perouse',7,'Baie de Castries') returning id`, [JSON.stringify(CONTRACT)]);
 await q(db, 'select mcp_claim_gap_oauth($1,$2,$3::jsonb,$4,$5)', [2, gap, LIMITS, 7, CARTA]);
 const pid = await scalar(db, 'insert into source_proposals(target_url) values($1) returning id', [url]);
 await q(db, 'insert into source_proposal_intents(proposal_id,reason) values($1,$2)', [pid, reason ?? `Found for Gap ID ${gap}`]);
 const r = (await q(db, 'select editorial_record_delivery($1,$2,$3,$4::jsonb,true,$5::jsonb,$6,$7::uuid[],$8,$9,$10::jsonb,$11) as r',
  [2, gap, rid(), JSON.stringify(PROPOSAL(pid)), JSON.stringify({ findings: [] }), 'taskDelivery/1', [], pid, 'm', JSON.stringify(QUOTA), CARTA]))[0].r;
 assert.equal(r.queue_state, 'awaiting_source_approval');
 return { gap, pid };
}
const decide = (db, pid, outcome, extra = {}) => q(db,
 `insert into source_policy_decisions(proposal_id,endpoint_id,decision_outcome,trust_mode,rights_class,evidence_snapshot,policy_version,verification_version,carta_version,decided_by_actor_type,decided_by_actor_id,reason)
  values ($1,$2,$3,$4,'public_domain',$5::jsonb,'human-v1','human-v1','1.0','human',1,'because')`,
 [outcome === 'reject' ? pid : null, outcome === 'reject' ? null : 1, outcome, outcome === 'reject' ? null : 'domain_trusted', JSON.stringify({ proposal_id: pid, ...extra })]);
const parent = async (db, id) => (await q(db, 'select status,queue_state,accepted_delivery_id,claimed_by,claimed_by_contributor_id from editorial_gaps where id=$1', [id]))[0];
const children = (db, id) => q(db, `select * from editorial_gaps where parent_gap_id=$1`, [id]);
const verif = (db, id, verdict = 'public_domain') => q(db,
 `insert into source_item_verifications(verification_strategy,item_identifier,verdict,reason_code,reason,rights_basis,verifier_version,decided_by_actor_type,decided_by,metadata_url,evidence_snapshot)
  values('archive_org_metadata',$1,$2,'us_publication_year','ok',$3,'v1','system','verifier','https://archive.org/metadata/'||$1,'{"metadata":{}}')`,
 [id, verdict, verdict === 'public_domain' ? 'us_publication_year' : null]);

test('preflight: refuses to apply without the prior slices (whole transaction aborts)', async () => {
 const db = await setup({ apply: false, withItems: false });
 try {
  await assert.rejects(db.exec(wait), /requires agent_task_queue\.sql/);
  await db.exec('rollback');
 } finally { await db.close(); }
});

test('gap id grammar matches lib/gapRef.ts and a proposal naming two gap ids is ignored', async () => {
 const db = await setup();
 try {
  const re = new RegExp(/(\/\\bgap.*?\/gi)/.exec(gapRefTs.replace(/\n/g, ''))?.[1].slice(1, -3) ?? '', 'gi');
  assert.ok(re.source.includes('gap'));
  for (const s of ['Gap ID 12', 'gap_id#007', 'GAP-12', 'gap 8', 'xgap 9', 'gap8x', 'gap ID 12 and Gap ID 13', 'gap 12, gap 12', 'regap 4', 'nothing']) {
   const expected = new Set([...s.matchAll(new RegExp(re.source, 'gi'))].map(m => Number(m[1])));
   const pid = await scalar(db, 'insert into source_proposals(target_url) values($1) returning id', ['https://en.wikisource.org/wiki/X']);
   await q(db, 'insert into source_proposal_intents(proposal_id,reason) values($1,$2)', [pid, s]);
   const got = await scalar(db, 'select editorial_source_wait_gap_id($1)', [pid]);
   assert.equal(got === null ? null : Number(got), expected.size === 1 ? [...expected][0] : null, s);
  }
  // two ids across one proposal: the waiting parent is left alone
  const a = await awaiting(db, { url: 'https://en.wikisource.org/wiki/Journal', reason: 'Gap ID 1 and Gap ID 99' });
  await decide(db, a.pid, 'approve');
  assert.equal((await parent(db, a.gap)).queue_state, 'awaiting_source_approval');
  assert.equal((await children(db, a.gap)).length, 0);
 } finally { await db.close(); }
});

test('approval of a non-item source accepts the parent and spawns exactly one extract_passage child; reruns add nothing', async () => {
 const db = await setup();
 try {
  const { gap, pid } = await awaiting(db, { url: 'https://en.wikisource.org/wiki/Journal' });
  assert.deepEqual(await parent(db, gap), { status: 'held', queue_state: 'awaiting_source_approval', accepted_delivery_id: null, claimed_by: await scalar(db, 'select claimed_by from editorial_gaps where id=$1', [gap]), claimed_by_contributor_id: 2 });
  await decide(db, pid, 'approve');
  const p = await parent(db, gap);
  assert.equal(p.queue_state, 'accepted'); assert.equal(p.status, 'done'); assert.ok(p.accepted_delivery_id);
  const kids = await children(db, gap);
  assert.equal(kids.length, 1);
  const k = kids[0];
  assert.equal(k.task_type, 'extract_passage'); assert.equal(k.queue_state, 'open'); assert.equal(k.status, 'open'); assert.equal(k.origin, 'source-approval');
  assert.equal(k.dedupe_key, `extract_passage:from-gap${gap}`); assert.equal(k.topic_id, 14); assert.equal(k.context_voyage, 'la-perouse');
  assert.deepEqual(k.contract, { ...CONTRACT, source_url: 'https://en.wikisource.org/wiki/Journal', parent_gap_id: gap, source_proposal_id: pid, approved_via: 'proposal-approval', credit: { source_found_by_contributor_id: 2 } });
  assert.equal(await scalar(db, `select count(*)::int from editorial_task_decisions where decision='accepted' and actor='source-approval'`), 1);
  assert.equal(await scalar(db, `select count(*)::int from audit_log where action='task-source-found'`), 1);
  // rerun: the sweep, a second decision row, and a direct advance all change nothing
  assert.deepEqual(await scalar(db, 'select editorial_source_wait_sweep($1)', [CARTA]), { spawned: 0, reopened: 0, waiting: 0 });
  await decide(db, pid, 'approve');
  await q(db, 'select editorial_source_wait_advance($1,$2,$3)', [gap, 'approve', CARTA]);
  assert.equal((await children(db, gap)).length, 1);
  assert.equal(await scalar(db, `select count(*)::int from audit_log where action='task-source-found'`), 1);
 } finally { await db.close(); }
});

test('the sweep alone catches an approval the trigger never saw (installed late); then it is a no-op', async () => {
 const db = await setup({ apply: false });
 try {
  await db.exec(wait.replace(/create trigger editorial_source_wait_decision[\s\S]*?on_decision\(\);/, '').replace(/create trigger editorial_source_wait_verification[\s\S]*?on_verification\(\);/, ''));
  const { gap, pid } = await awaiting(db, { url: 'https://en.wikisource.org/wiki/Journal' });
  await decide(db, pid, 'approve');
  assert.equal((await parent(db, gap)).queue_state, 'awaiting_source_approval');
  assert.deepEqual(await scalar(db, 'select editorial_source_wait_sweep($1)', [CARTA]), { spawned: 1, reopened: 0, waiting: 0 });
  assert.equal((await children(db, gap)).length, 1);
  assert.deepEqual(await scalar(db, 'select editorial_source_wait_sweep($1)', [CARTA]), { spawned: 0, reopened: 0, waiting: 0 });
  await assert.rejects(q(db, 'select editorial_source_wait_sweep($1)', ['']), /p_carta is required/);
 } finally { await db.close(); }
});

test('rejection reopens the parent with the fixed reason code and no child', async () => {
 const db = await setup();
 try {
  const { gap, pid } = await awaiting(db, { url: 'https://en.wikisource.org/wiki/Journal' });
  await decide(db, pid, 'reject');
  const p = await parent(db, gap);
  assert.deepEqual(p, { status: 'open', queue_state: 'open', accepted_delivery_id: null, claimed_by: null, claimed_by_contributor_id: null });
  assert.equal((await children(db, gap)).length, 0);
  const d = (await q(db, `select decision,actor,reason from editorial_task_decisions where decision='rejected'`))[0];
  assert.equal(d.actor, 'source-approval'); assert.match(d.reason, /^source_proposal_rejected: /); assert.doesNotMatch(d.reason, /because/);
  assert.equal(await scalar(db, `select count(*)::int from audit_log where action='task-source-rejected'`), 1);
 } finally { await db.close(); }
});

test('archive.org: approval alone waits; a verified item spawns the child with the /details page and the per-item text URL', async () => {
 const db = await setup();
 try {
  const { gap, pid } = await awaiting(db, { url: 'https://archive.org/details/voyagedelaperous01lapr' });
  await decide(db, pid, 'approve', {});
  assert.equal((await parent(db, gap)).queue_state, 'awaiting_source_approval');
  assert.equal((await children(db, gap)).length, 0);
  await verif(db, 'some-other-item');
  assert.equal((await children(db, gap)).length, 0);
  await verif(db, 'voyagedelaperous01lapr');
  const kids = await children(db, gap);
  assert.equal(kids.length, 1);
  assert.equal(kids[0].contract.source_url, 'https://archive.org/details/voyagedelaperous01lapr');
  assert.equal(kids[0].contract.source_text_url, 'https://archive.org/download/voyagedelaperous01lapr/voyagedelaperous01lapr_djvu.txt');
  assert.equal(kids[0].contract.approved_via, 'item-clearance');
  assert.equal(kids[0].contract.credit.source_found_by_contributor_id, 2);
  assert.equal((await parent(db, gap)).queue_state, 'accepted');
  await verif(db, 'voyagedelaperous01lapr');
  assert.equal((await children(db, gap)).length, 1);
 } finally { await db.close(); }
});

test('archive.org: a rejection after the item was verified reopens the parent and never spawns (trigger and sweep)', async () => {
 const db = await setup();
 try {
  await verif(db, 'verifiedbook');
  const { gap, pid } = await awaiting(db, { url: 'https://archive.org/details/verifiedbook' });
  await decide(db, pid, 'reject');
  assert.equal((await parent(db, gap)).queue_state, 'open');
  assert.equal((await children(db, gap)).length, 0);
  const b = await awaiting(db, { url: 'https://archive.org/details/verifiedbook' });
  await q(db, 'update source_proposals set status=$2 where id=$1', [b.pid, 'rejected']);
  assert.deepEqual(await scalar(db, 'select editorial_source_wait_sweep($1)', [CARTA]), { spawned: 0, reopened: 1, waiting: 0 });
  assert.equal((await children(db, b.gap)).length, 0);
 } finally { await db.close(); }
});

test('archive.org: a human clearance of a held item spawns the child; a held verification alone does not', async () => {
 const db = await setup();
 try {
  const { gap } = await awaiting(db, { url: 'https://archive.org/details/heldbook' });
  await q(db, `insert into source_item_verifications(verification_strategy,item_identifier,verdict,reason_code,reason,verifier_version,decided_by_actor_type,decided_by,metadata_url,evidence_snapshot)
   values('archive_org_metadata','heldbook','needs_human_review','year_unclear','held','v1','system','verifier','https://archive.org/metadata/heldbook','{}')`);
  assert.equal((await children(db, gap)).length, 0);
  const hid = await scalar(db, `select id from source_item_verifications where item_identifier='heldbook'`);
  await q(db, `insert into source_item_verifications(verification_strategy,item_identifier,verdict,reason_code,reason,rights_basis,verifier_version,decided_by_actor_type,decided_by,metadata_url,evidence_snapshot)
   values('archive_org_metadata','heldbook','public_domain','human_cleared','cleared','human_clearance','v1','human','editor','https://archive.org/metadata/heldbook',$1::jsonb)`, [JSON.stringify({ clears_verification_id: String(hid) })]);
  assert.equal((await children(db, gap)).length, 1);
  assert.equal((await parent(db, gap)).queue_state, 'accepted');
 } finally { await db.close(); }
});

test('unrelated proposals and tasks are ignored; a failing trigger body never aborts the governance write', async () => {
 const db = await setup();
 try {
  const { gap } = await awaiting(db, { url: 'https://en.wikisource.org/wiki/Journal' });
  const other = await scalar(db, 'insert into source_proposals(target_url) values($1) returning id', ['https://en.wikisource.org/wiki/Other']);
  await q(db, 'insert into source_proposal_intents(proposal_id,reason) values($1,$2)', [other, `Gap ID ${gap}`]); // names the gap but was never delivered
  await decide(db, other, 'approve'); await decide(db, other, 'reject');
  const stray = await scalar(db, 'insert into source_proposals(target_url) values($1) returning id', ['https://en.wikisource.org/wiki/Z']);
  await decide(db, stray, 'approve');
  assert.equal((await parent(db, gap)).queue_state, 'awaiting_source_approval');
  assert.equal(await scalar(db, `select count(*)::int from editorial_gaps where task_type='extract_passage'`), 0);
  // a delivery for a different task whose proposal names another gap: never advanced
  const { gap: g2, pid: p2 } = await awaiting(db, { url: 'https://en.wikisource.org/wiki/J2', reason: `Gap ID ${gap}` });
  await decide(db, p2, 'approve');
  assert.equal((await parent(db, g2)).queue_state, 'awaiting_source_approval');
  // break the advance function: the decision still lands, an error row is audited
  await db.exec('alter function editorial_source_wait_advance(bigint,text,text,boolean) rename to broken_advance');
  const { pid } = await awaiting(db, { url: 'https://en.wikisource.org/wiki/J3' });
  await decide(db, pid, 'approve');
  assert.equal(await scalar(db, `select count(*)::int from source_policy_decisions where proposal_id is null and evidence_snapshot->>'proposal_id'=$1`, [String(pid)]), 1);
  assert.equal(await scalar(db, `select count(*)::int from audit_log where action='task-source-wait-error'`), 1);
 } finally { await db.close(); }
});

test('grants: the functions are revoked from PUBLIC; only the sweep is granted, to terraveler_service', async () => {
 const db = await setup();
 try {
  const rows = await q(db, `select p.proname, p.prosecdef, p.proconfig, has_function_privilege('terraveler_service', p.oid, 'execute') svc, has_function_privilege('visitor', p.oid, 'execute') pub
   from pg_proc p where p.proname like 'editorial_source_wait_%'`);
  assert.ok(rows.length >= 6);
  for (const r of rows) { assert.equal(r.pub, false, r.proname); assert.equal(r.svc, r.proname === 'editorial_source_wait_sweep', r.proname); }
  for (const r of rows.filter(r => r.prosecdef)) assert.ok(r.proconfig.some(c => c.startsWith('search_path=')), r.proname);
 } finally { await db.close(); }
});
