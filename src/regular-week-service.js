import {isDeepStrictEqual as equal} from 'node:util';
import {regularVacancyReview} from './regular-vacancy-review.js';
import {readApprovedManualWeekForSource} from './accepted-manual-week-selection.js';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';
import {dateForWeekday,regularWeekSeed,reviewRegularWeek} from './regular-week-model.mjs';

function refuse(){
 throw Object.assign(new Error('Reopen Staffing and check the effective date, assignments and current roster before reviewing this week.'),
  {code:'regular_week_basis_changed'});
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
   return {...seed,binding:{managerId,publicationId,versionId,sourceId,authorityRevision,
     effectiveStart,admissionsDigest:digest(hires),sourceDigest:digest(published.compiler_input)}};
  }catch{refuse();}
 }
 return {
  readRegularWeek({manager,effectiveStart}){
   const {managerId}=requireManager(manager);
   return transaction(client=>read(client,managerId,effectiveStart));
  },
  checkRegularWeek({manager,request}){
   const {managerId}=requireManager(manager);
   return transaction(async client=>{
    if(request?.schema!=='custodial.regular-week-draft.v1'||!equal(Object.keys(request).sort(),
      ['binding','effectiveStart','people','plan','schema','sourceDigest']))refuse();
    const seed=await read(client,managerId,request.effectiveStart);
    if(!equal(request.binding,seed.binding)||request.sourceDigest!==seed.sourceDigest||
       !equal(request.people,seed.people.map(({id,name})=>({id,name}))))refuse();
    let review;
    try{review=reviewRegularWeek(seed,request.plan);}catch{refuse();}
    if(review.issues.length)refuse();
    const {counts,gaps,assignments,lunches,changes,coverage}=review;
    return {schema:'custodial.regular-week-review.v1',binding:seed.binding,counts,gaps,
      assignments:assignments.length,lunches:lunches.length,changes:changes.length,
      reviewedDigest:digest({request,coverage,lunches}),published:false};
   });
  }
 };
}
