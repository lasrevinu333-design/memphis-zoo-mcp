import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createOpsManagerSession} from '../src/auth/shared-access-auth.js';
import {createStaticWeeklyControlPlaneRuntime} from '../src/static-weekly-control-plane-runtime.js';

// Actual application runtime/auth/router, explicit synthetic authority store.
const env={NODE_ENV:'test',SUPABASE_URL:'https://dated-transition-test.invalid',
 SUPABASE_SERVICE_ROLE_KEY:'synthetic-dated-transition-fixture-key',
 OPS_MANAGER_SESSION_SECRET:'synthetic-dated-transition-session-secret-0123456789'};
const principal={manager_id:'96000000-0000-4000-8000-000000000009',display_name:'Synthetic Owner',system_key:'eric_custodial_manager',is_system_principal:false,roles:['OPS_MANAGER'],active:true};
const session=createOpsManagerSession({credentialId:'96000000-0000-4000-8000-000000000010',deviceId:'dated-device',manager:principal,
 authMode:'trusted_device',accessLevel:'full_access',maximumAccessLevel:'full_access',env});
let revoked=false,delegated=false,calls=[];
const trustedDeviceStore={async find(){return {credential_id:'96000000-0000-4000-8000-000000000010',device_id:'dated-device',
 max_access_level:'full_access',created_at:new Date(Date.now()-60000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),
 manager_id:principal.manager_id,manager:{...principal,active:!revoked,...(delegated?{system_key:null}:{})}};}};
const syntheticController={};
for(const method of ['preview','confirm','status','rollback'])syntheticController[method]=async request=>{
 calls.push({method,request});return {syntheticAuthority:true,phoneDeliveryState:'PENDING',affectedPhonesUpdated:false};
};
function leaseStore(release=()=>true){
 const active=new Set();
 return {async rpc(name,{p_request_id:id}){
  assert.ok(id);
  if(name==='custodial_begin_application_mutation_lease'){
   assert.equal(active.has(id),false);active.add(id);
   return {data:{mutations_paused:false,state:'READY',authority_generation:0,restore_id:null},error:null};
  }
  assert.ok(active.has(id),name);
  if(name==='custodial_heartbeat_application_mutation_lease')return {data:true,error:null};
  assert.equal(name,'custodial_release_application_mutation_lease');
  active.delete(id);
  return {data:await release(id),error:null};
 }};
}
const options={env,supabase:leaseStore(),
 trustedDeviceStore,database:{},controlPlane:{},datedTransitionController:syntheticController};
const servers=[];const checks=[];
const check=(label,fn)=>{fn();checks.push(label);};
async function start(controller){
 const runtime=createStaticWeeklyControlPlaneRuntime({...options,datedTransitionController:controller});
 const server=createServer(runtime.app);servers.push(server);
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 return `http://127.0.0.1:${server.address().port}/static-weekly/dated-transition`;
}
async function request(origin,path,body,authenticated=true){
 const response=await fetch(origin+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',
  ...(authenticated?{Authorization:`Bearer ${session.token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return {status:response.status,body:response.status===404?await response.text():await response.json(),cache:response.headers.get('cache-control')};
}
try{
 const origin=await start(syntheticController);
 const rollbackBody={expected_revision:18,idempotency_key:'rollback-key',
  publication_id:'96000000-0000-4000-8000-000000000011',projection_id:'96000000-0000-4000-8000-000000000012'};
 const retired=[['/preview',{expected_revision:17}],
  ['/confirm',{expected_revision:17,idempotency_key:'exact-key',preview_digest:'a'.repeat(64)}]];
 for(const [path,body] of retired){
  const before=calls.length;
  const result=await request(origin,path,body);
  check('retired route absent '+path,()=>{
   assert.equal(result.status,404);assert.equal(result.cache,'no-store');assert.equal(calls.length,before);
  });
 }
 for(const [path,body,method] of [
  ['/operations/exact-key',undefined,'status'],
  ['/rollback',rollbackBody,'rollback'],
 ]){
  const result=await request(origin,path,body);
  check('actual named-manager route '+method,()=>{
   assert.equal(result.status,200);assert.equal(result.cache,'no-store');
   assert.equal(calls.at(-1).method,method);
   assert.deepEqual(calls.at(-1).request,{manager:{managerId:principal.manager_id},...(method==='status'
    ?{idempotencyKey:'exact-key'}:{expectedRevision:18,idempotencyKey:rollbackBody.idempotency_key,
      publicationId:rollbackBody.publication_id,projectionId:rollbackBody.projection_id})});
   assert.equal(result.body.data.phoneDeliveryState,'PENDING');assert.equal(result.body.data.affectedPhonesUpdated,false);
  });
 }
 for(const extra of [{manager_id:'forged-manager'},{days:[]},{effective_start:'2026-09-28'},{phone_pdf_revision:'forged'},
  {availability:[]},{accepted_exception:'fake-coverer'},{preview_digest:'a'.repeat(64)}]){
  const before=calls.length;const response=await request(origin,'/rollback',{...rollbackBody,...extra});
  check('client facts rejected '+Object.keys(extra)[0],()=>{assert.equal(response.status,400);assert.equal(calls.length,before);});
 }
 const before=calls.length;
 for(const [path,body] of [...retired,['/operations/exact-key',undefined],['/rollback',rollbackBody]]){
  let denied=await request(origin,path,body,false);
  check('unauthenticated request denied '+path,()=>{assert.equal(denied.status,401);assert.equal(calls.length,before);});
  revoked=true;denied=await request(origin,path,body);revoked=false;
  check('revoked manager denied '+path,()=>{assert.equal(denied.status,403);assert.equal(calls.length,before);});
  delegated=true;denied=await request(origin,path,body);delegated=false;
  check('delegated manager denied '+path,()=>{assert.equal(denied.status,403);assert.equal(calls.length,before);});
 }
 const disabled=await start(null);
 for(const [path,body] of [['/operations/exact-key',undefined],['/rollback',rollbackBody]]){
  const unavailable=await request(disabled,path,body);
  check('missing adapter fails closed '+path,()=>{
   assert.equal(unavailable.status,503);assert.equal(unavailable.body.code,'dated_transition_store_unavailable_requires_bounded_database_adapter');assert.equal(calls.length,before);
  });
 }
 console.log(JSON.stringify({status:'PASS',checks:checks.length,scope:'actual runtime named-manager authorization and exact bounded route wiring with synthetic authority; no SQL/phone proof',productionWritten:false,checksPassed:checks}));
}finally{await Promise.all(servers.map(s=>new Promise((resolve,reject)=>s.close(e=>e?reject(e):resolve()))));}
