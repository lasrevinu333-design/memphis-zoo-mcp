import express from 'express';

// Schedule facts are server-owned. Never fall back to the weekly mutators.
export function createDatedTransitionManagerRouter({controller,requireManagerWrite,namedManager,manager,respond}){
 const router=express.Router();router.use(requireManagerWrite,namedManager);
 const exact=(body,keys)=>{
  if(!body||typeof body!=='object'||Array.isArray(body)
   ||Object.keys(body).length!==keys.length||keys.some(k=>!Object.hasOwn(body,k)))
   throw Object.assign(new Error('dated_transition_request_invalid'),{code:'dated_transition_request_invalid'});
 };
 function reportError(req,res,error,{unavailable,operationCompleted}){
  const raw=String(error?.code||'');
  const dated=raw.startsWith('dated_transition_');
  const unavailableStorage=unavailable||raw==='static_weekly_recurring_operation_deadline_invalid';
  const code=dated||unavailableStorage?raw:'dated_transition_invalid_request_or_state';
  const status=unavailableStorage||code.includes('unavailable')?503:code.includes('not_authorized')||raw==='42501'?403:
   /conflict|preview_mismatch|existing_occurrences|rollback_identity/.test(code)?409:400;
  const key=['/confirm','/rollback'].includes(req.route.path)?req.body?.idempotency_key:null;
  const original=status===503&&typeof key==='string'&&key.trim()&&key.length<=200&&key.isWellFormed()
   ?{idempotency_key:key,operation_outcome:operationCompleted?'accepted':'unknown',
     status_path:'/static-weekly/dated-transition/operations/'+(key==='.'||key==='..'?'key?original='+key:encodeURIComponent(key))}:{};
  res.status(status).json({ok:false,code,...original});
 }
 const dispatch=(method,work)=>respond(async req=>{
  if(typeof controller?.[method]!=='function')throw Object.assign(new Error('Dated transition store unavailable.'),
   {code:'dated_transition_store_unavailable_requires_bounded_database_adapter'});
  const principal=manager(req);
  return work(req,{managerId:principal?.manager_id});
 },reportError);
 router.post('/preview',dispatch('preview',async(req,actor)=>{
  exact(req.body,['expected_revision']);return controller.preview({manager:actor,expectedRevision:req.body.expected_revision});
 }));
 router.post('/confirm',dispatch('confirm',async(req,actor)=>{
  exact(req.body,['expected_revision','idempotency_key','preview_digest']);
  return controller.confirm({manager:actor,expectedRevision:req.body.expected_revision,
   idempotencyKey:req.body.idempotency_key,previewDigest:req.body.preview_digest});
 }));
 router.get('/operations/:key',dispatch('status',async(req,actor)=>{
  // Browsers normalize dot-only path segments before sending the request.
  if(req.params.key==='key'&&Object.keys(req.query).length===1&&['.','..'].includes(req.query.original))
   return controller.status({manager:actor,idempotencyKey:req.query.original});
  if(Object.keys(req.query).length)throw Object.assign(new Error('dated_transition_request_invalid'),{code:'dated_transition_request_invalid'});
  return controller.status({manager:actor,idempotencyKey:req.params.key});
 }));
 router.post('/rollback',dispatch('rollback',async(req,actor)=>{
  exact(req.body,['expected_revision','idempotency_key','publication_id','projection_id']);
  return controller.rollback({manager:actor,expectedRevision:req.body.expected_revision,
   idempotencyKey:req.body.idempotency_key,publicationId:req.body.publication_id,projectionId:req.body.projection_id});
 }));
 return router;
}
