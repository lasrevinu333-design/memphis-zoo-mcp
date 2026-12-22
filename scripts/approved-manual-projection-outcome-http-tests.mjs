import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {canonicalAuthorityInput} from '../src/static-weekly-schedule-program.js';
import {readApprovedManualWeek} from './fixtures/historical-manual-week.mjs';
import {readAcceptedSevenManualWeek,ACCEPTED_SEVEN_DATA_DIGEST} from '../src/accepted-seven-manual-week.js';
import {currentManualVersion} from '../src/accepted-manual-week-selection.js';
import {prepareApprovedManualSourceDraft} from '../src/approved-manual-source-draft.js';
import {withApprovedManualFixtureCapacities} from './fixtures/approved-manual-capacity-source.mjs';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {createOpsManagerSession} from '../src/auth/shared-access-auth.js';
import {createStaticWeeklyControlPlaneRuntime} from '../src/static-weekly-control-plane-runtime.js';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';
import {readOwnerConfirmedEmploymentAdmissionData,prepareApprovedManualEmploymentAdmission} from '../src/approved-manual-employment-admission.js';

const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const env={NODE_ENV:'test',SUPABASE_URL:'https://projection-outcome.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',
  OPS_MANAGER_SESSION_SECRET:'synthetic-projection-outcome-secret-0123456789'};
const manager={manager_id:id(51),display_name:'Fixture Manager',roles:['OPS_MANAGER','CUSTODIAL_MANAGER'],
  active:true,is_system_principal:false,system_key:'eric_custodial_manager'};
const credentialId=id(53),deviceId='fixture-device';
const session=createOpsManagerSession({credentialId,deviceId,manager,authMode:'trusted_device',accessLevel:'full_access',maximumAccessLevel:'full_access',env});
let revoked=false;
const store={async find(){return {credential_id:credentialId,device_id:deviceId,max_access_level:'full_access',
  created_at:new Date(Date.now()-60000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),
  revoked_at:revoked?new Date().toISOString():null,manager_id:manager.manager_id,manager};}};

// The synthetic successful write needs the actual seven-person participants.
// Empty arrays or a superseded roster fail before the lost-reply scenario.
const bytes=readFileSync(new URL('../config/schedules/accepted-seven-20261115/seven-person-static-candidate-current-review.json',import.meta.url));
assert.equal(createHash('sha256').update(bytes).digest('hex'),'22d067bd595e2450bb32cd36903df94628eb6df055a44f992b3aba9f242bbee7');
const accepted=JSON.parse(bytes),ids=new Map(accepted.roster.map(r=>[r.name,r.employeeId]));
assert.equal(ids.size,7);
const participants=names=>[...new Set(names.map(name=>{assert.ok(ids.has(name));return ids.get(name);} ))].sort();
const employees=readOwnerConfirmedEmploymentAdmissionData().employees.map(({employeeId},i)=>{
 const explicitFact=employeeId===ids.get('Jada Rawlings')?{effectiveFrom:'2026-11-09',firstServiceDate:'2026-11-09',
  state:'START_DATE_CONFIRMED',approvedLunch:null,ownerEvidenceSha256:'b'.repeat(64)}:undefined;
 const {command}=prepareApprovedManualEmploymentAdmission({employeeId,managerId:manager.manager_id,requestId:id(70+i),
  expectedAuthorityRevision:42,expectedEmploymentRevision:explicitFact?1:0,explicitFact});
 return {employeeId,employmentRevision:command.expectedEmploymentRevision+1,acceptedByManagerId:manager.manager_id,command};
});
const days=Array.from({length:7},(_,i)=>'2026-11-'+String(9+i).padStart(2,'0'));
const manifest='fe02bbdebc736d95360b55cc7dfe5b73c5a9eaa76f364f1c0f4420a0afb9950f';
const basis={schema:'custodial.approved-manual-recurring-basis.v1',managerId:manager.manager_id,sourceId:id(4),publicationId:id(5),versionId:id(6),
  origin:'2026-11-02',frameStart:days[0],frameEnd:days.at(-1),authorityRevision:42,generation:3,manifestSha256:manifest,
  baselineSnapshotDigest:'a'.repeat(64),catalogEntryDigest:'b'.repeat(64),sourceProjectionIdentity:'c'.repeat(64),sourceLunchIdentity:'d'.repeat(64),
  manualDataDigest:ACCEPTED_SEVEN_DATA_DIGEST,assignmentCount:323,lunchCount:35,acceptedExceptions:[],adjustmentReasons:[],existingProjectionId:null,
  participants:days.map(serviceDate=>{
    const day=accepted.days.find(d=>d.weekday===new Date(serviceDate+'T12:00Z').getUTCDay());
    return {serviceDate,assignmentEmployeeIds:participants(day.phases.flatMap(p=>Object.values(p.owners))),
      lunchOwnerEmployeeIds:participants(day.lunches.map(l=>l.recipient)),lunchCovererEmployeeIds:participants(day.lunches.map(l=>l.coverer))};
  }),
  employmentByDate:days.map(serviceDate=>({schema:'custodial.employment-admission-read.v1',serviceDate,authorityRevision:42,employees}))};
installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const formerWeek=readApprovedManualWeek(),week=readAcceptedSevenManualWeek(formerWeek),
 draft=prepareApprovedManualSourceDraft({week,referenceBytes:readFileSync(new URL('../'+week.referenceBindings.reference.path,import.meta.url))}),
 fixtureSource=withApprovedManualFixtureCapacities(draft.sourceDraft),frameStart=basis.origin;
const retainedPeople=new Set(week.referenceBindings.people.map(person=>person.employeeId));
const vacantSlots=formerWeek.referenceBindings.people.filter(person=>!retainedPeople.has(person.employeeId)).map(person=>person.slotId);
assert.equal(vacantSlots.length,1);
fixtureSource.slots.find(slot=>slot.id===vacantSlots[0]).incumbencies=[];
fixtureSource.version.vacantSlotIds=[...new Set([...fixtureSource.version.vacantSlotIds,...vacantSlots])].sort();
const source=canonicalAuthorityInput(currentManualVersion(week,fixtureSource.version),fixtureSource.slots,[],fixtureSource.proximity,frameStart);
Object.assign(source.version,{id:basis.versionId,publicationId:basis.publicationId,status:'published',effectiveStart:basis.origin});
assert.equal(source.version.manualGroupRatingAuthority.manifestSha256,manifest);
// A single fixture transaction models the compare-and-swap from revision 42
// to 43. The five independent lost-response cases retain separate receipts.
let partial=false;
const ledger=new Map(),writes=[],calls=[],leases=[];
const database={async connect(){
 let staged=null,request=null;
 return {async query(sql,args){
  calls.push(sql);
  let result=null;
  if(sql.includes('custodial_action_actor_v1')){
    assert.deepEqual(args,[manager.manager_id,credentialId,deviceId,'full_access','regenerate_routes']);
    result={manager_id:manager.manager_id,credential_id:credentialId,device_id:deviceId,owner:true};
  }else if(sql.includes('pg_backend_pid()'))return {rows:[{pid:123,xid:'123'}]};
  else if(sql.includes('static_weekly_v3_read_publication_source')){
    assert.deepEqual(args,[basis.publicationId,basis.frameStart]);
    result={source_id:basis.sourceId,effective_start:basis.origin,compiler_input:{...source,serviceDate:args[1]},
      publication_id:basis.publicationId,version_id:basis.versionId,authority_revision:basis.authorityRevision};
  }else if(sql.includes('static_weekly_v3_read_manager_snapshot')){
    const rev=staged?.receipt.authorityRevision??basis.authorityRevision;
    const frame={week_start:basis.frameStart,week_end:basis.frameEnd};
    const pub={publication_id:basis.publicationId,version_id:basis.versionId};
    result={...frame,authority_revision:rev,projection_authority_revision:rev,projection_status:'current',
      current_publication:{...pub,authority_source_id:basis.sourceId,effective_start:basis.origin},
      latest_projection:{...frame,...pub,projection_id:id(77),assignments:(partial?days.slice(0,-1):days).map(service_date=>({service_date}))}};
  }else if(sql.includes('static_weekly_v8_read_lunch_document')){
    assert.ok(days.includes(args[0]));
    result={persistence_status:'PERSISTED',service_date:args[0],projection_id:id(77),document_identity:'e'.repeat(64)};
  }
  else if(sql.includes('static_weekly_begin_manual_recurring')){
    request=args[0];assert.equal(ledger.has(request.idempotencyKey),false);
    result={operationId:request.operationId,state:'NORMAL_REFERENCE_REQUIRED',backendPid:123,transactionId:'123',repeatBasis:basis};
  }else if(sql.includes('static_weekly_finish_manual_recurring_normal')){
    assert.equal(args[0],request.operationId);
    assert.equal(args[2].employmentRevisionVector.length,14);
    result={schema:'custodial.approved-manual-recurring-confirmation.v2',kind:request.kind,managerId:manager.manager_id,
      publicationId:basis.publicationId,versionId:basis.versionId,frameStart:basis.frameStart,frameEnd:basis.frameEnd,
      operationId:request.operationId,status:'PERSISTED_CURRENT',sourceId:basis.sourceId,
      samePhysicalTransaction:true,authorityRevision:basis.authorityRevision+1,projectionId:id(77),lunchDocumentIdentity:'e'.repeat(64)};
    staged={request,receipt:result,currentReadbackRepeated:false};
  }else if(sql==='commit'&&staged){ledger.set(request.idempotencyKey,staged);writes.push(request.idempotencyKey);}
  else if(sql.includes('static_weekly_read_manual_recurring_outcome')){
    assert.deepEqual(args,[manager.manager_id,args[1],credentialId,deviceId,'full_access']);
    result=ledger.get(args[1])??null;
  }else if(sql.includes('static_weekly_v21_reconcile_dependency_changes')){
    result={authorityRevision:staged.receipt.authorityRevision,processedChangeCount:0,invalidations:[],blockedPublications:[],affectedPhonesUpdated:false};
  }
  return {rows:[{result}]};
 },release(){}};
},async end(){}};
const controlPlane=createStaticWeeklyControlPlane({database});
const runtime=createStaticWeeklyControlPlaneRuntime({env,database,controlPlane,datedTransitionController:null,trustedDeviceStore:store,
 supabase:{async rpc(name){leases.push(name);return {data:name.startsWith('custodial_begin')?
 {mutations_paused:false,state:'READY',authority_generation:0,restore_id:null}:!name.includes('release'),error:null};}}});
const server=createServer(runtime.app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
async function http(path,body=null,token=session.token){
 const response=await fetch('http://127.0.0.1:'+server.address().port+'/static-weekly/'+path,{method:body?'POST':'GET',
  headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(5000)});
 return {status:response.status,payload:await response.json()};
}
const derived=key=>'projection-'+createHash('sha256').update(key).digest('hex');
const keys=['original projection','original rebuild','shared original','.'];
try{
 // A release error also masks a rejected transaction. A partial readback
 // must roll back and must never become a new original receipt.
 partial=true;
 try{
  const bad=await http('projections',{publication_id:basis.publicationId,service_date:days[0],
    expected_revision:42,idempotency_key:'incomplete frame'});
  assert.equal(bad.status,503);
  assert.equal(writes.length,0);
  assert.equal(ledger.size,0);
  assert.ok(calls.some(q=>q==='rollback'));
  assert.ok(calls.some(q=>q.includes('static_weekly_finish_manual_recurring_normal')));
 }finally{partial=false;}
 // Two different commands can legitimately use the same manager's input text.
 for(const [command,key] of [['projections',keys[0]],['rebuild-current-projection',keys[1]],['projections',keys[2]],['rebuild-current-projection',keys[2]],['projections',keys[3]]]){
  const body=command==='projections'?{publication_id:basis.publicationId,service_date:days[0]}:{week_start:days[0]};
  const r=await http(command,{...body,expected_revision:42,idempotency_key:key});
  assert.equal(r.status,503,JSON.stringify(r.payload));
  assert.equal(writes.at(-1),command==='projections'?key:derived(key),'original transaction committed before lost release acknowledgement');
 }
 assert.equal(writes.length,5);
 assert.equal(calls.filter(q=>q.includes('static_weekly_v8_read_lunch_document')).length,1+7*writes.length);
 const before=calls.length,leaseCount=leases.length;
 async function read(key,suffix='',token=session.token){
  return http('projections/outcomes/'+(key==='.'?'key?original=.':encodeURIComponent(key))+suffix,null,token);
 }
 for(const [key,storedKey,suffix] of [[keys[0],keys[0],''],[keys[1],derived(keys[1]),''],[keys[2],keys[2],'?operation=materialize'],
   [keys[2],derived(keys[2]),'?operation=rebuild'],['.','.','']]){
  const r=await read(key,suffix);
  assert.equal(r.status,200,JSON.stringify(r.payload));assert.deepEqual(r.payload.data,{state:'ACCEPTED',idempotencyKey:key,
   original:ledger.get(storedKey),doesNotAuthorizeRetry:true});
 }
 const missing=await read('missing');assert.equal(missing.status,200);
 assert.deepEqual(missing.payload.data,{state:'NOT_FOUND',idempotencyKey:'missing',original:null,doesNotAuthorizeRetry:true});
 assert.equal((await read(keys[2])).status,409);
 ledger.set('broken',{});assert.equal((await read('broken')).status,503);
 ledger.set('mismatched',ledger.get(keys[0]));assert.equal((await read('mismatched')).status,503);
 assert.equal((await read('missing','?manager_id=override')).status,409);
 assert.equal((await read('missing','',null)).status,401);
 revoked=true;assert.equal((await read('missing')).status,401);
 assert.equal(leases.length,leaseCount);assert.equal(writes.length,5);
 assert.equal(calls.slice(before).some(sql=>/static_weekly_(?:begin_manual_recurring|finalize|materialize|stage|finish|publish)|(?:insert into|update|delete from) public\./i.test(sql)),false);
 console.log(JSON.stringify({status:'PASS',scope:'Signed loopback HTTP, real S-compatible writers, normal-period decision, same-transaction recording ledger, synthetic lost release acknowledgement',
  committedOriginals:writes.length,recoveredMaterialize:keys[0],recoveredRebuild:keys[1],rebuildPersistedKey:derived(keys[1]),
  ambiguousWithoutSelector:409,ambiguousExplicitSelectors:['materialize','rebuild'],absentModel:'NOT_FOUND',
  malformedOrMismatched:503,readMutationLeases:0,readMaterializations:0}));
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await controlPlane.close();}
