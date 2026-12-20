// The Manager selects one source-registered capacity. Only the private
// command can supply its retained schedule. The form supplies actual hours.
import {applyRegularWeekThirdAbsence} from './regular-week-third.js';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';
import {snapshotContractorCapacity} from './static-weekly-schedule-model.js';

const invalid=(code='static_manual_coverall_basis_invalid')=>{throw Object.assign(new Error(code),{code});};
const overlaps=(x,y)=>x.start<y.end&&y.start<x.end;
const within=(x,y)=>x.start<=y.start&&y.end<=x.end;
const same=(x,y)=>x.start===y.start&&x.end===y.end;
function reviewed(basis,r){
 const {serviceDate,sourceId,publicationId,dayBasis:day,sourceDigest}=r;
 const absentPersonId=basis.originalCommand.semanticBody.employeeId;
 const source=basis.normalSources.find(s=>s.sourceId===sourceId&&s.publicationId===publicationId)?.source;
 if(!source||digest(source)!==sourceDigest||source.version.publicationId!==publicationId||
  day?.serviceDate!==serviceDate||day.contractor||day.absentPersonIds?.length!==2||day.absenceIds?.length!==2||
  !Array.isArray(day.assignments)||!day.assignments.length||digest(day.assignments)!==day.assignmentsDigest||
  day.assignments.some(a=>a.service_date!==serviceDate))invalid();
 const available=day.availability.filter(a=>a.status==='working');
 const seat=available.find(a=>a.incumbentPersonId===absentPersonId);
 const original=day.lunches.find(l=>l.owner===absentPersonId);
 if(!seat||!original||!same(original,seat.lunch))invalid();
 const helpers=available.filter(a=>a!==seat).sort((a,b)=>
  Number(b.incumbentPersonId===original.relief)-Number(a.incumbentPersonId===original.relief)||
  a.slotId.localeCompare(b.slotId));
 const slot=source.slots.find(s=>s.id===r.capacityId);
 if(r.capacityId!==null){
  if(!slot||slot.kind!=='CONTRACTOR_CAPACITY'||slot.contractorCapacity!==true||slot.incumbencies.length||
    !slot.contractorAvailability?.some(a=>a.dayOfWeek===day.weekday))invalid();
  snapshotContractorCapacity(slot,serviceDate);
 }
 return {source,absentPersonId,day,seat,helpers,slot};
}

export function regularCoverAllOption(basis,r){
 const {seat,helpers,slot,day}=reviewed(basis,r);
 const {serviceDate,publicationId,sourceId,projectionId,envelopeIdentity}=r;
 const saved=basis.choice?.days.find(d=>d.serviceDate===serviceDate);
 if(saved&&(saved.capacityId!==slot?.id||saved.retainedProjectionId!==projectionId||
  saved.retainedEnvelopeIdentity!==envelopeIdentity||saved.retainedPlanDigest!==day.assignmentsDigest))invalid();
 return {serviceDate,publicationId,sourceId,retainedProjectionId:projectionId,
  retainedEnvelopeIdentity:envelopeIdentity,retainedPlanDigest:day.assignmentsDigest,
  replacement:{shift:{...seat.shift},lunch:{...seat.lunch}},actualHoursEditable:true,
  capacities:slot?[{capacityId:slot.id,label:'CoverAll',shift:{...seat.shift},lunch:{...seat.lunch}}]:[],
  lunchCoverers:helpers.map(h=>({slotId:h.slotId,label:h.incumbentName,shift:{...h.shift},lunch:{...h.lunch}})),
  ...(!helpers.length?{unavailableReason:'RETAINED_LUNCH_HELPER_UNAVAILABLE'}:{})};
}

export function regularSubstitute(day){
 const {serviceDate,capacityId:slotId,shift,lunch,lunchCovererSlotId,confirmationReference,actualHoursConfirmed}=day;
 return {serviceDate,slotId,shift,lunch,lunchCovererSlotId,confirmationReference,actualHoursConfirmed,managerConfirmed:true};
}

export function regularCoverAllOverlay(basis,r,selection){
 const {source,absentPersonId,day,slot,helpers}=reviewed(basis,r);
 if(!slot||slot.id!==selection.capacityId)invalid('static_manual_coverall_source_capacity_required');
 const h=helpers.find(a=>a.slotId===selection.lunchCovererSlotId);
 if(!h||!within(h.shift,selection.lunch)||[h.lunch,...(h.blockedWindows??[])].some(w=>overlaps(w,selection.lunch)))
  invalid('static_manual_coverall_full_hour_helper_required');
 const overlay=applyRegularWeekThirdAbsence({source,acceptedDay:day,absentPersonId,substitute:regularSubstitute(selection)});
 return {...overlay,overlayDigest:digest(overlay.assignments)};
}
