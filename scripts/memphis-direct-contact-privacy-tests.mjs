import assert from 'node:assert/strict';
import {createMessagingRouter} from '../src/messaging-api.js';
const user='10000000-0000-4000-8000-000000000001',bot='10000000-0000-4000-8000-000000000002',message='20000000-0000-4000-8000-000000000001',thread='30000000-0000-4000-8000-000000000001',manager='40000000-0000-4000-8000-000000000001';
let handler,mode='employee',prompt='How do I contact the custodial manager?',sent,queries=[],checks=0;
createMessagingRouter({runReadOnlySql:async sql=>{
 queries.push(sql);
 if(sql.includes('sch_service_date'))return [{service_date:'2026-11-23'}];
 if(sql.includes('from public.msg_users u')&&sql.includes('join public.ops_manager_managers')){
  return [{msg_user_id:user,user_active:mode!=='inactive',ops_manager_id:mode.includes('manager')||mode==='unapproved-role'?manager:null,
   manager_id:manager,display_name:'Synthetic Manager',roles:mode==='unapproved-role'?['EMPLOYEE']:['OPS_MANAGER'],
   active:mode!=='revoked-manager',revoked_at:mode==='revoked-manager'?'2026-01-01T00:00:00Z':null,is_system_principal:false}];
 }
 if(sql.includes('msg_get_user_by_device'))return [{role:mode==='guest'?'guest':'employee',msg_user_id:mode==='mismatched-user'?bot:user}];
 if(sql.includes('from public.ops_manager_weekly_schedules')){
  assert.match(sql,/where s.active = true/);assert.match(sql,/%Brandy%/);assert.doesNotMatch(sql,/c\.phone/);
  return [{display_name:'Brandy Fixture',role_title:'Operations Manager',day_of_week:1,shift_start:'07:00',shift_end:'15:00'}];
 }
 if(sql.includes('from public.internal_ops_contacts')){
  assert.match(sql,/where active = true/);checks++;
  if(mode==='employee'){assert.doesNotMatch(sql,/\bnotes\b/);checks++;}
  return [{display_name:'Synthetic Contact',role_title:'Custodial Manager',phone:'555-0199',active:true}];
 }
 if(sql.includes('where client_message_id'))return [];
 if(sql.includes('from public.msg_messages m')&&sql.includes('where m.id ='))return [{id:message,sender_user_id:user,thread_id:thread,device_id:'SYNTHETIC',body:prompt,metadata_json:{role:'manager',manager_id:manager}}];
 if(sql.includes('msg_get_memphis_user_id'))return [{memphis_user_id:bot}];
 return [];
},runRpc:async(name,args)=>{
 if(name==='msg_send_message'){sent=args;return {id:'50000000-0000-4000-8000-000000000001'};}
 assert.match(name,/^msg_.*context$/);return null;
},registerOperationalJobHandler:(name,fn)=>{assert.equal(name,'memphis_bot_reply');handler=fn;},buildHealthPayload:()=>({}),appVersion:'synthetic',releaseId:'synthetic',contractVersion:'synthetic'});
for(mode of ['employee','revoked-manager','unapproved-role','manager','inactive','mismatched-user','guest']){
 queries=[];sent=null;await handler({source_id:message});
 assert.ok(sent);checks++;
 const allowed=['employee','manager'].includes(mode);
 if(allowed){assert.match(sent.p_body,/Synthetic Contact/);assert.match(sent.p_body,/555-0199/);checks+=2;}
 else{assert.doesNotMatch(sent.p_body,/Synthetic Contact|555-0199/);assert.ok(!queries.some(q=>q.includes('from public.internal_ops_contacts')));checks+=2;}
 assert.ok(queries.some(q=>q.includes('join public.ops_manager_managers')));checks++;
 assert.equal(sent.p_sender_user_id,bot);checks++;
 assert.equal(sent.p_client_message_id,`memphis-reply:${message}`);checks++;
}
mode='employee';
for(prompt of ['What days does Brandy work?','Can you help me find what days Brandy works?']){
 queries=[];await handler({source_id:message});assert.match(sent.p_body,/Brandy Fixture.*Monday, 07:00-15:00/);
 assert.doesNotMatch(sent.p_body,/555-|I can help with/);assert.equal(queries.some(q=>q.includes('from public.internal_ops_contacts')),false);checks+=3;
}
for(prompt of ["What's Brandy's phone number?", "Can you help me find Brandy's phone number?"]){
 queries=[];await handler({source_id:message});assert.match(sent.p_body,/Synthetic Contact.*555-0199/);
 assert.equal(queries.some(q=>q.includes('from public.ops_manager_weekly_schedules')),false);checks+=2;
}
for(prompt of ['Help!','What can you do?','List your commands']){
 queries=[];await handler({source_id:message});assert.match(sent.p_body,/I can help with Memphis Zoo/);
 assert.equal(queries.some(q=>/from public\.(?:ops_manager_weekly_schedules|internal_ops_contacts)/.test(q)),false);checks+=2;
}
prompt='Any open tickets for Jennifer today?';queries=[];await handler({source_id:message});
assert.ok(queries.some(q=>q.includes('from public.v_open_maintenance_tickets')));
assert.equal(queries.some(q=>/from public\.(?:ops_manager_weekly_schedules|internal_ops_contacts)/.test(q)),false);checks+=2;
mode='guest';prompt='What days does Brandy work?';queries=[];await handler({source_id:message});
assert.doesNotMatch(sent.p_body,/Brandy Fixture|07:00/);assert.equal(queries.some(q=>q.includes('from public.ops_manager_weekly_schedules')),false);checks+=2;
console.log(JSON.stringify({status:'PASS',checks,scope:'actual durable Memphis job through shared current-identity responder with synthetic SQL/RPC; approved employee work contacts, no provider or actual directory access'}));
