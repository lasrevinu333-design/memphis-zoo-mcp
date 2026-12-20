// Called only by the disposable PostgreSQL fixture. Reopen the two exact
// saved frames in the Manager service with its normal seven-day lunch reads.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
installStaticWeeklySha256HexAccelerator(s=>createHash('sha256').update(s).digest('hex'));
const rows=JSON.parse(readFileSync(0));
const single=process.argv[2]==='one-day';
assert.equal(rows.length,single?1:2);
let count=0,gaps=0;
for(const {projection:p,lunch,source,managerId,authorityRevision,frameRead} of rows){
 const {publication_id:pub,version_id:version,projection_id:id,week_start:start,week_end:end}=p;
 const sourceId=frameRead.receipt.sourceId;
 const manager={manager_id:managerId,manager_display_name:'Synthetic Manager A',auth_mode:'trusted_device',
  trusted_device:true,read_only:false,access_level:'full_access'};
 let fault=null;
 const client={async query(sql,args=[]){
  let result;
  if(sql.includes('static_weekly_v3_read_manager_snapshot')){
   assert.deepEqual(args,[start]);
   result={week_start:start,week_end:end,authority_revision:authorityRevision,projection_status:'current',
    projection_authority_revision:authorityRevision,current_publication:{publication_id:pub,version_id:version,
     authority_source_id:sourceId,effective_start:source.serviceDate},latest_projection:structuredClone(p)};
   if(fault==='work')result.latest_projection.assignments[0].owner_person_id=managerId;
  }else if(sql.includes('static_weekly_v3_read_publication_source')){
   assert.deepEqual(args,[pub,start]);
   result={publication_id:pub,version_id:version,source_id:sourceId,authority_revision:authorityRevision,
    compiler_input:{...source,serviceDate:start}};
  }else if(sql.includes('static_weekly_v3_read_authority_source')){
   assert.deepEqual(args,[sourceId]);result={source_id:sourceId,compiler_input:source};
  }else if(sql.includes('static_weekly_read_regular_week_frame')){
   assert.deepEqual(args,[managerId,pub,start,id]);result=structuredClone(frameRead);
   if(fault==='identity')result.frame.projectionId=managerId;
   if(fault==='revision')result.frame.revision--;
   if(fault==='document')result.frame.lunchDocument.loans.pop();
  }else if(sql.includes('static_weekly_v8_read_lunch_document')){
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
