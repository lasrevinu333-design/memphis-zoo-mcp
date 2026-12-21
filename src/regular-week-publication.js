import {isDeepStrictEqual as equal} from 'node:util';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';
import {readCurrentWeekSource} from './accepted-seven-manual-week.js';
import {dateForWeekday} from './regular-week-model.mjs';
import {openings,prepareRegularProjection} from './regular-week-projection.js';

const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const keyOk=k=>typeof k==='string'&&k.startsWith('regular-week-')&&k[27]==='4'&&uuid(k.slice(13));
const fields=(obj,keys)=>obj&&typeof obj==='object'&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
function reject(){
 throw Object.assign(Error('The original week, roster or publication could not be verified. Check the saved result before trying again.'),
   {code:'regular_week_publication_conflict'});
}
// Match the writer's whole weeks starting on the effective date, even
// when it falls after the previous publication or in the middle of a week.
function originalWeeks({effectiveStart,previousPublishedThrough,publishedThrough}){
 try{
  for(const d of [effectiveStart,previousPublishedThrough,publishedThrough])dateForWeekday(d,1);
 }catch{reject();}
 const first=Date.parse(effectiveStart);
 const weeks=1+Math.max(0,Math.floor((Date.parse(previousPublishedThrough)-first)/604800000));
 if(Date.parse(publishedThrough)!==first+(7*weeks-1)*86400000)reject();
 return weeks;
}
export {openings};
export function checkPublicationBasis(basis,review,managerId){
 if(!basis||basis.schema!=='custodial.regular-week-basis.v1'||basis.managerId!==managerId
  ||typeof basis.nativeWriterReady!=='boolean'||!Object.hasOwn(basis,'edited')
  ||!['sourceId','versionId','publicationId','authorityRevision','effectiveStart','serviceDate'].every(k=>basis[k]===review[k]))reject();
 originalWeeks(basis);
 const {previousPublishedThrough,publishedThrough}=basis;
 if(previousPublishedThrough<basis.serviceDate)reject();
 return {previousPublishedThrough,publishedThrough};
}

// Only the authenticated immutable operation provides a recovery result.
// It must remain recognizable even after another revision becomes current.
function original(row,managerId,key,command=null){
 const b=row?.request,r=row?.receipt,q=b?.request;
 if(!b||b.schema!=='custodial.regular-week-publication.v1'||r?.schema!=='custodial.regular-week-receipt.v1'
   ||r.managerId!==managerId||r.key!==key||!keyOk(key)||!hash(b.reviewedDigest)||r.reviewedDigest!==b.reviewedDigest
   ||q?.schema!=='custodial.regular-week-draft.v1'||q.binding?.managerId!==managerId
   ||q.effectiveStart!==r.effectiveStart||q.binding.effectiveStart!==r.effectiveStart
   ||q.binding.publishedThrough!==r.publishedThrough||!Number.isSafeInteger(r.authorityRevision)
   ||!Number.isSafeInteger(q.binding.authorityRevision)||q.binding.authorityRevision<0
   ||!['versionId','publicationId','sourceId'].every(k=>uuid(r[k])&&r[k]!==q.binding[k])
   ||!Array.isArray(b.coverage)||!Array.isArray(b.lunches)||!Array.isArray(b.people)
   ||!equal(q.people,b.people.map(({id,name})=>({id,name})))
   ||!equal(b.openings,openings(b.coverage))||digest({request:q,coverage:b.coverage,lunches:b.lunches})!==b.reviewedDigest
   ||!equal(b.qualifiedHireIds,b.people.filter(p=>p.hireId).map(p=>p.hireId).sort())
   ||(command&&(!equal(command.qualifiedHireIds,b.qualifiedHireIds)||command.reviewedDigest!==b.reviewedDigest||!equal(q,command.request))))reject();
 // Only the original transaction belongs here. Appointments, draft,
 // publication and each initial frame advance the same locked revision.
 // A retry after staffing edits must still return that original receipt.
 const weeks=originalWeeks(q.binding),hires=b.qualifiedHireIds;
 if(hires.some(id=>!uuid(id))||new Set(hires).size!==hires.length||
    r.authorityRevision!==q.binding.authorityRevision+hires.length+2+weeks)reject();
 const groups=new Map(readCurrentWeekSource().week.referenceBindings.groups.map(g=>[g.referenceCode,g.approvedGroup]));
 const gaps=b.coverage.filter(c=>c.kind==='uncovered'),issuedGaps=[];
 for(let offset=0;offset<weeks*7;offset+=7){
  for(const gap of [...gaps,...b.openings]){
   const {area,start,end}=gap,areaName=groups.get(area);
   if(!areaName||dateForWeekday(r.effectiveStart,gap.weekday)!==gap.date||gap.owner!==null||start>=end)reject();
   const date=new Date(Date.parse(gap.date)+offset*86400000).toISOString().slice(0,10);
   issuedGaps.push({area,areaName,date,start,end});
  }
 }
 issuedGaps.sort((a,b)=>a.date.localeCompare(b.date)||a.start.localeCompare(b.start)||a.area.localeCompare(b.area));
 return {state:'PUBLISHED',receipt:r,request:q,gaps,openings:b.openings,issuedGaps};
}

export function publicationOperations({transaction,requireManager,lockStaticWeeklyAuthority,call,prepare}){
 function actor(manager,key){
  const {managerId}=requireManager(manager,'regenerate_routes');
  const {credential_id:credential,device_id:device,access_level:access}=manager;
  if(!keyOk(key)||!uuid(managerId)||!uuid(credential)||!device||!access)reject();
  return [managerId,key,credential,device,access];
 }
 async function outcome(client,args,expected){
  const saved=await call(client,'static_weekly_read_regular_week_outcome',args);
  if(saved===null)return null;
  return original(saved,args[0],args[1],expected);
 }
 return {
  async readRegularWeekOutcome({manager,key}){
   const args=actor(manager,key);
   return transaction(async client=>{
    await lockStaticWeeklyAuthority(client);
    return await outcome(client,args)??{state:'NOT_FOUND',key};
   });
  },
  async publishRegularWeek({manager,body}){
   if(!fields(body,['key','request','reviewedDigest','qualifiedHireIds'])||!hash(body.reviewedDigest))reject();
   const args=actor(manager,body.key),[managerId,key,...identity]=args;
   return transaction(async client=>{
    await lockStaticWeeklyAuthority(client);
    const previous=await outcome(client,args,body);
    if(previous)return previous;
    const {packet,source,result}=await prepare(client,managerId,body.request);
    if(!equal(body.qualifiedHireIds,packet.qualifiedHireIds)||packet.reviewedDigest!==body.reviewedDigest||!result.publicationAvailable||result.changes===0)reject();
    const projection=prepareRegularProjection(packet,source);
    const receipt=await call(client,'static_weekly_publish_regular_week',[managerId,key,packet,...identity,projection]);
    if(!receipt||!['versionId','publicationId','sourceId'].every(k=>receipt[k]===projection[k]))reject();
    const saved=await call(client,'static_weekly_read_published_regular_week',[managerId,receipt.publicationId]);
    if(!equal(saved,{request:packet,receipt}))reject();
    const checked=original(saved,managerId,key,body);
    if(!equal(await outcome(client,args,body),checked))reject();
    return checked;
   });
  }
 };
}
