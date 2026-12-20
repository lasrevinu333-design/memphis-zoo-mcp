import {validateAcceptedSevenOnCallLunch,isAcceptedSevenOnCallLunch} from './accepted-seven-on-call-lunch.js';
import {serviceDateWeekday,snapshotContractorCapacity,snapshotIncumbency,timeToMinutes} from './static-weekly-schedule-model.js';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';

const kind='CONTRACTOR_CAPACITY';
const tammy='cd97111e-cfa0-4228-b4d7-401bc7a5ac13';
const covers=(w,t)=>w.start<=t&&t<w.end;
const same=(a,b)=>a.start===b.start&&a.end===b.end;
const text=s=>typeof s==='string'&&s.trim().length>0;
const purposes={regular:'NORMAL_AREA_OWNERSHIP',handoff:'INHERITED_ALERTS_AND_ISSUES_ONLY',relief:'lunch_coverage',uncovered:'UNCOVERED'};
function check(ok,message='Reopen the accepted two-absence day and review CoverAll again.'){
 if(!ok)throw Object.assign(new Error(message),{code:'regular_week_third_invalid'});
}
function single(rows){
 check(rows.length===1);
 return rows[0];
}
function fields(value,names){
 check(value&&Object.getPrototypeOf(value)===Object.prototype&&Object.keys(value).length===names.length&&names.every(k=>Object.hasOwn(value,k)));
}
function minutes(window){
 fields(window,['start','end']);
 check(typeof window.start==='string'&&typeof window.end==='string'&&window.start<window.end);
 return [timeToMinutes(window.start),timeToMinutes(window.end)];
}
function evidence(record,qualifications){
 check(Array.isArray(qualifications)&&qualifications.every(text)&&text(record.qualificationProvenance)&&
  Array.isArray(record.restrictions)&&record.restrictions.every(text)&&text(record.restrictionProvenance),
  'Verify qualifications and restrictions before assigning CoverAll.');
}

function confirmCapacity(source,day,seat,s){
 fields(s,['serviceDate','slotId','shift','lunch','lunchCovererSlotId','confirmationReference','managerConfirmed','actualHoursConfirmed']);
 const {serviceDate,weekday}=day,{slotId,shift,lunch,confirmationReference:ref}=s;
 check(serviceDate===s.serviceDate&&s.managerConfirmed===true&&s.actualHoursConfirmed===true&&text(ref)&&ref===ref.trim()&&ref.length<=256,
  'Confirm one CoverAll worker and their actual hours for this date.');
 const [start,end]=minutes(shift),[a,b]=minutes(lunch);
 check(start<a&&b<end&&b-a===60&&((same(seat.shift,shift)&&same(seat.lunch,lunch))||Math.abs(a+b-start-end)<=60),
  'Enter a full hour of lunch within 30 minutes of the middle of the confirmed shift.');
 const slot=single(source.slots.filter(p=>p.id===slotId));
 snapshotContractorCapacity(slot,serviceDate);
 check(Array.isArray(slot.contractorAvailability),'No approved CoverAll availability is registered for this capacity.');
 const template=single(slot.contractorAvailability.filter(a=>a.dayOfWeek===weekday));
 evidence(template,template.qualifications);
 check(text(template.productiveCapacityProvenance)&&Number.isFinite(template.maxServiceEffortMinutes)&&
  template.maxServiceEffortMinutes>0&&text(template.maxServiceEffortProvenance));
 const actual={...structuredClone(template),slotId,dayOfWeek:weekday,serviceDate,status:'working',shift,lunch,
  ownerKind:kind,capacityId:slotId,incumbentPersonId:null,incumbentName:null,
  maxDutyMinutes:end-start-60,maxDutyProvenance:template.productiveCapacityProvenance,blockedWindows:[]};
 delete actual.breakChoice;
 return actual;
}

function eligible(availability,work,retainedOnCall=false){
 evidence(availability,availability.qualifications);
 evidence(work,work.requiredQualifications);
 check(text(work.locationId)&&Array.isArray(work.restrictedSlotIds));
 return work.requiredQualifications.every(q=>availability.qualifications.includes(q))&&
  !availability.restrictions.includes(work.locationId)&&(retainedOnCall||!work.restrictedSlotIds.includes(availability.slotId));
}

// Keep the accepted work identity unless a boundary splits it. As in
// prepareDuties, only the interval containing the original start receives
// the existing budget. A lunch or handoff never creates extra effort.
function issue(row,piece,index,split){
 const {actual,base,role,start,end}=piece,old=row.work_snapshot;
 const workId=split?'regular-third-'+digest({parent:row.work_id,date:row.service_date,start,end}):row.work_id;
 const planId=row.day_of_week+':'+workId,serviceDate=row.service_date;
 const slotId=actual?.slotId??null,personId=actual?.incumbentPersonId??null;
 const identity={plan_work_id:planId,service_date:serviceDate,optimized_owner_slot_id:slotId,optimized_owner_person_id:personId,
  baseline_owner_slot_id:base?.slotId??null,baseline_owner_person_id:base?.incumbentPersonId??null};
 return {...row,...identity,work_id:workId,status:actual?'assigned':'open',reason_code:actual?null:'regular_week_uncovered',
  owner_slot_id:slotId,owner_person_id:personId,...(actual?.ownerKind===kind?{owner_kind:kind,capacity_id:slotId}:{}),
  baseline_owner_name:base?.incumbentName??null,original_actor_person_id:base?.incumbentPersonId??null,
  original_actor_name:base?.incumbentName??null,owner_digest:actual?digest({planWorkId:planId,serviceDate,slotId,personId}):null,
  exact_owner_identity:digest(identity),work_snapshot:{...old,workId,window:{start,end},ownerSlotId:slotId,originSlotId:slotId,
   manualBaseOwnerSlotId:base?.slotId??null,coveragePurpose:purposes[role],serviceEffortMinutes:index===0?old.serviceEffortMinutes:0},
  explanation:{contract:'regular_week',kind:role}};
}

// Caller supplies the immutable, verified accepted two-absence day from the
// same publication. Keep it for cancellation. Never rebuild it from the overlay.
export function applyRegularWeekThirdAbsence({source,acceptedDay,absentPersonId,substitute}){
 const day=structuredClone(acceptedDay),s=structuredClone(substitute);
 const {serviceDate,weekday,absentPersonIds,availability,assignments,lunches}=day;
 check(serviceDateWeekday(serviceDate)===weekday&&source.version.effectiveStart<=serviceDate&&
  (!source.version.effectiveEnd||serviceDate<source.version.effectiveEnd)&&!day.contractor&&
  absentPersonIds.length===2&&new Set([...absentPersonIds,absentPersonId]).size===3);
 const bySlot=new Map(availability.map(a=>[a.slotId,a]));
 check(bySlot.size===availability.length&&new Set(availability.map(a=>a.incumbentPersonId)).size===availability.length);
 for(const a of availability){
  const slot=single(source.slots.filter(p=>p.id===a.slotId));
  const incumbent=snapshotIncumbency(slot,serviceDate);
  check(!slot.contractorCapacity&&!a.ownerKind&&a.serviceDate===serviceDate&&a.dayOfWeek===weekday&&
   incumbent.personId===a.incumbentPersonId&&incumbent.displayName===a.incumbentName&&
   a.status===(absentPersonIds.includes(a.incumbentPersonId)?'absent':'working'));
 }
 const member=id=>single(availability.filter(a=>a.incumbentPersonId===id));
 absentPersonIds.forEach(member);
 const seat=member(absentPersonId);
 const capacity=confirmCapacity(source,day,seat,s);
 const helper=bySlot.get(s.lunchCovererSlotId);
 check(helper&&helper.status==='working'&&helper!==seat,'Choose a working employee to cover the CoverAll lunch.');
 const ownLunch=single(lunches.filter(l=>l.owner===absentPersonId));
 check(ownLunch.date===serviceDate&&ownLunch.weekday===weekday&&same(ownLunch,seat.lunch));
 const obligations=assignments.filter(r=>r.explanation.kind==='relief'&&r.owner_slot_id===helper.slotId&&r.baseline_owner_slot_id!==seat.slotId);
 const unavailable=[helper.lunch,...(helper.blockedWindows??[])];
 const busy=obligations.map(r=>r.work_snapshot.window);
 const sameAppointment=same(seat.shift,s.shift)&&same(seat.lunch,s.lunch)&&ownLunch.relief===helper.incumbentPersonId;
 const authority=validateAcceptedSevenOnCallLunch({manualGroupRatingAuthority:source.version.regularWeekRevision?.referenceRatings});
 function canRelieve(row,start){
  const work=row.work_snapshot;
  if(!covers(helper.shift,start)||unavailable.some(w=>covers(w,start)))return false;
  // Retain a previously accepted concurrent loan, never add another one.
  const retained=sameAppointment&&row.explanation.kind==='relief'&&row.owner_slot_id===helper.slotId&&
   row.owner_person_id===helper.incumbentPersonId&&row.baseline_owner_person_id===absentPersonId;
  if(!retained&&busy.some(w=>covers(w,start)))return false;
  if(helper.incumbentPersonId===tammy&&!retained&&
   !['TETON','NORTH_WEST_PASSAGE','EAST_END_RESTROOMS'].includes(work.locationCodeSnapshot))return false;
  // A retained on-call appointment is an exception to the normal-only slot
  // restriction. It never waives a qualification or a location prohibition.
  const onCall=retained&&authority&&work.locationCodeSnapshot==='HERPETARIUM'&&isAcceptedSevenOnCallLunch({
   authority,dayOfWeek:weekday,normalOwnerSlotId:seat.slotId,window:s.lunch,covererSlotId:helper.slotId,
   covererPersonId:helper.incumbentPersonId,sourceNamedCovererSlotId:row.owner_slot_id,entries:[{work}],
   datedLunch:{recipientSlotId:seat.slotId,window:seat.lunch,candidateSlotIds:[helper.slotId]}});
  return eligible(helper,work,onCall);
 }
 const duties=source.version.assignments.filter(w=>w.dayOfWeek===weekday);
 const contractorLoans=new Set();
 day.assignments=assignments.flatMap(row=>{
  check(row.service_date===serviceDate&&row.day_of_week===weekday&&!row.owner_kind&&!row.capacity_id);
  const loan=row.explanation.kind==='relief',replacingHelper=loan&&row.owner_slot_id===seat.slotId;
  if(row.status==='assigned'){
   const owner=bySlot.get(row.owner_slot_id);
   check(owner?.status==='working'&&owner.incumbentPersonId===row.owner_person_id);
   if(loan){
    const recipient=bySlot.get(row.baseline_owner_slot_id);
    check(recipient?.status==='working'&&recipient!==owner&&recipient.incumbentPersonId===row.baseline_owner_person_id&&
     recipient.lunch.start<=row.work_snapshot.window.start&&recipient.lunch.end>=row.work_snapshot.window.end);
   }
  }else check(row.status==='open'&&row.owner_slot_id===null&&row.owner_person_id===null&&!loan);
  if(row.owner_slot_id!==seat.slotId&&!(loan&&row.baseline_owner_slot_id===seat.slotId))return [row];
  const work=row.work_snapshot,window=work.window;
  const recipient=replacingHelper?bySlot.get(row.baseline_owner_slot_id):capacity;
  check(row.status==='assigned'&&recipient?.status==='working'&&recipient!==seat&&
   Number.isFinite(work.serviceEffortMinutes)&&work.serviceEffortMinutes>=0);
  const parents=loan&&!replacingHelper?duties.filter(w=>w.locationCodeSnapshot===work.locationCodeSnapshot&&
   w.window.start<window.end&&window.start<w.window.end):[];
  const boundaries=[s.shift,s.lunch,helper.shift,...unavailable,...busy,...parents.map(p=>p.window)];
  const cuts=[window.start,...new Set(boundaries.flatMap(w=>[w.start,w.end]).filter(t=>window.start<t&&t<window.end)),window.end].sort();
  const pieces=[],qualified=eligible(capacity,work);
  for(let i=1;i<cuts.length;i++){
   const start=cuts[i-1],end=cuts[i];
   let actual=null,role='uncovered';
   if(qualified&&covers(s.shift,start)){
    if(covers(s.lunch,start)){
     // Never lend a second employee to cover the substitute's own relief loan.
     if(!replacingHelper&&canRelieve(row,start)){
      actual=helper;role='relief';
     }
    }else{
     actual=capacity;
     if(replacingHelper){
      role='relief';contractorLoans.add(recipient.incumbentPersonId);
     }else if(loan){
      const parent=single(parents.filter(w=>covers(w.window,start)));
      role=parent.coveragePurpose===purposes.handoff?'handoff':'regular';
     }else role=row.explanation.kind;
    }
   }
   const last=pieces.at(-1);
   if(last&&last.role===role&&last.actual===actual)last.end=end;
   else pieces.push({start,end,actual,base:actual?recipient:null,role});
  }
  return pieces.map((piece,index)=>issue(row,piece,index,pieces.length>1));
 });
 const effort=day.assignments.reduce((sum,r)=>sum+(r.owner_slot_id===capacity.slotId?Math.round(10000*r.work_snapshot.serviceEffortMinutes):0),0);
 check(effort<=Math.round(10000*capacity.maxServiceEffortMinutes),'The retained assignments exceed the confirmed CoverAll capacity.');
 seat.status='absent';
 availability.push(capacity);
 day.lunches=lunches.filter(l=>l!==ownLunch).map(l=>l.relief!==absentPersonId?l:
  {...l,relief:null,...(contractorLoans.has(l.owner)?{covererCapacityId:capacity.slotId}:{})});
 day.absentPersonIds=[...absentPersonIds,absentPersonId].sort();
 day.contractor={...s,kind,capacityId:s.slotId,replacedPersonId:absentPersonId};
 return day;
}
