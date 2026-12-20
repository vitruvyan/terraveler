import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Hermetic PGlite check of supabase/source_ntrs.sql on the registry tables as the schema declares them
// (supabase/source_governance_schema.sql, source_search_adapters.sql, trimmed to the columns used).
//   node --test test/ntrs-sql.test.mjs
const sql = (await readFile(new URL('../supabase/source_ntrs.sql', import.meta.url), 'utf8'));
const run = (id) => sql.replace(":'editor_contributor_id'", `'${id}'`);

const schema = `
create table contributors (id bigint generated always as identity primary key, handle text unique not null);
create table source_institutions (id bigint generated always as identity primary key, slug text unique not null,
  name text not null, country text, primary_languages text[]);
create table source_endpoints (id bigint generated always as identity primary key,
  institution_id bigint references source_institutions(id) on delete set null,
  host_pattern text unique not null, match_type text not null check (match_type in ('exact','suffix')),
  status text not null default 'discovered', trust_mode text check (trust_mode in ('domain_trusted','collection_trusted','item_verified','link_only')));
create table source_access_rules (id bigint generated always as identity primary key,
  endpoint_id bigint references source_endpoints(id) on delete cascade, collection_id bigint,
  allowed_hosts text[], path_patterns text[], collection_identifiers text[], api_endpoints text[],
  verification_strategy text not null default 'none', expected_redirect_hosts text[]);
create table source_policy_decisions (id bigint generated always as identity primary key,
  endpoint_id bigint references source_endpoints(id) on delete restrict, collection_id bigint, proposal_id bigint,
  decision_outcome text not null, trust_mode text, rights_class text not null, rights_identifier text, rights_uri text,
  evidence_snapshot jsonb not null, policy_version text not null, verification_version text not null,
  supersedes_decision_id bigint, carta_version text not null, decided_by_actor_type text not null, decided_by_actor_id bigint,
  reason text not null, timestamp timestamptz default now(),
  check ((decided_by_actor_type = 'system' and decided_by_actor_id is null) or (decided_by_actor_type = 'human' and decided_by_actor_id is not null)),
  check ((decision_outcome = 'approve' and trust_mode is not null) or (decision_outcome != 'approve' and trust_mode is null)));
create table source_search_adapters (id bigint generated always as identity primary key,
  endpoint_id bigint references source_endpoints(id) on delete cascade,
  institution_id bigint references source_institutions(id) on delete cascade,
  adapter text not null, config jsonb not null default '{}', capability text not null check (capability in ('search','verify_only')),
  enabled boolean not null default true, priority int not null default 100, max_candidates int not null default 5, notes text,
  check ((endpoint_id is not null) <> (institution_id is not null)));
insert into contributors(handle) values ('editor');
`;
const count = async (db, q) => Number((await db.query(q)).rows[0].n);

test('source_ntrs.sql records the editor decision, the rule and the adapter, once', async () => {
  const db = new PGlite();
  await db.exec(schema);
  await db.exec(run(1));
  await db.exec(run(1)); // idempotent
  assert.equal(await count(db, `select count(*) n from source_institutions where slug='nasa-ntrs'`), 1);
  const ep = (await db.query(`select * from source_endpoints where host_pattern='ntrs.nasa.gov'`)).rows;
  assert.equal(ep.length, 1);
  assert.deepEqual([ep[0].match_type, ep[0].status, ep[0].trust_mode], ['exact', 'active', 'item_verified']);
  const dec = (await db.query(`select * from source_policy_decisions`)).rows;
  assert.equal(dec.length, 1);
  assert.deepEqual([dec[0].decision_outcome, dec[0].trust_mode, dec[0].rights_class, dec[0].decided_by_actor_type, Number(dec[0].decided_by_actor_id), dec[0].carta_version],
    ['approve', 'item_verified', 'mixed', 'human', 1, '0.10']);
  assert.match(dec[0].reason, /PUBLIC_USE_PERMITTED/);
  const rule = (await db.query(`select * from source_access_rules`)).rows;
  assert.equal(rule.length, 1);
  assert.deepEqual([rule[0].verification_strategy, rule[0].allowed_hosts, rule[0].path_patterns],
    ['ntrs_citation', ['ntrs.nasa.gov'], ['^/citations/[0-9]{8,12}/?$']]);
  const ad = (await db.query(`select * from source_search_adapters`)).rows;
  assert.equal(ad.length, 1);
  assert.deepEqual([ad[0].adapter, ad[0].capability, ad[0].enabled, ad[0].max_candidates], ['ntrs_search', 'search', true, 5]);
});

test('source_ntrs.sql refuses to run without an existing editor contributor', async () => {
  for (const id of ['', 'abc', '999']) {
    const db = new PGlite();
    await db.exec(schema);
    await assert.rejects(() => db.exec(run(id)), /editor_contributor_id|pass -v/);
    await db.exec('rollback');
    assert.equal(await count(db, `select count(*) n from source_endpoints`), 0);
  }
});

test('source_ntrs.sql leaves an endpoint an editor has since quarantined as it is', async () => {
  const db = new PGlite();
  await db.exec(schema);
  await db.exec(run(1));
  await db.exec(`update source_endpoints set status='quarantined' where host_pattern='ntrs.nasa.gov'`);
  await db.exec(run(1));
  assert.equal((await db.query(`select status from source_endpoints`)).rows[0].status, 'quarantined');
  assert.equal(await count(db, `select count(*) n from source_policy_decisions`), 1);
});
