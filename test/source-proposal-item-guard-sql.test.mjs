import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Hermetic PGlite check of supabase/source_proposal_item_guard.sql: loads the
// installed function (source_governance_dedup_and_reactivation.sql, only the
// resolve function) on a minimal copy of the tables it touches, then the guard.
const installedSql=await readFile(new URL('../supabase/source_governance_dedup_and_reactivation.sql',import.meta.url),'utf8');
const guardSql=await readFile(new URL('../supabase/source_proposal_item_guard.sql',import.meta.url),'utf8');
const original=installedSql.slice(installedSql.indexOf('create or replace function mcp_resolve_source_proposal('),
 installedSql.indexOf('revoke execute on function mcp_resolve_source_proposal'));

const schema=`
create role terraveler_anon; create role terraveler_service;
create table source_endpoints(id bigint generated always as identity primary key,host_pattern text unique not null,
 match_type text not null,status text not null,trust_mode text);
create table source_proposals(id bigint generated always as identity primary key,target_url text,status text,
 endpoint_id bigint,collection_id bigint);
create table source_proposal_intents(id bigint generated always as identity primary key,proposal_id bigint);
create table source_policy_decisions(id bigint generated always as identity primary key,endpoint_id bigint,proposal_id bigint,
 decision_outcome text,trust_mode text,rights_class text,evidence_snapshot jsonb,policy_version text,verification_version text,
 carta_version text,decided_by_actor_type text,decided_by_actor_id bigint,reason text);
insert into source_endpoints(host_pattern,match_type,status,trust_mode) values
 ('archive.org','exact','active','item_verified'),('gutenberg.org','exact','active','link_only');
`;
async function database(withGuard){
 const db=new PGlite();
 await db.exec(schema);
 await db.exec(original);
 await db.exec("revoke execute on function mcp_resolve_source_proposal from public, terraveler_anon; grant execute on function mcp_resolve_source_proposal to terraveler_service;");
 if(withGuard)await db.exec(guardSql);
 return db;
}
async function proposal(db,url,endpoint){
 const r=await db.query("insert into source_proposals(target_url,status,endpoint_id) values($1,'submitted',$2) returning id",[url,endpoint]);
 const id=r.rows[0].id;await db.query('insert into source_proposal_intents(proposal_id) values($1)',[id]);return id;
}
async function resolve(db,id,decision,mode){
 return (await db.query("select mcp_resolve_source_proposal($1,$2,$3,'public_domain','because','human',1,'1.0') as r",[id,decision,mode])).rows[0].r;
}
const mode=async(db,host)=>(await db.query('select trust_mode from source_endpoints where host_pattern=$1',[host])).rows[0]?.trust_mode;
const decisions=async db=>(await db.query('select count(*)::int n from source_policy_decisions')).rows[0].n;

test('the original function widens an item_verified host (the bug the guard closes)',async()=>{
 const db=await database(false);try{
  const id=await proposal(db,'https://archive.org/details/some-item',1);
  assert.equal((await resolve(db,id,'approve','domain_trusted')).status,'approved');
  assert.equal(await mode(db,'archive.org'),'domain_trusted');
 }finally{await db.close();}
});

test('domain_trusted and collection_trusted on an item_verified endpoint are refused, with no writes',async()=>{
 const db=await database(true);try{
  for(const m of ['domain_trusted','collection_trusted']){
   const id=await proposal(db,'https://archive.org/details/some-item',1);
   const r=await resolve(db,id,'approve',m);
   assert.match(r.error,/item_verified/);assert.match(r.error,/Clear the item instead \(source_item_verifications\)/);
   assert.equal(await mode(db,'archive.org'),'item_verified');
   assert.equal((await db.query('select status from source_proposals where id=$1',[id])).rows[0].status,'submitted');
  }
  assert.equal(await decisions(db),0);
 }finally{await db.close();}
});

test('item_verified is sticky: the two-step narrow-then-widen sequence is refused at step one',async()=>{
 const db=await database(true);try{
  let id=await proposal(db,'https://archive.org/details/a',1);
  assert.match((await resolve(db,id,'approve','link_only')).error,/cannot change its trust mode/);
  assert.equal(await mode(db,'archive.org'),'item_verified');
  id=await proposal(db,'https://archive.org/details/b',1);
  assert.match((await resolve(db,id,'approve','domain_trusted')).error,/item_verified/);
  assert.equal(await mode(db,'archive.org'),'item_verified');
  assert.equal(await decisions(db),0);
 }finally{await db.close();}
});

test('suffix rows with a leading dot are matched',async()=>{
 const db=await database(true);try{
  await db.exec("insert into source_endpoints(host_pattern,match_type,status,trust_mode) values('.sfx.org','suffix','active','item_verified')");
  for(const url of ['https://x.sfx.org/a','https://sfx.org/a']){
   const id=await proposal(db,url,null);
   assert.match((await resolve(db,id,'approve','domain_trusted')).error,/item_verified/);
  }
 }finally{await db.close();}
});

test('hosts are normalised: trailing dot, userinfo, port, case',async()=>{
 const db=await database(true);try{
  for(const url of ['https://www.archive.org./a','https://u@archive.org/a','https://ARCHIVE.org:8443/a','archive.org/a']){
   const id=await proposal(db,url,null);
   assert.match((await resolve(db,id,'approve','domain_trusted')).error,/item_verified/,url);
  }
  assert.equal(await mode(db,'archive.org'),'item_verified');
 }finally{await db.close();}
});

test('a new host-level endpoint cannot widen trust over an item_verified host',async()=>{
 const db=await database(true);try{
  for(const url of ['https://www.archive.org/details/x','https://ia800000.us.archive.org/x']){
   const id=await proposal(db,url,null);
   assert.match((await resolve(db,id,'approve','domain_trusted')).error,/item_verified/);
  }
  assert.equal((await db.query("select count(*)::int n from source_endpoints")).rows[0].n,2);
  assert.equal(await decisions(db),0);
 }finally{await db.close();}
});

test('ordinary approvals and rejections behave as before',async()=>{
 const db=await database(true);try{
  // item_verified stays allowed on an item_verified endpoint
  let id=await proposal(db,'https://archive.org/details/a',1);
  assert.equal((await resolve(db,id,'approve','item_verified')).status,'approved');
  // existing non item_verified endpoint
  id=await proposal(db,'https://gutenberg.org/ebooks/1',2);
  assert.equal((await resolve(db,id,'approve','domain_trusted')).status,'approved');
  assert.equal(await mode(db,'gutenberg.org'),'domain_trusted');
  // brand-new unrelated host
  id=await proposal(db,'https://example.org/page',null);
  assert.equal((await resolve(db,id,'approve','collection_trusted')).status,'approved');
  assert.equal(await mode(db,'example.org'),'collection_trusted');
  // reject, including against an item_verified endpoint
  await db.exec("update source_endpoints set trust_mode='item_verified' where host_pattern='archive.org'");
  id=await proposal(db,'https://archive.org/details/c',1);
  assert.equal((await resolve(db,id,'reject',null)).status,'rejected');
  assert.equal(await mode(db,'archive.org'),'item_verified');
 }finally{await db.close();}
});

test('a proposal approval cannot narrow a domain_trusted host (the .wikisource.org incident)',async()=>{
 const db=await database(true);try{
  await db.exec("insert into source_endpoints(host_pattern,match_type,status,trust_mode) values('.wikisource.org','suffix','active','domain_trusted')");
  const ep=(await db.query("select id from source_endpoints where host_pattern='.wikisource.org'")).rows[0].id;
  for(const m of ['item_verified','link_only','collection_trusted']){
   const id=await proposal(db,'https://fr.wikisource.org/wiki/Some_page',ep);
   const r=await resolve(db,id,'approve',m);
   assert.match(r.error,/domain_trusted: this URL is already admitted/);
   assert.equal(await mode(db,'.wikisource.org'),'domain_trusted');
   assert.equal((await db.query('select status from source_proposals where id=$1',[id])).rows[0].status,'submitted');
  }
  assert.equal(await decisions(db),0);
  const id=await proposal(db,'https://fr.wikisource.org/wiki/Other',ep);
  assert.equal((await resolve(db,id,'approve','domain_trusted')).status,'approved');
  assert.equal(await mode(db,'.wikisource.org'),'domain_trusted');
 }finally{await db.close();}
});

test('the migration is re-runnable and keeps the original grants',async()=>{
 const db=await database(true);try{
  await db.exec(guardSql);
  const acl=(await db.query("select has_function_privilege('terraveler_service','mcp_resolve_source_proposal(bigint,text,text,text,text,text,bigint,text)','execute') s,has_function_privilege('terraveler_anon','mcp_resolve_source_proposal(bigint,text,text,text,text,text,bigint,text)','execute') a")).rows[0];
  assert.equal(acl.s,true);assert.equal(acl.a,false);
 }finally{await db.close();}
});
