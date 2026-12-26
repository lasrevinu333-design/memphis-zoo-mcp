import {checkPlacedWork} from './regular-week-qualifications.js';
import {isDeepStrictEqual as equal} from 'node:util';
import {applyRegularWeekThirdAbsence} from './regular-week-third.js';
import {readCurrentWeekSource} from './accepted-seven-manual-week.js';
import {readApprovedManualAbsenceObjective} from './approved-manual-absence.js';
import {rebuildRegularFrame,lunchFor} from './regular-week-projection.js';
import {datedRules,planDatedDay} from './regular-week-absence-day.js';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';
import {serializePreparedStaticWeeklyLunchAuthorityDocument} from './static-weekly-lunch-authority-adapter.js';

const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
function check(ok){
 if(!ok)throw Object.assign(new Error('The published week or absence record changed. Reopen the selected week.'),
  {code:'regular_week_absence_changed'});
}

// The database, never the web form, supplies the previous projection and
// its accepted identities. A third call-out overlays one named seat.
// On return the earlier approved rows are used byte for byte.
function retainedDay(source,frameStart,sourceId,change,entry,rules){
 const {serviceDate,proof,absences,substitute}=change;
 check(entry&&proof&&entry.serviceDate===serviceDate&&uuid(proof.projectionId)&&
  Number.isSafeInteger(proof.authorityRevision)&&proof.authorityRevision>=0&&
  ['projectionId','authorityRevision','envelopeIdentity','lunchDocumentIdentity'].every(k=>entry[k]===proof[k]));
 const {envelope,lunchDocument}=entry.frame;
 const {database_projection_identity:identity,...e}=envelope,{document_identity:doc,...l}=lunchDocument;
 const a=e.authority;
 check(identity===proof.envelopeIdentity&&identity===digest(e)&&doc===proof.lunchDocumentIdentity&&doc===digest(l)&&
  a.schema==='custodial.regular-week-dated-authority.v1'&&a.sourceId===sourceId&&
  a.versionId===source.version.id&&a.publicationId===source.version.publicationId&&
  a.inputDigest===digest(source)&&a.effectiveDate===frameStart&&e.week_start===frameStart&&
  e.authority_digest===digest(a)&&l.base_authority_digest===e.authority_digest&&l.base_replay_digest===e.replay_digest);
 const matches=a.dayBases.filter(d=>d.serviceDate===serviceDate),d=matches[0];
 const rows=e.assignments.filter(r=>r.service_date===serviceDate);
 check(matches.length===1&&!d.contractor&&d.assignmentsDigest===proof.assignmentsDigest&&d.assignmentsDigest===digest(rows));
 const accepted={...d,assignments:rows};
 const ids=absences.map(f=>f.absenceId).sort(),persons=[...new Set(absences.map(f=>f.employeeId))].sort();
 check(ids.length===new Set(ids).size&&d.absenceIds.every(id=>ids.includes(id))&&
  d.absentPersonIds.every(id=>persons.includes(id)));
 const retained=absences.filter(f=>d.absenceIds.includes(f.absenceId));
 check(equal([...new Set(retained.map(f=>f.employeeId))].sort(),d.absentPersonIds));
 if(!substitute){
  check(equal(d.absentPersonIds,persons)&&equal(d.absenceIds,ids));
  return accepted;
 }
 const extra=absences.filter(f=>!d.absenceIds.includes(f.absenceId));
 check(extra.length===1&&persons.length===3&&d.absentPersonIds.length===2);
 const day=applyRegularWeekThirdAbsence({source,acceptedDay:accepted,absentPersonId:extra[0].employeeId,substitute});
 if(Object.hasOwn(change,'overlayDigest'))check(change.overlayDigest===digest(day.assignments));
 const helper=day.availability.find(p=>p.slotId===substitute.lunchCovererSlotId);
 day.lunches.push({weekday:day.weekday,date:serviceDate,owner:null,capacityId:substitute.slotId,
  ...substitute.lunch,relief:helper.incumbentPersonId});
 day.absenceIds=ids;
 day.retainedTwo=proof;
 // A contractor is neither an employee nor a copy of the replaced person's
 // workload. Count their real duty under the capacity ID at each new edge.
 const edges=[...new Set(day.assignments.flatMap(r=>[r.work_snapshot.window.start,r.work_snapshot.window.end])
  .concat(day.availability.flatMap(a=>[a.shift.start,a.shift.end,a.lunch.start,a.lunch.end])))].sort();
 day.loads=edges.slice(0,-1).flatMap((start,i)=>{
  const active=day.assignments.filter(r=>r.work_snapshot.window.start<=start&&r.work_snapshot.window.end>start);
  if(!active.length)return [];
  const points=Object.fromEntries(day.availability.filter(a=>a.status==='working'&&a.shift.start<=start&&start<a.shift.end&&
    (start<a.lunch.start||start>=a.lunch.end)).map(a=>[a.incumbentPersonId??a.capacityId,0]));
  for(const row of active.filter(r=>r.status==='assigned')){
   const key=row.owner_person_id??row.capacity_id;
   check(Object.hasOwn(points,key));points[key]+=rules.points.get(row.work_snapshot.locationCodeSnapshot);
  }
  return [{start,end:edges[i+1],points}];
 });
 return day;
}

// Recreate every untouched date from the actual approval, including opening
// gaps and previous handoffs. Keep frame ordering stable for readback.
export async function prepareRegularAbsenceFrame({packet,source,frameStart,sourceId,operationId,basisDigest,changes,
 appliedExceptions=[],snapshot=null,prior=null,retained=[],deadline=performance.now()+30000}){
 check(uuid(operationId)&&uuid(sourceId)&&/^[0-9a-f]{64}$/.test(basisDigest)&&Number.isFinite(deadline));
 const before=rebuildRegularFrame(packet,source,frameStart),{frameEnd,envelope:base}=before;
 // A full return restores ordinary duties under its own approved revision.
 // Bind its receipt and compare the effective work, loans and helpers with
 // the issued week. Its dated authority and document IDs must stay distinct.
 if(prior?.acceptedReturn){
  const r=prior.acceptedReturn,f=r.frame,p=prior.priorProjection;
  check(!prior.originalExceptions.length&&!p.dayBases.length&&uuid(r.operationId)&&
   r.operationId!==operationId&&r.revision===p.authorityRevision&&f?.publication_id===source.version.publicationId&&
   f.projection_id===p.projectionId&&f.projection_identity===p.envelopeIdentity&&
   f.lunch_document_identity===p.lunchDocumentIdentity&&f.reused===false&&
   p.envelopeIdentity!==base.database_projection_identity&&p.lunchDocumentIdentity!==before.lunchDocument.document_identity&&
   r.assignmentsDigest===digest(base.assignments)&&r.loanDigest===digest(before.lunchDocument.loans)&&
   r.responsibilityDigest===digest(before.lunchDocument.responsibilities));
 }else if(prior&&!prior.originalExceptions.length){
  check(prior.priorProjection.envelopeIdentity===base.database_projection_identity&&
   prior.priorProjection.lunchDocumentIdentity===before.lunchDocument.document_identity);
 }
 const rules=datedRules(readCurrentWeekSource().week,source);
 check(Array.isArray(changes)&&changes.length<=7&&Array.isArray(appliedExceptions));
 check(Array.isArray(retained)&&retained.length===changes.filter(c=>c.proof).length);
 const days=new Map();
 for(const change of changes){
  const {serviceDate:date,absences}=change;
  check(typeof date==='string'&&date>=frameStart&&date<=frameEnd&&new Date(date+'T12:00Z').toISOString().slice(0,10)===date&&
   !days.has(date)&&Array.isArray(absences)&&absences.every(f=>uuid(f.employeeId)&&uuid(f.absenceId)));
  check(!change.substitute||change.proof);
  const day=change.proof?retainedDay(source,frameStart,sourceId,change,retained.find(r=>r.serviceDate===date),rules):
   await planDatedDay({source,packet,before,change,rules,deadline});
  days.set(date,day);
 }
 function replace(rows,when,field){
  const seen=new Set();
  return rows.flatMap(row=>{
   const d=days.get(when(row));if(!d)return [row];
   if(seen.has(d))return [];
   seen.add(d);return d[field];
  });
 }
 const assignments=replace(base.assignments,a=>a.service_date,'assignments');
 const projectionAvailability=replace(base.authority.projectionAvailability,a=>a.serviceDate,'availability');
 checkPlacedWork(packet.people.slice(7).map(p=>({employeeId:p.id,slotId:p.position})),projectionAvailability,assignments);
 const byWeekday=new Map(base.authority.projectionAvailability.map(a=>[a.dayOfWeek,a.serviceDate]));
 const lunches=replace(packet.lunches,l=>byWeekday.get(l.weekday),'lunches');
 check(assignments.length<=1024&&new Set(assignments.map(a=>a.plan_work_id)).size===assignments.length);
 const dayBases=[...days.values()].sort((a,b)=>a.serviceDate.localeCompare(b.serviceDate))
  .map(({assignments,...rest})=>({...rest,assignmentsDigest:digest(assignments)}));
 const adapter={schema:'custodial.regular-week-dated-adapter.v1',version:'regular-week-v1'};
 const {publicationId,id:versionId}=source.version;
 const authority={...base.authority,schema:'custodial.regular-week-dated-authority.v1',publicationId,versionId,sourceId,
  reviewedDigest:packet.reviewedDigest,operationId,basisDigest,projectionAvailability,dayBases};
 const objective={contract:'OWNER_APPROVED_MANUAL_DATED_75_25_V2',formulaObjectiveDigest:digest(readApprovedManualAbsenceObjective()),
  proximityPercent:75,workloadPercent:25,normalDaysOptimized:false};
 const person=id=>packet.people.find(p=>p.id===id);
 const candidate={weekStart:frameStart,status:'PLANNED',publicationAuthority:'NOT_PUBLISHED',sourceInputDigest:authority.inputDigest,
  lunches:lunches.map(l=>lunchFor(l,frameStart,assignments,person))};
 const authorityDigest=digest(authority),replayDigest=digest({assignments,candidate});
 const lunchDocument=serializePreparedStaticWeeklyLunchAuthorityDocument({candidate,authorityDigest,replayDigest});
 const envelope={...base,adapter,authority,objective,applied_exceptions:appliedExceptions,assignments,
  authority_digest:authorityDigest,replay_digest:replayDigest,metrics:{uncovered:assignments.filter(a=>a.status==='open').length},
  semantic_snapshot:snapshot??{schema:'custodial.regular-week-dated-snapshot.v1',operationId,basisDigest}};
 delete envelope.database_projection_identity;
 envelope.database_projection_identity=digest(envelope);
 return {frameStart,frameEnd,envelope,lunchDocument};
}
