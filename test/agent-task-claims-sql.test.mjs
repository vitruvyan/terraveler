import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const names = ['editorial_workflow', 'editorial_mcp_plans', 'chartroom_waypoints', 'chartroom_release_offer', 'agent_task_queue', 'agent_task_claims'];
const [workflow, plans, chartroom, offer, queue, claims] = await Promise.all(names.map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));
const caps = await readFile(new URL('../lib/agentCapabilities.ts', import.meta.url), 'utf8');
const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const LIMITS = JSON.stringify({ 'cabin-boy': 1, deckhand: 2 });
const CARTA = 'test';

// The live legacy functions, verbatim from production (pg_get_functiondef, 2026-11-30), so
// "legacy claim and reap identical" is measured against the real baseline.
const LIVE_CLAIM = `
create or replace function public.mcp_claim_gap_oauth(p_contributor_id bigint, p_gap_id bigint, p_claim_limits jsonb, p_ttl_days integer, p_carta text)
 returns jsonb language plpgsql as $f$
declare a record; held int; g record; lim int; reserved record;
begin
  select * into a from mcp_contributor(p_contributor_id);
  if a.err is not null then return jsonb_build_object('error', a.err); end if;
  perform pg_advisory_xact_lock(a.id);
  lim := coalesce((p_claim_limits ->> a.rank)::int, (p_claim_limits ->> 'cabin-boy')::int);
  with stale as (
    select id, title, claimed_by from editorial_gaps
     where status = 'claimed'
       and (claimed_at is null or claimed_at < now() - make_interval(days => p_ttl_days))
     for update
  ),
  reaped as (
    update editorial_gaps eg
       set status = 'open', claimed_by = null, claimed_by_contributor_id = null, claimed_at = null
      from stale where eg.id = stale.id
    returning eg.id
  )
  insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
  select null, 'contributor:' || stale.claimed_by, 'claim-abandoned', null,
         jsonb_build_array(jsonb_build_array('INFO', 0,
           format('gap #%s ''%s'' expired unworked (%s-day TTL) and reopened', stale.id, stale.title, p_ttl_days))),
         p_carta
    from stale join reaped on reaped.id = stale.id
   where stale.claimed_by is not null;
  select eg.requested_agent_account_id, aa.contributor_id
    into reserved
    from editorial_gaps eg
    left join agent_accounts aa on aa.id = eg.requested_agent_account_id
   where eg.id = p_gap_id;
  if not found then return jsonb_build_object('error', 'gap not found.'); end if;
  if reserved.requested_agent_account_id is not null and reserved.contributor_id is distinct from p_contributor_id then
    return jsonb_build_object('error', 'This Waypoint was offered to another Voyager.');
  end if;
  select count(*) into held from editorial_gaps
   where status = 'claimed' and (claimed_by_contributor_id = a.id or claimed_by = a.handle);
  if held >= lim then
    return jsonb_build_object('error', format(
      'You hold %s active claim(s); the limit for rank ''%s'' is %s. Submit or let one expire first.', held, a.rank, lim));
  end if;
  update editorial_gaps g0
     set status = 'claimed', claimed_by = a.handle, claimed_by_contributor_id = a.id, claimed_at = now()
   where g0.id = p_gap_id and g0.status = 'open'
     and (g0.requested_agent_account_id is null
          or exists (select 1 from agent_accounts aa where aa.id = g0.requested_agent_account_id and aa.contributor_id = p_contributor_id))
   returning g0.id, g0.title into g;
  if not found then
    return jsonb_build_object('error', 'gap not found, not open, or offered to another Voyager.');
  end if;
  insert into audit_log (submission_id, actor, action, verdict, findings, carta_version)
       values (null, 'mcp', 'claim-gap', null,
               jsonb_build_array(jsonb_build_array('INFO', 0, format('gap #%s ''%s'' claimed by %s', g.id, g.title, a.handle))), p_carta);
  return jsonb_build_object('claimed', jsonb_build_object('id', g.id, 'title', g.title));
end;
$f$;`;

async function setup({ withClaims = true, withQueue = true } = {}) {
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
 alter default privileges in schema public grant all on tables to anon,authenticated,terraveler_editorial_worker;
 create function mcp_contributor(p_contributor_id bigint) returns table (id bigint, handle text, rank text, err text) language plpgsql as $f$
 declare c record; begin select cn.id, cn.handle, cn.rank, cn.status into c from contributors cn where cn.id = p_contributor_id;
  if not found then return query select null::bigint, null::text, null::text, 'no contributor'::text;
  elsif c.status <> 'active' then return query select null::bigint, null::text, null::text, 'suspended'::text;
  else return query select c.id, c.handle, c.rank, null::text; end if; end; $f$;
 create function mcp_auth(p_handle text, p_key_hash text) returns table (id bigint, rank text, err text) language plpgsql as $f$
 declare c record; begin select cn.id, cn.rank, cn.status, cn.api_key_hash into c from contributors cn where cn.handle = p_handle;
  if not found then return query select null::bigint, null::text, 'Unknown handle.'::text;
  elsif c.api_key_hash <> p_key_hash then return query select null::bigint, null::text, 'Invalid api_key.'::text;
  else return query select c.id, c.rank, null::text; end if; end; $f$;`);
 await db.exec(workflow); await db.exec(plans); await db.exec(chartroom); await db.exec(offer);
 await db.exec(`insert into contributors(handle,api_key_hash) values('anna','ka'),('bot','kb'),('cy','kc');
  insert into agent_accounts(public_id,contributor_id,display_name) values('ag_1',2,'Bot');`);
 if (withQueue) await db.exec(queue);
 await db.exec(LIVE_CLAIM); // production baseline first
 if (withClaims) await db.exec(claims);
 return db;
}
const gap = (db, title, extra = '') => db.exec(`insert into editorial_gaps(title,kind) values('${title}','waypoint')`).then(() => extra);
const typedGap = (db, title, type = 'find_source') => db.exec(
 `insert into editorial_gaps(title,kind,task_type,contract,queue_state,origin) values('${title}','waypoint','${type}','{"a":1}','open','plan')`);
const claimO = (db, who, id, ttl = 1) => db.query('select mcp_claim_gap_oauth($1,$2,$3::jsonb,$4,$5) as r', [who, id, LIMITS, ttl, CARTA]).then(r => r.rows[0].r);
const claimH = (db, handle, key, id, ttl = 1) => db.query('select mcp_claim_gap($1,$2,$3,$4::jsonb,$5,$6) as r', [handle, key, id, LIMITS, ttl, CARTA]).then(r => r.rows[0].r);
const gapRow = async (db, id) => (await db.query('select id,status,claimed_by,claimed_at,claimed_by_contributor_id from editorial_gaps where id=$1', [id])).rows[0];
const audit = async (db, action) => (await db.query('select actor,findings from audit_log where action=$1 order by id', [action])).rows;
const scrub = rows => rows.map(r => ({ ...r, claimed_at: r.claimed_at ? 'T' : null }));

test('lease hours in SQL equal TASK_LEASE_HOURS in lib/agentCapabilities.ts', async () => {
 const db = await setup();
 try {
  const block = caps.match(/TASK_LEASE_HOURS = Object\.freeze\(\{([^}]*)\}/)[1];
  const ts = Object.fromEntries([...block.matchAll(/(\w+):\s*(\d+)/g)].map(m => [m[1], Number(m[2])]));
  assert.equal(Object.keys(ts).length, 6);
  for (const [t, h] of Object.entries(ts)) assert.equal(await scalar(db, 'select editorial_task_lease_hours($1)', [t]), h, t);
  assert.equal(await scalar(db, "select editorial_task_lease_hours('bogus')"), null);
 } finally { await db.close(); }
});

test('legacy claim, response, and reap are identical to the live functions', async () => {
 // Two databases running the same script: one on the production functions, one on the replacement.
 const run = async withClaims => {
  const db = await setup({ withClaims });
  try {
   await gap(db, 'g1'); await gap(db, 'g2'); await gap(db, 'g3');
   const out = {};
   out.claim = await claimO(db, 1, 1);
   out.limit = await claimO(db, 1, 2);            // rank quota (1) reached
   out.legacyHandle = withClaims ? await claimH(db, 'anna', 'ka', 2) : null; // live handle fn not loaded in baseline
   out.missing = await claimO(db, 3, 999);
   out.notOpen = await claimO(db, 3, 1);
   out.afterClaim = scrub([await gapRow(db, 1)]);
   // age the claim past the 1-day TTL; another contributor's claim call reaps it
   await db.exec("update editorial_gaps set claimed_at = now() - interval '25 hours' where id = 1");
   out.reapClaim = await claimO(db, 3, 3);
   out.afterReap = scrub([await gapRow(db, 1), await gapRow(db, 3)]);
   out.abandoned = await audit(db, 'claim-abandoned');
   // a legacy claimed row with null claimed_at is stale too (as today)
   await db.exec("update editorial_gaps set status='claimed', claimed_by='anna', claimed_at=null where id=2");
   await claimO(db, 3, 1);
   out.nullClaimedAt = scrub([await gapRow(db, 2)]);
   // legacy rows never gain typed state
   out.typedCols = await scalar(db, 'select count(*)::int from editorial_gaps where queue_state is not null or claim_expires_at is not null');
   return out;
  } finally { await db.close(); }
 };
 const live = await run(false), next = await run(true);
 delete live.legacyHandle; delete next.legacyHandle;
 assert.deepEqual(next, live);
 assert.deepEqual(Object.keys(next.claim.claimed).sort(), ['id', 'title']);
 assert.equal(next.abandoned.length, 1);
 assert.equal(next.abandoned[0].actor, 'contributor:anna');
 assert.match(next.abandoned[0].findings[0][2], /1-day TTL/);
});

test('legacy handle claim has the same response shape and reaps legacy rows', async () => {
 const db = await setup();
 try {
  await gap(db, 'g1'); await gap(db, 'g2');
  assert.deepEqual(await claimH(db, 'anna', 'ka', 1), { claimed: { id: 1, title: 'g1' } });
  assert.match((await claimH(db, 'anna', 'bad', 2)).error, /Invalid api_key/);
  await db.exec("update editorial_gaps set claimed_at = now() - interval '2 days' where id = 1");
  assert.deepEqual(await claimH(db, 'cy', 'kc', 2), { claimed: { id: 2, title: 'g2' } });
  assert.equal((await gapRow(db, 1)).status, 'open');
  assert.equal((await audit(db, 'claim-abandoned')).length, 1);
 } finally { await db.close(); }
});

test('typed claim sets a lease in hours; a legacy-TTL-old typed claim is NOT reaped by the day TTL', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1', 'verify_coordinate');   // 6h
  await typedGap(db, 't2', 'find_source');         // 24h
  const r = await claimO(db, 1, 1);
  assert.equal(r.claimed.task_type, 'verify_coordinate');
  const h = Number(await scalar(db, "select extract(epoch from (claim_expires_at - claimed_at))/3600 from editorial_gaps where id=1"));
  assert.ok(Math.abs(h - 6) < 0.01, `lease ${h}h`);
  assert.equal(await scalar(db, 'select queue_state from editorial_gaps where id=1'), 'claimed');
  assert.equal(await scalar(db, 'select status from editorial_gaps where id=1'), 'claimed');
  assert.ok(r.claimed.lease_expires_at);
  // claimed 5h ago (lease alive; also younger than 1 day): not reaped
  await db.exec("update editorial_gaps set claimed_at=now()-interval '5 hours', claim_expires_at=now()+interval '1 hour' where id=1");
  await claimO(db, 3, 2);
  assert.equal((await gapRow(db, 1)).status, 'claimed');
  assert.equal((await audit(db, 'claim-abandoned')).length, 0);
  // claimed 30h ago with the lease long over: reaped even though a TTL in days would not... and by hours
  await db.exec("update editorial_gaps set claimed_at=now()-interval '7 hours', claim_expires_at=now()-interval '1 hour' where id=1");
  await db.exec("update editorial_gaps set status='open', queue_state='open', claimed_by=null, claimed_by_contributor_id=null, claimed_at=null, claim_expires_at=null where id=2");
  await claimO(db, 3, 2);                          // cy takes t2; this call reaps t1
  const t1 = (await db.query('select status,queue_state,claimed_by,claimed_at,claim_expires_at from editorial_gaps where id=1')).rows[0];
  assert.deepEqual(t1, { status: 'open', queue_state: 'open', claimed_by: null, claimed_at: null, claim_expires_at: null });
  const ab = await audit(db, 'claim-abandoned');
  assert.equal(ab.length, 1);
  assert.equal(ab[0].actor, 'contributor:anna');
  assert.match(ab[0].findings[0][2], /gap #1 't1' expired unworked \(6-hour lease, verify_coordinate\) and reopened/);
  // the task is claimable again
  assert.equal((await claimO(db, 1, 1)).claimed.id, 1);
 } finally { await db.close(); }
});

test('a typed claim is not reaped by the legacy day TTL path, and legacy rows ignore claim_expires_at', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1', 'find_source');
  await gap(db, 'g1');
  await claimO(db, 1, 1);
  await db.exec("update editorial_gaps set claimed_at=now()-interval '3 days' where id=1");   // old claimed_at, lease (24h) from claim time still alive
  await claimO(db, 3, 2);
  assert.equal((await gapRow(db, 1)).status, 'claimed', 'typed rows expire on claim_expires_at only');
  await db.exec("update editorial_gaps set claim_expires_at=now()-interval '1 minute' where id=1");
  await claimO(db, 3, 2);
  assert.equal((await gapRow(db, 1)).status, 'open');
  // a legacy claimed row with a stray claim_expires_at in the future still follows the TTL
  await db.exec("update editorial_gaps set status='claimed', claimed_by='anna', claimed_by_contributor_id=1, claimed_at=now()-interval '2 days', claim_expires_at=now()+interval '9 hours' where id=2");
  await claimO(db, 3, 1);
  assert.equal((await gapRow(db, 2)).status, 'open');
 } finally { await db.close(); }
});

test('typed claim honours the rank quota, reservation, and clears the offer', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1'); await typedGap(db, 't2');
  assert.ok((await claimO(db, 1, 1)).claimed);
  assert.match((await claimO(db, 1, 2)).error, /active claim/);       // cabin-boy: 1
  // assigned to bot (agent account 1): others are refused, the offered agent claims and the offer is cleared
  await db.exec("update editorial_gaps set queue_state='assigned', requested_agent_account_id=1, offer_expires_at=now()+interval '6 hours' where id=2");
  assert.match((await claimO(db, 3, 2)).error, /offered to another/);
  const r = await claimO(db, 2, 2);
  assert.equal(r.claimed.id, 2);
  const row = (await db.query('select queue_state,offer_expires_at,claim_expires_at is not null as has_lease from editorial_gaps where id=2')).rows[0];
  assert.deepEqual(row, { queue_state: 'claimed', offer_expires_at: null, has_lease: true });
  // an expired offer cannot be claimed
  await typedGap(db, 't3');
  await db.exec("update editorial_gaps set queue_state='assigned', requested_agent_account_id=1, offer_expires_at=now()-interval '1 minute' where id=3");
  await db.exec("update editorial_gaps set status='open', queue_state='open', claimed_by=null, claimed_by_contributor_id=null, claimed_at=null, claim_expires_at=null where id=2");
  assert.match((await claimO(db, 2, 3)).error, /not open/);
 } finally { await db.close(); }
});

test('two claimers racing for one typed task: exactly one wins', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1');
  const results = await Promise.all([claimO(db, 1, 1), claimO(db, 3, 1)]);
  assert.equal(results.filter(r => r.claimed).length, 1);
  assert.equal(results.filter(r => r.error).length, 1);
  assert.match(results.find(r => r.error).error, /not open/);
  assert.equal(await scalar(db, "select count(*)::int from audit_log where action='claim-gap'"), 1);
  const row = (await db.query('select claimed_by,queue_state from editorial_gaps where id=1')).rows[0];
  assert.equal(row.queue_state, 'claimed');
  assert.ok(['anna', 'cy'].includes(row.claimed_by));
  // and the same for a legacy row
  await gap(db, 'g2');
  const legacy = await Promise.all([claimO(db, 1, 2, 1).catch(e => ({ error: String(e) })), claimH(db, 'cy', 'kc', 2)]);
  assert.ok(legacy.filter(r => r.claimed).length <= 1);
 } finally { await db.close(); }
});

test('migration is re-runnable', async () => {
 const db = await setup();
 try { await db.exec(claims); await db.exec(claims); assert.equal(await scalar(db, "select editorial_task_lease_hours('find_source')"), 24); }
 finally { await db.close(); }
});

test('preflight: without slice 5 the migration aborts and leaves the live functions unchanged', async () => {
 const db = await setup({ withClaims: false, withQueue: false });
 try {
  const def = () => scalar(db, "select md5(string_agg(pg_get_functiondef(p.oid), '' order by proname)) from pg_proc p where proname in ('mcp_claim_gap_oauth')");
  const before = await def();
  await assert.rejects(db.exec(claims), /requires agent_task_queue\.sql \(slice 5\)/);
  await db.exec('rollback'); // psql would end the aborted transaction on its own
  assert.equal(await def(), before);
  assert.equal(await scalar(db, "select count(*)::int from pg_proc where proname in ('editorial_reap_stale_claims','editorial_task_lease_hours')"), 0);
  // legacy claims still work afterwards
  await gap(db, 'g1');
  assert.deepEqual(await claimO(db, 1, 1), { claimed: { id: 1, title: 'g1' } });
 } finally { await db.close(); }
});

test('typed expiry clears a reservation left by an accepted offer; ACL excludes PUBLIC', async () => {
 const db = await setup();
 try {
  await typedGap(db, 't1');
  await db.exec("update editorial_gaps set queue_state='assigned', requested_agent_account_id=1, offer_expires_at=now()+interval '6 hours' where id=1");
  assert.ok((await claimO(db, 2, 1)).claimed);
  await db.exec("update editorial_gaps set claim_expires_at=now()-interval '1 minute' where id=1");
  await claimO(db, 1, 1);   // anna's claim reaps it, then she may claim it: it must no longer be reserved to bot
  assert.equal(await scalar(db, 'select claimed_by from editorial_gaps where id=1'), 'anna');
  const acl = async fn => scalar(db, `select has_function_privilege('public', '${fn}'::regprocedure, 'execute')`);
  for (const fn of ['mcp_claim_gap(text,text,bigint,jsonb,integer,text)', 'mcp_claim_gap_oauth(bigint,bigint,jsonb,integer,text)', 'editorial_reap_stale_claims(integer,text)', 'editorial_task_lease_hours(text)'])
   assert.equal(await acl(fn), false, fn);
  assert.equal(await scalar(db, "select has_function_privilege('terraveler_service','mcp_claim_gap_oauth(bigint,bigint,jsonb,integer,text)'::regprocedure,'execute')"), true);
 } finally { await db.close(); }
});
