import {randomUUID} from 'node:crypto';
import express from 'express';
import {isCustodialLeadershipManagementSession} from './manager-permissions.js';
const fault=(code,status=403)=>Object.assign(new Error(code),{code,status});
const path='/custodial-leadership-internal/manual-events';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).sort().join(',')===[...keys].sort().join(',');
export function validateManualEventInput(input){
 if(!exact(input,['kind','operation_id'])||input.kind!=='status'||!uuid(input.operation_id))throw fault('invalid_manual_event_request',422);
 return {kind:'status',operation_id:input.operation_id};
}
function originalReceipt(result,operationId){
 if(!object(result)||result.operation_id!==operationId||!['SAVED','NOT_SAVED','OUTCOME_UNKNOWN'].includes(result.state)
  ||result.state!=='OUTCOME_UNKNOWN'&&(typeof result.request_digest!=='string'||!/^[a-f0-9]{64}$/.test(result.request_digest))
  ||result.state==='SAVED'&&(!uuid(result.event?.id)||!Number.isSafeInteger(result.event.revision)||result.event.revision<1)
  ||result.state==='NOT_SAVED'&&!['EVENT_CHANGED','REVIEW_REQUIRED'].includes(result.rejection_code))
  throw fault('manual_event_readback_unavailable',503);
 return result;
}
export function createManualEventOperation({database,service,verifyTransaction,requestId=randomUUID}){
 if(!database?.connect||typeof service?.authenticateManagerSessionToken!=='function'||typeof verifyTransaction!=='function')throw fault('manual_event_authority_unavailable',503);
 let outstanding=0;
 return async({token,csrfToken,input})=>{
  const selected=validateManualEventInput(input);
  const verified=await service.authenticateManagerSessionToken({token,csrf:csrfToken,requireCsrf:false});
  const manager=verified.managerSession;
  if(!isCustodialLeadershipManagementSession(manager)||manager.identity_assurance!=='SELF_ASSERTED_NAME'||manager.individual_identity_verified!==false)throw fault('manual_event_authority_denied');
  if(outstanding>=4)throw fault('manual_event_busy',503);
  outstanding++;let client,commitStarted=false;
  try{
   client=await database.connect();await client.query('begin');await client.query('set local role static_weekly_control_plane');
   await client.query("set local statement_timeout='5000ms'");await client.query("set local lock_timeout='5000ms'");
   const originalRequestId=requestId();const actor=await verifyTransaction(client,{manager:{...manager,token},leadershipRequestId:originalRequestId});
   if(actor?.policy_version!==manager.permissions.policyVersion||actor.claimed_account_id!==manager.claimed_manager_id||actor.request_id!==originalRequestId
    ||actor.identity_assurance!=='SELF_ASSERTED_NAME'||actor.individual_identity_verified!==false)throw fault('manual_event_authority_denied');
   const r=await client.query('select public.custodial_leadership_manual_event_operation_v1($1::uuid,$2::uuid,$3::text,$4::text,$5::jsonb) as result',
    [manager.manager_id,manager.credential_id,manager.device_id,'status',JSON.stringify({operation_id:selected.operation_id})]);
   if(r.rows?.length!==1)throw fault('manual_event_readback_unavailable',503);
   const result=originalReceipt(r.rows[0].result,selected.operation_id);
   // Keep the verified cohort and policy locks through commit.
   commitStarted=true;await client.query('commit');return result;
  }catch(e){if(client)await client.query('rollback').catch(()=>{});if(commitStarted)throw fault('manual_event_outcome_unconfirmed',503);throw e;}
  finally{client?.release();outstanding--;}
 };
}
export function installManualEventCompanion({router,database,service,verifyTransaction,requireOrigin,token}){
 const operation=database?.connect?createManualEventOperation({database,service,verifyTransaction}):null;
 router.post(path,express.json({limit:'80kb'}),async(req,res)=>{
  try{
   const b=req.body;if(!exact(b,['csrfToken','input','origin'])||typeof b.origin!=='string'||typeof b.csrfToken!=='string')throw fault('invalid_manual_event_request',422);
   const input=validateManualEventInput(b.input);requireOrigin(b.origin);
   if(!operation)throw fault('manual_event_authority_unavailable',503);
   const data=await operation({token:token(req),csrfToken:b.csrfToken,input});res.set('Cache-Control','no-store').json({ok:true,data});
  }catch(e){res.set('Cache-Control','no-store').status([403,422].includes(e.status)?e.status:503).json({ok:false,error:'Manual event result could not be confirmed.',state:'OUTCOME_UNKNOWN',retry_safe:false});}
 });
}
export function createManualEventBridge({env=process.env,fetchImpl=fetch}={}){
 return async(req,input)=>{
  if(env.CUSTODIAL_LEADERSHIP_PIN_ENABLED!=='true'||!isCustodialLeadershipManagementSession(req.memphisAuth))throw fault('manual_event_authority_denied');
  const selected=validateManualEventInput(input);
  try{
   const u=new URL(String(env.STATIC_WEEKLY_CONTROL_PLANE_PUBLIC_URL||''));
   if(u.username||u.password||u.pathname!=='/'||u.search||u.hash||(u.protocol!=='https:'&&!(env.CUSTODIAL_LEADERSHIP_ALLOW_LOOPBACK_TEST==='true'&&u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))))throw Error();
   const response=await fetchImpl(u.origin+path,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json',Authorization:'Bearer '+req.memphisAuth.token},body:JSON.stringify({input:selected,origin:String(req.get?.('Origin')||''),csrfToken:String(req.get?.('X-CSRF-Token')||'')})});
   const reader=response.body?.getReader();if(!reader)throw Error();const chunks=[];let n=0;
   try{for(;;){const p=await reader.read();if(p.done)break;n+=p.value.byteLength;if(n>1048576)throw Error();chunks.push(Buffer.from(p.value));}}
   finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(!response.ok||body?.ok!==true||!object(body.data))throw Error();
   return originalReceipt(body.data,selected.operation_id);
  }catch{throw fault('manual_event_outcome_unconfirmed',503);}
 };
}
