import assert from 'node:assert/strict';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';

const unavailable=cause=>Object.assign(new Error('dated_transition_database_adapter_unavailable'),{
 code:'dated_transition_database_adapter_unavailable',cause});
function connectionFailure(error){
 const code=String(error?.code||'').toUpperCase(),message=String(error?.message||'').toLowerCase();
 return code.startsWith('08')||['ECONNRESET','ECONNREFUSED','EPIPE','ETIMEDOUT','53300','53400','57P01','57P02','57P03'].includes(code)
  ||['connection terminated','connection error','not queryable','timeout exceeded when trying to connect'].some(s=>message.includes(s));
}

export function createDatedTransaction({database,bindRequest=null}){
 if(typeof database?.connect!=='function')throw Error('dated_transition_database_required');
 return async function transaction(work){
  let client;
  try{client=await database.connect();}catch(error){if(connectionFailure(error))throw unavailable(error);throw error;}
  let begun=false,asynchronousConnectionError=null,discardClientError=null;
  const onConnectionError=error=>{asynchronousConnectionError ||= error instanceof Error?error:new Error('Database connection unavailable.');};
  client.on?.('error',onConnectionError);
  try{
   await client.query('begin');begun=true;
   await client.query('set local role static_weekly_control_plane');
   await client.query("set local statement_timeout = '120000ms'");
   // Drain the COMPLETE transaction before disaster restore, including source
   // reads and authority locking. Do not wait for stage/rollback to fence it.
   await client.query('select public.custodial_begin_application_mutation()');
   // Same top-level lock as existing weekly authority. Snapshot after waiting.
   await client.query('select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1,0))',['memphis-static-weekly-authority']);
   async function call(operation,args={}){
    if(bindRequest)await bindRequest(client);
    const result=await client.query('select public.custodial_dated_control($1,$2::jsonb) as data',
     [operation,JSON.stringify(args)]);
    return result.rows[0]?.data;
   }
   const result=await work(call);
   if(asynchronousConnectionError)throw asynchronousConnectionError;
   if(bindRequest)await bindRequest(client);
   await client.query('commit');begun=false;
   if(asynchronousConnectionError)throw asynchronousConnectionError;
   return result;
  }catch(error){
   let rollbackError=null;
   if(begun)await client.query('rollback').catch(e=>{rollbackError=e;});
   const broken=asynchronousConnectionError||(connectionFailure(error)?error:null)||(connectionFailure(rollbackError)?rollbackError:null);
   if(broken){discardClientError=broken;throw unavailable(broken);}
   if(error?.code==='42883'||error?.code==='3F000')throw unavailable(error);
   throw error;
  }finally{client.removeListener?.('error',onConnectionError);client.release(discardClientError||asynchronousConnectionError||undefined);}
 };
}

// Only the identity of the already saved publication is needed. Its rows
// come from the locked record, never from a second local schedule.
const planDigest='89f600b965259f6bbf30488ff5eef2a6d754b3cbd0072f00419b318245e9459d';
const phonePdfRevision='ee75f76a21e0d3a82291b8c720b5548532e1f168f1941a0cd74e80662302bd08';
const daysDigest='f70d7c1554e815c3a43567b12e679f259bab84daddd88d5c6c65e0bd8ab2115c';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const fail=code=>Object.assign(new Error(code),{code});

function savedIdentity(manager,key){
 if(!uuid.test(manager?.managerId||''))throw fail('dated_transition_named_manager_required');
 if(typeof key!=='string'||!key.trim()||key.length>200)throw fail('dated_transition_idempotency_key_required');
 return manager.managerId.toLowerCase();
}

export function openSavedTransitionRecovery(database,options={}){
 const transaction=createDatedTransaction({...options,database});
 function authorized(managerId,work){
  return transaction(async call=>{
   const state=await call('snapshot',{managerId,authorityOnly:true});
   if(state?.authorizedManagerId!==managerId)throw fail('dated_transition_manager_not_authorized');
   return work(state,(op,args)=>call(op,{managerId,...args}));
  });
 }
 return {
  async status({manager,idempotencyKey}){
   const managerId=savedIdentity(manager,idempotencyKey);
   return authorized(managerId,async(_state,call)=>{
    const receipt=await call('receipt',{key:idempotencyKey});
    if(!receipt)return {state:'NOT_FOUND',phoneDeliveryState:'PENDING'};
    const current=await call('current',{planDigest});
    return {operationReceipt:structuredClone(receipt.response),effectivePublicationCurrent:
     current?.publicationId===receipt.response.publicationId&&current?.projectionId===receipt.response.projectionId,
     phoneDeliveryState:'PENDING'};
   });
  },
  async rollback({manager,expectedRevision,idempotencyKey,publicationId,projectionId}){
   const managerId=savedIdentity(manager,idempotencyKey);
   if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw fail('dated_transition_revision_required');
   const request={operation:'rollback',managerId,expectedRevision,idempotencyKey,publicationId,projectionId,
    planDigest,phonePdfRevision,previewDigest:null};
   return authorized(managerId,async(state,call)=>{
    const prior=await call('receipt',{key:idempotencyKey});
    if(prior){
     assert.deepEqual(prior.request,request,'dated transition idempotency conflict');
     return {...structuredClone(prior.response),replayed:true,effectivePublicationCurrent:false};
    }
    if(state.authorityRevision!==expectedRevision)throw fail('dated_transition_revision_conflict');
    const current=await call('current',{planDigest});
    if(current?.persistenceStatus!=='PERSISTED'||!uuid.test(current.publicationId||'')||!uuid.test(current.projectionId||'')
       ||current.planDigest!==planDigest||current.phonePdfRevision!==phonePdfRevision)
     throw fail('dated_transition_persisted_identity_mismatch');
    if(current.publicationId!==publicationId||current.projectionId!==projectionId)
     throw fail('dated_transition_rollback_identity_mismatch');
    assert.ok(Array.isArray(current.days)&&digest(current.days)===daysDigest,'dated transition persisted rows mismatch');
    const response=await call('rollback',{request});
    if(response?.state!=='ROLLED_BACK'||response.revision!==expectedRevision+1
       ||response.phoneDeliveryState!=='PENDING'||response.affectedPhonesUpdated!==false
       ||response.publicationId!==publicationId||response.projectionId!==projectionId
       ||response.planDigest!==planDigest||response.phonePdfRevision!==phonePdfRevision
       ||await call('current',{planDigest})!==null)throw fail('dated_transition_rollback_receipt_mismatch');
    return structuredClone(response);
   });
  },
 };
}
