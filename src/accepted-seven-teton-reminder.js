// Exact owner-requested display reminder within existing Teton work only.
// No new location/member/tag, cleaning route, clock rule or staffing change.
import assert from 'node:assert/strict';
import {readFileSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {ACCEPTED_SEVEN_DATA_DIGEST,ACCEPTED_SEVEN_SHA256} from './accepted-seven-manual-week.js';
import {prepareApprovedManualCompilerData} from './approved-manual-compiler-data.js';
const decisionSha='285588608b81f91a2c162f29894a370acd7d8cb0fab29fa8c9faa2ddba750790';
export function acceptedSevenTetonReminderAuthority(){
 const file=new URL('../config/schedules/accepted-seven-20261115/teton-grizzly-reminder-decision.json',import.meta.url),st=lstatSync(file);
 assert.ok(st.isFile()&&!st.isSymbolicLink()&&st.size<=16384);
 const bytes=readFileSync(file);assert.equal(createHash('sha256').update(bytes).digest('hex'),decisionSha,'Exact Teton reminder decision required');
 const decision=JSON.parse(bytes);
 return {schema:decision.schema,acceptedCandidateSha256:ACCEPTED_SEVEN_SHA256,manualDataDigest:ACCEPTED_SEVEN_DATA_DIGEST,
  ownerDecisionSha256:decisionSha,locationCode:decision.locationCode,primaryLocationId:decision.primaryLocationId,
  includedLocationIds:decision.includedLocationIds,reminder:decision.reminder,newLocation:false,newNfcTag:false,
  ownershipShiftLunchAndWorkloadUnchanged:true,historyRewritten:false};
}
export function withAcceptedSevenTetonReminder({week,version}){
 assert.equal(week.dataDigest,ACCEPTED_SEVEN_DATA_DIGEST);
 const {assignmentInputs}=prepareApprovedManualCompilerData(week);
 const authority=acceptedSevenTetonReminderAuthority(),binding=week.referenceBindings.groups.find(g=>g.referenceCode===authority.locationCode);
 assert.equal(binding.primaryLocationId,authority.primaryLocationId);
 assert.deepEqual(binding.includedLocations.map(l=>l.locationId).sort(),[...authority.includedLocationIds].sort());
 assert.equal(version.assignments.length,323);
 const isTeton=row=>row.locationCodeSnapshot===authority.locationCode;
 const parents=new Map(assignmentInputs.filter(isTeton).map(row=>[row.workId,row]));
 const paired=version.assignments.filter(isTeton);
 assert.equal(paired.length,parents.size,'Complete approved Teton work required');
 for(const row of paired){
  const parent=parents.get(row.workId);
  assert.ok(parent,'Exact approved Teton work identity required');
  for(const field of ['dayOfWeek','locationId','locationNameSnapshot','serviceMode','includedLocations','window','ownerSlotId']){
   assert.deepEqual(row[field],parent[field],`Approved Teton ${field} changed`);
  }
  assert.equal(row.originSlotId,parent.ownerSlotId);
  assert.equal(row.manualBaseOwnerSlotId,parent.originSlotId);
  const coveragePurpose=parent.ownerSlotId===parent.originSlotId?'NORMAL_AREA_OWNERSHIP':'INHERITED_ALERTS_AND_ISSUES_ONLY';
  assert.equal(row.coveragePurpose,coveragePurpose,'Approved Teton coverage role changed');
  parents.delete(row.workId);
 }
 assert.ok(!Object.hasOwn(version.manualGroupRatingAuthority,'acceptedSevenTetonReminder'),'Duplicate weekly Teton reminder');
 const amended=structuredClone(version);
 // The weekly Teton item is rendered only for the employee holding coverage.
 // Appending its name to every shift and lunch label duplicates it and leaves it visible after handoff.
 amended.manualGroupRatingAuthority.acceptedSevenTetonReminder=authority;
 return amended;
}
