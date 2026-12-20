import {assertNormalWeekRows} from './approved-manual-recurring-period.js';
import assert from 'node:assert/strict';
import {approvedManualUncoveredWindows} from './approved-manual-coverage-display.js';
import {FULL_HOUR_LUNCH_POLICY_SCHEMA} from './static-weekly-lunch-policy.js';

const minute=t=>Number(String(t).slice(0,2))*60+Number(String(t).slice(3,5));
const time=m=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
const dayOf=d=>new Date(d+'T12:00:00Z').getUTCDay();

// Resolve the employee of the published item to the current day's slot.
// Keep one reminder per person and key. Normal coverage outranks a relief
// fragment of that same duty. No phase, points, timed work or scans are added.
function dayReminders(date,week,availability,items){
 const result=new Map();
 for(const item of items){
  if(item?.serviceDate!==date||!item.personId||!item.name)continue;
  const hospital=item.weeklyWorkId===`HOSPITAL_RESTROOMS/${date}`&&dayOf(date)===1&&date>='2027-01-04';
  if(!hospital&&item.weeklyWorkId!==`TETON/GRIZZLY_UNDERWATER_VIEWING/${week}`)continue;
  const matches=availability.filter(a=>a.serviceDate===date&&a.incumbentPersonId===item.personId);
  const a=matches[0];
  if(matches.length!==1||!a.slotId||a.status!=='working'||!a.shift?.start||!a.shift?.end)continue;
  const key=`${a.slotId}/${item.weeklyWorkId}`,old=result.get(key);
  if(!old||old.name.includes('on-call coverage only'))result.set(key,{slotId:a.slotId,
   personId:item.personId,weeklyWorkId:item.weeklyWorkId,name:item.name});
 }
 return [...result.values()];
}

// Display data from an already admitted publication and its actual current
// projection/lunch companion. Ratings do not replace the conserved legacy
// effort budgets, authorize an assignment, or choose an absence objective.
export function approvedManualManagerView({snapshot,source,lunchDocument,projectionAvailability=null,reminderItems=[],verifiedReminderDates=null}){
 const version=source?.version||source?.versions?.[0],revision=version?.regularWeekRevision,
  ratings=revision?.referenceRatings??version?.manualGroupRatingAuthority;
 if(!ratings)return null;
 assert.equal(ratings.schema,'custodial.approved-manual-group-ratings.v1');
 assert.equal(ratings.manifestSha256,'fe02bbdebc736d95360b55cc7dfe5b73c5a9eaa76f364f1c0f4420a0afb9950f');
 assert.equal(ratings.groups.length,23);
 const groups=ratings.groups.map(g=>{
  assert.ok(Number.isInteger(g.score)&&g.score>=1&&g.score<=10);
  const names=new Set(version.assignments.filter(a=>a.locationCodeSnapshot===g.locationCode).map(a=>a.locationNameSnapshot));
  assert.equal(names.size,1);return{code:g.locationCode,name:[...names][0],score:g.score,locationId:g.primaryLocationId};
 });
 assert.equal(new Set(groups.map(g=>g.code)).size,23);assert.equal(groups.reduce((n,g)=>n+g.score,0),136);
 const view={schema:'custodial.approved-manual-manager-view.v1',manifestSha256:ratings.manifestSha256,
  publicationId:snapshot.current_publication?.publication_id??null,projectionId:snapshot.latest_projection?.projection_id??null,
  unit:'group rating points',groups,days:[],changesOwnership:false,effortBudgetsReplaced:false};
 if(snapshot.projection_status!=='current'||!view.projectionId)return view;
 const projected=snapshot.latest_projection.assignments;
 assert.ok(Array.isArray(projected)&&projected.length>0);
 // Gaps in required work are visible even when lunch relief cannot be verified.
 const uncoveredWindows=approvedManualUncoveredWindows({version,assignments:projected,frameStart:snapshot.week_start??source.serviceDate??projected[0].service_date});
 if(uncoveredWindows.length)view.uncoveredWindows=uncoveredWindows;
 if(lunchDocument?.persistence_status!=='PERSISTED')return view;
 assert.equal(lunchDocument.projection_id,view.projectionId);
 // An incomplete repeat can otherwise put the normal owner back on duty
 // for the entire lunch. Do not apply this static check to a dated exception.
 if(snapshot.latest_projection.compiler_version==='approved-manual-repeat-v1'){
  try{
   assertNormalWeekRows({origin:snapshot.week_start,assignments:projected,projectionAvailability,lunchDocument,source});
  }catch{
   throw Object.assign(Error('The saved week and lunch relief do not match. Refresh the schedule.'),
    {code:'static_manual_current_projection_view_changed'});
  }
 }
 const availabilityRows=projectionAvailability===null?(snapshot.availability||[]):projectionAvailability.map(a=>({
   slot_id:a.slotId,service_date:a.serviceDate,day_of_week:a.dayOfWeek,availability_state:a.status,
   shift_start:a.shift?.start??null,shift_end:a.shift?.end??null}));
 const codesByWorkId=new Map([...version.assignments,...projected.map(r=>r.work_snapshot)].map(r=>[r.workId,r.locationCodeSnapshot]));
 const fullHour=version.lunchCoveragePolicy?.schema===FULL_HOUR_LUNCH_POLICY_SCHEMA;
 const dates=[...new Set(projected.map(r=>r.service_date))].sort();
 for(const date of dates){
  const rows=projected.filter(r=>r.service_date===date),loans=lunchDocument.loans.filter(l=>l.service_date===date),
   responsibilities=lunchDocument.responsibilities.filter(r=>r.service_date===date),
   availability=availabilityRows.filter(a=>a.service_date?a.service_date===date:Number(a.day_of_week)===dayOf(date));
  const edges=new Set(rows.flatMap(r=>[minute(r.work_snapshot.window.start),minute(r.work_snapshot.window.end)]));
  const first=Math.min(...edges),last=Math.max(...edges);
  for(const l of loans){edges.add(minute(l.coverage_start));edges.add(minute(l.coverage_end));}
  for(const a of availability){if(a.shift_start)edges.add(minute(a.shift_start));if(a.shift_end)edges.add(minute(a.shift_end));}
  const boundaries=[...edges].filter(m=>m>=first&&m<=last).sort((a,b)=>a-b),phases=[];
  for(let i=0;i<boundaries.length-1;i++){
   const at=boundaries[i],owners=new Map(),notYetStartedGroups=[],completeWindow=ratings.completeCoverageWindows?.find(w=>w.dayOfWeek===dayOf(date)),
    workingStarts=availability.filter(a=>a.availability_state==='working'&&a.shift_start).map(a=>minute(a.shift_start)),
    completeStart=projectionAvailability!==null&&workingStarts.length?Math.max(...workingStarts):completeWindow?minute(completeWindow.start):first,
    completeSiteCoverageRequired=completeStart<=at,liveLoans=loans.filter(l=>l.status==='PLANNED'&&minute(l.coverage_start)<=at&&at<minute(l.coverage_end));
   for(const group of groups){
    const active=rows.filter(r=>r.work_snapshot.locationCodeSnapshot===group.code&&minute(r.work_snapshot.window.start)<=at&&at<minute(r.work_snapshot.window.end));
    if(!active.length){if(!completeSiteCoverageRequired)notYetStartedGroups.push(group.code);continue;}
    assert.equal(active.length,1,'A displayed group must retain one current projection row');
    const row=active[0];
    if(row.status!=='assigned'||!row.owner_slot_id)continue;
    const places=new Set((row.work_snapshot.includedLocations||[]).map(location=>location.locationId));
    const relief=[];
    // Manager revisions store effective occurrences, not the pre-lunch
    // owner. Never apply a second coverage overlay to these rows.
    if(revision){
     const duty=row.work_snapshot;
     if(duty.coveragePurpose==='lunch_coverage'){
      const matches=responsibilities.filter(r=>r.coverer_slot_id===row.owner_slot_id&&r.coverer_person_id===row.owner_person_id
       &&liveLoans.some(l=>l.loan_id===r.loan_id)&&r.segments.some(s=>s.workId===duty.workId&&s.window.start===duty.window.start
       &&s.window.end===duty.window.end));
      assert.equal(matches.length,1,'Relief must match one actual helper and interval');
      relief.push(...matches);
     }
    }else for(const loan of liveLoans){
     const normalOwner=loan.normal_owner_slot_id===row.owner_slot_id;
     const matching=responsibilities.filter(r=>r.loan_id===loan.loan_id&&(r.segments||[]).some(s=>{
      if(codesByWorkId.get(s.workId)!==group.code)return false;
      if(normalOwner)return true;
      // The accepted full-hour loan follows the physical areas through a
      // dated handoff, including a temporary nonemployee normal owner.
      return fullHour&&row.work_snapshot.serviceMode==='scan_tracked'&&s.serviceMode==='scan_tracked'&&s.normalWindow
       &&s.window.start<=time(at)&&time(at)<s.window.end&&places.size>0
       &&[...places].every(id=>s.includedLocations.some(location=>location.locationId===id));
     }));
     if(normalOwner)assert.equal(matching.length,1,'Full-hour display requires the accepted named coverer');
     relief.push(...matching);
    }
    const effectiveCoverers=new Map(relief.map(r=>[r.coverer_slot_id,r.coverer_person_id]));
    assert.ok(effectiveCoverers.size<=1,'Accepted full-hour coverage must have one effective coverer for each group');
    const [slotId,personId]=effectiveCoverers.size?[...effectiveCoverers][0]:[row.owner_slot_id,row.owner_person_id];
    if(!slotId)continue;
    const capacity=source.slots.find(s=>s.id===slotId&&s.kind==='CONTRACTOR_CAPACITY');
    if(capacity){assert.equal(capacity.capacityId,slotId);assert.equal(personId,null);assert.deepEqual(capacity.incumbencies,[]);}
    else if(!personId)continue;
    if(!owners.has(slotId))owners.set(slotId,{slotId,personId,...(capacity?{ownerKind:'CONTRACTOR_CAPACITY',capacityId:slotId}:{}),points:0,groups:[],lunchGroups:[]});
    const owner=owners.get(slotId);assert.equal(owner.personId,personId);owner.points+=group.score;owner.groups.push(group.code);
    if(effectiveCoverers.size)owner.lunchGroups.push(group.code);
   }
   const activeStaff=availability.filter(a=>a.availability_state==='working'&&a.shift_start&&a.shift_end&&minute(a.shift_start)<=at&&at<minute(a.shift_end)),
    ownerRows=[...owners.values()].sort((a,b)=>a.slotId.localeCompare(b.slotId));
   const phase={start:time(at),end:time(boundaries[i+1]),owners:ownerRows,
    completeSiteCoverageRequired,notYetStartedGroups,
    totalPoints:ownerRows.reduce((n,r)=>n+r.points,0),zooWideCoverage:activeStaff.length===1&&ownerRows.length===1&&ownerRows[0].groups.length===23};
   const previous=phases.at(-1);
   if(previous&&previous.end===phase.start&&JSON.stringify(previous.owners)===JSON.stringify(phase.owners)&&previous.zooWideCoverage===phase.zooWideCoverage&&previous.completeSiteCoverageRequired===phase.completeSiteCoverageRequired&&JSON.stringify(previous.notYetStartedGroups)===JSON.stringify(phase.notYetStartedGroups))previous.end=phase.end;
   else phases.push(phase);
  }
  const needsReminders=date>='2026-12-28'&&projectionAvailability!==null;
  const verified=needsReminders&&Array.isArray(verifiedReminderDates)&&verifiedReminderDates.includes(date);
  const reminders=verified?dayReminders(date,snapshot.week_start,projectionAvailability,reminderItems):[];
  view.days.push({serviceDate:date,phases,...(needsReminders?{remindersVerified:verified}:{}),
    ...(reminders.length?{reminders}:{})});
 }
 return view;
}
