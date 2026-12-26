import {replaceShift} from '../src/regular-week-model.mjs';
import * as regularFrames from '../src/regular-week-projection.js';
import assert from 'node:assert/strict';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {postgresJsonbContentDigest as jsonDigest,postgresJsonbCanonicalText} from '../src/static-weekly-schedule-program.js';
import {currentSevenPeriod} from './fixtures/current-seven-period.mjs';
import {createHash} from 'node:crypto';
import {IncomingMessage,ServerResponse} from 'node:http';
import {createOpsManagerSession} from '../src/auth/shared-access-auth.js';
import {createStaticWeeklyControlPlaneRuntime} from '../src/static-weekly-control-plane-runtime.js';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';

const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const env={NODE_ENV:'test',SUPABASE_URL:'https://vacancy-review.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',
  OPS_MANAGER_SESSION_SECRET:'synthetic-vacancy-review-secret-0123456789'};
import {projectManagerSession} from '../src/auth/manager-permissions.js';
const owner={manager_id:id(51),display_name:'Fixture Manager',roles:['OPS_MANAGER','CUSTODIAL_MANAGER'],
  active:true,is_system_principal:false,system_key:'eric_custodial_manager'};
let manager=owner,expectedAccess='full_access';
const credentialId=id(53),deviceId='fixture-device';
const session=createOpsManagerSession({credentialId,deviceId,manager,authMode:'trusted_device',accessLevel:'full_access',maximumAccessLevel:'full_access',env});
let revoked=false;
const store={async find(){return {credential_id:credentialId,device_id:deviceId,max_access_level:'full_access',
  created_at:new Date(Date.now()-60000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),
  revoked_at:revoked?new Date().toISOString():null,manager_id:manager.manager_id,manager};}};

installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const origin='2026-12-23',date='2027-01-05';
const {week,source:base,people}=currentSevenPeriod(origin);
const ordinary=base.slots.filter(s=>!s.contractorCapacity&&!people.has(s.id)).map(s=>s.id).sort();
assert.equal(ordinary.length,2);
assert.deepEqual([...base.version.vacantSlotIds].sort(),ordinary);
for(const [i,slot] of base.slots.entries())if(!slot.contractorCapacity)slot.label='Fixture position '+i;
Object.assign(base.version,{id:id(2),publicationId:id(3),status:'published',effectiveStart:origin});
const parent={sourceId:id(1),versionId:id(2),publicationId:id(3),effectiveStart:origin};
const rows=base.slots.map((s,i)=>({slotId:s.id,label:s.label,slotCode:'FIX'+i,incumbencies:s.incumbencies.map(r=>({...r,incumbencyId:id(300+i)}))}));
for(let i=0;i<13;i++)rows.push({slotId:id(100+i),label:'Earlier position '+i,slotCode:'HIST'+i,incumbencies:[]});
const original={schema:'custodial.manual-live-roster-readback.v1',serviceDate:origin,authorityRevision:41,
 parentPublication:parent,rosterSlots:rows,employees:week.referenceBindings.people.map(p=>({employeeId:p.employeeId,displayName:p.approvedName,active:true,hasMessenger:true}))};
const plus=(d,n)=>new Date(Date.parse(d+'T12:00Z')+n*86400000).toISOString().slice(0,10);
const saved=new Map();
let issuedRevisionDelta=0;
let dated=[],pending=[];
const commandAt=(n,startDate,endDate)=>({state:'PREPARED',operation_id:id(8000+n),prepared_by_manager_id:owner.manager_id,
 created_at:'2027-01-01T09:00:00.123456-06:00',semantic_body:{startDate,endDate,employeeId:id(9000)}});
let changeLunch=null,continued=null,after=null,repeats=0,badLunch=false;
let missingFrame=null,changeCalendar=null;
const repeatResults=new Map();
const placementSources=[];
let qualifiedAppointments=null;
let changeAppointments=null,writes=0,ready=true,edited=null,lastProjection,corruptRead=false;
let eligible=[],roster,auth,publication;const calls=[];
function reset(){
 roster=structuredClone(original);
 auth={source_id:id(1),compiler_input:structuredClone(base)};
 publication={source_id:id(1),version_id:id(2),publication_id:id(3),compiler_input:structuredClone(base),authority_revision:41};
}
const at=slotId=>roster.rosterSlots.find(row=>row.slotId===slotId);
const choices={schema:'custodial.approved-manual-activation-options.v2',serviceDate:origin,authorityRevision:41,choices:[],active:null};
const database={async connect(){return {async query(sql,args){
 calls.push(sql);
 let result;
 if(sql.includes('custodial_action_actor_v1')){
  assert.deepEqual(args.slice(0,4),[manager.manager_id,credentialId,deviceId,expectedAccess]);
  if(manager!==owner)assert.equal(args[4],'regenerate_routes');
  assert.ok(['write','regenerate_routes'].includes(args[4]));
  result={manager_id:manager.manager_id,credential_id:credentialId,device_id:deviceId,owner:manager===owner};
 }else if(sql.includes('static_weekly_read_manual_activation_roster'))result=roster;
 else if(sql.includes('static_weekly_list_coverall_activation_choices'))result=choices;
 else if(sql.includes('static_weekly_v3_read_manager_snapshot')){
  const f=continued??lastProjection.frames[0];
  const {versionId,publicationId,sourceId}=roster.parentPublication;
  result={schema:'memphis-zoo.static-weekly-manager-snapshot.v1',week_start:f.frameStart,week_end:f.frameEnd,
    roster:roster.rosterSlots.map(s=>({slot_id:s.slotId})),current_service_date:roster.serviceDate,authority_revision:roster.authorityRevision,
    current_publication:{version_id:versionId,publication_id:publicationId,authority_source_id:sourceId,effective_start:roster.parentPublication.effectiveStart},
    projection_authority_revision:after?.authorityRevision??roster.authorityRevision,
    projection_status:'current',latest_projection:{compiler_version:f.envelope.compiler_version,replay_digest:f.envelope.replay_digest,
      projection_id:after?.projectionId??id(911),assignments:f.envelope.assignments,
      publication_id:publicationId,version_id:versionId,week_start:f.frameStart,week_end:f.frameEnd}};
  if(missingFrame)Object.assign(result,{week_start:missingFrame,week_end:plus(missingFrame,6),
    projection_status:'missing_projection',latest_projection:null,projection_authority_revision:null});
 }
 else if(sql.includes('static_weekly_v8_read_lunch_document')){
  const {lunchDocument:doc}=continued??lastProjection.frames[0];
  return {rows:Array.from({length:sql.includes('day_index')?7:1},(_,day_index)=>{
   const service_date=plus(args[0],day_index);
   const result={service_date,projection_id:after?.projectionId??id(911),persistence_status:'PERSISTED',projection_status:'current',
     document_identity:badLunch&&service_date===continued.frameEnd?'0'.repeat(64):doc.document_identity,loans:doc.loans.filter(l=>l.service_date===service_date),
     responsibilities:doc.responsibilities.filter(l=>l.service_date===service_date)};
   const read=structuredClone(result);
   changeLunch?.(read);
   return {day_index,result:read};
  })};
 }
 else if(sql.includes('static_weekly_initial_fill_slots'))result=[];
 else if(sql.includes('static_weekly_read_regular_week_appointments')){
  assert.equal(args[1],roster.parentPublication.publicationId);
  result=edited.people.slice(7).map(p=>({employeeId:p.id,displayName:p.name,active:true,slotId:p.position}));
  if(qualifiedAppointments)result=structuredClone(qualifiedAppointments);
  changeAppointments?.(result);
 }
 else if(sql.includes('static_weekly_v21_reconcile_dependency_changes')){
  result={authorityRevision:roster.authorityRevision,processedChangeCount:0,affectedPhonesUpdated:false,invalidations:[],blockedPublications:[]};
 }
 else if(sql.includes('static_weekly_read_manual_recurring_outcome'))result=null;
 else if(sql.includes('static_weekly_read_regular_week_continuation_outcome')){
  assert.deepEqual(args,[manager.manager_id,args[1],credentialId,deviceId,'full_access']);
  result=structuredClone(repeatResults.get(args[1])??null);
 }
 else if(sql.includes('static_weekly_read_regular_week_continuation')){
  const {publicationId,versionId,sourceId}=roster.parentPublication;
  assert.deepEqual(args,[manager.manager_id,publicationId,credentialId,deviceId,'full_access']);
  const previousPublishedThrough=after?.publishedThrough??edited.request.binding.publishedThrough;
  const reference={schema:'custodial.regular-week-continuation.v1',managerId:args[0],publicationId,versionId,sourceId,
   reviewedDigest:edited.reviewedDigest,sourceDigest:jsonDigest(lastProjection.source),authorityRevision:roster.authorityRevision,
   previousPublishedThrough,frameStart:plus(previousPublishedThrough,1),frameEnd:plus(previousPublishedThrough,7),availabilityDigest:'c'.repeat(64)};
  // PostgreSQL returns JSONB object keys in storage order. Arrays retain their original order.
  changeCalendar?.(reference);
  result=sql.includes("->'reference'")?reference:JSON.parse(postgresJsonbCanonicalText({reference,source:lastProjection.source,body:edited}));
 }
 else if(sql.includes('static_weekly_continue_regular_week')){
  const [managerId,key,reference,credential,device,access,frame]=args;
  assert.match(key,/^regular-week-next-[a-f0-9]{64}$/);
  assert.deepEqual([managerId,credential,device,access],[manager.manager_id,credentialId,deviceId,'full_access']);
  assert.ok(!repeatResults.has(key));
  const {publicationId,sourceId,versionId,reviewedDigest,frameStart,frameEnd}=reference;
  assert.equal(frame.frameStart,frameStart);assert.equal(frame.frameEnd,frameEnd);
  continued=frame;repeats++;
  result=after={schema:'custodial.regular-week-continuation-receipt.v1',managerId,key,publicationId,sourceId,versionId,
   reviewedDigest,frameStart,frameEnd,status:'PERSISTED_CURRENT',operationId:id(1100+repeats),projectionId:id(1200+repeats),
   authorityRevision:++roster.authorityRevision,publishedThrough:frameEnd,lunchDocumentIdentity:frame.lunchDocument.document_identity};
  publication.authority_revision=roster.authorityRevision;
  repeatResults.set(key,structuredClone({reference,receipt:result}));
 }
 else if(sql.includes('static_weekly_read_regular_week_basis')){
  result={schema:'custodial.regular-week-basis.v1',managerId:args[0],serviceDate:roster.serviceDate,
   ...roster.parentPublication,effectiveStart:args[1],authorityRevision:roster.authorityRevision,
   previousPublishedThrough:plus(args[1],8),publishedThrough:plus(args[1],13),edited,nativeWriterReady:ready};
  if(qualifiedAppointments)result.qualificationDigest=jsonDigest(qualifiedAppointments);
 }
 else if(sql.includes('static_weekly_read_regular_week_outcome')){
  assert.equal(args[0],manager.manager_id);
  assert.deepEqual(args.slice(2),[credentialId,deviceId,expectedAccess]);
  result=structuredClone(saved.get(args[1])??null);
 }
 else if(sql.includes('static_weekly_read_regular_week_frame')){
  const f=continued??lastProjection.frames[0];
  const {publicationId,versionId}=roster.parentPublication;
  const projectionId=after?.projectionId??id(911);
  assert.deepEqual(args,[manager.manager_id,publicationId,f.frameStart,projectionId]);
  result=structuredClone([...saved.values()].find(s=>s.receipt.publicationId===publicationId));
  result.frame={schema:'custodial.regular-week-frame.v1',publicationId,versionId,projectionId,frameStart:f.frameStart,
   revision:after?.authorityRevision??roster.authorityRevision,adapter:f.envelope.adapter.schema,replayDigest:f.envelope.replay_digest};
  if(corruptRead)result.request.coverage.pop();
 }
 else if(sql.includes('static_weekly_read_published_regular_week')){
  result=structuredClone([...saved.values()].find(s=>s.receipt.publicationId===args[1]));
  if(corruptRead)result.request.coverage.pop();
 }
 else if(sql.includes('static_weekly_publish_regular_week')){
  const [actor,key,body,credential,device,access,projection]=args;
  assert.deepEqual([actor,credential,device,access],[manager.manager_id,credentialId,deviceId,expectedAccess]);
  assert.equal(saved.has(key),false);writes++;
  assert.equal(body.schema,'custodial.regular-week-publication.v1');
  assert.equal(projection.schema,'custodial.regular-week-projection.v1');
  assert.equal(projection.frames.length,2);
  for(const [i,frame] of projection.frames.entries()){
   assert.equal(frame.frameStart,plus(body.request.effectiveStart,i*7));
   assert.equal(frame.frameEnd,plus(frame.frameStart,6));
   assert.equal(new Set(frame.envelope.assignments.map(a=>a.service_date)).size,7);
   assert.equal(frame.lunchDocument.loans.length,body.lunches.length);
   assert.ok(frame.envelope.assignments.some(a=>a.status==='open'&&a.owner_person_id===null));
  }
  const {publicationId,versionId,sourceId}=projection;
  const {effectiveStart,binding}=body.request;
  result={schema:'custodial.regular-week-receipt.v1',key,managerId:actor,reviewedDigest:body.reviewedDigest,
    publicationId,versionId,sourceId,effectiveStart,publishedThrough:binding.publishedThrough,
    authorityRevision:binding.authorityRevision+body.qualifiedHireIds.length+2+projection.frames.length+issuedRevisionDelta};
  saved.set(key,structuredClone({request:body,receipt:result}));
  lastProjection=projection;
 }
 else if(sql.includes('static_weekly_read_regular_hires')){
   result={schema:'custodial.regular-hires.v1',managerId:args[0],effectiveStart:args[1],serviceDate:roster.serviceDate,
     ...roster.parentPublication,effectiveStart:args[1],authorityRevision:publication.authority_revision,hires:eligible};
 }
 else if(sql.includes('static_weekly_v3_read_authority_source')){assert.equal(args[0],auth.source_id);result=structuredClone(auth);
  if(args.length===2)result.compiler_input.serviceDate=args[1];}
 else if(sql.includes('static_weekly_v10_list_pending_staffing_commands')){
  const [actor,limit,time,cursor]=args;
  assert.equal(actor,manager.manager_id);assert.equal(limit,100);
  const index=cursor===null?0:pending.findIndex(c=>c.operation_id===cursor)+1;
  if(cursor!==null){assert.ok(index>0);assert.equal(time,pending[index-1].created_at);}
  result={commands:pending.slice(index,index+limit),limit};
 }
 else if(sql.includes('static_weekly_v3_read_publication_source')){
  assert.equal(args[0],publication.publication_id);
  result=structuredClone(publication);result.compiler_input.serviceDate=args[1];
  result.exceptions=dated.filter(e=>!e.serviceDate||(e.serviceDate>=args[1]&&e.serviceDate<=plus(args[1],6)));
  const origin=roster.parentPublication.effectiveStart;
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
 req.url='/static-weekly/regular-week'+query;req.method='GET';req.complete=true;
 req.headers=token?{authorization:'Bearer '+token}:{};
 return new Promise((resolve,reject)=>{
  res.json=body=>{res.emit('finish');resolve({status:res.statusCode,...body});};
  runtime.app.handle(req,res,reject);
 });
}

try{
 reset();
 const request=()=>get('?effective_start='+date);
 const missing=await get();assert.notEqual(missing.status,200);
 assert.notEqual((await get('?effective_start='+date,'')).status,200);
 // Only currently verified Manager scheduling authority can change the regular pattern.
 const delegate={...owner,manager_id:id(52),display_name:'Scheduling Manager',system_key:null,roles:['CUSTODIAL_MANAGER']};
 const delegated=projectManagerSession({auth_mode:'trusted_device',credential_id:credentialId,device_id:deviceId,access_level:'read_only'},delegate);
 const issuedSession=who=>createOpsManagerSession({credentialId,deviceId,manager:who,authMode:'trusted_device',accessLevel:'read_only',maximumAccessLevel:'read_only',env});
 const delegatedSession=issuedSession(delegate);
 assert.equal(delegated.permissions.owner,false);assert.equal(delegated.permissions.regenerate_routes,true);
 const openAs=token=>get('?effective_start='+date,token);
 assert.notEqual((await openAs(issuedSession(owner).token)).status,200);
 manager=delegate;expectedAccess='read_only';
 const opened=await openAs(delegatedSession.token);
 assert.equal(opened.status,200,JSON.stringify(opened).slice(0,250));
 assert.equal(opened.data.binding.managerId,delegate.manager_id);
 manager={...delegate,roles:['CUSTODIAN']};
 assert.notEqual((await openAs(delegatedSession.token)).status,200);
 manager=owner;expectedAccess='full_access';
 const baseline=await request();assert.equal(baseline.status,200,JSON.stringify(baseline).slice(0,250));
 const seed=baseline.data;
 assert.equal(seed.people.length,7);assert.equal(seed.plan.days.length,7);
 assert.equal(seed.binding.publicationId,id(3));assert.equal(seed.binding.authorityRevision,41);
 assert.ok(!JSON.stringify(seed).includes('incumbencies'));
 const body=s=>({schema:'custodial.regular-week-draft.v1',binding:s.binding,effectiveStart:date,sourceDigest:s.sourceDigest,
  people:s.people.map(({id,name})=>({id,name})),plan:structuredClone(s.plan)});
 const publisher=projectManagerSession({auth_mode:'trusted_device',credential_id:credentialId,device_id:deviceId,access_level:'full_access'},manager);
 const verify=request=>cp.checkRegularWeek({manager:publisher,request});
 const draft=body(seed);draft.plan.days[3].shifts.find(s=>s.id===peopleByName('Kathy')).relief=null;
 function peopleByName(name){return seed.people.find(p=>p.name.startsWith(name)).id;}
 const originalReview=await verify(body(seed));
 assert.equal(originalReview.publicationAvailable,false);
 assert.deepEqual(originalReview.publicationHold,{kind:'UNCHANGED'});
 const reply=await verify(draft);
 assert.equal(reply.gaps.length,6);assert.equal(reply.published,false);assert.equal(reply.assignments,323);
 for(const change of [b=>b.binding={...b.binding,authorityRevision:42},b=>b.binding={...b.binding,managerId:id(59)},
   b=>b.people.pop(),b=>b.plan.days[0].shifts[0].id=id(900),b=>b.sourceDigest='a'.repeat(64),b=>b.plan.days[0].shifts.pop(),b=>b.published=true]){
  const bad=structuredClone(draft);change(bad);await assert.rejects(verify(bad));
 }
 // A count of people, assignments or gaps cannot establish a whole week.
 assert.deepEqual(reply.areaMinutes,{total:100020,assigned:99660,uncovered:360});
 const cleared=body(seed),emptyDay=cleared.plan.days[3];
 emptyDay.shifts=[];
 for(const rows of Object.values(emptyDay.areas))for(const row of rows)row.owner=null;
 const uncovered=await verify(cleared);
 const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
 const lost=Object.values(seed.plan.days[3].areas).reduce((n,rows)=>
  n+minutes(seed.windows[3].end)-minutes(rows[0].start),0);
 assert.equal(uncovered.counts[3],0);assert.equal(uncovered.gaps.length,23);
 assert.deepEqual(uncovered.areaMinutes,{total:100020,assigned:100020-lost,uncovered:lost});
 const split=body(seed),sections=split.plan.days[0].areas.TETON;
 sections.splice(1,0,{start:'06:00',owner:null},{start:'06:15',owner:sections[0].owner},
  {start:'06:25',owner:null},{start:'06:45',owner:sections[0].owner});
 const divided=await verify(split);
 assert.deepEqual(divided.gaps.map(g=>[g.date,g.area,g.start,g.end]),[
  ['2027-01-11','TETON','06:00','06:15'],['2027-01-11','TETON','06:25','06:45']]);
 assert.deepEqual(divided.areaMinutes,{total:100020,assigned:99985,uncovered:35});
 console.log('PASS 100020 area-minutes, six lunch gaps, 23 unstaffed areas and split gaps with retained coverage');
 // The date is a Tuesday. Monday is the last day under review, normally
 // off for this employee. The first inactive date is exclusive.
 const extra=body(seed),addId=peopleByName('Kathy');
 const assigned=extra.plan.days[0].shifts;
 assert.ok(!assigned.some(s=>s.id===addId));
 assigned.push({id:addId,start:'07:00',end:'16:00',lunch:'11:00',relief:null});
 for(const area of ['WEST_ADMIN','EAST_ADMIN'])extra.plan.days[0].areas[area][0].owner=addId;
 assert.equal((await verify(extra)).counts[0],7);
 const position=seed.people.find(p=>p.id===addId).position;
 const onFile=()=>roster.employees.find(e=>e.employeeId===addId);
 const leaves=()=>at(position).incumbencies[0];
 leaves().effectiveEnd='2027-01-11';
 const closed=body((await request()).data);
 closed.plan=extra.plan;
 await assert.rejects(verify(closed),{code:'regular_week_basis_changed'},'An added shift cannot outlast the appointment');
 reset();
 leaves().effectiveEnd='2027-01-12';
 const finalDay=body((await request()).data);finalDay.plan=extra.plan;
 const shortAppointment=await verify(finalDay);
 assert.equal(shortAppointment.counts[0],7);
 assert.deepEqual(shortAppointment.publicationHold,{kind:'APPOINTMENT'});
 reset();
 for(const alter of [()=>onFile().active=false,()=>onFile().displayName='Different person',
   ()=>roster.employees.push({...onFile()}),()=>roster.employees.splice(roster.employees.indexOf(onFile()),1)]){
  alter();await assert.rejects(verify(extra),{code:'regular_week_basis_changed'});reset();
 }
 console.log('PASS added shift on employment boundary, prior day, inactive, renamed, duplicate and absent staff records');
 for(const n of [0,1]){
  eligible.push({hireId:id(800+n),employeeId:id(810+n),slotId:ordinary[n],displayName:'New employee '+n,effectiveStart:date});
  const res=await request();assert.equal(res.status,200);assert.equal(res.data.people.length,8+n);
  await assert.rejects(verify(draft));
  const candidate=body(res.data),day=candidate.plan.days[0],hire=eligible[n];
  day.shifts.push({id:hire.employeeId,start:'08:00',end:'17:00',lunch:'12:00',relief:peopleByName('Karen')});
  day.areas.EXPO[0].owner=hire.employeeId;
  if(!n){
   // An uninterrupted lunch leaves only two productive minutes. The
   // inherited EXPO effort on the first segment alone exceeds the cap.
   const short=structuredClone(candidate),m=short.plan.days[0];
   Object.assign(m.shifts.at(-1),{end:'09:02',lunch:'08:01',relief:null});
   m.areas.EXPO=[{start:'08:00',owner:hire.employeeId},{start:'09:02',owner:null}];
   const overload=await verify(short);
   assert.equal(overload.publicationAvailable,false,'over-budget new hire must be stopped during review');
   assert.deepEqual(overload.publicationHold,{kind:'WORK_LIMIT',employeeIds:[hire.employeeId]});
   assert.equal(overload.lunches,36);
   m.areas.EXPO=[{start:'08:00',owner:null}];
   const released=await verify(short);
   assert.equal(released.publicationAvailable,true);
   assert.deepEqual(released.gaps.filter(g=>g.area==='EXPO'&&g.date==='2027-01-11').map(g=>[g.start,g.end]),[['08:00','17:00']]);
   console.log('PASS new appointment workload held, exact gap after explicit release');
  }
  const checked=await verify(candidate);
  assert.equal(checked.counts[0],7);assert.equal(checked.published,false);
 }
 eligible[1].slotId=eligible[0].slotId;assert.notEqual((await request()).status,200);
 eligible=[];roster.authorityRevision++;assert.notEqual((await request()).status,200);
 console.log('PASS manager-only effective week, altered source, stale edits, exact gaps and appointed hires');
 reset();eligible=[];
 const operator={manager_id:manager.manager_id,manager_display_name:'Fixture',credential_id:credentialId,
  device_id:deviceId,access_level:'full_access'};
 const prior=body((await request()).data);
 prior.plan.days[3].shifts.find(s=>s.id===peopleByName('Kathy')).relief=null;
 const preview=await verify(prior);
 assert.equal(preview.binding.publishedThrough,plus(date,13));
 assert.equal(preview.publicationAvailable,true);
 assert.deepEqual(preview.openings.map(x=>x.area),['CHINA','EVENT_CENTER']);
 const key='regular-week-'+id(474);
 const command={key,qualifiedHireIds:[],reviewedDigest:preview.reviewedDigest,request:prior};
 const issue=(input=command,who=publisher)=>cp.publishRegularWeek({manager:who,body:input});
 const lookup=()=>cp.readRegularWeekOutcome({manager:publisher,key});
 assert.equal((await lookup()).state,'NOT_FOUND');
 // The existing week starts on Wednesday. A Tuesday replacement touches
 // three old frames, including one day after the new two-week horizon.
 dated=[-1,0,6,13,13,14].map(n=>({serviceDate:plus(date,n),reason:'private staffing reason'}));
 const held=await verify(prior);
 assert.equal(held.publicationAvailable,false,'Do not offer a replacement that would discard staffing changes');
 assert.deepEqual(held.publicationHold,{kind:'STAFFING',acceptedDates:[0,6,13,14].map(n=>plus(date,n)),pendingRanges:[]});
 assert.ok(!JSON.stringify(held).includes('private staffing reason'));
 assert.deepEqual(held.gaps,preview.gaps);
 await assert.rejects(issue(),{code:'regular_week_publication_conflict'});
 dated=dated.slice(0,1);
 pending=Array.from({length:100},(_,n)=>commandAt(n,plus(date,-2),plus(date,-1)));
 assert.equal((await verify(prior)).publicationAvailable,true,'Completed earlier work must not block a replacement');
 pending.push(commandAt(100,plus(date,-1),date),{...commandAt(101,plus(date,21),plus(date,23)),state:'PREPARING'});
 const paused=await verify(prior);
 assert.equal(paused.publicationAvailable,false);
 assert.deepEqual(paused.publicationHold,{kind:'STAFFING',acceptedDates:[],pendingRanges:[
  {start:plus(date,-1),end:date},{start:plus(date,21),end:plus(date,23)}]});
 await assert.rejects(issue(),{code:'regular_week_publication_conflict'});
 pending=[commandAt(1,date,'2027-02-29')];await assert.rejects(verify(prior),{code:'regular_week_basis_changed'});
 pending=[];dated=[{}];await assert.rejects(verify(prior),{code:'regular_week_basis_changed'});
 dated=[];assert.equal(writes,0);
 assert.equal((await verify(prior)).publicationAvailable,true,'Uncovered work remains publishable');
 console.log('PASS effective frame edges, pending staffing cursor, private details, expired exceptions and write-time recheck');
 await assert.rejects(issue({...command,reviewedDigest:'1'.repeat(64)}));
 await assert.rejects(issue({...command,qualifiedHireIds:[id(800)]}));
 await assert.rejects(issue({...command,qualifiedHireIds:undefined}));
 await assert.rejects(issue({...command,key:'invalid'}));
 await assert.rejects(issue({...command,projection:{}}));
 await assert.rejects(issue(command,projectManagerSession({...operator,access_level:'read_only'},owner)));
 await assert.rejects(issue(command,{...operator,read_only:true,permissions:undefined}));
 const tampered=structuredClone(command);tampered.request.plan.days[3].shifts[0].relief=null;
 if(!assertSafeDifferent(tampered,command))tampered.request.plan.days[0].shifts[0].relief=null;
 function assertSafeDifferent(a,b){return JSON.stringify(a)!==JSON.stringify(b);}
 await assert.rejects(issue(tampered));
 ready=false;
 const noWriter=await verify(prior);
 assert.equal(noWriter.publicationAvailable,false);
 assert.deepEqual(noWriter.publicationHold,{kind:'WRITER'});
 await assert.rejects(issue());ready=true;
 assert.equal(writes,0);
 // A mismatch on the independent read must abort, even if the writer
 // returned a structurally valid receipt. Simulate the transaction rollback.
 corruptRead=true;
 await assert.rejects(issue(),{code:'regular_week_publication_conflict'});
 assert.equal(calls.at(-1),'rollback');
 saved.delete(key);writes=0;corruptRead=false;
 // Equal replies from the writer and the independent read can still describe
 // an impossible original revision. A refusal must roll back this attempt.
 issuedRevisionDelta=-1;
 await assert.rejects(issue(),{code:'regular_week_publication_conflict'});
 assert.equal(calls.at(-1),'rollback');
 assert.equal(writes,1);
 saved.delete(key);writes=0;issuedRevisionDelta=0;
 const published=await issue();
 assert.equal(published.receipt.authorityRevision,prior.binding.authorityRevision+4);
 assert.equal(published.state,'PUBLISHED');assert.equal(published.receipt.key,key);
 assert.equal(published.request.plan.days.length,7);assert.equal(published.gaps.length,6);
 assert.equal(published.openings.length,2);
 assert.equal(published.issuedGaps.length,16);
 assert.ok(published.issuedGaps.every(g=>g.areaName&&g.date>=date&&g.date<=plus(date,13)));
 assert.equal(published.issuedGaps.filter(g=>g.date>plus(date,6)).length,8);
 assert.equal(writes,1);
 assert.deepEqual(await lookup(),published);
 assert.deepEqual(await issue(),published);
 await assert.rejects(issue(tampered));assert.equal(writes,1);
 const readback=await get('/outcome?key='+key);
 assert.equal(readback.status,200);assert.deepEqual(readback.data,published);
 assert.notEqual((await get('/outcome?key='+key,'')).status,200);
 // A retry checks the original transaction, even after a newer revision.
 // Do not report success or submit another schedule on damaged history.
 const entry=saved.get(key),accepted=entry.receipt.authorityRevision;
 for(const value of [prior.binding.authorityRevision+1,accepted-1,accepted+1]){
  entry.receipt.authorityRevision=value;
  await assert.rejects(lookup(),{code:'regular_week_publication_conflict'});
  await assert.rejects(issue(),{code:'regular_week_publication_conflict'});
  const reply=await get('/outcome?key='+key);
  assert.equal(reply.status,409);assert.equal(reply.ok,false);
  assert.equal(Object.hasOwn(reply,'data'),false);
  assert.equal(writes,1);
 }
 entry.receipt.authorityRevision=accepted;
 assert.deepEqual(await lookup(),published);
 // Recovery must check the approved plan even when the stored digest and
 // receipt agree with each other. A missing lunch or gap cannot disappear.
 const missed=[];
 for(const [label,alter] of [
  ['missing lunch',b=>b.lunches.pop()],
  ['lost gap',b=>{
   const i=b.coverage.findIndex(c=>c.kind==='uncovered'&&c.weekday!==1);
   assert.ok(i>=0);b.coverage.splice(i,1);
  }],
  ['changed service window',b=>b.windows[0].end='18:00'],
  ['exchanged positions',b=>{
   const [a,c]=b.people;[a.position,c.position]=[c.position,a.position];
  }]
 ]){
  const changed=structuredClone(entry),b=changed.request;
  alter(b);
  const {request,coverage,lunches}=b;
  b.reviewedDigest=changed.receipt.reviewedDigest=jsonDigest({request,coverage,lunches});
  saved.set(key,changed);
  const result=await get('/outcome?key='+key);
  if(result.status!==409||result.ok||Object.hasOwn(result,'data'))missed.push(label);
  assert.equal(writes,1);
 }
 saved.set(key,entry);
 assert.deepEqual(await lookup(),published);
 // Use internally consistent saved inputs. A later replacement may start
 // after all prior dates, but must cover the entire remaining prior horizon.
 for(const [last,weeks,ok] of [[-8,1,true],[6,1,true],[7,2,true],[13,2,true],[14,3,true],
   [6,2,false],[7,1,false],[14,2,false]]){
  const record=structuredClone(entry),{request:b,receipt}=record;
  const {request,coverage,lunches}=b;
  request.binding.previousPublishedThrough=plus(date,last);
  request.binding.publishedThrough=receipt.publishedThrough=plus(date,weeks*7-1);
  b.reviewedDigest=receipt.reviewedDigest=jsonDigest({request,coverage,lunches});
  receipt.authorityRevision=prior.binding.authorityRevision+2+weeks;
  saved.set(key,record);
  if(ok){
   const recovered=await lookup();
   assert.equal(recovered.issuedGaps.length,weeks*8);
   assert.equal(recovered.receipt.authorityRevision,receipt.authorityRevision);
  }else await assert.rejects(lookup(),{code:'regular_week_publication_conflict'});
  assert.equal(writes,1);
 }
 saved.set(key,entry);
 assert.deepEqual(await lookup(),published);
 console.log('PASS one to three original frames including exact boundaries and dates beyond the previous week');
 console.log('PASS refuse a matching bad write, three invalid saved revisions and every retry without another publication');
 const damaged=structuredClone(saved.get(key));saved.get(key).request.coverage.pop();
 await assert.rejects(lookup());saved.set(key,damaged);
 roster.authorityRevision++;
 assert.deepEqual(await issue(),published);
 await assert.rejects(issue({...command,key:'regular-week-'+id(475)}));assert.equal(writes,1);
 console.log('PASS authority, exact dates, two frames, atomic reread, stale review, ineligible role, original receipt recovery');
 reset();eligible=[];edited=null;
 manager=delegate;expectedAccess='read_only';
 const delegatedDraft=body(opened.data);
 delegatedDraft.plan.days[3].shifts.find(s=>s.id===peopleByName('Kathy')).relief=null;
 pending=[commandAt(0,plus(date,7),plus(date,12)),{...commandAt(1,date,date),prepared_by_manager_id:delegate.manager_id}];
 const restricted=await cp.checkRegularWeek({manager:delegated,request:delegatedDraft});
 assert.equal(restricted.publicationAvailable,false);
 assert.deepEqual(restricted.publicationHold,{kind:'STAFFING',acceptedDates:[],pendingRanges:[{start:date,end:date}],otherPending:true});
 pending=[];
 const delegatedPreview=await cp.checkRegularWeek({manager:delegated,request:delegatedDraft});
 const delegatedKey='regular-week-'+id(479);
 const delegatedCommand={key:delegatedKey,reviewedDigest:delegatedPreview.reviewedDigest,request:delegatedDraft,qualifiedHireIds:[]};
 await assert.rejects(issue(command,delegated));
 let delegatedResult;
 if(process.argv.includes('--scheduling-http')){
  // Exercise both POSTs through the real request and lease middleware on loopback.
  const {createServer}=await import('node:http');
  let begins=0,releases=0;
  const local=createStaticWeeklyControlPlaneRuntime({env,database,controlPlane:cp,datedTransitionController:null,trustedDeviceStore:store,
   supabase:{async rpc(name){
    if(name==='custodial_begin_application_mutation_lease'){
     begins++;return {data:{mutations_paused:false,state:'READY',authority_generation:0,restore_id:null},error:null};
    }
    if(name==='custodial_release_application_mutation_lease')releases++;
    else assert.equal(name,'custodial_heartbeat_application_mutation_lease');
    return {data:true,error:null};
   }}});
  const server=createServer(local.app);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  try{
   const send=async(path,request)=>{
    const reply=await fetch('http://127.0.0.1:'+server.address().port+'/static-weekly/'+path,{
     method:request?'POST':'GET',headers:{authorization:'Bearer '+delegatedSession.token,'content-type':'application/json'},
     body:request?JSON.stringify(request):undefined});
    return {status:reply.status,body:await reply.json()};
   };
   const review=await send('regular-week/review',delegatedDraft);
   assert.equal(review.status,200);assert.equal(review.body.data.reviewedDigest,delegatedPreview.reviewedDigest);
   assert.equal(writes,1);
   const first=await send('regular-week/publish',delegatedCommand);
   assert.equal(first.status,200);
   delegatedResult=first.body.data;
   assert.equal(delegatedResult.state,'PUBLISHED');
   assert.equal(delegatedResult.receipt.key,delegatedKey);
   assert.equal(writes,2);
   const replay=await send('regular-week/publish',delegatedCommand);
   assert.equal(replay.status,200);assert.deepEqual(replay.body.data,delegatedResult);
   assert.equal(writes,2);
   assert.equal(begins,3);assert.equal(releases,3);
   assert.equal((await send('regular-hires?effective_start='+date)).status,403);
   manager={...delegate,roles:['CUSTODIAN']};
   for(const [path,input] of [['regular-week/review',delegatedDraft],['regular-week/publish',delegatedCommand],
     ['regular-week/outcome?key='+delegatedKey,null]]){
    assert.ok([401,403].includes((await send(path,input)).status));
   }
   assert.equal(begins,releases);
   console.log('PASS Manager scheduling HTTP review, direct publication and exact retry, settled leases, separate personnel controls and custodian denial');
  }finally{manager=delegate;await new Promise(resolve=>server.close(resolve));}
 }else delegatedResult=await issue(delegatedCommand,delegated);
 assert.equal(delegatedResult.receipt.managerId,delegate.manager_id);
 assert.equal(delegatedResult.issuedGaps.length,16);
 assert.deepEqual(await issue(delegatedCommand,delegated),delegatedResult);
 const delegatedOutcome=()=>get('/outcome?key='+delegatedKey,delegatedSession.token);
 assert.deepEqual((await delegatedOutcome()).data,delegatedResult);
 const denied={...delegated,permissions:{...delegated.permissions,regenerate_routes:false}};
 assert.throws(()=>cp.checkRegularWeek({manager:denied,request:delegatedDraft}),{code:"static_weekly_named_manager_required"});
 await assert.rejects(issue(delegatedCommand,denied));
 await assert.rejects(cp.readRegularWeekOutcome({manager:denied,key:delegatedKey}));
 revoked=true;assert.notEqual((await delegatedOutcome()).status,200);revoked=false;
 manager=owner;expectedAccess='full_access';
 assert.equal(writes,2);
 console.log('PASS scheduling manager without admin rights, matching receipt, no custodian, view-only or revoked access');
 // No one on Thursday. The native work is open, there are no relief
 // recipients or shift rows that day and all other days remain intact.
 reset();eligible=[];edited=null;
 const noStaff=body((await request()).data);
 noStaff.plan=structuredClone(cleared.plan);
 const gapsOnly=await verify(noStaff);
 const closedCmd={key:'regular-week-'+id(487),request:noStaff,reviewedDigest:gapsOnly.reviewedDigest,qualifiedHireIds:[]};
 const closedResult=await issue(closedCmd);
 for(const {frameStart,envelope,lunchDocument} of lastProjection.frames){
  const missing=envelope.assignments.filter(a=>a.day_of_week===4);
  assert.equal(new Set(missing.map(a=>a.work_snapshot.locationCodeSnapshot)).size,23);
  assert.ok(missing.every(a=>!a.owner_person_id&&!a.owner_slot_id&&!a.work_snapshot.manualBaseOwnerSlotId&&a.status==='open'));
  assert.ok(lunchDocument.loans.every(l=>l.day_of_week!==4));
  assert.ok(envelope.authority.projectionAvailability.every(a=>a.dayOfWeek!==4));
  assert.ok(closedResult.issuedGaps.some(g=>g.date>=frameStart&&g.start==='07:00'));
 }
 console.log('PASS all 23 Thursday groups explicitly uncovered, no synthetic employees or relief alerts');
 reset();eligible=[];edited=null;
 // The later handoff owner starts lunch while still holding this area.
 // Its relief responsibility must never be attached to the morning owner.
 const inherited=body((await request()).data),monday=inherited.plan.days[0];
 const reliefOwner=monday.shifts.find(s=>s.lunch==='10:30'&&s.end==='17:00'&&s.id!==monday.areas.EXPO[0].owner);
 assert.ok(reliefOwner?.relief);
 monday.areas.EXPO.push({start:'10:25',owner:reliefOwner.id});
 const handoffReview=await verify(inherited);
 await issue({key:'regular-week-'+id(488),request:inherited,reviewedDigest:handoffReview.reviewedDigest,qualifiedHireIds:[]});
 for(const {envelope} of lastProjection.frames){
  const cover=envelope.assignments.find(a=>a.day_of_week===1&&a.work_snapshot.locationCodeSnapshot==='EXPO'
   &&a.explanation.kind==='relief'&&a.work_snapshot.window.start==='10:30');
  assert.equal(cover.owner_person_id,reliefOwner.relief);
  assert.equal(cover.baseline_owner_person_id,reliefOwner.id);
  assert.equal(cover.work_snapshot.manualBaseOwnerSlotId,cover.baseline_owner_slot_id);
 }
 console.log('PASS inherited lunch duty retains its actual normal owner across a handoff');
 reset();
 // Both positions can also be filled in one publication. Feed the
 // appointments in reverse slot order and keep the requested identities.
 {
  const before=writes;
  eligible=ordinary.map((slotId,i)=>({
   hireId:id(830+i),employeeId:id(840+i),slotId,displayName:'New person '+i,effectiveStart:date
  })).sort((a,b)=>b.slotId.localeCompare(a.slotId));
  assert.equal(eligible.length,2);
  const opened=await get('?effective_start='+date);
  assert.equal(opened.status,200);
  const draft=body(opened.data),day=draft.plan.days[0];
  for(const [i,h] of eligible.entries()){
   day.shifts.push({id:h.employeeId,start:'08:00',end:'17:00',lunch:'12:00',relief:peopleByName('Karen')});
   day.areas[i?'AQUARIUM':'EXPO'][0].owner=h.employeeId;
  }
  const checked=await verify(draft);
  assert.equal(checked.publicationAvailable,true);
  const cmd={key:'regular-week-'+id(499),request:draft,reviewedDigest:checked.reviewedDigest,
   qualifiedHireIds:eligible.map(p=>p.hireId).sort()};
  const both=await issue(cmd);
  assert.equal(both.receipt.authorityRevision,draft.binding.authorityRevision+6);
  const packet=saved.get(cmd.key).request;
  for(const h of eligible){
   const person=packet.people.find(p=>p.id===h.employeeId);
   assert.equal(person.position,h.slotId);assert.equal(person.hireId,h.hireId);
   assert.ok(packet.lunches.some(l=>l.owner===person.id));
  }
  assert.deepEqual(await cp.readRegularWeekOutcome({manager:publisher,key:cmd.key}),both);
  assert.deepEqual(await issue(cmd),both);
  assert.equal(writes,before+1);
  console.log('PASS two hires in one publication, both positions and lunches retained on retry');
 }
 // Exercise a second admission against an edited publication. Retaining
 // the original plan for eligibility must not reset the first hire's work.
 const startCount=writes;
 const proof=()=>placementSources.map(({source,sourceId,publicationId},i)=>{
   const slotId=ordinary[i];
   const {personId:employeeId,displayName,effectiveStart}=source.slots.find(s=>s.id===slotId).incumbencies[0];
   const templates=source.version.slotAvailability.filter(a=>a.slotId===slotId).map(a=>({
    dayOfWeek:a.dayOfWeek,qualifications:a.qualifications,qualificationProvenance:a.qualificationProvenance,
    restrictions:a.restrictions,restrictionProvenance:a.restrictionProvenance,
    maxServiceEffortMinutes:a.maxServiceEffortMinutes,maxServiceEffortProvenance:a.maxServiceEffortProvenance
   }));
   return {employeeId,displayName,slotId,active:true,qualification:{incumbencyId:id(940+i),effectiveStart,
    publicationId,sourceId,sourceDigest:jsonDigest(source),reviewedDigest:source.version.regularWeekRevision.reviewedDigest,templates}};
  });
 for(let n=0;n<2;n++){
  const start=plus(date,n*7);
  const hire={hireId:id(800+n),employeeId:id(810+n),slotId:ordinary[n],displayName:'Appointment '+n,effectiveStart:start};
  eligible=[hire];
  const opened=await get('?effective_start='+start);
  assert.equal(opened.status,200,JSON.stringify(opened).slice(0,180));
  const next=opened.data;
  assert.equal(next.people.length,8+n);
  assert.deepEqual(next.people.filter(p=>p.hireId).map(p=>p.hireId),[hire.hireId]);
  const entry={...body(next),effectiveStart:start,plan:structuredClone(next.savedPlan??next.plan)};
  const unchanged=await verify(entry);assert.equal(unchanged.changes,0);assert.equal(unchanged.publicationAvailable,false);
  assert.deepEqual(unchanged.publicationHold,{kind:'HIRE_SHIFT'});
  if(n)assert.equal(entry.plan.days[0].areas.EXPO[0].owner,id(810));
  const day=entry.plan.days[0];
  day.shifts.push({id:hire.employeeId,start:'08:00',end:'17:00',lunch:'12:00',relief:peopleByName('Karen')});
  day.areas[n?'AQUARIUM':'EXPO'][0].owner=hire.employeeId;
  const checked=await verify(entry);
  assert.equal(checked.publicationAvailable,true);
  if(n){
   // The successor can present a confirmed eighth and a pending ninth
   // together. Only the latter can require approval or another placement.
   qualifiedAppointments=proof();
   const mixed=(await get('?effective_start='+start)).data;
   assert.deepEqual(mixed.people.filter(p=>p.hireId).map(p=>p.hireId),[hire.hireId]);
   const draft={...body(mixed),effectiveStart:start,plan:structuredClone(entry.plan)};
   assert.equal(draft.binding.qualificationDigest,jsonDigest(qualifiedAppointments));
   const approved=await verify(draft);
   assert.equal(approved.publicationAvailable,true);
   assert.notEqual(approved.reviewedDigest,checked.reviewedDigest);
   await assert.rejects(issue({request:draft,key:'regular-week-'+id(553),reviewedDigest:approved.reviewedDigest,
    qualifiedHireIds:[id(800),hire.hireId]}));
   qualifiedAppointments=null;
  }
  const cmd={request:entry,key:'regular-week-'+id(501+n),reviewedDigest:checked.reviewedDigest,qualifiedHireIds:[hire.hireId]};
  for(const ids of [[],[id(999)],[hire.hireId,hire.hireId]])await assert.rejects(issue({...cmd,qualifiedHireIds:ids}));
  const published=await issue(cmd);
  assert.equal(published.receipt.authorityRevision,entry.binding.authorityRevision+5);
  const acceptedEntry=saved.get(cmd.key);
  // Positions and hire markers aren't in the draft's employee list. An
  // invalid match must never turn a retry into another publication.
  for(const [label,alter] of [
   ['duplicate position',p=>p.at(-1).position=p[0].position],
   ['missing position',p=>delete p.at(-1).position],
   ['hire on original employee',p=>{p[0].hireId=p.at(-1).hireId;delete p.at(-1).hireId;}],
   ...(n?[['hire on previously placed employee',p=>{p[7].hireId=p[8].hireId;delete p[8].hireId;}]]:[])
  ]){
   const changed=structuredClone(acceptedEntry);
   alter(changed.request.people);
   saved.set(cmd.key,changed);
   const result=await get('/outcome?key='+cmd.key);
   const what=(8+n)+' people, '+label;
   if(result.status!==409||result.ok||Object.hasOwn(result,'data'))missed.push(what+' lookup');
   try{await issue(cmd);missed.push(what+' retry');}
   catch(error){assert.equal(error.code,'regular_week_publication_conflict');}
   assert.equal(writes,startCount+n+1);
  }
  saved.set(cmd.key,acceptedEntry);
  assert.deepEqual(await cp.readRegularWeekOutcome({manager:publisher,key:cmd.key}),published);
  assert.deepEqual(await issue(cmd),published);
  assert.equal(writes,startCount+n+1);
  if(n===1){
   assert.deepEqual(missed,[]);
   console.log('PASS recovered seven, eight and nine people, no lost gaps, lunches, swapped positions or transferred appointments');
  }
  const duplicate=structuredClone(acceptedEntry);
  duplicate.request.people.find(person=>!person.hireId).hireId=hire.hireId;
  duplicate.request.qualifiedHireIds.push(hire.hireId);
  duplicate.receipt.authorityRevision++;
  saved.set(cmd.key,duplicate);
  await assert.rejects(cp.readRegularWeekOutcome({manager:publisher,key:cmd.key}),{code:'regular_week_publication_conflict'});
  saved.set(cmd.key,acceptedEntry);
  acceptedEntry.receipt.authorityRevision--;
  await assert.rejects(issue(cmd),{code:'regular_week_publication_conflict'});
  acceptedEntry.receipt.authorityRevision++;
  assert.equal(writes,startCount+n+1);
  assert.deepEqual(await issue(cmd),published);
  await assert.rejects(issue({...cmd,qualifiedHireIds:[]}));
  const {publicationId,versionId,sourceId,authorityRevision,effectiveStart}=published.receipt;
  placementSources.push(lastProjection);
  const {source,frames,document}=lastProjection;
  assert.equal(source.version.vacantSlotIds.length,1-n);
  assert.equal(document.slot_availability.length,36+n);
  assert.equal(source.version.regularWeekRevision.people.length,8+n);
  assert.equal(source.version.lunchCoveragePolicy.loans.length,36+n);
  assert.ok(document.assignments.every(row=>row.workload_points>0));
  for(const {envelope,lunchDocument} of frames){
   assert.ok(envelope.assignments.some(a=>a.owner_person_id===hire.employeeId));
   assert.ok(envelope.assignments.every(a=>a.status==='assigned'||!a.baseline_owner_person_id&&!a.owner_person_id&&!a.owner_slot_id));
   assert.ok(lunchDocument.responsibilities.every(a=>!a.creates_deep_clean));
   assert.equal(lunchDocument.notification_intents.length%2,0);
  }
  edited=structuredClone(saved.get(cmd.key).request);
  const nextFrame=plus(edited.request.binding.publishedThrough,1);
  for(const change of [
   b=>b.openings.pop(),b=>b.windows[0].end='18:00',b=>b.people.at(-1).position=b.people[0].position,
   b=>{b.people[n?7:0].hireId=b.people.at(-1).hireId;delete b.people.at(-1).hireId;},
   (_,s)=>s.version.slotAvailability[0].shift.start='03:00',
   (_,s)=>s.version.slotAvailability.pop(),(_,s)=>s.version.assignments[0].window.end='23:00',
   (_,s)=>s.version.slotAvailability[0].lunch.start='04:00',(_,s)=>s.exceptions.push({}),
   (_,s)=>s.slots.find(x=>x.id===hire.slotId).incumbencies[0].effectiveEnd=plus(nextFrame,6)
  ]){
   const b=structuredClone(edited),copy=structuredClone(source);
   change(b,copy);
   assert.throws(()=>regularFrames.prepareRegularContinuation(b,copy,nextFrame),String(change));
  }
  for(const f of frames){
   assert.deepEqual(regularFrames.rebuildRegularFrame(edited,source,f.frameStart),f);
  }
  roster.parentPublication={publicationId,sourceId,versionId,effectiveStart};
  roster.serviceDate=start;roster.authorityRevision=authorityRevision;
  // The legacy transition roster is deliberately limited to its original participants.
  at(hire.slotId).incumbencies.push({personId:hire.employeeId,displayName:hire.displayName,effectiveStart:start,effectiveEnd:null,incumbencyId:id(940+n)});
  auth={source_id:sourceId,compiler_input:structuredClone(source)};
  publication={source_id:sourceId,version_id:versionId,publication_id:publicationId,authority_revision:authorityRevision,compiler_input:structuredClone(source)};
  const selected=plus(start,2);
  const current=await cp.getManagerSnapshot({manager:operator,weekStart:selected});
  assert.equal(current.approved_manual_period?.regularWeekDigest,checked.reviewedDigest);
  assert.equal(current.approved_manual_period.frameStart,start);
  assert.equal(current.approved_manual_schedule.days.length,7);
  assert.equal(current.approved_manual_schedule.uncoveredWindows.length,published.gaps.length+published.openings.length);
  const openedSource=await cp.getRosterSourceDetails({manager:operator,sourceId,effectiveStart:selected,expectedRevision:authorityRevision});
  assert.equal(openedSource.week_start,start);
  assert.equal(openedSource.compiler_input.version.regularWeekRevision.reviewedDigest,checked.reviewedDigest);
  assert.deepEqual(openedSource.initial_fill_slot_ids??[],[]);
  const last=frames[0].envelope.assignments.at(-1);
  last.projection_id=id(933);
  await assert.rejects(cp.getManagerSnapshot({manager:operator,weekStart:selected}));
  delete last.projection_id;
  const owned=frames[0].envelope.assignments.find(r=>r.owner_person_id===hire.employeeId);
  const startTime=owned.work_snapshot.window.start;
  owned.work_snapshot.window.start='00:01';
  await assert.rejects(cp.getManagerSnapshot({manager:operator,weekStart:selected}));
  owned.work_snapshot.window.start=startTime;
  changeLunch=doc=>{if(doc.loans.length)doc.loans[0].coverage_end='23:59';};
  await assert.rejects(cp.getManagerSnapshot({manager:operator,weekStart:selected}));
  changeLunch=doc=>{doc.loans.reverse();doc.responsibilities.reverse();};
  assert.equal((await cp.getManagerSnapshot({manager:operator,weekStart:selected})).approved_manual_schedule.days.length,7);
  changeLunch=null;
 }
 eligible=[];
 const recheck=()=>get('?effective_start='+plus(date,14));
 assert.equal((await recheck()).data.people.length,9);
 assert.deepEqual((await recheck()).data.savedPlan,edited.request.plan);
 for(changeAppointments of [a=>a.pop(),a=>a[0].active=false,a=>a[0].employeeId=id(123),a=>a[0].slotId=a[1].slotId,
   a=>a[1].displayName='Replaced',a=>a.push({...a[0]})])assert.notEqual((await recheck()).status,200);
 changeAppointments=null;
 // A placed hire may have a whole recurring revision with no shifts.
 // Reintroducing that employee needs an actual qualification source.
 {
  const original={roster,auth,publication,edited,lastProjection};
  roster=structuredClone(roster);
  const planFor=async effectiveStart=>{
   const opened=await get('?effective_start='+effectiveStart);
   assert.equal(opened.status,200);
   return {...body(opened.data),effectiveStart,plan:structuredClone(opened.data.savedPlan)};
  };
  const parked=await planFor(plus(date,21)),day=parked.plan.days[0];
  const shift=day.shifts.find(s=>s.id===id(810));
  const originalHire=await cp.readRegularWeekOutcome({manager:publisher,key:'regular-week-'+id(501)});
  const returning=peopleByName('Kathy');
  replaceShift(day,shift.id,null);
  const withOriginalWorker=structuredClone(parked.plan);
  for(const d of parked.plan.days)replaceShift(d,returning,null);
  const check=await verify(parked);
  assert.equal(check.publicationAvailable,true);
  assert.deepEqual(check.losingQualificationIds,[shift.id]);
  const key='regular-week-'+id(515);
  const {receipt}=await issue({key,request:parked,reviewedDigest:check.reviewedDigest,qualifiedHireIds:[]});
  const {publicationId,versionId,sourceId,effectiveStart,authorityRevision}=receipt;
  edited=structuredClone(saved.get(key).request);
  roster.parentPublication={publicationId,versionId,sourceId,effectiveStart};
  roster.serviceDate=effectiveStart;
  roster.authorityRevision=authorityRevision;
  auth={source_id:sourceId,compiler_input:structuredClone(lastProjection.source)};
  publication={...auth,version_id:versionId,publication_id:publicationId,authority_revision:authorityRevision};
  const back=await planFor(plus(date,35));
  assert.ok(back.plan.days.every(d=>d.shifts.every(s=>s.id!==returning&&s.id!==shift.id)));
  const supported={...back,plan:withOriginalWorker};
  back.plan=structuredClone(withOriginalWorker);
  back.plan.days[0].shifts.push(shift);
  back.plan.days[0].areas.EXPO[0].owner=shift.id;
  const next=await verify(back),before=writes;
  for(const ids of [[],[id(800)]]){
   await assert.rejects(issue({key:'regular-week-'+id(516),request:back,reviewedDigest:next.reviewedDigest,qualifiedHireIds:ids}));
  }
  assert.equal(writes,before);
  assert.equal(next.publicationAvailable,false);
  assert.deepEqual(next.publicationHold,{kind:'QUALIFICATION',employeeIds:[shift.id]});
  // The original reference survives a gap, and the second placed
  // hire retains a shift. Neither needs another appointment or approval.
  const readyAgain=await verify(supported);
  assert.equal(readyAgain.publicationAvailable,true);
  assert.equal(readyAgain.losingQualificationIds,undefined);
  const resume={key:'regular-week-'+id(517),request:supported,reviewedDigest:readyAgain.reviewedDigest,qualifiedHireIds:[]};
  const accepted=await issue(resume);
  assert.deepEqual(await issue(resume),accepted);
  assert.equal(writes,before+1);
  assert.deepEqual(await cp.readRegularWeekOutcome({manager:publisher,key:'regular-week-'+id(501)}),originalHire);
  for(const employee of [returning,id(811)]){
   const position=edited.people.find(p=>p.id===employee).position;
   const available=lastProjection.source.version.slotAvailability.filter(a=>a.slotId===position);
   assert.ok(available.length);
   for(const a of available){
    const prior=regularFrames.regularShiftTemplate(auth.compiler_input.version,position,a.dayOfWeek);
    assert.deepEqual(a.qualifications,prior.qualifications);
    assert.equal(a.qualificationProvenance,prior.qualificationProvenance);
   }
  }
  ({roster,auth,publication,edited,lastProjection}=original);
  console.log('PASS returning placed hire without shift evidence is identified before publication, no invented qualifications');
 }
 const writer={...operator,auth_mode:'trusted_device',read_only:false,permissions:{schema:'custodial.manager-permissions.v1',owner:true,read:true,regenerate_routes:true}};
 // Use the original placement snapshots, including an older revision
 // that lost both shifts before the successor reader became available.
 for(const legacyPark of [true,false]){
  const prior={roster,auth,publication,edited,lastProjection};
  roster=structuredClone(roster);
  const follow=key=>{
   const {request,receipt}=saved.get(key);
   edited=structuredClone(request);
   const {publicationId,versionId,sourceId,effectiveStart,authorityRevision}=receipt;
   Object.assign(roster,{parentPublication:{publicationId,versionId,sourceId,effectiveStart},serviceDate:effectiveStart,authorityRevision});
   auth={source_id:sourceId,compiler_input:structuredClone(lastProjection.source)};
   publication={...auth,version_id:versionId,publication_id:publicationId,authority_revision:authorityRevision};
  };
  const planAt=async effectiveStart=>{
   const opened=await get('?effective_start='+effectiveStart);
   assert.equal(opened.status,200);
   assert.ok(!JSON.stringify(opened.data).includes('incumbencyId'));
   return {...body(opened.data),effectiveStart,plan:structuredClone(opened.data.savedPlan)};
  };
  const evidence=proof(),initialWrites=writes;
  const command=(request,check,n)=>({request,reviewedDigest:check.reviewedDigest,qualifiedHireIds:[],key:'regular-week-'+id(n+(legacyPark?0:10))});
  if(!legacyPark)qualifiedAppointments=evidence;
  const parked=await planAt(plus(date,21)),working=structuredClone(parked.plan);
  for(const i of [810,811])replaceShift(parked.plan.days[0],id(i),null);
  const checked=await verify(parked);
  assert.equal(checked.publicationAvailable,true);
  assert.deepEqual(checked.losingQualificationIds,legacyPark?[id(810),id(811)]:undefined);
  const park=command(parked,checked,520);
  await issue(park);follow(park.key);
  assert.equal(lastProjection.source.version.slotAvailability.length,35);
  assert.equal(lastProjection.source.version.lunchCoveragePolicy.loans.length,35);
  assert.equal(lastProjection.source.version.regularWeekRevision.qualificationReference.length,35);
  for(const f of lastProjection.frames){
   assert.ok(f.envelope.assignments.every(a=>![id(810),id(811)].includes(a.owner_person_id)));
   assert.deepEqual(regularFrames.rebuildRegularFrame(edited,lastProjection.source,f.frameStart),f);
  }
  qualifiedAppointments=evidence;
  if(legacyPark){
   qualifiedAppointments=structuredClone(evidence);
   qualifiedAppointments[0].qualification.templates[0].maxServiceEffortMinutes=1;
   const limited=await planAt(plus(date,35));
   limited.plan=structuredClone(working);
   const overload=await verify(limited);
   assert.equal(overload.publicationHold.kind,'WORK_LIMIT');
   await assert.rejects(issue(command(limited,overload,522)));
   qualifiedAppointments=evidence;
  }
  const back=await planAt(plus(date,35));
  back.plan=working;
  const reviewed=await verify(back);
  assert.equal(reviewed.publicationAvailable,true,'trusted placement must support both legitimate returns');
  assert.equal(back.binding.qualificationDigest,jsonDigest(evidence));
  const brief=structuredClone(back),monday=brief.plan.days[0];
  Object.assign(monday.shifts.find(s=>s.id===id(810)),{end:'09:02',lunch:'08:01',relief:null});
  monday.areas.EXPO=[{start:'08:00',owner:id(810)},{start:'09:02',owner:null}];
  const tooShort=await verify(brief);
  assert.deepEqual(tooShort.publicationHold,{kind:'WORK_LIMIT',employeeIds:[id(810)]},'current shift must fit even when the prior shift was longer');
  await assert.rejects(issue(command(brief,tooShort,523)));
  const resume=command(back,reviewed,521);
  for(const ids of [[id(800)],[id(801)],[id(800),id(801)]])await assert.rejects(issue({...resume,qualifiedHireIds:ids}));
  const forged=structuredClone(resume);forged.request.binding.qualificationDigest='0'.repeat(64);
  await assert.rejects(issue(forged));
  for(const mutate of [
   a=>delete a.qualification,a=>a.active=false,a=>a.employeeId=id(901),a=>a.slotId=ordinary[1],
   a=>a.qualification.effectiveStart=plus(date,-1),a=>a.qualification.incumbencyId=id(955),
   a=>a.qualification.sourceDigest=null,a=>a.qualification.templates.length=0,
   a=>a.qualification.templates[0].restrictions=['blocked'],a=>a.qualification.templates[0].qualifications.push('extra'),
   a=>a.qualification.templates[0].qualificationProvenance='invented',
   a=>a.qualification.templates[0].maxServiceEffortMinutes=0
  ]){
   qualifiedAppointments=structuredClone(evidence);mutate(qualifiedAppointments[0]);
   assert.notEqual((await get('?effective_start='+back.effectiveStart)).status,200,String(mutate));
  }
  qualifiedAppointments=structuredClone(evidence);
  qualifiedAppointments[0].qualification.sourceDigest='d'.repeat(64);
  await assert.rejects(issue(resume));
  qualifiedAppointments=evidence;
  at(ordinary[1]).incumbencies[0].effectiveEnd=back.binding.publishedThrough;
  await assert.rejects(issue(resume));
  at(ordinary[1]).incumbencies[0].effectiveEnd=null;
  assert.equal(writes,initialWrites+1);
  const issued=await issue(resume);
  const restricted=structuredClone(auth.compiler_input);
  for(const w of restricted.version.assignments)if(w.locationCodeSnapshot==='EXPO')w.restrictedSlotIds.push(ordinary[0]);
  assert.throws(()=>regularFrames.prepareRegularProjection(saved.get(resume.key).request,restricted,evidence),
   {code:'regular_week_projection_invalid'});
  assert.deepEqual(issued.gaps,reviewed.gaps);
  assert.equal(issued.issuedGaps.length,2*(reviewed.gaps.length+reviewed.openings.length));
  assert.deepEqual(await issue(resume),issued);
  assert.equal(writes,initialWrites+2);
  assert.equal(issued.receipt.authorityRevision,back.binding.authorityRevision+4);
  follow(resume.key);
  const {source,sourceId,frames}=lastProjection,marker=source.version.regularWeekRevision;
  assert.deepEqual(marker.placedQualifications,evidence);
  assert.deepEqual(marker.qualificationReference,placementSources[0].source.version.regularWeekRevision.qualificationReference);
  assert.deepEqual((await planAt(plus(date,49))).plan,working);
  for(const {slotId,qualification:{templates:[expected]}} of evidence){
   const actual=source.version.slotAvailability.find(a=>a.slotId===slotId);
   for(const k of Object.keys(expected))assert.deepEqual(actual[k],expected[k]);
  }
  const next=plus(issued.receipt.publishedThrough,1);
  const repeat=regularFrames.prepareRegularContinuation(edited,source,next);
  assert.equal(repeat.lunchDocument.loans.length,37);
  for(const f of [...frames,repeat]){
   assert.deepEqual(regularFrames.rebuildRegularFrame(edited,source,f.frameStart),f);
   for(const i of [810,811])assert.ok(f.envelope.assignments.some(a=>a.owner_person_id===id(i)));
  }
  const {prepareRegularAbsenceFrame}=await import('../src/regular-week-absence.js');
  const args={packet:edited,source,sourceId,operationId:id(951),frameStart:next,basisDigest:'b'.repeat(64)};
  const serviceDate=repeat.envelope.assignments.find(a=>a.owner_person_id===id(810)).service_date;
  // One missing duty with two legal recipients. Isolate the optimizer
  // from the final frame check. The closest cannot carry the whole job.
  const {planDatedDay}=await import('../src/regular-week-absence-day.js');
  const picked=repeat.envelope.authority.projectionAvailability.find(s=>s.incumbentPersonId===id(811));
  const orphan=source.version.assignments.find(a=>a.ownerSlotId===ordinary[0]);
  const other=edited.people[0];
  const candidates=[other,...edited.people.slice(7)];
  const shifts=candidates.map(p=>({...picked,slotId:p.position,incumbentPersonId:p.id,
   maxServiceEffortMinutes:p.id===id(811)?1:480}));
  const isolated={version:{assignments:[{...orphan,window:{start:'08:00',end:'09:00'},serviceEffortMinutes:2}]}};
  const problem={source:isolated,packet:{people:candidates,lunches:candidates.map(p=>({weekday:1,owner:p.id,relief:null}))},
   before:{frameStart:next,envelope:{authority:{projectionAvailability:shifts}}},
   change:{serviceDate,absences:[{employeeId:id(810),absenceId:id(951)}]},deadline:performance.now()+30000,
   rules:{permits:()=>true,points:new Map([['EXPO',2]]),profile:a=>({a,id:a.incumbentPersonId,
    key:a.slotId===other.position?'ORIGINAL':'APPOINTMENT',cost:new Map([['EXPO',a.slotId===other.position?1:0]])})}};
  const alternative=await planDatedDay(problem);
  assert.equal(alternative.assignments[0].owner_person_id,other.id,'use the eligible alternative within budget');
  shifts[2].maxServiceEffortMinutes=2;
  const exact=await planDatedDay(problem);
  assert.equal(exact.assignments[0].owner_person_id,id(811),'use original preference when the work fits exactly');
  const absent=await prepareRegularAbsenceFrame({...args,changes:[{serviceDate,absences:[{employeeId:id(810),absenceId:id(952)}]}]});
  assert.ok(!absent.envelope.assignments.some(a=>a.owner_person_id===id(810)));
  assert.ok(absent.envelope.assignments.some(a=>a.owner_person_id===id(811)));
  assert.equal(absent.lunchDocument.loans.length,36);
  const restored=await prepareRegularAbsenceFrame({...args,changes:[]});
  assert.deepEqual(restored.envelope.assignments,repeat.envelope.assignments);
  assert.deepEqual(restored.lunchDocument.loans,repeat.lunchDocument.loans);
  for(const alter of [
   v=>delete v.regularWeekRevision.placedQualifications,
   v=>v.regularWeekRevision.placedQualifications[0].qualification.sourceDigest='e'.repeat(64),
   v=>v.slotAvailability.find(a=>a.slotId===ordinary[0]).qualifications.push('extra'),
   v=>v.slotAvailability.find(a=>a.slotId===ordinary[0]).restrictions.push('blocked')
  ]){
   const changed=structuredClone(source);alter(changed.version);
   assert.throws(()=>regularFrames.prepareRegularContinuation(edited,changed,next));
   await assert.rejects(prepareRegularAbsenceFrame({...args,source:changed,changes:[]}));
  }
  const extend={manager:writer,publicationId:publication.publication_id,serviceDate:plus(next,2),
   expectedRevision:roster.authorityRevision,idempotencyKey:legacyPark?'return-old':'return-new'};
  const nextIssued=await cp.materializeProjection(extend);
  assert.equal(nextIssued.replayed,false);
  assert.deepEqual(continued,repeat);
  const retry=await cp.materializeProjection(extend);
  assert.equal(retry.replayed,true);
  assert.equal(retry.data.current_readback_repeated,true);
  assert.equal(repeats,1);
  assert.equal(repeatResults.size,1);
  repeatResults.clear();repeats=0;continued=null;after=null;
  assert.deepEqual(await issue(park),await cp.readRegularWeekOutcome({manager:publisher,key:park.key}));
  assert.equal(writes,initialWrites+2);
  qualifiedAppointments=null;
  ({roster,auth,publication,edited,lastProjection}=prior);
  console.log('PASS both placed returns after '+(legacyPark?'legacy':'successor')+' zero-shift revision, identity, refusals, exact retry, repeat and dated absence reversal');
 }
 const first=plus(edited.request.binding.publishedThrough,1),baseRevision=roster.authorityRevision;
 // A selected date can be several weeks ahead. Never offer to skip an
 // unissued frame, or to rebuild dates that already have an accepted revision.
 const calendar=async (day,account=writer)=>cp.getManagerSnapshot({manager:account,weekStart:day});
 const beforeCalendar=calls.length;
 missingFrame=first;
 const waiting=await calendar(plus(first,3));
 const dates={start:first,end:plus(first,6),through:plus(first,-1)};
 assert.deepEqual(waiting.approved_manual_period.nextPeriod,dates);
 assert.equal(waiting.approved_manual_schedule,undefined);
 missingFrame=plus(first,7);
 const later=await calendar(plus(first,8));
 assert.deepEqual(later.approved_manual_period.nextPeriod,dates);
 assert.notEqual(later.week_start,dates.start);
 const countReads=()=>calls.slice(beforeCalendar).filter(sql=>sql.includes('static_weekly_read_regular_week_continuation(')).length;
 assert.equal(countReads(),2);
 assert.equal((await calendar(missingFrame,operator)).approved_manual_period.nextPeriod,undefined);
 assert.equal(countReads(),2);
 for(const corrupt of [r=>r.authorityRevision++,r=>r.publicationId=id(823),r=>r.versionId=id(834),
  r=>r.managerId=id(257),r=>r.sourceId=id(751),r=>r.reviewedDigest='b'.repeat(64),
  r=>r.previousPublishedThrough=plus(first,-2),r=>r.frameEnd=plus(first,5),
  r=>{for(const key of ['frameStart','frameEnd','previousPublishedThrough'])r[key]=plus(r[key],1);} ]){
  changeCalendar=corrupt;
  await assert.rejects(calendar(missingFrame),{code:'static_manual_period_source_changed'});
 }
 changeCalendar=null;missingFrame=null;
 const beforeCurrent=countReads();
 assert.equal((await calendar(lastProjection.frames[0].frameStart)).approved_manual_period.nextPeriod,undefined);
 assert.equal(countReads(),beforeCurrent);
 assert.equal(repeats,0);
 console.log('PASS exact next dates, midweek, skipped week, read-only view, no current rewrite and nine conflicting references');
 const extend={manager:writer,publicationId:publication.publication_id,serviceDate:plus(first,3),expectedRevision:baseRevision,idempotencyKey:'next-regular'};
 const find=(key,operation='materialize')=>cp.getApprovedManualRecurringMaterializationStatus({manager:writer,idempotencyKey:key,operation});
 await assert.rejects(cp.materializeProjection({...extend,manager:operator}));
 await assert.rejects(cp.materializeProjection({...extend,serviceDate:plus(first,7)}));
 await assert.rejects(cp.materializeProjection({...extend,expectedRevision:baseRevision-1}));
 assert.equal(repeats,0);
 const issued=await cp.materializeProjection(extend);
 assert.equal(issued.replayed,false);assert.equal(issued.revision,baseRevision+1);
 const issuedReceipt=issued.data.recurring_materialization;
 assert.equal(issuedReceipt.origin,'REGULAR_WEEK_CONTINUATION');
 assert.deepEqual(issuedReceipt.nativeReceipt,after);
 assert.equal(issuedReceipt.frameStart,first);
 const compare=rows=>rows.map(a=>[a.day_of_week,a.work_id,a.owner_person_id,a.status,a.work_snapshot.window]);
 assert.deepEqual(compare(continued.envelope.assignments),compare(lastProjection.frames[0].envelope.assignments));
 for(const n of [0,1])assert.ok(continued.envelope.assignments.some(a=>a.owner_person_id===id(810+n)));
 const priorReceipt=await find(extend.idempotencyKey);
 assert.equal(priorReceipt.currentReadbackRepeated,false);
 assert.deepEqual(priorReceipt.receipt,issuedReceipt);
 assert.equal(await find('unknown'),null);
 const replay=await cp.materializeProjection(extend);
 assert.equal(replay.replayed,true);assert.equal(replay.data.current_readback_repeated,true);
 const altered=continued.envelope.assignments.find(r=>r.owner_person_id);
 const originalOwner=altered.owner_person_id;
 altered.owner_person_id=id(123);
 const wrongOwner=await cp.materializeProjection(extend);
 assert.equal(wrongOwner.data.current_readback_repeated,false);
 assert.ok(!wrongOwner.data.current_projection);
 assert.deepEqual(wrongOwner.data.original_receipt,issuedReceipt);
 altered.owner_person_id=originalOwner;
 console.log('PASS exact edited frames, dated gaps, immutable shifts, current owner and repeated receipt checks');
 assert.equal(repeats,1);
 await assert.rejects(cp.materializeProjection({...extend,serviceDate:plus(first,7)}));
 badLunch=true;
 const incomplete=await cp.materializeProjection(extend);
 assert.equal(incomplete.data.current_readback_repeated,false);assert.ok(!incomplete.data.current_projection);
 badLunch=false;
 for(const edit of [
  doc=>{if(doc.loans.length)doc.loans[0].coverage_end='23:59';},
  doc=>{if(doc.responsibilities.length)doc.responsibilities[0].coverer_person_id=id(991);},
  doc=>{if(doc.loans.length>1)doc.loans[1]=doc.loans[0];},
  doc=>{if(doc.responsibilities.length)doc.responsibilities.pop();}
 ]){
  changeLunch=doc=>{if(doc.service_date===continued.frameEnd)edit(doc);};
  const partial=await cp.materializeProjection(extend);
  assert.equal(partial.data.current_readback_repeated,false);
  assert.ok(!partial.data.current_projection);
  assert.deepEqual(partial.data.original_receipt,issuedReceipt);
 }
 changeLunch=null;
 assert.equal((await cp.materializeProjection(extend)).data.current_readback_repeated,true);
 console.log('PASS seven dated loan and relief row sets, reordered results, unchanged document ID with incorrect work, and recovery');
 const changed=repeatResults.get(after.key);
 changed.receipt.managerId=id(1201);
 await assert.rejects(find(extend.idempotencyKey));
 changed.receipt.managerId=writer.manager_id;
 const rebuilt=await cp.rebuildCurrentProjection({manager:writer,weekStart:plus(first,8),expectedRevision:issued.revision,idempotencyKey:'second-week'});
 assert.equal(rebuilt.revision,baseRevision+2);
 assert.equal((await find('second-week','rebuild')).receipt.frameStart,plus(first,7));
 assert.equal(await find('second-week'),null);
 assert.deepEqual(await find(extend.idempotencyKey),priorReceipt);
 assert.equal(repeats,2);
 console.log('PASS two additional weeks, both appointments, exact work and open intervals, full lunch reread, replay, wrong actor, stale revision and skipped week');
 const previous=structuredClone(edited);
 edited.request.plan.days[0].shifts.pop();assert.notEqual((await recheck()).status,200);edited=previous;
 publication.compiler_input.version.regularWeekRevision.people.pop();
 assert.notEqual((await recheck()).status,200);
 assert.deepEqual(await lookup(),published);
 console.log('PASS successive 7 to 8 to 9, two independent qualification approvals, saved edits and receipt after supersession');
}finally{await cp.close();}
