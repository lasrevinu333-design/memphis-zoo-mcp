// A missing or obsolete publication must never select a previous normal schedule.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {prepareApprovedManualSourceDraft} from './approved-manual-source-draft.js';
import {canonicalAuthorityInput,weekdayDate} from './static-weekly-schedule-program.js';
import {acceptedSevenOnCallLunchAuthority} from './accepted-seven-on-call-lunch.js';
import {withAcceptedSevenTetonReminder} from './accepted-seven-teton-reminder.js';
import {readApprovedManualWeek} from './approved-manual-week.js';
import {readAcceptedSevenManualWeek,ACCEPTED_SEVEN_DATA_DIGEST} from './accepted-seven-manual-week.js';

function currentManualWeek(manualDataDigest){
 assert.equal(manualDataDigest,ACCEPTED_SEVEN_DATA_DIGEST,'Current seven-person policy required');
 return readAcceptedSevenManualWeek(readApprovedManualWeek());
}

// The compact repeat RPC returns distinct employee IDs per weekday and role.
// A count or manifest shared with a previous roster cannot select a week.
export function assertCurrentManualParticipants(manualDataDigest,participants){
 const week=currentManualWeek(manualDataDigest);
 const ids=new Map(week.referenceBindings.people.map(p=>[p.approvedName,p.employeeId]));
 function same(actual,names){
  const expected=[...new Set(names.map(name=>ids.get(name)))].sort();
  assert.ok(Array.isArray(actual)&&actual.length===expected.length&&isDeepStrictEqual([...actual].sort(),expected),
   'Unexpected normal participants');
 }
 assert.ok(Array.isArray(participants)&&participants.length===7);
 for(const day of participants){
  const approved=week.days.find(d=>d.weekday===new Date(day.serviceDate+'T12:00Z').getUTCDay());
  same(day.assignmentEmployeeIds,approved.phases.flatMap(p=>Object.values(p.owners)));
  same(day.lunchOwnerEmployeeIds,approved.lunches.map(l=>l.recipient));
  same(day.lunchCovererEmployeeIds,approved.lunches.map(l=>l.coverer));
 }
}

export function readApprovedManualWeekForSource(source){
 return currentManualWeek(source?.version?.lunchCoveragePolicy?.sourceDigest);
}

// The digest selects planning data. For current worker preparation, also
// verify the fixed source and the people actually holding its working slots.
export function assertAcceptedSevenWorkerSource(week,source){
 assert.equal(week.dataDigest,ACCEPTED_SEVEN_DATA_DIGEST,'Current seven-person policy required');
 assert.equal(source?.version?.lunchCoveragePolicy?.sourceDigest,week.dataDigest,'Current seven-person policy required');
 const referenceBytes=readFileSync(new URL('../'+week.referenceBindings.reference.path,import.meta.url));
 const {sourceDraft,restrictionConflicts}=prepareApprovedManualSourceDraft({week,referenceBytes});
 assert.equal(restrictionConflicts.length,0);
 const reviewed={...sourceDraft.version,manualGroupRatingAuthority:{
  ...sourceDraft.version.manualGroupRatingAuthority,
  acceptedCandidateSha256:week.acceptedStaticPattern.artifactSha256,
  acceptedManualDataDigest:week.dataDigest,
  acceptedSevenOnCallLunch:acceptedSevenOnCallLunchAuthority()
 }};
 const display=withAcceptedSevenTetonReminder({week,version:reviewed});
 const expected=canonicalAuthorityInput(display,[],[],sourceDraft.proximity).version;
 // The Scheduler uses the base label with a standalone Teton reminder. The
 // retained Database source displays the same reminder in the Teton label.
 const schedulerRows=canonicalAuthorityInput(reviewed,[],[],sourceDraft.proximity).version.assignments;
 const v=source.version;
 assert.ok(isDeepStrictEqual(v.assignments,expected.assignments)
  ||isDeepStrictEqual(v.assignments,schedulerRows),'Unexpected normal source assignments');
 for(const key of ['slotAvailability','lunchCoveragePolicy','manualGroupRatingAuthority',
   'manualNormalRestrictionAuthority','manualAreaScopeDefinitions','manualPolicyDeltaSha256','namedAbsentSlotIds'])
  assert.ok(isDeepStrictEqual(v[key],expected[key]),'Unexpected normal source '+key);
 for(const person of week.referenceBindings.people){
  const slots=source.slots.filter(slot=>slot.id===person.slotId);
  assert.ok(slots.length===1&&!slots[0].contractorCapacity&&!slots[0].kind
   &&!v.vacantSlotIds.includes(person.slotId),'Required normal position unavailable');
  for(const row of v.slotAvailability.filter(a=>a.slotId===person.slotId)){
   const date=weekdayDate(source.serviceDate,row.dayOfWeek);
   const active=slots[0].incumbencies.filter(i=>i.effectiveStart<=date&&(i.effectiveEnd===null||date<i.effectiveEnd));
   assert.ok(active.length===1&&active[0].personId===person.employeeId,'Normal position identity changed');
  }
 }
}
