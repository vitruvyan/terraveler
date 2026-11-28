import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {PGlite} from '@electric-sql/pglite';
// archive.org is approved as item_verified: the host proves nothing, each item
// must. The research read refused every archive.org chunk (18,361 rows) because
// nothing recorded which items had proved themselves. These tests pin the
// record (source_item_verifications) and the read that consults it.
const names=['editorial_workflow','editorial_team','editorial_agent_binding','editorial_pipeline','editorial_chat','editorial_specialists','editorial_agent_specialties','editorial_mcp_plans','editorial_preparation','editorial_mcp_corpus','editorial_plan_dispatch','editorial_dossier_sources','editorial_textual_newsroom','editorial_task_retry','editorial_graph_revisions','editorial_waypoints','editorial_commons_images','editorial_iconography','editorial_image_text_editor','editorial_research_relevance','editorial_writer_context_bounds','editorial_research_primary_weight','source_item_verifications','editorial_research_item_verified'];
const migrations=await Promise.all(names.map(n=>readFile(new URL(`../supabase/${n}.sql`,import.meta.url),'utf8')));
const identifierCases=JSON.parse(await readFile(new URL('./fixtures/archive-identifier-cases.json',import.meta.url),'utf8')).cases;
const scalar=async(db,sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const ARCHIVE='https://archive.org/details/reportsondiscove00markrich';

async function setup({policyRights='mixed',strategies=['archive_org_metadata']}={}){
 const db=new PGlite();
 await db.exec(`create role terraveler_service;create role anon;create role authenticated;create role terraveler_editorial_worker;create role terraveler_evaluator;
 create table submissions(id bigint primary key,status text,payload jsonb,target_voyage text);
 create table rag_docs(id bigint primary key,voyage_slug text,type text,title text,content text,source_url text,license text,work_id text,chunk_index integer);
 create table source_endpoints(id bigint primary key,host_pattern text,match_type text,status text,trust_mode text);
 create table source_policy_decisions(id bigint primary key,endpoint_id bigint,decision_outcome text,trust_mode text,rights_class text,timestamp timestamptz);
 create table source_access_rules(id bigint generated always as identity primary key,endpoint_id bigint,collection_id bigint,verification_strategy text not null,allowed_hosts text[]);
 create or replace function source_governance_is_append_only() returns trigger language plpgsql as $f$
 begin raise exception 'source governance audit/policy table is append-only: % refused.', tg_op; end $f$;
 alter default privileges in schema public grant all on tables to anon,authenticated,terraveler_editorial_worker;
 -- As on the live database: the data service gets arwd on new tables, rU on new sequences.
 alter default privileges in schema public grant select,insert,update,delete on tables to terraveler_service;
 alter default privileges in schema public grant select,usage on sequences to terraveler_service;
 alter default privileges in schema public grant execute on functions to anon,authenticated,terraveler_editorial_worker;
 insert into submissions values(79,'approved','{}','magellan-1519');
 insert into source_endpoints values(1,'www.gutenberg.org','exact','active','domain_trusted'),(2,'.wikipedia.org','suffix','active','domain_trusted'),(3,'archive.org','exact','active','item_verified');
 insert into source_policy_decisions values(1,1,'approve','domain_trusted','public_domain',now()),(2,2,'approve','domain_trusted','creative_commons',now()),(3,3,'approve','item_verified','${policyRights}',now());`);
 for(const s of strategies)await db.query("insert into source_access_rules(endpoint_id,verification_strategy,allowed_hosts) values(3,$1,'{archive.org}')",[s]);
 const rows=[];let id=1;
 for(let i=0;i<20;i++)rows.push([id++,'Pigafetta — First Voyage','https://www.gutenberg.org/ebooks/42884','Public domain','pigafetta',i]);
 for(const w of ['Elcano','Lapulapu'])for(let i=0;i<3;i++)rows.push([id++,'Wikipedia — '+w,'https://en.wikipedia.org/wiki/'+w,'CC BY-SA 4.0','wiki-'+w,i]);
 for(let i=0;i<6;i++)rows.push([id++,'Reports on the Discovery of Peru',ARCHIVE,'Public domain','markham',i]);
 for(let i=0;i<4;i++)rows.push([id++,'Another archive item','https://archive.org/details/someotheritem','Public domain','other',i]);
 for(const [i,title,url,license,work,chunk] of rows)
  await db.query("insert into rag_docs values($1,'magellan-1519','text',$2,$3,$4,$5,$6,$7)",[i,title,`${work} chunk ${chunk}: `+'x'.repeat(700),url,license,work,chunk]);
 for(const sql of migrations)await db.exec(sql);
 await scalar(db,"select editorial_attach(79,'magellan-1519','Magellan','Research')");
 for(const [key,role,specialty] of [['planner','coordinator',null],['reviewer','reviewer','factcheck'],['copyeditor','reviewer','copyedit'],['historian','research','history'],['ethno','research','ethnohistory'],['itin','research','itinerary'],['writer','writer','diary'],['editorialist','writer','editorial']]){
  const v=await scalar(db,'select desk_save_editorial_specialist_agent($1,$1,$2,$3,$4,true,0,$5,$6)',[key,role,'offline','instructions','agent-request-'+key+'-0001',specialty]);assert.ok(!v.error,JSON.stringify(v));
 }
 return db;
}
const defaultCode=(verdict,actor)=>verdict==='rejected'?(actor==='human'?'human_revoked':'published_after_cutoff'):
 verdict==='needs_human_review'?'life_plus_70_unverified':actor==='human'?'human_cleared':'accepted_publication_year';
const verify=(db,ident,verdict,{actor='system',code,basis,evidence}={})=>db.query(`insert into source_item_verifications
 (verification_strategy,item_identifier,verdict,reason_code,reason,rights_basis,verifier_version,decided_by_actor_type,decided_by,metadata_url,evidence_snapshot)
 values('archive_org_metadata',$1,$2,$3,'fixture',$4,'archive-item-verify/1',$5,$6,'https://archive.org/metadata/'||$1,$7)`,
 [ident,verdict,code??defaultCode(verdict,actor),
  basis!==undefined?basis:['public_domain','creative_commons'].includes(verdict)?(actor==='human'?'human_clearance':'us_publication_year'):null,
  actor,actor==='human'?'editor':'cli',evidence??{metadata:{date:'1872'}}]);
const lastId=db=>scalar(db,'select max(id)::int from source_item_verifications');
const clear=(db,ident,heldId)=>verify(db,ident,'public_domain',{actor:'human',evidence:{clears_verification_id:heldId}});
const admitted=db=>scalar(db,"select (source_item_verification_for('archive_org_metadata','reportsondiscove00markrich')).id");

async function claimResearch(db){
 const wiki='https://en.wikipedia.org/wiki/Magellan';
 const r=await scalar(db,'select editorial_record_mcp_consultation($1,$2,$3)',['get_wikipedia_outline',{url:wiki},JSON.stringify({kind:'wikipedia-orientation',purpose:'planning-only',requested_url:wiki,revision_id:1,sections:[{index:'1',title:'Voyage'}],text:'Orientation',text_truncated:false,sections_truncated:false,external_links_truncated:false})]);
 const item=(id,specialty,depends_on,question=id)=>({id,specialty,question,deliverable:'artifact',depends_on,source_receipt_ids:[]});
 const research=[item('hist','history',[],'Who commanded the fleet?'),item('ethno','ethnohistory',[],'Which peoples met the fleet?'),item('itin','itinerary',[],'Where did the fleet anchor?')];
 const ids=research.map(x=>x.id);
 const writing=w=>[item(w,w,ids),item(w+'-copyedit','copyedit',[w]),item(w+'-factcheck','factcheck',[w])];
 const plan={orientation_receipt_id:r.id,gaps:[],work_items:[...research,...writing('diary'),...writing('editorial')]};
 const p=await scalar(db,'select editorial_record_preparation($1,$2,$3,$4,$5,$6,$7,$8,$9)',[1,0,'prepared-request-00001',null,wiki,plan,1,2,{verdict:'adequate-for-next-stage',issues:[]}]);
 await db.exec('set role terraveler_service');
 await scalar(db,'select editorial_dispatch_plan(1,$1,$2)',[p.plan_id,'item-verified-dispatch-01']);
 return scalar(db,"select editorial_claim('worker',array['research'],120)");
}
const read=(db,task)=>scalar(db,'select editorial_read_mcp_corpus($1,$2,$3)',[task.id,task.attempt,'worker']);
const archiveRefs=r=>r.sources.filter(s=>s.url.includes('archive.org'));

test('an item_verified chunk stays out until its item is verified',async()=>{const db=await setup();try{
 const task=await claimResearch(db);
 const r=await read(db,task);
 assert.equal(archiveRefs(r).length,0);
 assert.ok(r.sources.length>=6,'domain_trusted hosts unchanged');
 }finally{await db.close();}});

test('a verified item is admitted, and the receipt says which verification admitted it',async()=>{const db=await setup();try{
 await verify(db,'reportsondiscove00markrich','public_domain');
 const vid=await scalar(db,'select max(id)::int from source_item_verifications');
 const task=await claimResearch(db);
 const r=await read(db,task);
 const refs=archiveRefs(r);
 assert.ok(refs.length>=1,'the verified item reaches research');
 assert.ok(refs.every(s=>s.url===ARCHIVE),'only the verified item, not its neighbour on the same host');
 for(const s of refs)assert.deepEqual(s.governance,{endpoint_id:3,policy_decision_id:3,rights_class:'public_domain',trust_mode:'item_verified',
  item_identifier:'reportsondiscove00markrich',item_verification_id:vid,verifier_version:'archive-item-verify/1'});
 assert.ok(refs.length<=8,'the per-work cap still applies');
 }finally{await db.close();}});

test('a later machine refusal withdraws; a human revocation is permanent',async()=>{const db=await setup();try{
 await verify(db,'reportsondiscove00markrich','public_domain');
 await verify(db,'reportsondiscove00markrich','rejected');
 assert.equal(await scalar(db,"select (source_item_verification_for('archive_org_metadata','reportsondiscove00markrich')).id"),null);
 await verify(db,'reportsondiscove00markrich','public_domain');
 assert.notEqual(await scalar(db,"select (source_item_verification_for('archive_org_metadata','reportsondiscove00markrich')).id"),null,'re-verification re-admits a machine refusal');
 await verify(db,'reportsondiscove00markrich','rejected',{actor:'human'});
 await verify(db,'reportsondiscove00markrich','public_domain');
 assert.equal(await scalar(db,"select (source_item_verification_for('archive_org_metadata','reportsondiscove00markrich')).id"),null,'the machine cannot re-admit what an editor revoked');
 const task=await claimResearch(db);
 assert.equal(archiveRefs(await read(db,task)).length,0);
 }finally{await db.close();}});

test('a hold is not admitted until a human clears that exact hold',async()=>{const db=await setup();try{
 await verify(db,'reportsondiscove00markrich','needs_human_review');
 const held=await lastId(db);
 assert.equal(await admitted(db),null,'a hold admits nothing');
 await assert.rejects(clear(db,'someotheritem',held),/held machine verification of the same item/);
 await verify(db,'someotheritem','public_domain');
 await assert.rejects(clear(db,'someotheritem',await lastId(db)),/held machine verification/,'only a hold can be cleared');
 await clear(db,'reportsondiscove00markrich',held);
 const clearance=await lastId(db);
 assert.equal(await admitted(db),clearance,'the clearance admits');
 let task=await claimResearch(db);
 const refs=archiveRefs(await read(db,task)).filter(s=>s.url===ARCHIVE);
 assert.ok(refs.length>=1);
 assert.equal(refs[0].governance.item_verification_id,clearance);
 assert.equal(refs[0].governance.rights_class,'public_domain');
 await db.exec('reset role');
 await verify(db,'reportsondiscove00markrich','needs_human_review');
 assert.equal(await admitted(db),null,'a new hold needs a new clearance');
 await clear(db,'reportsondiscove00markrich',await lastId(db));
 assert.notEqual(await admitted(db),null);
 await verify(db,'reportsondiscove00markrich','rejected',{actor:'human'});
 assert.equal(await admitted(db),null,'a revocation outranks a clearance');
 // A human cannot accept outright: a public_domain human row must be a clearance.
 await assert.rejects(verify(db,'x3','public_domain',{actor:'human',evidence:{}}),/check constraint|held machine verification/);
 await assert.rejects(verify(db,'x3','public_domain',{actor:'human',code:'accepted_publication_year',basis:'us_publication_year'}),/check constraint/);
 await assert.rejects(verify(db,'x3','public_domain',{actor:'system',code:'human_cleared',basis:'human_clearance',evidence:{clears_verification_id:1,metadata:{}}}),/check constraint|held machine verification/);
 }finally{await db.close();}});

test('governance around the item still binds: policy, strategy ambiguity, licence label',async()=>{
 for(const [opts,mutate,why] of [
  [{},db=>db.exec("insert into source_policy_decisions values(4,3,'reject',null,'unknown',now()+interval '1 second')"),'endpoint policy revoked'],
  [{},db=>db.exec("update source_endpoints set status='quarantined' where id=3"),'endpoint quarantined'],
  [{policyRights:'in_copyright'},()=>{},'policy rights class not open'],
  [{strategies:['archive_org_metadata','pares_description']},()=>{},'two strategies on one endpoint'],
  [{strategies:[]},()=>{},'no strategy'],
  [{},db=>db.exec("update rag_docs set license='CC BY-SA 4.0' where source_url like '%archive.org%'"),'verdict and licence label disagree'],
 ]){
  const db=await setup(opts);try{
   await verify(db,'reportsondiscove00markrich','public_domain');
   await mutate(db);
   const task=await claimResearch(db);
   assert.equal(archiveRefs(await read(db,task)).length,0,why);
  }finally{await db.close();}
 }
});

test('the verification record is append-only, hashed by the database, and closed to the public',async()=>{const db=await setup();try{
 await verify(db,'reportsondiscove00markrich','public_domain');
 const row=(await db.query('select evidence_sha256,encode(sha256(convert_to(evidence_snapshot::text,\'UTF8\')),\'hex\') as expect from source_item_verifications')).rows[0];
 assert.equal(row.evidence_sha256,row.expect);
 await assert.rejects(db.query("update source_item_verifications set verdict='rejected'"),/append-only/);
 await assert.rejects(db.query('delete from source_item_verifications'),/append-only/);
 await assert.rejects(db.query('truncate source_item_verifications'),/append-only/);
 // No one accepts by hand; an acceptance carries metadata; the URL is the item's own.
 await assert.rejects(verify(db,'x1','public_domain',{actor:'human'}),/check constraint|held machine verification/);
 await assert.rejects(db.query(`insert into source_item_verifications(verification_strategy,item_identifier,verdict,reason_code,reason,rights_basis,verifier_version,decided_by_actor_type,decided_by,metadata_url,evidence_snapshot)
  values('archive_org_metadata','x1','public_domain','accepted_publication_year','r','us_publication_year','v','system','cli','https://archive.org/metadata/x1','{}')`),/check constraint/);
 await assert.rejects(db.query(`insert into source_item_verifications(verification_strategy,item_identifier,verdict,reason_code,reason,rights_basis,verifier_version,decided_by_actor_type,decided_by,metadata_url,evidence_snapshot)
  values('archive_org_metadata','x1','rejected','no_publication_date','r',null,'v','system','cli','https://evil.example/x1','{}')`),/check constraint/);
 await assert.rejects(verify(db,'../x','rejected'),/check constraint/);
 for(const role of ['anon','authenticated','terraveler_editorial_worker']){
  await db.exec(`set role ${role}`);
  await assert.rejects(db.query('select * from source_item_verifications'),/permission denied/);
  await db.exec('reset role');
 }
 await db.exec('set role terraveler_service');
 assert.equal(await scalar(db,'select count(*)::int from source_item_verifications'),1,'the data service reads');
 await assert.rejects(verify(db,'x2','rejected'),/permission denied/,'despite default privileges, it does not append');
 await assert.rejects(db.query("update source_item_verifications set reason='x'"),/permission denied/);
 await assert.rejects(db.query("select nextval('source_item_verifications_id_seq')"),/permission denied/);
 await db.exec('reset role');
 }finally{await db.close();}});

test('the SQL identifier twin agrees with the Python one',async()=>{const db=await setup();try{
 for(const [url,expected] of identifierCases)
  assert.equal(await scalar(db,"select source_item_identifier('archive_org_metadata',$1)",[url]),expected,url);
 assert.equal(await scalar(db,"select source_item_identifier('pares_description',$1)",[ARCHIVE]),null);
 }finally{await db.close();}});

// The research handler, then the writer: a cited archive.org reference must
// survive the worker's own policy check and the database's downstream re-check,
// and a revocation between research and writing must stop the writer.
const root=fileURLToPath(new URL('../',import.meta.url));
const python=String.raw`import io,json,sys
from orchestration.editorial_handlers import research
from orchestration.editorial_mcp_corpus import retrieve_mcp_sources
from orchestration.editorial_gateway import GatewayConfig
v=json.load(sys.stdin); t=v['task']; config=GatewayConfig('http://offline-limen:8080','fixture','editorial')
def generate(task,cfg):
    ids=[s['id'] for s in task['input']['retrieved_sources']]
    c={'findings':[{'text':'Finding %d.' % n,'source_ids':[sid],'quotes':[]} for n,sid in enumerate(ids)],'uncertainties':[]}
    if task['input']['work_item']['specialty']=='itinerary':
        c['waypoints']=[{'id':'cebu','sequence':1,'place_historical':'Cebu','place_modern':None,'latitude':10.3,'longitude':123.9,
          'arrival_date':'1521-04','departure_date':None,'date_note':None,'coordinate_note':None,'uncertainty':'Approximate.',
          'event':'The fleet anchored.','source_ids':[ids[0]],'confidence':'approximate'}]
    return {'candidate':c}
def retrieve(task):
    def transport(req,timeout):
        return io.BytesIO(json.dumps({'jsonrpc':'2.0','id':1,'result':{'structuredContent':v['receipt']}}).encode())
    return retrieve_mcp_sources(task,env={'EDITORIAL_MCP_URL':'https://fixture.invalid/api/mcp','EDITORIAL_MCP_CORPUS_KEY':'x'*40},open_request=transport)
json.dump(research(t,config,retrieve=retrieve,generator=generate),sys.stdout)
`;
function handler(task,receipt){const r=spawnSync('python3',['-c',python],{cwd:root,input:JSON.stringify({task,receipt}),encoding:'utf8',timeout:10000});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);}
async function researchAll(db){
 let task=await claimResearch(db);let cited=0;
 for(let n=0;n<3;n++){
  if(n)task=await scalar(db,"select editorial_claim('worker',array['research'],120)");
  const receipt=await read(db,task);
  const result=handler(task,receipt);
  cited+=result.references.filter(r=>r.url.includes('archive.org')).length;
  await scalar(db,'select editorial_complete($1,$2,$3,$4)',[task.id,task.lease_token,result,{}]);
 }
 return cited;
}

test('a cited verified item reaches the writer',async()=>{const db=await setup();try{
 await db.exec('reset role');await verify(db,'reportsondiscove00markrich','public_domain');
 assert.ok(await researchAll(db)>=1,'research cited the archive.org item');
 const writer=await scalar(db,"select editorial_claim('worker',array['writer'],120)");
 assert.ok(writer?.id,'the writer is claimable');
 assert.ok(writer.input.research_result.references.some(r=>r.governance?.item_identifier==='reportsondiscove00markrich'));
 }finally{await db.close();}});

test('a revocation between research and writing stops the writer',async()=>{const db=await setup();try{
 await verify(db,'reportsondiscove00markrich','public_domain');
 assert.ok(await researchAll(db)>=1);
 await db.exec('reset role');
 await verify(db,'reportsondiscove00markrich','rejected',{actor:'human'});
 await db.exec('set role terraveler_service');
 await assert.rejects(scalar(db,"select editorial_claim('worker',array['writer'],120)"),/source policy changed or receipt invalid/);
 }finally{await db.close();}});
