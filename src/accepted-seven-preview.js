// Read-only planning output for the approved ordinary week. Ownership comes
// from the compiler, including early starts, closing handoffs and lunch relief.
import assert from 'node:assert/strict';
import {readCurrentWeekSource} from './accepted-seven-manual-week.js';
import {prepareApprovedManualCompilerData} from './approved-manual-compiler-data.js';
import {prepareCurrentManualSourceDraft} from './approved-manual-source-draft.js';
import {currentManualVersion} from './accepted-manual-week-selection.js';
import {validateAcceptedSevenOnCallLunch,isAcceptedSevenOnCallLunch} from './accepted-seven-on-call-lunch.js';

export function prepareCurrentWeekPreview(){
 const {week}=readCurrentWeekSource();
 const compilerData=prepareApprovedManualCompilerData(week);
 const sourceDraft=prepareCurrentManualSourceDraft(week);
 const version=currentManualVersion(week,sourceDraft.sourceDraft.version);
 const authority=validateAcceptedSevenOnCallLunch(version);
 assert.ok(authority);
 const people=new Map(week.referenceBindings.people.map(p=>[p.slotId,p]));
 function at(day,time){
  assert.match(time,/^(?:[01]\d|2[0-3]):[0-5]\d$/,'Exact static clock time required');
  const plan=week.days.find(d=>d.day===day);
  assert.ok(plan,'Unknown manual weekday');
  const dayOfWeek=plan.weekday;
  const active=window=>window.start<=time&&time<window.end;
  const phase=plan.phases.find(active);
  const relief=new Map();
  for(const loan of compilerData.lunchCoveragePolicy.loans){
   if(loan.dayOfWeek!==dayOfWeek||!active(loan.window))continue;
   for(const area of loan.areas){
    assert.ok(!relief.has(area.locationCode),'Overlapping lunch relief');
    relief.set(area.locationCode,{loan,covererSlotId:area.covererSlotId});
   }
  }
  const owners=[];
  for(const work of compilerData.assignmentInputs){
   if(work.dayOfWeek!==dayOfWeek||!active(work.window))continue;
   const {locationNameSnapshot:group,locationCodeSnapshot:locationCode,locationId,ownerSlotId}=work;
   const appointment=relief.get(locationCode);
   let slotId=ownerSlotId;
   let reason=slotId===work.originSlotId?'BASE':'INHERITED_ALERTS_AND_ISSUES_ONLY';
   if(appointment){
    const {loan,covererSlotId}=appointment;
    assert.equal(loan.normalOwnerSlotId,ownerSlotId);
    slotId=covererSlotId;
    const onCall=isAcceptedSevenOnCallLunch({authority,dayOfWeek,normalOwnerSlotId:ownerSlotId,
     window:loan.window,covererSlotId,covererPersonId:people.get(slotId).employeeId,
     sourceNamedCovererSlotId:covererSlotId,entries:[{work}]});
    reason=onCall?authority.coverage:'FULL_HOUR_LUNCH_RELIEF';
    relief.delete(locationCode);
   }
   const {approvedName:employee,employeeId}=people.get(slotId);
   const available=compilerData.availabilityInputs.find(p=>p.dayOfWeek===dayOfWeek&&p.slotId===slotId);
   assert.ok(available&&active(available.shift)&&!active(available.lunch),'Owner must be working');
   owners.push({group,employee,reason,employeeId,slotId,locationCode,locationId});
  }
  assert.equal(relief.size,0,'Lunch relief lacks a scheduled area');
  return {schema:'custodial.approved-manual-day-preview.v1',day,dataDigest:week.dataDigest,
   activation:'HELD',published:false,receiptEligible:false,unresolvedPolicies:[...week.activation.unresolvedPolicies],
   status:owners.length?'APPROVED_PLANNING_PREVIEW_ONLY':'OUTSIDE_STAFFED_COVERAGE',owners,
   zooWideCoverage:phase?.zooWideCoverage??false,createsMandatoryInheritedCleaningRoutes:false};
 }
 return {week,compilerData,sourceDraft,at};
}
