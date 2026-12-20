import {isDeepStrictEqual as equal} from 'node:util';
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
   const normal=readApprovedManualWeekForSource(published.compiler_input);
   if(list?.schema!=='custodial.regular-hires.v1'||list.managerId!==managerId
    ||!['effectiveStart','serviceDate','publicationId','sourceId','versionId','authorityRevision'].every(k=>list[k]===review[k])
    ||!Array.isArray(list.hires)||!list.hires.every(h=>review.positions.some(p=>p.slotId===h.slotId&&p.status==='AVAILABLE_FOR_REVIEW')))refuse();
   const hires=[...list.hires].sort((a,b)=>a.slotId.localeCompare(b.slotId));
   const seed=regularWeekSeed(normal,effectiveStart,hires);
   const {sourceId,publicationId,versionId,authorityRevision}=review;
   return {roster,seed:{...seed,binding:{managerId,publicationId,versionId,sourceId,authorityRevision,
     effectiveStart,admissionsDigest:digest(hires),sourceDigest:digest(published.compiler_input)}}};
  }catch{refuse();}
 }
 return {
  readRegularWeek({manager,effectiveStart}){
   const {managerId}=requireManager(manager);
   return transaction(async client=>(await read(client,managerId,effectiveStart)).seed);
  },
  checkRegularWeek({manager,request}){
   const {managerId}=requireManager(manager);
   return transaction(async client=>{
    if(request?.schema!=='custodial.regular-week-draft.v1'||!equal(Object.keys(request).sort(),
      ['binding','effectiveStart','people','plan','schema','sourceDigest']))refuse();
    const {seed,roster}=await read(client,managerId,request.effectiveStart);
    if(!equal(request.binding,seed.binding)||request.sourceDigest!==seed.sourceDigest||
       !equal(request.people,seed.people.map(({id,name})=>({id,name}))))refuse();
    let review;
    try{
     review=reviewRegularWeek(seed,request.plan);
     checkShiftOwners(roster,seed,request.plan);
    }catch{refuse();}
    if(review.issues.length)refuse();
    const {counts,gaps,assignments,lunches,changes,coverage}=review;
    return {schema:'custodial.regular-week-review.v1',binding:seed.binding,counts,gaps,
      areaMinutes:accountAreaMinutes(seed,request.plan,review),
      assignments:assignments.length,lunches:lunches.length,changes:changes.length,
      reviewedDigest:digest({request,coverage,lunches}),published:false};
   });
  }
 };
}
