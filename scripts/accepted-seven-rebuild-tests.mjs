import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {canonicalAuthorityInput,postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';
import {readApprovedManualWeek} from './fixtures/historical-manual-week.mjs';
import {readAcceptedSevenManualWeek} from '../src/accepted-seven-manual-week.js';
import {prepareApprovedManualSourceDraft} from '../src/approved-manual-source-draft.js';
import {withApprovedManualFixtureCapacities} from './fixtures/approved-manual-capacity-source.mjs';
import {acceptedSevenOnCallLunchAuthority} from '../src/accepted-seven-on-call-lunch.js';
import {withAcceptedSevenTetonReminder} from '../src/accepted-seven-teton-reminder.js';
const uid=n=>'77000000-0000-4000-b000-'+String(n).padStart(12,'0');
const plus=(date,n)=>new Date(Date.parse(date+'T12:00Z')+86400000*n).toISOString().slice(0,10);
const old=readApprovedManualWeek(),week=readAcceptedSevenManualWeek(old);
const bytes=readFileSync(new URL('../'+week.referenceBindings.reference.path,import.meta.url));
const draft=prepareApprovedManualSourceDraft({week,referenceBytes:bytes});
const people=week.referenceBindings.people;
const original=withApprovedManualFixtureCapacities(draft.sourceDraft);
const departed=old.referenceBindings.people.find(p=>!people.some(e=>e.employeeId===p.employeeId));
const slot=original.slots.find(s=>s.id===departed.slotId);
slot.incumbencies=[];original.version.vacantSlotIds=[...new Set([...original.version.vacantSlotIds,slot.id])].sort();
Object.assign(original.version.manualGroupRatingAuthority,{acceptedCandidateSha256:week.acceptedStaticPattern.artifactSha256,
 acceptedManualDataDigest:week.dataDigest,acceptedSevenOnCallLunch:acceptedSevenOnCallLunchAuthority()});
original.version=withAcceptedSevenTetonReminder({week,version:original.version});
Object.assign(original.version,{id:uid(1),publicationId:uid(2),status:'published',effectiveStart:'2026-12-28'});
const config={...draft.ownerConfig,effectiveDate:original.version.effectiveStart};
const sourceFor=(date='2027-01-04')=>canonicalAuthorityInput(original.version,original.slots,[],original.proximity,date);
function employment(serviceDate){
 const employees=['XAVIER','JADA'].map((key,i)=>{
  const employeeId=config.slots[key].personId,managerId=uid(4);
  return {employeeId,employmentRevision:1,acceptedByManagerId:managerId,command:{schema:'custodial.employment-admission-command.v1',employeeId,
   requestId:uid(50+i),managerId,expectedAuthorityRevision:42,expectedEmploymentRevision:0,
   fact:{effectiveFrom:'2026-12-28',state:'ACTIVE_FOR_APPROVED_SCHEDULE',firstServiceDate:null,
    approvedLunch:i?null:{start:'12:30',end:'13:30'},ownerEvidenceSha256:'9'.repeat(64)}}};
 });
 return {schema:'custodial.employment-admission-read.v1',serviceDate,authorityRevision:42,employees};
}
function basis(){
 const participants=[],employmentByDate=[],ids=new Map(people.map(p=>[p.approvedName,p.employeeId]));
 for(let i=0;i<7;i++){
  const serviceDate=plus('2027-01-04',i),day=week.days.find(d=>d.weekday===(i+1)%7);
  const by=names=>[...new Set(names.map(k=>ids.get(k)))].sort();
  participants.push({serviceDate,assignmentEmployeeIds:by(day.phases.flatMap(p=>Object.values(p.owners))),
   lunchOwnerEmployeeIds:by(day.lunches.map(l=>l.recipient)),lunchCovererEmployeeIds:by(day.lunches.map(l=>l.coverer))});
  employmentByDate.push(employment(serviceDate));
 }
 return {schema:'custodial.approved-manual-recurring-basis.v1',managerId:uid(4),sourceId:uid(3),publicationId:uid(2),versionId:uid(1),
  origin:'2026-12-28',frameStart:'2027-01-04',frameEnd:'2027-01-10',authorityRevision:42,generation:3,manifestSha256:week.manifestSha256,
  baselineSnapshotDigest:'a'.repeat(64),catalogEntryDigest:'b'.repeat(64),sourceProjectionIdentity:'c'.repeat(64),sourceLunchIdentity:'d'.repeat(64),
  manualDataDigest:week.dataDigest,assignmentCount:323,lunchCount:35,acceptedExceptions:[],adjustmentReasons:[],employmentByDate,participants,existingProjectionId:null};
}
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';
import {approvedManualRecurringOperationId} from '../src/approved-manual-recurring-transport.js';
const manager={manager_id:uid(4),manager_display_name:'synthetic',credential_id:uid(5),device_id:'fixture',access_level:'full_access',read_only:false,
 permissions:{schema:'custodial.manager-permissions.v1',read:true,regenerate_routes:true,owner:true}};
const key='rebuild-stale-projection',operationId=approvedManualRecurringOperationId(uid(4),'projection-'+createHash('sha256').update(key).digest('hex')),pub=uid(2),frame='2027-01-04';
const packet={packetId:uid(19),serviceDate:frame,expectedRevision:42,activationEligible:true};
const current={...packet,operationKind:'ACCEPTED_SEVEN_UPDATE_REUSE_EXISTING_CAPACITY',
 manualDataDigest:week.dataDigest,acceptedArtifactSha256:week.acceptedStaticPattern.artifactSha256};
const options={schema:'custodial.approved-manual-activation-options.v2',serviceDate:frame,authorityRevision:42,
 choices:[current,{...packet,packetId:uid(20)}],active:{retained:true}};
const reminderReaderBodies={
 compatible:'248e55cdc08857cdf9f3b5cf1d7f3a06095cce32609ab57d17c74d151a673b60',
 'dated-handoff-reader':'846c6ac58469e0f802ae6f74ecd5151f8aef2c60fef7a707fdfe11b714c2be5d',
 'service-date-reader':'bb8360feaacb48c01b17ce031d6fa1ffb0873edd9f487d5eab5ac4a3ac9d97c0',
};
async function run(test){
 const calls=[],input=sourceFor();let replay=false;
 if(test==='stale'||test==='readback')input.version.lunchCoveragePolicy.sourceDigest=old.dataDigest;
 if(test==='readback'||test==='retry')replay=true;
 if(test==='unrecognized')delete input.version.manualGroupRatingAuthority;
 if(test==='legacy'){delete input.version.manualGroupRatingAuthority;delete input.version.lunchCoveragePolicy;input.version.assignments=[];}
 if(test==='wrong')input.version.assignments[1].ownerSlotId=uid(991);
 if(test==='unavailable')input.version.slotAvailability[1].status='absent';
 const receipt={schema:'custodial.approved-manual-recurring-confirmation.v2',kind:'RECURRING_MANUAL_MATERIALIZATION',
  status:'PERSISTED_CURRENT',operationId,managerId:manager.manager_id,publicationId:pub,sourceId:uid(3),versionId:uid(1),
  frameStart:frame,frameEnd:plus(frame,6),projectionId:uid(34),lunchDocumentIdentity:'a'.repeat(64),
  authorityRevision:43,samePhysicalTransaction:true};
 const projection={projection_id:receipt.projectionId,publication_id:pub,version_id:receipt.versionId,
  week_start:frame,week_end:receipt.frameEnd,assignments:Array.from({length:7},(_,i)=>({service_date:plus(frame,i)}))};
 const db={async query(sql,args){
  const name=/^select public\.(\w+)\(/.exec(sql)?.[1]??sql;
  calls.push(name);
  if(name.includes('static_weekly_manual_projection_view_basis(uuid,uuid)'))
   return {rows:[{reader:reminderReaderBodies[test]??'740f2274fda544574ec0a6aec3c88e6ad0bcad28db27a6a5fad5da88fce6ee9b'}]};
  if(name.includes('pg_backend_pid()'))return {rows:[{pid:12,xid:'10'}]};
  const identity={managerId:uid(4),packetId:packet.packetId,expectedRevision:42,previewDigest:'7'.repeat(64),idempotencyKey:key};
  const data={
   static_weekly_read_manual_activation_confirmation:test==='historic'?
     {request:identity,receipt:{schema:'custodial.approved-manual-activation-confirmation.v1',authority_revision:43}}:null,
   static_weekly_read_coverall_activation_request:['original','conflict'].includes(test)?
     {request:{...identity,operationId,expectedRevision:test==='conflict'?41:42},
      receipt:{schema:'custodial.approved-manual-coverall-source-confirmation.v2',operationId,authorityRevision:43}}:null,
   static_weekly_read_manual_activation_roster:{serviceDate:frame,authorityRevision:42},
   static_weekly_list_coverall_activation_choices:options,
   static_weekly_read_coverall_activation_basis:{...packet,managerId:uid(4),previewDigest:'7'.repeat(64),currentPositions:22,additionalCapacityPositions:8,prospectivePositions:30,newEmployees:0},
   static_weekly_v3_read_publication_source:{publication_id:pub,version_id:uid(1),source_id:uid(3),compiler_input:input,exceptions:[],authority_revision:42},
   custodial_action_actor_v1:{manager_id:uid(4)},
   static_weekly_begin_manual_recurring:{state:replay?'ORIGINAL_RECEIPT':'NORMAL_REFERENCE_REQUIRED',receipt,operationId,backendPid:12,transactionId:'10',repeatBasis:basis()},
   static_weekly_finish_manual_recurring_normal:receipt,
   static_weekly_v3_read_manager_snapshot:{projection_status:['unrecognized','legacy'].includes(test)?'missing_projection':'current',authority_revision:43,
    projection_authority_revision:43,week_start:frame,week_end:receipt.frameEnd,
    current_publication:{publication_id:pub,version_id:receipt.versionId,authority_source_id:receipt.sourceId,effective_start:original.version.effectiveStart},
    latest_projection:projection},
   static_weekly_v8_read_lunch_document:{persistence_status:'PERSISTED',document_identity:receipt.lunchDocumentIdentity,
    projection_id:receipt.projectionId,service_date:args?.[0]},
   static_weekly_v21_reconcile_dependency_changes:{authorityRevision:43,processedChangeCount:0,invalidations:[],blockedPublications:[],affectedPhonesUpdated:false}
  };
  if(['compatible','dated-handoff-reader','service-date-reader','old-preview','old-confirm'].includes(test)&&name==='static_weekly_read_coverall_activation_basis')
   Object.assign(data[name],current,{schema:'custodial.approved-manual-coverall-activation-preview-basis.v2',
    windowEnd:'2027-01-10',previousPublishedThrough:'2027-01-03',currentPositions:30,additionalCapacityPositions:0,employmentRevisionVector:Array(14).fill(1)});
  return {rows:[{result:data[name]}]};
 },release(){}};
 const cp=createStaticWeeklyControlPlane({database:{connect:async()=>db,close:async()=>{}},shutdownCompiler:async()=>{},
  compilerPreparer:async()=>{calls.push('generic_compiler');throw Error('unexpected compiler');}});
 try{
  const data=test==='roster'?await cp.getApprovedManualActivationRoster({manager}):
   ['compatible','dated-handoff-reader','service-date-reader','old-preview'].includes(test)?await cp.previewApprovedManualActivation({manager,packetId:packet.packetId,expectedRevision:42}):
   ['first','old-confirm','historic','original','conflict'].includes(test)?await cp.activateApprovedManualSchedule({manager,packetId:packet.packetId,operationId,expectedRevision:42,previewDigest:'7'.repeat(64),idempotencyKey:key}):
    await cp.rebuildCurrentProjection({manager,weekStart:frame,expectedRevision:42,idempotencyKey:key});
  return {data,calls};
 }catch(err){return {err,calls};}
 finally{await cp.close();}
}
for(const test of ['good','retry','stale','wrong','unavailable','readback','roster','first','unrecognized','legacy']){
 const {data,err,calls}=await run(test);
 const count=name=>calls.filter(x=>x===name).length;
 if(['good','retry','readback','roster'].includes(test)){
  if(err)throw err;
  assert.equal(count('commit'),1);
  if(test==='roster'){
   assert.deepEqual(data.approvedManualActivation.choices,[current]);
   assert.deepEqual(data.approvedManualActivation.active,options.active);
  }else {assert.equal(data.replayed,test==='readback'||test==='retry');assert.equal(data.revision,43);assert.equal(data.data.projection_id,uid(34));}
 }else{
  assert.ok(err);
  assert.equal(count('rollback'),1);
  assert.equal(count('static_weekly_bind_coverall_activation_request'),0);
  assert.equal(count('generic_compiler'),0);
  if(test==='first')assert.equal(err.code,'static_manual_activation_basis_invalid');
  if(test==='unrecognized'||test==='legacy')assert.equal(err.code,'static_manual_period_source_changed');
 }
 assert.equal(count('static_weekly_finish_manual_recurring_normal'),test==='good'?1:0);
 console.log('PASS control plane',test);
}

for(const test of ['compatible','dated-handoff-reader','service-date-reader','old-preview','old-confirm']){
 const {data,err,calls}=await run(test);
 if(Object.hasOwn(reminderReaderBodies,test)){if(err)throw err;assert.equal(data.status,'PREVIEW_ONLY');assert.equal(data.published,false);}
 else {assert.equal(err?.code,'static_manual_reminder_reader_required');assert.ok(calls.includes('rollback'));}
 assert.ok(!calls.includes('static_weekly_bind_coverall_activation_request'));
 console.log('PASS reminder reader',test);
}
await import('./accepted-seven-activation-preview-tests.mjs');
await import('./accepted-seven-publication-coverage-tests.mjs');

for(const test of ['original','historic','conflict']){
 const {data,err,calls}=await run(test);
 if(test==='conflict'){
   assert.equal(err?.code,'static_manual_activation_original_identity_conflict');
   assert.ok(calls.includes('rollback'));
 }else{
   if(err)throw err;
   assert.equal(data.status,'ACCEPTED_ORIGINAL_RECEIPT');
   assert.equal(data.replayed,true);
   assert.equal(data.currentReadbackNotRepeated,true);
   assert.ok(calls.includes('commit'));
 }
 assert.ok(!calls.includes('static_weekly_bind_coverall_activation_request'));
 assert.ok(!calls.includes('static_weekly_v21_reconcile_dependency_changes'));
 console.log('PASS initial activation receipt',test);
}
