// Plan against a reconstructed, reviewed day. The recurring duties stay
// immutable. Only the database decides which dated absences are in force.
import {prepareApprovedManualAccessProposal} from './approved-manual-gps.js';
import {prepareCurrentManualSourceDraft} from './approved-manual-source-draft.js';
import {validateAcceptedSevenOnCallLunch,isAcceptedSevenOnCallLunch} from './accepted-seven-on-call-lunch.js';
import {assertNormalOwnerEligibility} from './static-weekly-owner-eligibility.js';
import {solveStaticWeeklyMip} from './static-weekly-schedule-solver.js';
import {projectionRow} from './regular-week-projection.js';
import {timeToMinutes as min} from './static-weekly-schedule-model.js';

const core=['TETON','NORTH_WEST_PASSAGE','EAST_END_RESTROOMS'];
const preferred={KAREN:['ZAMBEZI','PRIMATE_PAVILLION'],KATHY:['EAST_ADMIN','WEST_ADMIN']};
const inherited='INHERITED_ALERTS_AND_ISSUES_ONLY';
const overlaps=(a,b)=>a.start<b.end&&b.start<a.end;
const covers=(w,t)=>w.start<=t&&t<w.end;
const stamp=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');
const duration=w=>min(w.end)-min(w.start);
const boundaries=w=>[w.start,w.end];
function check(ok){
 if(!ok)throw Object.assign(new Error('Reopen the approved shifts and review the affected date.'),{code:'regular_week_day_invalid'});
}
function checkTime(deadline){
 if(performance.now()>=deadline)throw Object.assign(new Error('The coverage calculation timed out.'),{code:'solver_timeout'});
}

export function datedRules(week,source){
 const {ownerConfig}=prepareCurrentManualSourceDraft(week);
 const access=prepareApprovedManualAccessProposal(week),distances=new Map(),points=new Map();
 for(const r of week.ratings)points.set(week.referenceBindings.groups.find(g=>g.approvedGroup===r.group).referenceCode,r.score);
 check(points.size===23&&[...points.values()].reduce((n,x)=>n+x,0)===136);
 for(const p of access.pairs){
  distances.set(p.from+':'+p.to,p.accessPenaltyMeters);
  distances.set(p.to+':'+p.from,p.accessPenaltyMeters);
 }
 const authority=validateAcceptedSevenOnCallLunch({manualGroupRatingAuthority:source.version.regularWeekRevision.referenceRatings});
 check(authority&&access.fixedDenominatorMeters===807.6262463035904);
 function profile(a,work){
  const known=Object.entries(ownerConfig.slots).find(([,s])=>s.slotId===a.slotId);
  check(!known||known[1].vacancy===true||known[1].personId===a.incumbentPersonId);
  const key=known?.[1].personId===a.incumbentPersonId?known[0]:'APPOINTMENT';
  const rules=key==='APPOINTMENT'?null:{...known[1],key};
  if(preferred[key])rules.normalAssignmentFamilies=[...points.keys()];
  const anchors=work.filter(w=>w.ownerSlotId===a.slotId&&w.coveragePurpose==='NORMAL_AREA_OWNERSHIP').map(w=>w.locationCodeSnapshot);
  const cost=new Map();
  // A shift without a reviewed home area has no measured advantage.
  for(const code of points.keys()){
   const penalty=anchors.length?Math.min(...anchors.map(c=>code===c?0:distances.get(c+':'+code)))/access.fixedDenominatorMeters:1;
   check(Number.isFinite(penalty)&&penalty>=0&&penalty<=1+1e-12);
   cost.set(code,penalty);
  }
  check(a.status==='working'&&a.qualificationProvenance&&a.restrictionProvenance&&!a.blockedWindows?.length);
  return {a,key,rules,cost,id:a.incumbentPersonId};
 }
 function permits(p,w,recipient=null,appointment=null){
  const {a,key,rules}=p,code=w.locationCodeSnapshot;
  if(!w.requiredQualifications.every(q=>a.qualifications.includes(q))||a.restrictions.includes(w.locationId))return false;
  if(key==='TAMMY'&&![...core,'CHINA'].includes(code))return false;
  const purpose=recipient?inherited:w.coveragePurpose;
  if(rules){
   try{assertNormalOwnerEligibility(rules,code,a.dayOfWeek,purpose);}catch{return false;}
  }
  if(!w.restrictedSlotIds?.includes(a.slotId))return true;
  if(key!=='ALIJAH'||code!=='HERPETARIUM'||a.dayOfWeek===1)return false;
  if(!recipient)return purpose===inherited;
  const normalOwnerSlotId=recipient.a.slotId;
  return isAcceptedSevenOnCallLunch({authority,dayOfWeek:a.dayOfWeek,normalOwnerSlotId,window:appointment,
   covererSlotId:a.slotId,covererPersonId:p.id,sourceNamedCovererSlotId:a.slotId,entries:[{work:w}],
   datedLunch:{recipientSlotId:normalOwnerSlotId,window:appointment,candidateSlotIds:[a.slotId]}});
 }
 return {profile,points,permits};
}

function options(person){
 const {shift,lunch}=person.a,mid=(min(shift.start)+min(shift.end))/2;
 return [...new Set([min(lunch.start),mid-60,mid-30,mid])]
  .filter(t=>Number.isInteger(t)&&t>min(shift.start)&&t+60<min(shift.end))
  .map(t=>({start:stamp(t),end:stamp(t+60)}));
}
function earlier(left,right){
 for(let i=0;i<left.length;i++)if(left[i]!==right[i])return left[i]<right[i];
 return false;
}

// Choose one named relief worker per full lunch. Existing concurrent
// appointments may stay together. Never create a double booking.
function appointments({staff,manual,work,permits,deadline,missing}){
 const choices=staff.map(p=>p===manual||p.protectedLunch?[p.a.lunch]:options(p));
 let best=null,attempts=0;
 function evaluate(windows,moved,minutes){
  if((attempts++%64)===0)checkTime(deadline);
  const available=(j,t)=>covers(staff[j].a.shift,t)&&!covers(windows[j],t);
  let lost=0;
  for(const {w,allowed} of missing){
   const edges=[...new Set([...boundaries(w.window),...allowed.flatMap(i=>[...boundaries(staff[i].a.shift),...boundaries(windows[i])])
    .filter(t=>w.window.start<t&&t<w.window.end)])].sort();
   for(let i=0;i<edges.length-1;i++)if(!allowed.some(j=>available(j,edges[i])))lost+=min(edges[i+1])-min(edges[i]);
  }
  if(best&&lost>best.rank[0])return;
  const loans=staff.map((p,i)=>{
   const meal=windows[i],duties=work.filter(w=>w.ownerSlotId===p.a.slotId&&overlaps(meal,w.window));
   const list=[];
   for(const [j,h] of staff.entries()){
    if(p===manual||!duties.length||j===i||h.a.shift.start>meal.start||h.a.shift.end<meal.end||overlaps(windows[j],meal))continue;
    const retained=meal.start===p.a.lunch.start&&p.prior===h.id;
    const legal=duties.filter(w=>permits(h,w,p,meal));
    if(!legal.length)continue;
    const chosen=new Set(legal);
    const cost=duties.filter(w=>!chosen.has(w)).reduce((n,w)=>n+Math.min(min(w.window.end),min(meal.end))-Math.max(min(w.window.start),min(meal.start)),0);
    list.push({helper:h,retained,chosen,cost,tammy:Number(h.key==='TAMMY')});
   }
   const uncovered=duties.reduce((n,w)=>n+Math.min(min(w.window.end),min(meal.end))-Math.max(min(w.window.start),min(meal.start)),0);
   list.push({helper:null,retained:false,chosen:new Set(),cost:uncovered,tammy:0});
   return list.sort((a,b)=>a.cost-b.cost||a.tammy-b.tammy||Number(b.retained)-Number(a.retained));
  });
  const selected=[];
  function assign(i,gaps,tammy,changed){
   const rank=[gaps,tammy,moved,minutes,changed];
   if(best&&!earlier(rank,best.rank))return;
   if(i===staff.length){best={rank,windows:[...windows],selected:[...selected]};return;}
   for(const loan of loans[i]){
    if(loan.helper&&selected.some((o,j)=>o.helper===loan.helper&&overlaps(windows[j],windows[i])&&!(o.retained&&loan.retained)))continue;
    selected.push(loan);
    assign(i+1,gaps+loan.cost,tammy+loan.tammy,changed+Number(!loan.retained&&!!staff[i].prior));
    selected.pop();
   }
  }
  assign(0,lost,0,0);
 }
 function visit(windows,moved,minutes){
  if(best&&best.rank[0]===0&&best.rank[1]===0&&moved>best.rank[2])return;
  const i=windows.length;
  if(i===staff.length){evaluate(windows,moved,minutes);return;}
  for(const w of choices[i]){
   const delta=Math.abs(min(w.start)-min(staff[i].a.lunch.start));
   visit([...windows,w],moved+Number(delta>0),minutes+delta);
  }
 }
 visit([],0,0);check(best);
 for(const [i,p] of staff.entries()){
  p.meal=best.windows[i];p.loan=best.selected[i];
 }
}

// Work that still belongs to an available employee is fixed. A permitted
// replacement keeps an orphaned block while available, until its next
// handoff. Gaps have no variable and cannot acquire a fictitious owner.
async function chooseOwners(slices,points,deadline){
 const rows=[],binary=[],objective=[],bounds=[],variables=[],budgets=new Map();
 let previous=new Map();
 for(const slice of slices){
  const current=new Map(),n=slice.staff.length,minutes=duration(slice);
  const load=new Map(slice.staff.map(p=>[p,[]]));
  for(const item of slice.parts){
   const {w,choices}=item,code=w.locationCodeSnapshot;
   if(!choices.length)continue;
   const vars=new Map();
   for(const p of choices){
    check(load.has(p));
    const v='x'+variables.length;
    variables.push({v,item,p});binary.push(v);vars.set(p,v);
    if(previous.get(w)?.has(p))rows.push(previous.get(w).get(p)+' - '+v+' <= 0');
    // The first segment carries this parent duty's effort exactly
    // once. Other segments still count toward the 75/25 objective.
    if(p.key==='APPOINTMENT'&&slice.start===w.window.start){
     const amount=Math.round(w.serviceEffortMinutes*10000);
     check(Number.isSafeInteger(amount)&&amount>=0);
     if(amount){
      if(!budgets.has(p))budgets.set(p,[]);
      budgets.get(p).push({amount,v});
     }
    }
    load.get(p).push((points.get(code)*n)+' '+v);
    const coefficient=minutes*75/23*p.cost.get(code);
    if(coefficient)objective.push(coefficient+' '+v);
   }
   if(item.orphan)current.set(w,vars);
   rows.push([...vars.values()].join(' + ')+' = 1');
  }
  previous=current;
  if(n>1)for(const terms of load.values()){
   if(!terms.length)continue;
   const d='d'+bounds.length;
   bounds.push('0 <= '+d+' <= '+(136*n));
   rows.push(terms.join(' + ')+' - '+d+' <= 136',terms.join(' + ')+' + '+d+' >= 136');
   objective.push((minutes*25/(2*136*(n-1)))+' '+d);
  }
 }
 const fixed=!variables.some(({item})=>item.choices.length>1);
 for(const [person,terms] of budgets){
  const limit=10000*Math.min(person.a.maxDutyMinutes,person.a.maxServiceEffortMinutes);
  check(Number.isFinite(limit)&&limit>=0);
  if(terms.reduce((sum,t)=>sum+t.amount,0)<=limit)continue;
  check(!fixed);
  rows.push(terms.map(t=>t.amount+' '+t.v).join(' + ')+' <= '+limit);
 }
 if(fixed){
  for(const {item,p} of variables)item.selected=p;
  return false;
 }
 const lp=['Minimize','obj: '+(objective.join(' + ')||'0 '+binary[0]),'Subject To',
  ...rows.map((row,i)=>'c'+i+': '+row),...(bounds.length?['Bounds',...bounds]:[]),'Binary',...binary,'End'].join('\n');
 check(Buffer.byteLength(lp)<4194304);checkTime(deadline);
 const {result}=await solveStaticWeeklyMip(lp,{deadline});
 check(result?.Status==='Optimal');
 for(const {v,p,item} of variables){
  const x=result.Columns[v]?.Primal;
  check(Number.isFinite(x)&&Math.min(Math.abs(x),Math.abs(1-x))<=1e-8);
  if(x>0.5){check(!item.selected);item.selected=p;}
 }
 return true;
}

export async function planDatedDay({source,packet,before,change,rules,deadline}){
 const {serviceDate,absences}=change,weekday=new Date(serviceDate+'T12:00Z').getUTCDay();
 const {permits,points}=rules;
 const work=source.version.assignments.filter(w=>w.dayOfWeek===weekday);
 const avail=before.envelope.authority.projectionAvailability.filter(a=>a.serviceDate===serviceDate);
 const absenceIds=absences.map(f=>f.absenceId).sort(),absentPersonIds=[...new Set(absences.map(f=>f.employeeId))].sort();
 check(absences.length&&new Set(absenceIds).size===absenceIds.length&&absentPersonIds.length<=2);
 const people=packet.people,person=id=>people.find(p=>p.id===id);
 const all=avail.map(a=>rules.profile(a,work)),staff=all.filter(p=>!absentPersonIds.includes(p.id));
 check(all.length===staff.length+absentPersonIds.length);
 for(const p of staff)p.protectedLunch=change.protectedLunchEmployeeIds?.includes(p.id);
 for(const p of staff)p.prior=packet.lunches.find(l=>l.weekday===weekday&&l.owner===p.id).relief;
 const out=all.filter(p=>absentPersonIds.includes(p.id)).map(p=>p.key);
 const manual=weekday!==4||!out.includes('ALIJAH')?null:
  staff.find(p=>(out.includes('KATHY')&&p.key==='DERRICK'&&p.a.lunch.start==='11:00')||
   (out.includes('DERRICK')&&p.key==='KATHY'&&p.a.lunch.start==='10:00'));
 const missing=[];
 for(const w of work){
  if(!w.ownerSlotId||staff.some(p=>p.a.slotId===w.ownerSlotId))continue;
  const allowed=staff.flatMap((p,i)=>permits(p,w)?[i]:[]);
  missing.push({w,allowed});
 }
 appointments({staff,manual,work,permits,deadline,missing});
 // Preserve the reviewed loan order across a JSONB round trip. Availability
 // is sorted by position and is not the order in the Manager's request.
 const lunches=packet.lunches.filter(l=>l.weekday===weekday&&!absentPersonIds.includes(l.owner)).map(l=>{
  const p=staff.find(p=>p.id===l.owner);
  return {weekday,date:serviceDate,owner:p.id,...p.meal,relief:p.loan.helper?.id??null};
 });
 const availability=avail.map(a=>{
  const p=staff.find(p=>p.id===a.incumbentPersonId);
  return p?{...a,lunch:p.meal}:{...a,status:'absent'};
 });
 const times=[...new Set([...work.flatMap(w=>boundaries(w.window)),...staff.flatMap(p=>[...boundaries(p.a.shift),...boundaries(p.meal)])])].sort();
 const slices=times.slice(0,-1).map((start,i)=>{
  const available=staff.filter(p=>covers(p.a.shift,start)&&!covers(p.meal,start));
  const parts=work.filter(w=>covers(w.window,start)).map(w=>{
   const owner=staff.find(p=>p.a.slotId===w.ownerSlotId);
   if(!w.ownerSlotId)return {w,choices:[]};
   if(owner){
    if(covers(owner.meal,start))return {w,recipient:owner,choices:owner.loan.chosen.has(w)?[owner.loan.helper]:[]};
    check(available.includes(owner));
    return {w,choices:[owner]};
   }
   const code=w.locationCodeSnapshot;
   let choices=missing.find(m=>m.w===w).allowed.map(j=>staff[j]).filter(p=>available.includes(p));
   if(code==='CHINA'&&choices.some(p=>p.key!=='TAMMY'))choices=choices.filter(p=>p.key!=='TAMMY');
   const preferredOwner=choices.find(p=>preferred[p.key]?.includes(code));
   if(preferredOwner)choices=[preferredOwner];
   return {w,orphan:true,choices};
  });
  check(new Set(parts.map(p=>p.w.locationCodeSnapshot)).size===parts.length);
  return {start,end:times[i+1],staff:available,parts};
 });
 const solved=await chooseOwners(slices,points,deadline),segments=new Map(),loads=[];
 for(const s of slices){
  const totals=new Map(s.staff.map(p=>[p.id,0]));
  for(const {w,choices,selected,recipient} of s.parts){
   check(choices.length?choices.includes(selected):!selected);
   const code=w.locationCodeSnapshot,owner=selected?.id??null;
   if(owner)totals.set(owner,totals.get(owner)+points.get(code));
   const kind=!owner?'uncovered':recipient?'relief':w.coveragePurpose===inherited?'handoff':'regular';
   const row={start:s.start,end:s.end,owner,kind,weekday,forId:owner?recipient?.id:undefined};
   const group=segments.get(w)??[],last=group.at(-1);
   if(last&&last.end===row.start&&last.owner===row.owner&&last.kind===kind)last.end=row.end;
   else group.push(row);
   segments.set(w,group);
  }
  if(s.parts.length)loads.push({start:s.start,end:s.end,points:Object.fromEntries(totals)});
 }
 const assignments=work.flatMap(w=>{
  const rows=segments.get(w);
  check(rows?.[0].start===w.window.start&&rows.at(-1).end===w.window.end);
  return rows.map((row,i)=>{
   const slot=person(row.owner)?.position??null;
   const snapshot={...w,workId:'dated-'+weekday+'-'+w.locationCodeSnapshot+'-'+row.start.replace(':',''),
    parentWorkIds:[w.workId],window:{start:row.start,end:row.end},ownerSlotId:slot,originSlotId:slot,
    manualBaseOwnerSlotId:person(row.forId)?.position??slot,serviceEffortMinutes:i?0:w.serviceEffortMinutes,
    coveragePurpose:row.kind==='relief'?'lunch_coverage':row.kind==='uncovered'?'UNCOVERED':w.coveragePurpose};
   return projectionRow({row,snapshot},before.frameStart,person);
  });
 });
 return {serviceDate,weekday,absenceIds,absentPersonIds,assignments,availability,lunches,loads,
  manualLunch:manual?lunches.find(l=>l.owner===manual.id):null,solverInvoked:solved};
}
