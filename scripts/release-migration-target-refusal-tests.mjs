import assert from 'node:assert/strict';import fs from 'node:fs';import {join,resolve} from 'node:path';import {tmpdir} from 'node:os';import {createHash} from 'node:crypto';
import {productionForwardSourceManifest} from './production-forward-source.mjs';
import {runTargetCaptureStep,writeTargetCaptureRefusal,OCTOBER_RECOVERY_PREDECESSORS,OCTOBER_RECOVERY_SOURCE_SHA256,CURRENT_GRANT_SERIALIZATION_SOURCE_FILE,CURRENT_GRANT_SERIALIZATION_SOURCE_SHA256,CURRENT_GRANT_SERIALIZATION_PREDECESSORS,CURRENT_GRANT_SERIALIZATION_FORWARD_SHA256} from './release-migration-target-refusal.mjs';
const root=resolve(new URL('..',import.meta.url).pathname);let checks=0;const check=async(name,work)=>{await work();checks++;};
await check('exact fixed14 identities/hashes derive unchanged canonical57 Source',()=>{const bytes=fs.readFileSync(join(root,'supabase/migrations/20261002120000_october_dated_recovery_inventory_rebind.sql'));assert.equal(createHash('sha256').update(bytes).digest('hex'),OCTOBER_RECOVERY_SOURCE_SHA256);const rows=[...bytes.toString().matchAll(/\('([^']+)','([^']+)','([a-f0-9]{64})','([a-f0-9]{64})'\)/g)].map(m=>({kind:m[1],identity:m[2],captured_digest:m[3],live_digest:m[4]}));assert.deepEqual(OCTOBER_RECOVERY_PREDECESSORS,rows);assert.equal(rows.length,14);});
await check('exact six87 grant tuples derive unchanged canonical Source, including alias/order pins',()=>{
 const bytes=fs.readFileSync(join(root,'supabase/migrations',CURRENT_GRANT_SERIALIZATION_SOURCE_FILE));
 assert.equal(createHash('sha256').update(bytes).digest('hex'),CURRENT_GRANT_SERIALIZATION_SOURCE_SHA256);
 const block=bytes.toString().split('  for wanted in select * from (values')[1].split('  ) v(identity,old_reset_identity,expected_order,prior_sha256,current_sha256)')[0];
 const rows=[...block.matchAll(/\('([^']+)',\s*'([^']+)',(\d+),\s*'([a-f0-9]{64})',\s*'([a-f0-9]{64})'\)/g)].map(m=>({kind:'grant',identity:m[1],old_reset_identity:m[2],expected_order:Number(m[3]),captured_digest:m[4],live_digest:m[5]}));
 assert.deepEqual(CURRENT_GRANT_SERIALIZATION_PREDECESSORS,rows);assert.equal(rows.length,6);
 const current = productionForwardSourceManifest(root).migrations.find(row => row.canonical_file === CURRENT_GRANT_SERIALIZATION_SOURCE_FILE);
 assert.equal(current.canonical_sha256, CURRENT_GRANT_SERIALIZATION_SOURCE_SHA256);
 assert.equal(current.forward_sha256, CURRENT_GRANT_SERIALIZATION_FORWARD_SHA256);
 const forward = fs.readFileSync(join(root,current.forward_file));
 assert.equal(createHash('sha256').update(forward).digest('hex'),current.forward_sha256);
 const historical = JSON.parse(fs.readFileSync(join(root,'release/production-forward-source/grant-owner-closure-evidence.json')));
 const prior = historical.changes.find(row => row.file === CURRENT_GRANT_SERIALIZATION_SOURCE_FILE);
 assert.equal(prior.canonical_sha256,'8d8d60f1b10427f5c184488a9faa5e4f4bbb9ac2f11526ff921bb8c2eac70898');
});
function fixture({readFailure=false}={}){let aborted=false;const calls=[];return {calls,abort(){aborted=true;},async query(sql,args){calls.push({sql,args});if(sql==='rollback to savepoint custodial_target_migration_step'){aborted=false;return {rows:[]};}if(aborted)throw Error('25P02 no metadata read before rollback-to-savepoint');if(sql==='savepoint custodial_target_migration_step'||sql==='release savepoint custodial_target_migration_step'||sql.startsWith('set local search_path'))return {rows:[]};if(readFailure){aborted=true;throw Object.assign(Error('UNIT metadata denied'),{code:'42501'});}assert.ok(sql.startsWith('select '),'metadata SELECTs only');assert.ok(Array.isArray(args)&&OCTOBER_RECOVERY_PREDECESSORS.some(x=>args.includes(x.identity)),'fixed14 identities only');return {rows:[{UNIT:'captured metadata'}]};}};}
const migration={order:57,file:'20261002120000_october_dated_recovery_inventory_rebind.sql',sha256:OCTOBER_RECOVERY_SOURCE_SHA256};
await check('normal full/production step uses no savepoint or diagnostic SQL',async()=>{const db=fixture();let called=0;assert.equal(await runTargetCaptureStep({db,migration,targetCapture:false,run:async()=>{called++;return 'same-result';},onRefusal:()=>assert.fail()}),'same-result');assert.equal(called,1);assert.deepEqual(db.calls,[]);});
await check('successful capture step uses one savepoint and release only',async()=>{const db=fixture();assert.equal(await runTargetCaptureStep({db,migration,targetCapture:true,run:async()=>17,onRefusal:()=>assert.fail()}),17);assert.deepEqual(db.calls.map(x=>x.sql),['savepoint custodial_target_migration_step','release savepoint custodial_target_migration_step']);});
await check('actual57 P0001 abort is recovered only for fixed metadata then rethrown, never continued',async()=>{const db=fixture();let diagnostic,runCalls=0;const original=Object.assign(Error('October recovery captured predecessor changed: static_weekly_v8_read_lunch_segments(date)'),{code:'P0001'});await assert.rejects(runTargetCaptureStep({db,migration,targetCapture:true,run:async()=>{runCalls++;db.abort();throw original;},onRefusal:value=>{diagnostic=value;}}),e=>e===original);assert.equal(runCalls,1);assert.equal(db.calls[1].sql,'rollback to savepoint custodial_target_migration_step');assert.equal(diagnostic.predecessors.length,14);assert.equal(diagnostic.sqlstate,'P0001');assert.ok(!db.calls.some(x=>/commit|release savepoint/.test(x.sql)));assert.ok(diagnostic.predecessors.every((x,i)=>x.expected===OCTOBER_RECOVERY_PREDECESSORS[i]));});
await check('arbitrary private PG error text is absent from exported diagnostic',async()=>{const db=fixture();let diagnostic;const sentinel='UNIT_PRIVATE_BUSINESS_INPUT_MUST_NOT_EXPORT_20261021';const error=Object.assign(Error(sentinel),{code:'P0001'});await assert.rejects(runTargetCaptureStep({db,migration,targetCapture:true,run:async()=>{db.abort();throw error;},onRefusal:x=>diagnostic=x}),e=>e===error);assert.equal(diagnostic.reason_code,'TARGET_MIGRATION_SQL_REFUSAL');assert.equal(diagnostic.sqlstate,'P0001');assert.equal(Object.hasOwn(diagnostic,'reason'),false);assert.equal(JSON.stringify(diagnostic).includes(sentinel),false);assert.equal(error.message,sentinel,'original private failure remains unchanged');});
await check('denied metadata read rolls back the diagnostic abort and preserves original refusal',async()=>{const db=fixture({readFailure:true});let captured;const error=Object.assign(Error('original57'),{code:'P0001'});await assert.rejects(runTargetCaptureStep({db,migration,targetCapture:true,run:async()=>{db.abort();throw error;},onRefusal:x=>captured=x}),e=>e===error);assert.equal(captured.metadata_read_failed,true);assert.equal(captured.code,'42501');assert.equal(db.calls.filter(x=>x.sql==='rollback to savepoint custodial_target_migration_step').length,2);});
const migration87={order:87,file:CURRENT_GRANT_SERIALIZATION_SOURCE_FILE,sha256:CURRENT_GRANT_SERIALIZATION_SOURCE_SHA256};
function grantFixture({shadow=null}={}){let aborted=false;const calls=[];return {calls,abort(){aborted=true;},async query(sql,args){
 calls.push({sql,args});if(sql==='rollback to savepoint custodial_target_migration_step'){aborted=false;return {rows:[]};}
 assert.equal(aborted,false,'no metadata query in aborted transaction');
 if(sql==='savepoint custodial_target_migration_step'||sql.startsWith('set local search_path'))return {rows:[]};
 assert.ok(sql.startsWith('select '),'metadata SELECTs only');
 if(sql.includes('identity_oid,to_regprocedure($3)')){
  assert.equal(args.length,3);const expected=CURRENT_GRANT_SERIALIZATION_PREDECESSORS.find(x=>x.identity===args[1]);assert.ok(expected);
  assert.equal(args[0],expected.identity.startsWith('public.')?expected.identity:'public.'+expected.identity);assert.equal(args[2],expected.old_reset_identity);
  return {rows:[{public_oid:'4242',identity_oid:shadow==='identity'?'9999':'4242',old_reset_oid:shadow==='old_reset'?'9999':'4242',public_schema:shadow!=='namespace'}]};
 }
 if(sql.includes("to_regprocedure('public.custodial_release_authority_current_grant_definition(text)')")){assert.equal(args,undefined);assert.ok(sql.includes('md5(p.prosrc)'));return {rows:[{UNIT:'fixed serializer metadata'}]};}
 assert.ok(Array.isArray(args)&&args.length<=2&&CURRENT_GRANT_SERIALIZATION_PREDECESSORS.some(x=>args.includes(x.identity)||args.includes(x.identity.startsWith('public.')?x.identity:'public.'+x.identity)),'only exact six87 identities');
 assert.ok(!sql.includes('OCTOBER')&&!sql.includes('events_app_events')&&!sql.includes('device_auth_credentials'));
 return {rows:[{UNIT:'fixed six grant metadata'}]};
 }};}
await check('actual87 refusal selects six grants and bounded same-OID aliases, never old14 or operational data',async()=>{
 const db=grantFixture();let diagnostic;const error=Object.assign(Error('Current grant serialization captured predecessor changed: custodial_release_canary_authority_surface()'),{code:'P0001'});
 await assert.rejects(runTargetCaptureStep({db,migration:migration87,targetCapture:true,run:async()=>{db.abort();throw error;},onRefusal:x=>diagnostic=x}),e=>e===error);
 assert.equal(diagnostic.metadata_source_file,CURRENT_GRANT_SERIALIZATION_SOURCE_FILE);assert.equal(diagnostic.metadata_source_sha256,CURRENT_GRANT_SERIALIZATION_SOURCE_SHA256);
 assert.equal(diagnostic.predecessors.length,6);assert.ok(diagnostic.predecessors.every((x,i)=>x.expected===CURRENT_GRANT_SERIALIZATION_PREDECESSORS[i]&&x.captured_aliases.length===1));
 assert.equal(diagnostic.grant_serializer.length,1);assert.equal(diagnostic.reason_code,'TARGET_MIGRATION_SQL_REFUSAL');assert.equal(diagnostic.sqlstate,'P0001');assert.equal(Object.hasOwn(diagnostic,'reason'),false);
 const bindings=db.calls.filter(x=>x.sql.includes('identity_oid,to_regprocedure($3)'));assert.equal(bindings.length,6);
 const aliasReads=db.calls.filter(x=>x.sql.includes('case when position('));assert.equal(aliasReads.length,6);
 for(const c of aliasReads){assert.ok(c.sql.includes("where object_kind='grant'"));assert.ok(c.sql.includes('end=to_regprocedure($1)'));assert.ok(c.sql.includes('actual_definition_sha256'));assert.ok(c.args[0].startsWith('public.'));}
 const rawMetadata=db.calls.filter(x=>x.sql.includes('from pg_proc p where p.oid=to_regprocedure($1)')&&x.sql.includes('md5(p.prosrc)'));assert.equal(rawMetadata.length,6);assert.ok(rawMetadata.every(x=>x.args[0].startsWith('public.')));
 assert.equal(db.calls[1].sql,'rollback to savepoint custodial_target_migration_step');assert.ok(!db.calls.some(x=>/commit|release savepoint/.test(x.sql)));
});
await check('87 exact newly declared owner-profile SQL retains same six diagnostic scope',async()=>{
 assert.equal(createHash('sha256').update(fs.readFileSync(join(root,'release/production-forward-source',CURRENT_GRANT_SERIALIZATION_SOURCE_FILE))).digest('hex'),CURRENT_GRANT_SERIALIZATION_FORWARD_SHA256);
 const db=grantFixture();let diagnostic;const error=Object.assign(Error('UNIT exact87 profile refusal'),{code:'P0001'});
 await assert.rejects(runTargetCaptureStep({db,migration:{...migration87,sha256:CURRENT_GRANT_SERIALIZATION_FORWARD_SHA256},targetCapture:true,run:async()=>{db.abort();throw error;},onRefusal:x=>diagnostic=x}),e=>e===error);
 assert.equal(diagnostic.predecessors.length,6);assert.equal(diagnostic.migration.sha256,CURRENT_GRANT_SERIALIZATION_FORWARD_SHA256);assert.equal(diagnostic.metadata_source_sha256,CURRENT_GRANT_SERIALIZATION_SOURCE_SHA256);
});
for(const shadow of ['identity','old_reset','namespace'])await check('87 refuses shadow/nonpublic binding before current or alias metadata '+shadow,async()=>{
 const db=grantFixture({shadow});let diagnostic;const error=Object.assign(Error('UNIT original87 refusal'),{code:'P0001'});
 await assert.rejects(runTargetCaptureStep({db,migration:migration87,targetCapture:true,run:async()=>{db.abort();throw error;},onRefusal:x=>diagnostic=x}),e=>e===error);
 assert.equal(diagnostic.metadata_read_failed,true);assert.equal(diagnostic.code,'FIXED_PUBLIC_GRANT_IDENTITY_MISMATCH');
 assert.equal(db.calls.filter(x=>x.sql.startsWith('select ')).length,1);assert.ok(!db.calls.some(x=>x.sql.includes('case when position(')));
});
for(const key of ['order','sha256'])await check('changed87 canonical tuple cannot read diagnostic metadata '+key,async()=>{
 const db=grantFixture();let diagnostic;const changed={...migration87,[key]:key==='order'?88:'0'.repeat(64)},error=Object.assign(Error('UNIT original private refusal'),{code:'P0001'});
 await assert.rejects(runTargetCaptureStep({db,migration:changed,targetCapture:true,run:async()=>{db.abort();throw error;},onRefusal:x=>diagnostic=x}),e=>e===error);
 assert.equal(diagnostic.metadata_read_failed,true);assert.equal(diagnostic.code,'ERR_ASSERTION');assert.ok(!db.calls.some(x=>x.sql.startsWith('select ')));
});
await check('normal full87 invokes no diagnostic/savepoint SQL',async()=>{const db=grantFixture();assert.equal(await runTargetCaptureStep({db,migration:migration87,targetCapture:false,run:async()=>23,onRefusal:()=>assert.fail()}),23);assert.deepEqual(db.calls,[]);});
await check('87 arbitrary PG error message still never exported',async()=>{const db=grantFixture();let diagnostic;const sentinel='UNIT87_PRIVATE_DATA_MUST_REMAIN_IN_ORIGINAL_EXCEPTION';const error=Object.assign(Error(sentinel),{code:'P0001'});await assert.rejects(runTargetCaptureStep({db,migration:migration87,targetCapture:true,run:async()=>{db.abort();throw error;},onRefusal:x=>diagnostic=x}),e=>e===error);assert.ok(!JSON.stringify(diagnostic).includes(sentinel));assert.equal(error.message,sentinel);});
const digestStep = {order:179, file:'20261110061622_custodial_activation_digest_callsite_retention.sql',
 sha256:'88e26d3b6c9a11b54c9482880beb282d3af5aa82353ba1dd2115f539fcdab745'};
const digestCaller = 'public.static_weekly_manual_store_initial_baseline(uuid,text,jsonb)';
const digestHelper = 'public.static_weekly_digest_jsonb(jsonb)';
async function observeDigestRefusal(message, code='P0001', migration=digestStep) {
 const db=fixture(), original=Object.assign(Error(message),{code});
 let receipt;
 await assert.rejects(runTargetCaptureStep({db,migration,targetCapture:true,
  run:async()=>{db.abort();throw original;},onRefusal:value=>{receipt=value;}}),e=>e===original);
 assert.equal(db.calls[1].sql,'rollback to savepoint custodial_target_migration_step');
 assert.ok(!db.calls.some(call=>/^(select|with|commit)/i.test(call.sql)));
 assert.equal(receipt.predecessors,undefined);
 return receipt;
}
for (const [message,guard,identity] of [
 ['Exact existing pgcrypto binding differs','Exact existing pgcrypto binding differs'],
 ['Exact digest caller metadata differs: '+digestCaller,'Exact digest caller metadata differs: %',digestCaller],
 ['Exact unchanged digest helper differs: '+digestHelper,'Exact unchanged digest helper differs: %',digestHelper],
 ['Exact unchanged digest helper differs: '+digestCaller,null],
 ['Exact digest caller metadata differs: '+digestCaller+' PRIVATE_SENTINEL',null],
 ['The admitted manual policy/configuration changed',null],
 ['PRIVATE_SENTINEL',null],
]) await check('179 classifies only its own guard and source identity',async()=>{
 const receipt=await observeDigestRefusal(message);
 assert.equal(receipt.failed_guard,guard);assert.equal(receipt.source_identity,identity);
 assert.equal(receipt.metadata_source_sha256,digestStep.sha256);assert.ok(!JSON.stringify(receipt).includes('PRIVATE_SENTINEL'));
});
await check('179 requires matching SQLSTATE',async()=>{
 assert.equal((await observeDigestRefusal('Exact existing pgcrypto binding differs','42501')).failed_guard,null);
});
for (const changed of [{order:180},{sha256:'a'.repeat(64)},{forward_source:{}}]) {
 await check('179 refuses an unrecognized migration tuple',async()=>{
  const receipt=await observeDigestRefusal('PRIVATE_SENTINEL','P0001',{...digestStep,...changed});
  assert.equal(receipt.metadata_read_failed,true);assert.equal(receipt.failed_guard,undefined);
 });
}
const work=fs.mkdtempSync(join(tmpdir(),'UNIT-target-refusal-'));try{
 const receipt={scope:'target_preparation_failure',committed:false,rollback_verified:true,production_authorized:false,candidate_migration_admission:false,runtime_admission:false,full_rehearsal_attestation:false};
 await check('refusal metadata publication is exclusive0600, no success-admission shape',()=>{const path=join(work,'refusal.json');writeTargetCaptureRefusal(path,receipt);assert.equal(fs.statSync(path).mode&0o777,0o600);assert.deepEqual(JSON.parse(fs.readFileSync(path)),receipt);assert.throws(()=>writeTargetCaptureRefusal(path,receipt));});
 for(const key of ['committed','production_authorized','candidate_migration_admission','runtime_admission','full_rehearsal_attestation'])await check('refusal rejects '+key+' admission',()=>assert.throws(()=>writeTargetCaptureRefusal(join(work,key),{...receipt,[key]:true})));
 await check('unverified whole rollback cannot publish refusal metadata',()=>assert.throws(()=>writeTargetCaptureRefusal(join(work,'bad'),{...receipt,rollback_verified:false})));
 const app=fs.readFileSync(join(root,'scripts/apply-release-migration-plan.mjs'),'utf8'),workflow=fs.readFileSync(join(root,'.github/workflows/production-backup-migration-rehearsal.yml'),'utf8');
 await check('caller publishes separate refusal only after whole rollback and exact source readback',()=>{
   const branch = app.indexOf('if (targetCapture && captureContext.locked_source) {');
   const rollback = app.lastIndexOf('await db.query("rollback");',branch);
   assert.ok(rollback > app.indexOf('if (!transactionStarted) throw error;'));
   assert.equal(app.slice(rollback,branch).trim(),'await db.query("rollback");');
   const end = app.indexOf('writeTargetCaptureRefusal(',branch);
   assert.ok(end > branch);
   const block = app.slice(branch,end);
   let cursor = 0;
   for (const statement of [
     "await db.query('begin isolation level repeatable read read only')",
     'captureCatalogFromSnapshot(db)', 'from supabase_migrations.schema_migrations order by version',
     'fingerprintSchemaCatalog(sourceCatalog).fingerprint===original.fingerprint',
     'stableJson(catalogCounts(sourceCatalog))===stableJson(original.counts)',
     'stableJson(sourceLedger.rows)===stableJson(original.ledger)', "await db.query('rollback')",
     'if(!preserved)throw', 'if(captureContext.refusal)',
   ]) {
     const next = block.indexOf(statement,cursor);
     assert.notEqual(next,-1,statement);
     cursor = next + statement.length;
   }
   assert.ok(workflow.includes('${{ runner.temp }}/production-migration-target-capture-refusal.json'));
 });
}finally{fs.rmSync(work,{recursive:true,force:true});}
console.log(JSON.stringify({status:'PASS_SOURCE_RECORDING_CLIENT_ONLY',checks,actual_SQL:false,genuine_metadata_observed:false,production:false}));
