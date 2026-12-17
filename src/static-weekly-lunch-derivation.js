/** Derived lunch-responsibility candidate from the verified static-weekly result.
 * This never rewrites normal assignments, due-check clocks, or production data.
 * Database publication and notification delivery must admit this separate layer.
 */
import { createHash } from 'node:crypto';
import { canonicalJson, normalizeWindow } from './static-weekly-schedule-model.js';
import { generateStaticWeeklySchedulingProgram, STATIC_WEEKLY_FLEXIBLE_COVERAGE_MODE,
  weekdayDate,postgresJsonbContentDigest } from './static-weekly-schedule-program.js';
import {validateFullHourLunchPolicy,FULL_HOUR_LUNCH_POLICY_SCHEMA} from './static-weekly-lunch-policy.js';
import {validateAcceptedSevenOnCallLunch,isAcceptedSevenOnCallLunch} from './accepted-seven-on-call-lunch.js';

export const LUNCH_COVERAGE_SCHEMA = 'memphis-zoo.static-weekly-lunch-candidate.v1';
const POLICY = 'owner-20260921-two-nearby-full-hour-v1';
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const digest = value => createHash('sha256').update(canonicalJson(value)).digest('hex');
const clone = value => structuredClone(value);
const fail = code => { throw Object.assign(new Error(code), { code }); };
const id = value => typeof value === 'string' && value.length > 0 && value.length <= 512
  && !/[\u0000-\u001f]/.test(value);
const overlap = (a, b) => a.startMinute < b.endMinute && b.startMinute < a.endMinute;
const contains = (a, b) => a.startMinute <= b.startMinute && b.endMinute <= a.endMinute;
const minuteTime = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const windowOf = value => normalizeWindow(value, 'lunch responsibility window');
const scoreCompare = (a, b) => a.cost - b.cost || compare(a.owners.join('\0'), b.owners.join('\0'));

/** Exact minimum-distance partition into TWO used helpers; no phantom second helper.
 * Costs must already come from verified normal-area proximity and eligibility.
 * A four-state dynamic program proves both chosen people receive an intact area.
 */
export function partitionLunchAreas(areaCosts, availableSlotIds) {
  if (!Array.isArray(areaCosts) || areaCosts.length > 128 || !Array.isArray(availableSlotIds)
    || availableSlotIds.length > 32) fail('lunch_partition_limit');
  const slots = [...availableSlotIds].sort(compare);
  if (slots.some(value => !id(value)) || new Set(slots).size !== slots.length) fail('lunch_slot_identity_invalid');
  const areas = areaCosts.map(row => ({ areaId: row.areaId, costs: { ...row.costs } })).sort((a,b)=>compare(a.areaId,b.areaId));
  if (areas.some(row=>!id(row.areaId)) || new Set(areas.map(row=>row.areaId)).size !== areas.length) fail('lunch_area_identity_invalid');
  for (const row of areas) for (const [slot, cost] of Object.entries(row.costs)) {
    if (!slots.includes(slot) || !Number.isSafeInteger(cost) || cost < 0 || cost > 1440) fail('lunch_proximity_cost_invalid');
  }
  if (!areas.length) return { status: 'NO_AREAS', helperSlotIds: [], assignments: [], totalDistance: 0 };
  const eligible = slots.filter(slot => areas.some(area=>Object.hasOwn(area.costs,slot)));
  const required = Math.min(2, eligible.length);
  if (!required) return { status: 'REVIEW_REQUIRED', reason: 'no_eligible_nearby_custodian', helperSlotIds: [], assignments: [] };
  if (required > areas.length) return { status: 'REVIEW_REQUIRED', reason: 'indivisible_area_cannot_use_two_custodians', helperSlotIds: [], assignments: [] };
  const pairs = required === 1 ? [[eligible[0]]]
    : eligible.flatMap((left,i)=>eligible.slice(i+1).map(right=>[left,right]));
  let best = null;
  for (const pair of pairs) {
    let states = new Map([[0, { cost: 0, owners: [] }]]);
    for (const area of areas) {
      const next = new Map();
      for (const [mask,state] of states) for (let i=0;i<pair.length;i++) {
        const slot=pair[i];
        if (!Object.hasOwn(area.costs,slot)) continue;
        const candidate={cost:state.cost+area.costs[slot],owners:[...state.owners,slot]};
        const newMask=mask|(1<<i),prior=next.get(newMask);
        if (!prior || scoreCompare(candidate,prior)<0) next.set(newMask,candidate);
      }
      states=next;
    }
    const candidate=states.get((1<<pair.length)-1);
    if (candidate && (!best || scoreCompare(candidate,best)<0)) best={...candidate,pair};
  }
  if (!best) return { status: 'REVIEW_REQUIRED', reason: 'no_eligible_two_person_partition', helperSlotIds: [], assignments: [] };
  return {status:'PLANNED',helperSlotIds:best.pair,helperCount:required,
    fallback:required===1?'only_one_eligible_custodian':null,totalDistance:best.cost,
    assignments:areas.map((area,i)=>({areaId:area.areaId,covererSlotId:best.owners[i],distance:area.costs[best.owners[i]]}))};
}

function lunchAreas(rows, byWork, lunch) {
  const selected = [];
  for (const row of rows) {
    const work=byWork.get(row.planWorkId);
    if (!work || work.schedulingMode!==STATIC_WEEKLY_FLEXIBLE_COVERAGE_MODE
      || work.serviceMode==='reminder_only' || !overlap(windowOf(row.window),lunch)) continue;
    const ownWindow=windowOf(row.window);
    selected.push({row,work,locations:work.includedLocations.map(location=>location.locationId),
      start:Math.max(ownWindow.startMinute,lunch.startMinute),end:Math.min(ownWindow.endMinute,lunch.endMinute)});
  }
  // Shared members bind the complete restroom package; never split men/women.
  const groups=[];
  for (const entry of selected.sort((a,b)=>compare(a.row.planWorkId,b.row.planWorkId))) {
    const matches=groups.filter(group=>entry.locations.some(location=>group.locations.has(location)));
    const group=matches[0] || {entries:[],locations:new Set()};
    if (!matches.length) groups.push(group);
    for (const match of matches.slice(1)) {
      group.entries.push(...match.entries);for(const location of match.locations)group.locations.add(location);
      groups.splice(groups.indexOf(match),1);
    }
    group.entries.push(entry);for(const location of entry.locations)group.locations.add(location);
  }
  return groups.map(group=>{
    group.entries.sort((a,b)=>compare(a.row.planWorkId,b.row.planWorkId));
    return {...group,areaId:digest(group.entries.map(entry=>({work:entry.row.planWorkId,start:entry.start,end:entry.end}))),
      routingLocations:[...new Set(group.entries.map(entry=>entry.work.locationId))].sort(compare)};
  }).sort((a,b)=>compare(a.areaId,b.areaId));
}

function normalAnchors(rows, byWork, lunch) {
  return [...new Set(rows.filter(row=>{
    const work=byWork.get(row.planWorkId);
    return work?.schedulingMode===STATIC_WEEKLY_FLEXIBLE_COVERAGE_MODE
      && work.serviceMode!=='reminder_only' && overlap(windowOf(row.window),lunch);
  }).map(row=>row.locationId))].sort(compare);
}

function availableForLunch(context, lunch) {
  if (!context || context.availability.status!=='working' || !contains(windowOf(context.availability.shift),lunch)) return false;
  const availability=context.availability;
  if (!Array.isArray(availability.qualifications) || !availability.qualificationProvenance
    || !Array.isArray(availability.restrictions) || !availability.restrictionProvenance) return false;
  const explicitCapacityNoBreak = context.slot?.kind === 'CONTRACTOR_CAPACITY' && availability.breakChoice === 'NONE' && availability.lunch === null;
  if (!availability.lunch && !explicitCapacityNoBreak) return false;
  if (availability.lunch) {
    const helperLunch=windowOf(availability.lunch);
    if(!contains(windowOf(availability.shift),helperLunch) || overlap(helperLunch,lunch)) return false;
  }
  return !(availability.blockedWindows||[]).some(window=>overlap(windowOf(window),lunch));
}

function costForArea(area, slotId, context, anchors, edges, onCallScope) {
  const qualified=new Set(context.availability.qualifications),restricted=new Set(context.availability.restrictions);
  const onCall=isAcceptedSevenOnCallLunch({...onCallScope,covererSlotId:slotId,
    covererPersonId:context.person?.personId,entries:area.entries});
  for(const entry of area.entries) {
    // The seven-person source can carry the scheduling restriction in the
    // scoped marker after lowering inherited custody. Relief still needs the
    // exact lunch decision. The earlier retained policies use their old view.
    const restrictedForLunch = (entry.work.restrictedSlotIds||[]).includes(slotId)
      || (onCallScope.authority && entry.work.normalAssignmentRestrictedSlotIds?.includes(slotId));
    if ((restrictedForLunch&&!onCall)
      || entry.locations.some(location=>restricted.has(location))
      || entry.work.requiredQualifications.some(value=>!qualified.has(value))) return null;
  }
  let cost=0;const evidence=[];
  for(const target of area.routingLocations) {
    let best=null;
    for(const anchor of anchors) {
      const edge=anchor===target?{minutes:0,verified:true,provenance:'same_normal_assigned_area'}:edges.get(`${anchor}\0${target}`);
      if(!edge || edge.verified!==true || !edge.provenance || !Number.isSafeInteger(edge.minutes) || edge.minutes<0)continue;
      if(!best || edge.minutes<best.minutes || edge.minutes===best.minutes && compare(anchor,best.fromLocationId)<0)
        best={fromLocationId:anchor,toLocationId:target,minutes:edge.minutes,provenance:edge.provenance};
    }
    if(!best)return null;
    cost=Math.max(cost,best.minutes);evidence.push(best);
  }
  return {cost,evidence};
}

function fullHourPartition(planned,areas,costRows,contexts,lunch){
  const refused=reason=>({status:'REVIEW_REQUIRED',reason,helperSlotIds:[],assignments:[]});
  if(!planned||canonicalJson(planned.window)!==canonicalJson({start:lunch.start,end:lunch.end}))
    return refused('full_hour_lunch_current_owner_or_window_changed');
  const families=new Set(areas.flatMap(area=>area.entries.map(entry=>entry.work.locationCodeSnapshot)));
  if(families.size!==planned.areas.size||[...families].some(f=>!planned.areas.has(f)))
    return refused('full_hour_lunch_original_areas_changed');
  const assignments=[];let totalDistance=0;
  for(const area of areas){
    const helpers=new Set(area.entries.map(entry=>planned.areas.get(entry.work.locationCodeSnapshot)));
    if(helpers.size!==1)return refused('full_hour_lunch_group_split');
    const covererSlotId=[...helpers][0],row=costRows.find(row=>row.areaId===area.areaId);
    if(!contexts.has(covererSlotId)||!Object.hasOwn(row.costs,covererSlotId))
      return refused('full_hour_lunch_planned_helper_unavailable');
    totalDistance+=row.costs[covererSlotId];assignments.push({areaId:area.areaId,covererSlotId,distance:row.costs[covererSlotId]});
  }
  if(!areas.length)return {status:'NO_AREAS',helperSlotIds:[],assignments:[],totalDistance:0};
  const helperSlotIds=[...new Set(assignments.map(a=>a.covererSlotId))].sort(compare);
  // An immutable full-hour policy names its complete coverer set. It can
  // deliberately choose one qualified helper even when another is available.
  // The legacy planner still selects its own one/two-helper partition below.
  if(helperSlotIds.length<1||helperSlotIds.length>2)return refused('full_hour_lunch_source_helper_limit');
  return {status:'PLANNED',helperSlotIds,assignments,totalDistance,
    fallback:null};
}

/** Internal pure derivation. Call the verified-result wrapper at trust boundaries. */
export function deriveLunchCoverageFromPreparedProblem(problem, weeklyAssignments, retainedLunchSeats=null) {
  if (!(problem?.states instanceof Map) || !(problem?.edges instanceof Map)
    || !(problem?.incumbencyByDaySlot instanceof Map) || !Array.isArray(problem.work)
    || !Array.isArray(weeklyAssignments)) fail('lunch_verified_problem_required');
  const byWork=new Map(problem.work.map(work=>[work.key,work]));
  const fullHourLoans=validateFullHourLunchPolicy(problem.version?.lunchCoveragePolicy,postgresJsonbContentDigest);
  const onCallAuthority=validateAcceptedSevenOnCallLunch(problem.version);
  if(onCallAuthority&&!fullHourLoans)fail('on_call_lunch_requires_exact_source_named_full_hour_policy');
  const currentOwners=new Set();
  if(fullHourLoans)for(const [day,state]of problem.states)for(const [slot,availability]of state.availability){
    const owner=problem.incumbencyByDaySlot.get(`${day}\0${slot}`);
    if(availability.status==='working'&&availability.breakChoice!=='NONE'&&(owner?.personId||owner?.kind==='CONTRACTOR_CAPACITY'))
      currentOwners.add(`${day}\0${slot}`);
  }
  const fullHourRosterCurrent=!fullHourLoans||(currentOwners.size===fullHourLoans.size&&[...currentOwners].every(k=>fullHourLoans.has(k)));
  const assigned=weeklyAssignments.filter(row=>row.status==='ASSIGNED');
  const lunches=[];
  for(const [day,state] of [...problem.states].sort(([a],[b])=>a-b)) {
    const dayRows=assigned.filter(row=>row.dayOfWeek===day);
    const rowsBySlot=new Map(problem.slots.map(slot=>[slot.id,dayRows.filter(row=>row.slotId===slot.id)]));
    for(const [ownerSlotId,availability] of [...state.availability].sort(([a],[b])=>compare(a,b))) {
      if(availability.status!=='working')continue;
      const incumbent=problem.incumbencyByDaySlot.get(`${day}\0${ownerSlotId}`);
      const capacityOwner=incumbent?.kind==='CONTRACTOR_CAPACITY';
      if(!incumbent?.personId && !capacityOwner)continue;
      const serviceDate=weekdayDate(problem.serviceDate,day);
      if (availability.breakChoice === 'NONE') {
        if (!capacityOwner || availability.lunch !== null) fail('no_break_requires_typed_nonemployee_capacity');
        continue; // Explicit manager no-break is not a fabricated lunch loan.
      }
      if(!availability.lunch) {
        lunches.push({serviceDate,dayOfWeek:day,normalOwnerSlotId:ownerSlotId,normalOwnerPersonId:incumbent.personId,
          loanId:digest({policy:POLICY,input:problem.inputDigest,serviceDate,ownerSlotId,missingLunch:true}),window:null,
          status:'REVIEW_REQUIRED',reason:'scheduled_lunch_missing',helperSlotIds:[],responsibilities:[],notificationIntents:[]});
        continue;
      }
      const lunch=windowOf(availability.lunch);
      const base={serviceDate,dayOfWeek:day,normalOwnerSlotId:ownerSlotId,normalOwnerPersonId:incumbent.personId,
        ...(capacityOwner?{normalOwnerCapacityId:incumbent.capacityId}:{}),
        window:{start:lunch.start,end:lunch.end},loanId:digest({policy:POLICY,input:problem.inputDigest,serviceDate,ownerSlotId,start:lunch.start,end:lunch.end})};
      if(!contains(windowOf(availability.shift),lunch)) {
        lunches.push({...base,status:'REVIEW_REQUIRED',reason:'scheduled_lunch_outside_shift',responsibilities:[]});continue;
      }
      const areas=lunchAreas(rowsBySlot.get(ownerSlotId)||[],byWork,lunch);
      const contexts=new Map(),costRows=areas.map(area=>({areaId:area.areaId,costs:Object.create(null)})),evidence=new Map();
      for(const slot of problem.slots) {
        if(slot.id===ownerSlotId)continue;
        const context=problem.availabilityByDaySlot.get(`${day}\0${slot.id}`);
        const person=problem.incumbencyByDaySlot.get(`${day}\0${slot.id}`);
        if((!person?.personId && person?.kind!=='CONTRACTOR_CAPACITY') || !availableForLunch(context,lunch))continue;
        let anchors=normalAnchors(rowsBySlot.get(slot.id)||[],byWork,lunch);
        // A full-hour policy can name an available helper without current
        // area custody. Its accepted route anchor still supplies a real base.
        if(!anchors.length && fullHourLoans
          && id(context.availability.acceptedRouteAnchorLocationId)
          && typeof context.availability.acceptedRouteProvenance==='string'
          && context.availability.acceptedRouteProvenance.trim())
          anchors=[context.availability.acceptedRouteAnchorLocationId];
        if(!anchors.length)continue;
        const helperContext={...context,person};contexts.set(slot.id,helperContext);
        for(let i=0;i<areas.length;i++) {
          const seat=fullHourRosterCurrent&&retainedLunchSeats instanceof Map&&retainedLunchSeats.get(`${day}\0${ownerSlotId}`);
          const retained=seat&&seat.covererSlotId===slot.id&&seat.window.start===lunch.start&&seat.window.end===lunch.end;
          const proximity=costForArea(areas[i],slot.id,helperContext,anchors,problem.edges,
            {authority:onCallAuthority,dayOfWeek:day,normalOwnerSlotId:capacityOwner&&retained?seat.slotId:ownerSlotId,datedLunch:retained?seat.datedLunch:null,window:{start:lunch.start,end:lunch.end},
              sourceNamedCovererSlotId:fullHourRosterCurrent?fullHourLoans?.get(`${day}\0${ownerSlotId}`)?.areas.get('HERPETARIUM'):null});
          if(proximity){costRows[i].costs[slot.id]=proximity.cost;evidence.set(`${areas[i].areaId}\0${slot.id}`,proximity.evidence);}
        }
      }
      const partition=fullHourLoans
        ?fullHourPartition(fullHourRosterCurrent?fullHourLoans.get(`${day}\0${ownerSlotId}`):null,areas,costRows,contexts,lunch)
        :partitionLunchAreas(costRows,[...contexts.keys()]);
      const responsibilities=(partition.assignments||[]).map(item=>{
        const area=areas.find(area=>area.areaId===item.areaId),person=contexts.get(item.covererSlotId).person;
        return {responsibilityId:digest({loanId:base.loanId,areaId:area.areaId,covererSlotId:item.covererSlotId}),
          areaId:area.areaId,covererSlotId:item.covererSlotId,covererPersonId:person.personId,
          ...(person.kind==='CONTRACTOR_CAPACITY'?{covererCapacityId:person.capacityId}:{}),
          normalOwnerSlotId:ownerSlotId,normalOwnerPersonId:incumbent.personId,
          ...(capacityOwner?{normalOwnerCapacityId:incumbent.capacityId}:{}),
          coveragePurpose:'lunch_coverage',proximityEvidence:evidence.get(`${area.areaId}\0${item.covererSlotId}`),
          checkDeadlinePolicy:'inherit_existing_90_minute_deadline',createsDeepClean:false,
          segments:area.entries.map(entry=>({planWorkId:entry.row.planWorkId,workId:entry.row.workId,
            serviceMode:entry.work.serviceMode,
            ...(fullHourLoans?{normalWindow:{start:minuteTime(entry.start),end:minuteTime(entry.end)}}:{}),
            window:fullHourLoans?{start:lunch.start,end:lunch.end}:{start:minuteTime(entry.start),end:minuteTime(entry.end)},
            includedLocations:clone(entry.work.includedLocations)}))};
      });
      lunches.push({...base,status:partition.status,reason:partition.reason||null,
        helperSlotIds:partition.helperSlotIds,fallback:partition.fallback||null,totalDistance:partition.totalDistance??null,
        responsibilities,notificationIntents:partition.helperSlotIds.filter(slot=>contexts.get(slot)?.person?.personId).map(slot=>({covererSlotId:slot,
          startKey:digest({loanId:base.loanId,slot,event:'start'}),endKey:digest({loanId:base.loanId,slot,event:'end'}),
          startTime:lunch.start,endTime:lunch.end,deliveryState:'NOT_ENQUEUED'}))});
    }
  }
  if(fullHourLoans){
    const byLocation=new Map(),conflicts=new Set();
    for(const loan of lunches)for(const responsibility of loan.responsibilities||[])for(const segment of responsibility.segments)
      for(const location of segment.includedLocations){
        const key=`${loan.serviceDate}\0${location.locationId}`,prior=byLocation.get(key)||[];
        const item={loan,recipient:responsibility.covererSlotId,window:windowOf(segment.window)};
        for(const other of prior)if(other.recipient!==item.recipient&&overlap(other.window,item.window)){
          conflicts.add(other.loan);conflicts.add(loan);
        }
        prior.push(item);byLocation.set(key,prior);
      }
    for(const loan of conflicts)Object.assign(loan,{status:'REVIEW_REQUIRED',reason:'full_hour_lunch_conflicting_area',
      helperSlotIds:[],responsibilities:[],notificationIntents:[]});
  }
  return {schema:LUNCH_COVERAGE_SCHEMA,policy:fullHourLoans?FULL_HOUR_LUNCH_POLICY_SCHEMA:POLICY,publicationAuthority:'NOT_PUBLISHED',
    status:lunches.some(lunch=>lunch.status==='REVIEW_REQUIRED')?'REVIEW_REQUIRED':'PLANNED',
    sourceInputDigest:problem.inputDigest,weekStart:problem.serviceDate,lunches};
}


// Serialization helper only; it grants no verification or publication authority.
export { digest as lunchCoverageContentDigest };
