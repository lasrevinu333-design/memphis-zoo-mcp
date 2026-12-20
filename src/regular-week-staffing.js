// Closed inputs and outputs for the regular-week branch of the existing
// serialized compiler. This module has no publication or dispatch authority.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {captureStaticWeeklyPreparationData as capture} from './static-weekly-staffing-preview.js';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';
import {prepareRegularAbsenceFrame} from './regular-week-absence.js';
import {dateForWeekday} from './regular-week-model.mjs';

const hash=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const plus=(date,i)=>new Date(Date.parse(date+'T12:00Z')+i*86400000).toISOString().slice(0,10);
const sameFields=(a,b,fields)=>fields.every(k=>a[k]===b[k]);
const keys=(x,fields)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(' ')===fields.split(' ').sort().join(' ');
function check(x){
 if(!x)throw Object.assign(new Error('The staffing request no longer matches the published week.'),{code:'regular_week_staffing_invalid'});
}
export function captureRegularStaffingInput(input){
 const x=capture(input),{actor,basis:b,command:c}=x;
 check(keys(x,'actor basis command schema')&&x.schema==='custodial.regular-week-staffing-request.v1'&&
  keys(actor,'managerId managerName')&&uuid(actor.managerId)&&typeof actor.managerName==='string'&&
  actor.managerName.trim().length>0&&actor.managerName.length<=256&&b.managerId===actor.managerId&&
  keys(c,'operationId preparerId semanticBody semanticDigest expectedRevision currentServiceDate originalCancellationTarget')&&
  equal(c,b.originalCommand)&&c.preparerId===actor.managerId&&uuid(c.operationId)&&
  c.expectedRevision===b.authorityRevision&&Number.isSafeInteger(c.expectedRevision)&&c.expectedRevision>=0&&
  c.currentServiceDate===b.currentServiceDate&&c.semanticDigest===digest(c.semanticBody));
 const sem=c.semanticBody,t=c.originalCancellationTarget;
 check(keys(sem,'commandKind employeeId startDate endDate absenceKind targetAbsenceId')&&uuid(sem.employeeId));
 for(const date of [sem.startDate,sem.endDate,c.currentServiceDate,b.frameStart,b.frameEnd])dateForWeekday(date,0);
 check(sem.startDate>=c.currentServiceDate&&sem.endDate>=sem.startDate&&sem.startDate<=b.frameEnd&&sem.endDate>=b.frameStart);
 if(sem.commandKind==='absence')check(t===null&&sem.targetAbsenceId===null&&['pto','daily_absence'].includes(sem.absenceKind));
 else check(sem.commandKind==='cancel_absence'&&sem.absenceKind===null&&uuid(sem.targetAbsenceId)&&
  keys(t,'employeeId absenceId acceptedOperationId startDate endDate status')&&t.employeeId===sem.employeeId&&
  t.absenceId===sem.targetAbsenceId&&t.acceptedOperationId===t.absenceId&&t.status==='accepted'&&
  t.endDate===sem.endDate&&sem.startDate===(t.startDate>c.currentServiceDate?t.startDate:c.currentServiceDate));
 const {basisDigest,...body}=b,r=b.receipt,p=b.priorProjection;
 check(b.schema==='custodial.regular-week-absence-basis.v1'&&hash(basisDigest)&&basisDigest===digest(body)&&
  hash(b.reviewedDigest)&&b.reviewedDigest===b.body.reviewedDigest&&b.sourceDigest===digest(b.originalSource)&&
  [b.publicationId,b.sourceId,b.versionId,p.projectionId].every(uuid)&&hash(p.envelopeIdentity)&&hash(p.lunchDocumentIdentity)&&
  Number.isSafeInteger(p.authorityRevision)&&p.authorityRevision<=c.expectedRevision&&p.authorityRevision>=r.authorityRevision&&
  r.schema==='custodial.regular-week-receipt.v1'&&sameFields(b,r,['publicationId','versionId','sourceId','reviewedDigest'])&&
  r.effectiveStart===b.originalSource.serviceDate&&b.originalSource.version.publicationId===b.publicationId&&
  b.originalSource.version.id===b.versionId&&b.frameEnd===plus(b.frameStart,6)&&b.days.length===7&&
  b.body.people.some(p=>p.id===sem.employeeId));
 return x;
}

function changesFor(b){
 const {originalCommand:c,days,originalSource:source,frameStart}=b,sem=c.semanticBody;
 const updates=[],scopeDates=[],prior=b.priorProjection.dayBases;
 const compare=(a,b)=>a.employeeId.localeCompare(b.employeeId)||a.absenceId.localeCompare(b.absenceId);
 const order=rows=>rows.toSorted(compare);
 const enrolled=id=>b.body.people.find(p=>p.id===id);
 const expected=[];
 const facts=(rows,date)=>order(rows.filter(r=>r.serviceDate===date).map(r=>{
  const person=b.body.people.find(p=>p.position===r.payload.slotId);
  check(uuid(r.staffingAbsenceId)&&person&&r.id===r.staffingAbsenceId+':'+date&&r.publicationId===b.publicationId&&
   r.baseVersionId===b.versionId&&r.type===r.staffingAbsenceKind&&['daily_absence','pto'].includes(r.type)&&!r.coverAllOperationId);
  return {absenceId:r.staffingAbsenceId,employeeId:person.id,slotId:person.position,absenceKind:r.type};
 }));
 for(const [i,d] of days.entries()){
  const date=plus(frameStart,i),weekday=new Date(date+'T12:00Z').getUTCDay();
  check(d.serviceDate===date);
  const shifts=source.version.slotAvailability.filter(a=>a.dayOfWeek===weekday).map(a=>({
   employeeId:b.body.people.find(p=>p.position===a.slotId).id,slotId:a.slotId,...a.shift,lunch:a.lunch
  })).sort((a,b)=>a.employeeId.localeCompare(b.employeeId));
  const working=f=>shifts.some(s=>s.employeeId===f.employeeId);
  check(equal(shifts,d.shifts)&&Array.isArray(d.protectedLunchEmployeeIds)&&
   d.protectedLunchEmployeeIds.every(employeeId=>working({employeeId})));
  const original=facts(b.originalExceptions,date),prepared=facts(b.preparedExceptions,date);
  const accepted=original.filter(working),proposed=prepared.filter(working);
  check(equal(d.acceptedAbsences,accepted)&&equal(d.preparedAbsences,proposed)&&
   equal(d.offShiftAcceptedAbsences,original.filter(f=>!working(f)))&&
   equal(d.offShiftPreparedAbsences,prepared.filter(f=>!working(f))));
  if(accepted.length){
   const priorDay=prior.find(x=>x.serviceDate===date);
   check(priorDay&&equal(priorDay.absenceIds,accepted.map(f=>f.absenceId).sort())&&
    equal(priorDay.absentPersonIds,[...new Set(accepted.map(f=>f.employeeId))].sort())&&hash(priorDay.assignmentsDigest));
   expected.push(date);
  }
  let next=original;
  if(date>=sem.startDate&&date<=sem.endDate){
   scopeDates.push(date);
   if(sem.commandKind==='absence')next=order([...original,{absenceId:c.operationId,employeeId:sem.employeeId,
    slotId:enrolled(sem.employeeId).position,absenceKind:sem.absenceKind}]);
   else{
    next=original.filter(x=>x.absenceId!==sem.targetAbsenceId||x.employeeId!==sem.employeeId);
    check(next.length===original.length-1);
   }
  }
  check(equal(next,prepared));
  if(new Set(proposed.map(a=>a.employeeId)).size>2)throw Object.assign(
   new Error('The retained two-absence plan and confirmed CoverAll hours are required.'),{code:'regular_week_coverall_required'});
  if(proposed.length)updates.push({serviceDate:date,absences:proposed,protectedLunchEmployeeIds:d.protectedLunchEmployeeIds});
 }
 check(equal(prior.map(d=>d.serviceDate),expected)&&scopeDates.length&&
  [...b.originalExceptions,...b.preparedExceptions].every(f=>days.some(d=>d.serviceDate===f.serviceDate)));
 const summary=b.preparedExceptions.map(f=>({id:f.id,serviceDate:f.serviceDate,type:f.type,
   payloadDigest:createHash('sha256').update(JSON.stringify({slotId:f.payload.slotId})).digest('hex')}));
 check(equal(b.preparedSummary,summary));
 return {updates,scopeDates};
}

export async function prepareRegularStaffingData(input,deadline){
 const {basis:b,actor,command}=captureRegularStaffingInput(input);
 const {updates,scopeDates}=changesFor(b);
 const {operationId}=command,{frameStart,sourceId,priorProjection:p,basisDigest,publicationId}=b;
 const snapshot={schema:'custodial.regular-week-pending-staffing-snapshot.v1',originalCommand:command,
  sourceId,sourceDigest:b.sourceDigest,scopeDates,weekStart:frameStart,nativeBasisDigest:basisDigest,
  priorProjectionId:p.projectionId,priorEnvelopeIdentity:p.envelopeIdentity,priorLunchDocumentIdentity:p.lunchDocumentIdentity};
 const result=await prepareRegularAbsenceFrame({packet:b.body,source:b.originalSource,sourceId,frameStart,operationId,
  basisDigest,changes:updates,appliedExceptions:b.preparedSummary,snapshot,deadline,prior:b});
 const {envelope:e,lunchDocument}=result;
 return {publicationId,serviceDate:frameStart,exceptionSetDigest:digest(b.preparedSummary),
  compilerVersion:e.compiler_version,objective:e.objective,metrics:e.metrics,replayDigest:e.replay_digest,envelope:e,
  expectedRevision:command.expectedRevision,actorManagerId:actor.managerId,actorManagerName:actor.managerName,
  idempotencyKey:'staffing:'+operationId+':'+frameStart,lunchDocument};
}

export function captureRegularStaffingResult(raw,input){
 const x=capture(raw),{basis:b,command,actor}=input;
 check(keys(x,'publicationId serviceDate exceptionSetDigest compilerVersion objective metrics replayDigest envelope expectedRevision actorManagerId actorManagerName idempotencyKey lunchDocument'));
 const {envelope:e,lunchDocument:l}=x,{database_projection_identity:identity,...env}=e,{document_identity:doc,...lunch}=l;
 const a=e.authority,s=e.semantic_snapshot;
 check(x.publicationId===b.publicationId&&x.serviceDate===b.frameStart&&x.expectedRevision===command.expectedRevision&&
  x.actorManagerId===actor.managerId&&x.actorManagerName===actor.managerName&&
  x.idempotencyKey==='staffing:'+command.operationId+':'+b.frameStart&&x.compilerVersion==='regular-week-v1'&&
  x.compilerVersion===e.compiler_version&&x.exceptionSetDigest===digest(b.preparedSummary)&&
  e.adapter.schema==='custodial.regular-week-dated-adapter.v1'&&e.adapter.version===e.compiler_version&&
  s.schema==='custodial.regular-week-pending-staffing-snapshot.v1'&&equal(s.originalCommand,command)&&
  s.priorProjectionId===b.priorProjection.projectionId&&s.priorEnvelopeIdentity===b.priorProjection.envelopeIdentity&&
  s.priorLunchDocumentIdentity===b.priorProjection.lunchDocumentIdentity&&s.nativeBasisDigest===b.basisDigest&&
  equal(s.scopeDates,changesFor(b).scopeDates)&&s.weekStart===b.frameStart&&s.sourceId===b.sourceId&&s.sourceDigest===b.sourceDigest&&
  a.schema==='custodial.regular-week-dated-authority.v1'&&a.operationId===command.operationId&&
  sameFields(a,b,['publicationId','versionId','sourceId','reviewedDigest','basisDigest'])&&
  a.inputDigest===b.sourceDigest&&a.baselineInputDigest===b.sourceDigest&&equal(a.compilerInput,b.originalSource)&&
  e.week_start===b.frameStart&&e.week_end===b.frameEnd&&equal(x.metrics,e.metrics)&&equal(x.objective,e.objective)&&
  equal(e.applied_exceptions,b.preparedSummary)&&e.replay_digest===x.replayDigest&&l.base_replay_digest===x.replayDigest&&
  identity===digest(env)&&doc===digest(lunch)&&e.authority_digest===digest(a)&&l.base_authority_digest===e.authority_digest);
 return x;
}

// The publication reader hydrates incumbencies for the date. The immutable
// source can therefore differ in range boundaries. Compare actual people
// across all seven days and every other field against the approved original.
export function bindRegularStaffingWeek({basis:b,actor,command,source,snapshot,frameStart,dates}){
 const input=source.compiler_input,p=snapshot.current_publication,prior=snapshot.latest_projection;
 const req=captureRegularStaffingInput({schema:'custodial.regular-week-staffing-request.v1',basis:b,actor,command});
 const {publicationId,versionId,sourceId,authorityRevision,originalSource,frameEnd}=b;
 check(frameStart===b.frameStart&&input.serviceDate===frameStart&&
  source.publication_id===publicationId&&source.version_id===versionId&&source.source_id===sourceId&&
  source.authority_revision===authorityRevision&&snapshot.authority_revision===authorityRevision&&
  p.publication_id===publicationId&&p.version_id===versionId&&p.authority_source_id===sourceId&&
  snapshot.week_start===frameStart&&snapshot.week_end===frameEnd&&snapshot.projection_status==='current'&&
  prior?.projection_id===b.priorProjection.projectionId&&prior.publication_id===publicationId&&prior.version_id===versionId&&
  prior.week_start===frameStart&&prior.week_end===frameEnd&&equal(source.exceptions,b.originalExceptions)&&
  equal({...input,serviceDate:originalSource.serviceDate,slots:originalSource.slots},originalSource)&&
  Array.isArray(input.slots)&&input.slots.length===originalSource.slots.length&&
  equal(b.days.filter(d=>d.serviceDate>=command.semanticBody.startDate&&d.serviceDate<=command.semanticBody.endDate)
   .map(d=>d.serviceDate),dates));
 for(const [i,slot] of input.slots.entries()){
  const from=originalSource.slots[i],person=b.body.people.find(p=>p.position===slot.id);
  check(equal({...slot,incumbencies:from.incumbencies},from)&&Array.isArray(slot.incumbencies));
  for(const {serviceDate:d} of b.days){
   const at=slot.incumbencies.filter(r=>r.effectiveStart<=d&&(r.effectiveEnd===null||d<r.effectiveEnd));
   check(person?at.length===1&&at[0].personId===person.id&&at[0].displayName===person.name:at.length===0);
  }
 }
 return req;
}
