import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import express from 'express';
import { createOpsManagerSession, makeOpsAccessMiddleware } from '../src/auth/shared-access-auth.js';
import { installManagerInspectionRoutes } from '../src/manager-inspection-routes.mjs';
import { recordOperationRequiresCsrf, validateRecordOperation } from '../src/custodial-record-operations.mjs';
import { inspectionFailure } from '../src/manager-inspection-contract.mjs';

const env={NODE_ENV:'test',OPS_MANAGER_SESSION_SECRET:randomBytes(32).toString('hex')};
const manager={manager_id:randomUUID(),display_name:'Named fixture',active:true,is_system_principal:false,roles:['OPS_MANAGER']};
const credential={credential_id:randomUUID(),device_id:'fixture-manager',manager_id:manager.manager_id,manager,
  max_access_level:'read_only',expires_at:new Date(Date.now()+3600000).toISOString(),created_at:new Date().toISOString()};
const session=createOpsManagerSession({env,manager,deviceId:credential.device_id,credentialId:credential.credential_id,maximumAccessLevel:'read_only'});
const calls=[];
const key=randomUUID(), location=randomUUID(), receipt={id:key,location_score:8,score:8,score_scale:10,created_at:new Date().toISOString()};
const body={manager_id:manager.manager_id,location_id:location,location_score:8,binding:'a'.repeat(64),location_note:'',
  ratings:[{claim_id:'OTHER',outcome:'needs_attention',note:'Visible mark',improvement:'Clean the edge'}]};
let rpcResult;
const app=express();app.use(express.json());
installManagerInspectionRoutes(app,{requireInspectionManager:makeOpsAccessMiddleware({env,
  trustedDeviceStore:{find:async id=>id===credential.credential_id?credential:null},requiredPermission:'record_inspections'}),
  runRpc:async(name,args)=>{calls.push({name,args});if(rpcResult instanceof Error)throw rpcResult;return rpcResult;},
  backendSecret:()=> 'fixture-bound',leadershipRecordBridge:()=>assert.fail('Named credential must use the named RPC')});
const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
const base='http://127.0.0.1:'+server.address().port+'/dashboard-api/manager-inspections';
const send=(path,method='GET',input,token=session.token,operationId=key)=>fetch(base+path,{
  method,headers:{'Authorization':'Bearer '+token,'X-Device-Id':session.device_id,'Idempotency-Key':operationId,'Content-Type':'application/json'},
  body:input===undefined?undefined:JSON.stringify(input)});
after(()=>new Promise(resolve=>server.close(resolve)));

test('a current named delegate can inspect without general write access',async()=>{
  assert.equal(session.read_only,true);assert.equal(session.permissions.owner,false);
  rpcResult=receipt;const response=await send('','POST',body);
  assert.equal(response.status,200,JSON.stringify(await response.json()));
  assert.deepEqual(calls.at(-1),{name:'custodial_manager_inspection_v1',args:{
    p_manager_id:manager.manager_id,p_credential_id:credential.credential_id,p_device_id:session.device_id,
    p_session_access:'read_only',p_backend_execution_secret:'fixture-bound',p_action:'submit',p_input:{...body,operation_id:key}}});
});
test('anonymous requests and mismatched or revoked manager identities cannot obtain private data or submit',async()=>{
  const count=calls.length;
  assert.equal((await fetch(base+'/options')).status,401);
  assert.equal((await send('/preview','POST',{...body,manager_id:randomUUID()})).status,403);
  credential.revoked_at=new Date().toISOString();
  try {assert.equal((await send('/history')).status,401);} finally {delete credential.revoked_at;}
  assert.equal(calls.length,count);
});
test('malformed or partial forms, reserved fields and unusable receipt keys stop before RPC',async()=>{
  const count=calls.length;
  const row=body.ratings[0];
  for (const change of [{employee_id:randomUUID()},{operation_id:key},{score:100},
    ...[null,undefined,0,11,8.5,'8'].map(location_score=>({location_score})),{ratings:[row,row]},
    {ratings:[{...row,improvement:''}]},{ratings:[]},{ratings:[{...row,outcome:'unverified',note:''}]}]){
    assert.equal((await send('/preview','POST',{...body,...change})).status,422);
  }
  assert.equal((await send('','POST',body,session.token,'bad-key')).status,422);
  for(const path of ['/context?location_id='+location+'&history_limit=1','/history?limit=1.2','/options?recipient=x','/summary?limit=100']){
    assert.equal((await send(path)).status,422);
  }
  assert.equal(calls.length,count);
});
test('each location requires one explicit integer, independently of checklist outcomes',()=>{
  const form={...body,operation_id:key};
  for(const location_score of [1,5,10]){
    assert.equal(validateRecordOperation('inspection_preview',{...form,location_score}).location_score,location_score);
    const area={...form,location_score,mode:'location_only',binding:null,ratings:[],location_note:''};
    assert.equal(validateRecordOperation('inspection_submit',area).location_score,location_score);
  }
});
test('receipt lookup distinguishes missing, saved and unconfirmed original operations',async()=>{
  const path='/receipt?request_id='+key;
  rpcResult={found:false};assert.equal((await send(path)).status,404);
  rpcResult={found:true,receipt};assert.deepEqual(await (await send(path)).json(),{ok:true,data:receipt});
  assert.equal(calls.at(-1).args.p_input.operation_id,key);
  rpcResult={};assert.equal((await send(path)).status,503);
  rpcResult={found:true,receipt:{...receipt,id:randomUUID()}};assert.equal((await send(path)).status,503);
  rpcResult=Object.assign(Error('inspection_feedback_too_long'),{code:'22023',status:422});
  assert.equal((await (await send('/preview','POST',body)).json()).code,'inspection_feedback_too_long');
  assert.equal(inspectionFailure({code:'40001',status:503}).status,409);
});
test('history returns the existing list envelope and summary accepts the same population filters',async()=>{
  rpcResult={history:[receipt]};assert.deepEqual(await (await send('/history?limit=15&location_id='+location)).json(),{ok:true,data:[receipt]});
  assert.deepEqual(calls.at(-1).args.p_input,{location_id:location,limit:15});
  rpcResult={scored_inspections:0,average_score:null};
  const response=await send('/summary?location_id='+location);
  assert.equal(response.headers.get('cache-control'),'no-store');assert.deepEqual((await response.json()).data,rpcResult);
  assert.equal(calls.at(-1).args.p_action,'summary');
});
test('paged history and detail use the authenticated operation and a microsecond cursor',async()=>{
  const cursor='2026-11-30T09:01:02.345678Z,'+location+',true';
  rpcResult={history:[{id:key,legacy:false}],next_cursor:null};
  const page=await send('/history/page?cursor='+encodeURIComponent(cursor)+'&limit=5');
  assert.deepEqual((await page.json()).data,rpcResult);assert.equal(calls.at(-1).args.p_input.cursor,cursor);
  assert.equal((await send('/history/page?cursor=invalid')).status,422);
  rpcResult={record:receipt};assert.deepEqual((await (await send('/history/detail?id='+key+'&legacy=false')).json()).data,receipt);
  const amendmentCursor='2026-11-30T09:01:02.345678Z,'+location;
  const detailUrl='/history/detail?id='+key+'&amendment_cursor='+encodeURIComponent(amendmentCursor);
  assert.equal((await send(detailUrl+'&legacy=false')).status,200);
  assert.equal(calls.at(-1).args.p_input.amendment_cursor,amendmentCursor);
  assert.equal((await send(detailUrl+'&legacy=true')).status,422);
  assert.equal((await send('/history/detail?id='+key+'&legacy=false&amendment_cursor=invalid')).status,422);
  rpcResult={record:null};assert.equal((await send('/history/detail?id='+key+'&legacy=false')).status,404);
});
test('private companion validates the same inputs and requires CSRF on preview and save',()=>{
  for(const action of ['inspection_preview','inspection_submit']){
    assert.equal(recordOperationRequiresCsrf(action,body),true);
    assert.equal(validateRecordOperation(action,{...body,operation_id:key}).operation_id,key);
  }
  assert.deepEqual(validateRecordOperation('inspection_context',{location_id:location}),{location_id:location,history_limit:5});
  assert.equal(recordOperationRequiresCsrf('inspection_lookup',{}),false);
});
