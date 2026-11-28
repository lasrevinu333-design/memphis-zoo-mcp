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
async function start(controller,overrides={}){
 const runtime=createStaticWeeklyControlPlaneRuntime({...options,datedTransitionController:controller,...overrides});
 const server=createServer(runtime.app);servers.push(server);
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 return `http://127.0.0.1:${server.address().port}/static-weekly/dated-transition`;
}
async function request(origin,path,body,authenticated=true){
 const response=await fetch(origin+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',
  ...(authenticated?{Authorization:`Bearer ${session.token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')};
}
try{
 const origin=await start(syntheticController);
 for(const [path,body,method] of [
  ['/preview',{expected_revision:17},'preview'],
  ['/confirm',{expected_revision:17,idempotency_key:'exact-key',preview_digest:'a'.repeat(64)},'confirm'],
  ['/operations/exact-key',undefined,'status'],
  ['/rollback',{expected_revision:18,idempotency_key:'rollback-key',publication_id:'fixture-publication',projection_id:'fixture-projection'},'rollback'],
 ]){
  const result=await request(origin,path,body);
  check('actual named-manager route '+method,()=>{
   assert.equal(result.status,200);assert.equal(result.cache,'no-store');
   assert.equal(calls.at(-1).method,method);assert.deepEqual(calls.at(-1).request.manager,{managerId:principal.manager_id});
   assert.equal(result.body.data.phoneDeliveryState,'PENDING');assert.equal(result.body.data.affectedPhonesUpdated,false);
  });
 }
 for(const extra of [{manager_id:'forged-manager'},{days:[]},{effective_start:'2026-09-28'},{phone_pdf_revision:'forged'},
  {availability:[]},{accepted_exception:'fake-coverer'}]){
  const before=calls.length;const response=await request(origin,'/confirm',{
   expected_revision:17,idempotency_key:'exact-key',preview_digest:'a'.repeat(64),...extra});
  check('client facts rejected '+Object.keys(extra)[0],()=>{assert.equal(response.status,400);assert.equal(calls.length,before);});
 }
 let before=calls.length;let denied=await request(origin,'/preview',{expected_revision:17},false);
 check('unauthenticated caller never reaches bounded authority',()=>{assert.equal(denied.status,401);assert.equal(calls.length,before);});
 revoked=true;denied=await request(origin,'/confirm',{expected_revision:17,idempotency_key:'exact-key',preview_digest:'a'.repeat(64)});
 check('revoked manager never reaches bounded authority',()=>{assert.equal(denied.status,403);assert.equal(calls.length,before);});revoked=false;
 delegated=true;denied=await request(origin,'/preview',{expected_revision:17});
 check('a current delegated named manager cannot enter the owner dated-transition controller',()=>{assert.equal(denied.status,403);assert.equal(calls.length,before);});delegated=false;
 const disabled=await start(null);const unavailable=await request(disabled,'/preview',{expected_revision:17});
 check('default production configuration fails closed with precise missing adapter',()=>{
  assert.equal(unavailable.status,503);assert.equal(unavailable.body.code,'dated_transition_store_unavailable_requires_bounded_database_adapter');assert.equal(calls.length,before);
 });
 // Commit alone cannot produce a successful HTTP response while this request's
 // release is pending. A failed release preserves the identity of the original.
 const started=Promise.withResolvers(),released=Promise.withResolvers();
 let releases=0;
 const stalled=await start(syntheticController,{supabase:leaseStore(()=>{
  releases++;started.resolve();return released.promise;
 })});
 const originalKey='dated / original';
 const confirmBody={expected_revision:17,idempotency_key:originalKey,preview_digest:'a'.repeat(64)};
 let answered=false;
 const delayed=request(stalled,'/confirm',confirmBody).then(value=>{answered=true;return value;});
 await started.promise;
 await new Promise(resolve=>setImmediate(resolve));
 check('controller finished but HTTP waits for exact release',()=>{assert.equal(answered,false);assert.equal(releases,1);});
 released.resolve(false);
 const uncertain=await delayed;
 check('completed controller and unconfirmed release identify original confirmation',()=>{
  assert.equal(uncertain.status,503);assert.equal(uncertain.body.code,'static_weekly_recurring_mutation_lease_release_unknown');
  assert.equal(uncertain.body.operation_outcome,'accepted');assert.equal(uncertain.body.idempotency_key,originalKey);
  assert.equal(uncertain.body.status_path,'/static-weekly/dated-transition/operations/dated%20%2F%20original');
 });
 const countsBeforeStatus=calls.length;
 const recovery=await request(stalled,'/operations/'+encodeURIComponent(originalKey));
 check('checking the original receipt does not submit another confirm or acquire a mutation lease',()=>{
  assert.equal(recovery.status,200);assert.equal(releases,1);assert.equal(calls.length,countsBeforeStatus+1);
  assert.equal(calls.at(-1).method,'status');assert.equal(calls.at(-1).request.idempotencyKey,originalKey);
 });
 for(const key of ['.','..']){
  const failed=await request(stalled,'/confirm',{...confirmBody,idempotency_key:key});
  const read=await request(stalled,failed.body.status_path.substring('/static-weekly/dated-transition'.length));
  check('browser-safe receipt for '+JSON.stringify(key),()=>{
   assert.equal(failed.status,503);assert.equal(read.status,200);assert.equal(calls.at(-1).request.idempotencyKey,key);
  });
 }
 // Exercise normal runtime construction including the actual dated controller,
 // SQL adapter, actor validation, restore fence and transaction owner.
 const reachedLock=Promise.withResolvers(),lockResult=Promise.withResolvers();
 const sql=[],discarded=[],actorChecks=[];
 let expire,ended=0,sqlReleases=0,blockLock=true;
 const database={async connect(){return {
  async query(statement,args){
   sql.push(statement);
   if(statement.includes('custodial_action_actor_v1')){
    actorChecks.push(args);return {rows:[{result:{manager_id:args[0],credential_id:args[1],device_id:args[2],owner:true}}]};
   }
   if(statement.includes('pg_advisory_xact_lock')&&blockLock){reachedLock.resolve();return lockResult.promise;}
   if(statement.includes('custodial_dated_control')){
    const data=args[0]==='snapshot'?{authorizedManagerId:principal.manager_id}:null;
    return {rows:[{data}]};
   }
   return {rows:[]};
  },
  async end(){ended++;},release(error){discarded.push(Boolean(error));}
 };}};
 const bounded=await start(undefined,{controlPlane:null,database,
  managerOperationClock:{setTimer(callback){expire=callback;return {unref(){}};},clearTimer(){}},
  supabase:leaseStore(()=>{sqlReleases++;return true;})});
 let timeoutAnswered=false;
 const interrupted=request(bounded,'/rollback',{expected_revision:18,idempotency_key:'held-rollback',
  publication_id:'fixture-publication',projection_id:'fixture-projection'}).then(value=>{timeoutAnswered=true;return value;});
 await reachedLock.promise;expire();
 await new Promise(resolve=>setImmediate(resolve));
 check('expiry closes held SQL and retains the lease until query settlement',()=>{
  assert.equal(ended,1);assert.equal(timeoutAnswered,false);assert.equal(sqlReleases,0);
  assert.ok(sql.some(statement=>statement.includes('custodial_begin_application_mutation')));
  assert.ok(sql.some(statement=>statement.includes('statement_timeout')&&!statement.includes('120000')));
  assert.equal(actorChecks[0][0],principal.manager_id);
 });
 lockResult.reject(Object.assign(new Error('connection terminated'),{code:'08006'}));
 const aborted=await interrupted;
 check('interrupted transaction rolls back, is discarded, and points to the original status',()=>{
  assert.equal(aborted.status,503);assert.equal(aborted.body.operation_outcome,'unknown');
  assert.equal(aborted.body.status_path,'/static-weekly/dated-transition/operations/held-rollback');
  assert.equal(sqlReleases,1);assert.deepEqual(discarded,[true]);assert.ok(sql.includes('rollback'));
  assert.ok(!sql.includes('commit'));assert.ok(!sql.some(statement=>statement.includes('custodial_dated_control')));
 });
 blockLock=false;
 const exactStatus=await request(bounded,'/operations/held-rollback');
 check('original lookup uses authenticated fenced transaction without writing or acquiring a mutation lease',()=>{
  assert.equal(exactStatus.status,200);assert.equal(exactStatus.body.data.state,'NOT_FOUND');assert.equal(sqlReleases,1);
  assert.deepEqual(discarded,[true,false]);assert.equal(actorChecks.length,3);
  assert.ok(sql.includes('commit'));assert.ok(sql.some(statement=>statement.includes('custodial_dated_control')));
 });
 console.log(JSON.stringify({status:'PASS',checks:checks.length,scope:'actual runtime named-manager authorization and exact bounded route wiring with synthetic authority; no SQL/phone proof',productionWritten:false,checksPassed:checks}));
}finally{await Promise.all(servers.map(s=>new Promise((resolve,reject)=>s.close(e=>e?reject(e):resolve()))));}
