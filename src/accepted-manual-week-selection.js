// Select the planning DATA that belongs to the source's exact pattern digest.
// Retained sources must never silently acquire the later shift correction.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {prepareApprovedManualSourceDraft} from './approved-manual-source-draft.js';
import {canonicalAuthorityInput,weekdayDate} from './static-weekly-schedule-program.js';
import {acceptedSevenOnCallLunchAuthority} from './accepted-seven-on-call-lunch.js';
import {withAcceptedSevenTetonReminder} from './accepted-seven-teton-reminder.js';
import {readApprovedManualWeek} from './approved-manual-week.js';
import {readAcceptedSevenManualWeek,ACCEPTED_SEVEN_DATA_DIGEST} from './accepted-seven-manual-week.js';
import {readRetainedApprovedManualWeek,RETAINED_MANUAL_DATA_DIGEST} from './approved-manual-retained-week.js';
export function readApprovedManualWeekForSource(source){
 const base=readApprovedManualWeek();
 const sourceDigest=source?.version?.lunchCoveragePolicy?.sourceDigest;
 if(sourceDigest===RETAINED_MANUAL_DATA_DIGEST)return readRetainedApprovedManualWeek();
 return sourceDigest===ACCEPTED_SEVEN_DATA_DIGEST
  ?readAcceptedSevenManualWeek(base):base;
}

// The digest selects planning data. For current worker preparation, also
// verify the fixed source and the people actually holding its working slots.
export function assertAcceptedSevenWorkerSource(week,source){
 if(week.dataDigest!==ACCEPTED_SEVEN_DATA_DIGEST)return;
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
