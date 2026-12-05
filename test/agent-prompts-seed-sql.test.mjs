import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const [schema, seed] = await Promise.all(['agent_prompts_schema', 'agent_prompts_seed'].map(n => readFile(new URL(`../supabase/${n}.sql`, import.meta.url), 'utf8')));

async function setup() {
 const db = new PGlite();
 await db.exec(`create role terraveler_service; create role anon; create role authenticated; create role terraveler_anon; create role terraveler_editorial_worker;`);
 await db.exec(schema);
 return db;
}
const current = async db => Object.fromEntries((await db.query('select prompt_key, version, body from agent_prompts_current')).rows.map(r => [r.prompt_key, r]));

test('the seed installs v1 and then v2 for every key, and re-running adds nothing', async () => {
 const db = await setup();
 try {
  await db.exec(seed); await db.exec(seed);
  assert.equal((await db.query('select count(*)::int n from agent_prompts')).rows[0].n, 10);
  const now = await current(db);
  assert.deepEqual(Object.keys(now).sort(), ['client_compatibility_preamble', 'contribution', 'onboarding', 'proposal', 'source_proposal']);
  for (const row of Object.values(now)) assert.equal(row.version, 2);
 } finally { await db.close(); }
});

test('the current prompts name the one server and its catalogue, and nothing removed', async () => {
 const db = await setup();
 try {
  await db.exec(seed);
  const all = Object.values(await current(db)).map(r => r.body).join('\n');
  for (const gone of ['claim_gap', 'list_gaps', 'submit_draft', 'submit_review', 'list_sources', 'list_source_proposals', 'api/agent/write', 'api_key'])
   assert.equal(all.includes(gone), false, gone);
  for (const tool of ['list_tasks', 'claim_task', 'fetch_source_text', 'deliver_task', 'propose_idea', 'suggest_source'])
   assert.ok(all.includes(tool), tool);
  assert.match(all, /sign-in from the very first request/);
 } finally { await db.close(); }
});

test('an edited prompt is superseded by the next version, never overwritten', async () => {
 const db = await setup();
 try {
  await db.exec(`insert into agent_prompts(prompt_key, version, body, notes, created_by) values ('onboarding', 1, 'v1', 'n', 'migration'), ('onboarding', 2, 'edited by the desk', 'n', 'editor')`);
  await db.exec(seed);
  const rows = (await db.query(`select version, created_by from agent_prompts where prompt_key = 'onboarding' order by version`)).rows;
  assert.deepEqual(rows.map(r => r.version), [1, 2, 3]);
  assert.equal(rows[2].created_by, 'migration-single-server');
 } finally { await db.close(); }
});
