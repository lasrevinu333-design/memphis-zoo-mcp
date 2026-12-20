// Ordinary scheduling and first activation always require the seven-person publication.
// New operations use the exact approved seven-person normal source. Dated
// exceptions and actual staffing facts are applied separately after selection.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {readApprovedManualWeek} from './approved-manual-week.js';
import {readAcceptedSevenManualWeek,ACCEPTED_SEVEN_DATA_DIGEST} from './accepted-seven-manual-week.js';
import {prepareApprovedManualSourceDraft} from './approved-manual-source-draft.js';
import {canonicalAuthorityInput,weekdayDate} from './static-weekly-schedule-program.js';
import {acceptedSevenOnCallLunchAuthority} from './accepted-seven-on-call-lunch.js';
import {withAcceptedSevenTetonReminder} from './accepted-seven-teton-reminder.js';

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

export function currentManualVersion(week,version){
 const amended=withAcceptedSevenTetonReminder({week,version});
 Object.assign(amended.manualGroupRatingAuthority,{
  acceptedCandidateSha256:week.acceptedStaticPattern.artifactSha256,
  acceptedManualDataDigest:week.dataDigest,
  acceptedSevenOnCallLunch:acceptedSevenOnCallLunchAuthority()
 });
 return amended;
}

export function readApprovedManualWeekForSource(source){
 const v=source?.version,week=currentManualWeek(v?.lunchCoveragePolicy?.sourceDigest);
 assert.ok(!Object.hasOwn(source,'versions')&&v.status==='published'&&Array.isArray(source.slots));
 for(const id of [v.id,v.publicationId])assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
 for(const d of [v.effectiveStart,source.serviceDate,...(v.effectiveEnd===null?[]:[v.effectiveEnd])]){
  assert.match(d,/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(new Date(d+'T12:00Z').toISOString().slice(0,10),d);
 }
 assert.ok(v.effectiveStart<=source.serviceDate);
 const frameEnd=new Date(Date.parse(source.serviceDate+'T12:00Z')+6*86400000).toISOString().slice(0,10);
 assert.ok(v.effectiveEnd===null||frameEnd<v.effectiveEnd,'Expired normal source');
 const referenceBytes=readFileSync(new URL('../'+week.referenceBindings.reference.path,import.meta.url));
 const {sourceDraft,restrictionConflicts}=prepareApprovedManualSourceDraft({week,referenceBytes});
 assert.equal(restrictionConflicts.length,0);
 const expected=canonicalAuthorityInput(currentManualVersion(week,sourceDraft.version),[],[],sourceDraft.proximity);
 // The publication owns its IDs, active dates and vacant positions. Match
 // the fixed part of its canonical source, including every physical member.
 for(const k of ['assignments','slotAvailability','lunchCoveragePolicy','manualGroupRatingAuthority',
   'manualNormalRestrictionAuthority','manualAreaScopeDefinitions','manualPolicyDeltaSha256','namedAbsentSlotIds'])
  assert.ok(isDeepStrictEqual(v[k],expected.version[k]),'Unexpected normal source '+k);
 assert.ok(isDeepStrictEqual(source.proximity,expected.proximity),'Unexpected normal travel facts');
 const slots=new Map(source.slots.map(s=>[s.id,s]));
 assert.equal(slots.size,source.slots.length,'Duplicate roster position');
 const capacity=source.slots.filter(s=>s.kind==='CONTRACTOR_CAPACITY');
 assert.ok(capacity.length===8&&capacity.every(s=>s.contractorCapacity===true&&Array.isArray(s.incumbencies)&&!s.incumbencies.length),
  'Required nonemployee capacity unavailable');
 assert.ok(Array.isArray(v.vacantSlotIds)&&Array.isArray(v.vacancyCapableSlotIds));
 assert.ok(isDeepStrictEqual([...v.vacancyCapableSlotIds].sort(),[...expected.version.vacancyCapableSlotIds].sort()));
 assert.ok(isDeepStrictEqual(source.slots.filter(s=>!s.contractorCapacity).map(s=>s.id).sort(),[...expected.version.vacancyCapableSlotIds].sort()));
 const normalSlots=new Set(week.referenceBindings.people.map(p=>p.slotId));
 const vacant=v.vacancyCapableSlotIds.filter(id=>!normalSlots.has(id));
 assert.deepEqual([...v.vacantSlotIds].sort(),vacant.sort(),'Unexpected normal vacancies');
 for(const slot of source.slots){
  if(slot.contractorCapacity||normalSlots.has(slot.id))continue;
  assert.ok(slot.incumbencies.every(r=>r.effectiveStart>frameEnd||(r.effectiveEnd!==null&&r.effectiveEnd<=source.serviceDate)),
   'Unexpected active normal position');
 }
 for(const p of week.referenceBindings.people){
  const slot=slots.get(p.slotId);
  assert.ok(slot&&!slot.contractorCapacity&&!slot.kind&&!v.vacantSlotIds.includes(p.slotId),'Required normal position unavailable');
  assert.ok(slot.incumbencies.every(r=>r.effectiveStart>frameEnd||
   (r.effectiveEnd!==null&&r.effectiveEnd<=source.serviceDate)||
   (r.personId===p.employeeId&&r.displayName===p.approvedName)),'Unexpected normal occupant');
  for(const a of v.slotAvailability.filter(a=>a.slotId===p.slotId)){
   const day=weekdayDate(source.serviceDate,a.dayOfWeek);
   const active=slot.incumbencies.filter(r=>r.effectiveStart<=day&&(r.effectiveEnd===null||day<r.effectiveEnd));
   assert.ok(active.length===1&&active[0].personId===p.employeeId,'Normal position identity changed');
  }
 }
 return week;
}

// Every dated correction uses the current publication, including CoverAll.
export function readPublishedStaffingWeek({source,frameStart}){
 const week=readApprovedManualWeekForSource(source);
 assert.equal(source.serviceDate,frameStart,'The staffing frame must match its approved source date');
 const origin=Date.parse(source.version.effectiveStart+'T12:00Z');
 assert.equal((Date.parse(frameStart+'T12:00Z')-origin)%(7*86400000),0,
  'The period must retain its actual approved-source origin');
 return week;
}
