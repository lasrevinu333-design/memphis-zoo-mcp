import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { ownedDockerTestContainer } from './owned-docker-test-container.mjs';
import { createInspectionFeedbackHandler, INSPECTION_FEEDBACK_JOB } from '../src/manager-inspection-feedback.js';
import { buildNativeAlertCandidate } from '../src/native-alert-two-stage.js';

const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
const catalog = JSON.parse(read('supabase/canonical/schema-fingerprint-input.json'));
const migrate = read('supabase/migrations/20261129170100_manager_inspection_feedback.sql');
const functions = name => catalog.functions.filter(x=>x.schema_name==='public'&&x.function_name===name)
  .map(x=>x.definition+';').join('\n');
const tableNames = [
  'employees','ops_manager_managers','msg_users','msg_device_assignments','msg_canonical_thread_pairs','msg_threads',
  'msg_thread_participants','msg_messages','msg_receipts','msg_thread_visibility','msg_message_deletions','devices',
  'device_auth_credentials','employee_push_registrations','operational_notification_jobs','event_push_instances',
  'employee_native_push_delivery_receipts','custodial_release_authority_restore_inventory','system_settings',
];
function columnDefinition(c) {
  const defaultClause=c.generated_kind ? `generated always as (${c.default_expression}) stored`
    : c.default_expression ? 'default '+c.default_expression : '';
  return [c.column_name,c.data_type,defaultClause,c.not_null?'not null':''].join(' ');
}
const columnsFor=name=>catalog.columns.filter(c=>c.schema_name==='public'&&c.table_name===name);
function createTable(name) {
  const constraints=catalog.constraints.filter(c=>c.schema_name==='public' && c.table_name===name && ['p','u'].includes(c.constraint_type));
  return `create table public.${name}(${columnsFor(name).map(columnDefinition).concat(constraints.map(c=>c.definition)).join(',')});`;
}
const q = value => "'"+String(value).replaceAll("'","''")+"'";
const docker = (args,input) => execFileSync('docker',args,{input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:30000});
const target = ownedDockerTestContainer(docker,'custodial_inspection_feedback_fixture');
const image='public.ecr.aws/supabase/postgres:17.6.1.165';
const txGuard='custodial_reject_release_authority_inventory_mutation';
const sourceOwners=[
  'static_weekly_digest_text','static_weekly_digest_jsonb','msg_is_runtime_user','msg_get_memphis_user_id',
  'msg_get_or_create_memphis_thread','msg_assert_active_mutable_thread','msg_effective_message_metadata',
  'msg_send_message','mz_enqueue_employee_message_push','msg_enqueue_background_work','claim_operational_notification_job_by_key','claim_operational_notification_jobs_v2','finish_operational_notification_job',
  'mz_resolve_employee_push_delivery','mz_prepare_employee_native_push_delivery','custodial_native_alert_message_current',txGuard,
];
const originalOwners=[
  'mz_prepare_employee_native_push_delivery(uuid,uuid,uuid,bigint,uuid,text,timestamptz)',
  'custodial_native_alert_message_current(uuid,jsonb,timestamptz)',
];
const originalIndexes=catalog.indexes.filter(i=>tableNames.includes(i.table_name)&&i.schema_name==='public'
    && !['employees','ops_manager_managers'].includes(i.table_name) && i.is_unique&&!i.backs_constraint).map(i=>i.definition+';');
const triggers=catalog.triggers.filter(t=>['trg_mz_enqueue_employee_message_push','trg_msg_enqueue_background_work',
    'trg_custodial_release_authority_restore_inventory_immutable'].includes(t.trigger_name));
const nativeOwnersSql=`
  ${originalIndexes.join('\n')}
    ${sourceOwners.map(functions).join('\n')}
    ${triggers.map(t=>{
      const mode={A:'enable always',O:'enable',R:'enable replica',D:'disable'}[t.enabled];
      assert.ok(mode,'known catalog trigger mode');
      return t.definition+'; alter table public.'+t.table_name+' '+mode+' trigger '+t.trigger_name+';';
    }).join('\n')}
    insert into public.custodial_release_authority_restore_inventory(restore_order,object_kind,object_identity,definition_sql,definition_sha256)
      select 1,'function',s,pg_get_functiondef(s::regprocedure),public.static_weekly_digest_text(pg_get_functiondef(s::regprocedure))
      from unnest(array[${originalOwners.map(q).join(',')}]) as s;
`;
const fixtureId=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function inspectionMessengerBrowserBootstrap() {
  const overlap=new Set(['employees','ops_manager_managers','operational_notification_jobs']);
  const sharedDefs=columnsFor('operational_notification_jobs').map(c=>'alter table public.operational_notification_jobs add column if not exists '+columnDefinition(c)+';');
  // Employee and manager identities already belong to the scoring fixture.
  // Supply only missing Messenger attributes and new synthetic transport data.
  const employee=fixtureId(31), recipient=fixtureId(1031), bot=fixtureId(1032);
  const device=fixtureId(61),credential=fixtureId(1061),registration=fixtureId(1062);
  return `do $$begin if current_database() not like 'inspection_fixture_%'
      or not exists(select 1 from public.employees where id=public.fixture_inspection_id(31))
      then raise exception 'Existing synthetic inspection fixture required';end if;end $$;
    set check_function_bodies=off;
    ${tableNames.filter(n=>!overlap.has(n)).map(createTable).join('\n')}
    ${sharedDefs.join('\n')}
    ${read('supabase/migrations/20261122145828_custodial_messenger_direct_open_v82.sql').match(/^alter table public\.msg_thread_visibility add column list_reopened [^;]+;/m)[0]}
    alter table public.employees add column employee_code text;
    update public.employees set employee_code='EMP031' where id=${q(employee)};
    create function custodial_leadership_private.messaging_account_active(uuid,uuid) returns boolean language sql as 'select false';
    ${nativeOwnersSql}
    ${migrate}
    insert into public.msg_users(id,employee_id,display_name,role)
      select ${q(recipient)},id,display_name,'employee' from public.employees where id=${q(employee)};
    insert into public.msg_users(id,display_name,role) values(${q(bot)},'Memphis','bot');
    insert into public.msg_device_assignments(device_identifier,msg_user_id) values('KIOSK_08',${q(recipient)});
    insert into public.devices(id,device_id,device_name,assigned_employee_id,assignment_epoch)
      values(${q(device)},'KIOSK_08','Synthetic inspection kiosk',${q(employee)},1);
    insert into public.device_auth_credentials(device_id,credential_id,token_hash,confirmed_at,expires_at)
      values(${q(device)},${q(credential)},repeat('c',64),now(),now()+interval '1 day');
    insert into public.employee_push_registrations(registration_id,device_id,credential_id,employee_id,assignment_epoch,platform,fcm_token,token_hash)
      values(${q(registration)},${q(device)},${q(credential)},${q(employee)},1,'android','synthetic-fixture-only',repeat('d',64));
  `;
}
if(process.argv[2]==='--print-browser-bootstrap'){
  await new Promise((resolve,reject)=>process.stdout.write(inspectionMessengerBrowserBootstrap(),error=>error?reject(error):resolve()));
  process.exit(0);
}
const [employee,otherEmployee,recipient,bot,manager,location,device,credential,registration] =
  [31,32,1031,1032,1,21,61,1061,1062].map(fixtureId);
const inspection=randomUUID(),locationOnly=randomUUID();
const generic='You have a new message from Memphis.';
const key='manager-inspection-feedback:'+inspection;
const nativeKey=msg=>'employee-message-push:'+msg+':'+credential;
const callJob=(job,secret='fixture-inspection-secret')=>`select public.custodial_inspection_feedback_job_v1(${q(job.job_id)},${q(job.lease_token)},${q(secret)})`;
const lease={assertActive(){}};
let checks=0;
const check=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
try {
  const id=await target.start(['--pull=never','--network','none','--tmpfs','/var/lib/postgresql/data:rw,size=512m',
    '-e','POSTGRES_PASSWORD=fixture-only','-e','PGPASSWORD=fixture-only',image,'-c','cron.launch_active_jobs=off']);
  const cfg=JSON.parse(docker(['inspect',id]))[0]; assert.equal(cfg.HostConfig.NetworkMode,'none');
  const fixtureDb='inspection_fixture_feedback_integrated';
  const sql=(text,database=fixtureDb)=>{
    try{return docker(['exec','-i',id,'psql','-XqAt','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d',database],text).trim();}
    catch(e){throw new Error(String(e.stderr||'Fixture SQL failed'));} };
  let ready=false;
  for(let n=0;n<100&&!ready;n++){
    try{docker(['exec',id,'pg_isready','-h','127.0.0.1','-d','postgres']);ready=true;}catch{await delay(200);}
  }
  assert.ok(ready,'fixture server ready');
  const scoringSchema=execFileSync(process.execPath,[new URL('./manager-inspection-database-tests.mjs',import.meta.url).pathname,'--print-bootstrap'],{encoding:'utf8'});
  sql('create database '+fixtureDb,'postgres');
  sql(scoringSchema);
  sql(inspectionMessengerBrowserBootstrap());
  check(sql('select count(*) from public.msg_users where employee_id=public.fixture_inspection_id(31)'),'1','browser and scoring fixture joined');
  const asJson=sqlText=>JSON.parse(sql(sqlText));
  const claim=k=>asJson(`select to_jsonb(j) from public.claim_operational_notification_job_by_key(${q(k)},'fixture',300) j`);
  const acl=asJson(`select jsonb_build_array(
   has_function_privilege('anon','public.custodial_inspection_feedback_job_v1(uuid,uuid,text)','EXECUTE'),
   has_function_privilege('authenticated','public.custodial_inspection_feedback_job_v1(uuid,uuid,text)','EXECUTE'),
   has_function_privilege('service_role','public.custodial_inspection_feedback_job_v1(uuid,uuid,text)','EXECUTE'),
   has_table_privilege('service_role','custodial_leadership_private.manager_inspection_messenger_receipts','select'))`);
  check(acl,[false,false,true,false],'worker-only ACL and private receipt');
  check(sql(`select count(*) from public.custodial_release_authority_restore_inventory where
    definition_sql=pg_get_functiondef(object_identity::regprocedure) and definition_sha256=public.static_weekly_digest_text(definition_sql)`),'2','both native owners rebound');
  check(sql("select tgenabled from pg_trigger where tgname='trg_custodial_release_authority_restore_inventory_immutable'"),'A','catalog guard remains ALWAYS after migration');
  const managerAction=(action,fields)=>asJson(`set role service_role;select public.custodial_manager_inspection_v1(
    ${q(manager)},public.fixture_inspection_id(11),'fixture-manager-browser','read_only','fixture-inspection-secret',
    ${q(action)},${q(JSON.stringify(fields))}::jsonb)`);
  const context=managerAction('context',{location_id:location});
  const selectedScore=8;
  const input={operation_id:inspection,manager_id:manager,location_id:location,binding:context.binding,
    location_score:selectedScore,
    ratings:[{claim_id:'restroom.service.03',outcome:'needs_attention',note:'Bin still full.',improvement:'Empty the bin.'},
      {claim_id:'restroom.service.06',outcome:'needs_attention',note:'Streaks present.',improvement:'Dry the mirror.'},
      {claim_id:'OTHER',outcome:'unverified',note:'The edge was inaccessible.'}],location_note:'Private location note'};
  const submitted=managerAction('submit',input);
  const message=submitted.message;
  check([submitted.met,submitted.needs_attention,submitted.unverified],[0,2,1],'checklist has two missed claims and one unverified claim');
  check([submitted.score,submitted.location_score,submitted.score_scale,Object.hasOwn(submitted,'employee_score'),submitted.delivery_status],
    [selectedScore,selectedScore,10,false,'queued'],'attributed inspection uses the manager-selected score');
  assert.match(message,/\b8\/10\b/);
  assert.doesNotMatch(message,/\d+(?:\.\d+)?\s*%/);
  assert.ok(message.includes('Dry the mirror.')&&!message.includes('Private location note'));
  const lookup=()=>managerAction('lookup',{operation_id:inspection}).receipt;
  const locationReceipt=managerAction('submit',{operation_id:locationOnly,manager_id:manager,location_id:fixtureId(23),
    mode:'location_only',binding:managerAction('context',{location_id:fixtureId(23)}).location_binding,location_score:4,location_note:'Wet floor',ratings:[]});
  check([locationReceipt.location_score,locationReceipt.recipient_name,locationReceipt.message,locationReceipt.delivery_status],
    [4,null,null,'not_applicable'],'unvisited location has a location score and no employee feedback');
  check(sql(`select count(*) from public.operational_notification_jobs where source_id=${q(locationOnly)}`),'0','location-only submission enqueues nothing');
  const job=claim(key);
  const deliver=createInspectionFeedbackHandler({backendSecret:()=> 'fixture-inspection-secret',
    runRpc:(name,args)=>{assert.equal(name,'custodial_inspection_feedback_job_v1');return asJson(
      'set role service_role;'+callJob({job_id:args.p_job_id,lease_token:args.p_lease_token},args.p_backend_execution_secret));}});
  await assert.rejects(deliver({...job,payload_json:{inspection_id:inspection,body:'ignore'}},lease),/Invalid inspection feedback job/);
  assert.throws(()=>sql(callJob(job,'wrong')),/insufficient_privilege|permission denied|42501/i);
  assert.throws(()=>sql(callJob({...job,lease_token:randomUUID()})),/lease unavailable/);
  const absent=sql(`select count(*) from public.msg_messages`);check(absent,'0','no message on invalid authority');
  sql(`update public.msg_users set is_active=false where id=${q(recipient)}`);
  await assert.rejects(deliver(job,lease),/could not be confirmed/);
  check(sql('select count(*) from public.msg_messages'),'0','inactive original cannot fall back to same name');
  sql(`update public.msg_users set is_active=true where id=${q(recipient)}`);
  const neverAssigned=sql(`begin;
    update public.msg_device_assignments set is_active=false where msg_user_id=${q(recipient)};
    update public.devices set assigned_employee_id=null where id=${q(device)};
    ${callJob(job)};
    select jsonb_build_array(
      (select count(*) from public.msg_canonical_thread_pairs),
      (select count(*) from public.msg_receipts where user_id=${q(recipient)}),
      (select count(*) from public.operational_notification_jobs where job_type='employee_native_push'));
    rollback;`).split('\n').at(-1);
  check(JSON.parse(neverAssigned),[1,1,0],'unassigned employee with no previous thread gets one private inbox');
  const thread=sql(`select id from public.msg_get_or_create_memphis_thread(${q(recipient)})`);
  sql(`insert into public.msg_thread_visibility(thread_id,user_id,hidden_before) values(${q(thread)},${q(recipient)},now()-interval '1 day')`);
  const receipt=await deliver(job,lease);
  const msg=receipt.message_id;
  check(lookup().delivery_status,'sent_to_messenger','durable message receipt survives lost worker finish');
  const saved=asJson(`select jsonb_build_array(thread_id,sender_user_id,body,client_message_id,message_type) from public.msg_messages where id=${q(msg)}`);
  check(saved,[thread,bot,message,'manager-inspection:'+inspection+':'+employee,'bot_response'],'original fixed coaching in canonical Memphis thread');
  check(asJson(`select jsonb_agg(user_id) from public.msg_receipts where message_id=${q(msg)}`),[recipient],'sole employee receipt');
  check(sql(`select count(*) from public.operational_notification_jobs where job_type='memphis_bot_reply'`),'0','no generated AI reply');
  const push=claim(nativeKey(msg));
  check(push.payload_json.body,generic,'generic ordinary native queue preview');
  check(push.payload_json.title,'Memphis','ordinary Memphis sender');
  check(push.payload_json.employee_id,employee,'original stable employee id');
  const prepare=`public.mz_prepare_employee_native_push_delivery(${q(push.job_id)},${q(push.lease_token)},${q(credential)},1,${q(registration)},repeat('d',64),clock_timestamp())`;
  const changed=asJson(`begin;update public.operational_notification_jobs set payload_json=jsonb_set(payload_json,'{body}',to_jsonb('Private preview'::text))
    where job_id=${q(push.job_id)};select ${prepare};rollback`);
  check(changed.dispatch_authorized,false,'prepare refuses a different inspection preview');
  const project=asJson('select '+prepare);
  check(project.dispatch_authorized,true,'original prepare admits only exact preview');
  const projection=project.message_projection;
  const current=()=>sql(`select public.custodial_native_alert_message_current(${q(push.job_id)},${q(JSON.stringify(projection))}::jsonb,clock_timestamp())`)==='t';
  check(current(),true,'ordinary SQL currentness accepts redacted inspection preview after historical hide');
  const wrongProjection=structuredClone(projection);
  wrongProjection.payload.body=message;
  const unsafeCurrent=sql(`begin;update public.operational_notification_jobs set payload_json=jsonb_set(payload_json,'{body}',to_jsonb(${q(message)}::text))
    where job_id=${q(push.job_id)};select public.custodial_native_alert_message_current(${q(push.job_id)},${q(JSON.stringify(wrongProjection))}::jsonb,clock_timestamp());rollback`);
  check(unsafeCurrent,'f','final currentness requires the fixed preview even when the projected queue agrees with a detailed body');
  const candidate=buildNativeAlertCandidate({kind:'MESSAGE',source_projection:projection,source_revision:projection.source_revision},{});
  check(candidate.body,generic,'native candidate generic');
  assert.ok(!JSON.stringify(candidate).includes(message));
  check(candidate.route,'messages.html?hub=employee&thread_id='+thread,'ordinary Messenger route');
  sql(`update public.msg_thread_visibility set hidden_before=clock_timestamp() where thread_id=${q(thread)}`);
  check(current(),false,'hide after post suppresses native delivery');
  sql(`update public.msg_device_assignments set is_active=false where msg_user_id=${q(recipient)};
    update public.devices set assigned_employee_id=${q(otherEmployee)},assignment_epoch=2 where id=${q(device)}`);
  check(await deliver(job,lease),receipt,'lost acknowledgment replay after hide and reassignment returns original receipt');
  check(sql('select count(*) from public.msg_messages'),'1','one private message after replay');
  check(sql('select count(*) from custodial_leadership_private.manager_inspection_messenger_receipts'),'1','one delivery receipt');
  check(asJson('select '+prepare).dispatch_authorized,false,'old assignment cannot receive push');
  check(sql(`select custodial_leadership_private.manager_inspection_message_preview_v1(${q(randomUUID())},'ordinary   text')`),'ordinary text','unrelated native preview unchanged');
  const noPhoneInspection=randomUUID();
  managerAction('submit',{...input,operation_id:noPhoneInspection});
  const exhausted=sql(`begin;
    update public.operational_notification_jobs set attempts=max_attempts,status='leased',leased_until=now()-interval '1 minute'
      where source_id=${q(noPhoneInspection)};
    select count(*) from public.claim_operational_notification_jobs_v2('exhaustion-fixture',100,90,false) where source_id=${q(noPhoneInspection)};
    select custodial_leadership_private.manager_inspection_receipt_v1(i)->>'delivery_status'
      from custodial_leadership_private.manager_inspection_results i where id=${q(noPhoneInspection)};
    rollback;`).split('\n');
  check(exhausted,['0','needs_attention'],'unclaimable final lease is visible to the manager');
  const noPhoneJob=claim('manager-inspection-feedback:'+noPhoneInspection);
  const noPhoneReceipt=await deliver(noPhoneJob,lease);
  check(asJson(`select jsonb_build_array(m.thread_id,m.body,r.user_id) from public.msg_messages m join public.msg_receipts r
    on r.message_id=m.id where m.id=${q(noPhoneReceipt.message_id)}`),[thread,message,recipient],'unassigned original employee receives exact coaching in their own inbox');
  check(sql(`select count(*) from public.operational_notification_jobs where job_type='employee_native_push' and source_id=${q(noPhoneReceipt.message_id)}`),'0','reassigned handset gets no inspection push');
  check(await deliver(noPhoneJob,lease),noPhoneReceipt,'unassigned inbox delivery is idempotent');
  const changedInspection=randomUUID();
  managerAction('submit',{...input,operation_id:changedInspection});
  const changedJob=claim('manager-inspection-feedback:'+changedInspection);
  const correction=(person,reason)=>asJson(`insert into public.custodial_session_corrections
    (session_id,employee_id,corrected_by_manager_id,corrected_by_manager_name_snapshot,reason,changed_fields)
    values(${q(fixtureId(41))},${q(person)},${q(manager)},'Requesting inspector',${q(reason)},array['employee'])
    returning to_jsonb(custodial_session_corrections)`);
  const sourceCorrection=correction(otherEmployee,'Correct the original cleaner');
  const held=()=>managerAction('lookup',{operation_id:changedInspection}).receipt;
  check([held().delivery_status,held().amendments[0].correction_id,held().amendments[0].manager_id,
    held().amendments[0].reason,held().amendments[0].message_disposition],
    ['withheld_after_correction',sourceCorrection.correction_id,manager,sourceCorrection.reason,'withheld_after_correction'],'unsent correction links to manager, reason and withheld feedback');
  const withheld={inspection_id:changedInspection,disposition:'withheld_after_correction'};
  check(await deliver(changedJob,lease),withheld,'correction prevents the first private send');
  check(lookup().amendments[0].message_disposition,'original_message_retained','existing delivery receipt is preserved');
  check(await deliver(job,lease),receipt,'correction after send leaves original receipt intact');
  const restored=correction(employee,'Restore original cleaner');
  check(held().amendments.map(a=>a.correction_id),[sourceCorrection.correction_id,restored.correction_id],'reversal preserves both linked corrections');
  check(await deliver(changedJob,lease),withheld,'a reversal never releases an old score');
  const correctedContext=managerAction('context',{location_id:location});
  assert.ok(correctedContext.eligible && correctedContext.binding!==context.binding);
  assert.throws(()=>managerAction('submit',{...input,operation_id:randomUUID()}),/attribution changed or expired/);
  const fresh=managerAction('preview',{...input,operation_id:randomUUID(),binding:correctedContext.binding});
  check([fresh.score,fresh.amendments.length],[8,0],'a new inspection binds the corrected revision');
  check(sql('select count(*) from public.msg_messages'),'2','no additional employee message after two corrections');
  // With the prior cleaning archived, this location has only a check visit.
  sql(`insert into public.foundation_removal_archive(source_table,source_id) values('public.sessions',${q(fixtureId(41))})`);
  const checkOnly=managerAction('context',{location_id:location});
  check([checkOnly.eligible,checkOnly.latest_check.employee_id],[false,otherEmployee],'only the check visit is attributable');
  const checkOnlyId=randomUUID();
  const checkedLocation=managerAction('submit',{operation_id:checkOnlyId,manager_id:manager,location_id:location,
    mode:'location_only',binding:checkOnly.location_binding,location_score:3,location_note:'The entrance needs attention.',ratings:[]});
  check([checkedLocation.location_score,checkedLocation.recipient_name,checkedLocation.message,checkedLocation.delivery_status],
    [3,null,null,'not_applicable'],'the location score does not become feedback for the checker');
  check(sql(`select count(*) from public.operational_notification_jobs where source_id=${q(checkOnlyId)}`),'0','no feedback job for a check visit');
  const locationKey='manager-inspection-feedback:'+locationOnly;
  sql(`insert into public.operational_notification_jobs(job_key,job_type,source_id,payload_json) values(${q(locationKey)},${q(INSPECTION_FEEDBACK_JOB)},${q(locationOnly)},jsonb_build_object('inspection_id',${q(locationOnly)}::uuid))`);
  assert.throws(()=>sql(callJob(claim(locationKey))),/source unavailable/);
  check(sql('select count(*) from public.msg_messages'),'2','location-only cannot send');
  sql(`select public.finish_operational_notification_job(${q(job.job_id)},${q(job.lease_token)},true,null,30)`);
  check(lookup().delivery_status,'sent_to_messenger','normal finish remains sent');
  sql(`delete from public.operational_notification_jobs where job_id=${q(job.job_id)}`);
  check(lookup().delivery_status,'sent_to_messenger','job retention preserves delivery status');
  console.log('PASS manager inspection feedback: '+checks+' contract assertions plus rejected invalid jobs and authority, network-none PostgreSQL, no provider call');
} finally {
  await target.cleanup();
}
