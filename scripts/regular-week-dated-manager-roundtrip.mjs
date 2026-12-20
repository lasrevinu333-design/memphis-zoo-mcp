// Called only by the disposable PostgreSQL fixture. Reopen the two exact
// saved frames in the Manager service with its normal seven-day lunch reads.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {renderCoverAllPdfPair} from '../src/static-weekly-coverall-print.js';
import {coverAllCanonicalBinding,scopeCanonicalCoverAllDocument} from '../src/static-weekly-coverall-access.js';
async function checkHandout(plane,manager,projection,exceptions,expectedRevision,lunch){
 const {projection_id:projectionId,week_start:weekStart,assignments}=projection;
 const rows=assignments.filter(r=>r.capacity_id);
 const choices=exceptions.filter(e=>e.type==='cover_all');
 assert.equal(choices.length,rows.length?1:0);
 if(!rows.length)return;
 const [{serviceDate,payload:{availability:a}}]=choices;
 const print=()=>plane.getCoverAllPrintDocument({manager,weekStart,serviceDate,projectionId,expectedRevision});
 const doc=await print();
 assert.equal(doc.contractors.length,1);
 assert.equal(doc.contractorCompletionRecorder,'ERIC_OPERLE_PERSONAL_VERIFICATION');
 const binding=coverAllCanonicalBinding(doc,a.slotId,weekStart);
 const [c]=scopeCanonicalCoverAllDocument(doc,binding).contractors;
 assert.equal(binding.week_start,weekStart);
 assert.equal(c.slotId,a.slotId);
 assert.deepEqual(c.shift,{start:a.shift.start,end:a.shift.end});
 assert.deepEqual(c.lunch,{start:a.lunch.start,end:a.lunch.end});
 let at=c.shift.start;
 const covered=new Set();
 for(const period of c.periods){
  assert.equal(period.start,at);
  assert.ok(period.start<period.end&&period.end<=c.shift.end);
  at=period.end;
  const active=rows.filter(r=>r.work_snapshot.window.start<period.end&&r.work_snapshot.window.end>period.start);
  for(const r of active){
   assert.equal(r.service_date,serviceDate);
   assert.equal(r.capacity_id,c.slotId);
   assert.equal(r.owner_person_id,null);
   covered.add(r.plan_work_id);
  }
  const areas=[...new Set(active.map(r=>r.work_snapshot.locationId))].sort();
  assert.deepEqual(period.areas.map(a=>a.areaId).sort(),areas);
  if(period.start<c.lunch.end&&period.end>c.lunch.start)assert.equal(areas.length,0);
 }
 assert.equal(at,c.shift.end);
 assert.equal(covered.size,rows.length);
 const pair=await renderCoverAllPdfPair(doc);
 assert.deepEqual(pair.texts.map(t=>t.language),['en','es','en-es']);
 for(const {text} of pair.texts){
  assert.ok(text.includes(serviceDate));
  for(const s of [c.shift,c.lunch,...c.periods])assert.ok(text.includes(s.start+' - '+s.end));
  for(const p of c.periods)for(const a of p.areas)assert.ok(text.includes(a.area));
 }
 for(const f of [...pair.files,pair.bilingualFile])assert.equal(Buffer.from(f.base64,'base64').toString('ascii',0,5),'%PDF-');
 const meal=lunch.find(d=>d.service_date===serviceDate);
 const loan=meal.loans.find(l=>l.normal_owner_capacity_id===a.slotId);
 const normal=meal.responsibilities.find(r=>r.normal_owner_capacity_id===a.slotId);
 const helper=meal.responsibilities.find(r=>r.coverer_capacity_id===a.slotId);
 assert.ok(loan);
 const changed=[[a.shift,'end','17:00'],[a.lunch,'start','10:00'],[loan,'normal_owner_capacity_id',manager.manager_id]];
 if(normal)changed.push([normal,'normal_owner_capacity_id',manager.manager_id]);
 if(helper)changed.push([helper,'coverer_capacity_id',manager.manager_id]);
 for(const [record,key,value] of changed){
  const prior=record[key];
  assert.notEqual(value,prior);
  record[key]=value;
  try{await assert.rejects(print,{code:'coverall_print_accepted_revision_required'});}
  finally{record[key]=prior;}
 }
 assert.deepEqual(await print(),doc);
 console.log('PASS CoverAll saved assignments, hours, break and three PDF handouts',JSON.stringify({alterationsRefused:changed.length,intervals:rows.length,periods:c.periods.length,shift:c.shift,lunch:c.lunch}));
}

installStaticWeeklySha256HexAccelerator(s=>createHash('sha256').update(s).digest('hex'));
const rows=JSON.parse(readFileSync(0));
const single=process.argv[2]==='one-day';
assert.equal(rows.length,single?1:2);
let count=0,gaps=0;
for(const {projection:p,lunch,source,managerId,authorityRevision,frameRead,exceptions} of rows){
 const {publication_id:pub,version_id:version,projection_id:id,week_start:start,week_end:end}=p;
 const sourceId=frameRead.receipt.sourceId;
 const manager={manager_id:managerId,manager_display_name:'Synthetic Manager A',auth_mode:'trusted_device',
  credential_id:'10000000-0000-4000-8000-000000001200',device_id:'fixture-200',
  trusted_device:true,read_only:false,access_level:'full_access',
  permissions:{schema:'custodial.manager-permissions.v1',owner:true,read:true,manage_coverall:true}};
 let fault=null;
 const client={async query(sql,args=[]){
  let result;
  if(sql.includes('custodial_action_actor_v1')){
   assert.deepEqual(args,[managerId,manager.credential_id,manager.device_id,manager.access_level,'manage_coverall']);
   result={manager_id:managerId,manager_name:manager.manager_display_name};
  }else if(sql.includes('static_weekly_v3_read_manager_snapshot')){
   assert.deepEqual(args,[start]);
   result={week_start:start,week_end:end,authority_revision:authorityRevision,projection_status:'current',
    exceptions,roster:source.slots.map(s=>({slot_id:s.id,slot_label:s.label,incumbencies:s.incumbencies.map(i=>({
     person_id:i.personId,person_name:i.displayName,effective_start:i.effectiveStart,effective_end:i.effectiveEnd}))})),
    projection_authority_revision:authorityRevision,current_publication:{publication_id:pub,version_id:version,
     authority_source_id:sourceId,effective_start:source.serviceDate},latest_projection:structuredClone(p)};
   if(fault==='work')result.latest_projection.assignments[0].owner_person_id=managerId;
  }else if(sql.includes('static_weekly_v3_read_publication_source')){
   assert.equal(args[0],pub);assert.ok([start,...exceptions.filter(e=>e.type==='cover_all').map(e=>e.serviceDate)].includes(args[1]));
   result={publication_id:pub,version_id:version,source_id:sourceId,authority_revision:authorityRevision,
    compiler_input:{...source,serviceDate:args[1]}};
  }else if(sql.includes('static_weekly_v3_read_authority_source')){
   assert.deepEqual(args,[sourceId]);result={source_id:sourceId,compiler_input:source};
  }else if(sql.includes('static_weekly_read_regular_week_frame')){
   assert.deepEqual(args,[managerId,pub,start,id]);result=structuredClone(frameRead);
   if(fault==='identity')result.frame.projectionId=managerId;
   if(fault==='revision')result.frame.revision--;
   if(fault==='document')result.frame.lunchDocument.loans.pop();
  }else if(sql.includes('static_weekly_v8_read_lunch_document')){
   if(!sql.includes('day_index')){
    assert.deepEqual(args,[exceptions.find(e=>e.type==='cover_all').serviceDate]);
    return {rows:[{result:lunch.find(d=>d.service_date===args[0])}]};
   }
   assert.deepEqual(args,[start]);
   const days=structuredClone(lunch);
   if(fault==='relief')days.find(d=>d.responsibilities.length).responsibilities.pop();
   return {rows:days.map((result,day_index)=>({day_index,result}))};
  }else if(sql.includes('pg_backend_pid()'))return {rows:[{pid:100,xid:'1'}]};
  else if(/select public\./i.test(sql)&&!sql.includes('custodial_begin_application_mutation'))throw Error('Unrecognized Manager call');
  return {rows:result?[{result}]:[]};
 },release(){},on(){},removeListener(){}};
 const plane=createStaticWeeklyControlPlane({database:{async connect(){return client;}},initializeSolver:async()=>{},
  shutdownCompiler:async()=>{},getSolverReadiness:()=>({available:true})});
 const open=async()=>plane.getManagerSnapshot({manager,weekStart:start});
 try{
  await checkHandout(plane,manager,p,exceptions,authorityRevision,lunch);
  const view=(await open()).approved_manual_schedule;
  assert.equal(view.days.length,7);
  for(const row of p.assignments){
   const {locationNameSnapshot:name,locationCodeSnapshot:code,window:w}=row.work_snapshot;
   const day=view.days.find(d=>d.serviceDate===row.service_date);
   assert.ok(day);
   if(row.status==='open'){
    assert.ok(view.uncoveredWindows.some(g=>g.serviceDate===row.service_date&&g.area===name&&g.start<=w.start&&g.end>=w.end));
    gaps++;
   }else{
    const phases=day.phases.filter(f=>f.start<w.end&&f.end>w.start);
    assert.ok(phases.length&&phases[0].start<=w.start&&phases.at(-1).end>=w.end);
    for(const f of phases){
     const owners=f.owners.filter(o=>o.groups.includes(code));
     assert.equal(owners.length,1);
     assert.equal(owners[0].personId,row.owner_person_id);
     assert.equal(owners[0].lunchGroups.includes(code),row.explanation.kind==='relief');
    }
   }
   count++;
  }
  for(fault of ['work','identity','revision','document','relief']){
   await assert.rejects(open(),e=>['regular_week_projection_invalid','static_manual_current_projection_view_changed'].includes(e.code));
  }
  fault=null;
  assert.deepEqual((await open()).approved_manual_schedule,view);
 }finally{await plane.close();}
}
console.log(single?'PASS Manager reopened accepted work and refused five altered reads':'PASS Manager reopened accepted work and refused ten altered reads',JSON.stringify({weeks:rows.length,count,gaps}));
