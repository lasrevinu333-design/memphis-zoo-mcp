// Runs solely against the generated three-callout fixture. No real roster
// data, booking, publication, notification delivery or device connection.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-program.js';
import {prepareRegularStaffingIsolated,terminateStaticWeeklyCompilerForTest} from '../src/static-weekly-schedule-compiler-runtime.js';

installStaticWeeklySha256HexAccelerator(s=>createHash('sha256').update(s).digest('hex'));
const basis=JSON.parse(readFileSync(0));
const command=basis.originalCommand,actor={managerId:basis.managerId,managerName:'Synthetic Manager A'};
assert.equal(command.operationId,'10000000-0000-4000-8000-000000001936');
const run=basis=>prepareRegularStaffingIsolated({schema:'custodial.regular-week-staffing-request.v1',basis,command,actor},
 {deadlineAtMilliseconds:performance.now()+29500});
async function check(){
 if(!basis.coverAll){
  await assert.rejects(run(basis),{code:'static_manual_coverall_choice_required'});
  console.log('PASS Manager may confirm the third request without losing the first two');
  return;
 }
 const [entry]=basis.coverAll.confirmations,choice=entry.day;
 const {serviceDate:date,capacityId,shift,lunch}=choice;
 const {frame}=basis.coverAll.frames[choice.retainedProjectionId];
 const old=frame.envelope,former=old.assignments;
 const previous=old.authority.dayBases.find(x=>x.serviceDate===date);
 const {employeeId:out}=command.semanticBody;
 const seat=previous.availability.find(a=>a.incumbentPersonId===out);
 assert.equal(previous.absenceIds.length,2);
 assert.equal(previous.assignmentsDigest,choice.retainedPlanDigest);
 assert.ok(seat.shift.end>shift.end);
 const result=await run(basis),{envelope:e,lunchDocument:doc}=result;
 const day=e.authority.dayBases.find(x=>x.serviceDate===date);
 assert.equal(day.assignmentsDigest,choice.overlayDigest);
 assert.equal(day.retainedTwo.projectionId,choice.retainedProjectionId);
 assert.deepEqual(day.absenceIds,[...previous.absenceIds,command.operationId].sort());
 assert.deepEqual(day.absentPersonIds,[...previous.absentPersonIds,out].sort());
 assert.deepEqual(day.availability.slice(0,-1),previous.availability.map(a=>
  a.incumbentPersonId===out?{...a,status:'absent'}:a));
 assert.equal(day.contractor.capacityId,capacityId);
 assert.deepEqual(day.contractor.shift,shift);
 const other=r=>r.service_date!==date;
 assert.deepEqual(e.assignments.filter(other),former.filter(other));
 for(const key of ['loans','responsibilities'])assert.deepEqual(doc[key].filter(other),frame.lunchDocument[key].filter(other));
 const unchanged=former.filter(r=>!other(r)&&r.owner_person_id!==out&&r.baseline_owner_person_id!==out);
 const now=e.assignments.filter(r=>!other(r));
 for(const original of unchanged)assert.deepEqual(now.find(r=>r.plan_work_id===original.plan_work_id),original);
 const assigned=now.filter(r=>r.capacity_id===capacityId);
 assert.ok(assigned.length);
 for(const r of assigned){
  const {window:w}=r.work_snapshot;
  assert.ok(w.start>=shift.start&&w.end<=shift.end&&(w.end<=lunch.start||lunch.end<=w.start));
  assert.equal(r.owner_person_id,null);
  assert.equal(r.owner_kind,'CONTRACTOR_CAPACITY');
 }
 const late=former.filter(r=>!other(r)&&r.owner_person_id===out&&r.work_snapshot.window.end>shift.end);
 assert.ok(late.length);
 for(const r of late){
  const {window:w,locationCodeSnapshot:area}=r.work_snapshot;
  const gaps=now.filter(x=>x.status==='open'&&x.work_snapshot.locationCodeSnapshot===area&&
    x.work_snapshot.window.start<w.end&&x.work_snapshot.window.end>shift.end&&x.work_snapshot.window.end>w.start);
  assert.equal(gaps.length,1);
  assert.equal(gaps[0].work_snapshot.window.start,w.start>shift.end?w.start:shift.end);
  assert.equal(gaps[0].work_snapshot.window.end,w.end);
 }
 const [loan]=doc.loans.filter(l=>l.service_date===date&&l.normal_owner_capacity_id===capacityId);
 assert.equal(loan.normal_owner_person_id,null);
 assert.deepEqual([loan.coverage_start,loan.coverage_end],[lunch.start,lunch.end]);
 assert.ok(doc.notification_intents.every(i=>i.delivery_state==='NOT_ENQUEUED'));
 for(const alter of [b=>b.coverAll.confirmations[0].managerId=out,b=>b.coverAll.confirmations[0].day.shift.end=seat.shift.end,
  b=>b.coverAll.confirmations[0].day.overlayDigest='0'.repeat(64),b=>b.coverAll.confirmations.push(entry),
  b=>b.preparedExceptions=b.preparedExceptions.filter(r=>r.type!=='lunch'),
  b=>b.coverAll.frames[choice.retainedProjectionId].frame.envelope.assignments.pop(),
  b=>b.coverAll.frames[choice.retainedProjectionId].frame.lunchDocument.loans.shift()]){
  const {basisDigest,...b}=structuredClone(basis);alter(b);
  await assert.rejects(run({...b,basisDigest:digest(b)}));
 }
 const fd=Number(process.argv[2]);
 assert.ok(Number.isSafeInteger(fd)&&fd>=3);
 writeFileSync(fd,JSON.stringify(result));
 console.log('PASS isolated CoverAll worker and seven refusals',JSON.stringify({unchanged:unchanged.length,
   otherDates:e.assignments.filter(other).length,contractor:assigned.length,lateGaps:late.length}));
}
try{await check();}catch(e){console.error(e.code??e.name,e.stack?.split('\n').find(s=>s.startsWith('    at ')));process.exitCode=1;}
finally{await terminateStaticWeeklyCompilerForTest();}
