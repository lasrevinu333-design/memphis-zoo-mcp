import {test} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createScheduleRouter} from '../src/schedule-api.js';

const id=n=>'c0000000-0000-4000-8000-'+String(n).padStart(12,'0');
const active={device_active:true,employee_active:true,canonical_device_id:'STAFF_PHONE',
  canonical_device_pk:id(1),assigned_employee_id:id(2),assignment_epoch:7,assigned_employee_name:'Fixture Employee'};
const serviceDate='2027-02-15';
const published={service_date:serviceDate,governed:true,projection_status:'current',version_id:id(3),
  publication_id:id(4),projection_id:id(5)};
async function run({route,after={},before={},lookup,selector,fail=false,relief,recurring=false,append=[],expectedIds}) {
 const app=express();
 const reads=[];
 let selected=false;
 const item={...published,occurrence_id:id(10),assigned_employee_id:id(2),group_code:append.length?'TETON':'AREA',group_name:'Fixture Area',
   location_group_id:id(9),status:'ASSIGNED',coverage_purpose:'area_owner',coverage_start:'09:00',coverage_end:'12:00'};
 const day={...published,projection_authority_revision:19,source:'static_weekly_projection',ok:true,employee_id:id(2),employee_name:'Fixture Employee',
   employee:{id:id(2),display_name:'Fixture Employee'},shift:{active:true,start:'08:00',end:'16:00'},
   current_items:[item],all_items:[item],items:[item]};
 if(relief){
   day.all_items=relief;
   day.current_items=day.items=relief.slice(0,1);
 }
 const manager=(_req,_res,next)=>next();
 const device=(req,_res,next)=>{
   req.memphisDevice={...active};req.memphisDeviceCredential={credential_id:id(6),device_id:id(1)};next();
 };
 app.use('/schedule-api',createScheduleRouter({
  runReadOnlySql:async (sql,options)=>{
   if(sql.includes('public.device_aliases')){
     reads.push(selected?'final':'initial');
     if(selected&&fail)throw new Error('fixture directory offline');
     return [{...active,...(selected?after:before)}];
   }
   if(sql.includes('static_weekly_v27_read_home_time_facts'))return [];
   if(sql.includes('static_weekly_v6_schedule_authority_state')){
     if(sql.includes('projection_authority_revision::text')){
       reads.push('publication');
       return [{...published,projection_authority_revision:'19',current_service_date:serviceDate,segment_count:23,owned_ids:expectedIds??(relief?[]:[id(10)])}];
     }
     selected=true; reads.push('day');
     return [{...published,authority_source:'static_weekly_projection',day_segments:[item]}];
   }
   if(sql.includes('static_weekly_v5_read_employee_day')){
     selected=true;reads.push('day');return [{data:day}];
   }
   if(sql.includes('public.employees')||sql.includes('sch_resolve_employee_ref')){
     reads.push('directory');
     if(lookup instanceof Error)throw lookup;
     if(lookup==='truncated' && options?.requireComplete)throw new Error('fixture raw source truncated');
     return lookup==='truncated'?[]:lookup;
   }
   return [];
  },
  runRpc:async()=>{
   const schema='static-weekly.device-schedule-delivery.v1';
   if(!recurring)return {schema,mode:'LEGACY_REGISTERED',datedApplication:null};
   const view={...published,schema:'static-weekly.recurring-render-view.v1',employee_id:id(2),
     employee_name:day.employee_name,full_day:true,shift:day.shift,raw_items:[...day.all_items,...append]};
   return {schema,mode:'RECURRING_SCHEDULE',delivery:{intentId:id(19),applicationStatus:'PENDING',view,
     target:{targetType:'SCHEDULE',publicationId:id(4),projectionId:id(5),serviceDate,employeeId:id(2),authorityRevision:19}}};
  },
  requireDeviceAccess:device,requireOpsManagerAuth:manager,requireAdminApiAuth:manager,
  appVersion:'test',releaseId:'test',contractVersion:'schedule.v2'
 }));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 try{
  const qs=new URLSearchParams({service_date:serviceDate,...(selector??{device_id:'STAFF_PHONE'})});
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/schedule-api/'+route+'?'+qs);
  return {status:res.status,body:await res.text(),cache:res.headers.get('cache-control'),reads};
 }finally{await new Promise(resolve=>server.close(resolve));}
}
for(const route of ['my-day','my-day-summary','my-schedule']){
 test(route+' rechecks the same physical phone and employee after reading the publication',async()=>{
  const ok=await run({route,after:{assignment_epoch:'7'}});
  assert.equal(ok.status,200,ok.body.slice(0,180));assert.match(ok.body,/Fixture Employee/);
  assert.deepEqual(ok.reads,route==='my-day'?['initial','day','final']:['initial','day','publication','final']);assert.equal(ok.cache,'private, no-store');
 });
 test(route+' discards results after a mid-read assignment change, including a return to the same employee',async()=>{
  for(const after of [{assigned_employee_id:id(7),assignment_epoch:8},{assignment_epoch:9},{employee_active:false},
    {device_active:false},{canonical_device_pk:id(8)},{canonical_device_id:'OTHER'}, {assignment_epoch:null},{assignment_epoch:[7]},{assignment_epoch:'7.0'}]){
    const result=await run({route,after});
    assert.equal(result.status,403,JSON.stringify(after));
    assert.doesNotMatch(result.body,/Fixture Employee|Fixture Area|c0000000-/);
    assert.equal(result.cache,'private, no-store');
  }
 });
 test(route+' refuses a different starting assignment and a lost final read',async()=>{
  const changed=await run({route,before:{assignment_epoch:8}});
  assert.equal(changed.status,403);assert.deepEqual(changed.reads,['initial']);
  const failed=await run({route,fail:true});
  assert.equal(failed.status,503);assert.doesNotMatch(failed.body,/Fixture Employee|Fixture Area|directory offline/);
 });
}
for (const route of ['my-day-summary','my-schedule','work-status','employee-aliases']){
 test(route+' refuses ambiguous names before reading either schedule',async()=>{
   const conflict=await run({route,selector:{employee_name:'Lee'},lookup:[{employee_id:id(2)},{employee_id:id(7)}]});
   assert.equal(conflict.status,409);assert.match(conflict.body,/employee ID/);
   assert.deepEqual(conflict.reads,['directory']);assert.doesNotMatch(conflict.body,/Fixture Employee|c0000000-/);
 });
}
for(const route of ['my-day-summary','work-status','my-schedule']){
 test(route+' distinguishes exact matching employees from unavailable directory results',async()=>{
   const lookup=[{employee_id:id(2)}];
   for(const selector of [{employee_name:'Lee'},{employee_code:'EMP1'},{employee_id:id(2),employee_name:'Lee'}]){
     const ok=await run({route,selector,lookup});
     assert.equal(ok.status,200,ok.body.slice(0,150));assert.match(ok.body,/Fixture Employee/);
     assert.deepEqual(ok.reads,selector.employee_id?['day','publication']:['directory','day','publication']);
   }
   for(const [input,status] of [[null,503],[[],404],[[{}],503],[[{employee_id:'not-a-real-id'}],503],['truncated',503]]){
     const miss=await run({route,selector:{employee_name:'Lee'},lookup:input});
     assert.equal(miss.status,status);assert.deepEqual(miss.reads,['directory']);
   }
 });
}

for (const route of ['employees','employee-aliases']){
 const row=route==='employees'?{employee_id:id(2),display_name:'Lee',active:true,absence_eligible:true}:
    {alias_id:id(13),employee_id:id(2),employee_name:'Lee',alias_text:'LL',active:true};
 test(route+' reports missing or partial lists as unavailable without returning employee data',async()=>{
   for(const input of [null,{},[{}],['x'],[row,row],[{...row,employee_id:'wrong'}],
      new Error('fixture raw source offline'),'truncated']){
     const result=await run({route,selector:{},lookup:input});
     assert.equal(result.status,503,JSON.stringify(input));
     assert.equal(JSON.parse(result.body).code,'schedule_directory_unavailable');
     assert.doesNotMatch(result.body,/fixture raw source|Lee|c0000000-/);
     assert.equal(result.cache,'private, no-store');
   }
 });
 test(route+' preserves confirmed empty results and separate IDs even with matching names',async()=>{
   const second=route==='employees'?{...row,employee_id:id(7)}:{...row,alias_text:'LL2',alias_id:id(14)};
   for(const input of [[],[row,second]]){
     const result=await run({route,selector:{},lookup:input});
     assert.equal(result.status,200,result.body);assert.deepEqual(JSON.parse(result.body).data,input);
     assert.equal(result.cache,'private, no-store');
   }
 });
}

// A relief assignment belongs to the coverer, even when the underlying
// occurrence names the regular owner. Keep every split interval intact.
for(const [route,recurring] of [['my-day-summary',true],['my-day-summary',false],['work-status',false],['my-schedule',false]]){
 const label=route+(recurring?' recurring':' published');
 const select=relief=>run({route,recurring,relief,selector:route==='work-status'?{employee_id:id(2)}:undefined});
 const first={...published,group_code:'TEST',group_name:'Test Relief',location_group_id:id(9),
  coverage_purpose:'lunch_coverage',status:'ASSIGNED',loan_id:'a'.repeat(64),
  assigned_employee_id:id(8),normal_owner_person_id:id(8),coverer_person_id:id(2),
  coverage_start:'11:45:00',coverage_end:'12:10:00'};
 const second={...first,coverage_start:'12:10 PM',coverage_end:'12:45 PM'};
 test(label+' preserves both intervals of a split lunch for the covering employee',async()=>{
   const result=await select([first,second]);
   assert.equal(result.status,200,result.body.slice(0,120));
   assert.match(result.body,/Test Relief/);
   if(route!=='my-schedule'){
    const items=JSON.parse(result.body).data.raw_items;
    assert.deepEqual(items.map(x=>[x.coverer_person_id,x.coverage_start,x.coverage_end]),
      [first,second].map(x=>[x.coverer_person_id,x.coverage_start,x.coverage_end]));
   }
 });
 test(label+' never sends a partial week when a relief row cannot appear on the phone',async()=>{
   const accepted=[];
   for(const patch of [{loan_id:undefined},{loan_id:'bad'},{loan_id:[first.loan_id]},
     {coverer_person_id:null},{coverer_person_id:id(8)},{service_date:undefined},{projection_id:null},
     {coverage_start:undefined},{coverage_end:undefined},{coverage_end:'12:62'},{coverage_end:'12:10'},
     {coverage_end:'11:45'},{coverage_purpose:undefined,purpose:'lunch_coverage',loan_id:''}]){
    const result=await select([first,{...second,...patch}]);
    if(result.status!==503){accepted.push(Object.keys(patch).join('+'));continue;}
    assert.doesNotMatch(result.body,/Fixture Employee|Test Relief|c0000000-/);
    if(route!=='my-schedule')assert.equal(JSON.parse(result.body).code,'weekly_schedule_read_invalid');
   }
   assert.deepEqual(accepted,[]);
   assert.equal((await select([first,second])).status,200);
 });
}

test('recurring Teton and Monday Hospital reminders are additional non-scan duties',async()=>{
 const reminder={coverage_purpose:'reminder',service_mode:'reminder_only',is_schedule_only_reminder:true,
  nfc_required:false,coverage_start:'09:00',coverage_end:'12:00',included_locations:[],included_location_ids:[]};
 const child={...reminder,parent_group_code:'TETON',parent_occurrence_id:id(10),service_week_start:serviceDate,
  subarea_code:'GRIZZLY_UNDERWATER_VIEWING',weekly_work_id:'TETON/GRIZZLY_UNDERWATER_VIEWING/'+serviceDate};
 const hospital={...reminder,weekly_work_id:'HOSPITAL_RESTROOMS/'+serviceDate};
 const select=(append,expectedIds)=>run({route:'my-day-summary',recurring:true,append,expectedIds});
 const result=await select([child,hospital]);
 assert.equal(result.status,200);assert.deepEqual(JSON.parse(result.body).data.raw_items.slice(1),[child,hospital]);
 for(const bad of [{...child,parent_occurrence_id:id(55)},{...child,nfc_required:true},{...hospital,weekly_work_id:'unknown'}])
   assert.equal((await select([bad])).status,503);
 assert.equal((await select([child,hospital],[])).status,503);
});

test('regular-week relief is an owned occurrence, unlike an appended manual loan',async()=>{
 const overlay={...published,coverage_purpose:'lunch_coverage',occurrence_id:id(11),assigned_employee_id:id(2),
  lunch_interval_schema:'custodial.regular-week-lunch-interval.v1',status:'ASSIGNED',loan_id:'a'.repeat(64),
  coverer_person_id:id(2),coverage_start:'12:00',coverage_end:'13:00'};
 const select=expectedIds=>run({route:'my-day-summary',recurring:true,relief:[overlay],expectedIds});
 assert.equal((await select([id(11)])).status,200);
 assert.equal((await select([id(12)])).status,503);
 assert.equal((await select([])).status,503);
});
