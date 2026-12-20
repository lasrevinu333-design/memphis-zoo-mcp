import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applyRegularWeekThirdAbsence as apply} from '../src/regular-week-third.js';
import {postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';

const dates=['2026-12-21','2027-01-04'];
const person=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const slot=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
const span=(start,end)=>({start,end});
const shift=span('08:00','17:00');
const template={dayOfWeek:1,shift,qualifications:['general'],qualificationProvenance:'source',
 restrictions:[],restrictionProvenance:'source',productiveCapacityProvenance:'source',
 maxServiceEffortMinutes:120,maxServiceEffortProvenance:'source'};
function scenario(serviceDate=dates[0]){
 const staff=[1,2,3,4,5];
 const people=staff.map(n=>({id:person(n),position:slot(n),name:'Employee '+n}));
 const slots=people.map(p=>({id:p.position,incumbencies:[{personId:p.id,displayName:p.name,effectiveStart:dates[0]}]}));
 slots.push({id:slot(6),kind:'CONTRACTOR_CAPACITY',contractorCapacity:true,capacityId:slot(6),
  label:'CoverAll01',incumbencies:[],contractorAvailability:[structuredClone(template)]});
 const breaks=[null,'09:00','10:00','12:00','11:00','13:00'];
 const lunches=staff.map(n=>({weekday:1,date:serviceDate,owner:person(n),start:breaks[n],
  end:parseInt(breaks[n],10)+1+':00',relief:n===4?person(3):person(4)}));
 const availability=staff.map(n=>({...structuredClone(template),slotId:slot(n),serviceDate,incumbentPersonId:person(n),
  incumbentName:people[n-1].name,status:n<=2?'absent':'working',lunch:span(lunches[n-1].start,lunches[n-1].end)}));
 const duties=[],assignments=[];
 function duty(area,start,end,owner,recipient,effort,kind){
  const workId=area+'-'+start,window=span(start,end),purpose={regular:'NORMAL_AREA_OWNERSHIP',
   relief:'lunch_coverage',handoff:'INHERITED_ALERTS_AND_ISSUES_ONLY',uncovered:'UNCOVERED'}[kind];
  const actual=people[owner-1],normal=people[recipient-1];
  const work={workId,dayOfWeek:1,locationId:'location-'+area,locationCodeSnapshot:area,window,
   serviceEffortMinutes:effort,serviceEffortProvenance:'source',requiredQualifications:['general'],qualificationProvenance:'source',
   restrictedSlotIds:[],restrictions:[],restrictionProvenance:'source',ownerSlotId:actual?.position??null,
   originSlotId:actual?.position??null,manualBaseOwnerSlotId:normal?.position??null,coveragePurpose:purpose};
  duties.push({...structuredClone(work),ownerSlotId:normal?.position??null});
  const identity={plan_work_id:'1:'+workId,service_date:serviceDate,optimized_owner_slot_id:work.ownerSlotId,
   optimized_owner_person_id:actual?.id??null,baseline_owner_slot_id:normal?.position??null,baseline_owner_person_id:normal?.id??null};
  assignments.push({...identity,day_of_week:1,work_id:workId,status:actual?'assigned':'open',reason_code:actual?null:'regular_week_uncovered',
   owner_slot_id:work.ownerSlotId,owner_person_id:actual?.id??null,baseline_owner_name:normal?.name??null,
   original_actor_person_id:normal?.id??null,original_actor_name:normal?.name??null,work_snapshot:{...work,parentWorkIds:[workId]},
   owner_digest:actual?digest({planWorkId:identity.plan_work_id,slotId:work.ownerSlotId,serviceDate,personId:actual.id}):null,
   exact_owner_identity:digest(identity),explanation:{contract:'regular_week',kind}});
 }
 duty('A','08:00','12:00',3,3,0.0001,'regular');
 duty('A','12:00','13:00',4,3,0,'relief');
 duty('A','13:00','17:00',3,3,0,'regular');
 duty('B','08:00','11:00',4,4,2,'regular');
 duty('B','11:00','12:00',3,4,0,'relief');
 duty('B','12:00','15:00',4,4,0,'regular');
 duty('B','15:00','17:00',3,3,1.2345,'handoff');
 duty('C','08:00','17:00',null,null,0,'uncovered');
 const source={serviceDate:dates[0],slots,version:{regularWeekRevision:{people},assignments:duties,
  effectiveStart:dates[0],slotAvailability:availability.map(a=>({...a,status:'working'}))}};
 return {source,acceptedDay:{serviceDate,weekday:1,assignments,availability,lunches:lunches.slice(2),absentPersonIds:[person(1),person(2)]},
  absentPersonId:person(3),substitute:{slotId:slot(6),serviceDate,shift:{...shift},lunch:span('12:00','13:00'),
   lunchCovererSlotId:slot(4),managerConfirmed:true,actualHoursConfirmed:true,confirmationReference:'test'}};
}
const select=(result,area)=>result.assignments.filter(a=>a.work_snapshot.locationCodeSnapshot===area);
const picture=rows=>rows.map(r=>[r.work_snapshot.window.start,r.work_snapshot.window.end,r.owner_slot_id,r.baseline_owner_slot_id,r.explanation.kind]);
const budget=rows=>rows.reduce((total,r)=>total+Math.round(1e4*r.work_snapshot.serviceEffortMinutes),0);

test('Only the third employee is replaced. Actual and lunch recipient identities stay distinct on both frames.',()=>{
 for(const date of dates){
  const input=scenario(date),before=structuredClone(input),day=apply(input);
  assert.deepEqual(input,before);
  assert.deepEqual(day,apply(before));
  assert.deepEqual(day.absentPersonIds,[person(1),person(2),person(3)]);
  assert.deepEqual(day.contractor,{...input.substitute,capacityId:slot(6),kind:'CONTRACTOR_CAPACITY',replacedPersonId:person(3)});
  assert.equal(day.availability.find(a=>a.slotId===slot(3)).status,'absent');
  const capacity=day.availability.find(a=>a.slotId===slot(6));
  assert.equal(capacity.incumbentPersonId,null);
  assert.equal(capacity.ownerKind,'CONTRACTOR_CAPACITY');
  assert.equal(day.lunches.length,2);
  assert.equal(day.lunches[0].relief,null);
  assert.equal(day.lunches[0].covererCapacityId,slot(6));
  assert.deepEqual(picture(select(day,'A')),[['08:00','12:00',slot(6),slot(6),'regular'],
   ['12:00','13:00',slot(4),slot(6),'relief'],['13:00','17:00',slot(6),slot(6),'regular']]);
  assert.deepEqual(picture(select(day,'B'))[1],['11:00','12:00',slot(6),slot(4),'relief']);
  for(const row of day.assignments){
   if(row.owner_slot_id===slot(6)){
    assert.equal(row.owner_kind,'CONTRACTOR_CAPACITY');assert.equal(row.capacity_id,slot(6));
    assert.equal(row.owner_person_id,null);assert.equal(row.optimized_owner_person_id,null);
   }
   if(row.baseline_owner_slot_id===slot(6))assert.equal(row.baseline_owner_person_id,null);
  }
  for(const i of [3,5,7])assert.deepEqual(day.assignments[i],before.acceptedDay.assignments[i]);
  day.assignments[0].work_snapshot.window.start='00:00';
  day.availability[0].status='working';
  assert.deepEqual(input,before,'cancellation can reuse the unchanged accepted two');
 }
});
test('Shorter hours and a moved lunch split only the affected work and conserve zero and fractional loads',()=>{
 const input=scenario();
 Object.assign(input.substitute,{shift:span('09:07','15:11'),lunch:span('11:40','12:40'),lunchCovererSlotId:slot(5)});
 const result=apply(input);
 assert.deepEqual(picture(select(result,'A')),[['08:00','09:07',null,null,'uncovered'],
  ['09:07','11:40',slot(6),slot(6),'regular'],['11:40','12:00',slot(5),slot(6),'relief'],
  ['12:00','12:40',slot(5),slot(6),'relief'],['12:40','13:00',slot(6),slot(6),'regular'],
  ['13:00','15:11',slot(6),slot(6),'regular'],['15:11','17:00',null,null,'uncovered']]);
 assert.deepEqual(picture(select(result,'B')).slice(1,3),[['11:00','11:40',slot(6),slot(4),'relief'],
  ['11:40','12:00',null,null,'uncovered']]);
 assert.equal(new Set(result.assignments.map(r=>r.work_id)).size,result.assignments.length);
 assert.deepEqual(result,apply(input));
 for(const area of ['A','B','C'])assert.equal(budget(select(result,area)),budget(select(input.acceptedDay,area)));
 assert.deepEqual(select(result,'C'),select(input.acceptedDay,'C'));
});
test('Declines invalid identity, stale dates, missing confirmation, malformed capacity and inaccurate breaks',()=>{
 for(const edit of [
  x=>x.absentPersonId=person(1),x=>x.acceptedDay.absentPersonIds.pop(),x=>x.acceptedDay.absentPersonIds[1]=person(1),
  x=>x.substitute.slotId=slot(1),x=>x.substitute.personId=person(3),x=>x.source.slots.at(-1).incumbencies.push({}),
  x=>x.source.slots.at(-1).contractorAvailability.push(template),x=>x.source.slots.at(-1).contractorAvailability[0].qualificationProvenance='',
  x=>x.substitute.managerConfirmed=false,x=>x.substitute.actualHoursConfirmed=false,x=>x.substitute.serviceDate=dates[1],
  x=>x.substitute.confirmationReference=' ',x=>x.substitute.lunch.end='12:59',x=>x.substitute.shift.end='22:00',
  x=>x.substitute.lunchCovererSlotId=slot(1),x=>x.substitute.shift.start='7:00',x=>x.substitute.lunchCovererSlotId=slot(6)
 ]){
  const input=scenario();edit(input);assert.throws(()=>apply(input),String(edit));
 }
});
test('Unqualified capacity or helper never acquires restricted work',()=>{
 for(const mutate of [
  x=>x.source.slots.at(-1).contractorAvailability[0].qualifications=[],
  x=>x.source.slots.at(-1).contractorAvailability[0].restrictions=['location-A'],
  x=>x.acceptedDay.assignments.slice(0,3).forEach(r=>r.work_snapshot.restrictedSlotIds=[slot(6)])
 ]){
  const input=scenario();mutate(input);
  const day=apply(input);
  for(const row of select(day,'A'))assert.equal(row.status,'open');
 }
 const input=scenario();
 input.acceptedDay.availability[3].restrictions=['location-A'];
 const day=apply(input);
 assert.equal(select(day,'A')[1].status,'open');
 assert.equal(select(day,'A')[0].owner_slot_id,slot(6));
});
test('Preserve approved concurrent loans but decline an added overlapping loan',()=>{
 const input=scenario();
 const {availability,lunches,assignments}=input.acceptedDay;
 availability[4].lunch=span('12:00','13:00');
 Object.assign(lunches[2],availability[4].lunch);
 const extra=structuredClone(assignments[1]);
 Object.assign(extra,{work_id:'D',plan_work_id:'1:D',baseline_owner_slot_id:slot(5),baseline_owner_person_id:person(5)});
 Object.assign(extra.work_snapshot,{workId:'D',locationCodeSnapshot:'D',manualBaseOwnerSlotId:slot(5)});
 assignments.push(extra);
 const retained=apply(input);
 assert.equal(select(retained,'A')[1].owner_slot_id,slot(4));
 assert.deepEqual(select(retained,'D'),[extra]);
 input.substitute.lunch=span('12:15','13:15');
 const moved=apply(input);
 assert.deepEqual(picture(select(moved,'A')).slice(1,4),[
  ['12:00','12:15',slot(6),slot(6),'regular'],['12:15','13:00',null,null,'uncovered'],
  ['13:00','13:15',slot(4),slot(6),'relief']]);
});
test('Reject stale or conflicting retained identities and over-capacity input',()=>{
 for(const mutate of [
  x=>x.acceptedDay.assignments[0].owner_person_id=person(5),
  x=>x.acceptedDay.assignments[1].baseline_owner_person_id=person(5),
  x=>x.acceptedDay.assignments[4].baseline_owner_slot_id=slot(5),
  x=>x.acceptedDay.lunches[0].date=dates[1],
  x=>x.acceptedDay.availability[2].incumbentName='Stale',
  x=>x.source.slots.at(-1).contractorAvailability[0].maxServiceEffortMinutes=1
 ]){
  const input=scenario();mutate(input);
  assert.throws(()=>apply(input),String(mutate));
 }
});
test('Retained Herpetarium loan is on call only, never transferable to a moved appointment',async()=>{
 const {acceptedSevenOnCallLunchAuthority}=await import('../src/accepted-seven-on-call-lunch.js');
 const authority=acceptedSevenOnCallLunchAuthority();
 const input=scenario(),{source,acceptedDay,substitute}=input;
 source.version.regularWeekRevision.referenceRatings={acceptedSevenOnCallLunch:authority,
  manifestSha256:'fe02bbdebc736d95360b55cc7dfe5b73c5a9eaa76f364f1c0f4420a0afb9950f',
  acceptedCandidateSha256:authority.acceptedCandidateSha256,acceptedManualDataDigest:authority.manualDataDigest};
 const date='2026-12-23',weekday=3;
 acceptedDay.serviceDate=substitute.serviceDate=date;
 acceptedDay.weekday=weekday;
 for(const a of acceptedDay.availability){a.dayOfWeek=weekday;a.serviceDate=date;}
 for(const a of source.version.slotAvailability)a.dayOfWeek=weekday;
 for(const row of acceptedDay.assignments){
  row.day_of_week=row.work_snapshot.dayOfWeek=weekday;
  row.service_date=date;
 }
 for(const l of acceptedDay.lunches){l.weekday=weekday;l.date=date;}
 source.slots.at(-1).contractorAvailability[0].dayOfWeek=weekday;
 for(const a of source.version.assignments)a.dayOfWeek=weekday;
 for(const work of [...source.version.assignments,...acceptedDay.assignments.map(r=>r.work_snapshot)]){
  if(work.locationCodeSnapshot==='A')Object.assign(work,{locationId:authority.locationId,locationCodeSnapshot:'HERPETARIUM',
   includedLocations:[{locationId:authority.locationId}],restrictedSlotIds:[authority.helperSlotId]});
 }
 const revised=JSON.parse(JSON.stringify(input).replaceAll(person(4),authority.helperEmployeeId).replaceAll(slot(4),authority.helperSlotId));
 assert.equal(select(apply(revised),'HERPETARIUM')[1].owner_slot_id,authority.helperSlotId);
 revised.substitute.lunch=span('12:15','13:15');
 const rows=select(apply(revised),'HERPETARIUM');
 assert.ok(rows.every(r=>r.owner_slot_id!==authority.helperSlotId));
 assert.ok(rows.some(r=>r.status==='open'&&r.work_snapshot.window.start==='12:15'));
});
