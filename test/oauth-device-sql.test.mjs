import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const device = await readFile(new URL('../supabase/oauth_device.sql', import.meta.url), 'utf8');
const H = (s) => s.padEnd(64, '0'); // stand-ins for sha256 hex

async function setup({ prerequisites = true } = {}) {
 const db = new PGlite();
 await db.exec(`create role terraveler_service;`);
 if (prerequisites) await db.exec(`
  create table human_principals(id bigint generated always as identity primary key, auth_sub text unique, email text);
  create table oauth_clients(client_id text primary key);
  create table agent_connections(id bigint generated always as identity primary key, client_id text, revoked_at timestamptz);
  create table agent_accounts(id bigint generated always as identity primary key);
  insert into agent_accounts default values; insert into agent_accounts default values;
  insert into human_principals(auth_sub) values ('h1'),('h2');
  insert into oauth_clients values ('tv_a'),('tv_b');
  insert into agent_connections(client_id) values ('tv_a'),('tv_a');`);
 return db;
}
const grant = (db, { dev = 'dev1', usr = 'usr1', client = 'tv_a', ttl = '10 minutes', interval = 5 } = {}) =>
 db.query(`insert into oauth_device_grants(device_code_hash,user_code_hash,client_id,scopes,interval_s,expires_at)
  values ($1,$2,$3,'{contribute}',$4, now() + $5::interval) returning id`, [H(dev), H(usr), client, interval, ttl]).then(r => r.rows[0].id);
const poll = (db, dev = 'dev1', client = 'tv_a') =>
 db.query('select * from device_grant_poll($1,$2)', [H(dev), client]).then(r => r.rows[0]);
// polls are spaced by rewinding last_polled_at instead of sleeping
const rewind = (db) => db.exec(`update oauth_device_grants set last_polled_at = now() - interval '1 hour'`);
const decide = (db, usr = 'usr1', human = 1, approve = true) =>
 db.query('select * from device_grant_decide($1,$2,$3)', [H(usr), human, approve]).then(r => r.rows);

test('preflight: refuses to apply without the OAuth tables', async () => {
 const db = await setup({ prerequisites: false });
 try { await assert.rejects(db.exec(device), /requires oauth\.sql and agent_identity\.sql/); } finally { await db.close(); }
});

test('applies cleanly and is idempotent', async () => {
 const db = await setup();
 try { await db.exec(device); await db.exec(device); } finally { await db.close(); }
});

test('pending until approved; approval without a connection is still pending', async () => {
 const db = await setup(); await db.exec(device);
 try {
  await grant(db);
  assert.equal((await poll(db)).outcome, 'pending');
  await rewind(db);
  assert.equal((await decide(db)).length, 1);
  assert.equal((await poll(db)).outcome, 'pending', 'approved but the link is not attached yet');
 } finally { await db.close(); }
});

test('approve, attach, then exactly one poll is granted with the connection and scopes', async () => {
 const db = await setup(); await db.exec(device);
 try {
  const id = await grant(db);
  const won = await decide(db);
  assert.equal(won[0].client_id, 'tv_a');
  assert.deepEqual(won[0].scopes, ['contribute']);
  assert.equal((await db.query('select device_grant_attach($1,1,1) as ok', [id])).rows[0].ok, true);
  await rewind(db);
  const first = await poll(db);
  assert.equal(first.outcome, 'granted');
  assert.equal(Number(first.connection_id), 1);
  assert.deepEqual(first.scopes, ['contribute']);
  await rewind(db);
  assert.equal((await poll(db)).outcome, 'invalid', 'the device code is single-use');
  const row = (await db.query('select status, consumed_at from oauth_device_grants')).rows[0];
  assert.equal(row.status, 'consumed');
  assert.ok(row.consumed_at);
 } finally { await db.close(); }
});

test('single use holds under concurrent polls: one winner', async () => {
 const db = await setup(); await db.exec(device);
 try {
  const id = await grant(db);
  await decide(db);
  await db.query('select device_grant_attach($1,1,1)', [id]);
  await rewind(db);
  // the interval rule would answer slow_down to a second poll within 5s, so make every poll eligible
  const results = await Promise.all([1, 2, 3, 4, 5].map(async () => {
   await rewind(db); return poll(db);
  }));
  const granted = results.filter(r => r.outcome === 'granted');
  assert.equal(granted.length, 1);
  for (const r of results.filter(r => r.outcome !== 'granted')) assert.ok(['invalid', 'slow_down'].includes(r.outcome), r.outcome);
 } finally { await db.close(); }
});

test('only one decision can win a code, and a denied code never grants', async () => {
 const db = await setup(); await db.exec(device);
 try {
  await grant(db);
  const [a, b] = await Promise.all([decide(db, 'usr1', 1, true), decide(db, 'usr1', 2, false)]);
  assert.equal(a.length + b.length, 1);
  await grant(db, { dev: 'dev2', usr: 'usr2' });
  assert.equal((await decide(db, 'usr2', 1, false)).length, 1);
  assert.equal((await decide(db, 'usr2', 1, true)).length, 0, 'already decided');
  assert.equal((await poll(db, 'dev2')).outcome, 'denied');
  const denied = (await db.query(`select human_principal_id from oauth_device_grants where user_code_hash=$1`, [H('usr2')])).rows[0];
  assert.equal(denied.human_principal_id, null, 'a denial records no human');
 } finally { await db.close(); }
});

test('attach only binds the approval it belongs to', async () => {
 const db = await setup(); await db.exec(device);
 try {
  const id = await grant(db);
  assert.equal((await db.query('select device_grant_attach($1,1,1) as ok', [id])).rows[0].ok, false, 'not approved yet');
  await decide(db, 'usr1', 1, true);
  assert.equal((await db.query('select device_grant_attach($1,2,1) as ok', [id])).rows[0].ok, false, 'another human');
  assert.equal((await db.query('select device_grant_attach($1,1,1) as ok', [id])).rows[0].ok, true);
  assert.equal((await db.query('select device_grant_attach($1,1,2) as ok', [id])).rows[0].ok, false, 'already attached');
 } finally { await db.close(); }
});

test('expired grants cannot be decided or exchanged', async () => {
 const db = await setup(); await db.exec(device);
 try {
  const id = await grant(db);
  await decide(db); await db.query('select device_grant_attach($1,1,1)', [id]);
  await rewind(db);
  await db.exec(`update oauth_device_grants set expires_at = now() - interval '1 second'`);
  const r = await poll(db);
  assert.equal(r.outcome, 'expired');
  assert.equal(r.connection_id, null);
  assert.equal((await db.query('select status from oauth_device_grants')).rows[0].status, 'approved', 'never consumed');

  await grant(db, { dev: 'dev2', usr: 'usr2', ttl: '-1 minute' });
  assert.equal((await decide(db, 'usr2')).length, 0, 'an expired code cannot be approved');
 } finally { await db.close(); }
});

test('attach refuses an expired approval', async () => {
 const db = await setup(); await db.exec(device);
 try {
  const id = await grant(db);
  await decide(db);
  await db.exec(`update oauth_device_grants set expires_at = now() - interval '1 second'`);
  assert.equal((await db.query('select device_grant_attach($1,1,1) as ok', [id])).rows[0].ok, false);
  assert.equal((await db.query('select connection_id from oauth_device_grants')).rows[0].connection_id, null);
 } finally { await db.close(); }
});

test('the polling interval is enforced: faster polls get slow_down and a longer interval', async () => {
 const db = await setup(); await db.exec(device);
 try {
  await grant(db);
  const first = await poll(db);
  assert.equal(first.outcome, 'pending');
  assert.equal(first.interval_s, 5);
  const fast = await poll(db);
  assert.equal(fast.outcome, 'slow_down');
  assert.equal(fast.interval_s, 10, 'five seconds are added');
  assert.equal((await poll(db)).interval_s, 15, 'and again for each offence');
  await rewind(db);
  const ok = await poll(db);
  assert.equal(ok.outcome, 'pending');
  assert.equal(ok.interval_s, 15, 'the longer interval sticks');
 } finally { await db.close(); }
});

test('a device code is bound to the client that asked for it', async () => {
 const db = await setup(); await db.exec(device);
 try {
  await grant(db);
  assert.equal((await poll(db, 'dev1', 'tv_b')).outcome, 'invalid');
  assert.equal((await poll(db, 'nope', 'tv_a')).outcome, 'invalid');
  assert.equal((await poll(db, 'dev1', 'tv_a')).outcome, 'pending', 'the wrong client did not disturb the grant');
 } finally { await db.close(); }
});

test('a revoked connection is not exchanged', async () => {
 const db = await setup(); await db.exec(device);
 try {
  const id = await grant(db);
  await decide(db); await db.query('select device_grant_attach($1,1,1)', [id]);
  await db.exec(`update agent_connections set revoked_at = now() where id = 1`);
  assert.equal((await poll(db)).outcome, 'denied');
  assert.equal((await db.query('select status from oauth_device_grants')).rows[0].status, 'approved', 'not consumed');
 } finally { await db.close(); }
});

test('device and user code hashes are unique', async () => {
 const db = await setup(); await db.exec(device);
 try {
  await grant(db);
  await assert.rejects(grant(db, { dev: 'dev9' }), /unique|duplicate/i, 'user code collision');
  await assert.rejects(grant(db, { usr: 'usr9' }), /unique|duplicate/i, 'device code collision');
 } finally { await db.close(); }
});

const linkGrant = (db, { dev = 'devL', usr = 'usrL', agent = 1, ttl = '10 minutes' } = {}) =>
 db.query(`insert into oauth_device_grants(kind,agent_account_id,device_code_hash,user_code_hash,client_id,scopes,interval_s,expires_at)
  values ('agent-link',$1,$2,$3,'tv_a','{}',5, now() + $4::interval) returning id`, [agent, H(dev), H(usr), ttl]).then(r => r.rows[0].id);
const complete = (db, id, human = 1) =>
 db.query('select device_grant_complete_link($1,$2) as a', [id, human]).then(r => r.rows[0].a);

test('agent-link: bound to one agent, decided once, completed once by the approver, never exchanged for tokens', async () => {
 const db = await setup(); await db.exec(device);
 try {
  const id = await linkGrant(db, { agent: 2 });
  assert.equal((await poll(db, 'devL')).outcome, 'invalid', 'the token endpoint never serves a link code');
  assert.equal(await complete(db, id), null, 'not before a decision');
  assert.equal((await decide(db, 'usrL', 1, true)).length, 1);
  assert.equal((await decide(db, 'usrL', 2, true)).length, 0, 'one decision wins');
  assert.equal(await complete(db, id, 2), null, 'only the human who approved');
  assert.equal(Number(await complete(db, id, 1)), 2, 'returns the agent the code was minted for');
  assert.equal(await complete(db, id, 1), null, 'single use');
  assert.equal((await db.query('select device_grant_attach($1,1,1) as a', [id])).rows[0].a, false, 'no connection is ever attached');
  assert.equal((await poll(db, 'devL')).outcome, 'invalid');
 } finally { await db.close(); }
});

test('agent-link: an expired code cannot be decided or completed; a link row must name its agent', async () => {
 const db = await setup(); await db.exec(device);
 try {
  const id = await linkGrant(db, { ttl: '-1 minute' });
  assert.equal((await decide(db, 'usrL')).length, 0);
  await db.exec(`update oauth_device_grants set status = 'approved', human_principal_id = 1 where id = ${id}`);
  assert.equal(await complete(db, id), null, 'expired');
  await assert.rejects(db.query(`insert into oauth_device_grants(kind,device_code_hash,user_code_hash,client_id,scopes,expires_at)
   values ('agent-link',$1,$2,'tv_a','{}',now() + interval '5 minutes')`, [H('x1'), H('x2')]), /check/i);
  await assert.rejects(db.query(`insert into oauth_device_grants(kind,agent_account_id,device_code_hash,user_code_hash,client_id,scopes,expires_at)
   values ('device',1,$1,$2,'tv_a','{}',now() + interval '5 minutes')`, [H('x3'), H('x4')]), /check/i);
 } finally { await db.close(); }
});
