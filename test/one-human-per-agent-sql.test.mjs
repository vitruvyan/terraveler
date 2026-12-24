import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const sql = await readFile(new URL('../supabase/human_agent_links_one_human.sql', import.meta.url), 'utf8');

async function setup(rows = []) {
 const db = new PGlite();
 await db.exec(`
  create table human_agent_links(
   human_principal_id bigint not null, agent_account_id bigint not null,
   relation text not null default 'associated', created_at timestamptz not null default now(), revoked_at timestamptz,
   primary key (human_principal_id, agent_account_id, relation));`);
 for (const [h, a, revoked] of rows)
  await db.query('insert into human_agent_links(human_principal_id, agent_account_id, revoked_at) values ($1,$2,$3)', [h, a, revoked ? new Date() : null]);
 return db;
}
const link = (db, h, a) => db.query('insert into human_agent_links(human_principal_id, agent_account_id) values ($1,$2)', [h, a]);

test('preflight: refuses to apply without human_agent_links', async () => {
 const db = new PGlite();
 try { await assert.rejects(db.exec(sql), /requires agent_identity\.sql/); } finally { await db.close(); }
});

test('applies over clean data, idempotently; a second human for the same agent is refused by the database', async () => {
 const db = await setup([[1, 10, false], [2, 10, true], [3, 11, false]]);
 try {
  await db.exec(sql); await db.exec(sql);
  await assert.rejects(link(db, 4, 10), /unique|duplicate/i, 'agent 10 already answers to human 1');
  await link(db, 4, 12);
  await db.exec(`update human_agent_links set revoked_at = now() where agent_account_id = 10 and human_principal_id = 1`);
  await db.exec(`update human_agent_links set revoked_at = null where agent_account_id = 10 and human_principal_id = 2`);
  await assert.rejects(db.exec(`update human_agent_links set revoked_at = null where agent_account_id = 10 and human_principal_id = 1`),
   /unique|duplicate/i, 'reviving a link over another human is refused too');
 } finally { await db.close(); }
});

test('existing duplicates stop the migration with the list, and nothing is created', async () => {
 const db = await setup([[1, 10, false], [2, 10, false], [5, 11, false]]);
 try {
  await assert.rejects(db.exec(sql), /agent_account_id 10 -> human_principal_ids 1,2/);
  const idx = await db.query(`select 1 from pg_indexes where indexname = 'human_agent_links_one_human_idx'`);
  assert.equal(idx.rows.length, 0);
 } finally { await db.close(); }
});
