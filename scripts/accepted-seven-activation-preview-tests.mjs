import assert from 'node:assert/strict';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';
import {ACCEPTED_SEVEN_DATA_DIGEST,ACCEPTED_SEVEN_SHA256} from '../src/accepted-seven-manual-week.js';
const id=n=>'12000000-0000-4000-8000-'+String(n).padStart(12,'0'),manager={manager_id:id(1),manager_display_name:'SYNTHETIC preview manager',read_only:false};
const original=()=>({schema:'custodial.approved-manual-coverall-activation-preview-basis.v2',managerId:id(1),packetId:id(2),expectedRevision:27,
 previewDigest:'a'.repeat(64),employmentRevisionVector:Array.from({length:14},()=>({synthetic:true})),currentPositions:22,additionalCapacityPositions:8,prospectivePositions:30,newEmployees:0});
const seven=()=>({...original(),operationKind:'ACCEPTED_SEVEN_UPDATE_REUSE_EXISTING_CAPACITY',manualDataDigest:ACCEPTED_SEVEN_DATA_DIGEST,
 acceptedArtifactSha256:ACCEPTED_SEVEN_SHA256,currentPositions:30,additionalCapacityPositions:0,
 serviceDate:'2027-01-04',windowEnd:'2027-01-10',previousPublishedThrough:'2027-01-03'});
// Model the database catalog response for the dated projection reader. These
// tests exercise preview policy only and do not install any database objects.
const datedReader='bb8360feaacb48c01b17ce031d6fa1ffb0873edd9f487d5eab5ac4a3ac9d97c0';
const readerQuery='static_weekly_manual_projection_view_basis(uuid,uuid)';
async function preview(basis,{readers=[datedReader],legacy}={}){
 const calls=[];
 const client={async query(sql,args){
  calls.push({sql,args});
  if(sql.includes('static_weekly_read_coverall_activation_basis'))return {rows:basis?[{result:structuredClone(basis)}]:[]};
  if(sql.includes('static_weekly_read_manual_activation_basis'))return {rows:legacy?[{result:structuredClone(legacy)}]:[]};
  if(sql.includes(readerQuery))return {rows:readers.map(reader=>({reader}))};
  return {rows:[]};
 },release(){calls.push({released:true});}};
 const cp=createStaticWeeklyControlPlane({database:{async connect(){return client;},async close(){}},shutdownCompiler:async()=>{}});
 try{return {value:await cp.previewApprovedManualActivation({manager,packetId:id(2),expectedRevision:27}),calls};}
 catch(error){
  assert.equal(calls.filter(c=>c.sql==='rollback').length,1);
  assert.ok(!calls.some(c=>c.sql==='commit'));
  throw error;
 }finally{
  await cp.close();
  assert.equal(calls.filter(c=>c.released).length,1);
  assert.ok(!calls.some(c=>c.sql?.includes('begin_coverall_activation')));
  assert.ok(!calls.some(c=>c.sql?.includes('static_weekly_bind_coverall_activation_request')));
 }
}
let checks=0;
function checkRead({value,calls},basis){
 assert.equal(value.schema,'custodial.approved-manual-activation-preview.v2');
 assert.equal(value.published,false);
 assert.equal(value.packetId,basis.packetId);
 assert.equal(value.currentPositions,basis.currentPositions);
 assert.equal(value.additionalCapacityPositions,basis.additionalCapacityPositions);
 assert.equal(calls.filter(c=>c.sql==='commit').length,1);
}
// Historical inputs can still explain an earlier outcome. Neither generation
// qualifies as a new approval of the standing seven-person week.
for(const basis of [original(),{...original(),schema:'custodial.approved-manual-activation-preview-basis.v1'}]){
 const old=basis.schema.endsWith('.v1');
 const result=old?await preview(null,{legacy:basis}):await preview(basis);
 checkRead(result,basis);
 const {value,calls}=result;
 assert.equal(value.status,'CURRENT_TYPED_EMPLOYMENT_PACKET_REQUIRED');
 assert.equal(value.activationEligible,false);
 assert.equal(value.originalPacketPreserved,true);
 assert.equal(calls.some(c=>c.sql?.includes(readerQuery)),false);
 assert.equal(calls.some(c=>c.sql?.includes('static_weekly_read_manual_activation_basis')),old);
 checks++;
}
for(const [through,projected] of [['2027-01-03','2027-01-10'],['2027-01-10','2027-01-10'],['2027-01-11','2027-01-17']]){
 const basis={...seven(),previousPublishedThrough:through};
 const result=await preview(basis),{value,calls}=result;
 checkRead(result,basis);
 assert.equal(value.status,'PREVIEW_ONLY');
 assert.equal(value.projectedThrough,projected);
 assert.equal(value.activationEligible,true);
 assert.equal(value.operationIdRequired,true);
 assert.equal(value.normalPatternSolverInvoked,false);
 assert.equal(calls.filter(c=>c.sql?.includes(readerQuery)).length,1);
 assert.equal(calls.some(c=>c.sql?.includes('static_weekly_read_manual_activation_basis')),false);
 checks++;
}
for(const readers of [[],['0'.repeat(64)],[datedReader,datedReader]]){
 await assert.rejects(preview(seven(),{readers}),e=>e.code==='static_manual_reminder_reader_required');checks++;
}
for(const change of [{windowEnd:'2027-01-11'},{serviceDate:'2027-02-29'},{previousPublishedThrough:null}]){
 await assert.rejects(preview({...seven(),...change}),e=>e.code==='static_manual_activation_coverage_mismatch');checks++;
}
for(const mutate of [b=>delete b.operationKind,b=>delete b.manualDataDigest,b=>delete b.acceptedArtifactSha256,
 b=>{b.operationKind='unknown';},b=>{b.manualDataDigest='0'.repeat(64);},b=>{b.acceptedArtifactSha256='0'.repeat(64);},
 b=>{b.currentPositions=22;b.additionalCapacityPositions=8;},b=>{b.additionalCapacityPositions=1;},
 b=>{b.prospectivePositions=38;},b=>{b.newEmployees=1;},b=>{b.expectedRevision=26;},b=>{b.packetId=id(3);},
 b=>{b.managerId=id(4);},b=>{b.employmentRevisionVector.pop();}]){
 const b=seven();mutate(b);await assert.rejects(()=>preview(b),e=>e.code==='static_manual_activation_basis_invalid');checks++;
}
for(const mutate of [b=>{b.operationKind='unknown';},b=>{b.currentPositions=30;b.additionalCapacityPositions=0;},b=>{b.manualDataDigest=ACCEPTED_SEVEN_DATA_DIGEST;}]){
 const b=original();mutate(b);await assert.rejects(()=>preview(b),e=>e.code==='static_manual_activation_basis_invalid');checks++;
}
console.log(JSON.stringify({status:'PASS_SOURCE_BOUND_ACTIVATION_PREVIEW_BRANCHES',checks,actualSQL:false,realAuthentication:false,
 scope:'Actual backend preview method with synthetic database responses; existing real actor/SQL gates remain required',buildInstallOrDevice:false}));
