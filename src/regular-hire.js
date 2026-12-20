import {isDeepStrictEqual} from 'node:util';
import {regularVacancyReview} from './regular-vacancy-review.js';

const operation='admit_regular_hire';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const date=v=>typeof v==='string'&&/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const text=(v,min,max)=>typeof v==='string'&&v===v.trim()&&v.length>=min&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
const key=k=>typeof k==='string'&&k.startsWith('staffing-hire-')&&uuid(k.slice(14));
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const reject=()=>{throw Object.assign(Error('Regular hire information changed or could not be verified. Refresh staffing.'),{code:'regular_hire_unavailable'});};
const fields=(obj,list)=>obj&&typeof obj==='object'&&Object.keys(obj).length===list.length&&list.every(k=>Object.hasOwn(obj,k));

function command(managerId,slotId,b){
 if(!fields(b,['source_id','expected_revision','effective_start','reason','new_employee_name','idempotency_key'])
   ||!uuid(managerId)||!uuid(slotId)||!uuid(b.source_id)||!key(b.idempotency_key)||!date(b.effective_start)
   ||!Number.isSafeInteger(b.expected_revision)||b.expected_revision<0||!text(b.reason,1,500)
   ||!text(b.new_employee_name,2,160)||b.new_employee_name.replace(/\s+/g,' ')!==b.new_employee_name)reject();
 const {idempotency_key,...facts}=b;
 return {...facts,actor_manager_id:managerId,operation,slot_id:slotId};
}
function checkedOutcome(value,managerId,k,expected=null){
 if(!value)return null;
 const b=value.original_request,r=value.receipt,m=r?.data;
 if(value.schema!=='custodial.original-staffing-outcome.v1'||value.state!=='ACCEPTED_ORIGINAL'
   ||value.manager_id!==managerId||value.operation!==operation||value.idempotency_key!==k||!uuid(value.command_id)
   ||!digest(value.original_request_digest)||value.retry_safe!==false||value.phone_released!==false
   ||!b||b.actor_manager_id!==managerId||b.operation!==operation||!uuid(b.slot_id)||!uuid(b.source_id)
   ||(expected&&!isDeepStrictEqual(b,expected))||r?.revision!==b.expected_revision||r?.operation!==operation
   ||r.request_digest!==value.original_request_digest||!digest(r.content_digest)||!digest(r.output_digest)
   ||m?.completion_mode!=='awaiting_publication'||m.phone_assignment!==null||m.schedule_changed!==false
   ||!uuid(m.new_employee_id)||m.new_employee_name!==b.new_employee_name||m.source_id!==b.source_id
   ||m.slot_id!==b.slot_id||!digest(m.source_digest)||!uuid(m.original_publication_id)||m.effective_start!==b.effective_start)reject();
 return value;
}

export function regularHireOperations({transaction,requireManager,lockStaticWeeklyAuthority,call,sourceFor}){
 async function outcome(client,managerId,k,expected){
  if(!key(k))reject();
  return checkedOutcome(await call(client,'static_weekly_read_regular_hire_outcome',[managerId,k]),managerId,k,expected);
 }
 return {
  readRegularHireOutcome({manager,idempotencyKey}){
   const {managerId}=requireManager(manager);
   return transaction(async client=>{
    await lockStaticWeeklyAuthority(client);
    return await outcome(client,managerId,idempotencyKey)??{state:'NOT_FOUND',retry_safe:false};
   });
  },
  readRegularHires({manager,effectiveStart,includeFuture=false}){
   const {managerId}=requireManager(manager);
   if(!date(effectiveStart))reject();
   return transaction(async client=>{
    await lockStaticWeeklyAuthority(client);
    const list=await call(client,'static_weekly_read_regular_hires',[managerId,effectiveStart]);
    if(list?.schema!=='custodial.regular-hires.v1'||list.managerId!==managerId||list.effectiveStart!==effectiveStart
      ||!date(list.serviceDate)||!Number.isSafeInteger(list.authorityRevision)||list.authorityRevision<0
      ||![list.publicationId,list.versionId,list.sourceId].every(uuid)||!Array.isArray(list.hires)||list.hires.length>2
      ||list.hires.some(h=>!fields(h,['hireId','slotId','employeeId','displayName','effectiveStart'])
       ||![h.hireId,h.employeeId,h.slotId].every(uuid)||!text(h.displayName,2,160)||!date(h.effectiveStart)||h.effectiveStart>effectiveStart)
      ||['hireId','employeeId','slotId'].some(k=>new Set(list.hires.map(h=>h[k])).size!==list.hires.length))reject();
    if(!includeFuture)return list;
    const reservedSlotIds=await call(client,'static_weekly_regular_hire_reservations',[managerId]);
    if(!Array.isArray(reservedSlotIds)||reservedSlotIds.length>2||new Set(reservedSlotIds).size!==reservedSlotIds.length
      ||!reservedSlotIds.every(uuid)||list.hires.some(h=>!reservedSlotIds.includes(h.slotId)))reject();
    return {...list,reservedSlotIds};
   });
  },
  async admitRegularHire({manager,slotId,body}){
   const {managerId}=requireManager(manager),request=command(managerId,slotId,body),k=body.idempotency_key;
   return transaction(async client=>{
    await lockStaticWeeklyAuthority(client);
    // Return only the original immutable result before applying date/revision checks.
    const previous=await outcome(client,managerId,k,request);
    if(previous)return previous;
    const roster=await call(client,'static_weekly_read_manual_activation_roster',[managerId]);
    if(roster?.authorityRevision!==request.expected_revision||roster.parentPublication?.sourceId!==request.source_id
      ||roster.serviceDate>request.effective_start)reject();
    const registered=await call(client,'static_weekly_v3_read_authority_source',[request.source_id]);
    const published=await sourceFor(client,roster.parentPublication.publicationId,request.effective_start);
    let review;
    try{review=regularVacancyReview({roster,registered,published,effectiveStart:request.effective_start});}catch{reject();}
    if(!review.positions.some(p=>p.slotId===slotId&&p.status==='AVAILABLE_FOR_REVIEW'))reject();
    const result=checkedOutcome(await call(client,'static_weekly_admit_regular_hire',[managerId,k,request]),managerId,k,request);
    if(!result||result.receipt.data.original_publication_id!==review.publicationId
      ||!isDeepStrictEqual(await outcome(client,managerId,k,request),result))reject();
    return result;
   });
  }
 };
}
