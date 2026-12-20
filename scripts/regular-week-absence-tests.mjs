import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {canonicalAuthorityInput,postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';
import {readCurrentWeekSource} from '../src/accepted-seven-manual-week.js';
import {currentManualVersion} from '../src/accepted-manual-week-selection.js';
import {prepareCurrentManualSourceDraft} from '../src/approved-manual-source-draft.js';
import {dateForWeekday,regularWeekSeed,replaceShift,reviewRegularWeek} from '../src/regular-week-model.mjs';
import {datedRules,planDatedDay} from '../src/regular-week-absence-day.js';
import {openings,prepareRegularProjection,rebuildRegularFrame} from '../src/regular-week-projection.js';

const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const weekStart='2026-12-30',serviceDate='2027-01-04',weekEnd='2027-01-05';
const capacity=id(4);
installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const {week}=readCurrentWeekSource(),parent=prepareCurrentManualSourceDraft(week).sourceDraft;
parent.version=canonicalAuthorityInput(currentManualVersion(week,parent.version),parent.slots,[],parent.proximity,weekStart).version;
for(const slot of parent.slots){
 const p=week.referenceBindings.people.find(p=>p.slotId===slot.id);
 if(p)slot.incumbencies=[{personId:p.employeeId,displayName:p.approvedName,effectiveStart:weekStart,effectiveEnd:null}];
}
parent.slots.push({id:capacity,label:'CoverAll01',kind:'CONTRACTOR_CAPACITY',contractorCapacity:true,capacityId:capacity,incumbencies:[],contractorAvailability:[
 {dayOfWeek:1,shift:{start:"08:00",end:"17:00"},qualifications:["general","custodial"],qualificationProvenance:"fixture",restrictions:[],
  restrictionProvenance:"fixture",productiveCapacityProvenance:"fixture",maxServiceEffortMinutes:1227,maxServiceEffortProvenance:"fixture"}]});
const hires=parent.version.vacantSlotIds.map((slotId,i)=>({employeeId:id(10+i),hireId:id(20+i),slotId,
 displayName:'Fixture hire '+i,effectiveStart:weekStart}));
function fixture(count,edit=()=>{}){
 const seed=regularWeekSeed(week,weekStart,hires.slice(0,count-7)),plan=structuredClone(seed.plan);
 const monday=plan.days[0];
 for(const [i,p] of seed.people.slice(7).entries()){
  monday.shifts.push({id:p.id,start:'08:00',end:'17:00',lunch:'12:00',relief:null});
  monday.areas[i?'AQUARIUM':'EXPO'][0].owner=p.id;
 }
 edit(plan,seed);
 const {issues,coverage,lunches}=reviewRegularWeek(seed,plan);
 assert.deepEqual(issues,[]);
 const request={schema:'custodial.regular-week-draft.v1',people:seed.people.map(({id,name})=>({id,name})),sourceDigest:seed.sourceDigest,
  plan,effectiveStart:weekStart,binding:{effectiveStart:weekStart,publishedThrough:weekEnd}};
 const packet={schema:'custodial.regular-week-publication.v1',request,coverage,lunches,openings:openings(coverage),windows:seed.windows,people:seed.people,
  qualifiedHireIds:seed.people.slice(7).map(p=>p.hireId),reviewedDigest:digest({request,coverage,lunches})};
 const {source,versionId,publicationId,sourceId,frames:[{envelope,lunchDocument}]}=prepareRegularProjection(packet,parent);
 const before={frameStart:weekStart,frameEnd:weekEnd,envelope,lunchDocument};
 return {packet,source,versionId,publicationId,sourceId,before};
}

import {approvedManualUncoveredWindows,withApprovedManualStaffingCoverage} from '../src/approved-manual-coverage-display.js';
import {isDeepStrictEqual as same} from 'node:util';
const find=name=>week.referenceBindings.people.find(p=>p.approvedName.startsWith(name+' ')).employeeId;
const absent=(employeeId,index)=>({employeeId,absenceId:id(70+index)});
const context=(data,changes)=>({...data,frameStart:weekStart,operationId:id(75),basisDigest:'b'.repeat(64),changes});
const change=(serviceDate,ids)=>[{serviceDate,absences:ids.map(absent)}];
function verify({source,before},frame,date,ids){
 const {assignments,authority:a}=frame.envelope;
 const other=r=>r.service_date!==date;
 assert.deepEqual(assignments.filter(other),before.envelope.assignments.filter(other));
 assert.deepEqual(frame.lunchDocument.loans.filter(other),before.lunchDocument.loans.filter(other));
 const rows=assignments.filter(r=>!other(r)),avail=a.projectionAvailability.filter(r=>r.serviceDate===date);
 assert.deepEqual(avail.filter(a=>a.status==='absent').map(a=>a.incumbentPersonId).sort(),[...new Set(ids)].sort());
 assert.equal(frame.lunchDocument.loans.filter(l=>!other(l)).length,avail.length-new Set(ids).size);
 for(const r of rows){
  const w=r.work_snapshot;
  if(r.status==='open'){
   assert.equal(r.owner_person_id,null);assert.equal(r.owner_slot_id,null);assert.equal(w.ownerSlotId,null);continue;
  }
  const p=avail.find(p=>p.incumbentPersonId===r.owner_person_id);
  assert.ok(p&&p.status==='working'&&p.slotId===r.owner_slot_id&&w.ownerSlotId===p.slotId);
  assert.ok(p.shift.start<=w.window.start&&p.shift.end>=w.window.end);
  assert.ok(p.lunch.end<=w.window.start||p.lunch.start>=w.window.end);
 }
 for(const code of new Set(rows.map(r=>r.work_snapshot.locationCodeSnapshot))){
  const extract=list=>list.filter(r=>!other(r)&&r.work_snapshot.locationCodeSnapshot===code).map(r=>r.work_snapshot)
    .sort((a,b)=>a.window.start.localeCompare(b.window.start));
  const work=extract(rows),old=extract(before.envelope.assignments);
  const totals=work=>[work[0].window.start,work.at(-1).window.end,work.reduce((n,r)=>n+Math.round(1e4*r.serviceEffortMinutes),0)];
  assert.deepEqual(totals(work),totals(old));
  for(let i=1;i<work.length;i++)assert.equal(work[i-1].window.end,work[i].window.start);
 }
 assert.equal(new Set(assignments.map(r=>r.plan_work_id)).size,assignments.length);
 assert.equal(a.inputDigest,digest(source));
 const gaps=approvedManualUncoveredWindows({version:source.version,assignments,frameStart:weekStart});
 for(const g of gaps){
  const open=assignments.filter(r=>r.service_date===g.serviceDate&&r.work_snapshot.locationNameSnapshot===g.area&&r.status==='open');
  assert.ok(open.some(r=>r.work_snapshot.window.start===g.start)&&open.some(r=>r.work_snapshot.window.end===g.end));
 }
}
const base=fixture(7);
assert.ok(same(rebuildRegularFrame(base.packet,base.source,weekStart),base.before));
import {prepareRegularAbsenceFrame as prepare} from '../src/regular-week-absence.js';
for(const count of [7,8,9]){
 const data=count===7?base:fixture(count),employeeId=count===7?find('Xavier'):id(10+count-8);
 const args=context(data,change(serviceDate,[employeeId]));
 const frame=await prepare(args);
 verify(data,frame,serviceDate,[employeeId]);
 assert.ok(same(await prepare(args),frame));
 assert.ok(same(data.before,rebuildRegularFrame(data.packet,data.source,weekStart)));
 const overlap=await prepare(context(data,change(serviceDate,[employeeId,employeeId])));
 assert.ok(same(overlap.envelope.assignments,frame.envelope.assignments));
 assert.equal(overlap.envelope.authority.dayBases[0].absenceIds.length,2);
 const returned=await prepare(context(data,[]));
 assert.ok(same(returned.envelope.assignments,data.before.envelope.assignments));
 assert.ok(same(returned.lunchDocument.loans,data.before.lunchDocument.loans));
}
const thu='2026-12-31';
// A real vacancy stays open for each required minute, even when the last
// scheduled worker calls out. The other six days keep their original rows.
{
 const only=find('Derrick');
 const data=fixture(7,plan=>{
  const day=plan.days.find(d=>d.weekday===4);
  for(const s of [...day.shifts])if(s.id!==only)replaceShift(day,s.id,null);
  assert.deepEqual(day.shifts.map(s=>s.id),[only]);
 });
 const frame=await prepare(context(data,change(thu,[only])));
 verify(data,frame,thu,[only]);
 const assignments=frame.envelope.assignments;
 const rows=assignments.filter(r=>r.service_date===thu);
 assert.ok(rows.length&&rows.every(r=>r.status==='open'&&r.owner_person_id===null&&r.owner_slot_id===null));
 assert.equal(frame.lunchDocument.loans.some(r=>r.service_date===thu),false);
 const gaps=approvedManualUncoveredWindows({version:data.source.version,assignments,frameStart:weekStart})
  .filter(g=>g.serviceDate===thu);
 const work=data.source.version.assignments.filter(w=>w.dayOfWeek===4&&w.required);
 const areas=new Set(work.map(w=>w.locationNameSnapshot));
 assert.equal(areas.size,23);
 assert.equal(gaps.length,23);
 for(const area of areas){
  const windows=work.filter(w=>w.locationNameSnapshot===area).map(w=>w.window).sort((a,b)=>a.start.localeCompare(b.start));
  assert.deepEqual(gaps.find(g=>g.area===area),{area,serviceDate:thu,start:windows[0].start,end:windows.at(-1).end});
 }
 console.log('PASS final scheduled worker absent, 23 exact dated openings and no relief');
}

for(const [one,two,recipient,start] of [['Kathy','Alijah','Derrick','11:00'],['Derrick','Alijah','Kathy','10:00'],['Kathy','Derrick',null,null]]){
 const ids=[find(one),find(two)],frame=await prepare(context(base,change(thu,ids)));
 verify(base,frame,thu,ids);
 const day=frame.envelope.authority.dayBases[0];
 if(recipient){
  assert.equal(day.manualLunch.owner,find(recipient));assert.equal(day.manualLunch.start,start);
  assert.ok(frame.envelope.assignments.some(a=>a.service_date===thu&&a.status==='open'&&a.work_snapshot.window.start<=start&&a.work_snapshot.window.end>start));
 }else{
  const rows=frame.envelope.assignments.filter(a=>a.service_date===thu&&a.work_snapshot.locationCodeSnapshot==='HERPETARIUM');
  assert.ok(rows.length&&rows.every(a=>a.status==='open'));
  // Herpetarium remains required through the regular close, including
  // the hours after the restricted employee's shift. Preserve other work.
  const {envelope:e}=frame;
  const prepared={state:'PREPARED',preview:{weeks:[{publicationId:base.publicationId,versionId:base.versionId,
   week_start:weekStart,week_end:weekEnd,compilerVersion:'regular-week-v1',
   sourceDigest:e.authority.inputDigest,assignments:e.assignments}]}};
  const read=()=>withApprovedManualStaffingCoverage(prepared,async(pub,start)=>{
   assert.equal(pub,base.publicationId);assert.equal(start,weekStart);
   return {publication_id:pub,version_id:base.versionId,compiler_input:structuredClone(base.source)};
  });
  const preview=await read(),gaps=preview.preview.weeks[0].prearrivalUnowned;
  assert.deepEqual(gaps.filter(g=>g.serviceDate===thu&&g.area==='Herpetarium'),
   [{serviceDate:thu,area:'Herpetarium',start:'07:00',end:'16:00'}]);
  assert.ok(e.assignments.some(a=>a.service_date===thu&&a.status==='assigned'));
  assert.deepEqual(await read(),preview);
  console.log('PASS Manager Thursday Herpetarium 07:00-16:00 uncovered with remaining work assigned');
 }
}
for(const changes of [change('2026-12-20',[find('Xavier')]),change(thu,[find('Xavier')]),change(thu,[find('Alijah'),find('Derrick'),find('Kathy')])])
 await assert.rejects(prepare(context(base,changes)));
console.log('PASS regular week dated assignments, duplicate PTO, returns, 7/8/9, two manual Thursday lunches and Herpetarium');
// Preserve the complete two-absence plan. Only the approved empty position
// may change, even with a short contractor shift. Returning restores the
// exact earlier day without another solve.
{
 const ids=[find('Karen'),find('Jada')],third=find('Xavier');
 const two=await prepare(context(base,change(serviceDate,ids)));
 const {authority:a,assignments}=two.envelope,day=a.dayBases[0];
 const seat=day.availability.find(x=>x.incumbentPersonId===third);
 const lunch=day.lunches.find(x=>x.owner===third);
 const helper=day.availability.find(x=>x.incumbentPersonId===lunch.relief);
 const retained={projectionId:id(55),envelopeIdentity:two.envelope.database_projection_identity,
  lunchDocumentIdentity:two.lunchDocument.document_identity,authorityRevision:38,frame:two};
 const substitute={slotId:capacity,serviceDate,shift:{...seat.shift,end:'16:15'},lunch:{start:'12:00',end:'13:00'},lunchCovererSlotId:helper.slotId,
  managerConfirmed:true,actualHoursConfirmed:true,confirmationReference:'Synthetic reviewed third shift'};
 const proof={projectionId:id(55),envelopeIdentity:retained.envelopeIdentity,lunchDocumentIdentity:retained.lunchDocumentIdentity,
  authorityRevision:38,assignmentsDigest:day.assignmentsDigest};
 const run=(changes,record=retained)=>prepare({...context(base,changes),retained:[{...record,serviceDate}]});
 const adjusted=[{...change(serviceDate,[...ids,third])[0],proof,substitute}];
 const result=await run(adjusted),rows=result.envelope.assignments.filter(r=>r.service_date===serviceDate);
 assert.ok(rows.some(r=>r.owner_kind==='CONTRACTOR_CAPACITY'));
 assert.ok(rows.some(r=>r.status==='open'&&r.work_snapshot.window.start==='16:15'));
 assert.ok(rows.every(r=>!r.owner_person_id||![...ids,third].includes(r.owner_person_id)));
 for(const row of rows.filter(r=>r.owner_kind==='CONTRACTOR_CAPACITY')){
  assert.equal(row.owner_person_id,null);assert.equal(row.owner_slot_id,capacity);
  assert.ok(row.work_snapshot.window.start>=seat.shift.start&&row.work_snapshot.window.end<='16:15');
 }
 for(const prior of assignments.filter(r=>r.service_date===serviceDate&&r.owner_person_id!==third&&r.baseline_owner_person_id!==third))
  assert.ok(rows.some(r=>same(r,prior)));
 assert.ok(result.lunchDocument.loans.some(l=>l.normal_owner_capacity_id===capacity&&l.normal_owner_person_id===null));
 const back=await run([{...change(serviceDate,ids)[0],proof}]);
 assert.ok(same(back.envelope.assignments,two.envelope.assignments));
 assert.ok(same(back.envelope.authority.dayBases,two.envelope.authority.dayBases));
 assert.ok(same(back.lunchDocument,two.lunchDocument));
 for(const mutate of [r=>r.authorityRevision++,r=>r.frame.envelope.assignments.pop(),r=>r.frame.lunchDocument.loans.shift(),
  r=>r.envelopeIdentity='0'.repeat(64),r=>r.projectionId=id(8)]){
  const record=structuredClone(retained);mutate(record);await assert.rejects(run(adjusted,record));
 }
 console.log('PASS retained two-absence plan, reduced third hours, separate lunch, exact return and stale evidence refusal');
}

if(process.argv.includes('--matrix'))for(const count of [7,8,9]){
 let cases=0,manual=0;
 const data=fixture(count),{source,packet}=data,rules=datedRules(week,source);
 for(const d of packet.request.plan.days){
  if(count>7&&d.weekday!==1)continue;
  const date=dateForWeekday(weekStart,d.weekday);
  for(const [i,one] of d.shifts.entries())for(const two of [null,...d.shifts.slice(i+1)]){
   const ids=[one.id,...(two?[two.id]:[])],start=performance.now();
   const day=await planDatedDay({...data,rules,change:change(date,ids)[0],deadline:start+30000});
   const opens=day.assignments.filter(r=>r.status==='open');
   const rows=day.assignments;
   for(const a of rows){
    const p=day.availability.find(b=>b.incumbentPersonId===a.owner_person_id);
    const {window:w}=a.work_snapshot;
    if(a.status==='assigned')assert.ok(p?.status==='working'&&p.shift.start<=w.start&&p.shift.end>=w.end&&(p.lunch.end<=w.start||p.lunch.start>=w.end));
    if(a.owner_person_id===find('Alijah')&&a.work_snapshot.locationCodeSnapshot==='HERPETARIUM'&&d.weekday!==1)assert.notEqual(a.explanation.kind,'regular');
   }
   for(const r of opens)assert.equal(r.owner_slot_id,null);
   cases++;if(day.manualLunch)manual++;
   const points=day.loads.map(s=>Object.values(s.points).reduce((n,v)=>n+v,0));
   assert.ok(points.every(x=>x>=0&&x<=136));
  }
 }
 assert.equal(cases,count===7?107:count===8?28:36);
 assert.equal(manual,count===7?2:0);
 console.log('PASS one and two absences',{count,cases,manual});
}
