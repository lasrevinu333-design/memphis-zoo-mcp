// Run through verify-regular-week-continuation.py with the synthetic PG17
// fixture. An inherited local pipe carries only the enumerated fixture calls.
// Standalone tests can still supply captured rows for in-memory comparisons.
// No connections to a host service or devices.
import {Socket} from 'node:net';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';
import {terminateStaticWeeklyCompilerForTest} from '../src/static-weekly-schedule-compiler-runtime.js';
import {installStaticWeeklySha256HexAccelerator} from '../src/static-weekly-schedule-model.js';
import {approvedManualUncoveredWindows} from '../src/approved-manual-coverage-display.js';
installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const payload=JSON.parse(readFileSync(0));
const {weeks,targets,stored,receipt}=Array.isArray(payload)?{weeks:payload}:payload;
const pipe=process.argv[4]?new Socket({fd:Number(process.argv[4]),readable:true,writable:true}):null;
const replies=pipe?createInterface({input:pipe,crlfDelay:Infinity})[Symbol.asyncIterator]():null;
async function databaseCall(name,args){
 pipe.write(JSON.stringify([name,args])+'\n');
 const {value,done}=await replies.next();
 assert.equal(done,false);
 return JSON.parse(value);
}
const [first]=weeks;
const single=payload.period!==undefined;
assert.equal(weeks.length,single?1:2);
const {originalCommand:c,managerId,authorityRevision,publicationId,versionId,sourceId}=first;
for(const w of weeks)assert.deepEqual(w.originalCommand,c);
const command={operation_id:c.operationId,state:'PREPARING',prepared_by_manager_id:c.preparerId,
 semantic_body:c.semanticBody,semantic_digest:c.semanticDigest,expected_revision:c.expectedRevision,
 current_service_date:c.currentServiceDate,original_cancellation_target:c.originalCancellationTarget};
const frames=weeks.flatMap(w=>w.days.filter(d=>d.serviceDate>=c.semanticBody.startDate&&d.serviceDate<=c.semanticBody.endDate).map(d=>({serviceDate:d.serviceDate,frameStart:w.frameStart})));
if(single){
 assert.equal(frames.length,1);
 assert.equal(c.semanticBody.startDate,c.semanticBody.endDate);
 assert.deepEqual(payload.period.originalCommand,c);
 assert.deepEqual(payload.period.frames.map(({serviceDate,frameStart})=>({serviceDate,frameStart})),frames);
}else assert.equal(frames.length,14);
const preview=(rows)=>({operation_id:c.operationId,state:'PREPARED',prepared_by_manager_id:managerId,
 semantic_body:c.semanticBody,preview:{weeks:rows.filter(r=>r.candidateKind==='projection').map(({payload:p})=>({
  publicationId:p.publicationId,week_start:p.envelope.week_start,week_end:p.envelope.week_end,versionId:p.envelope.authority.versionId,
  compilerVersion:p.compilerVersion,sourceDigest:p.envelope.authority.inputDigest,assignments:p.envelope.assignments}))}});
const source=w=>({publication_id:publicationId,version_id:versionId,authority_revision:authorityRevision,source_id:sourceId,
 exceptions:w.originalExceptions,compiler_input:{...structuredClone(w.originalSource),serviceDate:w.frameStart}});
const snapshot=w=>({authority_revision:authorityRevision,week_start:w.frameStart,week_end:w.frameEnd,projection_status:'current',
 current_publication:{publication_id:publicationId,version_id:versionId,authority_source_id:sourceId},
 latest_projection:{projection_id:w.priorProjection.projectionId,week_start:w.frameStart,week_end:w.frameEnd,
  publication_id:publicationId,version_id:versionId}});
const priorOnly='10000000-0000-4000-8000-000000000090';
async function attempt(mode){
 let staged=null,seen=null,reads=0,witness=0,catalog,requested;
 const integrated=pipe&&mode==='valid';
 const manager={manager_id:managerId,manager_display_name:'Synthetic Manager A',auth_mode:'trusted_device',
  trusted_device:true,read_only:false,access_level:'full_access',
  ...(payload.coverAll?{credential_id:'10000000-0000-4000-8000-000000001200',device_id:'fixture-200'}:{})};
 const byDate=date=>weeks.find(w=>w.frameStart===date);
 const client={async query(sql,args=[]){
  let result;
  if(sql.includes('static_weekly_v10_read_staffing_command')){
   assert.deepEqual(args,[c.operationId,managerId]);
   result=integrated?await databaseCall('read',args):seen||command;
   if(integrated&&result.state==='PREPARED')seen=result;
  }else if(integrated&&sql.includes('static_weekly_v11_accept_staffing_command')){
   assert.deepEqual(args,[c.operationId,seen.preview_digest,payload.confirmationKey,managerId]);
   result=await databaseCall('accept',args);
  }else if(integrated&&sql.includes('static_weekly_v10_cancel_staffing_preparation')){
   assert.deepEqual(args,[c.operationId,managerId]);
   result=await databaseCall('cancel',args);
  }
  else if(sql.includes('static_weekly_read_coverall_choice_summary')){
   result=integrated&&payload.coverAll?await databaseCall('choice',args):null;
   if(payload.coverAll)assert.deepEqual(result,payload.coverAll);
  }else if(sql.includes('static_weekly_coverall_bind_actor')){
   assert.ok(integrated&&payload.coverAll);
   assert.equal(c.semanticBody.commandKind,'cancel_absence');
   result=await databaseCall('bind',args);
  }
  else if(sql.includes('static_weekly_staffing_period_frames'))result=payload.period??{schema:'custodial.staffing-source-period-frames.v1',originalCommand:c,frames};
  else if(sql.includes('static_weekly_v11_read_current_refresh_targets'))result=targets??[{serviceDate:first.frameStart,employeeId:priorOnly}];
  else if(sql.includes('static_weekly_v3_read_manager_snapshot')){
   result=snapshot(byDate(args[0]));
   if(mode==='prior')result.latest_projection.projection_id=c.operationId;
  }else if(sql.includes('static_weekly_v3_read_publication_source')){
   result=source(byDate(args[1]));
   if(mode==='employee')result.compiler_input.slots.find(s=>s.incumbencies.length).incumbencies[0].personId=managerId;
   if(mode==='source')result.source_id=c.operationId;
  }else if(sql.includes('static_weekly_read_regular_week_absence_basis')){
   assert.deepEqual(args,[managerId,c.operationId,publicationId,args[3],authorityRevision]);
   result=structuredClone(byDate(args[3]));reads++;
   if(mode==='revision')result.authorityRevision++;
   if(mode==='actor')manager.credential_id='changed';
   if(mode==='command')result.originalCommand.operationId=managerId;
   if(mode==='race'&&reads===2)result.days[0].shifts.pop();
  }else if(sql.includes('static_weekly_sch022_preview_staffing_witness')){
   witness++;requested=args[0];assert.equal(args[1],managerId);
   catalog=integrated?await databaseCall('witness',args):{digest:'f'.repeat(64),target_week_count:0};
   assert.equal(catalog.target_week_count,0);assert.match(catalog.digest,/^[a-f0-9]{64}$/);
   result=catalog;
  }else if(sql.includes('static_weekly_sch022_stage_staffing_command')){
   assert.equal(args[0],c.operationId);assert.equal(args[5],managerId);
   assert.equal(args[6],catalog.digest);assert.equal(args[1],requested);assert.equal(staged,null);
   assert.deepEqual(args[4],{expectedRevision:authorityRevision,weeks:weeks.map(w=>({
    weekStart:w.frameStart,publicationId,versionId,authorityRevision}))});
   staged=JSON.parse(args[1]);
   if(integrated){
    result=await databaseCall('stage',args);assert.equal(result.replayed,false);
   }else if(process.argv[3]){
    const fd=Number(process.argv[3]);assert.ok(Number.isSafeInteger(fd)&&fd>=3);
    writeFileSync(fd,JSON.stringify({operation:args[0],candidates:staged,preview:args[2],input:args[3],vector:args[4],manager:args[5]}));
   }
   if(!integrated){
    seen=stored??preview(staged);
    result=receipt??{operation_id:c.operationId,state:'PREPARED',replayed:false};
   }
  }else if(sql.includes('pg_backend_pid()'))return {rows:[{pid:100,xid:'1'}]};
  else if(/select public\./i.test(sql)&&!sql.includes('custodial_begin_application_mutation'))throw Error('Unexpected SQL path');
  return {rows:result?[{result:structuredClone(result)}]:[]};
 },release(){},on(){},removeListener(){}};
 const plane=createStaticWeeklyControlPlane({database:{async connect(){return client;}},shutdownCompiler:async()=>{},initializeSolver:async()=>{},getSolverReadiness:()=>({available:true})});
 const run=()=>plane.prepareStaffingCommand({manager,operationId:c.operationId});
 try{
  if(mode!=='valid'){
   await assert.rejects(run(),e=>e.code===(mode==='actor'?'staffing_original_principal_changed':
    mode==='race'?'staffing_approved_pending_basis_changed':'regular_week_staffing_invalid'));
   assert.equal(staged,null);assert.equal(witness,0);return;
  }
  const ack=await run();
  assert.equal(ack.state,'PREPARED');assert.equal(ack.operation_id,c.operationId);
  const out=await run();
  assert.equal(out.state,'PREPARED');
  const reopened=await plane.getStaffingCommand({manager,operationId:c.operationId});
  assert.deepEqual(reopened.preview,out.preview);
  assert.equal(reads,weeks.length*2);assert.equal(witness,1);
  assert.equal(out.preview.weeks.length,weeks.length);
  const refresh=staged.filter(r=>r.candidateKind==='schedule_refresh');
  for(const target of targets??[{serviceDate:first.frameStart,employeeId:priorOnly}])
   assert.ok(refresh.some(r=>r.payload.employeeId===target.employeeId&&r.serviceDate===target.serviceDate));
  const pairs=[];
  for(const [i,w] of weeks.entries()){
   const at=kind=>staged.filter(r=>r.candidateKind===kind&&r.serviceDate===w.frameStart);
   assert.equal(at('projection').length,1);assert.equal(at('lunch').length,1);
   const p=at('projection')[0].payload,lunchDocument=at('lunch')[0].payload,env=p.envelope;
   if(stored||integrated){
    const actual=out.preview.weeks[i];
    assert.equal(actual.week_end,w.frameEnd);
    assert.equal(actual.database_projection_identity,env.database_projection_identity);
    assert.deepEqual(actual.assignments,env.assignments);
    assert.deepEqual(actual.lunch_loans,lunchDocument.loans);
    assert.deepEqual(actual.lunch_responsibilities,lunchDocument.responsibilities);
   }
   assert.equal(env.authority.basisDigest,w.basisDigest);
   assert.equal(env.authority.operationId,c.operationId);
   const gaps=approvedManualUncoveredWindows({version:w.originalSource.version,assignments:env.assignments,frameStart:w.frameStart});
   assert.deepEqual(out.preview.weeks[i].prearrivalUnowned,gaps);
   for(const day of w.days){
    const included=refresh.filter(r=>r.serviceDate===day.serviceDate);
    if(!frames.some(f=>f.serviceDate===day.serviceDate)){
     assert.deepEqual(included,[]);
     continue;
    }
    if(c.semanticBody.commandKind==='absence')assert.ok(included.some(r=>r.payload.employeeId===c.semanticBody.employeeId));
    assert.ok(included.every(r=>r.payload.projectionIdentity===env.database_projection_identity&&
     r.payload.lunchDocumentIdentity===lunchDocument.document_identity&&r.payload.weekStart===w.frameStart));
   }
   pairs.push({...p,lunchDocument});
  }
  if(integrated){
   assert.equal(seen.candidate_set_digest,ack.candidate_set_digest);
   if(payload.confirmationKey){
    const confirm=()=>plane.acceptStaffingCommand({manager,operationId:c.operationId,
     previewDigest:reopened.preview_digest,confirmationKey:payload.confirmationKey});
    const saved=await confirm();
    assert.equal(saved.operation_id,c.operationId);assert.equal(saved.event,'ACCEPTED');
    assert.equal(saved.preview_digest,seen.preview_digest);assert.equal(saved.authority_revision,authorityRevision+1);
    assert.equal(saved.replayed,false);assert.deepEqual(await confirm(),{...saved,replayed:true});
    const current=await plane.getStaffingCommand({manager,operationId:c.operationId});
    assert.equal(current.state,'ACCEPTED');assert.equal(current.accepted_revision,saved.authority_revision);
    const {replayed,...original}=saved;
    assert.deepEqual(current.accepted_receipt,original);
    assert.equal(Object.keys(saved.projections).length,weeks.length);
    assert.ok([0,1].includes(payload.expectedDeviceIntents));
    assert.equal(saved.device_intent_count,payload.expectedDeviceIntents);
    assert.equal(saved.missing_device_targets.length,refresh.length-saved.device_intent_count);
    for(const pair of pairs){
     const proof=saved.projections[pair.envelope.week_start];
     assert.equal(proof.projection_identity,pair.envelope.database_projection_identity);
     assert.equal(proof.lunch_document_identity,pair.lunchDocument.document_identity);
    }
    console.log('PASS Manager confirmation, exact retry and reopening accepted receipt');
   }else{
    const cancel=()=>plane.cancelStaffingPreparation({manager,operationId:c.operationId});
    for(const replayed of [false,true]){
     const response=await cancel();
     assert.equal(response.operation_id,c.operationId);assert.equal(response.state,'CANCELLED');
     assert.equal(response.cancelled,true);assert.equal(response.replayed,replayed);
    }
    const after=await plane.getStaffingCommand({manager,operationId:c.operationId});
    assert.equal(after.state,'CANCELLED');assert.ok(!after.preview?.weeks?.length);
    console.log('PASS PostgreSQL seasonal preview, staging, two Manager reads, discard, retry and reopen');
   }
  }
  if(process.argv[2]){
   const fd=Number(process.argv[2]);assert.ok(Number.isSafeInteger(fd)&&fd>=3);writeFileSync(fd,JSON.stringify(pairs));
  }
  console.log(single?'PASS Manager only requested one day including exact refresh targets':'PASS Manager preparation, two original periods, exact gaps, dated refresh targets and idempotent preview');
 }finally{await plane.close();}
}
try{
 if(pipe&&payload.confirmationKey)await attempt('valid');
 else if(stored){await attempt('valid');console.log('PASS actual PostgreSQL preview through both Manager reads');}
 else for(const mode of ['valid','prior','employee','source','revision','actor','command','race'])await attempt(mode);
 if(!stored&&!payload.confirmationKey)console.log('PASS refused seven original, identity and stale read cases before staging');
}catch(e){console.error(e.code||e.name,e.stack?.split('\n').filter(l=>l.startsWith('    at ')).slice(0,4).join('\n'));process.exitCode=1;}
finally{pipe?.destroy();await terminateStaticWeeklyCompilerForTest();}
