import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
// Gap 26 sits in awaiting_source_approval on delivery 3 (source proposal 25). The supersede migration reopens it
// without approving or rejecting the proposal, and the span-only migration then removes the source-wait machinery.
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_claims', 'agent_task_delivery', 'agent_task_source_wait_supersede', 'agent_task_source_wait_remove'];
const [workflow, plans, chartroom, offer, queue, claims, delivery, supersede, remove] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const CARTA = 'test';

async function setup({ park = true, applySupersede = true } = {}) {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;create role terraveler_anon;create role visitor;create role anon;create role authenticated;create role terraveler_editorial_worker;
 create table submissions(id bigint primary key,status text,payload jsonb);
 create table contributors(id bigint generated always as identity primary key,handle text unique not null,rank text default 'cabin-boy',status text default 'active',api_key_hash text);
 create table agent_accounts(id bigint generated always as identity primary key,public_id text unique not null,contributor_id bigint unique not null references contributors(id),display_name text);
 create table human_agent_links(human_principal_id bigint,agent_account_id bigint,relation text,revoked_at timestamptz);
 create table audit_log(id bigint generated always as identity primary key,submission_id bigint,actor text,action text,verdict text,findings jsonb,carta_version text);
 create table source_proposals(id bigint primary key);
 create table editorial_gaps(id bigint generated always as identity primary key,title text not null,description text,
  kind text not null check (kind in ('voyage','waypoint','media','perspective','translation','correction')),priority int not null default 3,
  status text not null default 'open' check (status in ('open','claimed','done')),created_at timestamptz default now(),
  claimed_by text,claimed_at timestamptz,claimed_by_contributor_id bigint);
 alter table editorial_gaps enable row level security;
 alter default privileges in schema public grant all on tables to anon,authenticated,terraveler_editorial_worker;
 create function mcp_contributor(p_contributor_id bigint) returns table (id bigint, handle text, rank text, err text) language plpgsql as $f$
 begin return query select c.id, c.handle, c.rank, null::text from contributors c where c.id = p_contributor_id; end; $f$;`);
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer);
 await db.exec(`insert into contributors(handle) values('anna'),('bot');`);
 await db.exec(queue); await db.exec(claims); await db.exec(delivery);
 // Gaps 1..25 are filler so the parked task really is id 26.
 await db.exec(`insert into editorial_gaps(title,kind) select 'filler','waypoint' from generate_series(1,25)`);
 await db.exec(`insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin) values('parked','waypoint','find_source','{"a":1}','open','plan')`);
 await db.exec(`insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin) values('other','waypoint','find_source','{"a":1}','open','plan')`);
 if (park) {
  await db.exec(`insert into source_proposals(id) values (25)`);
  await db.exec(`insert into editorial_task_deliveries(gap_id,contributor_id,evidence,source_proposal_id,check_version,check_passed,check_result,request_id)
    values (26,2,'{"items":[{"kind":"proposal","source_proposal_id":25}]}',25,'taskDelivery/1',true,'{"findings":[]}','req_0000000000000001')`);
  await db.exec(`update editorial_gaps set status='held', queue_state='awaiting_source_approval', claimed_by='bot', claimed_by_contributor_id=2, claimed_at=now() where id=26`);
 }
 if (applySupersede) await db.exec(supersede);
 return db;
}
const gap = async (db, id) => (await db.query('select status,queue_state,claimed_by,claimed_by_contributor_id,claimed_at,claim_expires_at,accepted_delivery_id from editorial_gaps where id=$1', [id])).rows[0];

test('the one-off reopens gap 26, records superseded on delivery 3, audits it, and leaves proposal 25 alone', async () => {
 const db = await setup();
 try {
  assert.deepEqual(await gap(db, 26), { status: 'open', queue_state: 'open', claimed_by: null, claimed_by_contributor_id: null, claimed_at: null, claim_expires_at: null, accepted_delivery_id: null });
  const dec = (await db.query('select delivery_id, decision, actor from editorial_task_decisions')).rows;
  assert.deepEqual(dec.map(d => [Number(d.delivery_id), d.decision]), [[1, 'superseded']], 'superseded, not accepted and not rejected');
  const audit = (await db.query(`select actor, action, findings::text as f from audit_log where action = 'task-source-wait-superseded'`)).rows;
  assert.equal(audit.length, 1); assert.match(audit[0].f, /proposal-as-evidence is retired/); assert.match(audit[0].f, /neither approved nor rejected/);
  const proposal = (await db.query('select * from source_proposals')).rows;
  assert.equal(proposal.length, 1, 'the proposal row is untouched (the function never writes to it)');
  assert.equal((await db.query(`select count(*)::int n from editorial_task_decisions where decision in ('accepted','rejected')`)).rows[0].n, 0, 'no decision that would count for or against the contributor');
 } finally { await db.close(); }
});

test('re-runnable and narrow: a second run, an unparked task and a missing task are reported, not touched', async () => {
 const db = await setup();
 try {
  const again = (await db.query(`select public.editorial_supersede_source_wait(26, 'x') as r`)).rows[0].r;
  assert.equal(again.action, 'ignored');
  const other = (await db.query(`select public.editorial_supersede_source_wait(27, 'x') as r`)).rows[0].r;
  assert.equal(other.action, 'ignored'); assert.match(other.reason, /not awaiting_source_approval/);
  const none = (await db.query(`select public.editorial_supersede_source_wait(9999, 'x') as r`)).rows[0].r;
  assert.equal(none.action, 'ignored');
  assert.equal((await db.query('select count(*)::int n from editorial_task_decisions')).rows[0].n, 1);
  assert.equal((await db.query(`select count(*)::int n from audit_log where action = 'task-source-wait-superseded'`)).rows[0].n, 1);
 } finally { await db.close(); }
});

test('it needs only the slice-5 tables, and the removal migration is safe whether or not the old machinery exists', async () => {
 const db = await setup({ park: false });
 try {
  await db.exec(remove); await db.exec(remove);
  assert.equal((await db.query(`select count(*)::int n from pg_proc where proname like 'editorial_source_wait%'`)).rows[0].n, 0);
  const bare = new PGlite();
  await assert.rejects(bare.exec(supersede), /requires agent_task_queue\.sql/);
  await bare.close();
 } finally { await db.close(); }
});
