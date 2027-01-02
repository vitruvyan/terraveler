import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const sql = await readFile(new URL('../supabase/map_deliveries.sql', import.meta.url), 'utf8');
const bytes = Buffer.from('a picture, in two parts');
const files = [{ path: 'img/1.webp', sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, width: 1500, height: 1950 }];

async function setup() {
 const db = new PGlite();
 await db.exec(`create role terraveler_service; create role anon;
  create table contributors(id bigint primary key, handle text, status text not null default 'active');
  insert into contributors values (1,'one','active'),(2,'two','active'),(3,'gone','retired');`);
 await db.exec(sql); await db.exec(sql);
 const call = async (fn, args) => (await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) r`, args)).rows[0].r;
 let n = 0;
 const submit = (who, { world = 'inferno', kind = 'sample', shared = false, commit } = {}) => call('submit_map_delivery',
  [who, world, 'Inferno', kind, shared, 'https://github.com/o/r', commit ?? (++n).toString(16).padStart(40, '0'), '', JSON.stringify({ stops: [] }), JSON.stringify(files)]);
 const decide = (id, v, why = '') => call('decide_map_delivery', [id, v, '[]', why]);
 const keep = (id, part, b, path = 'img/1.webp') => call('keep_map_picture', [id, path, part, b.toString('base64')]);
 return { db, submit, decide, keep };
}

test('one stop first, then the whole, and the whole only with its own pictures', async () => {
 const { db, submit, decide, keep } = await setup();
 try {
  assert.equal((await submit(1, { kind: 'whole' })).error, 'first_stop_first');
  const sample = await submit(1);
  assert.equal(sample.status, 'waiting');
  assert.equal((await decide(sample.id, 'accepted')).status, 'accepted');
  const whole = await submit(1, { kind: 'whole' });
  assert.equal((await decide(whole.id, 'accepted')).error, 'pictures_missing');
  await keep(whole.id, 0, Buffer.from('something else'));
  assert.equal((await decide(whole.id, 'accepted')).error, 'pictures_missing');
  assert.equal((await keep(whole.id, 0, bytes, 'img/other.webp')).error, 'not_expected');
  await keep(whole.id, 1, bytes.subarray(9)); await keep(whole.id, 0, bytes.subarray(0, 9));
  assert.equal((await decide(whole.id, 'accepted')).status, 'accepted');
  assert.equal((await decide(whole.id, 'rejected')).error, 'closed', 'an answer is given once');
  assert.equal((await keep(whole.id, 0, bytes)).error, 'not_expected', 'an accepted copy never changes');
 } finally { await db.close(); }
});

test('a world has one author at a time, a shared world has many', async () => {
 const { db, submit, decide } = await setup();
 try {
  const a = await submit(1, { commit: 'a'.repeat(40) });
  assert.deepEqual(await submit(1, { commit: 'a'.repeat(40) }), { id: a.id, status: 'waiting', already: true });
  assert.equal((await submit(2)).error, 'taken');
  const b = await submit(1);
  assert.deepEqual((await db.query('select status from map_deliveries order by id')).rows.map((r) => r.status), ['replaced', 'waiting']);
  await decide(b.id, 'changes');
  assert.equal((await submit(2)).error, 'taken', 'its author is still at work');
  await db.exec(`update map_deliveries set decided_at = now() - interval '61 days' where status = 'changes'`);
  const c = await submit(2);
  assert.equal(c.status, 'waiting');
  await decide(c.id, 'rejected', 'why');
  assert.equal((await submit(2)).error, 'rejected_before');
  assert.equal((await submit(1, { world: 'commedia', shared: true, kind: 'whole' })).status, 'waiting');
  assert.equal((await submit(2, { world: 'commedia', shared: true, kind: 'whole' })).status, 'waiting');
  assert.equal((await submit(3, { world: 'x' })).error, 'inactive');
  await submit(2, { world: 'y' });
  assert.equal((await submit(2, { world: 'z' })).error, 'too_many_waiting');
 } finally { await db.close(); }
});

test('a rejected or abandoned map gives the name back', async () => {
 const { db, submit, decide } = await setup();
 try {
  await decide((await submit(1)).id, 'accepted');
  assert.equal((await submit(2)).error, 'taken');
  const whole = await submit(1, { kind: 'whole' });
  await decide(whole.id, 'rejected', 'why');
  const b = await submit(2);
  assert.equal(b.status, 'waiting', 'nobody draws it any more');
  await decide(b.id, 'accepted');
  await db.exec(`update map_deliveries set decided_at = now() - interval '181 days'`);
  await db.exec(`insert into contributors values (4,'four','active')`);
  assert.equal((await submit(4)).status, 'waiting');
 } finally { await db.close(); }
});

const T = (c) => c.repeat(40);
const world = (db) => ({
 send: async (pull, tree, commit = tree) => (await db.query(`select submit_world_delivery('inferno','Inferno','https://github.com/o/w',$1,$2,$3,$4,$5,$6,$7,$8) r`,
  [T(commit), JSON.stringify({ stops: [] }), JSON.stringify(files), pull, 'painter', T('0'), T('1'), T(tree)])).rows[0].r,
 publish: async (id) => (await db.query(`select publish_world_version('inferno',$1,$2) r`, [id, T('9')])).rows[0].r,
 status: async () => (await db.query('select id, status from map_deliveries order by id')).rows.map((r) => r.status),
});

test('in our repository the same tree is the same map, and a newer one replaces it', async () => {
 const { db, decide } = await setup();
 const w = world(db);
 try {
  const a = await w.send(4, 'a');
  await db.query('select see_map_delivery($1)', [a.id]);
  assert.deepEqual(await w.send(4, 'a', 'b'), { id: a.id, status: 'waiting', already: true });
  assert.equal((await db.query('select commit_sha c from map_deliveries')).rows[0].c, T('b'), 'read from the newer commit');
  const b = await w.send(4, 'c');
  assert.equal((await db.query('select looked_id l from map_deliveries where id=$1', [b.id])).rows[0].l, a.id, 'the editor is told against what was seen');
  await w.send(5, 'c'); await w.send(null, 'c');
  assert.deepEqual(await w.status(), ['replaced', 'waiting', 'waiting', 'waiting'], 'each proposal stands alone');
  await decide(b.id, 'changes');
  await w.send(4, 'd');
  assert.equal((await w.send(4, 'c')).status, 'changes', 'an answer stays given');
  assert.deepEqual(await w.status(), ['replaced', 'changes', 'waiting', 'waiting', 'replaced']);
 } finally { await db.close(); }
});

test('readers get only what was accepted, and its pictures', async () => {
 const { db, decide, keep } = await setup();
 const w = world(db), pic = async () => (await db.query('select world_picture($1) p', [files[0].sha256])).rows[0].p;
 try {
  const a = await w.send(4, 'a');
  assert.equal((await w.publish(a.id)).error, 'not_accepted');
  await keep(a.id, 0, bytes);
  assert.deepEqual(await keep(a.id, 0, Buffer.from('x')), { ok: true, held: true }, 'a whole picture never changes');
  await decide(a.id, 'accepted');
  assert.equal(await pic(), null, 'accepted is not yet online');
  assert.ok((await w.publish(a.id)).id); assert.deepEqual(await w.publish(a.id), { already: true });
  assert.equal(Buffer.from(await pic(), 'base64').equals(bytes), true);
  const b = await w.send(5, 'b');
  assert.equal((await decide(b.id, 'accepted')).status, 'accepted', 'a picture we hold is not asked again');
  await w.publish(b.id); await w.publish(a.id);
  assert.deepEqual((await db.query('select delivery_id::int d from world_versions order by id')).rows.map((r) => r.d), [a.id, b.id, a.id]);
 } finally { await db.close(); }
});

test('a map from its author\'s own repository shows its pictures once accepted whole, and not before', async () => {
 const { db, submit, decide, keep } = await setup();
 const pic = async () => (await db.query('select world_picture($1) p', [files[0].sha256])).rows[0].p;
 try {
  await decide((await submit(1)).id, 'accepted');
  assert.equal(await pic(), null, 'a first stop alone is not a map');
  const { id } = await submit(1, { kind: 'whole' });
  await keep(id, 0, bytes);
  assert.equal(await pic(), null);
  await decide(id, 'accepted');
  assert.equal(Buffer.from(await pic(), 'base64').equals(bytes), true);
  const put = async (off) => (await db.query('select withdraw_map($1,$2) r', [id, off])).rows[0].r;
  assert.equal(await put(true), true); assert.equal(await pic(), null, 'taken off the site');
  assert.equal(await put(false), true); assert.ok(await pic());
  await db.exec("update map_deliveries set tree_sha=repeat('a',40), contributor_id=null where id=" + id);
  assert.equal(await put(true), false, 'the worlds of our repository have their own way back');
 } finally { await db.close(); }
});

test('the app reads, only the functions write, and nobody else does either', async () => {
 const { db } = await setup();
 try {
  const can = async (role, what) => (await db.query(`select has_table_privilege($1, 'map_deliveries', $2) ok`, [role, what])).rows[0].ok;
  assert.equal(await can('terraveler_service', 'select'), true);
  for (const w of ['insert', 'update', 'delete']) assert.equal(await can('terraveler_service', w), false, w);
  assert.equal(await can('anon', 'select'), false);
  const f = (await db.query(`select has_function_privilege('anon', 'decide_map_delivery(bigint,text,jsonb,text)', 'execute') ok`)).rows[0].ok;
  assert.equal(f, false);
 } finally { await db.close(); }
});
