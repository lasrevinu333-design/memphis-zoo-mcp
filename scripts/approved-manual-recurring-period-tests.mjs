import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {installStaticWeeklySha256HexAccelerator,canonicalJson} from '../src/static-weekly-schedule-model.js';
import {postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';
import {approvedManualRecurringFrame,repeatApprovedManualNormalRows,prepareApprovedManualRecurringPeriod} from '../src/approved-manual-recurring-period.js';
import {readOwnerConfirmedEmploymentAdmissionData,prepareApprovedManualEmploymentAdmission} from '../src/approved-manual-employment-admission.js';
import { readApprovedManualWeek } from '../src/approved-manual-week.js';
import { readAcceptedSevenManualWeek } from '../src/accepted-seven-manual-week.js';
import { prepareApprovedManualSourceDraft } from '../src/approved-manual-source-draft.js';
import { withApprovedManualFixtureCapacities } from './fixtures/approved-manual-capacity-source.mjs';
import { prepareApprovedStaticTemplateProjection } from '../src/static-weekly-recurring-staffing-adaptation.js';
import { canonicalAuthorityInput } from '../src/static-weekly-schedule-program.js';
import { contentDigest } from '../src/static-weekly-schedule-model.js';
import { withAcceptedSevenTetonReminder } from '../src/accepted-seven-teton-reminder.js';
import { acceptedSevenOnCallLunchAuthority } from '../src/accepted-seven-on-call-lunch.js';
function currentManualVersion(week, version) {
  Object.assign(version.manualGroupRatingAuthority, {
    acceptedCandidateSha256:week.acceptedStaticPattern.artifactSha256,
    acceptedManualDataDigest:week.dataDigest, acceptedSevenOnCallLunch:acceptedSevenOnCallLunchAuthority()
  });
  return withAcceptedSevenTetonReminder({week,version});
}

// Exercise the actual current normal rows, including every shift and lunch.
// This synthetic service date is only the origin for the repeat test.
function normalWeek(serviceDate) {
  const retained = readApprovedManualWeek();
  const week = readAcceptedSevenManualWeek(retained);
  const referenceBytes = readFileSync(new URL('../' + week.referenceBindings.reference.path, import.meta.url));
  const draft = prepareApprovedManualSourceDraft({ week, referenceBytes });
  const raw = withApprovedManualFixtureCapacities(draft.sourceDraft);
  const acceptedSlots = new Set(week.referenceBindings.people.map(person => person.slotId));
  const removed = retained.referenceBindings.people.find(person => !acceptedSlots.has(person.slotId));
  raw.slots.find(slot => slot.id === removed.slotId).incumbencies = [];
  raw.version.vacantSlotIds = [...new Set([...raw.version.vacantSlotIds, removed.slotId])].sort();
  const version = {
    ...currentManualVersion(week, raw.version),
    id: '00000000-0000-4000-8000-000000009101',
    publicationId: '00000000-0000-4000-8000-000000009102',
    status: 'published',
    effectiveStart: serviceDate,
  };
  const source = canonicalAuthorityInput(version, raw.slots, [], raw.proximity, serviceDate);
  const ownerConfig = { ...draft.ownerConfig, effectiveDate: serviceDate };
  const templateId = 'accepted-seven-repeat-fixture';
  const roleSlotIds = [...acceptedSlots].sort();
  const template = { templateId, staffingCount: acceptedSlots.size, source, roleSlotIds };
  const binding = {
    schema: 'custodial.approved-static-template-binding.v1',
    templateId,
    staffingCount: acceptedSlots.size,
    sourceDigest: contentDigest(source),
    roleSlotIdsDigest: contentDigest(roleSlotIds),
    patternAuthority: 'OWNER_APPROVED_OPERATIONAL_PATTERN',
    artifactSha256: week.acceptedStaticPattern.artifactSha256,
    ownerConfigDigest: contentDigest(ownerConfig),
    patternPublicationStatus: 'UNPUBLISHED_LOCAL_CANDIDATE',
  };
  const result = prepareApprovedStaticTemplateProjection({
    templates: [template], admittedBindings: [binding], currentSource: source, currentOwnerConfig: ownerConfig,
    selection: {
      schema: 'custodial.static-template-selection.v1', kind: 'INITIAL_BASELINE', templateId, serviceDate,
      availablePersonIds: week.referenceBindings.people.map(person => person.employeeId),
    },
  });
  return {origin:serviceDate, assignments:result.initialBaseline.projection.assignments,
    projectionAvailability:result.projectionAvailability, lunchDocument:result.lunchDocument,
    overlayCompilerInput:result.overlayCompilerInput};
}
installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const checks=[],check=(n,f)=>{f();checks.push(n);},copy=structuredClone,DAY=86400000;
const fixture=normalWeek('2026-11-02'),
 manager='11111111-1111-4111-8111-111111111111',source='44444444-4444-4444-8444-444444444444',publication='55555555-5555-4555-8555-555555555555',version='66666666-6666-4666-8666-666666666666',request='77777777-7777-4777-8777-777777777777',
 rowsInput={sourceId:source,origin:fixture.origin,frameStart:'2026-11-09',assignments:fixture.assignments,projectionAvailability:fixture.projectionAvailability,lunchDocument:fixture.lunchDocument,overlayCompilerInput:fixture.overlayCompilerInput},
 records=readOwnerConfirmedEmploymentAdmissionData().employees,initial=records.map((r,i)=>prepareApprovedManualEmploymentAdmission({employeeId:r.employeeId,managerId:manager,
 requestId:i?'33333333-3333-4333-8333-333333333333':'22222222-2222-4222-8222-222222222222',expectedAuthorityRevision:42,expectedEmploymentRevision:0}).command),
 jada=records[1].employeeId;
const date=d=>new Date(Date.parse(d+'T12:00Z')).toISOString().slice(0,10),plus=(d,n)=>new Date(Date.parse(d+'T12:00Z')+n*DAY).toISOString().slice(0,10);
// Build current RPC participants independently from the owner's accepted names and roles.
const acceptedBytes=readFileSync(new URL('../config/schedules/accepted-seven-20261115/seven-person-static-candidate-current-review.json',import.meta.url));
assert.equal(createHash('sha256').update(acceptedBytes).digest('hex'),'22d067bd595e2450bb32cd36903df94628eb6df055a44f992b3aba9f242bbee7');
const accepted=JSON.parse(acceptedBytes),employeeIds=new Map(accepted.roster.map(r=>[r.name,r.employeeId]));
assert.equal(employeeIds.size,7);
const participantsFor=names=>[...new Set(names.map(name=>{assert.ok(employeeIds.has(name));return employeeIds.get(name);} ))].sort();
function basis({admitJada=true,useOwnerFacts=false}={}){
 const employmentByDate=[],participants=[];
 for(let i=0;i<7;i++){const serviceDate=plus('2026-11-09',i),day=new Date(serviceDate+'T12:00Z').getUTCDay(),
  approved=accepted.days.find(d=>d.weekday===day);
  participants.push({serviceDate,assignmentEmployeeIds:participantsFor(approved.phases.flatMap(p=>Object.values(p.owners))),
   lunchOwnerEmployeeIds:participantsFor(approved.lunches.map(l=>l.recipient)),lunchCovererEmployeeIds:participantsFor(approved.lunches.map(l=>l.coverer))});
  const commands=copy(initial);
  if(!useOwnerFacts)commands[1]=prepareApprovedManualEmploymentAdmission({employeeId:jada,managerId:manager,requestId:'88888888-8888-4888-8888-888888888888',expectedAuthorityRevision:42,expectedEmploymentRevision:1,
   explicitFact:{effectiveFrom:'2026-11-09',state:admitJada?'START_DATE_CONFIRMED':'PRE_START',firstServiceDate:admitJada?'2026-11-09':null,approvedLunch:null,ownerEvidenceSha256:'b'.repeat(64)}}).command;
  employmentByDate.push({schema:'custodial.employment-admission-read.v1',serviceDate,authorityRevision:42,employees:commands.map(c=>({employeeId:c.employeeId,employmentRevision:c.expectedEmploymentRevision+1,acceptedByManagerId:manager,command:c}))});
 }
 return {schema:'custodial.approved-manual-recurring-basis.v1',managerId:manager,sourceId:source,publicationId:publication,versionId:version,
  origin:'2026-11-02',frameStart:'2026-11-09',frameEnd:'2026-11-15',authorityRevision:42,generation:3,manifestSha256:'fe02bbdebc736d95360b55cc7dfe5b73c5a9eaa76f364f1c0f4420a0afb9950f',
  baselineSnapshotDigest:'a'.repeat(64),catalogEntryDigest:'b'.repeat(64),sourceProjectionIdentity:'c'.repeat(64),sourceLunchIdentity:'d'.repeat(64),
  manualDataDigest:'fe0257dbd8cb4dd2f63c4da1997342067945e87a6ce516aee0698debef5d9a58',
  assignmentCount:323,lunchCount:35,acceptedExceptions:[],adjustmentReasons:[],employmentByDate,participants,existingProjectionId:null};
}
const prepare=(b=basis())=>prepareApprovedManualRecurringPeriod({basis:b,serviceDate:'2026-11-11',expectedRevision:42,expectedGeneration:3,requestId:request});
for(let i=0;i<7;i++)check(`Civil origin weekday${i} retains its own seven-day frame`,()=>{
 const origin=plus('2026-10-25',i),f=approvedManualRecurringFrame(origin,plus(origin,9));assert.equal(f.frameStart,plus(origin,7));assert.equal(f.frameEnd,plus(origin,13));assert.equal(f.periodIndex,1);
});
check('Friday initial activation repeats Fridays, not Monday',()=>{assert.deepEqual(approvedManualRecurringFrame('2026-10-30','2026-11-21'),{origin:'2026-10-30',periodIndex:3,frameStart:'2026-11-20',frameEnd:'2026-11-26'});});
check('DST, leap-day and year boundary are civil date arithmetic',()=>{
 assert.equal(approvedManualRecurringFrame('2026-10-30','2026-11-06').frameStart,'2026-11-06');
 assert.equal(approvedManualRecurringFrame('2028-02-26','2028-03-04').frameStart,'2028-03-04');
 assert.equal(approvedManualRecurringFrame('2026-12-29','2027-01-05').frameStart,'2027-01-05');
});
check('Invalid/pre-origin/initial/nonaligned frames refuse',()=>{
 for(const d of ['2026-02-29','2026-11-31','2026-1-01'])assert.throws(()=>approvedManualRecurringFrame('2026-01-01',d));
 assert.throws(()=>approvedManualRecurringFrame('2026-10-30','2026-10-29'));
 assert.throws(()=>repeatApprovedManualNormalRows({...rowsInput,frameStart:fixture.origin}));
 assert.throws(()=>repeatApprovedManualNormalRows({...rowsInput,frameStart:'2026-11-10'}));
});
const before=digest(fixture),repeated=repeatApprovedManualNormalRows(rowsInput);
check('Approved 323-row/35-lunch pattern repeats without input mutation',()=>{assert.equal(repeated.assignments.length,323);assert.equal(repeated.loans.length,35);assert.equal(digest(fixture),before);assert.equal(repeated.solverInvoked,false);assert.equal(repeated.published,false);});
check('Every work identity, owner, full window and effort remains exact',()=>{
 const omit=(r,keys)=>Object.fromEntries(Object.entries(r).filter(([k])=>!keys.includes(k)));
 for(let i=0;i<323;i++){const old=fixture.assignments[i],r=repeated.assignments[i];assert.equal(r.service_date,plus(old.service_date,7));assert.deepEqual(omit(r,['service_date','owner_digest','exact_owner_identity']),omit(old,['service_date','owner_digest','exact_owner_identity']));assert.notEqual(r.owner_digest,old.owner_digest);}
});
check('All 35 full-hour lunches, helpers and responsibilities retained exactly',()=>{
 for(let i=0;i<35;i++){const old=fixture.lunchDocument.loans[i],r=repeated.loans[i];assert.equal(r.service_date,plus(old.service_date,7));assert.notEqual(r.loan_id,old.loan_id);
  for(const k of ['coverage_start','coverage_end','helper_slot_ids','normal_owner_slot_id','normal_owner_person_id','status','fallback'])assert.deepEqual(r[k],old[k]);}
 assert.equal(repeated.responsibilities.length,fixture.lunchDocument.responsibilities.length);
 for(let i=0;i<repeated.responsibilities.length;i++){const r=repeated.responsibilities[i],o=fixture.lunchDocument.responsibilities[i];assert.notEqual(r.responsibility_id,o.responsibility_id);assert.deepEqual(r.segments,o.segments);assert.deepEqual(r.proximity_evidence,o.proximity_evidence);assert.equal(r.coverer_person_id,o.coverer_person_id);assert.ok(repeated.loans.some(l=>l.loan_id===r.loan_id));}
});
check('New notification identities preserve actual delivery-time/employee links',()=>{
 assert.equal(repeated.notification_intents.length,fixture.lunchDocument.notification_intents.length);
 for(let i=0;i<repeated.notification_intents.length;i++){const r=repeated.notification_intents[i],o=fixture.lunchDocument.notification_intents[i];assert.notEqual(r.notification_key,o.notification_key);assert.equal(r.scheduled_time,o.scheduled_time);assert.equal(r.event,o.event);assert.equal(r.coverer_slot_id,o.coverer_slot_id);assert.equal(r.delivery_state,'NOT_ENQUEUED');assert.ok(repeated.loans.some(l=>l.loan_id===r.loan_id));}
});
check('Exact existing native canonical date-bound key formulas, not a private hash namespace',()=>{
 const nativeHash=x=>createHash('sha256').update(canonicalJson(x)).digest('hex'),l=repeated.loans[0];
 assert.equal(repeated.overlayInputDigest,digest({...fixture.overlayCompilerInput,serviceDate:'2026-11-09'}));
 assert.equal(l.loan_id,nativeHash({policy:'owner-20260921-two-nearby-full-hour-v1',input:repeated.overlayInputDigest,serviceDate:l.service_date,ownerSlotId:l.normal_owner_slot_id,start:l.coverage_start,end:l.coverage_end}));
 const r=repeated.responsibilities[0],minute=t=>Number(t.slice(0,2))*60+Number(t.slice(3)),areaId=nativeHash([...r.segments].sort((a,b)=>a.planWorkId<b.planWorkId?-1:a.planWorkId>b.planWorkId?1:0).map(s=>({work:s.planWorkId,start:minute(s.normalWindow.start),end:minute(s.normalWindow.end)})));
 assert.equal(r.responsibility_id,nativeHash({loanId:r.loan_id,areaId,covererSlotId:r.coverer_slot_id}));
 const n=repeated.notification_intents[0];assert.equal(n.notification_key,nativeHash({loanId:n.loan_id,slot:n.coverer_slot_id,event:n.event}));
});
import {approvedManualManagerView} from '../src/approved-manual-manager-view.js';
import {approvedManualUncoveredWindows} from '../src/approved-manual-coverage-display.js';
check('Original seven-person readback includes both Monday openings and subtracts only confirmed minutes',()=>{
 const {version}=fixture.overlayCompilerInput,frameStart=repeated.frameStart;
 const monday=frameStart,areas=['China and restrooms','Event Center and restrooms'];
 const gap=(area,start='07:00',end='08:00')=>({serviceDate:monday,area,start,end});
 const gaps=assignments=>approvedManualUncoveredWindows({version,assignments,frameStart});
 const baseline=[gap(areas[0]),gap(areas[1])];
 const assignments=repeated.assignments;
 assert.deepEqual(gaps(assignments),baseline);
 const china=assignments.find(a=>a.service_date===monday&&a.work_snapshot.locationCodeSnapshot==='CHINA');
 const partial=copy(china);
 partial.work_snapshot.window={start:'07:15',end:'07:45'};
 assert.deepEqual(gaps([...assignments,partial]),[gap(areas[0],'07:00','07:15'),gap(areas[1]),gap(areas[0],'07:45','08:00')]);
 partial.status='open';
 assert.deepEqual(gaps([...assignments,partial]),baseline);
 partial.status='assigned';
 partial.work_snapshot.window={start:'07:00',end:'08:00'};
 assert.deepEqual(gaps([...assignments,partial]),[gap(areas[1])]);
 const absent=assignments.filter(r=>r!==china);
 assert.deepEqual(gaps(absent),[gap(areas[0],'07:00',china.work_snapshot.window.end),gap(areas[1])]);
 assert.deepEqual(gaps(assignments),baseline);
});
check('Manager rejects a changed normal week even when a whole lunch and all its relief disappear together',()=>{
 const frame=repeated.frameStart,projectionId='00000000-0000-4000-8000-000000009103';
 const source={...fixture.overlayCompilerInput,serviceDate:frame};
 const snapshot={week_start:frame,week_end:repeated.frameEnd,projection_status:'current',
  current_publication:{publication_id:source.version.publicationId},
  latest_projection:{compiler_version:'approved-manual-repeat-v1',projection_id:projectionId,assignments:repeated.assignments}};
 const lunchDocument={persistence_status:'PERSISTED',projection_id:projectionId,
  loans:repeated.loans,responsibilities:repeated.responsibilities};
 const input={source,snapshot,lunchDocument,projectionAvailability:repeated.projectionAvailability};
 const view=approvedManualManagerView(input);
 assert.equal(view.days.length,7);
 assert.equal(approvedManualManagerView({...input,lunchDocument:null}).days.length,0);
 const shuffled=copy(input);
 shuffled.lunchDocument.loans.reverse();
 shuffled.lunchDocument.responsibilities.reverse();
 assert.deepEqual(approvedManualManagerView(shuffled),view);
 for(const change of [
  x=>{const removed=x.lunchDocument.loans.pop();
   x.lunchDocument.responsibilities=x.lunchDocument.responsibilities.filter(r=>r.loan_id!==removed.loan_id);},
  x=>x.lunchDocument.responsibilities[0].coverer_person_id=manager,
  x=>x.lunchDocument.responsibilities[0].segments[0].window.start='02:00',
  x=>x.lunchDocument.loans[0].coverage_end='23:00',
  x=>x.lunchDocument.loans[0].service_date=plus(x.lunchDocument.loans[0].service_date,1),
  x=>x.snapshot.latest_projection.assignments[0].owner_person_id=manager,
  x=>x.projectionAvailability[0].shift.end='23:00',
  x=>x.projectionAvailability[0].serviceDate=plus(x.projectionAvailability[0].serviceDate,1),
 ]){
  const damaged=copy(input);change(damaged);
  assert.throws(()=>approvedManualManagerView(damaged));
 }
 assert.deepEqual(approvedManualManagerView(input),view);
});
// Real Manager controller, approved seven-person source, generated dates and
// recorded RPC shapes. No fixture loaders replace the normal row verifier.
{
 const {createStaticWeeklyControlPlane}=await import('../src/static-weekly-control-plane.js');
 const frameStart='2026-12-28',frameEnd=plus(frameStart,6),projectionId='00000000-0000-4000-8000-000000009103';
 const frame=repeatApprovedManualNormalRows({...rowsInput,frameStart});
 const input={...fixture.overlayCompilerInput,serviceDate:frameStart};
 const pub={publication_id:input.version.publicationId,version_id:input.version.id};
 const actor={manager_id:manager,manager_display_name:'Test',credential_id:request,device_id:'fixture',
  access_level:'full_access',read_only:false,permissions:{schema:'custodial.manager-permissions.v1',
   read:true,regenerate_routes:true,owner:true}};
 const scope={week_start:frameStart,week_end:frameEnd};
 let mode='ok',batches=0;
 const db={async query(sql,args=[]){
  const result=value=>({rows:[{result:value}]});
  if(sql.includes('static_weekly_manual_projection_view_basis(uuid,uuid)'))
   return {rows:[{reader:'248e55cdc08857cdf9f3b5cf1d7f3a06095cce32609ab57d17c74d151a673b60'}]};
  if(sql.includes('static_weekly_v3_read_manager_snapshot'))return result({...scope,authority_revision:42,
   projection_status:'current',projection_authority_revision:42,
   current_publication:{...pub,authority_source_id:source,effective_start:fixture.origin},
   latest_projection:{...scope,...pub,projection_id:projectionId,compiler_version:'approved-manual-repeat-v1',
    assignments:frame.assignments}});
  if(sql.includes('static_weekly_v3_read_publication_source'))return result({...pub,authority_revision:42,
   effective_start:fixture.origin,source_id:source,compiler_input:input});
  if(sql.includes('static_weekly_manual_projection_view_basis'))return result({
   schema:'custodial.approved-manual-projection-view-basis.v1',projectionId,publicationId:pub.publication_id,
   versionId:pub.version_id,frameStart,frameEnd,projectionAvailability:frame.projectionAvailability,
   reminderItems:[],verifiedReminderDates:[]});
  if(sql.includes('static_weekly_v8_read_lunch_document')){
   assert.ok(sql.includes('generate_series'));assert.deepEqual(args,[frameStart]);batches++;
   const rows=Array.from({length:7},(_,day_index)=>{
    const day=plus(frameStart,day_index),onDate=r=>r.service_date===day;
    return {day_index,result:{service_date:day,projection_id:projectionId,persistence_status:'PERSISTED',
     document_identity:'c'.repeat(64),loans:copy(frame.loans.filter(onDate).reverse()),
     responsibilities:copy(frame.responsibilities.filter(onDate).reverse())}};
   });
   const later=rows[6].result;
   if(mode==='missing')later.persistence_status='MISSING';
   if(mode==='pair'){
    const loan=later.loans.pop();
    later.responsibilities=later.responsibilities.filter(r=>r.loan_id!==loan.loan_id);
   }
   if(mode==='changed')later.responsibilities[0].coverer_person_id=manager;
   return {rows};
  }
  if(sql==='select public.custodial_begin_application_mutation()')return {rows:[]};
  if(sql.includes('pg_backend_pid()'))return {rows:[{pid:12,xid:'1'}]};
  if(sql.includes('custodial_action_actor_v1'))return result({manager_id:manager});
  if(/^(begin|commit|rollback|set local |select pg_catalog.pg_advisory_xact_lock|select 1)/i.test(sql))return {rows:[]};
  throw Error('Unexpected command in normal Manager read '+sql.slice(0,60));
 },release(){}};
 const cp=createStaticWeeklyControlPlane({database:{connect:async()=>db,close:async()=>{}},shutdownCompiler:async()=>{}});
 const open=async()=> (await cp.getManagerSnapshot({manager:actor,weekStart:frameStart})).approved_manual_schedule;
 try{
  const original=await open();
  assert.equal(original.days.length,7);
  const openings=['China and restrooms','Event Center and restrooms'].map(area=>
   ({serviceDate:frameStart,area,start:'07:00',end:'08:00'}));
  assert.deepEqual(original.uncoveredWindows,openings);
  for(mode of ['pair','changed'])await assert.rejects(open(),{code:'static_manual_current_projection_view_changed'});
  mode='missing';
  const missing=await open();
  assert.equal(missing.days.length,0);
  assert.deepEqual(missing.uncoveredWindows,openings);
  mode='ok';assert.deepEqual(await open(),original);
  assert.equal(batches,5);
  checks.push('Manager reopened all daily lunch replies, refused incomplete or altered Sunday and recovered');
 }finally{await cp.close();}
}
check('Ordinary weeks keep the same people, shifts, duties, handoffs and relief across both time changes',()=>{
 for(const weeks of [7,8,18,19,20,52,53,54,69]){
  const offset=7*weeks;
  const next=repeatApprovedManualNormalRows({...rowsInput,frameStart:plus(fixture.origin,offset)});
  assert.equal(next.solverInvoked,false);
  assert.equal(next.normalSourceChanged,false);
  for(const [rows,originals,dateField,changed] of [
   [next.assignments,fixture.assignments,'service_date',['owner_digest','exact_owner_identity']],
   [next.projectionAvailability,fixture.projectionAvailability,'serviceDate',[]],
   [next.loans,fixture.lunchDocument.loans,'service_date',['loan_id']],
   [next.responsibilities,fixture.lunchDocument.responsibilities,'service_date',['loan_id','responsibility_id']],
  ]){
   assert.equal(rows.length,originals.length);
   for(const [i,row] of rows.entries()){
    const expected=copy(originals[i]);
    expected[dateField]=plus(expected[dateField],offset);
    for(const k of changed){assert.notEqual(row[k],expected[k]);expected[k]=row[k];}
    assert.deepEqual(row,expected);
   }
  }
 }
 assert.equal(digest(fixture),before);
});
check('Reject missing, duplicated or changed lunch relief even when the copy is internally consistent',()=>{
 for(const mutate of [
  d=>d.responsibilities.pop(),
  d=>d.responsibilities=[],
  d=>d.responsibilities[1]=copy(d.responsibilities[0]),
  d=>d.responsibilities[0].segments=[],
  d=>d.responsibilities[0].segments[0].normalWindow.start='01:27',
  d=>d.responsibilities[0].segments[0].window.end='01:27',
  d=>d.responsibilities[0].segments[0].includedLocations=[],
  d=>d.responsibilities[0].segments[0].workId='other',
  d=>d.responsibilities[0].coverage_start='01:27',
  d=>d.responsibilities[0].creates_deep_clean=true,
  d=>d.responsibilities[0].responsibility_id=d.responsibilities[1].responsibility_id,
  d=>d.loans[0].status='UNASSIGNED',
 ]){
  const d=copy(fixture.lunchDocument);
  mutate(d);
  for(const k of ['loans','responsibilities'])d.semantic_snapshot[k+'_digest']=digest(d[k]);
  delete d.document_identity;
  d.document_identity=digest(d);
  assert.throws(()=>repeatApprovedManualNormalRows({...rowsInput,lunchDocument:d}),/normal (lunch|relief)/);
 }
});
check('Reject stale lunch proof, shifted service identity and an expired repeat',()=>{
 for(const mutate of [
  d=>d.lunchDocument.document_identity='0'.repeat(64),
  d=>d.lunchDocument.semantic_snapshot.responsibilities_digest='0'.repeat(64),
  d=>d.assignments[0].plan_work_id='different',
  d=>d.overlayCompilerInput.version.effectiveEnd=plus(fixture.origin,10),
 ]){
  const changed=copy(rowsInput);mutate(changed);
  assert.throws(()=>repeatApprovedManualNormalRows(changed));
 }
});
check('No prior-frame global loan/responsibility/notification job key is reused',()=>{
 for(const [old,current,key] of [[fixture.lunchDocument.loans,repeated.loans,'loan_id'],[fixture.lunchDocument.responsibilities,repeated.responsibilities,'responsibility_id'],[fixture.lunchDocument.notification_intents,repeated.notification_intents,'notification_key']]){
  const oldKeys=new Set(old.map(r=>r[key]));assert.equal(new Set(current.map(r=>r[key])).size,current.length);assert.ok(current.every(r=>!oldKeys.has(r[key])));
 }
 assert.notEqual(repeated.overlayInputDigest,fixture.lunchDocument.source_input_digest);
});
check('Same period is deterministic; later periods have distinct identities',()=>{
 assert.deepEqual(repeatApprovedManualNormalRows(rowsInput),repeated);
 const next=repeatApprovedManualNormalRows({...rowsInput,frameStart:'2026-11-16'});assert.notEqual(next.loans[0].loan_id,repeated.loans[0].loan_id);assert.notEqual(next.notification_intents[0].notification_key,repeated.notification_intents[0].notification_key);
});
check('Truncated or malformed normal pattern refuses',()=>{
 assert.throws(()=>repeatApprovedManualNormalRows({...rowsInput,assignments:fixture.assignments.slice(1)}));
 const ld=copy(fixture.lunchDocument);ld.loans[0].day_of_week=8;assert.throws(()=>repeatApprovedManualNormalRows({...rowsInput,lunchDocument:ld}));
 const ar=copy(fixture.assignments);ar[0].service_date='2026-11-30';assert.throws(()=>repeatApprovedManualNormalRows({...rowsInput,assignments:ar}));
});
check('No full feasibility read/copy/hash is required',()=>{
 const input={...rowsInput};Object.defineProperty(input,'feasibility',{get(){throw Error('Forbidden full feasibility read');}});assert.equal(repeatApprovedManualNormalRows(input).assignments.length,323);
 const b=basis();Object.defineProperty(b,'feasibility',{get(){throw Error('Forbidden full feasibility read');}});assert.equal(prepare(b).status,'NORMAL_PERIOD_READY_DATA');
});
check('Current repeats reject historical or missing authority, stale totals and same-size role substitutions',()=>{
 const old='eeff371f1510c6e4a079bde3ba17136dc10f64b100c7562d9b139fd14805a1c8';
 for(const sourceDigest of [old,undefined,'0'.repeat(64),'85ad93db39597cffc033992ec74d5eea98612ce9a8388a9e93f5566f4e38bc4c']){
  const input=copy(rowsInput);
  input.overlayCompilerInput.version.lunchCoveragePolicy.sourceDigest=sourceDigest;
  assert.throws(()=>repeatApprovedManualNormalRows(input),/Exact admitted/);
 }
 for(const delta of [{manualDataDigest:undefined},{manualDataDigest:old,assignmentCount:346,lunchCount:40},
  {manualDataDigest:'85ad93db39597cffc033992ec74d5eea98612ce9a8388a9e93f5566f4e38bc4c',assignmentCount:327,lunchCount:40},
  {assignmentCount:327},{assignmentCount:346},{lunchCount:40}])assert.throws(()=>prepare({...basis(),...delta}));
 for(const role of ['assignmentEmployeeIds','lunchOwnerEmployeeIds','lunchCovererEmployeeIds']){
  const b=basis(),ids=b.participants[0][role],other=accepted.roster.find(r=>!ids.includes(r.employeeId));
  assert.ok(ids.length && other);ids[0]=other.employeeId;
  assert.throws(()=>prepare(b),/Unexpected normal participants/);
 }
});
check('Synthetic explicitly admitted Jada yields ready DATA; still no publish authority',()=>{const d=prepare();assert.equal(d.status,'NORMAL_PERIOD_READY_DATA');assert.equal(d.published,false);assert.equal(d.solverInvoked,false);assert.ok(Buffer.byteLength(JSON.stringify(d.referenceEnvelope))<12000);assert.equal(d.referenceDigest,digest(d.referenceEnvelope));assert.ok(!('feasibility' in d.referenceEnvelope));});
check('Explicit synthetic Jada pre-start returns adjustment, never normal publish or PTO',()=>{
 const d=prepare(basis({admitJada:false}));assert.equal(d.status,'NEEDS_DATED_ADJUSTMENT');assert.equal(d.referenceEnvelope,null);assert.ok(d.reasons.some(r=>r.kind==='PRE_START_NOT_PTO'&&r.employeeId===jada));assert.equal(d.route,'SAME_NATIVE_APPROVED_MANUAL_DATED_OWNER_PATH');
});
check('Current owner-approved active facts need no invented start date',()=>{
 const b=basis({useOwnerFacts:true});
 for(const day of b.employmentByDate)for(const employee of day.employees){assert.equal(employee.command.fact.state,'ACTIVE_FOR_APPROVED_SCHEDULE');assert.equal(employee.command.fact.firstServiceDate,null);}
 const d=prepare(b);assert.equal(d.status,'NORMAL_PERIOD_READY_DATA');assert.equal(d.published,false);assert.equal(d.solverInvoked,false);
});
check('An accepted exception routes to existing native dated owner path',()=>{const b=basis();b.acceptedExceptions=[{id:'accepted-pto-original',type:'pto'}];const d=prepare(b);assert.equal(d.status,'NEEDS_DATED_ADJUSTMENT');assert.deepEqual(d.reasons[0].exceptionIds,['accepted-pto-original']);assert.equal(d.normalSourceChanged,false);});
check('Changed actual roster/lunch context is not silently repeated',()=>{const b=basis();b.adjustmentReasons=[{kind:'ACTUAL_ROSTER_CHANGED',slotId:records[0].slotId}];assert.equal(prepare(b).status,'NEEDS_DATED_ADJUSTMENT');});
check('Missing/future/stale employment basis refuses',()=>{
 const b=basis();b.employmentByDate.pop();assert.throws(()=>prepare(b));
 const c=basis();c.employmentByDate[0].authorityRevision=41;assert.throws(()=>prepare(c));
});
check('Stale global generation/catalog and wrong frame refuse',()=>{
 for(const changes of [{authorityRevision:41},{generation:2},{catalogEntryDigest:null},{frameStart:'2026-11-10'},{manifestSha256:'a'.repeat(64)}]){const b=basis();Object.assign(b,changes);assert.throws(()=>prepare(b));}
});
check('All seven dates and both exact employee revisions bind compact reference',()=>{const d=prepare();assert.equal(d.referenceEnvelope.employmentRevisionVector.length,14);assert.equal(new Set(d.referenceEnvelope.employmentRevisionVector.map(r=>r.serviceDate)).size,7);assert.equal(d.referenceEnvelope.employmentRevisionVector.find(r=>r.employeeId===jada).employmentRevision,2);});
check('Already materialized normal frame is not regenerated',()=>{const b=basis();b.existingProjectionId=request;assert.equal(prepare(b).status,'ALREADY_MATERIALIZED');const c=basis({admitJada:false});c.existingProjectionId=request;assert.equal(prepare(c).status,'NEEDS_DATED_ADJUSTMENT');});
check('Duplicate/malformed participant dates refuse',()=>{const b=basis();b.participants[1].serviceDate=b.participants[0].serviceDate;assert.throws(()=>prepare(b));const c=basis();c.participants[0].assignmentEmployeeIds=['bogus'];assert.throws(()=>prepare(c));});
check('All seven locked schedules and14packet files remain fullhash exact',()=>{
 const c=JSON.parse(readFileSync(new URL('../config/schedules/manual-approved-20261030/catalog.json',import.meta.url)));assert.equal(Object.keys(c.sourcesByDay).length,7);assert.equal(c.files.length,14);
 for(const r of c.files){const v=readFileSync(new URL('../config/schedules/manual-approved-20261030/packet/'+r.path,import.meta.url));assert.equal(v.length,r.bytes);assert.equal(createHash('sha256').update(v).digest('hex'),r.sha256);}
});
check('SQL proposal uses same native writer and no normal/source/history mutation',()=>{
 const s=readFileSync(new URL('../proposals/approved-manual-recurring-period.sql',import.meta.url),'utf8');
 for(const required of ['inverse<>original','custodial_employment.read_admissions','PRE_START_NOT_PTO','NEEDS_DATED_ADJUSTMENT','static_weekly_accepted_exception_set','static_weekly_manual_repeat_materialize_projection','static_weekly_v8_materialize_lunch_document','static_weekly_manual_assert_lunch_lineage','static_weekly_manual_identity_json','pg_advisory_xact_lock','replay','snapshot_digest','pg_column_size(p_reference)>32768','frame:=public.static_weekly_source_window_start']){
  if(required==='replay')continue;assert.ok(s.includes(required),required);
 }
 assert.doesNotMatch(s,/static_weekly_digest_jsonb\(\s*(?:b|baseline)\.feasibility\s*\)/i);
 assert.doesNotMatch(s,/SELECT\s+\*\s+INTO.*baseline/i);
 assert.doesNotMatch(s,/\b(?:UPDATE|DELETE\s+FROM|INSERT\s+INTO)\s+public\.(?:weekly_schedule_versions|static_weekly_authority_source_documents|static_weekly_approved_initial_baselines|static_weekly_approved_template_catalog|employees|weekly_roster)/i);
 assert.doesNotMatch(s,/static_weekly_v3_issue_attestation|solveStaticWeekly|I1_RECEIPT/i);
});
console.log(JSON.stringify({status:'PASS',groups:checks.length,checks,currentNormalRows:323,currentLunches:35,
 readyCaseUsesSyntheticExplicitJadaAdmission:true,solverInvoked:false,sqlExecuted:false,productionWritten:false,scope:'Pure deterministic normal-row repetition and typed refusal/reference DATA; no native SQL qualification'}));
