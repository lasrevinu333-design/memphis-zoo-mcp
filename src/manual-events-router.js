import express from 'express';
import {createManualEventBridge,validateManualEventInput} from './auth/manual-events-operation.mjs';
import {isCustodialLeadershipManagementSession} from './auth/manager-permissions.js';
import {retiredEventIntake} from './shared-events-feed.js';

function binding(req){
 const s=req.memphisAuth;
 if(!isCustodialLeadershipManagementSession(s)||!s.token||!(Date.parse(s.expires_at)>Date.now()))return null;
 return JSON.stringify([s.manager_id,s.credential_id,s.device_id,s.token,s.expires_at,s.access_level,s.read_only,
  s.claimed_manager_id,s.custodial_security_epoch,s.permissions.policyVersion]);
}

// Existing manager/device-bound receipts remain readable. No new intake.
export function createManualEventsRouter({requireOpsManagerAuth,bridge=createManualEventBridge()}){
 if(typeof requireOpsManagerAuth!=='function'||typeof bridge!=='function')throw new TypeError('Manual event authority dependencies are required.');
 const router=express.Router();
 router.use((_req,res,next)=>{res.setHeader('Cache-Control','private, no-store');res.setHeader('Vary','Authorization, Cookie, X-Device-Id');next();},requireOpsManagerAuth);
 router.get('/operation/:operationId',async(req,res)=>{
  if(req.method!=='GET')return retiredEventIntake(req,res);
  const denied=()=>res.status(403).json({ok:false,error:'Current manager access is required.'});
  const original=binding(req);if(!original)return denied();
  try{
   const input=validateManualEventInput({kind:'status',operation_id:req.params.operationId});
   const data=await bridge(req,input);
   if(binding(req)!==original)return denied();
   // Re-run the live registry check before returning an earlier receipt.
   await requireOpsManagerAuth(req,res,()=>{
    if(binding(req)!==original)return denied();
    res.json({ok:true,data});
   });
  }catch(e){
   if(!res.headersSent&&!res.writableEnded)res.status([403,422].includes(e?.status)?e.status:503).json({
    ok:false,error:'Original event receipt could not be confirmed.',state:'OUTCOME_UNKNOWN',retry_safe:false});
  }
 });
 router.use(retiredEventIntake);
 return router;
}
