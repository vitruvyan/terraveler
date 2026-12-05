import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
// ops/editorial/cleanup-test-credentials.sql is run by the operator with psql. Its psql meta-commands are reduced here to
// what they mean (default extra_protected, commit or rollback), and the SQL is run as written.
const raw = await readFile(new URL('../ops/editorial/cleanup-test-credentials.sql', import.meta.url), 'utf8');
// `apply` is the value given as -v apply=...: undefined means the variable was not set at all.
function script({ apply, extra = "'__none__'" }) {
 let s = raw.replace(/\\if :\{\?extra_protected\}[\s\S]*?\\endif\n/, '');
 s = s.replace(/\\if :\{\?apply\}[\s\S]*?\\endif\n/, '');
 s = s.replace(/^select \(:'apply' = '1'\) as apply_ok \\gset\n/m, '');
 s = s.replace(/\\if :apply_ok[\s\S]*?\\endif\n?/, String(apply) === '1' ? 'commit;\n' : 'rollback;\n');
 s = s.split('\n').filter(l => !/^\s*\\(echo|set)\b/.test(l)).join('\n');
 return s.replaceAll(':extra_protected', extra);
}
async function setup() {
 const db = new PGlite();
 await db.exec(`
 create table contributors(id bigint primary key, handle text unique not null, api_key_hash text, human_principal_id bigint, rank text default 'cabin-boy', status text default 'active');
 create table editorial_crew_reviewers(contributor_id bigint primary key, model text, active boolean default true);
 create table agent_accounts(id bigint primary key, contributor_id bigint unique not null);
 create table agent_connections(id bigint primary key, client_id text, contributor_id bigint, agent_account_id bigint, agent_label text, created_at timestamptz default now(), last_used_at timestamptz, revoked_at timestamptz);
 create table oauth_tokens(id bigint generated always as identity primary key, connection_id bigint, revoked_at timestamptz);
 insert into contributors values (1,'test-agent-a','hash-a',null),(2,'codex-test','hash-b',null),(82,'terraveler-reviewer',null,null),
   (3,'terraveler-pipeline','hash-p',null),(4,'crew-extra','hash-c',null),(5,'teraveler-lookalike','hash-l',null),(6,'plain',null,null),(7,'kept-by-hand','hash-k',null);
 insert into editorial_crew_reviewers values (4,'gpt-x',true);
 insert into agent_accounts values (10,1),(11,2),(12,82),(13,3),(14,4),(15,5),(16,6),(17,7);
 insert into agent_connections(id,client_id,contributor_id,agent_account_id) values
   (100,'c1',1,10),(101,'c2',null,11),(102,'crew',82,12),(103,'pipe',null,13),(104,'crewx',4,14),(105,'look',null,15),(106,'plain',6,16),(107,'hand',7,17);
 insert into agent_connections(id,client_id,contributor_id,agent_account_id,revoked_at) values (108,'old',1,10,'2026-01-01');
 insert into oauth_tokens(connection_id) values (100),(100),(101),(102),(103),(104),(105),(106),(107),(108);`);
 return db;
}
const state = async db => ({
 hashes: (await db.query('select handle from contributors where api_key_hash is not null order by id')).rows.map(r => r.handle),
 live: (await db.query('select id from agent_connections where revoked_at is null order by id')).rows.map(r => Number(r.id)),
 tokens: Number((await db.query('select count(*) from oauth_tokens where revoked_at is null')).rows[0].count),
});

test('a dry run changes nothing', async () => {
 const db = await setup();
 try {
  const before = await state(db);
  await db.exec(script({ apply: undefined }));
  assert.deepEqual(await state(db), before);
 } finally { await db.close(); }
});

test('apply clears test keys and revokes test connections, and never touches the crew', async () => {
 const db = await setup();
 try {
  await db.exec(script({ apply: '1' }));
  const after = await state(db);
  // protected: id 82 / terraveler-reviewer, terraveler-pipeline, the registered crew reviewer, the teraveler* look-alike family
  assert.deepEqual(after.hashes, ['terraveler-pipeline', 'crew-extra', 'teraveler-lookalike']);
  assert.deepEqual(after.live, [102, 103, 104, 105], 'only the crew connections stay live (106 and 107 belong to test contributors)');
  assert.equal(after.tokens, 4, 'the crew connections keep their tokens, and nothing else is live (108 was revoked earlier; its token goes too)');
  // a revoked connection is not revoked a second time
  assert.equal((await db.query(`select revoked_at::date::text d from agent_connections where id = 108`)).rows[0].d, '2026-01-01');
 } finally { await db.close(); }
});

test('idempotent: a second run finds nothing left to change', async () => {
 const db = await setup();
 try {
  await db.exec(script({ apply: '1' }));
  const once = await state(db);
  await db.exec(script({ apply: '1' }));
  assert.deepEqual(await state(db), once);
 } finally { await db.close(); }
});

test('extra_protected handles are honoured', async () => {
 const db = await setup();
 try {
  await db.exec(script({ apply: '1', extra: "'kept-by-hand'" }));
  const after = await state(db);
  assert.ok(after.hashes.includes('kept-by-hand'));
  assert.ok(after.live.includes(107));
 } finally { await db.close(); }
});

test('only the exact value 1 commits: any other defined value is a dry run', async () => {
 // the psql guard itself, which a SQL engine cannot run: apply defaults to 0 and is compared as text with '1'
 assert.match(raw, /select \(:'apply' = '1'\) as apply_ok \\gset/);
 assert.match(raw, /\\if :apply_ok\n[\s\S]*commit;[\s\S]*\\else[\s\S]*rollback;[\s\S]*\\endif\s*$/);
 assert.equal(/\\if :\{\?apply\}\n\s*\\echo/.test(raw), false, "no commit behind a mere 'is it defined'");
 for (const value of ['0', 'true', '2', '', 'yes', '01']) {
  const db = await setup();
  try {
   const before = await state(db);
   await db.exec(script({ apply: value }));
   assert.deepEqual(await state(db), before, `apply=${JSON.stringify(value)} must not change anything`);
  } finally { await db.close(); }
 }
});
