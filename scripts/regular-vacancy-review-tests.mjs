import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {canonicalAuthorityInput} from '../src/static-weekly-schedule-program.js';
import {readApprovedManualWeek} from './fixtures/historical-manual-week.mjs';
import {readAcceptedSevenManualWeek} from '../src/accepted-seven-manual-week.js';
import {currentManualVersion} from '../src/accepted-manual-week-selection.js';
import {prepareApprovedManualSourceDraft} from '../src/approved-manual-source-draft.js';
import {withApprovedManualFixtureCapacities} from './fixtures/approved-manual-capacity-source.mjs';
import {createHash} from 'node:crypto';
import {IncomingMessage,ServerResponse} from 'node:http';
import {createOpsManagerSession} from '../src/auth/shared-access-auth.js';
import {createStaticWeeklyControlPlaneRuntime} from '../src/static-weekly-control-plane-runtime.js';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';

const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const env={NODE_ENV:'test',SUPABASE_URL:'https://vacancy-review.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',
  OPS_MANAGER_SESSION_SECRET:'synthetic-vacancy-review-secret-0123456789'};
const manager={manager_id:id(51),display_name:'Fixture Manager',roles:['OPS_MANAGER','CUSTODIAL_MANAGER'],
  active:true,is_system_principal:false,system_key:'eric_custodial_manager'};
const credentialId=id(53),deviceId='fixture-device';
const session=createOpsManagerSession({credentialId,deviceId,manager,authMode:'trusted_device',accessLevel:'full_access',maximumAccessLevel:'full_access',env});
let revoked=false;
const store={async find(){return {credential_id:credentialId,device_id:deviceId,max_access_level:'full_access',
  created_at:new Date(Date.now()-60000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),
  revoked_at:revoked?new Date().toISOString():null,manager_id:manager.manager_id,manager};}};

installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const week=readAcceptedSevenManualWeek(readApprovedManualWeek()), origin='2026-12-23', date='2027-01-05';
const draft=prepareApprovedManualSourceDraft({week,referenceBytes:readFileSync(new URL('../'+week.referenceBindings.reference.path,import.meta.url))});
const fixture=withApprovedManualFixtureCapacities(draft.sourceDraft);
const people=new Map(week.referenceBindings.people.map(person=>[person.slotId,person]));
const ordinary=fixture.slots.filter(s=>!s.contractorCapacity&&!people.has(s.id)).map(s=>s.id).sort();
assert.equal(ordinary.length,2);
for(const slot of fixture.slots){
 const person=people.get(slot.id);
 slot.incumbencies=person?[{personId:person.employeeId,displayName:person.approvedName,effectiveStart:origin,effectiveEnd:null}]:[];
}
fixture.version.vacantSlotIds=ordinary;
const base=canonicalAuthorityInput(currentManualVersion(week,fixture.version),fixture.slots,[],fixture.proximity,origin);
Object.assign(base.version,{id:id(2),publicationId:id(3),status:'published',effectiveStart:origin});
const parent={sourceId:id(1),versionId:id(2),publicationId:id(3),effectiveStart:origin};
const rows=base.slots.map((s,i)=>({slotId:s.id,label:s.label,slotCode:'FIX'+i,incumbencies:s.incumbencies.map(r=>({...r,incumbencyId:id(300+i)}))}));
for(let i=0;i<13;i++)rows.push({slotId:id(100+i),label:'Earlier position '+i,slotCode:'HIST'+i,incumbencies:[]});
const original={schema:'custodial.manual-live-roster-readback.v1',serviceDate:origin,authorityRevision:41,
 parentPublication:parent,rosterSlots:rows,employees:week.referenceBindings.people.map(p=>({employeeId:p.employeeId,displayName:p.approvedName,active:true,hasMessenger:true}))};
let roster,auth,publication;const calls=[];
function reset(){
 roster=structuredClone(original);
 auth={source_id:id(1),compiler_input:structuredClone(base)};
 publication={source_id:id(1),version_id:id(2),publication_id:id(3),compiler_input:structuredClone(base),authority_revision:41};
}
const at=slotId=>roster.rosterSlots.find(row=>row.slotId===slotId);
const binding=(ordinal,start,end=null)=>({personId:id(900+ordinal),incumbencyId:id(700+ordinal),displayName:'Synthetic incumbent '+ordinal,effectiveStart:start,effectiveEnd:end});
const choices={schema:'custodial.approved-manual-activation-options.v2',serviceDate:origin,authorityRevision:41,choices:[],active:null};
const admissions=new Map();
const database={async connect(){return {async query(sql,args){
 calls.push(sql);
 let result;
 if(sql.includes('custodial_action_actor_v1')){
  assert.deepEqual(args,[manager.manager_id,credentialId,deviceId,'full_access','write']);
  result={manager_id:manager.manager_id,credential_id:credentialId,device_id:deviceId,owner:true};
 }else if(sql.includes('static_weekly_read_manual_activation_roster'))result=roster;
 else if(sql.includes('static_weekly_read_regular_hire_outcome')){
  assert.equal(args[0],manager.manager_id);
  result=admissions.get(args[1])??null;
 }else if(sql.includes('static_weekly_read_regular_hires')){
  assert.equal(args[0],manager.manager_id);
  result={schema:'custodial.regular-hires.v1',managerId:args[0],serviceDate:origin,effectiveStart:args[1],
   publicationId:id(3),versionId:id(2),sourceId:id(1),authorityRevision:41,
   hires:[...admissions.values()].filter(r=>r.original_request.effective_start<=args[1]).map(r=>{
    const m=r.receipt.data;
    return {hireId:r.command_id,employeeId:m.new_employee_id,slotId:m.slot_id,displayName:m.new_employee_name,effectiveStart:m.effective_start};
   })};
 }else if(sql.includes('static_weekly_regular_hire_reservations')){
  result=[...admissions.values()].map(a=>a.original_request.slot_id);
 }else if(sql.includes('static_weekly_admit_regular_hire')){
  const [managerId,key,request]=args, hash='f'.repeat(64);
  assert.equal(managerId,manager.manager_id);assert.equal(request.actor_manager_id,managerId);
  if([...admissions.values()].some(row=>row.original_request.slot_id===request.slot_id))throw Error('Already admitted');
  result={schema:'custodial.original-staffing-outcome.v1',state:'ACCEPTED_ORIGINAL',manager_id:managerId,
   operation:'admit_regular_hire',idempotency_key:key,command_id:id(720+admissions.size),original_request:request,
   original_request_digest:hash,retry_safe:false,phone_released:false,receipt:{operation:'admit_regular_hire',revision:request.expected_revision,
    request_digest:hash,content_digest:hash,output_digest:hash,data:{source_id:request.source_id,slot_id:request.slot_id,
     new_employee_id:id(730+admissions.size),new_employee_name:request.new_employee_name,effective_start:request.effective_start,
     completion_mode:'awaiting_publication',original_publication_id:id(3),source_digest:hash,phone_assignment:null,schedule_changed:false}}};
  admissions.set(key,structuredClone(result));
 }
 else if(sql.includes('static_weekly_list_coverall_activation_choices'))result=choices;
 else if(sql.includes('static_weekly_v3_read_authority_source')){assert.deepEqual(args,[id(1)]);result=auth;}
 else if(sql.includes('static_weekly_v3_read_publication_source')){
  assert.equal(args[0],id(3));
  result=structuredClone(publication);result.compiler_input.serviceDate=args[1];
  const frame=new Date(Date.parse(origin)+Math.floor((Date.parse(args[1])-Date.parse(origin))/604800000)*604800000).toISOString().slice(0,10);
  const end=new Date(Date.parse(frame)+604800000).toISOString().slice(0,10);
  for(const slot of result.compiler_input.slots)slot.incumbencies=(at(slot.id)?.incumbencies??[]).filter(r=>r.effectiveStart<end&&(!r.effectiveEnd||r.effectiveEnd>frame)).map(({incumbencyId,...r})=>r);
  result.compiler_input.version.vacantSlotIds=result.compiler_input.slots.filter(s=>!s.contractorCapacity&&!s.incumbencies.length).map(s=>s.id).sort();
 }else assert.match(sql,/^(?:begin$|set local |select public\.custodial_begin_application_mutation\(\)|select pg_catalog\.pg_advisory_xact_lock|commit$|rollback$)/);
 return {rows:[{result}]};
 },release(){}};},async end(){}};
const cp=createStaticWeeklyControlPlane({database,shutdownCompiler:async()=>{}});
const runtime=createStaticWeeklyControlPlaneRuntime({env,database,controlPlane:cp,datedTransitionController:null,trustedDeviceStore:store,
 supabase:{async rpc(){throw Error('Unexpected external operation');}}});
// In-memory HTTP handler, with no listening socket or external database.
async function get(query='',token=session.token){
 const req=new IncomingMessage(null),res=new ServerResponse(req);
 req.url='/static-weekly/manual-activation/roster'+query;req.method='GET';req.complete=true;
 req.headers=token?{authorization:'Bearer '+token}:{};
 return new Promise((resolve,reject)=>{
  res.json=body=>{res.emit('finish');resolve({status:res.statusCode,...body});};
  runtime.app.handle(req,res,reject);
 });
}
const request=(day=date)=>get('?effective_start='+day);
try{
 reset();const legacy=await get();assert.deepEqual(legacy.data,{...original,approvedManualActivation:choices});
 const r=await request();assert.equal(r.status,200,JSON.stringify(r));
 assert.deepEqual(r.data,{schema:'custodial.regular-vacancies.v1',serviceDate:origin,effectiveStart:date,authorityRevision:41,
  publicationId:id(3),versionId:id(2),sourceId:id(1),hireAuthorized:false,
  positions:ordinary.map(slotId=>({slotId,label:at(slotId).label,status:'AVAILABLE_FOR_REVIEW',conflictStart:null,conflictEnd:null}))});
 for(const [i,slotId] of ordinary.entries()){
  reset();at(slotId).incumbencies.push(binding(1,'2027-02-10'),binding(2,'2027-01-11','2027-01-25'),binding(3,origin,date));
  for(const [day,status,start,end] of [[date,'FUTURE_OCCUPANT','2027-01-11','2027-01-25'],['2027-01-11','OCCUPIED','2027-01-11','2027-01-25'],['2027-01-25','FUTURE_OCCUPANT','2027-02-10',null],['2027-02-11','OCCUPIED','2027-02-10',null]]){
   const result=await request(day);assert.equal(result.status,200,JSON.stringify(result));
   assert.deepEqual(result.data.positions[i],{slotId,label:at(slotId).label,status,conflictStart:start,conflictEnd:end});
   assert.equal(result.data.positions[1-i].status,'AVAILABLE_FOR_REVIEW');assert.equal(result.data.hireAuthorized,false);
   assert.doesNotMatch(JSON.stringify(result),/Synthetic incumbent|incumbencyId|employeeId|personId/);
  }
 }
 reset();at(ordinary[0]).incumbencies.push(binding(4,origin,date));
 assert.equal((await request()).data.positions[0].status,'AVAILABLE_FOR_REVIEW');
 for(const change of [()=>roster.rosterSlots.pop(),()=>roster.rosterSlots[0]=roster.rosterSlots[1],
  ()=>at(ordinary[0]).incumbencies.push(binding(1,date),binding(2,date)),()=>at(ordinary[0]).incumbencies.push(binding(1,'2027-02-30')),
  ()=>at(ordinary[0]).incumbencies.push({...binding(1,date),personId:week.referenceBindings.people[0].employeeId}),
  ()=>at(ordinary[0]).incumbencies.push({...binding(1,date),incumbencyId:at(week.referenceBindings.people[0].slotId).incumbencies[0].incumbencyId}),
  ()=>at(ordinary[0]).label='Mismatch',()=>auth.compiler_input.version.assignments.pop(),
  ()=>publication.compiler_input.version.assignments.pop(),()=>publication.authority_revision++,()=>publication.version_id=id(42),
  ()=>at(fixture.slots.find(s=>s.contractorCapacity).id).incumbencies.push(binding(3,date))]){
  reset();change();const result=await request();assert.equal(result.status,409,change.toString());assert.equal(calls.at(-1),'rollback');
 }
 reset();
 for(const q of ['?effective_start=2026-12-22','?effective_start=2027-02-29','?effective_start=', '?effective_start='+date+'&effective_start='+date,'?effective_start='+date+'&employee_id='+id(9)]){
  const result=await get(q);assert.equal(result.ok,false);assert.ok([409,422].includes(result.status));
 }
 assert.equal((await get('?effective_start='+date,null)).status,401);
 await assert.rejects(cp.getApprovedManualActivationRoster({manager:{manager_id:id(51),manager_display_name:'Synthetic',read_only:true},effectiveStart:date}),e=>e.code==='static_weekly_named_manager_required');
 // An admitted employee and the appointment are different events.
 const admin={manager_id:manager.manager_id,manager_display_name:manager.display_name,read_only:false};
 const b={source_id:id(1),effective_start:date,expected_revision:41,idempotency_key:'staffing-hire-'+id(650),
   new_employee_name:'Synthetic Hire',reason:'New regular position'};
 const admit=(slotId=ordinary[0],body=b)=>cp.admitRegularHire({manager:admin,slotId,body});
 const read=()=>cp.readOriginalStaffingOutcome({manager:admin,operation:'admit_regular_hire',idempotencyKey:b.idempotency_key});
 assert.equal((await cp.readRegularHires({manager:admin,effectiveStart:date})).hires.length,0);
 await assert.rejects(admit(at(week.referenceBindings.people[0].slotId).slotId));
 await assert.rejects(admit(fixture.slots.find(s=>s.contractorCapacity).id));
 await assert.rejects(admit(ordinary[0],{...b,expected_revision:40}));
 await assert.rejects(admit(ordinary[0],{...b,employee_id:id(9)}));
 at(ordinary[0]).incumbencies.push(binding(1,'2027-03-01'));
 await assert.rejects(admit());
 assert.equal(admissions.size,0);reset();
 const result=await admit();
 assert.deepEqual(await read(),result);
 assert.deepEqual(await admit(),result);
 await assert.rejects(admit(ordinary[0],{...b,reason:'Changed'}));
 await assert.rejects(admit(ordinary[0],{...b,idempotency_key:'staffing-hire-'+id(668)}));
 assert.equal(admissions.size,1);
 const second=await admit(ordinary[1],{...b,new_employee_name:'Second Employee',idempotency_key:'staffing-hire-'+id(651)});
 assert.notEqual(result.command_id,second.command_id);
 assert.equal((await cp.readRegularHires({manager:admin,effectiveStart:date})).hires.length,2);
 assert.equal((await cp.readRegularHires({manager:admin,effectiveStart:origin})).hires.length,0);
 assert.deepEqual(roster,original);
 const reservations=await cp.readRegularHires({manager:admin,effectiveStart:origin,includeFuture:true});
 assert.deepEqual(reservations.reservedSlotIds,ordinary);assert.deepEqual(reservations.hires,[]);
 roster.authorityRevision=80;assert.deepEqual(await read(),result);reset();
 console.log('PASS both hires, schedule unchanged, late recovery, eligibility date, stale source, future occupant and duplicate guards');
 revoked=true;assert.equal((await request()).status,401);
 assert.deepEqual(roster,original);
 console.log('PASS legacy response, 2 dated vacancies, 8 conflict boundaries, 12 invalid source/history checks, 5 request errors and 3 denied reads');
}finally{await cp.close();}
