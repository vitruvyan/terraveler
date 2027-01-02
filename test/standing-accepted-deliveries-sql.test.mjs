import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const view = await readFile(new URL('../supabase/standing_accepted_deliveries.sql', import.meta.url), 'utf8');
const prev = await readFile(new URL('../supabase/standing_abandoned_claims.sql', import.meta.url), 'utf8');
const LIVE_COLS = ['id', 'handle', 'rank', 'approvals', 'rejections', 'passed_curator', 'reviews_given', 'abandoned_claims'];

async function setup(withSlice5 = true) {
  const db = new PGlite();
  await db.exec(`create role terraveler_service;
create table contributors(id bigint generated always as identity primary key,handle text unique not null,rank text default 'cabin-boy');
create table submissions(id bigint generated always as identity primary key,contributor_id bigint);
create table audit_log(id bigint generated always as identity primary key,submission_id bigint,actor text,action text,verdict text);
create table reviews(id bigint generated always as identity primary key,reviewer_id bigint);
insert into contributors(handle) values('anna'),('bot');`);
  if (withSlice5) await db.exec(`
create table editorial_task_deliveries(id bigint generated always as identity primary key,contributor_id bigint not null,check_passed boolean not null);
create table editorial_task_decisions(id bigint generated always as identity primary key,delivery_id bigint not null,decision text not null,actor text not null default 'x',producer_anchored boolean);`);
  await db.exec(prev); // live baseline
  return db;
}
const cols = async (db) => (await db.query(`select column_name from information_schema.columns where table_name='contributor_standing' order by ordinal_position`)).rows.map(r => r.column_name);
const deliver = async (db, cid, passed, ...decisions) => {
  const id = (await db.query('insert into editorial_task_deliveries(contributor_id,check_passed) values($1,$2) returning id', [cid, passed])).rows[0].id;
  for (const d of decisions) await db.query('insert into editorial_task_decisions(delivery_id,decision) values($1,$2)', [id, d]);
};
const standing = async (db, h) => (await db.query('select * from contributor_standing where handle=$1', [h])).rows[0];

test('preflight refuses to run without the slice-5 tables', async () => {
  const db = await setup(false);
  await assert.rejects(db.exec(view), /slice-5 tables missing/);
  assert.deepEqual(await cols(db), LIVE_COLS); // old view untouched
});

test('live column order preserved, accepted_deliveries appended last, grant restored', async () => {
  const db = await setup();
  await db.exec(view);
  assert.deepEqual(await cols(db), [...LIVE_COLS, 'accepted_deliveries']);
  const g = (await db.query(`select privilege_type from information_schema.role_table_grants where table_name='contributor_standing' and grantee='terraveler_service'`)).rows;
  assert.deepEqual(g.map(r => r.privilege_type), ['SELECT']);
});

test('zero deliveries: existing columns identical, accepted_deliveries 0', async () => {
  const db = await setup();
  await db.exec(`insert into submissions(contributor_id) values(1); insert into audit_log(submission_id,actor,verdict) values(1,'curator-desk','approve')`);
  const before = await standing(db, 'anna');
  await db.exec(view);
  const after = await standing(db, 'anna');
  const { accepted_deliveries, ...rest } = after;
  assert.deepEqual(rest, before);
  assert.equal(Number(accepted_deliveries), 0);
});

test('only latest-accepted, check-passed deliveries count; failures, rejections, superseded do not', async () => {
  const db = await setup();
  await db.exec(view);
  await deliver(db, 1, true, 'accepted');
  await deliver(db, 1, true, 'accepted');
  await deliver(db, 1, true, 'rejected');
  await deliver(db, 1, true, 'accepted', 'superseded');
  await deliver(db, 1, true, 'awaiting_source_approval');
  await deliver(db, 1, true); // no decision yet
  await deliver(db, 1, false, 'rejected'); // mechanical failure
  await deliver(db, 1, false, 'accepted'); // even a bogus accept cannot count a failed check
  await deliver(db, 2, true, 'accepted');
  assert.equal(Number((await standing(db, 'anna')).accepted_deliveries), 2);
  assert.equal(Number((await standing(db, 'bot')).accepted_deliveries), 1);
});

test('divisor and unlinked rule live in rankPromotion: each delivery counts as one work, unlinked never evaluated', async () => {
  const src = await readFile(new URL('../lib/rankPromotion.ts', import.meta.url), 'utf8');
  assert.match(src, /Math\.floor\(\(signal\.acceptedDeliveries \?\? 0\) \/ DELIVERIES_PER_APPROVAL\)/);
  assert.match(src, /if \(!contributorIds\.length\) return null;/);
  assert.equal(JSON.parse(await readFile(new URL('../vocab/rank_thresholds.json', import.meta.url), 'utf8')).task_delivery.deliveries_per_approval, 1);
});

test('an agent-review acceptance whose producer was not anchored never counts; anchored and Desk (null) do', async () => {
  const db = await setup();
  await db.exec(view);
  await deliver(db, 1, true, 'accepted'); // Desk decision: producer_anchored null
  await deliver(db, 1, true, 'accepted');
  await deliver(db, 1, true, 'accepted');
  await db.query('update editorial_task_decisions set producer_anchored = true where id = 2');
  await db.query('update editorial_task_decisions set producer_anchored = false where id = 3');
  assert.equal(Number((await standing(db, 'anna')).accepted_deliveries), 2);
});
