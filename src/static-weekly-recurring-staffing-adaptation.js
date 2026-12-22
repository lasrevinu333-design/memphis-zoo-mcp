import { deriveFixedStaticWeeklyOwnershipWitness } from './static-weekly-fixed-ownership.js';
import { createApprovedPendingStaffingWeekInput } from './static-weekly-staffing-preview.js';
import { canonicalJson, contentDigest, assertServiceDate, serviceDateWeekday, selectEffectiveWeeklyVersion } from "./static-weekly-schedule-model.js";
import { postgresJsonbContentDigest } from "./static-weekly-schedule-compiler.js";
import { normalizeStaticWeeklyAuthority, prepareStaticWeeklySchedulingProblem, remainingStaticWeeklyMilliseconds,
  buildStaticWeeklySchedulingModel, weekdayDate, canonicalAuthorityInput } from "./static-weekly-schedule-program.js";
import { deriveLunchCoverageFromPreparedProblem } from './static-weekly-lunch-derivation.js';
import { deriveApprovedMappedShiftEndCoverage, deriveApprovedDatedMappedShiftEndCoverage } from "./static-weekly-shift-end-derivation.js";
import { assertNormalOwnerEligibility, validateOwnerEligibilityConfig } from "./static-weekly-owner-eligibility.js";

const sorted=input=>[...input].sort();
const byWork=(a,b)=>a.workId<b.workId?-1:a.workId>b.workId?1:0;

// Explicit recurring-only adapter. The ordinary program still refuses a
// historical origin masquerading as the current baseline owner. For this
// separately verified mapping, local model eligibility uses the selected
// current owning position; original-origin DATA is restored before serialization.
// No caller flag/options are passed to the ordinary program, and no source is
// modified. SQL must independently admit the typed parent references.
export function prepareApprovedRecurringMappedProblem(context,deadline=null){
 const canonical=input=>canonicalAuthorityInput(input.version,input.slots,[],input.proximity,input.serviceDate);
 const derived=deriveApprovedMappedShiftEndCoverage(context,postgresJsonbContentDigest,canonical);
 const effective=derived.effectiveInput,wire=structuredClone(effective);
 delete wire.version.shiftEndContinuityPolicy;delete wire.version.shiftEndDerivationApplied;
 const originals=new Map(effective.version.assignments.map(r=>[`${r.dayOfWeek}:${r.workId}`,r]));
 for(const row of wire.version.assignments)row.originSlotId=row.ownerSlotId;
 wire.versions=[wire.version];delete wire.version;
 const problem=prepareStaticWeeklySchedulingProblem(wire,deadline);
 if(problem.error)throw Object.assign(new Error('static_template_approved_mapping_model_invalid'),{code:'static_template_approved_mapping_model_invalid'});
 for(const item of problem.work)item.originSlotId=originals.get(item.key).originSlotId;
 problem.version=effective.version;
 problem.baselineCanonicalInput=canonical(context.mappedSource);
 problem.derivedBaselineCanonicalInput=effective;problem.canonicalInput=effective;
 problem.shiftEndDerivation=derived.receipt;
 problem.baselineInputDigest=postgresJsonbContentDigest(problem.baselineCanonicalInput);
 problem.inputDigest=postgresJsonbContentDigest(effective);
 problem.weeklyVersionDigest=postgresJsonbContentDigest(canonicalAuthorityInput(context.mappedSource.version,context.mappedSource.slots,[],[]));
 return problem;
}

// Pending-command DATA composition. There is no ordinary compiler receipt,
// signing/approval flag, SQL invocation or public candidate capability here.
export function prepareApprovedPendingStaffingWeekProjection({command,managerId,actor,weekStart,source,bases,deadline=null}){
 const refuse=code=>{throw Object.assign(new Error(code),{code});},tick=()=>{if(deadline!==null)remainingStaticWeeklyMilliseconds(deadline);},
  clone=structuredClone,pg=postgresJsonbContentDigest;
 tick();
 const relation=createApprovedPendingStaffingWeekInput({command,managerId,weekStart,source}),before=canonicalJson({relation,bases}),
  dates=relation.scopeDates,parts=[];
 if(!actor||actor.managerId!==managerId||typeof actor.managerName!=='string'||!actor.managerName.trim()
  ||!Array.isArray(bases)||bases.length!==dates.length)refuse('staffing_approved_pending_basis_invalid');
 let generation=null,config=null,catalog=null,inputs=null;
 for(let index=0;index<dates.length;index++){
  tick();const date=dates[index],basis=bases[index],view=relation.dayViews[index].source;
  if(basis?.schema!=='custodial.approved-static-template-basis.v1'||basis.publicationId!==source.publication_id
   ||basis.serviceDate!==date||basis.kind!=='DATED_ABSENCE'||basis.authorityRevision!==command.expected_revision
   ||!Number.isSafeInteger(basis.generation)||basis.generation<0||!Array.isArray(basis.templates)||basis.templates.length<1||basis.templates.length>4
   ||!Array.isArray(basis.admittedBindings)||basis.admittedBindings.length!==basis.templates.length
   ||!Array.isArray(basis.templateCatalogEntries)||basis.templateCatalogEntries.length!==basis.templates.length
   ||new Set(basis.templateCatalogEntries.map(e=>e?.templateId)).size!==basis.templates.length
   ||basis.templateCatalogEntries.some((e,i)=>!e||Object.keys(e).sort().join(',')!=='entryDigest,templateId'
    ||e.templateId!==basis.templates[i]?.templateId||e.templateId!==basis.admittedBindings[i]?.templateId||!/^[a-f0-9]{64}$/.test(e.entryDigest||''))
   ||basis.templateCatalogDigest!==pg(basis.templateCatalogEntries)
   ||basis.templateInputsDigest!==pg({templates:basis.templates,admittedBindings:basis.admittedBindings,ownerConfig:basis.ownerConfig})
   ||canonicalJson(basis.currentSource)!==canonicalJson({...clone(source.compiler_input),serviceDate:date,exceptions:clone(source.exceptions)}))
   refuse('staffing_approved_pending_basis_invalid');
  if(index===0){generation=basis.generation;config=clone(basis.ownerConfig);catalog=basis.templateCatalogDigest;inputs=basis.templateInputsDigest;}
  else if(generation!==basis.generation||catalog!==basis.templateCatalogDigest||inputs!==basis.templateInputsDigest||canonicalJson(config)!==canonicalJson(basis.ownerConfig))
   refuse('staffing_approved_pending_basis_changed');
  const wire=clone(view);wire.serviceDate=weekStart;wire.versions=[wire.version];delete wire.version;
  const target=prepareStaticWeeklySchedulingProblem(wire,deadline);
  if(target.error)refuse('staffing_approved_pending_day_source_invalid');
  const day=serviceDateWeekday(date),absent=new Set(target.states.get(day).fullDayAbsenceSlotIds),
   people=target.slots.map(s=>target.incumbencyByDaySlot.get(day+'\0'+s.id)).filter(p=>p?.personId&&p.kind!=='CONTRACTOR_CAPACITY'
    &&!target.version.namedAbsentSlotIds?.includes(p.slotId)&&!absent.has(p.slotId)&&target.availabilityByDaySlot.has(day+'\0'+p.slotId)),
   choices=basis.templates.filter(t=>t.staffingCount===people.length);
  if(choices.length!==1)refuse('static_template_missing_approved_pattern');
  // A disjoint, explicitly proposed DAY VIEW. The complete original accepted
  // source and original semantic remain in the outer pending relation.
  const selected=prepareApprovedStaticTemplateProjection({templates:basis.templates,admittedBindings:basis.admittedBindings,
   currentSource:view,currentOwnerConfig:basis.ownerConfig,selection:{schema:'custodial.static-template-selection.v1',kind:'DATED_ABSENCE',
    templateId:choices[0].templateId,serviceDate:date,availablePersonIds:people.map(p=>p.personId)},deadline});
  if(!selected.datedAbsence)refuse('staffing_approved_pending_partition_missing');
  parts.push({serviceDate:date,projection:selected.datedAbsence.projection});
 }
 tick();
 const first=parts[0].projection,chosen=new Map(parts.map(p=>[p.serviceDate,p.projection])),
  forDate=date=>chosen.get(date)||first,weekDates=Array.from({length:7},(_,n)=>new Date(Date.parse(weekStart+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)),
  rows=weekDates.flatMap(date=>clone(forDate(date).assignments.filter(r=>r.service_date===date))),
  availability=weekDates.flatMap(date=>clone(forDate(date).authority.projectionAvailability.filter(r=>r.serviceDate===date)))
   .sort((a,b)=>a.dayOfWeek-b.dayOfWeek||a.slotId.localeCompare(b.slotId));
 if(new Set(rows.map(r=>r.plan_work_id)).size!==rows.length||!rows.length||rows.some(r=>!weekDates.includes(r.service_date)))
  refuse('staffing_approved_pending_partition_overlap');
 // Each unchanged day must be the SAME original in every independently
 // prepared view, not whichever component happened to finish last.
 for(const date of weekDates.filter(d=>!chosen.has(d)))for(const part of parts)
  if(canonicalJson(part.projection.assignments.filter(r=>r.service_date===date))!==canonicalJson(first.assignments.filter(r=>r.service_date===date)))
   refuse('staffing_approved_pending_unchanged_day_changed');
 const effective=clone(first.authority.overlayCompilerInput);
 effective.exceptions=clone(relation.pendingSource.exceptions);
 effective.version.assignments=weekDates.flatMap(date=>clone(forDate(date).authority.overlayCompilerInput.version.assignments
  .filter(r=>r.dayOfWeek===serviceDateWeekday(date)))).sort((a,b)=>a.dayOfWeek-b.dayOfWeek||a.workId.localeCompare(b.workId));
 const modelWire=clone(effective),originals=new Map(effective.version.assignments.map(r=>[r.dayOfWeek+':'+r.workId,r]));
 delete modelWire.version.shiftEndContinuityPolicy;delete modelWire.version.shiftEndDerivationApplied;
 for(const row of modelWire.version.assignments)row.originSlotId=row.ownerSlotId;
 modelWire.versions=[modelWire.version];delete modelWire.version;
 const problem=prepareStaticWeeklySchedulingProblem(modelWire,deadline);
 if(problem.error)refuse('staffing_approved_pending_merged_source_invalid');
 for(const work of problem.work){const original=originals.get(work.key);if(!original)refuse('staffing_approved_pending_work_missing');work.originSlotId=original.originSlotId;}
 problem.version=effective.version;problem.baselineCanonicalInput=clone(first.authority.compilerInput);
 problem.derivedBaselineCanonicalInput={...clone(effective),exceptions:[]};problem.canonicalInput=effective;
 problem.inputDigest=pg(effective);problem.baselineInputDigest=pg(problem.baselineCanonicalInput);
 const model=buildStaticWeeklySchedulingModel(problem,[],{name:'approved_pending_fixed_feasibility',family:'approved_pending_fixed_feasibility',terms:[]},deadline);
 if(model.error||model.general.size||model.priorBindings.length)refuse('staffing_approved_pending_merged_model_invalid');
 const values=new Map([...model.binary].map(name=>[name,0])),byKey=new Map(rows.map(r=>[r.plan_work_id,r])),assignments=[];
 for(const work of problem.work){
  tick();const row=byKey.get(work.key),variable=row&&model.x.get(work.key+'\0'+row.owner_slot_id);
  if(!row)refuse('staffing_approved_pending_row_missing');
  if(row.status==='assigned'){
   const person=problem.incumbencyByDaySlot.get(work.dayOfWeek+'\0'+row.owner_slot_id);
   if(!variable||!person?.personId||person.personId!==row.owner_person_id)refuse('staffing_approved_pending_person_changed');values.set(variable,1);
  }else if(row.status==='open'&&work.required===false&&work.coverageClass==='permitted_open')values.set(model.uncovered.get(work.key),1);
  else refuse('staffing_approved_pending_owner_ineligible');
  assignments.push({planWorkId:work.key,workId:work.workId,dayOfWeek:work.dayOfWeek,serviceDate:weekdayDate(weekStart,work.dayOfWeek),
   locationId:work.locationId,slotId:row.owner_slot_id,personId:row.owner_person_id,status:row.status.toUpperCase(),window:clone(work.window),
   serviceMode:work.serviceMode,serviceEffortMinutes:work.effort.minutes,includedLocations:clone(work.includedLocations)});
 }
 if(rows.length!==assignments.length)refuse('staffing_approved_pending_unknown_row');
 for(const group of model.routeGroups){values.set(group.base,1);
  const middle=group.nodes.filter(n=>!['start','end'].includes(n.kind)&&values.get(n.active)===1)
   .sort((a,b)=>a.startMinute-b.startMinute||a.endMinute-b.endMinute||a.id.localeCompare(b.id)),
   path=[group.nodes.find(n=>n.kind==='start'),...middle,group.nodes.find(n=>n.kind==='end')];
  for(let i=1;i<path.length;i++){const arcs=group.arcs.filter(a=>a.from===path[i-1]&&a.to===path[i]);
   if(arcs.length!==1)refuse('staffing_approved_pending_route_invalid');values.set(arcs[0].name,1);}
 }
 for(const constraint of model.modelBasis.constraints.rows){tick();
  if(!Number.isSafeInteger(constraint.value)||constraint.terms.some(([n,v])=>!Number.isSafeInteger(n)||!values.has(v)))refuse('staffing_approved_pending_nonexact_model');
  const actual=constraint.terms.reduce((n,[c,v])=>n+BigInt(c)*BigInt(values.get(v)),0n),bound=BigInt(constraint.value);
  if(!(constraint.relation==='='?actual===bound:constraint.relation==='<='?actual<=bound:constraint.relation==='>='&&actual>=bound))
   refuse('staffing_approved_pending_hard_constraint');
 }
 const lunch=deriveLunchCoverageFromPreparedProblem(problem,assignments);
 if(lunch.status!=='PLANNED')refuse('staffing_approved_pending_lunch_unresolved');
 const applied=clone(problem.applied),authority={schema:'custodial.approved-static-pending-staffing-authority.v1',effectiveDate:weekStart,
  compilerInput:clone(first.authority.compilerInput),overlayCompilerInput:effective,inputDigest:problem.inputDigest,
   projectionAvailability:availability,solverInvoked:false,optimized:false},authorityDigest=pg(authority),
  document={schema:'memphis-zoo.static-weekly-lunch-authority-document.v1',persistence_authority:'NOT_PERSISTED',verification_status:'VERIFIED',
   week_start:weekStart,base_authority_digest:authorityDigest,base_replay_digest:null,source_input_digest:problem.inputDigest,candidate_digest:contentDigest(lunch),
   loans:lunch.lunches.map(l=>({loan_id:l.loanId,service_date:l.serviceDate,day_of_week:l.dayOfWeek,normal_owner_slot_id:l.normalOwnerSlotId,
    normal_owner_person_id:l.normalOwnerPersonId,coverage_start:l.window?.start??null,coverage_end:l.window?.end??null,status:l.status,
    reason:l.reason??null,helper_slot_ids:l.helperSlotIds||[],fallback:l.fallback??null,total_distance_minutes:l.totalDistance??null})),
   responsibilities:lunch.lunches.flatMap(l=>l.responsibilities.map(r=>({responsibility_id:r.responsibilityId,loan_id:l.loanId,service_date:l.serviceDate,
    day_of_week:l.dayOfWeek,normal_owner_slot_id:r.normalOwnerSlotId,normal_owner_person_id:r.normalOwnerPersonId,coverer_slot_id:r.covererSlotId,
    coverer_person_id:r.covererPersonId,coverage_purpose:r.coveragePurpose,coverage_start:l.window.start,coverage_end:l.window.end,
    check_deadline_policy:r.checkDeadlinePolicy,creates_deep_clean:r.createsDeepClean,proximity_evidence:r.proximityEvidence||[],segments:r.segments||[]}))),
   notification_intents:lunch.lunches.flatMap(l=>l.notificationIntents.flatMap(r=>['start','end'].map(event=>({
    notification_key:event==='start'?r.startKey:r.endKey,loan_id:l.loanId,service_date:l.serviceDate,event,scheduled_time:event==='start'?r.startTime:r.endTime,
    coverer_slot_id:r.covererSlotId,delivery_state:r.deliveryState}))))};
 document.semantic_snapshot={schema:'memphis-zoo.static-weekly-lunch-semantic-snapshot.v1',loans_digest:pg(document.loans),
  responsibilities_digest:pg(document.responsibilities),notification_intents_digest:pg(document.notification_intents)};
 const replayDigest=pg({projectionAssignments:rows,lunchDocument:Object.fromEntries(Object.entries(document)
  .filter(([key])=>!['base_authority_digest','base_replay_digest','document_identity'].includes(key)))});
 document.base_replay_digest=replayDigest;document.document_identity=pg(document);
 const envelope={adapter:{schema:'custodial.approved-static-pending-staffing-adapter.v1',version:'approved-static-pending-staffing-v1'},service_date:weekStart,
  week_start:weekStart,week_end:weekDates[6],authority,receipt:{schema:'custodial.approved-static-pending-feasibility.v1',
   hardConstraintCount:model.modelBasis.constraints.count,hardConstraintDigest:model.modelBasis.constraints.digest,solverInvoked:false,optimized:false},
  authority_digest:authorityDigest,replay_digest:replayDigest,compiler_version:'approved-static-pending-staffing-v1',
  objective:{contract:'FIXED_APPROVED_PENDING_STAFFING_NOT_OPTIMALITY'},metrics:{hardConstraints:model.modelBasis.constraints.count,violations:0},
  applied_exceptions:applied,assignments:rows,semantic_snapshot:{schema:'custodial.approved-static-pending-staffing-projection-snapshot.v1',
   originalCommand:clone(relation.originalCommand),originalSource:clone(relation.originalSource),scopeDates:clone(dates),weekStart,
   generation,templateCatalogDigest:catalog,templateInputsDigest:inputs,partitions:parts}};
 envelope.database_projection_identity=pg(envelope);
 const set=applied.map((r,i)=>({...r,index:i})).sort((a,b)=>a.serviceDate.localeCompare(b.serviceDate)||a.index-b.index).map(({index,...r})=>r);
 if(canonicalJson({relation,bases})!==before)refuse('staffing_approved_pending_source_changed');tick();
 return {publicationId:source.publication_id,serviceDate:weekStart,exceptionSetDigest:pg(set),compilerVersion:envelope.compiler_version,
  objective:clone(envelope.objective),metrics:clone(envelope.metrics),replayDigest,envelope,expectedRevision:command.expected_revision,
  actorManagerId:managerId,actorManagerName:actor.managerName,idempotencyKey:'staffing:'+command.operation_id+':'+weekStart,lunchDocument:document};
}

function approvedDatedWeekStart(serviceDate){
  const date=assertServiceDate(serviceDate),week=new Date(`${date}T00:00:00Z`);
  week.setUTCDate(week.getUTCDate()-((serviceDateWeekday(date)+6)%7));
  return assertServiceDate(week.toISOString().slice(0,10));
}

// Fixed-pattern mapping is a DIFFERENT contract from the historical optimizer.
// The admittedBindings argument belongs to the authenticated source boundary,
// never to a manager command. This helper produces no publication/solver seal.
// In particular, an APPROVED string on a workbook/config is not admission.
export function mapApprovedStaticTemplateCandidate({ templates, admittedBindings,
  currentSource, currentOwnerConfig, selection, deadline = null }) {
  const refuse = code => Object.assign(new Error(code), { code });
  const require = (value, code) => { if (!value) throw refuse(code); };
  const tick = () => { if (deadline !== null) remainingStaticWeeklyMilliseconds(deadline); };
  const problemFor = input => {
    const wire = structuredClone(input);
    if(selection.kind==='DATED_ABSENCE')wire.serviceDate=approvedDatedWeekStart(selection.serviceDate);
    if (wire.version && !wire.versions) { wire.versions = [wire.version]; delete wire.version; }
    return prepareStaticWeeklySchedulingProblem(wire, deadline);
  };
  tick();
  require(selection?.schema === 'custodial.static-template-selection.v1', 'static_template_selection_invalid');
  require(['INITIAL_BASELINE', 'RECURRING_STAFFING', 'DATED_ABSENCE'].includes(selection.kind), 'static_template_selection_kind_invalid');
  const date = assertServiceDate(selection.serviceDate);
  require(currentSource?.serviceDate === date, 'static_template_target_date_mismatch');
  const target = problemFor(currentSource);
  if(selection.kind==='DATED_ABSENCE'&&target.error)throw refuse('static_template_dated_week_source_unavailable');
  require(!target.error, 'static_template_target_authority_invalid');
  const day = serviceDateWeekday(date);
  const scopeDays = selection.kind === 'DATED_ABSENCE' ? [day] : [0,1,2,3,4,5,6];
  const operationRoster=selection.kind==='DATED_ABSENCE'
    ?target.slots.map(slot=>target.incumbencyByDaySlot.get(`${day}\u0000${slot.id}`)):target.roster;
  const ordinary = operationRoster.filter(p => p.personId && p.kind !== 'CONTRACTOR_CAPACITY'
    && !target.slots.find(s=>s.id===p.slotId)?.contractorCapacity);
  require(new Set(ordinary.map(p => p.personId)).size === ordinary.length, 'static_template_duplicate_person');
  // Weekly employment selects a weekly pattern, preserving ordinary days off.
  // A changed DATED operation instead uses the independently effective working
  // capacity for that date, including hours/partial availability, not a count
  // obtained merely by subtracting explicit absence commands.
  const fullAbsences = new Set(target.states.get(day).fullDayAbsenceSlotIds);
  const available = ordinary.filter(p => !target.version.namedAbsentSlotIds?.includes(p.slotId)
    && (selection.kind !== 'DATED_ABSENCE' || (!fullAbsences.has(p.slotId)
      && target.availabilityByDaySlot.has(`${day}\u0000${p.slotId}`))));
  require(Array.isArray(selection.availablePersonIds)
    && new Set(selection.availablePersonIds).size === selection.availablePersonIds.length
    && canonicalJson(sorted(selection.availablePersonIds)) === canonicalJson(sorted(available.map(p => p.personId))),
  'static_template_available_people_mismatch');
  const count = available.length;
  const choices = (templates || []).filter(t => t.templateId === selection.templateId && t.staffingCount === count);
  require(choices.length === 1, 'static_template_missing_approved_pattern');
  const template = choices[0], digest = contentDigest(template.source);
  const admissions = (admittedBindings || []).filter(b => b.schema === 'custodial.approved-static-template-binding.v1'
    && b.templateId === template.templateId && b.staffingCount === count && b.sourceDigest === digest
    && b.patternAuthority === 'OWNER_APPROVED_OPERATIONAL_PATTERN'
    && typeof b.artifactSha256 === 'string' && /^[a-f0-9]{64}$/.test(b.artifactSha256));
  require(admissions.length === 1, 'static_template_not_independently_admitted');
  const binding = admissions[0];
  require(binding.ownerConfigDigest === contentDigest(currentOwnerConfig), 'static_template_owner_config_not_bound');
  validateOwnerEligibilityConfig(currentOwnerConfig);
  require(Array.isArray(template.source.exceptions) && template.source.exceptions.length === 0,
    'static_template_dated_overlay_not_pattern');
  const approvedInput = structuredClone(template.source);
  approvedInput.serviceDate = date;
  const approved = problemFor(approvedInput);
  require(!approved.error, 'static_template_approved_authority_invalid');
  const sourceVersion = approvedInput.version || approvedInput.versions?.find(v => v.id === approved.version.id);
  const currentVersion = currentSource.version || currentSource.versions?.find(v => v.id === target.version.id);
  require(sourceVersion && currentVersion, 'static_template_version_missing');
  // Approved positions are not historical people. A historical vacancy does
  // not revoke its fixed role geometry, and filling a role never resurrects
  // the person carried in an old packet. Bind the role list independently.
  const patternSlots = sorted(template.roleSlotIds || []);
  require(patternSlots.length === count && new Set(patternSlots).size === count
    && binding.roleSlotIdsDigest === contentDigest(patternSlots)
    && patternSlots.every(id => approved.slots.some(s => s.id === id && !s.contractorCapacity)),
    'static_template_approved_role_binding_invalid');
  const actualById = new Map(available.map(p => [p.slotId, p]));
  require(available.every(p => scopeDays.every(d => target.incumbencyByDaySlot.get(`${d}\u0000${p.slotId}`)?.personId === p.personId)),
    'static_template_scope_incumbency_changed');
  const templateRows = sourceVersion.assignments.filter(r => scopeDays.includes(r.dayOfWeek));
  require(templateRows.every(r => patternSlots.includes(r.ownerSlotId)), 'static_template_nonemployee_owner');
  require(new Set(templateRows.map(r => `${r.dayOfWeek}:${r.workId}`)).size === templateRows.length,
    'static_template_duplicate_work');
  // Compare the independently effective physical responsibility domain before
  // replacing any current row. Slot/group/work IDs are not this domain: an
  // approved six pattern can group the same split nine-person members. Member
  // multiplicity, total effort and every required coverage/eligibility fact
  // remain exact. A new current event/task cannot disappear into a stale plan.
  function coverageDomain(problem) {
    const groups = new Map();
    const datedClosing=selection.kind==='DATED_ABSENCE'&&problem.baselineCanonicalInput.version.shiftEndContinuityPolicy;
    if(datedClosing&&problem.applied.some(e=>e.serviceDate===date
      &&!['pto','daily_absence','partial_absence','shift_override','lunch'].includes(e.type)))
      throw refuse('static_template_dated_closing_work_overlay_unsupported');
    // Closing segments depend on actual current staff. Compare immutable
    // physical PARENTS here; the typed DATED producer and SQL independently
    // derive the selected segments. Otherwise an actual staff change falsely
    // looks like a change to the approved physical duty domain.
    const domainRows=datedClosing?problem.baselineCanonicalInput.version.assignments:problem.work;
    for (const row of domainRows.filter(r => scopeDays.includes(r.dayOfWeek))) {
      const phase = row.window.end === '09:45' ? 'morning'
        : row.window.start === '09:45' ? 'equalized' : {start:row.window.start,end:row.window.end};
      const declared = problem.states.get(row.dayOfWeek).work.find(r => r.workId === row.workId);
      const key = canonicalJson({day:row.dayOfWeek,family:row.locationCodeSnapshot,phase,
        mode:row.serviceMode ?? null,schedulingMode:row.schedulingMode ?? null,required:datedClosing?row.required!==false:row.sourceRequired,
        priority:declared?.priority ?? row.priority,qualifications:row.requiredQualifications,restrictions:row.restrictions,
        restrictedSlotIds:row.restrictedSlotIds || [],coveragePolicy:row.coveragePolicy ?? null,
        coverageOrder:row.coveragePolicyOrder ?? null,
        // DATED availability changes internal coverage custody, not the
        // original physical duty domain. Eligibility still uses the actual
        // accepted absence state below and the selected-day typed derivation.
        custodialCoverageMode:selection.kind==='DATED_ABSENCE'?null:row.custodialCoverageMode ?? null});
      if (!groups.has(key)) groups.set(key,{facts:key,members:[],effort:0});
      const group = groups.get(key);
      group.members.push(...(row.includedLocations?.length ? row.includedLocations :
        [{locationId:row.locationId,locationNameSnapshot:row.locationNameSnapshot}]).map(m => canonicalJson(m)));
      require(Number.isSafeInteger(row.serviceEffortMinutes) && Number.isSafeInteger(group.effort + row.serviceEffortMinutes),
        'static_template_physical_effort_invalid');
      group.effort += row.serviceEffortMinutes;
    }
    return [...groups.values()].map(g=>({...g,members:sorted(g.members)})).sort((a,b)=>a.facts<b.facts?-1:a.facts>b.facts?1:0);
  }
  const coverage = coverageDomain(approved);
  require(canonicalJson(coverage) === canonicalJson(coverageDomain(target)), 'static_template_current_coverage_incompatible');
  // These constraints refer to slot identities outside the work rows. They
  // cannot silently survive an arbitrary role substitution. Until the typed
  // projection seam can rebind their provenance, only identical policies fit.
  require(canonicalJson(sourceVersion.shiftEndContinuityPolicy ?? null)
    === canonicalJson(currentVersion.shiftEndContinuityPolicy ?? null), 'static_template_policy_incompatible');
  require(canonicalJson(approvedInput.proximity) === canonicalJson(currentSource.proximity),
    'static_template_directed_geography_incompatible');
  const compatibilityInput = structuredClone(currentSource);
  const compatibilityVersion = compatibilityInput.version || compatibilityInput.versions.find(v => v.id === target.version.id);
  compatibilityVersion.assignments = [...currentVersion.assignments.filter(r => !scopeDays.includes(r.dayOfWeek)), ...templateRows];
  // Old role IDs on the new roster are not the recurring mapped problem.
  // INITIAL/DATED keep the original compatibility proof; recurring separately
  // validates both originals above, each actual candidate below, and the full
  // newly mapped derivation/model/lunch before returning any document.
  const compatibility = selection.kind==='RECURRING_STAFFING'?null:problemFor(compatibilityInput);
  if(selection.kind!=='RECURRING_STAFFING')require(!compatibility.error, 'static_template_compatibility_authority_invalid');
  const roleProfile = a => ({shift:a.shift ?? null,lunch:a.lunch ?? null,
    blockedWindows:a.blockedWindows || [],maxServiceEffortMinutes:a.maxServiceEffortMinutes ?? a.maxLoadPoints ?? null,
    maxDutyMinutes:a.maxDutyMinutes ?? a.max_duty_minutes ?? null,
    acceptedRoute:a.acceptedRoute ?? null,
    startLocationId:a.acceptedRouteStartLocationId ?? a.acceptedRouteAnchorLocationId ?? a.routeAnchorLocationId ?? null,
    acceptedRouteStops:a.acceptedRouteStops ?? null});
  const capacitySame = (roleAvailability, current) => {
    if(!roleAvailability||!current||current.capacity.error)return false;
    let availability=current.availability;
    if(selection.kind==='DATED_ABSENCE'&&target.baselineCanonicalInput.version.shiftEndContinuityPolicy){
      const base=target.baselineCanonicalInput.version.slotAvailability.find(a=>a.slotId===current.slot.id&&a.dayOfWeek===day);
      if(!base)return false;
      // Role suitability uses the immutable blocked-window profile. Accepted
      // partial intervals are handled by the real selected-day helper and
      // final hard model, never erased from Source/serialized availability.
      availability={...availability,blockedWindows:base.blockedWindows||[]};
    }
    const role=roleProfile(roleAvailability),actual=roleProfile(availability);
    if(selection.kind==='DATED_ABSENCE'&&target.baselineCanonicalInput.version.shiftEndContinuityPolicy
      &&target.canonicalInput.exceptions.some(e=>e.type==='partial_absence'&&e.serviceDate===date&&e.payload?.slotId===current.slot.id)){
      // An actual partial-day Source may declare smaller current budgets.
      // Equality to the old pattern is not a feasibility proof. The current
      // hard model remains mandatory; an unresolved interval exits BEFORE it.
      delete role.maxServiceEffortMinutes;delete role.maxDutyMinutes;
      delete actual.maxServiceEffortMinutes;delete actual.maxDutyMinutes;
    }
    return canonicalJson(role)===canonicalJson(actual);
  };
  const candidates = new Map();
  for (const role of patternSlots) {
    tick();
    const rows = templateRows.filter(r => r.ownerSlotId === role);
    const compatible = [];
    for (const actual of available) {
      let fits = true;
      const configOwner = Object.entries(currentOwnerConfig.slots).find(([,s]) => s.slotId === actual.slotId);
      require(configOwner && configOwner[1].personId === actual.personId && configOwner[1].vacancy !== true,
        'static_template_current_person_config_mismatch');
      for (const row of rows) {
        try { assertNormalOwnerEligibility({ key: configOwner[0], ...configOwner[1] }, row.locationCodeSnapshot,row.dayOfWeek,row.coveragePurpose); }
        catch { fits = false; break; }
        const roleAvailability = approved.states.get(row.dayOfWeek).availability.get(role);
        const actualContext = target.availabilityByDaySlot.get(`${row.dayOfWeek}\u0000${actual.slotId}`);
        // Equal approved duty/route/lunch capacity makes the fixed pattern's
        // load/travel proof transferable, not a points-to-minutes invention.
        // The candidate universe freshly applies the actual restrictions,
        // qualifications, current locks and dated overlays for every row.
        const mappedRecurringFits=()=>{
          const a=actualContext?.availability;
          if(!a||actualContext.capacity.error||a.status!=='working'||row.window.start<a.shift.start||row.window.end>a.shift.end
            ||(row.window.start==='09:45'&&row.window.end!==a.shift.end)
            ||(row.manualLock&&actual.slotId!==row.ownerSlotId)
            ||!(row.requiredQualifications||[]).every(q=>a.qualifications.includes(q))
            ||(row.restrictedSlotIds||[]).includes(actual.slotId)
            ||(row.includedLocations?.length?row.includedLocations:[{locationId:row.locationId}]).some(l=>a.restrictions.includes(l.locationId)))return false;
          if(row.schedulingMode!=='flexible_coverage_ownership'
            &&[a.lunch,...(a.blockedWindows||[])].filter(Boolean).some(w=>w.start<row.window.end&&w.end>row.window.start))return false;
          return true;
        };
        if (selection.kind==='RECURRING_STAFFING' ? !mappedRecurringFits() :
          (!capacitySame(roleAvailability, actualContext)
          || !compatibility.candidates.some(c => c.item.key === `${row.dayOfWeek}:${row.workId}` && c.slot.id === actual.slotId))) {
          fits = false; break;
        }
      }
      if (fits) compatible.push(actual.slotId);
    }
    compatible.sort((a,b) => Number(b === role) - Number(a === role) || (a < b ? -1 : a > b ? 1 : 0));
    candidates.set(role, compatible);
  }
  // At most nine approved employee roles. Exact bounded matching, with same
  // slot first; no geography/objective regeneration and no solver fallback.
  require(count >= 6 && count <= 9, 'static_template_missing_approved_pattern');
  const mapping = new Map(), used = new Set();
  function match(index) {
    tick();
    if (index === patternSlots.length) return true;
    const role = patternSlots[index];
    for (const actual of candidates.get(role)) {
      if (used.has(actual)) continue;
      used.add(actual); mapping.set(role, actual);
      if (match(index + 1)) return true;
      used.delete(actual); mapping.delete(role);
    }
    return false;
  }
  require(match(0), 'static_template_no_compatible_person_slot_mapping');
  const mappedRows = templateRows.map(row => ({ ...structuredClone(row), ownerSlotId: mapping.get(row.ownerSlotId) }));
  const sourceRows = currentVersion.assignments;
  const unaffected = sourceRows.filter(r => !scopeDays.includes(r.dayOfWeek));
  const unchanged = canonicalJson(mappedRows) === canonicalJson(sourceRows.filter(r => scopeDays.includes(r.dayOfWeek)));
  // A mapped candidate is not an optimized compiler result or a publication.
  // Unchanged source is returned exactly (including array order/absent fields).
  const candidateSource = structuredClone(currentSource);
  if (!unchanged) {
    const candidateVersion = candidateSource.version || candidateSource.versions.find(v => v.id === target.version.id);
    const first = sourceRows.findIndex(r => scopeDays.includes(r.dayOfWeek));
    const before = first < 0 ? unaffected.length : sourceRows.slice(0,first).length;
    candidateVersion.assignments = [...unaffected.slice(0,before), ...mappedRows, ...unaffected.slice(before)];
  }
  const body = { schema: 'custodial.approved-static-template-mapping.v1',
    contract: 'FIXED_APPROVED_GEOMETRY_COMPATIBILITY_NOT_GLOBAL_OPTIMALITY',
    templateId: template.templateId, templateDigest: digest, admissionDigest: contentDigest(binding),
    currentSourceDigest: contentDigest(currentSource),
    // The selected people are an already validated unordered set. PostgreSQL
    // JSONB may reorder ownerConfig object keys; that must not invalidate the
    // same independently approved geometry when read back for confirmation.
    selectionDigest: contentDigest({...selection,availablePersonIds:sorted(selection.availablePersonIds)}),
    physicalCoverageDigest: contentDigest(coverage),
    staffingCount: count, scopeDays, serviceDate: date,
    slotMapping: patternSlots.map(patternSlotId => ({ patternSlotId, actualSlotId: mapping.get(patternSlotId),
      actualPersonId: actualById.get(mapping.get(patternSlotId)).personId })),
    mappedRowsDigest: contentDigest(mappedRows), unaffectedRowsDigest: contentDigest(unaffected),
    candidateDigest: contentDigest(candidateSource), unchanged,
    admitted: false, published: false, solverInvoked: false,
    publicationStatus: 'TYPED_STATIC_FEASIBILITY_INTEGRATION_REQUIRED',
    patternPublicationStatus: binding.patternPublicationStatus || 'NOT_ASSERTED' };
  return { candidateSource, mappedRows, receipt: { ...body, digest: contentDigest(body) } };
}

// Distinct STATIC feasibility, not a forged optimized solver certificate.
// Both invocations below reconstruct their own source, candidate universe,
// complete hard model, fixed witness and lunch plan. No prepared graph escapes.
export function prepareApprovedStaticTemplateProjection(args) {
  const fail = code => { throw Object.assign(new Error(code), {code}); };
  const tick = () => { if (args.deadline != null) remainingStaticWeeklyMilliseconds(args.deadline); };
  function derive() {
    tick();
    const mapping = mapApprovedStaticTemplateCandidate(args);
    // The shared document has a complete Monday week and no dated overlays.
    // Preserve the original effective range in compilerInput; selecting a new
    // week is not permission to rewrite approved source or adopt older people.
    if(args.selection.kind==='RECURRING_STAFFING'
      && (serviceDateWeekday(mapping.receipt.serviceDate)!==1
        || !Array.isArray(args.currentSource.exceptions) || args.currentSource.exceptions.length))
      fail('static_template_recurring_must_be_ordinary_monday');
    const wire = structuredClone(mapping.candidateSource);
    if(args.selection.kind==='DATED_ABSENCE'){
      // Mapping keeps its ORIGINAL operation date. The stored projection is
      // the complete civil Monday week, never Tuesday plus the next Monday.
      wire.serviceDate=approvedDatedWeekStart(mapping.receipt.serviceDate);
    }
    if (wire.version && !wire.versions) {wire.versions=[wire.version];delete wire.version;}
    const selectedVersion=mapping.candidateSource.version||mapping.candidateSource.versions?.[0];
    const needsApprovedMappedDerivation=args.selection.kind==='RECURRING_STAFFING'&&selectedVersion?.shiftEndContinuityPolicy
      &&mapping.receipt.slotMapping.some(m=>m.patternSlotId!==m.actualSlotId);
    let problem,datedClosing=null;
    if(needsApprovedMappedDerivation){
      const template=args.templates.find(t=>t.templateId===mapping.receipt.templateId);
      const originalSource=structuredClone(template.source),currentSource=structuredClone(args.currentSource),mappedSource=structuredClone(mapping.candidateSource);
      for(const input of [originalSource,currentSource,mappedSource])if(!input.version){input.version=input.versions[0];delete input.versions;}
      const originalRows=new Map(originalSource.version.assignments.map(r=>[`${r.dayOfWeek}:${r.workId}`,r]));
      const parentMappings=selectedVersion.assignments.map(r=>{
        const original=originalRows.get(`${r.dayOfWeek}:${r.workId}`),m=mapping.receipt.slotMapping.find(m=>m.patternSlotId===original?.ownerSlotId);
        if(!original||!m)fail('static_template_approved_parent_mapping_missing');
        return {dayOfWeek:r.dayOfWeek,parentWorkId:r.workId,patternSlotId:original.ownerSlotId,actualSlotId:r.ownerSlotId,actualPersonId:m.actualPersonId};
      });
      problem=prepareApprovedRecurringMappedProblem({originalSource,currentSource,mappedSource,ownerConfig:args.currentOwnerConfig,parentMappings},args.deadline);
    }else if(args.selection.kind==='DATED_ABSENCE'&&wire.versions?.[0]?.shiftEndContinuityPolicy){
      const originalWire=structuredClone(args.currentSource);
      originalWire.serviceDate=wire.serviceDate;
      if(originalWire.version){originalWire.versions=[originalWire.version];delete originalWire.version;}
      const original=prepareStaticWeeklySchedulingProblem(originalWire,args.deadline);
      if(original.error)fail('static_template_dated_original_authority_invalid');
      // EXACT seven-field typed producer ABI: canonical PRE-derivation Source,
      // never the already-derived version from original.canonicalInput.
      const pre=normalizeStaticWeeklyAuthority(original.baselineCanonicalInput.version,original.baselineCanonicalInput.slots,
        original.canonicalInput.exceptions,original.baselineCanonicalInput.proximity,original.serviceDate);
      const template=args.templates.find(t=>t.templateId===mapping.receipt.templateId),rawTemplate=template?.source;
      if(!rawTemplate)fail('static_template_dated_template_missing');
      const approved=normalizeStaticWeeklyAuthority(rawTemplate.version||rawTemplate.versions?.[0],rawTemplate.slots,[],rawTemplate.proximity,rawTemplate.serviceDate);
      const mapped=normalizeStaticWeeklyAuthority(wire.versions[0],wire.slots,wire.exceptions,wire.proximity,wire.serviceDate),
        day=serviceDateWeekday(mapping.receipt.serviceDate),parents=mapped.version.assignments.filter(r=>r.dayOfWeek===day),
        originalParents=new Map(approved.version.assignments.filter(r=>r.dayOfWeek===day).map(r=>[r.workId,r]));
      const refs=parents.map(r=>{
        const p=originalParents.get(r.workId),m=mapping.receipt.slotMapping.find(m=>m.patternSlotId===p?.ownerSlotId);
        if(!p||!m)fail('static_template_dated_parent_mapping_missing');
        return {dayOfWeek:day,parentWorkId:r.workId,patternSlotId:p.ownerSlotId,actualSlotId:r.ownerSlotId,actualPersonId:m.actualPersonId};
      });
      const selected=deriveApprovedDatedMappedShiftEndCoverage({originalWeekSource:pre,currentWeekSource:pre,
        approvedTemplateSource:approved,operationDate:mapping.receipt.serviceDate,mappedParents:parents,parentMappings:refs,
        ownerConfig:args.currentOwnerConfig},postgresJsonbContentDigest);
      if(selected?.schema==='custodial.approved-dated-mapped-shift-end-unresolved.v1'){
        const error=Object.assign(new Error('static_template_dated_coverage_unresolved'),{code:'static_template_dated_coverage_unresolved'});
        // Exact frozen producer DATA. Main alone binds owned request/current
        // manager/revision and selects safe UI fields; no refs are invented.
        Object.defineProperty(error,'unresolved',{value:selected,writable:false,configurable:false,enumerable:false});
        throw error;
      }
      if(selected?.schema!=='custodial.approved-dated-mapped-shift-end-derivation.v1')fail('static_template_dated_closing_result_invalid');
      // Retain the ORIGINAL normal-program six-day derivation. The selected
      // helper's effectiveInput deliberately retains six RAW days, not these
      // actual original projection days. Never substitute its whole week.
      const effective=structuredClone(original.derivedBaselineCanonicalInput);
      effective.version.assignments=effective.version.assignments.flatMap((r,i,rows)=>r.dayOfWeek===day
        ?(i===rows.findIndex(p=>p.dayOfWeek===day)?structuredClone(selected.selectedAssignments):[]):[r]);
      effective.exceptions=structuredClone(original.canonicalInput.exceptions);
      const modelWire=structuredClone(effective),exact=new Map(effective.version.assignments.map(r=>[`${r.dayOfWeek}:${r.workId}`,r]));
      delete modelWire.version.shiftEndContinuityPolicy;delete modelWire.version.shiftEndDerivationApplied;
      // Private model construction only, identical separation to the approved
      // mapped ordinary adapter. Historical origins are restored before any
      // DATA serialization; neither temporary wire nor prepared graph escapes.
      for(const r of modelWire.version.assignments)r.originSlotId=r.ownerSlotId;
      modelWire.versions=[modelWire.version];delete modelWire.version;
      problem=prepareStaticWeeklySchedulingProblem(modelWire,args.deadline);
      if(problem.error)fail('static_template_dated_closing_model_invalid');
      for(const item of problem.work)item.originSlotId=exact.get(item.key).originSlotId;
      problem.version=effective.version;
      problem.baselineCanonicalInput={...structuredClone(mapped),exceptions:[]};
      problem.derivedBaselineCanonicalInput={...structuredClone(effective),exceptions:[]};
      problem.canonicalInput=effective;
      problem.baselineInputDigest=postgresJsonbContentDigest(problem.baselineCanonicalInput);
      problem.inputDigest=postgresJsonbContentDigest(effective);
      datedClosing={schema:'custodial.approved-static-dated-closing.v1',selected,
        mappedInput:mapped,originalReceipt:original.shiftEndDerivation,originalDerivedInput:original.derivedBaselineCanonicalInput};
      problem.shiftEndDerivation=datedClosing;
    }else problem=prepareStaticWeeklySchedulingProblem(wire,args.deadline);
    if(args.selection.kind==='DATED_ABSENCE'){
      if(problem.error)fail('static_template_dated_week_source_unavailable');
      const weeklyVersion=problem.baselineCanonicalInput.version,weekEnd=weekdayDate(problem.serviceDate,0);
      if(serviceDateWeekday(weeklyVersion.effectiveStart)!==1
        ||(weeklyVersion.effectiveEnd!=null&&weeklyVersion.effectiveEnd<=weekEnd))
        fail('static_template_dated_week_publication_unavailable');
    }
    if(problem.error)fail('static_template_feasibility_source_invalid');
    const version=mapping.candidateSource.version||mapping.candidateSource.versions.find(v=>v.id===problem.version.id),
      rowOwners=new Map((datedClosing?problem.version.assignments:version.assignments).map(row=>[`${row.dayOfWeek}:${row.workId}`,row.ownerSlotId])),
      {assignments,model,values}=deriveFixedStaticWeeklyOwnershipWitness(problem,{rowOwners,deadline:args.deadline??null});
    const lunch=deriveLunchCoverageFromPreparedProblem(problem,assignments);
    if(lunch.status!=='PLANNED')fail('static_template_lunch_coverage_incompatible');
    const byWork=new Map(problem.work.map(work=>[work.key,work]));
    const projectionAssignments=assignments.map(row=>{
      const work=byWork.get(row.planWorkId),baseline=problem.incumbencyByDaySlot.get(`${row.dayOfWeek}\u0000${work.originSlotId}`);
      return {plan_work_id:row.planWorkId,work_id:row.workId,day_of_week:row.dayOfWeek,service_date:row.serviceDate,
        status:row.status.toLowerCase(),reason_code:row.status==='OPEN'?'permitted_open':null,
        owner_slot_id:row.slotId,owner_person_id:row.personId,
        owner_digest:postgresJsonbContentDigest({planWorkId:row.planWorkId,slotId:row.slotId,personId:row.personId,serviceDate:row.serviceDate}),
        exact_owner_identity:postgresJsonbContentDigest({plan_work_id:row.planWorkId,service_date:row.serviceDate,
          optimized_owner_slot_id:row.slotId,optimized_owner_person_id:row.personId,
          baseline_owner_slot_id:work.originSlotId||null,baseline_owner_person_id:baseline?.personId||null}),
        baseline_owner_slot_id:work.originSlotId||null,baseline_owner_person_id:baseline?.personId||null,
        baseline_owner_name:baseline?.displayName||null,original_actor_person_id:baseline?.personId||null,
        original_actor_name:baseline?.displayName||null,
        // Legacy relational names describe the selected effective owner. The
        // typed authority explicitly makes no optimization claim.
        optimized_owner_slot_id:row.slotId,optimized_owner_person_id:row.personId,
        work_snapshot:{workId:work.workId,dayOfWeek:work.dayOfWeek,originSlotId:work.originSlotId||null,
          locationId:work.locationId,locationCodeSnapshot:work.locationCodeSnapshot,
          locationNameSnapshot:work.locationNameSnapshot,serviceMode:work.serviceMode,
          includedLocations:structuredClone(work.includedLocations),window:{start:work.window.start,end:work.window.end},
          serviceEffortMinutes:work.effort.minutes,serviceEffortProvenance:work.effort.provenance,
          priority:work.priority,priorityProvenance:work.priorityProvenance??null,required:work.required,
          coveragePolicy:work.coveragePolicy??null,bestEffortCoverage:work.coverageClass==='best_effort',
          coveragePolicyOrder:work.coverageOrder,coveragePolicyProvenance:work.coveragePolicyProvenance??null,
          requiredQualifications:structuredClone(work.requiredQualifications),qualificationProvenance:work.qualificationProvenance,
          restrictions:structuredClone(work.restrictions),restrictionProvenance:work.restrictionProvenance,
          restrictedSlotIds:structuredClone(work.restrictedSlotIds||[]),manualLock:Boolean(work.manualLock),
          manualLockSlotId:work.manualLock||null,overlayWork:Boolean(work.overlayWork)},
        explanation:{contract:'fixed_approved_pattern',hardConstraints:'satisfied',reasons:row.status==='OPEN'?[{code:'permitted_open'}]:[]}};
    });
    const projectionAvailability=[...problem.states.entries()].flatMap(([dayOfWeek,state])=>
      [...state.availability.values()].map(availability=>{
        const incumbent=problem.incumbencyByDaySlot.get(`${dayOfWeek}\u0000${availability.slotId}`)||null;
        return {dayOfWeek,serviceDate:weekdayDate(problem.serviceDate,dayOfWeek),...structuredClone(availability),
          incumbentSlotId:incumbent?.slotId||null,incumbentSlotLabel:incumbent?.slotLabel||null,
          incumbentPersonId:incumbent?.personId||null,incumbentName:incumbent?.displayName||null,
          ...(incumbent?.kind==='CONTRACTOR_CAPACITY'?{ownerKind:incumbent.kind,capacityId:incumbent.capacityId}:{})};
      })).sort((a,b)=>a.dayOfWeek-b.dayOfWeek||(a.slotId<b.slotId?-1:a.slotId>b.slotId?1:0));
    const slotsById=new Map(problem.slots.map(slot=>[slot.id,slot]));
    // Ordinary staff relational rows retain the original 323 parent pattern.
    // Unowned historical contractor-capacity slots remain in the immutable
    // source, never become employees or loan coverers by normalization.
    const slotAvailability=projectionAvailability.filter(a=>!slotsById.get(a.slotId)?.contractorCapacity).map(a=>({
      slot_id:a.slotId,day_of_week:a.dayOfWeek,availability_state:a.status,
      shift_start:a.shift?.start??null,shift_end:a.shift?.end??null,
      lunch_start:a.lunch?.start??null,lunch_end:a.lunch?.end??null,
      capacity_units:a.productiveCapacityMinutes??null,max_load_points:a.maxServiceEffortMinutes??null,
      qualification_snapshot:structuredClone(a.qualifications||[]),qualification_provenance:{source:a.qualificationProvenance||null},
      restriction_snapshot:structuredClone(a.restrictions||[]),restriction_provenance:{source:a.restrictionProvenance||null},
      slot_label_snapshot:slotsById.get(a.slotId).label,
      incumbent_person_id_snapshot:a.incumbentPersonId,incumbent_name_snapshot:a.incumbentName}));
    const normalizedBaselineByWork=new Map(problem.baselineCanonicalInput.version.assignments.map(row=>[`${row.dayOfWeek}:${row.workId}`,row]));
    const baselineAssignments=version.assignments.map(row=>{
      const normalizedRow=normalizedBaselineByWork.get(`${row.dayOfWeek}:${row.workId}`);
      if(!normalizedRow)fail('static_template_baseline_work_invalid');
      const slot=slotsById.get(row.ownerSlotId),person=problem.incumbencyByDaySlot.get(`${row.dayOfWeek}\u0000${row.ownerSlotId}`);
      if(!slot||slot.contractorCapacity||!person?.personId)fail('static_template_baseline_owner_invalid');
      return {work_id:row.workId,day_of_week:row.dayOfWeek,status:'assigned',location_id:row.locationId,
        location_code_snapshot:row.locationCodeSnapshot,location_name_snapshot:row.locationNameSnapshot,
        coverage_start:row.window.start,coverage_end:row.window.end,owner_slot_id:row.ownerSlotId,
        owner_slot_label_snapshot:slot.label,owner_person_id_snapshot:person.personId,owner_name_snapshot:person.displayName,
        required_qualifications_snapshot:structuredClone(row.requiredQualifications||[]),restriction_snapshot:structuredClone(row.restrictions||[]),
        workload_points:row.serviceEffortMinutes,workload_provenance:{source:row.serviceEffortProvenance||null},
        manual_lock:Boolean(row.manualLock),payload_json:{plan_work_id:`${row.dayOfWeek}:${row.workId}`,status:'assigned',
          authority_facts:{stable_roster_slot_id:row.originSlotId||row.ownerSlotId,
            baseline_owner_slot_id:row.ownerSlotId,baseline_owner_person_id:person.personId,baseline_owner_name:person.displayName,
            original_actor_person_id:person.personId,original_actor_name:person.displayName,
            optimized_owner_slot_id:row.ownerSlotId,optimized_owner_person_id:person.personId,
            service_mode:normalizedRow.serviceMode,included_locations:structuredClone(normalizedRow.includedLocations)}}};
    });
    const staticAuthority={schema:'custodial.approved-static-authority.v1',effectiveDate:problem.serviceDate,
      compilerInput:problem.baselineCanonicalInput,overlayCompilerInput:problem.canonicalInput,
      inputDigest:problem.inputDigest,baselineInputDigest:problem.baselineInputDigest,
      derivedBaselineDigest:postgresJsonbContentDigest(problem.derivedBaselineCanonicalInput),
      shiftEndDerivation:problem.shiftEndDerivation,projectionAvailability,
      mapping:mapping.receipt,basisDigest:model.modelBasisDigest,witnessDigest:contentDigest([...values]),
      solverInvoked:false,optimized:false};
    const baseAuthorityDigest=postgresJsonbContentDigest(staticAuthority);
    const baseReplayDigest=postgresJsonbContentDigest({projectionAssignments,lunch});
    const loans=lunch.lunches.map(loan=>({loan_id:loan.loanId,service_date:loan.serviceDate,day_of_week:loan.dayOfWeek,
      normal_owner_slot_id:loan.normalOwnerSlotId,normal_owner_person_id:loan.normalOwnerPersonId,
      coverage_start:loan.window?.start??null,coverage_end:loan.window?.end??null,status:loan.status,
      reason:loan.reason??null,helper_slot_ids:loan.helperSlotIds||[],fallback:loan.fallback??null,total_distance_minutes:loan.totalDistance??null}));
    const responsibilities=lunch.lunches.flatMap(loan=>loan.responsibilities.map(r=>({responsibility_id:r.responsibilityId,
      loan_id:loan.loanId,service_date:loan.serviceDate,day_of_week:loan.dayOfWeek,
      normal_owner_slot_id:r.normalOwnerSlotId,normal_owner_person_id:r.normalOwnerPersonId,
      coverer_slot_id:r.covererSlotId,coverer_person_id:r.covererPersonId,coverage_purpose:r.coveragePurpose,
      coverage_start:loan.window.start,coverage_end:loan.window.end,check_deadline_policy:r.checkDeadlinePolicy,
      creates_deep_clean:r.createsDeepClean,proximity_evidence:r.proximityEvidence||[],segments:r.segments||[]})));
    const notificationIntents=lunch.lunches.flatMap(loan=>loan.notificationIntents.flatMap(r=>['start','end'].map(event=>({
      notification_key:event==='start'?r.startKey:r.endKey,loan_id:loan.loanId,service_date:loan.serviceDate,event,
      scheduled_time:event==='start'?r.startTime:r.endTime,coverer_slot_id:r.covererSlotId,delivery_state:r.deliveryState}))));
    const lunchDocument={schema:'memphis-zoo.static-weekly-lunch-authority-document.v1',persistence_authority:'NOT_PERSISTED',
      verification_status:'VERIFIED',week_start:lunch.weekStart,base_authority_digest:baseAuthorityDigest,
      base_replay_digest:baseReplayDigest,source_input_digest:problem.inputDigest,candidate_digest:contentDigest(lunch),
      loans,responsibilities,notification_intents:notificationIntents,
      semantic_snapshot:{schema:'memphis-zoo.static-weekly-lunch-semantic-snapshot.v1',loans_digest:postgresJsonbContentDigest(loans),
        responsibilities_digest:postgresJsonbContentDigest(responsibilities),notification_intents_digest:postgresJsonbContentDigest(notificationIntents)}};
    lunchDocument.document_identity=postgresJsonbContentDigest(lunchDocument);
    const body={schema:'custodial.approved-static-feasibility.v1',
      contract:'FIXED_APPROVED_PATTERN_COMPLETE_HARD_CONSTRAINTS_NOT_OPTIMALITY',
      mapping: mapping.receipt,sourceDigest:contentDigest(args.currentSource),
      currentSourceDigest:postgresJsonbContentDigest(args.currentSource),
      candidateSource:mapping.candidateSource,assignments,projectionAssignments,lunchDocument,baseAuthorityDigest,baseReplayDigest,
      compilerInput:problem.baselineCanonicalInput,overlayCompilerInput:problem.canonicalInput,
      baselineAssignments,slotAvailability,
      projectionAvailability,shiftEndDerivation:problem.shiftEndDerivation,
      derivedBaselineDigest:postgresJsonbContentDigest(problem.derivedBaselineCanonicalInput),
      baselineInputDigest:problem.baselineInputDigest,
      inputDigest:problem.inputDigest,basisDigest:model.modelBasisDigest,
      hardConstraintDigest:model.modelBasis.constraints.digest,
      hardConstraintCount:model.modelBasis.constraints.count,
      witnessDigest:contentDigest([...values]),lunch,
      solverInvoked:false,optimized:false,publicationAuthority:'NOT_PUBLISHED'};
    const feasibility={...body,digest:postgresJsonbContentDigest(body)};
    // Serialization DATA only. Both callers retain the same independently
    // derived hard witness, current people, fixed geometry and lunch plan;
    // normal SQL still owns current registry/revision/publication admission.
    function materialize(schema){
      const adapter={schema:'custodial.approved-static-baseline-adapter.v1',version:'approved-static-fixed-v1'};
      const receipt={schema:'custodial.approved-static-feasibility-receipt.v1',feasibilityDigest:feasibility.digest,
        hardConstraintCount:model.modelBasis.constraints.count,hardConstraintDigest:model.modelBasis.constraints.digest,
        independentDerivations:2,solverInvoked:false,optimized:false};
      const objective={contract:'FIXED_APPROVED_PATTERN_NOT_OPTIMALITY'};
      const document={adapter,authority:staticAuthority,receipt,objective,slot_availability:slotAvailability,assignments:baselineAssignments,
        objective_inputs:[{input_key:'approved_static_feasibility',input_value:receipt,
          provenance:{adapter_schema:adapter.schema,independently_verified:true}}],
        semantic_snapshot:{schema:'custodial.approved-static-recurring-snapshot.v1',recurring_source:problem.baselineCanonicalInput},
        validation:{status:'FEASIBLE',publication_authority:'FIXED_APPROVED',compiler_version:adapter.version,
          input_digest:problem.inputDigest,baseline_input_digest:problem.baselineInputDigest,
          authority_digest:baseAuthorityDigest,replay_digest:baseReplayDigest}};
      document.validation.database_document_identity=postgresJsonbContentDigest(document);
      const projection={adapter,service_date:problem.serviceDate,week_start:problem.serviceDate,
        week_end:new Date(Date.parse(problem.serviceDate+'T12:00:00Z')+6*86400000).toISOString().slice(0,10),authority:staticAuthority,receipt,
        authority_digest:baseAuthorityDigest,replay_digest:baseReplayDigest,compiler_version:adapter.version,
        objective,metrics:{hardConstraints:model.modelBasis.constraints.count,violations:0},applied_exceptions:[],
        assignments:projectionAssignments,semantic_snapshot:{schema:'custodial.approved-static-projection-snapshot.v1',
          sourceDigest:postgresJsonbContentDigest(args.currentSource),feasibilityDigest:feasibility.digest}};
      projection.database_projection_identity=postgresJsonbContentDigest(projection);
      return {schema,document,projection,objective,lunchDocument};
    }
    if(args.selection.kind==='INITIAL_BASELINE'){
      if(!mapping.receipt.unchanged || canonicalJson(mapping.candidateSource)!==canonicalJson(args.currentSource)
        || args.currentSource.exceptions.length || problem.baselineCanonicalInput.version.effectiveStart!==problem.serviceDate)
        fail('static_template_initial_baseline_must_be_exact');
      return {...feasibility,initialBaseline:materialize('custodial.approved-static-initial-baseline.v1')};
    }
    if(args.selection.kind==='RECURRING_STAFFING'){
      return {...feasibility,recurringStaffing:materialize('custodial.approved-static-recurring-staffing.v1')};
    }
    if(args.selection.kind==='DATED_ABSENCE'){
      // A dated replacement is NOT a recurring draft. Reconstruct the
      // ORIGINAL baseline and accepted overlays independently of the mapped
      // candidate, retaining their original publication/version identities.
      const originalWire=structuredClone(args.currentSource);
      if(originalWire.version&&!originalWire.versions){originalWire.versions=[originalWire.version];delete originalWire.version;}
      const operationVersion=selectEffectiveWeeklyVersion(originalWire.versions,mapping.receipt.serviceDate);
      originalWire.serviceDate=problem.serviceDate;
      const original=prepareStaticWeeklySchedulingProblem(originalWire,args.deadline);
      if(original.error)fail('static_template_dated_original_authority_invalid');
      const date=mapping.receipt.serviceDate,day=serviceDateWeekday(date),originalVersion=original.baselineCanonicalInput.version,
        weekStart=problem.serviceDate,weekEnd=weekdayDate(weekStart,0),
        publication=originalVersion.publicationId??originalVersion.publication_id;
      if(typeof publication!=='string'||!publication.trim()||publication!==publication.trim()
        ||typeof originalVersion.id!=='string'||!originalVersion.id.trim()
        ||(originalVersion.publicationId!=null&&originalVersion.publication_id!=null
          &&originalVersion.publicationId!==originalVersion.publication_id)
        ||version.id!==originalVersion.id||(version.publicationId??version.publication_id)!==publication
        ||operationVersion.id!==originalVersion.id||(operationVersion.publicationId??operationVersion.publication_id)!==publication
        ||canonicalJson(mapping.receipt.scopeDays)!==canonicalJson([day])
        ||canonicalJson(original.applied)!==canonicalJson(problem.applied))
        fail('static_template_dated_original_identity_mismatch');
      const applied=structuredClone(original.applied),inWeek=row=>row.service_date>=weekStart&&row.service_date<=weekEnd;
      if(!projectionAssignments.some(row=>row.service_date===date)||!projectionAssignments.every(inWeek)
        ||projectionAvailability.some(row=>row.serviceDate<weekStart||row.serviceDate>weekEnd)
        ||lunch.lunches.some(row=>row.serviceDate<weekStart||row.serviceDate>weekEnd))
        fail('static_template_dated_scope_invalid');
      const authority={...staticAuthority,
        // The immutable recurring baseline stays ORIGINAL. Only the typed
        // overlay candidate carries the approved mapping for this exact day.
        compilerInput:original.baselineCanonicalInput,
        originalCompilerInput:structuredClone(args.currentSource),
        originalWeekCompilerInput:original.canonicalInput,
        weekDerivation:{schema:'custodial.approved-static-dated-week-derivation.v1',operationDate:date,weekStart,weekEnd,
          originalSourceDigest:postgresJsonbContentDigest(args.currentSource),originalWeekInputDigest:original.inputDigest,
          mappedWeekInputDigest:problem.inputDigest},
        originalInputDigest:original.inputDigest,
        baselineInputDigest:original.baselineInputDigest,
        derivedBaselineDigest:postgresJsonbContentDigest(original.derivedBaselineCanonicalInput),
        mappedBaselineInputDigest:problem.baselineInputDigest,
        originalPublicationId:publication,originalVersionId:originalVersion.id,
        scopeDates:[date],scopeDays:[day],appliedExceptions:applied,
        projectionAvailability};
      const authorityDigest=postgresJsonbContentDigest(authority),
        replayDigest=postgresJsonbContentDigest({projectionAssignments,lunch}),
        adapter={schema:'custodial.approved-static-dated-adapter.v1',version:'approved-static-dated-v1'},
        receipt={schema:'custodial.approved-static-feasibility-receipt.v1',feasibilityDigest:feasibility.digest,
          hardConstraintCount:model.modelBasis.constraints.count,hardConstraintDigest:model.modelBasis.constraints.digest,
          independentDerivations:2,solverInvoked:false,optimized:false};
      const projection={adapter,service_date:weekStart,week_start:weekStart,week_end:weekEnd,authority,receipt,
        authority_digest:authorityDigest,replay_digest:replayDigest,compiler_version:adapter.version,
        objective:{contract:'FIXED_APPROVED_PATTERN_NOT_OPTIMALITY'},
        metrics:{hardConstraints:model.modelBasis.constraints.count,violations:0},applied_exceptions:applied,
        assignments:projectionAssignments,semantic_snapshot:{schema:'custodial.approved-static-dated-projection-snapshot.v1',
          sourcePublicationId:publication,sourceVersionId:originalVersion.id,serviceDate:date,weekStart,weekEnd,
          sourceDigest:postgresJsonbContentDigest(args.currentSource),feasibilityDigest:feasibility.digest,
          original_baseline_digest:original.baselineInputDigest,applied_exceptions_digest:postgresJsonbContentDigest(applied)}};
      projection.database_projection_identity=postgresJsonbContentDigest(projection);
      const datedLunch={...lunchDocument,base_authority_digest:authorityDigest,base_replay_digest:replayDigest};
      delete datedLunch.document_identity;
      datedLunch.document_identity=postgresJsonbContentDigest(datedLunch);
      return {...feasibility,datedAbsence:{schema:'custodial.approved-static-dated-absence.v1',
        sourcePublicationId:publication,sourceVersionId:originalVersion.id,serviceDate:date,
        scopeDates:[date],scopeDays:[day],projection,lunchDocument:datedLunch}};
    }
    return feasibility;
  }
  const original=derive(),independent=derive();
  if(canonicalJson(original)!==canonicalJson(independent))fail('static_template_independent_feasibility_changed');
  tick();return original;
}
