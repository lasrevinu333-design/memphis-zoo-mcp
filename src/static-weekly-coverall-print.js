import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {canonicalJson,isIsoServiceDate,normalizeWindow,snapshotContractorCapacity} from './static-weekly-schedule-model.js';
import {FULL_HOUR_LUNCH_POLICY_SCHEMA} from './static-weekly-lunch-policy.js';
import {suggestCoverAllAreaOrder} from './coverall-advisory-order.js';

const fail=code=>{throw Object.assign(new Error(code),{code});};
const list=value=>Array.isArray(value)?value:fail('coverall_print_array_required');
const text=value=>typeof value==='string'?value:'';
const clock=n=>`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
const hash=value=>createHash('sha256').update(value).digest('hex');
const window=value=>normalizeWindow(value,'accepted CoverAll print window');
// Routing-only duties have no physical cleaning members. Keep their continuity
// separate from physical-room ownership, including when IDs happen to coincide.
const coverageKeys=segment=>segment.serviceMode
 ?[`routing:${segment.serviceMode}:${segment.areaId}`]
 :segment.locations.map(location=>`physical:${location.id}`);

// Apply a persisted full-hour loan to each actual physical duty piece. A handoff
// may change its ordinary owner or area. A gap has no piece to reassign.
function applyFullHourPhysicalLoans(segments, rows, responsibilities, serviceDate) {
 const byLocation=new Map();
 const workById=new Map(rows.filter(row=>row.status==='assigned').map(row=>[row.plan_work_id,row]));
 for(const responsibility of responsibilities){
  if(responsibility.service_date!==serviceDate)continue;
  for(const entry of list(responsibility.segments)){
   if(entry.serviceMode!=='scan_tracked')continue;
   const span=window(entry.window),anchor=window(entry.normalWindow);
   const original=workById.get(entry.planWorkId);
   if(!original||original.owner_slot_id!==responsibility.normal_owner_slot_id||original.work_snapshot.serviceMode!=='scan_tracked')
    fail('coverall_print_invalid_lunch_anchor');
   const originalWindow=window(original.work_snapshot.window);
   if(!text(responsibility.coverer_slot_id)||anchor.startMinute!==Math.max(span.startMinute,originalWindow.startMinute)
    ||anchor.endMinute!==Math.min(span.endMinute,originalWindow.endMinute)
    ||canonicalJson(list(entry.includedLocations).map(room=>room.locationId).sort())
       !==canonicalJson(list(original.work_snapshot.includedLocations).map(room=>room.locationId).sort()))
    fail('coverall_print_invalid_lunch_anchor');
   const loan={...span,owner:responsibility.coverer_slot_id};
   for(const location of list(entry.includedLocations)){
    const id=text(location.locationId);
    if(!id)fail('coverall_print_incomplete_assignment');
    if(!byLocation.has(id))byLocation.set(id,[]);
    byLocation.get(id).push(loan);
   }
  }
 }
 return segments.flatMap(segment=>{
  if(segment.serviceMode)return [segment];
  const active=segment.locations.flatMap(room=>(byLocation.get(room.id)||[]).filter(loan=>
   loan.startMinute<segment.end&&segment.start<loan.endMinute));
  if(!active.length)return [segment];
  const edges=[...new Set([segment.start,segment.end,...active.flatMap(loan=>[
   Math.max(segment.start,loan.startMinute),Math.min(segment.end,loan.endMinute)])])].sort((a,b)=>a-b);
  const result=[];
  for(let i=1;i<edges.length;i++){
   const start=edges[i-1],end=edges[i],sections=new Map();
   for(const location of segment.locations){
    const owners=new Set((byLocation.get(location.id)||[]).filter(loan=>loan.startMinute<=start&&end<=loan.endMinute).map(loan=>loan.owner));
    if(owners.size>1)fail('coverall_print_overlapping_lunch_ownership');
    const owner=owners.size?[...owners][0]:segment.owner;
    const purpose=owners.size?'lunch_coverage':segment.purpose;
    const key=JSON.stringify([owner,purpose]);
    if(!sections.has(key))sections.set(key,{...segment,start,end,owner,purpose,locations:[]});
    sections.get(key).locations.push(location);
   }
   result.push(...sections.values());
  }
  return result;
 });
}

// The caller supplies the database-verified original actor, never a browser
// display name. A shared credential authenticates the cohort, not its claim.
export function coverAllIssuingManagerFromActor(actor){
 if(!text(actor?.manager_id).trim()||!text(actor?.manager_name).trim())fail('coverall_print_issuing_manager_required');
 const manager={managerId:actor.manager_id,managerName:actor.manager_name};
 if(actor.actor_kind==='CUSTODIAL_LEADERSHIP_COHORT'){
  if(actor.identity_assurance!=='SELF_ASSERTED_NAME'||actor.individual_identity_verified!==false
   ||!text(actor.claimed_account_id).trim()||!text(actor.claimed_name).trim())fail('coverall_print_issuing_manager_required');
  return {...manager,actorKind:actor.actor_kind,identityAssurance:actor.identity_assurance,
   individualIdentityVerified:false,claimedAccountId:actor.claimed_account_id,claimedName:actor.claimed_name};
 }
 return manager;
}
function managerContact(manager){
 if(!text(manager?.managerId).trim()||!text(manager?.managerName).trim())return null;
 if(manager.actorKind==='CUSTODIAL_LEADERSHIP_COHORT'){
  if(manager.identityAssurance!=='SELF_ASSERTED_NAME'||manager.individualIdentityVerified!==false
   ||!text(manager.claimedAccountId).trim()||!text(manager.claimedName).trim())fail('coverall_print_issuing_manager_required');
  return {name:manager.managerName.trim()+' (claimed name: '+manager.claimedName.trim()+')',
   role:'Issuing custodial manager',method:'IN_PERSON',authority:'AUTHENTICATED_COHORT_SELF_ASSERTED_NAME',
   managerId:manager.managerId,claimedAccountId:manager.claimedAccountId,claimedName:manager.claimedName.trim(),
   identityAssurance:'SELF_ASSERTED_NAME',individualIdentityVerified:false};
 }
 return {name:manager.managerName.trim(),role:'Issuing custodial manager',method:'IN_PERSON',
  authority:'AUTHENTICATED_NAMED_MANAGER',managerId:manager.managerId};
}

// Presentation only. All assignments, temporary loans and dated capacity come
// from one accepted projection read under the existing authority lock.
export function createCoverAllPrintDocument({snapshot,source,lunch,serviceDate,expectedRevision,projectionId,issuingManager=null}){
 const projection=snapshot?.latest_projection,publication=snapshot?.current_publication;
 if(!Number.isSafeInteger(expectedRevision)||snapshot?.authority_revision!==expectedRevision
  ||snapshot?.projection_status!=='current'||!projectionId||projection?.projection_id!==projectionId
  ||projection.publication_id!==publication?.publication_id||projection.version_id!==publication.version_id
  ||source?.publication_id!==publication.publication_id||source?.version_id!==publication.version_id
  ||lunch?.persistence_status!=='PERSISTED'||lunch.projection_id!==projectionId||lunch.service_date!==serviceDate
  ||!/^[0-9a-f]{64}$/.test(text(lunch.document_identity))
  ||!/^[0-9a-f]{64}$/.test(text(projection.replay_digest)))fail('coverall_print_accepted_revision_required');
 if(typeof serviceDate!=='string'||!isIsoServiceDate(serviceDate)||serviceDate<projection.week_start||serviceDate>projection.week_end)fail('coverall_print_date_outside_projection');
 const slots=list(source.compiler_input?.slots),exceptions=list(snapshot.exceptions);
 const contractorSlots=new Map(slots.filter(s=>s.contractorCapacity===true).map(s=>[s.id,s]));
 const selected=exceptions.filter(e=>e.type==='cover_all'&&e.serviceDate===serviceDate);
 if(!selected.length||selected.length>8)fail('coverall_print_no_bounded_manual_capacity');
 const contractors=selected.map(e=>{
  const id=e.payload?.availability?.slotId,slot=contractorSlots.get(id);
  if(!slot)fail('coverall_print_registered_capacity_required');
  if(slot.kind==='CONTRACTOR_CAPACITY')snapshotContractorCapacity(slot,serviceDate);
  if (e.payload.availability.breakChoice === 'NONE' && slot.kind !== 'CONTRACTOR_CAPACITY') fail('coverall_print_no_break_requires_typed_capacity');
  return {slotId:id,name:text(slot.label)||'CoverAll',shift:{...window(e.payload.availability.shift)},lunch:null,periods:[],...(e.payload.availability.breakChoice === 'NONE'?{breakChoice:'NONE'}:{})};
 });
 if(new Set(contractors.map(c=>c.slotId)).size!==contractors.length)fail('coverall_print_duplicate_capacity');
 const rows=list(projection.assignments).filter(r=>r.service_date===serviceDate);
 if(rows.length>2000)fail('coverall_print_assignment_limit');
 const baseSegments=[];
 for(const r of rows){
  if(r.status!=='assigned')continue;
  const capacity=contractorSlots.get(r.owner_slot_id);
  if(capacity?.kind==='CONTRACTOR_CAPACITY'&&(r.owner_kind!=='CONTRACTOR_CAPACITY'||r.capacity_id!==capacity.id||r.owner_person_id!==null))fail('coverall_print_nonemployee_identity_mismatch');
  const w=r.work_snapshot,locations=list(w?.includedLocations),span=window(w.window);
  const nonphysical=w.serviceMode==='reminder_only'||w.serviceMode==='response_only_no_clean';
  if(!text(r.plan_work_id)||!text(r.owner_slot_id)
   ||(nonphysical?(locations.length!==0||!text(w.locationId).trim()||!text(w.locationNameSnapshot||w.locationCodeSnapshot).trim())
    :(w.serviceMode!=='scan_tracked'||!locations.length)))fail('coverall_print_incomplete_assignment');
  const overrides=list(lunch.responsibilities).filter(x=>x.service_date===serviceDate&&x.normal_owner_slot_id===r.owner_slot_id)
   .flatMap(x=>list(x.segments).filter(s=>s.planWorkId===r.plan_work_id).map(s=>({span:window(s.window),owner:x.coverer_slot_id,loan:x.loan_id})));
  const boundaries=[...new Set([span.startMinute,span.endMinute,...overrides.flatMap(o=>[o.span.startMinute,o.span.endMinute])])].sort((a,b)=>a-b);
  for(let i=0;i<boundaries.length-1;i++){
   const a=boundaries[i],b=boundaries[i+1];if(a<span.startMinute||b>span.endMinute)continue;
   const loans=overrides.filter(o=>o.span.startMinute<=a&&o.span.endMinute>=b);
   if(loans.length>1)fail('coverall_print_overlapping_lunch_ownership');
   const owner=loans[0]?.owner||r.owner_slot_id;
   if(!text(owner))fail('coverall_print_missing_owner');
   baseSegments.push({owner,start:a,end:b,areaId:text(w.locationId),area:text(w.locationNameSnapshot)||text(w.locationCodeSnapshot),
    locations:locations.map(l=>({id:text(l.locationId),name:text(l.locationNameSnapshot)})),
    ...(nonphysical?{serviceMode:w.serviceMode}:{}),
    purpose:loans.length?'lunch_coverage':w.serviceMode==='reminder_only'?'reminder_only':'area_owner'});
  }
 }
 const segments=source.compiler_input?.version?.lunchCoveragePolicy?.schema===FULL_HOUR_LUNCH_POLICY_SCHEMA
  ?applyFullHourPhysicalLoans(baseSegments,rows,list(lunch.responsibilities),serviceDate):baseSegments;
 const globalSignature=minute=>canonicalJson(segments.filter(s=>s.start<=minute&&minute<s.end)
  .flatMap(s=>coverageKeys(s).map(key=>`${key}|${s.owner}|${s.purpose}`)).sort());
 const keep0945=globalSignature(584)!==globalSignature(585);
 const roster=list(snapshot.roster);
 const ownerName=id=>{
  const capacity=contractors.find(c=>c.slotId===id);if(capacity)return capacity.name;
  const slot=roster.find(s=>s.slot_id===id),inc=list(slot?.incumbencies||[]).find(p=>p.effective_start<=serviceDate&&(!p.effective_end||serviceDate<p.effective_end));
  return text(inc?.person_name)||text(slot?.slot_label)||id;
 };
 for(const c of contractors){
  const ownLunch=list(lunch.loans).filter(l=>l.normal_owner_slot_id===c.slotId&&l.service_date===serviceDate);
  if(ownLunch.length>1)fail('coverall_print_duplicate_lunch');
  if(c.breakChoice==='NONE'&&ownLunch.length)fail('coverall_print_no_break_conflicts_with_lunch');
  if(ownLunch.length)c.lunch={start:ownLunch[0].coverage_start,end:ownLunch[0].coverage_end};
  const own=segments.filter(s=>s.owner===c.slotId);
  if(own.some(s=>s.start<c.shift.startMinute||s.end>c.shift.endMinute))fail('coverall_print_work_outside_actual_shift');
  const times=[...new Set([c.shift.startMinute,c.shift.endMinute,...own.flatMap(s=>[s.start,s.end]),...(keep0945&&c.shift.startMinute<585&&585<c.shift.endMinute?[585]:[])])].sort((a,b)=>a-b);
  for(let i=0;i<times.length-1;i++){
   const start=times[i],end=times[i+1];
   const areas=own.filter(s=>s.start<=start&&end<=s.end).map(s=>({areaId:s.areaId,area:s.area,locations:s.locations,purpose:s.purpose,...(s.serviceMode?{serviceMode:s.serviceMode}:{})}));
   const unique=[...new Map(areas.map(a=>[canonicalJson(a),a])).values()].sort((a,b)=>canonicalJson(a).localeCompare(canonicalJson(b)));
   const prior=c.periods.at(-1);
   if(prior&&canonicalJson(prior.areas)===canonicalJson(unique)&&!(keep0945&&start===585))prior.end=clock(end);
   else c.periods.push({start:clock(start),end:clock(end),areas:unique});
  }
  const final=own.filter(s=>s.end===c.shift.endMinute);
  c.shiftEndHandoffs=final.map(s=>({area:s.area,locations:s.locations,...(s.serviceMode?{serviceMode:s.serviceMode}:{}),nextOwners:[...new Set(segments.filter(next=>next.owner!==c.slotId&&next.start<=c.shift.endMinute&&c.shift.endMinute<next.end&&coverageKeys(next).some(key=>coverageKeys(s).includes(key))).map(next=>ownerName(next.owner)))]}));
  const availability=selected.find(e=>e.payload.availability.slotId===c.slotId).payload.availability;
  for(const period of c.periods)Object.assign(period,suggestCoverAllAreaOrder({areas:period.areas,proximity:source.compiler_input.proximity,
   anchorLocationId:availability.acceptedRouteAnchorLocationId,anchorProvenance:availability.acceptedRouteProvenance}));
  c.shift={start:clock(c.shift.startMinute),end:clock(c.shift.endMinute)};
 }
 const document={schema:'custodial.coverall-accepted-print.v1',serviceDate,authorityRevision:expectedRevision,
  publicationId:publication.publication_id,projectionId,replayDigest:projection.replay_digest,lunchDocumentIdentity:lunch.document_identity,
  // September27 owner decision: Eric verifies the contractor's work himself.
  // This metadata does not invent a contractor account, phone or NFC workflow.
  show0945:keep0945,contractors,contractorCompletionRecorder:'ERIC_OPERLE_PERSONAL_VERIFICATION',
  guidanceVersion:'custodial.coverall-guidance.v1',
  managerContact:managerContact(issuingManager)};
 return {...document,documentDigest:hash(canonicalJson(document))};
}

const labels={
 en:{title:'CoverAll assignments',revision:'Accepted revision',date:'Service date',shift:'Shift',lunch:'Lunch',unpublished:'No contractor lunch is published; confirm with the manager.',empty:'No assigned areas in this period.',lunchCoverage:'Temporary lunch coverage',reminder:'Reminder-only work',response:'Response only; no scheduled cleaning.',end:'Shift-end coverage',none:'No later owner in this accepted schedule.',note:'Follow these accepted coverage times. Lunch relief does not add a full cleaning round.',page:'Page'},
 es:{title:'Asignaciones de CoverAll',revision:'Revisión aceptada',date:'Fecha de servicio',shift:'Turno',lunch:'Almuerzo',unpublished:'No hay almuerzo del contratista publicado; confirme con el encargado.',empty:'No hay áreas asignadas en este período.',lunchCoverage:'Cobertura temporal de almuerzo',reminder:'Trabajo de recordatorio',response:'Solo respuesta; sin limpieza programada.',end:'Cobertura al terminar el turno',none:'No hay responsable posterior en este horario aceptado.',note:'Siga estos horarios de cobertura. El relevo de almuerzo no añade una limpieza completa.',page:'Página'},
};

const instructions={
 en:['Check the condition, supplies, fixtures and trash at your assigned locations. Perform the full cleaning OR only the individual services actually needed; do not invent a cleaning service when only a check is needed.',
  'Follow the accepted time windows and temporary lunch coverage. Taking over lunch relief does not require an extra full cleaning round.',
  'Report problems, unsafe conditions, out-of-order fixtures and missing supplies directly to the issuing custodial manager. State the location and what you observed; ask for approved product or procedure guidance when needed.',
  'Contact the issuing custodial manager in person. This schedule does not publish personal phone numbers or require a contractor phone, app account, NFC scan or employee login.',
  'Eric Operle personally verifies CoverAll completion. Do not record contractor work as if it were performed by an employee.'],
 es:['Revise el estado, los suministros, las instalaciones y la basura en los lugares asignados. Haga la limpieza completa O solo los servicios individuales realmente necesarios; no invente un servicio de limpieza cuando solo haga falta una revisión.',
  'Respete los horarios aceptados y la cobertura temporal de almuerzo. El relevo de almuerzo no requiere otra ronda de limpieza completa.',
  'Informe directamente al encargado que emitió el horario sobre problemas, condiciones inseguras, instalaciones fuera de servicio y suministros faltantes. Indique el lugar y lo observado; pida instrucciones aprobadas sobre productos o procedimientos cuando sea necesario.',
  'Hable en persona con el encargado que emitió el horario. Este documento no publica teléfonos personales ni requiere teléfono de contratista, cuenta de aplicación, lectura NFC o inicio de sesión de empleado.',
  'Eric Operle verifica personalmente la finalización del trabajo de CoverAll. No registre el trabajo del contratista como si lo hubiera realizado un empleado.'],
};

function assertCurrentPrintDocument(document){
 if(document?.schema!=='custodial.coverall-accepted-print.v1')fail('coverall_print_document_required');
 const {documentDigest,...canonical}=document;
 if(documentDigest!==hash(canonicalJson(canonical)))fail('coverall_print_document_digest_mismatch');
 const contact=document.managerContact,cohort=contact?.authority==='AUTHENTICATED_COHORT_SELF_ASSERTED_NAME';
 if(cohort&&(contact.identityAssurance!=='SELF_ASSERTED_NAME'||contact.individualIdentityVerified!==false
  ||!text(contact.claimedAccountId).trim()||!text(contact.claimedName).trim()))fail('coverall_print_issuing_manager_required');
 if(document.guidanceVersion!=='custodial.coverall-guidance.v1'||(!cohort&&contact?.authority!=='AUTHENTICATED_NAMED_MANAGER')
  ||document.managerContact.method!=='IN_PERSON'||!text(document.managerContact.name).trim()||!text(document.managerContact.managerId).trim())fail('coverall_print_issuing_manager_required');
 if(Object.hasOwn(document,'eventBriefs')){
  if(!Array.isArray(document.eventBriefs)||!document.eventBriefs.length||document.eventBriefs.length>16)fail('coverall_print_event_brief_invalid');
  const {documentDigest:ignored,baseDocumentDigest,eventBriefs,...base}=document;
  if(baseDocumentDigest!==hash(canonicalJson(base)))fail('coverall_print_event_basis_invalid');
  const seen=new Set();
  for(const entry of eventBriefs){
   const key=String(entry?.capacitySlotId).toLowerCase()+'|'+String(entry?.eventId).toLowerCase();
   if(entry?.schema!=='custodial.coverall-event-brief-confirmed.v1'||entry.status!=='CONFIRMED_FOR_EXACT_PRINT'
    ||text(entry.managerId).toLowerCase()!==document.managerContact.managerId.toLowerCase()
    ||entry.printDocumentDigest!==baseDocumentDigest||!/^[0-9a-f]{64}$/.test(text(entry.candidateDigest))
    ||!document.contractors.some(c=>c.slotId.toLowerCase()===String(entry.capacitySlotId).toLowerCase())
    ||entry.brief?.eventId!==entry.eventId||entry.brief?.eventRevision!==entry.eventRevision
    ||entry.brief?.eventDate!==document.serviceDate||!Array.isArray(entry.brief?.matchedAreas)||seen.has(key))fail('coverall_print_event_brief_invalid');
   seen.add(key);
  }
 }
}

function contractorLines(document,c,language){
 const t=labels[language],out=[];
 const add=(text,size=10,strong=false,keepNext=strong?1:0)=>out.push({text,size,strong,keepNext});
 add('MEMPHIS ZOO',10,true);add(`${t.title} - ${c.name}`,19,true);
 add(`${t.date}: ${document.serviceDate} | ${t.revision}: ${document.authorityRevision}`,11,true);
 add(`${t.shift}: ${c.shift.start} - ${c.shift.end}`,12,true);
 add(`${t.lunch}: ${c.breakChoice==='NONE'?(language==='es'?'Sin descanso: elección explícita del encargado.':'No break: explicit manager choice.'):c.lunch?c.lunch.start+' - '+c.lunch.end:t.unpublished}`);
 add(`${language==='es'?'Encargado que emitió el horario':'Issuing custodial manager'}: ${document.managerContact.name}`,11,true);
 add(language==='es'?'Instrucciones y comunicación':'Instructions and reporting',12,true);
 for(const instruction of instructions[language])add(instruction);
 const selectedEvents=(document.eventBriefs||[]).filter(entry=>entry.capacitySlotId.toLowerCase()===c.slotId.toLowerCase());
 if(selectedEvents.length){
  add(language==='es'?'Eventos: notas autorizadas para este horario':'Events: notes approved for this handout',12,true);
  add(language==='es'
   ?'El encargado seleccionó estas notas. Los horarios del evento son informativos; no cambian sus áreas, horas de trabajo ni descansos. Las notas originales se conservan sin traducción automática.'
   :'The issuing manager selected these notes. Event times are information, not new assignments or changes to your shift or breaks. Original notes are preserved without automatic translation.');
  const codeLabels=language==='es'?{trash_boxes:'Cajas de basura',extra_cans:'Botes adicionales',restroom_checks:'Revisiones de baños'}
   :{trash_boxes:'Trash boxes',extra_cans:'Extra cans',restroom_checks:'Restroom checks'};
  for(const {brief} of selectedEvents){
   add(brief.eventName,11,true,2);
   add(`${brief.eventDate} | ${brief.startTime} - ${brief.endTime} | ${brief.displayLocation}`);
   if(brief.custodialNoteCodes.length)add(brief.custodialNoteCodes.map(code=>codeLabels[code]).join('; '));
   if(brief.custodialPublicNotes)add(brief.custodialPublicNotes);
   add(language==='es'?'Áreas y períodos ya aceptados:':'Already accepted areas and periods:');
   for(const area of brief.matchedAreas)add(`${area.group_name}: ${area.starts} - ${area.ends}${area.purpose==='lunch_coverage'?' ('+t.lunchCoverage+')':''}`);
  }
 }
 if(c.periods.some(p=>p.advisoryOrder?.status==='ADVISORY_VERIFIED_PROXIMITY'))add(language==='es'
  ?'El orden sugerido usa proximidad desde el inicio aceptado, no la posición actual. No son citas ni una ruta obligatoria; adapte la secuencia a las condiciones.'
  :'Suggested order uses proximity from the accepted starting area, not current position. It is not an appointment or mandatory route; adapt the sequence to conditions.');
 for(const period of c.periods){
  add(`${period.start} - ${period.end}`,13,true,period.areas.length?3:1);
  if(!period.areas.length)add(t.empty);
  else if(period.advisoryOrder?.status==='ADVISORY_VERIFIED_PROXIMITY')add(language==='es'?'Orden sugerido por proximidad:':'Suggested proximity order:');
  else add(language==='es'?'Orden no comprobado; confirme con el encargado.':'Order unproven; confirm with the manager.');
  for(const a of period.areas){add(a.area,11,true);if(a.locations.length)add(a.locations.map(l=>l.name).join('; '));if(a.purpose==='lunch_coverage')add(t.lunchCoverage);if(a.serviceMode==='response_only_no_clean')add(t.response);if(a.serviceMode==='reminder_only'||a.purpose==='reminder_only')add(t.reminder);}
 }
 add(`${t.end} - ${c.shift.end}`,13,true);
 for(const h of c.shiftEndHandoffs){add(`${h.area}: ${h.nextOwners.length?h.nextOwners.join(', '):t.none}`);if(h.serviceMode==='response_only_no_clean')add(t.response);if(h.serviceMode==='reminder_only')add(t.reminder);}
 return out;
}

export function createCoverAllCopyTexts(document){
 assertCurrentPrintDocument(document);
 const texts=['en','es'].map(language=>{
  const body=document.contractors.map(c=>contractorLines(document,c,language).map(line=>line.text).join('\n')).join('\n\n');
  return {language,documentDigest:document.documentDigest,text:`${body}\n\nProjection: ${document.projectionId}\n${document.documentDigest}`};
 });
 texts.push({language:'en-es',documentDigest:document.documentDigest,text:texts.map(entry=>entry.text).join('\n\n---\n\n')});
 return texts.map(entry=>({...entry,sha256:hash(entry.text)}));
}

const handoutGraphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'});
const printLineWidth=532;
let coverAllFontBytes;
function readCoverAllFallbackFont(){
 coverAllFontBytes??=readFile(new URL('./coverall-fonts/DroidSansFallbackFull.ttf',import.meta.url))
  .then(bytes=>{if(hash(bytes)!=='acb6440a713d880a13a21b468ba7cd43f5a2b2934972e51be791c880730777b8')fail('coverall_pdf_font_integrity');return bytes;});
 return coverAllFontBytes;
}
const supportsText=(charset,value)=>Array.from(value).every(char=>charset.has(char.codePointAt(0)));
const normalizePrintText=value=>String(value).normalize('NFC').replace(/\s+/gu,' ').trim();
const characterLabel=value=>'['+Array.from(value,char=>'U+'+char.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')).join(' ')+']';

function wrapHandoutLine(value,size,primary,extra){
 const lines=[];
 let line=[],width=0;
 const space=primary.font.widthOfTextAtSize(' ',size);
 const add=(font,text,partWidth)=>{line.push({font,text,width:partWidth});width+=partWidth;};
 const finish=()=>{if(line.length)lines.push(line);line=[];width=0;};
 for(const word of normalizePrintText(value).split(' ').filter(Boolean)){
  const parts=Array.from(handoutGraphemes.segment(word),({segment})=>{
   if(supportsText(primary.characters,segment))return [primary.font,segment];
   if(extra&&supportsText(extra.characters,segment))return [extra.font,segment];
   return [primary.font,characterLabel(segment)];
  }).flatMap(([font,text])=>font.widthOfTextAtSize(text,size)<=printLineWidth?[[font,text]]
    :Array.from(text,char=>[font,char]))
    .map(([font,text])=>[font,text,font.widthOfTextAtSize(text,size)]);
  const total=parts.reduce((sum,part)=>sum+part[2],0);
  if(width&&width+space+total>printLineWidth)finish();
  if(width)add(primary.font,' ',space);
  for(const part of parts){
   if(width&&width+part[2]>printLineWidth)finish();
   add(...part);
  }
 }
 finish();
 return lines;
}

export async function renderCoverAllPdfPair(document){
 assertCurrentPrintDocument(document);
 const {documentDigest}=document;
 const {PDFDocument,StandardFonts,rgb}=await import('pdf-lib');
 const files=[];
 for(const language of ['en','es','en-es']){
  const t=labels[language]||labels.en,pdf=await PDFDocument.create();
  pdf.setTitle(`${t.title} ${document.serviceDate}`);pdf.setLanguage(language);pdf.setSubject(`projection=${document.projectionId}; revision=${document.authorityRevision}; document=${documentDigest}`);
  const font=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  const normal={font,characters:new Set(font.getCharacterSet())},strong={font:bold,characters:new Set(bold.getCharacterSet())};
  const languages=language==='en-es'?['en','es']:[language];
  const sections=document.contractors.flatMap(contractor=>languages.map(locale=>contractorLines(document,contractor,locale)));
  let extra=null;
  if(sections.some(entries=>entries.some(entry=>!supportsText((entry.strong?strong:normal).characters,normalizePrintText(entry.text))))){
   pdf.registerFontkit((await import('@pdf-lib/fontkit')).default);
   const embedded=await pdf.embedFont(await readCoverAllFallbackFont(),{subset:true});
   extra={font:embedded,characters:new Set(embedded.getCharacterSet())};
  }
  let page,y=0;
  const newPage=()=>{if(pdf.getPageCount()>=48)fail('coverall_pdf_page_limit');page=pdf.addPage([612,792]);y=750;};
  for(const entries of sections){
   newPage();
   const lines=entries.map(entry=>wrapHandoutLine(entry.text,entry.size,entry.strong?strong:normal,extra));
   for(let i=0;i<entries.length;i++){
    const entry=entries[i];
    const height=entries.slice(i,i+1+entry.keepNext)
      .reduce((sum,e,j)=>sum+lines[i+j].length*(e.size+5),0);
    if(entry.keepNext&&height<=694&&y-height<56)newPage();
    for(const segments of lines[i]){
     if(y<56)newPage();
     let x=40;
     // One draw per adjacent font keeps PDF text searchable and permits mixed
     // scripts without relying on a workstation's installed fonts.
     const runs=[];
     for(const segment of segments){
      const previous=runs.at(-1);
      if(previous?.font===segment.font){previous.text+=segment.text;previous.width+=segment.width;}
      else runs.push({...segment});
     }
     for(const run of runs){
      page.drawText(run.text,{x,y,size:entry.size,font:run.font,color:rgb(.08,.12,.13)});
      x+=run.width;
     }
     y-=entry.size+5;
    }
   }
  }
  pdf.getPages().forEach((p,i)=>{p.drawText(`${t.page} ${i+1}/${pdf.getPageCount()} | ${document.serviceDate} | r${document.authorityRevision}`,{x:40,y:32,size:8,font});p.drawText(documentDigest,{x:40,y:20,size:7,font});});
  const bytes=await pdf.save();if(bytes.length>2*1024*1024)fail('coverall_pdf_size_limit');
  files.push({language,filename:`CoverAll_${document.serviceDate}_r${document.authorityRevision}_${language}.pdf`,sha256:hash(bytes),base64:Buffer.from(bytes).toString('base64')});
 }
 return {schema:'custodial.coverall-pdf-pair.v1',document,files:files.filter(f=>f.language!=='en-es'),bilingualFile:files.find(f=>f.language==='en-es'),texts:createCoverAllCopyTexts(document)};
}
