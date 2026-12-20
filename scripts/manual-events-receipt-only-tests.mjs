import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import express from 'express';
import {createManualEventsRouter} from '../src/manual-events-router.js';
import {createManualEventBridge,createManualEventOperation,installManualEventCompanion,validateManualEventInput} from '../src/auth/manual-events-operation.mjs';
import {createCustodialLeadershipRemoteVerifier} from '../src/auth/custodial-leadership-runtime.js';
const id=n=>'77000000-0000-4000-8000-'+String(n).padStart(12,'0'),operation_id=id(1);
const manager={auth_mode:'custodial_leadership_pin',actor_kind:'CUSTODIAL_LEADERSHIP_COHORT',role:'ops_manager',
  read_only:false,owner:false,custodial_management_admin:true,identity_assurance:'SELF_ASSERTED_NAME',individual_identity_verified:false,
  manager_id:id(4),credential_id:id(5),claimed_manager_id:id(6),device_id:id(7),expires_at:'2099-01-01T00:00:00Z',token:'fixture',
  permissions:{schema:'custodial.manager-permissions.v1',read:true,owner:false,custodialManagementAdmin:true,policyVersion:1}};
const input={kind:'status',operation_id},record={operation_id,source_text:null,source_format:'manual_form'},event_id=null;
const save={kind:'save',event_id,record,request_digest:createHash('sha256').update(JSON.stringify({event_id,record})).digest('hex')};
const saved={state:'SAVED',operation_id,request_digest:save.request_digest,event:{id:id(8),revision:2,operation_id}};
const env={CUSTODIAL_LEADERSHIP_PIN_ENABLED:'true',STATIC_WEEKLY_CONTROL_PLANE_PUBLIC_URL:'https://fixture.invalid'};
const path='/operation/'+operation_id;
function route(router,url,method='GET',body={},headers={}){
 return new Promise((resolve,reject)=>{
  const req={method,url,body,headers,get:k=>headers[k]};
  const res={statusCode:200,headers:{},status(n){this.statusCode=n;return this;},setHeader(k,v){this.headers[k]=v;},set(k,v){this.setHeader(k,v);return this;},
   json(data){resolve({code:this.statusCode,data,headers:this.headers});}};
  router.handle(req,res,error=>reject(error||Error('unexpected fallthrough')));
 });
}
function router(bridge,auth=(req,res,next)=>{req.memphisAuth=structuredClone(manager);next();}){
 return createManualEventsRouter({requireOpsManagerAuth:auth,bridge,requireOpsManagerWrite:(_req,res)=>res.status(403).json({}),runReadOnlySql:async()=>[]});
}
test('list, reference, parse, create and edit entry points are retired',async()=>{
 let calls=0;const r=router(()=>{calls++;});
 for(const [method,url] of [['GET','/'],['GET','/location-groups'],['GET','/coverage-locations'],['GET','/event-venues'],['POST','/parse'],['POST','/'],['PUT','/'+id(2)],['HEAD',path],['POST',path]]){
  const response=await route(r,url,method,record);
  assert.equal(response.code,410,method+' '+url);assert.equal(response.data.code,'EVENT_INPUT_RETIRED');
 }
 assert.equal(calls,0);
});
test('cohort verifier admits only GET for an original operation',async()=>{
 let calls=0;const verify=createCustodialLeadershipRemoteVerifier({env,fetchImpl:async()=>{calls++;return Response.json({ok:true,session:manager});}});
 for(const [method,url] of [['POST','/parse'],['GET','/'],['GET','/operation/invalid'],['PUT',path],['GET',path]]){
  const answer=await verify({session:manager,req:{method,originalUrl:'/admin-api/manual-events'+url}});
  assert.equal(answer.ok,method==='GET'&&url===path);
 }
 assert.equal(calls,1);
});
test('admission rejects even an originally valid save at each service layer before I/O',async()=>{
 let calls=0;const trip=()=>{calls++;throw Error('unexpected I/O');};
 const bridge=createManualEventBridge({env,fetchImpl:trip});
 const deps={database:{connect:trip},service:{authenticateManagerSessionToken:trip},verifyTransaction:trip};
 const operate=createManualEventOperation(deps);
 const internal=express.Router();installManualEventCompanion({...deps,router:internal,requireOrigin:()=>{},token:()=>''});
 for(const value of [save,{...input,record},{...input,kind:'references'},{kind:'status',operation_id:'invalid'}]){
  assert.throws(()=>validateManualEventInput(value),{status:422});
  await assert.rejects(bridge({memphisAuth:manager},value),{status:422});
  await assert.rejects(operate({input:value}),{status:422});
  const r=await route(internal,'/custodial-leadership-internal/manual-events','POST',{input:value,csrfToken:'',origin:'https://fixture.invalid'});
  assert.equal(r.code,422);
 }
 assert.equal(calls,0);
});
test('reauthorization after the read refuses revoked, replaced or expired principals',async()=>{
 for(const change of ['deny','credential_id','custodial_security_epoch','policy','expired','none']){
  let checks=0,reads=0;
  const r=router(async(_req,b)=>{reads++;assert.deepEqual(b,input);return saved;},(req,res,next)=>{
   const m=structuredClone(manager);if(++checks===2){
    if(change==='deny')return res.status(403).json({});
    if(change==='policy')m.permissions.policyVersion++;
    if(change==='expired')m.expires_at='2000-01-01';
    if(['credential_id','custodial_security_epoch'].includes(change))m[change]=id(9);
   }req.memphisAuth=m;next();
  });
  const answer=await route(r,path);assert.equal(reads,1);assert.equal(checks,2);
  assert.match(answer.headers['Cache-Control'],/no-store/);
  if(change==='none')assert.deepEqual(answer.data,{ok:true,data:saved});
  else {assert.equal(answer.code,403);assert.equal(answer.data.data,undefined);}
 }
});
test('bridge and verified transaction only read the original status and reject mismatches',async()=>{
 for(const result of [saved,{...saved,state:'NOT_SAVED',rejection_code:'EVENT_CHANGED'},{state:'OUTCOME_UNKNOWN',operation_id},
    {...saved,operation_id:id(999)},{...saved,request_digest:'broken'},{...saved,event:{id:id(8),revision:0}}]){
  let count=0;const client={query:async(sql,args)=>{
   if(!args)return;
   assert.deepEqual(args,[manager.manager_id,manager.credential_id,manager.device_id,'status',JSON.stringify({operation_id})]);count++;
   return {rows:[{result}]};
  },release(){}};
  const operate=createManualEventOperation({database:{connect:async()=>client},service:{authenticateManagerSessionToken:async()=>({managerSession:manager})},
    verifyTransaction:async(_client,ctx)=>({policy_version:1,claimed_account_id:manager.claimed_manager_id,request_id:ctx.leadershipRequestId,
    identity_assurance:'SELF_ASSERTED_NAME',individual_identity_verified:false})});
  const bridge=createManualEventBridge({env,fetchImpl:async(_url,opts)=>{assert.deepEqual(JSON.parse(opts.body).input,input);return Response.json({ok:true,data:result});}});
  const valid=result.operation_id===operation_id&&result.request_digest!=='broken'&&result.event?.revision!==0;
  for(const run of [()=>operate({input}),()=>bridge({memphisAuth:manager},input)]){
   if(valid)assert.deepEqual(await run(),JSON.parse(JSON.stringify(result)));else await assert.rejects(run(),{status:503});
  }
  assert.equal(count,1);
 }
});
test('manager lookup traverses bridge and companion with the original scope and a single status read',async()=>{
 let origin='',checks=0,transactions=0,reads=0;
 const internal=express.Router(),client={query:async(_sql,args)=>{
  if(!args)return;
  assert.deepEqual(args,[manager.manager_id,manager.credential_id,manager.device_id,'status',JSON.stringify({operation_id})]);
  reads++;return {rows:[{result:saved}]};
 },release(){}};
 installManualEventCompanion({router:internal,database:{connect:async()=>client},token:req=>req.get('Authorization').slice(7),
  requireOrigin:value=>{origin=value;},service:{authenticateManagerSessionToken:async({token,requireCsrf})=>{
   assert.equal(token,manager.token);assert.equal(requireCsrf,false);return {managerSession:manager};
  }},verifyTransaction:async(c,ctx)=>{
   assert.equal(c,client);transactions++;
   return {policy_version:1,claimed_account_id:manager.claimed_manager_id,request_id:ctx.leadershipRequestId,
    identity_assurance:'SELF_ASSERTED_NAME',individual_identity_verified:false};
  }});
 const bridge=createManualEventBridge({env,fetchImpl:async(url,opts)=>{
  assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');
  const result=await route(internal,new URL(url).pathname,opts.method,JSON.parse(opts.body),opts.headers);
  return Response.json(result.data,{status:result.code});
 }});
 const api=router(bridge,(req,res,next)=>{checks++;req.memphisAuth=structuredClone(manager);next();});
 const result=await route(api,path,'GET',{}, {Origin:'https://manager.invalid'});
 assert.deepEqual(result.data,{ok:true,data:saved});
 assert.deepEqual([origin,checks,transactions,reads],['https://manager.invalid',2,1,1]);
});
