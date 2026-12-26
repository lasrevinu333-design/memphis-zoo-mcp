import {isDeepStrictEqual as equal} from 'node:util';
import {checkPublicationBasis,openings,publicationOperations} from './regular-week-publication.js';
import {checkCurrentScope,verifyPlacedQualifications} from './regular-week-qualifications.js';
import {regularShiftTemplate,checkRegularWork} from './regular-week-projection.js';
import {managerFrame} from './regular-week-scope.js';
import {readCurrentWeekSource} from './accepted-seven-manual-week.js';
import {regularVacancyReview} from './regular-vacancy-review.js';
import {readApprovedManualWeekForSource} from './accepted-manual-week-selection.js';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';
import {dateForWeekday,regularWeekSeed,reviewRegularWeek} from './regular-week-model.mjs';

function refuse(){
 throw Object.assign(new Error('Reopen Staffing and check the effective date, assignments and current roster before reviewing this week.'),
  {code:'regular_week_basis_changed'});
}
// The original source checks the original shifts. A manager may add a shift
// on a previously free day, even across the boundary of the current frame.
// Validate the edited dates against the locked position history as well.
function checkShiftOwners(roster,seed,plan){
 for(const day of plan.days){
  const date=dateForWeekday(seed.effectiveStart,day.weekday);
  for(const shift of day.shifts){
   const person=seed.people.find(p=>p.id===shift.id);
   if(!person)refuse();
   // A pending hire was separately bound to this manager, date and vacancy.
   // There cannot already be an employee or an appointment with that ID.
   const staff=roster.employees.filter(e=>e.employeeId===person.id);
   if(person.hireId){
    if(staff.length||roster.rosterSlots.some(s=>s.incumbencies.some(i=>i.personId===person.id)))refuse();
    continue;
   }
   if(staff.length!==1||staff[0].active!==true||staff[0].displayName!==person.name)refuse();
   const position=roster.rosterSlots.find(s=>s.slotId===person.position);
   if(!position?.incumbencies.some(i=>i.personId===person.id&&i.displayName===person.name&&
     i.effectiveStart<=date&&(i.effectiveEnd===null||i.effectiveEnd>date)))refuse();
  }
 }
}
// Walk the returned intervals against the original obligation, independently
// of the number of assignments. An off day still needs an explicit gap for
// every area. Neither a later first shift nor a split handoff can erase time.
function accountAreaMinutes(seed,plan,{coverage,gaps}){
 const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
 const totals={total:0,assigned:0,uncovered:0};
 let cursor=0,missing=0;
 for(const [index,day] of plan.days.entries()){
  const date=dateForWeekday(seed.effectiveStart,day.weekday),window=seed.windows[index];
  const working=new Map(day.shifts.map(s=>[s.id,s]));
  for(const {code} of seed.groups){
   const start=Math.min(minutes(window.start),minutes(seed.plan.days[index].areas[code][0].start),
     minutes(day.areas[code][0].start));
   const end=minutes(window.end);
   totals.total+=end-start;
   for(let at=start;at<end;){
    const part=coverage[cursor++];
    if(!part||part.date!==date||part.weekday!==day.weekday||part.area!==code||minutes(part.start)!==at)refuse();
    const next=minutes(part.end);
    if(!Number.isSafeInteger(next)||next<=at||next>end)refuse();
    if(part.owner===null){
     if(part.kind!=='uncovered'||!equal(part,gaps[missing++]))refuse();
     totals.uncovered+=next-at;
    }else{
     const shift=working.get(part.owner);
     if(!shift||part.kind==='uncovered'||part.start<shift.start||part.end>shift.end||
        (at<minutes(shift.lunch)+60&&next>minutes(shift.lunch)))refuse();
     totals.assigned+=next-at;
    }
    at=next;
   }
  }
 }
 if(cursor!==coverage.length||missing!==gaps.length||totals.total!==totals.assigned+totals.uncovered)refuse();
 return totals;
}
// No client-supplied source, availability, credentials or employee metadata
// can become authoritative. Load all components under the same authority lock.
export function regularWeekOperations({transaction,requireManager,lockStaticWeeklyAuthority,call,sourceFor}){
 // Match the replacement writer under the same authority lock. It checks
 // whole *existing* frames, even when the new week begins mid-frame.
 // Return only service dates. A vacancy or an uncovered interval is not
 // a staffing command and must never prevent publication.
 async function staffingHold(client,{managerId,publicationId,sourceId,versionId,authorityRevision,
   effectiveStart,publishedThrough},published,ownOnly){
  const accepted=new Set(),ranges=new Map();
  const first=managerFrame(published,effectiveStart);
  for(let time=Date.parse(first);time<=Date.parse(publishedThrough);time+=604800000){
   const start=new Date(time).toISOString().slice(0,10);
   const end=new Date(time+6*86400000).toISOString().slice(0,10);
   const frame=start===effectiveStart?published:await sourceFor(client,publicationId,start);
   if(frame?.publication_id!==publicationId||frame.source_id!==sourceId||frame.version_id!==versionId||
      frame.authority_revision!==authorityRevision||frame.compiler_input?.serviceDate!==start||
      !Array.isArray(frame.exceptions))refuse();
   for(const entry of frame.exceptions){
    const date=entry?.serviceDate;
    dateForWeekday(date,1);
    if(date<start||date>end)refuse();
    if(date>=effectiveStart)accepted.add(date);
   }
  }
  // Keep PostgreSQL's exact cursor, including fractional seconds. Commands
  // still in preparation can extend beyond the last issued date.
  const limit=100,seen=new Set();
  let created=null,operation=null,otherPending=false;
  for(;;){
   const page=await call(client,'static_weekly_v10_list_pending_staffing_commands',[managerId,limit,created,operation]);
   if(page?.limit!==limit||!Array.isArray(page.commands)||page.commands.length>limit)refuse();
   for(const row of page.commands){
    if(!['PREPARING','PREPARED'].includes(row?.state)||typeof row.operation_id!=='string'||!row.operation_id||
       seen.has(row.operation_id)||!Number.isFinite(Date.parse(row.created_at)))refuse();
    seen.add(row.operation_id);
    const {startDate:start,endDate:end}=row.semantic_body??{};
    dateForWeekday(start,1);dateForWeekday(end,1);
    if(start>end)refuse();
    if(end<effectiveStart)continue;
    // Delegated managers may see only their own pending operations.
    if(ownOnly&&row.prepared_by_manager_id!==managerId)otherPending=true;
    else ranges.set(start+'/'+end,{start,end});
   }
   if(page.commands.length<limit)break;
   const last=page.commands.at(-1);
   created=last.created_at;operation=last.operation_id;
  }
  if(!accepted.size&&!ranges.size&&!otherPending)return null;
  return {kind:'STAFFING',...(otherPending?{otherPending}:{}),acceptedDates:[...accepted].sort(),
    pendingRanges:[...ranges.values()].sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end))};
 }
 async function read(client,managerId,effectiveStart){
  if(typeof effectiveStart!=='string')refuse();
  try{dateForWeekday(effectiveStart,1);}catch{refuse();}
  await lockStaticWeeklyAuthority(client);
  const roster=await call(client,'static_weekly_read_manual_activation_roster',[managerId]);
  const parent=roster?.parentPublication;
  if(!parent||roster.serviceDate>effectiveStart)refuse();
  const registered=await call(client,'static_weekly_v3_read_authority_source',[parent.sourceId]);
  const published=await sourceFor(client,parent.publicationId,effectiveStart);
  const list=await call(client,'static_weekly_read_regular_hires',[managerId,effectiveStart]);
  try{
   const review=regularVacancyReview({roster,registered,published,effectiveStart});
   const basis=await call(client,'static_weekly_read_regular_week_basis',[managerId,effectiveStart]);
   const horizon=checkPublicationBasis(basis,review,managerId);
   const source=published.compiler_input,prior=basis.edited,marker=source.version.regularWeekRevision;
   if(Boolean(marker)!==(prior!==null))refuse();
   const normal=marker?readCurrentWeekSource().week:readApprovedManualWeekForSource(source);
   if(list?.schema!=='custodial.regular-hires.v1'||list.managerId!==managerId
    ||!['effectiveStart','serviceDate','publicationId','sourceId','versionId','authorityRevision'].every(k=>list[k]===review[k])
    ||!Array.isArray(list.hires)||!list.hires.every(h=>review.positions.some(p=>p.slotId===h.slotId&&p.status==='AVAILABLE_FOR_REVIEW')))refuse();
   const hires=[...list.hires].sort((a,b)=>a.slotId.localeCompare(b.slotId));
   const seed=regularWeekSeed(normal,effectiveStart,hires);
   let employees=roster.employees,qualifications;
   if(marker){
    const {request,coverage,lunches,people,reviewedDigest}=prior;
    if(prior.schema!=='custodial.regular-week-publication.v1'||marker.reviewedDigest!==reviewedDigest||
       digest({request,coverage,lunches})!==reviewedDigest||!equal(marker.people,people.map(({id,name,position})=>({id,name,position})))||
       !equal(marker.people.slice(0,7),seed.people.slice(0,7))||!equal(request.people,marker.people.map(({id,name})=>({id,name}))))refuse();
    seed.people=[...marker.people,...seed.people.slice(7)];
    if(new Set(seed.people.map(p=>p.id)).size!==seed.people.length||seed.people.length>9)refuse();
    // The transition roster intentionally retains the initial cohort. A
    // placed hire must be read from the confirmed effective appointment,
    // and must still be active. Never infer activation from the draft.
    const placed=marker.people.slice(7);
    if(placed.length){
     const appointments=await call(client,'static_weekly_read_regular_week_appointments',
       [managerId,review.publicationId,effectiveStart]);
     if(!Array.isArray(appointments)||appointments.length!==placed.length||
        !placed.every(p=>appointments.some(a=>a.active===true&&a.employeeId===p.id&&
          a.displayName===p.name&&a.slotId===p.position))||
        appointments.some(a=>employees.some(e=>e.employeeId===a.employeeId)))refuse();
     if(Object.hasOwn(basis,'qualificationDigest')){
      qualifications=appointments;
      horizon.qualificationDigest=basis.qualificationDigest;
      verifyPlacedQualifications(qualifications,{...horizon,effectiveStart},placed,roster.rosterSlots);
      checkCurrentScope(qualifications,source.version);
     }else if(appointments.some(a=>Object.hasOwn(a,'qualification')))refuse();
     // A later placement can extend the list, never replace earlier proof.
     if(marker.placedQualifications?.some(a=>!qualifications?.some(q=>equal(a,q))))refuse();
     employees=[...employees,...appointments];
    }
    verifyPlacedQualifications(marker.placedQualifications,request.binding,
     prior.people.slice(7).filter(p=>!p.hireId),registered.compiler_input.slots);
    seed.savedPlan=request.plan;
    const previous=reviewRegularWeek(seed,seed.savedPlan);
    if(previous.issues.length)refuse();
   }
   if(Object.hasOwn(basis,'qualificationDigest')&&!qualifications)refuse();
   const {sourceId,publicationId,versionId,authorityRevision}=review;
   const active=seed.people.every(p=>p.hireId||roster.rosterSlots.some(s=>s.slotId===p.position&&s.incumbencies.some(i=>
     i.personId===p.id&&i.effectiveStart<=effectiveStart&&(!i.effectiveEnd||i.effectiveEnd>horizon.publishedThrough))));
   const unavailable=!basis.nativeWriterReady?'WRITER':!active?'APPOINTMENT':
     source.version.effectiveStart>=effectiveStart?'EFFECTIVE_DATE':null;
   return {roster:{...roster,employees},source,published,unavailable,qualifications,seed:{...seed,binding:{...horizon,managerId,publicationId,versionId,sourceId,authorityRevision,
     effectiveStart,admissionsDigest:digest(hires),sourceDigest:digest(published.compiler_input)}}};
  }catch{refuse();}
 }
 async function prepare(client,managerId,request,ownOnly=true){
    if(request?.schema!=='custodial.regular-week-draft.v1'||!equal(Object.keys(request).sort(),
      ['binding','effectiveStart','people','plan','schema','sourceDigest']))refuse();
    const {seed,roster,source,published,unavailable,qualifications}=await read(client,managerId,request.effectiveStart);
    if(!equal(request.binding,seed.binding)||request.sourceDigest!==seed.sourceDigest||
       !equal(request.people,seed.people.map(({id,name})=>({id,name}))))refuse();
    let review;
    try{
     review=reviewRegularWeek(seed,request.plan);
     checkShiftOwners(roster,seed,request.plan);
    }catch{refuse();}
    if(review.issues.length)refuse();
    const {counts,gaps,assignments,lunches,changes,coverage}=review;
    const hires=seed.people.filter(p=>p.hireId);
    const packet={schema:'custodial.regular-week-publication.v1',request,coverage,lunches,
      reviewedDigest:digest({request,coverage,lunches}),people:seed.people,windows:seed.windows,
      openings:openings(coverage),qualifiedHireIds:hires.map(p=>p.hireId).sort()};
    let publicationHold;
    try{
     // A placed hire can have a whole revision without shifts. An
     // appointment alone does not prove that position's qualifications.
     const missing=seed.people.filter(p=>!p.hireId&&lunches.some(l=>l.owner===p.id&&
       !regularShiftTemplate(source.version,p.position,l.weekday,qualifications))).map(p=>p.id);
     const reason=unavailable??(!hires.every(h=>lunches.some(l=>l.owner===h.id))?'HIRE_SHIFT':
       missing.length?'QUALIFICATION':!changes.length?'UNCHANGED':null);
     publicationHold=reason==='QUALIFICATION'?{kind:reason,employeeIds:missing}:
       reason?{kind:reason}:await staffingHold(client,seed.binding,published,ownOnly);
     if(!publicationHold&&seed.people.length>7){
      try{checkRegularWork(packet,source,qualifications);}
      catch(error){
       if(error.code!=='regular_week_work_limit')throw error;
       publicationHold={kind:'WORK_LIMIT',employeeIds:[error.employeeId]};
      }
     }
    }catch{refuse();}
    // A deliberate shiftless revision is valid. Warn before it drops
    // the last usable template for a position outside the fixed reference.
    const reference=source.version.regularWeekRevision?.qualificationReference??source.version.slotAvailability;
    const losingQualificationIds=qualifications?[]:seed.people.filter(p=>!p.hireId&&!lunches.some(l=>l.owner===p.id)&&
      !reference.some(a=>a.slotId===p.position)&&source.version.slotAvailability.some(a=>a.slotId===p.position)).map(p=>p.id);
    const result={schema:'custodial.regular-week-review.v1',binding:seed.binding,counts,gaps,openings:packet.openings,
      ...(losingQualificationIds.length?{losingQualificationIds}:{}),
      areaMinutes:accountAreaMinutes(seed,request.plan,review),
      assignments:assignments.length,lunches:lunches.length,changes:changes.length,
      reviewedDigest:packet.reviewedDigest,published:false,
      publicationAvailable:publicationHold===null,publicationHold};
    return {packet,source,result,qualifications};
 }
 return {
  ...publicationOperations({transaction,requireManager,lockStaticWeeklyAuthority,call,prepare}),
  readRegularWeek({manager,effectiveStart}){
   const {managerId}=requireManager(manager,'regenerate_routes');
   return transaction(async client=>(await read(client,managerId,effectiveStart)).seed);
  },
  checkRegularWeek({manager,request}){
   const {managerId}=requireManager(manager,'regenerate_routes');
   return transaction(async client=>(await prepare(client,managerId,request,manager.read_only!==false)).result);
  }
 };
}
