import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {decodeLunchAdmissionProofObservation as decode,ownerRevalidateStoredLunchAdmission as revalidate} from '../src/approved-manual-lunch-admission-proof.js';
const id=randomUUID,hash=x=>createHash('sha256').update(x).digest('hex');
let cases=0;async function test(name,fn){await fn();cases++;console.log('PASS '+name);}
const projection=id(),fingerprint=hash('synthetic actual-definition closure');
const row={schema:'custodial.full-lunch-admission-proof.v1',projectionId:projection,documentIdentity:hash('synthetic full doc identity'),validatorFingerprint:fingerprint,
 projectionDigest:hash('synthetic full stored projection'),documentDigest:hash('synthetic full stored doc'),validatedAt:new Date().toISOString(),validationTransactionId:'900719925474099999',scope:'FULL_STORED_VALIDATION_ONLY_NOT_CURRENT_AUTHORITY_OR_DEVICE_DELIVERY'};
await test('codec preserves complete observation and unsafe metadata integer as decimal text, never accepted/device authority',()=>{const before=JSON.stringify(row),out=decode(row,{projectionId:projection,validatorFingerprint:fingerprint});assert.equal(out.validationTransactionId,row.validationTransactionId);assert.equal(out.databaseAuthority,false);assert.equal(out.deviceDelivery,false);assert.equal(JSON.stringify(row),before);});
await test('wrong projection/validator/source digest, unknown fields and forged health labels refuse',()=>{for(const change of [r=>r.projectionId=id(),r=>r.validatorFingerprint=hash('changed guard'),r=>r.documentDigest='broken',r=>r.accepted=true,r=>r.health=true,r=>r.scope='PERSISTED',r=>r.validationTransactionId=9007199254740992,r=>r.validationTransactionId='1.0']){const r=structuredClone(row);change(r);assert.throws(()=>decode(r,{projectionId:projection,validatorFingerprint:fingerprint}));}});
await test('explicit owner query uses only fixed private single-projection full revalidation; no runtime/public fallback',async()=>{let captured;const out=await revalidate({projectionId:projection,ownerQuery:async(sql,args)=>{captured={sql,args};return {rows:[{proof:row}]};}});assert.equal(captured.sql,'select custodial_coverall.owner_revalidate_lunch_admission($1::uuid) as proof');assert.deepEqual(captured.args,[projection]);assert.equal(out.databaseAuthority,false);await assert.rejects(()=>revalidate({projectionId:projection,query:async()=>({rows:[{proof:row}]})}));});
await test('UNKNOWN owner query is retained as failure and never retried',async()=>{let called=0;await assert.rejects(()=>revalidate({projectionId:projection,ownerQuery:async()=>{called++;throw Error('synthetic UNKNOWN');}}));assert.equal(called,1);});
const sql=readFileSync(new URL('../proposals/approved-manual-lunch-admission-proof.sql',import.meta.url),'utf8');
const catalog=JSON.parse(readFileSync(new URL('../supabase/canonical/schema-fingerprint-input.json',import.meta.url),'utf8'));
// Keep the independently recorded pg_get_functiondef hashes. The removed
// October scratch directory is not part of a checkout. Require the complete
// retained SQL body and its predecessor guard, including the service-day fix.
const predecessors={
 static_weekly_v8_materialize_lunch_document:'b37945e14e5f804f4bbde542115bd017f8c7e64b909933658d8a23ec6979a9e9',
 static_weekly_manual_lunch_current_basis:'cc2c41c4270f002296fe710d3fc1f87cf18752303b8e9772c28c53e71aba9a7d',
 mz_enqueue_employee_lunch_coverage_pushes:'ffcbc000d66492d0d3ddf886b68803b1236630d6cd24051be3030756f6b2f694',
 custodial_native_target_source_at:'37f92acda48420c6c6a99142e9ef110b505d714a7a0ae4162ecdb17eafe9f61b',
 static_weekly_v27_notification_plan_at:'59ae64a1a55284bd5348e2ec7fb6cb607f39123d30cba7969ef9f75d17b2fcf1',
};
function retainedDefinition(name,original=name,schema='public'){
 const matches=catalog.functions.filter(f=>f.schema_name===schema&&f.function_name===name);
 assert.equal(matches.length,1,name);
 const body=matches[0].definition;
 const guards=sql.split('\n').filter(line=>line.startsWith('DO $')&&line.includes("pg_get_functiondef('public."+original+"("));
 assert.equal(guards.length,1,original);
 assert.ok(guards[0].includes("IS DISTINCT FROM '"+predecessors[original]+"'"),original);
 assert.ok(sql.includes(guards[0]+'\n'+body+';'),name);
 return body;
}
await test('original materializer matches the retained predecessor including actor, full validation and immutable store checks',()=>{
 const name='static_weekly_v8_materialize_lunch_document';
 const clone=retainedDefinition('original_v8_materialize_lunch_document',name,'custodial_coverall');
 const original=clone.replace('FUNCTION custodial_coverall.original_v8_materialize_lunch_document(','FUNCTION public.static_weekly_v8_materialize_lunch_document(');
 assert.equal(hash(original),predecessors[name]);
 assert.match(clone,/perform public.static_weekly_v8_assert_lunch_document\(p_projection_id,p_document\)/);
 assert.match(clone,/static_weekly_v3_manager_actor\(p_manager_id\)/);
 assert.match(clone,/immutable lunch publication conflicts/);
});
await test('public materializer wrapper certifies only after real original returns and exact stored projection/doc equality',()=>{const a=sql.indexOf('AS $admit$'),z=sql.indexOf('END $admit$',a),body=sql.slice(a,z);assert.ok(body.indexOf('result:=custodial_coverall.original_v8_materialize_lunch_document')<body.indexOf('INSERT INTO custodial_coverall.manual_lunch_admission_proofs'));assert.match(body,/document.document_json IS DISTINCT FROM p_document/);assert.match(body,/before_fingerprint IS DISTINCT FROM after_fingerprint/);assert.match(body,/RETURN result;/);assert.doesNotMatch(body,/set_config|current_setting\(/);});
await test('four consumers retain the five proof calls and the approved service-day expiry change only',()=>{
 const proof='custodial_coverall.require_lunch_admission_proof(';
 const old='public.static_weekly_v8_assert_lunch_document(';
 const serviceExpiry="expires:=((p_date+1)::timestamp+make_interval(hours=>public.get_setting_int('operational_day_start_hour',4))) at time zone 'America/Chicago';";
 const oldExpiry="expires:=(p_date+1)::timestamp at time zone 'America/Chicago';";
 let count=0;
 for(const name of Object.keys(predecessors).slice(1)){
  const current=retainedDefinition(name);
  const calls=current.split(proof).length-1;
  assert.equal(calls,name==='static_weekly_manual_lunch_current_basis'?2:1,name);
  count+=calls;
  let before=current.replaceAll(proof,old);
  if(name==='static_weekly_v27_notification_plan_at'){
   assert.equal(before.split(serviceExpiry).length,2);
   before=before.replace(serviceExpiry,oldExpiry);
  }
  assert.equal(hash(before),predecessors[name],name);
 }
 assert.equal(count,5);
});
await test('proof is private immutable append-only history keyed projection/document/current validator fingerprint',()=>{assert.match(sql,/PRIMARY KEY\(projection_id,document_identity,validator_fingerprint\)/);assert.match(sql,/manual_lunch_admission_immutable BEFORE UPDATE OR DELETE/);assert.match(sql,/document_digest=public.static_weekly_digest_jsonb\(full_document_json\)/);assert.match(sql,/projection_digest=public.static_weekly_digest_jsonb\(full_projection_json\)/);assert.doesNotMatch(sql,/ON CONFLICT[^;]*DO UPDATE|GRANT EXECUTE|CREATE ROLE|CREATE SCHEMA/);});
await test('lookup requires fresh complete definition fingerprint and actual full stored snapshots; missing proof never invokes fallback validation',()=>{const a=sql.indexOf('AS $require$'),z=sql.indexOf('END $require$',a),body=sql.slice(a,z);assert.match(body,/fingerprint:=custodial_coverall.lunch_validator_fingerprint\(\)/);assert.match(body,/proof.full_document_json IS DISTINCT FROM p_document/);assert.match(body,/proof.full_projection_json IS DISTINCT FROM to_jsonb\(projection\)/);assert.match(body,/Full lunch admission proof missing, stale/);assert.doesNotMatch(body,/v8_assert_lunch_document|owner_revalidate|set_config|current_setting|INSERT INTO/);});
await test('fingerprint binds all 14 full math guards, wrappers, immutable schema/constraints/triggers, actual crypto and server version',()=>{for(const part of ['static_weekly_manual_assert_native_lunch(uuid,jsonb,jsonb,uuid,date)','static_weekly_manual_assert_lunch_lineage(jsonb,jsonb,uuid,date)','static_weekly_capacity_accepted_slot(uuid,date,uuid)','static_weekly_manual_native_lunch_policy(jsonb)','pg_get_functiondef','prosecdef','pg_get_triggerdef','tgenabled','convalidated','server_version_num','pgcrypto','probin'])assert.ok(sql.includes(part));assert.match(sql,/Unsupported changed full-lunch guard call closure/);assert.match(sql,/Unsupported dynamic digest helper changed/);assert.match(sql,/Unsupported dynamic full-lunch guard/);});
await test('owner-only historical backfill always invokes real full validator on actual stored doc, no caller JSON/boolean/claimed PERSISTED',()=>{const a=sql.indexOf('AS $backfill$'),z=sql.indexOf('END $backfill$',a),body=sql.slice(a,z);assert.match(body,/current_user IS DISTINCT FROM session_user/);assert.match(body,/PERFORM public.static_weekly_v8_assert_lunch_document\(p_projection,document.document_json\)/);assert.ok(body.indexOf('PERFORM public.static_weekly_v8_assert_lunch_document')<body.indexOf('INSERT INTO custodial_coverall.manual_lunch_admission_proofs'));assert.match(body,/after_fingerprint IS DISTINCT FROM before_fingerprint/);assert.doesNotMatch(body,/p_document|validated\s*:=\s*true|PERSISTED/);});
await test('full validators remain unmodified and 40 second work budget is not increased',()=>{assert.doesNotMatch(sql,/CREATE OR REPLACE FUNCTION public\.(?:static_weekly_v8_assert_lunch_document|static_weekly_manual_assert_native_lunch|static_weekly_manual_assert_lunch_lineage)\(/);assert.match(sql,/statement_timeout='40s'/);assert.doesNotMatch(sql,/statement_timeout='(?:60|120|240)s'/);});
console.log(JSON.stringify({status:'PASS',cases,SQL:false,scope:'exact Source/observation-codec checks; no actual admission/backfill/runtime timing/device/provider/final audit/build/deploy'}));
