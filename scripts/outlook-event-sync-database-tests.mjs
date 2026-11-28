import { ownedDockerTestContainer } from "./owned-docker-test-container.mjs";
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {SCHEMA_CATALOG_QUERIES} from './schema-fingerprint-catalog.mjs';
let name;
const image='supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed';
const docker=a=>execFileSync('docker',a,{encoding:'utf8',timeout:20000,stdio:['pipe','pipe','pipe']});
const sql=s=>execFileSync('docker',['exec','-i',name,'psql','-h','127.0.0.1','-X','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-At','-U','supabase_admin','-d','outlook_event_test'],{input:s,encoding:'utf8',timeout:10000,stdio:['pipe','pipe','pipe']}).trim().split('\n').at(-1);
const q=x=>"'"+JSON.stringify(x).replaceAll("'","''")+"'::jsonb";
const migration=readFileSync(new URL('../supabase/migrations/20261006113610_custodial_shared_events_outlook.sql',import.meta.url),'utf8');
const gid='11000000-0000-4000-8000-000000000001',vid='12000000-0000-4000-8000-000000000001';
const source=(n=1)=>({mailbox:'eoperle@memphiszoo.org',message_id:'synthetic-message-'+n,content_sha256:'a'.repeat(64),evidence_kind:'original_event_notice',source_at:new Date(Date.now()-3600000+n*1000).toISOString(),received_at:new Date(Date.now()-3500000+n*1000).toISOString(),subject:'Synthetic original notice'});
const event={event_name:'Synthetic Zoo Event',event_scope:'SINGLE_VENUE',primary_venue_id:vid,venue_ids:[vid],location_group_id:gid,display_location:'Fixture Venue',event_date:'2026-10-09',end_date:'2026-10-10',start_time:'18:00:00',end_time:'01:00:00',start_instant_utc:'2026-10-09T23:00:00Z',end_instant_utc:'2026-10-10T06:00:00Z',attendee_count:0,custodial_public_notes:'Two trash boxes.',custodial_note_codes:['trash_boxes'],coverage_location_ids:[]};
const observation=(n=1,delta={})=>({source:source(n),source_event_key:'synthetic-event-1',event,...delta});
const call=(action,o,role='service_role')=>JSON.parse(sql(`set role ${role};select public.custodial_outlook_event_sync_v1('${action}',${q(o)});`));
const results=[];const check=(label,fn)=>{fn();results.push({label,pass:true});};
const eventAndHistoryState=()=>sql(`select jsonb_build_object(
 'events',(select coalesce(jsonb_agg(e order by id),'[]'::jsonb) from events_app_events e),
 'history',(select coalesce(jsonb_agg(h order by id),'[]'::jsonb) from events_app_event_history h))::text`);
const deny=(label,code,message,action,o,role)=>check(label,()=>{
 const before=eventAndHistoryState();
 assert.throws(()=>call(action,o,role),
  error=>error.status===3 && error.stderr?.includes(`ERROR:  ${code}: ${message}`));
 assert.equal(eventAndHistoryState(),before,'refused Outlook operation must preserve original event and history rows');
});
const fixture=ownedDockerTestContainer(docker,'mz_outlook_events');
let receipt;
try{
 name=await fixture.start(['--network','none','--tmpfs','/var/lib/postgresql/data:rw,size=512m','-e','POSTGRES_PASSWORD=fixture-only-password',image,'-c','cron.launch_active_jobs=off']);
 const end=Date.now()+20000;while(true){try{docker(['exec',name,'psql','-h','127.0.0.1','-X','-At','-U','supabase_admin','-d','postgres','-c','select 1']);break;}catch(e){if(Date.now()>end)throw e;await new Promise(r=>setTimeout(r,200));}}
 docker(['exec',name,'createdb','-h','127.0.0.1','-U','supabase_admin','outlook_event_test']);
 sql(`create schema if not exists extensions;create extension if not exists pgcrypto with schema extensions;
 create table location_groups(id uuid primary key,active boolean not null);
 create table event_venues(id uuid primary key,location_group_id uuid,active boolean,eligible_event_venue boolean,venue_code text);
 create table events_app_events(id uuid primary key default gen_random_uuid(),event_name text not null,event_scope text,primary_venue_id uuid references event_venues(id),venue_ids uuid[] default '{}',location_group_id uuid references location_groups(id),display_location text,event_date date not null,end_date date not null,start_time time not null,end_time time,attendee_count integer check(attendee_count>=0),notes text,created_by text,created_at timestamptz default now(),updated_at timestamptz default now(),coverage_location_ids uuid[] default '{}',staffing_area_ids uuid[] default '{}',source_format text,needs_review boolean default false,manually_overridden boolean default false,event_timezone text,revision integer not null default 1,status text not null default 'SCHEDULED' check(status in ('SCHEDULED','CANCELLED','ARCHIVED')),cancelled_at timestamptz,cancelled_by text,cancellation_reason text,cancelled_by_manager_id uuid,check(end_date>=event_date),check(end_date>event_date or end_time>start_time));
 create table events_app_outlook_sync(id uuid primary key default gen_random_uuid(),outlook_message_id text not null,source_event_key text not null,event_id uuid references events_app_events(id),received_at timestamptz,source_subject text,payload_hash text,sync_status text not null check(sync_status in ('APPLIED','UNCHANGED','NEEDS_REVIEW','BLOCKED_MANUAL','CANCELLED','ERROR')),sync_note text,source_payload jsonb not null,created_at timestamptz default now(),updated_at timestamptz default now(),unique(outlook_message_id,source_event_key));
 create table events_app_event_history(id uuid default gen_random_uuid(),event_id uuid references events_app_events(id),action text,actor text,reason text,previous_record jsonb,new_record jsonb,created_at timestamptz default now());
 alter table events_app_outlook_sync enable row level security;revoke all on events_app_outlook_sync from public,anon,authenticated,service_role;
 create table fixture_restore_control(paused boolean);insert into fixture_restore_control values(false);
 create table fixture_leases(id uuid primary key);
 create function public.custodial_begin_application_mutation_lease(uuid,text) returns jsonb language plpgsql security definer as $$begin if(select paused from fixture_restore_control)then raise exception using errcode='55000',message='Event mutations are paused';end if;insert into fixture_leases values($1);return '{"mutations_paused":false,"authority_generation":1}'::jsonb;end$$;
 create function public.custodial_release_application_mutation_lease(uuid) returns boolean language plpgsql security definer as $$begin delete from fixture_leases where id=$1;return found;end$$;
 insert into location_groups values('${gid}',true);insert into event_venues values('${vid}','${gid}',true,true,'FIXTURE');`);
 sql(migration);
 check('status is explicit and source-only',()=>{assert.equal(call('status',{}).writer_ready,true);assert.equal(call('status',{}).cursor,null);});
 deny('anon cannot invoke writer','42501','permission denied for function custodial_outlook_event_sync_v1','apply',observation(), 'anon');deny('authenticated cannot invoke writer','42501','permission denied for function custodial_outlook_event_sync_v1','status',{},'authenticated');
 deny('wrong mailbox','22023','Verified original Outlook event source is required','apply',observation(1,{source:{...source(),mailbox:'other@example.com'}}));
 deny('missing source digest','22023','Verified original Outlook event source is required','apply',observation(1,{source:{...source(),content_sha256:null}}));
 deny('derived AI brief rejected','22023','Verified original Outlook event source is required','apply',observation(1,{source:{...source(),evidence_kind:'ai_daily_brief'}}));
 deny('invalid timezone instant','22023','Explicit event dates, times and Chicago instants must agree','apply',observation(1,{event:{...event,start_instant_utc:'2026-10-09T18:00:00Z'}}));
 deny('missing end time not fabricated','22023','Explicit event dates, times and Chicago instants must agree','apply',observation(1,{event:{...event,end_time:null}}));
 deny('private event notes field rejected','22023','Invalid or unapproved event fields','apply',observation(1,{event:{...event,notes:'private'}}));
 deny('unknown note code','22023','Unknown custodial note code','apply',observation(1,{event:{...event,custodial_note_codes:['private']}}));
 deny('fractional attendance rejected','22023','Attendance must be a nonnegative integer or null','apply',observation(1,{event:{...event,attendee_count:1.5}}));
 sql('update fixture_restore_control set paused=true;');deny('restore pause blocks import','55000','Event mutations are paused','apply',observation());sql('update fixture_restore_control set paused=false;');
 const input=observation(),created=call('apply',input);check('created event committed',()=>{assert.equal(created.state,'APPLIED');assert.equal(created.revision,1);assert.ok(created.event_id);});
 const id=created.event_id;
 check('replay is idempotent',()=>{assert.equal(call('apply',input).replayed,true);assert.equal(sql('select count(*) from events_app_events;'),'1');});
 deny('same source with changed content','40901','Source identity replay has different content','apply',{...input,event:{...event,attendee_count:90}});
 check('truthful automated actor and history',()=>{assert.equal(sql(`select actor from events_app_event_history where event_id='${id}';`),'ChatGPT Outlook Sync');assert.equal(sql(`select manually_overridden from events_app_events where id='${id}';`),'f');});
 deny('stale expected revision','40901','Event revision changed','apply',observation(2,{event_id:id,expected_revision:99}));
 const updated=call('apply',observation(3,{event_id:id,expected_revision:1,event:{...event,attendee_count:75}}));check('revision-bound update',()=>assert.equal(updated.revision,2));
 const older=observation(0,{event_id:id,expected_revision:2});older.source.source_at=new Date(Date.now()-7200000).toISOString();check('older source cannot undo change',()=>assert.equal(call('apply',older).state,'UNCHANGED'));
 check('older source leaves attendance',()=>assert.equal(sql(`select attendee_count from events_app_events where id='${id}';`),'75'));
 deny('another source cannot duplicate same event','40901','Possible existing event','apply',observation(4,{source_event_key:'duplicate-event'}));
 deny('ticket closure is not cancellation','22023','Ticket closure is not event cancellation','cancel',observation(5,{event_id:id,expected_revision:2}));
 const cancel=observation(6,{event_id:id,expected_revision:2,reason:'Authoritative cancellation'});cancel.source.evidence_kind='event_cancellation';
 check('cancellation is revisioned',()=>{const r=call('cancel',cancel);assert.equal(r.state,'CANCELLED');assert.equal(r.revision,3);});
 check('event and history remain',()=>{assert.equal(sql('select count(*) from events_app_events;'),'1');assert.equal(sql('select count(*) from events_app_event_history;'),'3');});
 sql(`update events_app_events set manually_overridden=true where id='${id}';`);
 check('owner override preserved',()=>assert.equal(call('apply',observation(7,{event_id:id,expected_revision:3})).state,'BLOCKED_MANUAL'));
 check('leases always settled',()=>assert.equal(sql('select count(*) from fixture_leases;'),'0'));
 const through=new Date(Date.now()-10000).toISOString(),cp={mailbox:'eoperle@memphiszoo.org',run_id:randomUUID(),from:new Date(Date.now()-7200000).toISOString(),through,complete:true,pages_read:2,evidence_sha256:'b'.repeat(64)};
 deny('partial source review cannot advance cursor','22023','Complete authenticated source review evidence is required','checkpoint',{...cp,complete:false});deny('missing checkpoint digest rejected','22023','Complete authenticated source review evidence is required','checkpoint',{...cp,evidence_sha256:null});
 check('complete checkpoint saved',()=>assert.equal(call('checkpoint',cp).state,'CHECKPOINT_SAVED'));
 check('checkpoint readback',()=>assert.equal(Date.parse(call('status',{}).cursor),Date.parse(through)));
 deny('checkpoint coverage gap rejected','22023','Collector window leaves a coverage gap','checkpoint',{...cp,run_id:randomUUID(),from:new Date(Date.now()-5000).toISOString(),through:new Date().toISOString()});
 const metadata={};
 for(const kind of ['columns','functions','routine_grants']){
  const filter=kind==='columns'?"table_name='events_app_events' and column_name in ('custodial_public_notes','custodial_note_codes','start_instant_utc','end_instant_utc')":"function_name='custodial_outlook_event_sync_v1'";
  metadata[kind]=JSON.parse(sql(`select coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) from (${SCHEMA_CATALOG_QUERIES[kind]}) q where ${filter};`));
 }
 assert.equal(metadata.functions.length,1);
 const definitionHash=createHash('sha256').update(metadata.functions[0].definition).digest('hex');
 assert.equal(definitionHash,'943393c799426d0430a44b0056db6b292d171f5e637c66f059fac4beff65a067','exact function definition equals independently observed live definition');
 writeFileSync(new URL('../release/shared-events-schema-delta.json',import.meta.url),JSON.stringify({schema:'custodial.shared-events-schema-delta.v1',source:'actual isolated migration execution; exact function hash independently matched live Supabase',live_definition_sha256:definitionHash,live_column_ordinals:{custodial_public_notes:41,custodial_note_codes:42,start_instant_utc:43,end_instant_utc:44},full_schema_replay:false,metadata},null,2)+'\n');
 receipt={result:'OUTLOOK_EVENT_SQL_PASS',tests:results.length,results,container_id:name,scope:'Actual migration with synthetic event/reference rows, existing schema constraints and fixture restore helpers; no production data, network or full historical replay.'};
}finally{await fixture.cleanup();}
console.log(JSON.stringify(receipt,null,2));
