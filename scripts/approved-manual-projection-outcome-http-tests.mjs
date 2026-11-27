import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createOpsManagerSession} from '../src/auth/shared-access-auth.js';
import {createStaticWeeklyControlPlaneRuntime} from '../src/static-weekly-control-plane-runtime.js';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';

const env={NODE_ENV:'test',SUPABASE_URL:'https://projection-outcome.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture',
  OPS_MANAGER_SESSION_SECRET:'synthetic-projection-outcome-secret-0123456789'};
const manager={manager_id:'10000000-0000-4000-8000-000000000051',display_name:'Fixture Manager',
  roles:['OPS_MANAGER','CUSTODIAL_MANAGER'],active:true,is_system_principal:false,system_key:'eric_custodial_manager'};
const credentialId='10000000-0000-4000-8000-000000000053',deviceId='fixture-device';
const session=createOpsManagerSession({credentialId,deviceId,manager,authMode:'trusted_device',accessLevel:'full_access',maximumAccessLevel:'full_access',env});
let revoked=false;
const store={async find(){return {credential_id:credentialId,device_id:deviceId,max_access_level:'full_access',
  created_at:new Date(Date.now()-60000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),
  revoked_at:revoked?new Date().toISOString():null,manager_id:manager.manager_id,manager};}};
const original=key=>({request:{idempotencyKey:key},receipt:{projectionId:'10000000-0000-4000-8000-000000000077'},currentReadbackRepeated:false});
const reads=[],calls=[],leases=[];
const database={async connect(){return {async query(sql,args){
  calls.push(sql);
  if(sql.includes('custodial_action_actor_v1')){
    assert.deepEqual(args,[manager.manager_id,credentialId,deviceId,'full_access','regenerate_routes']);
    return {rows:[{result:{manager_id:manager.manager_id,credential_id:credentialId,device_id:deviceId,owner:true}}]};
  }
  if(sql.includes('static_weekly_read_manual_recurring_outcome')){
    assert.deepEqual(args,[manager.manager_id,args[1],credentialId,deviceId,'full_access']);
    reads.push(args[1]);return {rows:[{result:args[1]==='missing'?null:args[1]==='broken'?{}:original(args[1])}]};
  }
  return {rows:[]};
},release(){}};},async end(){}};
const controlPlane=createStaticWeeklyControlPlane({database});
const runtime=createStaticWeeklyControlPlaneRuntime({env,database,controlPlane,datedTransitionController:null,
  trustedDeviceStore:store,supabase:{async rpc(name){leases.push(name);throw Error('unexpected RPC');}}});
const server=createServer(runtime.app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
async function get(key,token=session.token){
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/static-weekly/projections/outcomes/'+key,
    {headers:token?{Authorization:'Bearer '+token}:{},signal:AbortSignal.timeout(3500)});
  return {status:response.status,data:(await response.json()).data};
}
try{
  for(const key of ['original projection','original rebuild','missing']){
    const r=await get(encodeURIComponent(key));assert.equal(r.status,200);
    assert.deepEqual(r.data,{state:key==='missing'?'NOT_FOUND':'ACCEPTED',idempotencyKey:key,
      original:key==='missing'?null:original(key),doesNotAuthorizeRetry:true});
  }
  assert.equal((await get('broken')).status,503);
  assert.equal((await get('missing?manager_id=override')).status,409);
  assert.equal((await get('missing',null)).status,401);
  revoked=true;assert.equal((await get('missing')).status,401);
  assert.deepEqual(reads,['original projection','original rebuild','missing','broken']);assert.deepEqual(leases,[]);
  assert.equal(calls.some(sql=>/static_weekly_(?:begin_manual_recurring|finalize|materialize|stage|finish|publish)|(?:insert into|update|delete from) public\./i.test(sql)),false);
  console.log('Passed original projection and rebuild receipts, missing and malformed outcomes, actor binding, request overrides, anonymous and revoked access, zero mutation leases and zero schedule writes.');
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await controlPlane.close();}
