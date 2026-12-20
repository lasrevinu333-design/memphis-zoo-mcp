import {randomUUID} from 'node:crypto';
import {canonicalAuthorityInput,postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';
import {splitPreservedWorkloadBudget} from './static-weekly-shift-end-coverage.js';
import {createFullHourLunchPolicy} from './static-weekly-lunch-policy.js';
import {serializePreparedStaticWeeklyLunchAuthorityDocument} from './static-weekly-lunch-authority-adapter.js';
import {dateForWeekday} from './regular-week-model.mjs';

const adapter={schema:'custodial.regular-week-adapter.v1',version:'regular-week-v1'};
const objective={contract:'MANAGER_REVIEWED_REGULAR_WEEK_WITH_EXPLICIT_GAPS'};
const plus=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const minute=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
const windowOf=({start,end})=>({start,end});
const assigned=person=>person?'assigned':'open';
function check(ok){
 if(!ok)throw Object.assign(new Error('Recheck area coverage, qualifications and shift details before publishing.'),
   {code:'regular_week_projection_invalid'});
}

// A regular assignment is the pre-lunch duty. The issued occurrence is the
// actual owner during a particular interval. They must never be conflated.
function prepareDuties(packet,reference,person){
 const duties=[],issued=[];
 for(const [index,day] of packet.request.plan.days.entries()){
  const weekday=day.weekday;
  // JSONB object keys can change order on read. The reviewed coverage
  // array fixes the area order for both the first issue and later weeks.
  const areas=[...new Set(packet.coverage.filter(c=>c.weekday===weekday).map(c=>c.area))];
  check(areas.length===Object.keys(day.areas).length);
  for(const area of areas){
   const parts=day.areas[area];
   check(Array.isArray(parts)&&parts.length);
   const original=reference.assignments.filter(a=>a.dayOfWeek===weekday&&a.locationCodeSnapshot===area);
   const base=original.find(a=>a.coveragePurpose==='NORMAL_AREA_OWNERSHIP')??original[0];
   check(base&&original.every(a=>a.locationId===base.locationId&&a.serviceMode===base.serviceMode));
   const units=original.reduce((sum,row)=>sum+Math.round(row.serviceEffortMinutes*10000),0);
   check(units%10000===0);
   const budget=units/10000;
   const rows=[...packet.openings,...packet.coverage].filter(c=>c.weekday===weekday&&c.area===area);
   const blocks=parts.map((p,i)=>({...p,end:parts[i+1]?.start??packet.windows[index].end,kind:i?'handoff':'regular'}));
   if(rows[0].start<blocks[0].start)blocks.unshift({start:rows[0].start,end:blocks[0].start,owner:null,kind:'uncovered'});
   // Split the retained per-group budget once. Recurring assignments accept
   // four decimal places when a very small budget has many short handoffs.
   const scale=blocks.length>budget?10000:1;
   const effort=splitPreservedWorkloadBudget(budget*scale,blocks);
   const normal=person(parts[0].owner);
   const work=(row,id,points)=>{
    const slot=person(row.owner)?.position;
    return {...base,workId:id,dayOfWeek:weekday,window:windowOf(row),ownerSlotId:slot??null,
     originSlotId:slot??null,manualBaseOwnerSlotId:slot?(person(row.forId)??normal)?.position??null:null,
     coveragePurpose:row.kind==='regular'?'NORMAL_AREA_OWNERSHIP':
       row.kind==='relief'?'lunch_coverage':row.kind==='uncovered'?'UNCOVERED':'INHERITED_ALERTS_AND_ISSUES_ONLY',
     serviceEffortMinutes:points,serviceEffortProvenance:base.serviceEffortProvenance};
   };
   const prefix='regular-'+weekday+'-'+area+'-';
   const nominal=blocks.map((block,i)=>work(block,prefix+i,effort[i]/scale));
   duties.push(...nominal);
   for(const row of rows){
    const parents=nominal.filter(a=>a.window.start<row.end&&a.window.end>row.start);
    check(parents.length&&parents[0].window.start<=row.start&&parents.at(-1).window.end>=row.end);
    // A relief or gap does not generate a new cleaning workload. Attribute
    // each budget once at the start of the parent interval.
    const points=parents.reduce((sum,p)=>sum+(p.window.start>=row.start?p.serviceEffortMinutes:0),0);
    const snapshot=work(row,prefix+row.start.replace(':',''),points);
    snapshot.parentWorkIds=parents.map(p=>p.workId);
    if(!row.owner)snapshot.manualBaseOwnerSlotId=null;
    issued.push({snapshot,row});
   }
  }
 }
 check(issued.length===packet.coverage.length+packet.openings.length);
 return {duties,issued};
}

function scheduleSource(packet,parent,ids,person){
 const fixed=parent.version,{request,people,lunches,reviewedDigest}=packet;
 const origin=request.effectiveStart;
 const catalog=structuredClone(parent.slots);
 const provenance='regular-week:'+reviewedDigest;
 const {duties,issued}=prepareDuties(packet,fixed,person);
 for(const p of people){
  const slot=catalog.find(s=>s.id===p.position);
  check(slot&&!slot.contractorCapacity);
  if(p.hireId){
   check(!slot.incumbencies.length&&packet.qualifiedHireIds.includes(p.hireId));
   slot.incumbencies.push({personId:p.id,displayName:p.name,effectiveStart:origin,effectiveEnd:null});
  }
 }
 const loans=[],slotAvailability=[];
 for(const lunch of lunches){
  const {weekday,owner}=lunch,normalOwnerSlotId=person(owner).position;
  const shift=request.plan.days.find(d=>d.weekday===weekday).shifts.find(s=>s.id===owner);
  const previous=[...(fixed.regularWeekRevision?.qualificationReference??fixed.slotAvailability),...parent.version.slotAvailability].filter(a=>a.slotId===normalOwnerSlotId);
  const template=previous.find(a=>a.dayOfWeek===weekday)??previous[0];
  const maxDutyMinutes=minute(shift.end)-minute(shift.start)-60;
  check(template||packet.qualifiedHireIds.includes(person(owner).hireId));
  const availability={...(template??{qualifications:['general'],qualificationProvenance:provenance,
    restrictions:[],restrictionProvenance:provenance,maxServiceEffortMinutes:maxDutyMinutes,maxServiceEffortProvenance:provenance}),
   slotId:normalOwnerSlotId,dayOfWeek:weekday,status:'working',shift:windowOf(shift),lunch:windowOf(lunch),
   productiveCapacityProvenance:provenance,maxDutyMinutes,maxDutyProvenance:provenance};
  const relief=new Map();
  for(const {snapshot,row} of issued){
   if(row.weekday!==weekday)continue;
   if(row.owner===owner)check(snapshot.requiredQualifications.every(q=>availability.qualifications.includes(q)));
   if(row.forId===owner)relief.set(row.area,person(row.owner).position);
  }
  loans.push({dayOfWeek:weekday,normalOwnerSlotId,window:windowOf(lunch),
   areas:Array.from(relief,([locationCode,covererSlotId])=>({locationCode,covererSlotId}))});
  slotAvailability.push(availability);
 }
 const regularWeekRevision={schema:'custodial.regular-week-revision.v1',reviewedDigest,
  people:people.map(({id,name,position})=>({id,name,position})),referenceRatings:fixed.regularWeekRevision?.referenceRatings??fixed.manualGroupRatingAuthority,
  qualificationReference:fixed.regularWeekRevision?.qualificationReference??fixed.slotAvailability};
 const {vacancyCapableSlotIds}=fixed;
 const version={id:ids.versionId,publicationId:ids.publicationId,status:'published',effectiveStart:origin,effectiveEnd:null,
  objective:parent.version.objective,regularWeekRevision,assignments:duties,slotAvailability,
  namedAbsentSlotIds:fixed.namedAbsentSlotIds,vacancyCapableSlotIds,
  vacantSlotIds:vacancyCapableSlotIds.filter(slot=>!people.some(p=>p.position===slot)),
  manualPolicyDeltaSha256:fixed.manualPolicyDeltaSha256,manualAreaScopeDefinitions:fixed.manualAreaScopeDefinitions,
  manualNormalRestrictionAuthority:fixed.manualNormalRestrictionAuthority,
  lunchCoveragePolicy:createFullHourLunchPolicy({sourceDigest:reviewedDigest,loans},digest)};
 return {source:canonicalAuthorityInput(version,catalog,[],parent.proximity,origin),issued};
}

function projectionRow({row,snapshot},frameStart,person){
 const actual=person(row.owner),base=actual?person(row.forId??row.owner):null;
 const planId=row.weekday+':'+snapshot.workId,serviceDate=dateForWeekday(frameStart,row.weekday);
 const identity={plan_work_id:planId,service_date:serviceDate,optimized_owner_slot_id:actual?.position??null,
  optimized_owner_person_id:actual?.id??null,baseline_owner_slot_id:base?.position??null,baseline_owner_person_id:base?.id??null};
 return {...identity,work_id:snapshot.workId,day_of_week:row.weekday,status:assigned(actual),
  reason_code:actual?null:'regular_week_uncovered',owner_slot_id:actual?.position??null,owner_person_id:actual?.id??null,
  baseline_owner_name:base?.name??null,original_actor_person_id:base?.id??null,original_actor_name:base?.name??null,
  owner_digest:actual?digest({planWorkId:planId,serviceDate,personId:actual.id,slotId:actual.position}):null,
  exact_owner_identity:digest(identity),work_snapshot:snapshot,explanation:{contract:'regular_week',kind:row.kind}};
}

// Announce only the intervals the helper actually covers, with a start/end
// pair for each uninterrupted loan. Gaps remain explicit open occurrences.
function lunchFor(l,frameStart,rows,person){
 const normalOwnerSlotId=person(l.owner).position,serviceDate=dateForWeekday(frameStart,l.weekday);
 const window=windowOf(l),owner={normalOwnerSlotId,normalOwnerPersonId:l.owner};
 const loanId=digest({...owner,window,serviceDate});
 const covered=rows.filter(r=>r.service_date===serviceDate&&r.explanation.kind==='relief'&&r.baseline_owner_person_id===l.owner);
 const segments=covered.map(r=>({planWorkId:r.plan_work_id,workId:r.work_id,serviceMode:r.work_snapshot.serviceMode,
  window:r.work_snapshot.window,includedLocations:r.work_snapshot.includedLocations})).sort((a,b)=>a.window.start.localeCompare(b.window.start));
 const responsibilities=[],notificationIntents=[],helperSlotIds=[];
 if(segments.length){
  const covererSlotId=person(l.relief).position;
  check(covered.every(r=>r.owner_person_id===l.relief&&r.owner_slot_id===covererSlotId&&
   r.work_snapshot.window.start>=window.start&&r.work_snapshot.window.end<=window.end));
  helperSlotIds.push(covererSlotId);
  const responsibilityId=digest({loanId,covererSlotId,segments});
  responsibilities.push({...owner,responsibilityId,covererSlotId,covererPersonId:l.relief,coveragePurpose:'lunch_coverage',
   checkDeadlinePolicy:'inherit_existing_90_minute_deadline',createsDeepClean:false,segments});
  const intervals=[];
  for(const {window:w} of segments){
   const last=intervals.at(-1);
   if(!last||w.start>last.end)intervals.push({...w});
   else if(w.end>last.end)last.end=w.end;
  }
  for(const {start:startTime,end:endTime} of intervals){
   const key=event=>digest({responsibilityId,startTime,endTime,event});
   notificationIntents.push({covererSlotId,startTime,endTime,startKey:key('start'),endKey:key('end'),deliveryState:'NOT_ENQUEUED'});
  }
 }
 return {...owner,serviceDate,dayOfWeek:l.weekday,window,loanId,helperSlotIds,responsibilities,notificationIntents,
  status:segments.length?'PLANNED':'NO_AREAS',reason:null};
}

function draftDocument(source,frame){
 const {envelope:e}=frame,slots=new Map(source.slots.map(s=>[s.id,s]));
 const availability=e.authority.projectionAvailability.map(a=>({
  slot_id:a.slotId,slot_label_snapshot:slots.get(a.slotId).label,day_of_week:a.dayOfWeek,availability_state:a.status,
  shift_start:a.shift.start,shift_end:a.shift.end,lunch_start:a.lunch.start,lunch_end:a.lunch.end,
  capacity_units:a.maxDutyMinutes,max_load_points:a.maxServiceEffortMinutes,
  qualification_snapshot:a.qualifications,qualification_provenance:{source:a.qualificationProvenance},
  restriction_snapshot:a.restrictions,restriction_provenance:{source:a.restrictionProvenance},
  incumbent_person_id_snapshot:a.incumbentPersonId,incumbent_name_snapshot:a.incumbentName}));
 const assignments=source.version.assignments.map(a=>{
  const slot=slots.get(a.ownerSlotId),p=slot?.incumbencies.find(i=>i.effectiveStart<=source.serviceDate&&(!i.effectiveEnd||i.effectiveEnd>source.serviceDate));
  const status=assigned(p),actor=p?.personId??null,name=p?.displayName??null;
  check(!a.ownerSlotId||p);
  return {work_id:a.workId,day_of_week:a.dayOfWeek,status,location_id:a.locationId,
   location_code_snapshot:a.locationCodeSnapshot,location_name_snapshot:a.locationNameSnapshot,
   coverage_start:a.window.start,coverage_end:a.window.end,owner_slot_id:slot?.id??null,
   owner_slot_label_snapshot:slot?.label??null,owner_person_id_snapshot:actor,owner_name_snapshot:name,
   required_qualifications_snapshot:a.requiredQualifications,restriction_snapshot:a.restrictions,
   workload_points:a.serviceEffortMinutes,workload_provenance:{source:a.serviceEffortProvenance},
   manual_lock:false,payload_json:{plan_work_id:a.dayOfWeek+':'+a.workId,status,
    authority_facts:{stable_roster_slot_id:slot?.id??null,baseline_owner_slot_id:slot?.id??null,baseline_owner_person_id:actor,
     baseline_owner_name:name,original_actor_person_id:actor,original_actor_name:name,optimized_owner_slot_id:slot?.id??null,
     optimized_owner_person_id:actor,service_mode:a.serviceMode,included_locations:a.includedLocations}}};
 });
 const document={adapter,authority:e.authority,receipt:e.receipt,objective,slot_availability:availability,assignments,
  objective_inputs:[{input_key:'regular_week_review',input_value:e.receipt,provenance:{adapter_schema:adapter.schema}}],
  semantic_snapshot:{schema:'custodial.regular-week-snapshot.v1',sourceDigest:digest(source)},
  validation:{status:'REVIEWED',publication_authority:'REGULAR_WEEK',compiler_version:adapter.version,
   input_digest:e.authority.inputDigest,baseline_input_digest:digest(source),authority_digest:e.authority_digest,replay_digest:e.replay_digest}};
 document.validation.database_document_identity=digest(document);
 return document;
}

function issuedFrame(packet,source,issued,frameStart,person,sourceDigest){
 const receipt={schema:'custodial.regular-week-review-receipt.v1',reviewedDigest:packet.reviewedDigest,sourceDigest};
 const frameEnd=plus(frameStart,6);
 const assignments=issued.map(part=>projectionRow(part,frameStart,person));
 const projectionAvailability=source.version.slotAvailability.map(a=>{
  const p=packet.people.find(x=>x.position===a.slotId);
  return {...a,serviceDate:dateForWeekday(frameStart,a.dayOfWeek),incumbentPersonId:p.id,incumbentName:p.name};
 });
 const authority={schema:'custodial.regular-week-authority.v1',effectiveDate:frameStart,compilerInput:source,
  inputDigest:sourceDigest,baselineInputDigest:sourceDigest,projectionAvailability};
 const candidate={weekStart:frameStart,status:'PLANNED',publicationAuthority:'NOT_PUBLISHED',sourceInputDigest:sourceDigest,
  lunches:packet.lunches.map(l=>lunchFor(l,frameStart,assignments,person))};
 const authorityDigest=digest(authority),replayDigest=digest({assignments,candidate});
 const lunchDocument=serializePreparedStaticWeeklyLunchAuthorityDocument({candidate,authorityDigest,replayDigest});
 const envelope={adapter,authority,receipt,week_start:frameStart,week_end:frameEnd,service_date:frameStart,
  compiler_version:adapter.version,objective,metrics:{uncovered:assignments.filter(a=>a.status==='open').length},
  applied_exceptions:[],assignments,authority_digest:authorityDigest,replay_digest:replayDigest,
  semantic_snapshot:{schema:'custodial.regular-week-projection-snapshot.v1',sourceDigest}};
 envelope.database_projection_identity=digest(envelope);
 return {frameStart,frameEnd,envelope,lunchDocument};
}

// Reissue only the immutable body and canonical source of this publication.
// A later frame never changes the week, its protected identities or budget.
export function prepareRegularContinuation(packet,source,frameStart){
 const marker=source.version.regularWeekRevision;
 check(marker?.schema==='custodial.regular-week-revision.v1'&&marker.reviewedDigest===packet.reviewedDigest&&
  packet.reviewedDigest===digest({request:packet.request,coverage:packet.coverage,lunches:packet.lunches})&&
  source.serviceDate===packet.request.effectiveStart&&frameStart>packet.request.binding.publishedThrough&&
  (Date.parse(frameStart)-Date.parse(source.serviceDate))%604800000===0);
 const person=id=>packet.people.find(p=>p.id===id);
 const {issued}=prepareDuties(packet,source.version,person);
 return issuedFrame(packet,source,issued,frameStart,person,digest(source));
}

export function prepareRegularProjection(packet,parent){
 const ids={publicationId:randomUUID(),versionId:randomUUID(),sourceId:randomUUID()};
 const person=id=>packet.people.find(p=>p.id===id);
 const {source,issued}=scheduleSource(packet,parent,ids,person);
 const sourceDigest=digest(source),frames=[];
 for(let frameStart=source.serviceDate;frameStart<=packet.request.binding.publishedThrough;frameStart=plus(frameStart,7)){
  frames.push(issuedFrame(packet,source,issued,frameStart,person,sourceDigest));
 }
 check(frames.at(-1)?.frameEnd===packet.request.binding.publishedThrough);
 return {schema:'custodial.regular-week-projection.v1',...ids,source,document:draftDocument(source,frames[0]),frames};
}
