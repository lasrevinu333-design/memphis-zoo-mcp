import assert from 'node:assert/strict';import express from 'express';import{createGeminiConsoleRouter}from'../src/gemini-console-api.js';
const id=n=>'b8000000-0000-4000-8000-'+String(n).padStart(12,'0');let cases=0;
for(const action of ['create','patch','delete'])for(const mode of ['stable','before-write','after-write','replace-after-write','write-error','fallback-lost','signal-only']){
 if(mode==='fallback-lost'&&action!=='create')continue;
 let active=true,writes=0,reads=0,replacements=0,request;const controller=new AbortController();
 const actor={role:'ops_manager',manager_id:id(2),credential_id:id(3),device_id:'SYNTHETIC',roles:['OPS_MANAGER'],access_level:'full_access',read_only:false};
 const lose=()=>{active=false;if(mode==='replace-after-write')request.restoreMutationLease={assertActive(){replacements++}}};
 const supabase={from(){let values;const run=async()=>{if(values){assert.equal(active,true);writes++;if(['after-write','replace-after-write'].includes(mode))lose();if(mode==='signal-only')controller.abort(Error('synthetic original lease aborted'));return{data:mode==='fallback-lost'?null:{...values,conversation_id:id(7)},error:mode==='write-error'?Error('SYNTHETIC_PRIVATE'):null}}reads++;if(mode==='before-write'||mode==='fallback-lost')lose();return{data:{conversation_id:id(7),owner_manager_id:actor.manager_id,title:'original'},error:null}};return{select(){return this},eq(){return this},neq(){return this},update(v){values=v;return this},upsert(v){values=v;return this},maybeSingle:run,single:run,then(a,b){return run().then(a,b)}}}};
 const app=express();app.use(express.json());app.use('/gemini-api',createGeminiConsoleRouter({supabase,requireOpsManagerAuth(req,_res,next){request=req;req.memphisAuth=actor;if(action==='create'&&mode==='before-write')lose();req.restoreMutationLease={signal:controller.signal,assertActive(){if(!active)throw Error('synthetic original lease lost')}};next()}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));try{const r=await fetch('http://127.0.0.1:'+server.address().port+'/gemini-api/conversations'+(action==='create'?'':'/'+id(7)),{method:action==='create'?'POST':action==='patch'?'PATCH':'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_operation_id:id(7),title:'synthetic',draft_text:'draft'})}),body=await r.json();assert.equal(replacements,0);assert.ok(writes<=1);if(mode==='stable'){assert.equal(r.status,200);assert.equal(writes,1)}else{assert.notEqual(r.status,200);if(mode==='before-write')assert.equal(writes,0);if(mode!=='write-error'){assert.equal(body.code,'conversation_mutation_unconfirmed');assert.equal(body.retryable,false);assert.equal(body.data.conversation_id,id(7));assert.equal(body.data.metadata_mutation,mode==='before-write'?'not_attempted':'confirmed')}}assert.doesNotMatch(JSON.stringify(body),/SYNTHETIC_PRIVATE/);cases++;console.log(JSON.stringify({action,mode,result:'PASS',writes,reads}));}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
}
for(const mode of ['stable','lost']){let active=true,writes=0;const actor={role:'ops_manager',manager_id:id(2),credential_id:id(3),device_id:'SYNTHETIC',read_only:false,auth_mode:'custodial_leadership_pin',actor_kind:'CUSTODIAL_LEADERSHIP_COHORT',owner:false,custodial_management_admin:true,permissions:{schema:'custodial.manager-permissions.v1',read:true,owner:false,custodialManagementAdmin:true,policyVersion:1}};const app=express();app.use(express.json());app.use('/gemini-api',createGeminiConsoleRouter({supabase:{from(){throw Error('cohort create cannot use direct legacy writer')}},requireOpsManagerAuth(req,_res,next){req.memphisAuth=actor;req.restoreMutationLease={assertActive(){if(!active)throw Error('synthetic original lease lost')}};next()},leadershipBridge:async(_req,action)=>{if(action==='gemini_context')return{conversationIds:[]};assert.equal(action,'gemini_conversation');writes++;if(mode==='lost')active=false;return{conversation_id:id(7)}}}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));try{const r=await fetch('http://127.0.0.1:'+server.address().port+'/gemini-api/conversations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_operation_id:id(7)})});assert.equal(r.status,mode==='stable'?200:503);assert.equal(writes,1);cases++;console.log(JSON.stringify({action:'cohort-create',mode,result:'PASS'}));}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}}
for (const scenario of ['own','foreign','extra-field','deleted','older-active','foreign-full']) {
 const actor={role:'ops_manager', manager_id:id(2),credential_id:id(3),device_id:'SYNTHETIC',read_only:false,
   auth_mode:'custodial_leadership_pin',actor_kind:'CUSTODIAL_LEADERSHIP_COHORT', owner:false,custodial_management_admin:true,
   permissions:{schema:'custodial.manager-permissions.v1',read:true,owner:false,custodialManagementAdmin:true,policyVersion:1}};
 const row={conversation_id:id(7),owner_manager_id:id(2),status:scenario==='deleted'?'deleted':scenario==='older-active'?'active':'archived'};let writes=0;
 const app=express();app.use(express.json());
 app.use('/gemini-api',createGeminiConsoleRouter({
   requireOpsManagerAuth(req,_res,next){req.memphisAuth=actor;next();},
   leadershipBridge:async(_req,action,input)=>{
     assert.equal(action,'gemini_context');
     if (input.conversation_id && scenario==='older-active') {assert.equal(input.conversation_id,row.conversation_id);return {conversationIds:[]};}
     if (input.conversation_id) throw Object.assign(Error('Archived exact ID is inactive'),{status:403});
     return {conversationIds:scenario==='own'?[row.conversation_id]:['older-active','foreign-full'].includes(scenario)?Array.from({length:100},(_,i)=>id(i+100)):[]};
   },
   supabase:{from(){let patch;const fields={};const q={select(){return q;},eq(k,v){fields[k]=v;return q;},neq(){return q;},
     update(value){patch=value;return q;},maybeSingle:async()=>({data:{...row}}),
     single:async()=>{assert.deepEqual(fields,{conversation_id:id(7),owner_manager_id:id(2),status:row.status});
       assert.equal(patch.status,'active');writes++;return {data:{...row,...patch}};}};return q;}}
 }));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 try{
   const response=await fetch('http://127.0.0.1:'+server.address().port+'/gemini-api/conversations/'+row.conversation_id,{
     method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(scenario==='extra-field'?{status:'active',title:'changed'}:{status:'active'})});
   const allowed=['own','older-active'].includes(scenario);assert.equal(response.status,allowed?200:403);assert.equal(writes,allowed?1:0);cases++;
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
}
console.log(JSON.stringify({suite:'conversation-original-lease',cases,result:'PASS',actual_HTTP:true,synthetic_stores:true}));
