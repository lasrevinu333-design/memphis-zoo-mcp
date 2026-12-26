// Only the locked appointment reader supplies these records. The client
// receives their digest, never the records or a transferable appointment.
import {isDeepStrictEqual as equal} from 'node:util';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';
import {dateForWeekday} from './regular-week-model.mjs';

const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function check(ok){
 if(!ok)throw Object.assign(Error('Recheck the original qualification, current appointment and assigned work.'),
  {code:'regular_week_projection_invalid'});
}
const fields=(o,keys)=>o&&equal(Object.keys(o).sort(),keys.split(' ').sort());
const scope=['qualifications','qualificationProvenance','restrictions','restrictionProvenance',
 'maxServiceEffortMinutes','maxServiceEffortProvenance'];

// The only supported admission is the existing general qualification.
// Any change of scope requires separate review. Never copy shift times,
// a new employee token or an unrecognized field from a historical record.
export function verifyPlacedQualifications(rows,binding,placed,slots){
 const present=Object.hasOwn(binding,'qualificationDigest');
 if(!present){check(rows===undefined);return;}
 check(hash(binding.qualificationDigest)&&Array.isArray(rows)&&rows.length>0&&rows.length<=2&&
  rows.length===placed.length&&digest(rows)===binding.qualificationDigest);
 const ids=new Set();
 for(const [i,row] of rows.entries()){
  check(fields(row,'active displayName employeeId slotId qualification')&&row.active===true&&
   uuid(row.employeeId)&&uuid(row.slotId)&&(!i||rows[i-1].slotId<row.slotId)&&
   placed.some(p=>p.id===row.employeeId&&p.name===row.displayName&&p.position===row.slotId));
  const q=row.qualification;
  check(fields(q,'incumbencyId effectiveStart publicationId sourceId sourceDigest reviewedDigest templates')&&
   uuid(q.incumbencyId)&&!ids.has(q.incumbencyId)&&uuid(q.publicationId)&&uuid(q.sourceId)&&
   hash(q.sourceDigest)&&hash(q.reviewedDigest)&&Array.isArray(q.templates)&&q.templates.length>=1&&q.templates.length<=7);
  ids.add(q.incumbencyId);
  dateForWeekday(q.effectiveStart,1);
  check(q.effectiveStart<binding.effectiveStart);
  const slot=slots.find(s=>(s.slotId??s.id)===row.slotId);
  const active=slot?.incumbencies.filter(r=>r.personId===row.employeeId&&r.displayName===row.displayName&&
   r.effectiveStart===q.effectiveStart&&(r.effectiveEnd===null||r.effectiveEnd>binding.publishedThrough));
  check(active?.length===1&&(!slot.slotId||active[0].incumbencyId===q.incumbencyId));
  const provenance='regular-week:'+q.reviewedDigest;
  for(const [j,t] of q.templates.entries()){
   check(fields(t,'dayOfWeek '+scope.join(' '))&&Number.isInteger(t.dayOfWeek)&&t.dayOfWeek>=0&&t.dayOfWeek<=6&&
    (!j||q.templates[j-1].dayOfWeek<t.dayOfWeek)&&equal(t.qualifications,['general'])&&equal(t.restrictions,[])&&
    [t.qualificationProvenance,t.restrictionProvenance,t.maxServiceEffortProvenance].every(s=>s===provenance)&&
    Number.isSafeInteger(t.maxServiceEffortMinutes)&&t.maxServiceEffortMinutes>0&&t.maxServiceEffortMinutes<1380);
  }
 }
}

export function placedTemplate(rows,slotId,dayOfWeek){
 const originals=rows?.find(r=>r.slotId===slotId)?.qualification.templates;
 if(!originals)return;
 // A different weekday cannot inherit more than the lowest confirmed cap.
 return originals.find(t=>t.dayOfWeek===dayOfWeek)??
  originals.reduce((a,b)=>a.maxServiceEffortMinutes<=b.maxServiceEffortMinutes?a:b);
}

export function checkCurrentScope(rows,version){
 for(const row of rows){
  for(const a of version.slotAvailability.filter(a=>a.slotId===row.slotId)){
   const t=placedTemplate(rows,row.slotId,a.dayOfWeek);
   check(a.status==='working'&&scope.every(k=>equal(a[k],t[k]))&&
    ['blockedWindows','acceptedRouteAnchorLocationId','acceptedRouteProvenance'].every(key=>!Object.hasOwn(a,key)));
  }
 }
}

// Check actual issued effort, including borrowed work. It is distinct
// from the 136 relative points used to compare absence arrangements.
export function checkPlacedWork(rows,availability,assignments){
 if(!rows)return;
 for(const row of rows){
  const shifts=availability.filter(a=>a.slotId===row.slotId);
  const totals=new Map();
  for(const a of assignments){
   if(a.owner_slot_id!==row.slotId&&a.owner_person_id!==row.employeeId)continue;
   const w=a.work_snapshot,day=w.dayOfWeek;
   const shift=shifts.find(z=>z.dayOfWeek===day);
   check(shift?.status==='working'&&Number.isFinite(shift.maxServiceEffortMinutes)&&Number.isFinite(shift.maxDutyMinutes)&&
    a.owner_slot_id===row.slotId&&a.owner_person_id===row.employeeId&&
    w.requiredQualifications.every(q=>shift.qualifications.includes(q))&&!shift.restrictions.includes(w.locationId)&&
    !w.restrictedSlotIds.includes(row.slotId)&&Number.isFinite(w.serviceEffortMinutes)&&w.serviceEffortMinutes>=0);
   const effort=(totals.get(day)??0)+Math.round(w.serviceEffortMinutes*10000);
   if(effort>10000*Math.min(shift.maxServiceEffortMinutes,shift.maxDutyMinutes))throw Object.assign(
    Error('Check the assigned work against the verified limit.'),{code:'regular_week_work_limit',employeeId:row.employeeId});
   totals.set(day,effort);
  }
 }
}
