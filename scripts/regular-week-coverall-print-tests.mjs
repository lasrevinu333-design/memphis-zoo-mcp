import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';
import {renderCoverAllPdfPair} from '../src/static-weekly-coverall-print.js';
import {coverAllCanonicalBinding,scopeCanonicalCoverAllDocument} from '../src/static-weekly-coverall-access.js';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {canonicalAuthorityInput,postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';
import {readCurrentWeekSource} from '../src/accepted-seven-manual-week.js';
import {currentManualVersion} from '../src/accepted-manual-week-selection.js';
import {prepareCurrentManualSourceDraft} from '../src/approved-manual-source-draft.js';
import {regularWeekSeed,reviewRegularWeek} from '../src/regular-week-model.mjs';
import {openings} from '../src/regular-week-publication.js';
import {prepareRegularProjection} from '../src/regular-week-projection.js';

const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const manager={manager_id:id(1),manager_display_name:'Fixture manager',credential_id:id(2),device_id:'fixture',
 auth_mode:'trusted_device',access_level:'full_access',read_only:false,
 permissions:{schema:'custodial.manager-permissions.v1',owner:true,read:true,manage_coverall:true}};
const weekStart='2026-12-30',serviceDate='2027-01-04',weekEnd='2027-01-05';
const projectionId=id(3),expectedRevision=17,capacity=id(4);
const request={manager,weekStart,serviceDate,projectionId,expectedRevision};
installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const {week}=readCurrentWeekSource(),parent=prepareCurrentManualSourceDraft(week).sourceDraft;
parent.version=currentManualVersion(week,parent.version);
for(const slot of parent.slots){
 const p=week.referenceBindings.people.find(p=>p.slotId===slot.id);
 if(p)slot.incumbencies=[{personId:p.employeeId,displayName:p.approvedName,effectiveStart:weekStart,effectiveEnd:null}];
}
parent.slots.push({id:capacity,label:'CoverAll01',kind:'CONTRACTOR_CAPACITY',contractorCapacity:true,capacityId:capacity,incumbencies:[]});
const hires=parent.version.vacantSlotIds.map((slotId,i)=>({employeeId:id(10+i),hireId:id(20+i),slotId,
 displayName:'Fixture hire '+i,effectiveStart:weekStart}));
function fixture(count){
 const seed=regularWeekSeed(week,weekStart,hires.slice(0,count-7));
 const plan=structuredClone(seed.plan);
 plan.days[3].shifts[0].relief=null;
 const monday=plan.days[0];
 for(const [i,p] of seed.people.slice(7).entries()){
  monday.shifts.push({id:p.id,start:'08:00',end:'17:00',lunch:'12:00',relief:null});
  monday.areas[i?'AQUARIUM':'EXPO'][0].owner=p.id;
 }
 const {issues,coverage,lunches}=reviewRegularWeek(seed,plan);
 assert.deepEqual(issues,[]);
 const request={schema:'custodial.regular-week-draft.v1',plan,effectiveStart:weekStart,sourceDigest:seed.sourceDigest,
  people:seed.people.map(({id,name})=>({id,name})),binding:{effectiveStart:weekStart,publishedThrough:weekEnd}};
 const packet={schema:'custodial.regular-week-publication.v1',request,coverage,lunches,openings:openings(coverage),windows:seed.windows,people:seed.people,
  qualifiedHireIds:seed.people.slice(7).map(p=>p.hireId),reviewedDigest:digest({request,coverage,lunches})};
 const {source,versionId,publicationId,sourceId,frames:[{envelope,lunchDocument}]}=prepareRegularProjection(packet,canonicalAuthorityInput(parent.version,parent.slots,[],parent.proximity,weekStart));
 const registration={source_id:sourceId,version_id:versionId,publication_id:publicationId,authority_revision:expectedRevision,
  effective_start:weekStart,compiler_input:{...source,serviceDate}};
 const assignments=envelope.assignments;
 // Simulate the read side of one accepted nonemployee engagement only.
 // The edited-week publisher cannot create dated engagements itself.
 const gap=assignments.find(r=>r.service_date===serviceDate&&r.status==='open'&&r.work_snapshot.locationCodeSnapshot==='CHINA');
 const shift={start:'07:00',end:'08:00'};
 assert.deepEqual(gap.work_snapshot.window,shift);
 Object.assign(gap,{status:'assigned',owner_slot_id:capacity,owner_kind:'CONTRACTOR_CAPACITY',capacity_id:capacity,owner_person_id:null,reason_code:null});
 Object.assign(gap.work_snapshot,{ownerSlotId:capacity,coveragePurpose:'NORMAL_AREA_OWNERSHIP'});
 const snapshot={week_start:weekStart,projection_authority_revision:expectedRevision,week_end:weekEnd,authority_revision:expectedRevision,roster:[],projection_status:'current',
  current_publication:{publication_id:publicationId,version_id:versionId,authority_source_id:sourceId,effective_start:weekStart},
  exceptions:[{type:'cover_all',serviceDate,payload:{availability:{slotId:capacity,shift,breakChoice:'NONE'}}}],
  latest_projection:{projection_id:projectionId,publication_id:publicationId,version_id:versionId,week_start:weekStart,week_end:weekEnd,
   compiler_version:envelope.compiler_version,replay_digest:digest(assignments),assignments}};
 const lunch={persistence_status:'PERSISTED',projection_status:'current',projection_id:projectionId,document_identity:lunchDocument.document_identity,
  service_date:serviceDate,loans:lunchDocument.loans.filter(l=>l.service_date===serviceDate),
  responsibilities:lunchDocument.responsibilities.filter(r=>r.service_date===serviceDate)};
 assert.ok(lunch.responsibilities.some(r=>r.segments.some(s=>s.serviceMode==='scan_tracked')));
 const saved={request:packet,receipt:{schema:'custodial.regular-week-receipt.v1',sourceId,versionId,publicationId,
  effectiveStart:weekStart,reviewedDigest:packet.reviewedDigest,authorityRevision:expectedRevision-1},
  frame:{schema:'custodial.regular-week-frame.v1',adapter:'custodial.regular-week-dated-adapter.v1',frameStart:weekStart,
   publicationId,versionId,projectionId,revision:expectedRevision,sourceDigest:digest(source),reviewedDigest:packet.reviewedDigest,
   availability:[...envelope.authority.projectionAvailability,{slotId:capacity,capacityId:capacity,ownerKind:'CONTRACTOR_CAPACITY',
    incumbentPersonId:null,serviceDate,shift:{...shift},breakChoice:'NONE',lunch:null}],
   replayDigest:lunchDocument.base_replay_digest,authorityDigest:lunchDocument.base_authority_digest,
   assignmentsDigest:digest(assignments),lunchDocument:structuredClone(lunchDocument)}};
 snapshot.latest_projection.replay_digest=saved.frame.replayDigest;
 return {snapshot,registration,lunch,saved,registered:{source_id:sourceId,compiler_input:source}};
}
let data;
const database={async connect(){return {async query(sql,args=[]){
 let result;
 if(sql.includes('custodial_action_actor_v1'))result={manager_id:manager.manager_id,manager_name:manager.manager_display_name};
 else if(sql.includes('static_weekly_v3_read_manager_snapshot'))result=data.snapshot;
 else if(sql.includes('static_weekly_v3_read_publication_source')){
  assert.equal(args[0],data.registration.publication_id);
  assert.ok([weekStart,serviceDate].includes(args[1]));
  result=structuredClone(data.registration);
  if(args[1]===weekStart)result.compiler_input.serviceDate=weekStart;
 }
 else if(sql.includes('static_weekly_read_regular_week_frame')){
  assert.deepEqual(args,[manager.manager_id,data.registration.publication_id,weekStart,projectionId]);result=data.saved;
 }else if(sql.includes('static_weekly_v3_read_authority_source')){
  assert.deepEqual(args,[data.registration.source_id]);result=data.registered;
 }
 else if(sql.includes('static_weekly_v8_read_lunch_document')){assert.deepEqual(args,[serviceDate]);result=data.lunch;}
 else assert.match(sql,/^(?:begin$|set local |select public\.custodial_begin_application_mutation\(\)|select pg_catalog\.pg_advisory_xact_lock|commit$|rollback$)/);
 return {rows:[{result:structuredClone(result)}]};
},release(){}};}};
const cp=createStaticWeeklyControlPlane({database,shutdownCompiler:async()=>{}});
try{
 for(const n of [7,8,9]){
  data=fixture(n);
  const original=structuredClone(data);
  const print=(extra={})=>cp.getCoverAllPrintDocument({...request,...extra});
  const doc=await print();
  assert.equal(doc.serviceDate,serviceDate);
  const pair=await renderCoverAllPdfPair(doc);
  assert.deepEqual(pair.texts.map(t=>t.language),['en','es','en-es']);
  assert.ok(pair.texts.every(t=>t.text.includes(serviceDate)&&t.text.includes('07:00 - 08:00')));
  for(const f of [...pair.files,pair.bilingualFile])assert.ok(Buffer.from(f.base64,'base64').toString('ascii',0,5)==='%PDF-');
  const binding=coverAllCanonicalBinding(doc,capacity,weekStart);
  assert.equal(binding.week_start,weekStart);
  const [contractor]=scopeCanonicalCoverAllDocument(doc,binding).contractors;
  assert.equal(contractor.periods.length,1);
  const [{start,end,areas}]=contractor.periods;
  assert.deepEqual([start,end,areas.length],['07:00','08:00',1]);
  assert.equal(areas[0].areaId,data.snapshot.latest_projection.assignments.find(a=>a.capacity_id===capacity).work_snapshot.locationId);
  await assert.rejects(print({expectedRevision:18}),{code:'coverall_print_accepted_revision_required'});
  await assert.rejects(print({projectionId:id(999)}),{code:'coverall_print_accepted_revision_required'});
  assert.deepEqual(data,original);
  async function rejects(change,code){
   data=structuredClone(original);change(data);
   await assert.rejects(print(),{code});
  }
  await rejects(d=>d.registration.compiler_input.version.regularWeekRevision.reviewedDigest='a'.repeat(64),'static_manual_period_source_changed');
  await rejects(d=>d.snapshot.week_end=serviceDate,'coverall_print_accepted_period_required');
  for(const mutate of [
   d=>d.registration.authority_revision++,d=>d.registration.source_id=id(90),
   d=>d.registration.compiler_input.serviceDate=weekStart,d=>d.snapshot.latest_projection.week_end=serviceDate,
   d=>d.snapshot.latest_projection.assignments.at(-1).projection_id=id(80),d=>d.lunch.projection_status='stale'
  ])await rejects(mutate,'coverall_print_accepted_revision_required');
  await rejects(d=>d.lunch.responsibilities[0].coverer_slot_id=id(90),'coverall_print_invalid_lunch_anchor');
  await rejects(d=>d.lunch.responsibilities[0].normal_owner_person_id=id(77),'coverall_print_invalid_lunch_anchor');
  await rejects(d=>d.lunch.responsibilities.push(d.lunch.responsibilities[0]),'coverall_print_invalid_lunch_anchor');
  await rejects(d=>d.lunch.responsibilities.pop(),'coverall_print_invalid_lunch_anchor');
  await rejects(d=>d.lunch.responsibilities[0].segments[0].window.start='00:00','coverall_print_invalid_lunch_anchor');
  for(const change of [
   d=>d.snapshot.exceptions[0].payload.availability.shift.end='09:00',
   d=>d.saved.frame.availability.at(-1).capacityId=id(88),
   d=>d.saved.frame.availability.at(-1).incumbentPersonId=id(90),
   d=>d.saved.frame.availability.at(-1).breakChoice='LUNCH',
   d=>d.lunch.responsibilities[0].coverer_capacity_id=id(90),
   d=>d.lunch.responsibilities[0].normal_owner_capacity_id=id(90),
   d=>d.lunch.loans[0].normal_owner_capacity_id=id(90),
   d=>d.lunch.document_identity='1'.repeat(64)
  ])await rejects(change,'coverall_print_accepted_revision_required');
  await rejects(d=>d.snapshot.exceptions=[],'coverall_print_no_bounded_manual_capacity');
  data=structuredClone(original);
  Object.assign(data.snapshot,{week_start:serviceDate,week_end:'2027-01-10'});
  await assert.rejects(print({weekStart:serviceDate}),{code:'coverall_print_accepted_period_required'});
  console.log('PASS edited '+n+'-person Wednesday frame, Monday print, exact relief, stale period/revision/projection and conflicting evidence');
 }
}finally{await cp.close();}
