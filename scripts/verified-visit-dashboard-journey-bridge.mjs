import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {currentOriginalCompletionDashboardProof} from './verified-visit-completion-integration-tests.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const clone=value=>structuredClone(value);
const READER='custodial_application_reader';
function summarySource(root){
 const source=readFileSync(resolve(root,'src/index.js'),'utf8');
 const begin=source.indexOf('async function runPublicDashboardSummary(');
 const end=source.indexOf('\nasync function runCanaryChecks()',begin);
 assert.ok(begin>=0&&end>begin,'shipping Dashboard summary source required');
 return source.slice(begin,end);
}
function nativeArguments(loan){
 assert.ok(loan&&Buffer.isBuffer(loan.exactRequestBytes)&&Buffer.isBuffer(loan.exactArgumentBytes));
 const args=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(loan.exactArgumentBytes));
 const body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(loan.exactRequestBytes));
 assert.deepEqual(body.args,args,'original native argument/request bytes must agree');
 return args;
}

/** Existing owner supplies its fresh dedicated isolated SQL session and the
 * unchanged prepareSameOriginalNativeAcceptedCompletionFixture result. Native
 * must create the original byte loans; this bridge never signs or fabricates
 * them. It creates no fixture rows, starts no database, and retries no writer.
 * Normal native authentication/writes remain inside the original fixture.
 */
export async function qualifyNativeOriginalVisitDashboardJourney({admin,backendRoot,frontendRoot,
 originalFixture,nativeStartLoan,deliverStartAndTakeCompletion}){
 assert.equal(typeof admin?.query,'function','original dedicated isolated SQL session required');
 assert.equal(typeof originalFixture?.startOriginal,'function');
 assert.equal(typeof originalFixture?.commitOriginal,'function');
 assert.equal(typeof deliverStartAndTakeCompletion,'function','owner native response/capture capability required');
 const prepared=clone(originalFixture.prepared);
 assert.equal(prepared.scope,'SYNTHETIC_ACTIVE_FIXTURE_BEFORE_NATIVE_START_NOT_AUTHORITY');
 assert.equal(prepared.context,null,'fixture must precede original normal native START');
 const localRoot=fileURLToPath(new URL('..',import.meta.url));
 const body=summarySource(backendRoot);
 assert.equal(sha(body),sha(summarySource(localRoot)),'bridge and shipping summary bytes differ');
 const snapshotCall=body.match(/runReadOnlySnapshot\(\[([\s\S]*?)\]\);/);
 assert.ok(snapshotCall,'exact shipping snapshot call required');
 const fixedReads=[...snapshotCall[1].matchAll(/`([\s\S]*?)`/g)].map(match=>
  match[1].replace(/\$\{includeProtectedTicketNote \? "[^"]*" : ""\}/g,''));
 assert.equal(fixedReads.length,4,'all four current shipping Dashboard reads required');
 assert.equal(new Set(fixedReads).size,4);
 const originalRead=fixedReads.filter(sql=>sql.includes('read_current_original_dashboard_completions_v1()'));
 assert.equal(originalRead.length,1,'Original evidence must be in exactly one current location read');
 assert.match(originalRead[0],/location\.latest_completed_session_uuid = \(original_completion\.latest_original_completion->>'session_uuid'\)/,'Same-session SQL join replaces the obsolete separate fifth reader');
 const backendPid=(await admin.query('select pg_backend_pid() pid')).rows[0]?.pid;
 assert.ok(Number.isInteger(backendPid));
 let reads=0,writerAttempts=0,committed=null,completionLoan,readerTail=Promise.resolve();
 async function readerTransaction(statements){
  assert.equal((await admin.query('select pg_backend_pid() pid')).rows[0]?.pid,backendPid,
   'dedicated original fixture SQL session changed');
  await admin.query('begin isolation level repeatable read read only');
  try{
   await admin.query('set local role '+READER);
   const who=(await admin.query('select current_user who,current_setting(\'transaction_read_only\') ro')).rows[0];
   assert.equal(who.who,READER);assert.equal(who.ro,'on');
   const result=[];
   for(const [sql,values] of statements)result.push((await admin.query(sql,values)).rows);
   reads++;await admin.query('commit');return result;
  }catch(error){try{await admin.query('rollback');}catch(cleanup){error.rollbackFailure=cleanup;}throw error;}
 }
 // Each section shares one snapshot on the owned session, and separate
 // role-bound reads still never overlap BEGIN/COMMIT.
 function queueSnapshot(statements){
  const work=readerTail.then(()=>readerTransaction(statements));
  readerTail=work.catch(()=>{});return work;
 }
 async function reader(sql,values=[]){
  const [rows]=await queueSnapshot([[sql,values]]);
  return rows;
 }
 const startArgs=nativeArguments(nativeStartLoan);
 assert.equal(startArgs.p_location_code,prepared.location_code);
 const start=await originalFixture.startOriginal(nativeStartLoan);
 assert.equal(start.actual_start_result.client_session_id,startArgs.p_client_session_id);
 assert.equal(start.actual_start_result.native_start_attested,true);
 assert.ok(Buffer.isBuffer(start.exactResponseBytes));
 // The original native owner receives the exact authenticated START response
 // before it can return a new original completion. A byte echo is not capture.
 completionLoan=await deliverStartAndTakeCompletion(start);
 const p=nativeArguments(completionLoan);
 assert.equal(p.p_client_session_id,startArgs.p_client_session_id);
 assert.equal(p.p_client_started_at,startArgs.p_client_started_at);
 assert.equal(p.p_location_code,prepared.location_code);
 assert.notEqual(p.p_native_finish_scan_entry_id,startArgs.p_native_scan_entry_id);
 const control=p.p_response_json?.__custodial_offline_reconciliation_v1;
 assert.equal(control?.context_id,start.actual_start_result.context_id);
 assert.equal(control?.submission_proof,start.actual_start_result.submission_proof);
 const names=await reader('select display_name from public.employees where id=$1::uuid',[prepared.employee_id]);
 assert.equal(names.length,1);
 const expected={employee_id:prepared.employee_id,employee_name:names[0].display_name,
  location_id:prepared.location_id,device_id:prepared.device_id,credential_id:prepared.credential_id,
  context_id:start.actual_start_result.context_id,occurrence_id:start.actual_start_result.occurrence_id,
  snapshot_id:prepared.snapshot.snapshot_id,assignment_epoch:String(prepared.assignment_epoch),
  client_session_id:p.p_client_session_id,client_completion_id:p.p_client_completion_id,
  started_at:p.p_client_started_at,completed_at:p.p_client_ended_at,
  work_result:p.p_response_json.work_result,services_performed:clone(p.p_response_json.services_performed)};
 const {originalCompletionDashboardPresentationProof}=await import(pathToFileURL(resolve(frontendRoot,'scripts/operations-dashboard-tests.mjs')));
 const proof=await currentOriginalCompletionDashboardProof({
  sourceFixture:expected,readRole:READER,
  runReadOnlySnapshot:queries=>{
   assert.deepEqual(Array.from(queries),fixedReads,'only the exact shipping Dashboard snapshot is allowed');
   return queueSnapshot(fixedReads.map(sql=>[sql,[]]));
  },
  commitOriginalVisit:async()=>{
   assert.equal(writerAttempts++,0,'never replay an attempted original writer, including unknown results');
   committed=await originalFixture.commitOriginal(completionLoan);
   assert.equal(committed.original_completion_arguments_sha256,sha(completionLoan.exactArgumentBytes));
   return committed.actual_commit_result;
  },
  readOriginalCompletion:async()=>{
   assert.ok(committed,'only read the exact attempted original; never substitute a write');
   const rows=await reader('select * from custodial_release_identity.read_original_scan_completion_v1($1::uuid,$2,$3::uuid,$4::bigint,$5::uuid,$6::jsonb)',
    [prepared.device_id,prepared.device_identifier,prepared.employee_id,prepared.assignment_epoch,
     prepared.credential_id,committed.original_completion_arguments_utf8]);
   assert.equal(rows.length,1);assert.deepEqual(rows[0],committed.actual_fixed_readback,
    'fresh actual restricted-reader result must equal original fixture authenticated readback');
   // Adapter envelope only. SQL fields are actual and authenticated inside the
   // original fixture; this is NOT a second native/manager HTTP auth result.
   return {schema:'custodial.original-completion-readback.v1',found:true,
    result:rows[0].result,readback:rows[0].original};
  },
  presentDashboard:async input=>{
   // Independent issues are part of the exact accepted original payload. The
   // canonical fixed readback only returns a row when the stored receipt AND
   // persisted response equal that complete response, not merely work_result.
   assert.deepEqual(JSON.parse(committed.original_completion_arguments_utf8).p_response_json,p.p_response_json);
   const count=Number(committed.actual_commit_result.maintenance_ticket_count||0);
   if(count>0){
    const completionId=committed.actual_commit_result.completion_response_id;
    assert.match(completionId,/^[a-f0-9-]{36}$/);
    const originalTickets=await admin.query(
     'select id::text id from public.maintenance_tickets where completion_response_id=$1::uuid order by id',[completionId]);
    assert.equal(originalTickets.rows.length,count,'the original completion must own the exact issue tickets');
    const displayed=new Set(input.acceptedSummary.open_tickets.map(row=>row.ticket_id));
    for(const ticket of originalTickets.rows)assert.ok(displayed.has(ticket.id),
     'the Dashboard must include each original issue ticket ID');
   }
   return originalCompletionDashboardPresentationProof(input);
  },
 });
 assert.equal(writerAttempts,1);
 return {proof,exactCompletionResponseBytes:Buffer.from(committed.exactResponseBytes),
  original_completion_arguments_sha256:committed.original_completion_arguments_sha256,
  restricted_reader_transactions:reads,summary_source_sha256:sha(body),
  scope:'SYNTHETIC_OWNING_NATIVE_AUTH_SQL_WRITER_PROTECTED_SUMMARY_DOM_COMPOSITION',
  writer_attempts:writerAttempts,accepted_completion_rows_inserted_by_bridge:0,
  work_result:p.p_response_json.work_result,
  original_answer_fields_verified_by_fixed_SQL:Object.keys(p.p_response_json).filter(key=>key!=='__custodial_offline_reconciliation_v1').sort(),
  new_native_or_manager_HTTP_auth_claimed:false,native_response_capture_proven:false,
  physical_NFC_verified:false,production:false};
}
