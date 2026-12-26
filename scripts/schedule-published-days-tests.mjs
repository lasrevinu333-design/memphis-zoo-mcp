// The operational day comes from the database. A caller's timestamp may
// select an older day but must not change the cutoff for preserved records.
import assert from 'node:assert/strict';
import {createScheduleRouter} from '../src/schedule-api.js';

const today='2027-02-15', employeeId='30000000-0000-4000-8000-000000000099';
const old='legacy_daily_schedule';
const preserved=(date,now)=>({
  service_date:date,current_service_date:now,governed:false,authority_source:old,source:old,
  projection_status:'legacy_ungoverned',version_id:null,projection_id:null,publication_id:null,
});
async function call(path,date,now=today,published=false,dayRows={}){
  const queries=[],writes=[];
  const deny=async()=>{writes.push(true);throw Error('Unexpected write');};
  const allow=(_req,_res,next)=>next();
  const state=published ? {service_date:date,current_service_date:now,governed:true,
    authority_source:'static_weekly_projection',projection_status:'current',version_id:'v',publication_id:'p',projection_id:'x'}
    : preserved(date,now);
  const router=createScheduleRouter({requireOpsManagerAuth:allow,requireAdminApiAuth:allow,runCommand:deny,runRpc:deny,
    runReadOnlySql:async sql=>{
      queries.push(sql);
      if(sql.includes('sch_audit_schedule_day')){
        const report={service_date:date,ok:true,counts:{active_roster_rows:4,assignments_total:9,assignments_open:0,active_absences:0},
          assigned_while_absent:[],pto_without_absence_override:[],working_without_assignments:[],
          assigned_outside_active_roster:[],open_segments:[]};
        return [{...state,data:report,historical_report:report}];
      }
      if(path==='/generation-window')return [{...state,roster_count:4,assignment_count:9}];
      if(sql.includes('static_weekly_v5_read_employee_day'))return [{data:state}];
      if(sql.includes('static_weekly_v6_schedule_authority_state'))return [{...state,
        owner:{service_date:date,location_code:'TEST',assigned_employee_id:employeeId},
        day_roster:[],day_segments:[],same_authority:true,roster:[],assignments:[],...dayRows}];
      if(sql.includes('as roster_count'))return [{current_service_date:now,roster_count:4,assignment_count:9}];
      if(sql.includes('sch_employee_my_schedule_page'))return [{data:{employee_id:employeeId,employee_name:'Historical',
        service_date:date,shift:{active:true,start:'07:00',end:'16:00'},current_items:[]}}];
      if(sql.includes('sch_get_daily_schedule_with_purpose'))return [];
      throw Error('Unexpected query');
    }});
  const route=router.stack.find(layer=>layer.route?.path===path).route;
  const response={status(code){this.code=code;return this;},json(body){this.body=body;return this;},
    setHeader(name,value){(this.headers??={})[name]=value;},
    type(){return this;},set(){return this;},send(body){this.body=body;return this;}};
  await route.stack.at(-1).handle({body:{service_date:date},query:{service_date:date,days:'1',location_code:'TEST',employee_id:employeeId,
    at:date+'T09:00:00-06:00'},headers:{},get(){return null;}},response);
  if(['/my-day-summary','/my-schedule','/work-status'].includes(path))
    assert.equal(response.headers?.['Cache-Control'],'private, no-store');
  assert.deepEqual(writes,[]);
  return {response,queries};
}
for(const date of [today,'2027-02-16']){
  const {response}=await call('/generation-window',date);
  assert.equal(response.code,200);
  const result=response.body.data;
  assert.equal(result.ready_days,0,'Daily counts cannot make a current or future week ready');
  assert.equal(result.missing_days,1);
  assert.equal(result.window[0].ready,false);
  assert.equal(result.window[0].assignment_count,null);
  assert.equal(result.window[0].roster_count,null);
  assert.equal(result.window[0].projection_status,'missing_publication');
  assert.doesNotMatch(result.ai_summary,/total assignments|roster rows|Heaviest visible day/);
  assert.match(result.ai_summary,/unavailable/);
  for(const path of ['/day','/audit/day','/audit','/current-owner','/my-day-summary','/my-schedule','/work-status','/coverall/slots','/ai/recommendations']){
    const {response,queries}=await call(path,date);
    assert.equal(response.code,503,path+' must wait for a weekly publication');
    assert.ok(!response.body?.data);
    assert.ok(!queries.some(sql=>/sch_employee_my_schedule_page|sch_get_daily_schedule_with_purpose|sch_validate_operational_schedule_rules|as roster_count/.test(sql)),path);
  }
}
{
  const {response,queries}=await call('/coverall/slots',today,today,true);
  assert.equal(response.code,409,'Published weeks must use the actual CoverAll capacity selector');
  assert.equal(response.body.code,'coverall_canonical_capacity_link_required');
  assert.ok(queries.every(sql=>!sql.includes('COVERALL_01')));
}
for(const published of [false,true]){
  const requested=published?today:'2027-02-14';
  const same={governed:true,projection_status:'current',version_id:'v',publication_id:'p',projection_id:'x'};
  const crossed={...same,version_id:'other'};
  for(const bad of [{day_roster:[crossed]}, {day_segments:[{...crossed,service_date:requested}]},
    {day_segments:[{...same,service_date:'2027-02-16'}]}]){
    const {response}=await call('/day',requested,today,published,bad);
    assert.equal(response.code,503,'Mixed day bindings must never reach a manager');
  }
}
for(const now of [null,'not-a-date','2027-02-29','2100-02-29','2027-02-15T00:00:00Z']){
  for(const path of ['/day','/audit/day','/audit','/current-owner','/generation-window']){
    const {response}=await call(path,'2027-02-14',now);
    assert.equal(response.code,503,path+' cannot read history without an observed service date');
  }
}
for(const path of ['/day','/audit/day','/current-owner','/generation-window']){
  const {response}=await call(path,'2027-02-14');
  assert.equal(response.code,200,path+' retains confirmed history');
  if(path==='/generation-window')assert.equal(response.body.data.ready_days,1);
}
// Grouping removes the individual segment bindings. Retain day authority
// even when there are no roster rows to carry the publication identity.
{
  const bound={governed:true,projection_status:'current',version_id:'v',publication_id:'p',projection_id:'x'};
  const open={...bound,segment_id:'open-1',service_date:today,group_code:'AQUARIUM',group_name:'Aquarium',status:'OPEN',
    owner_type:'OPEN',assigned_employee_id:null,coverage_start:'07:30',coverage_end:'15:00'};
  const {response}=await call('/day',today,today,true,{day_segments:[open]});
  assert.equal(response.code,200);
  assert.deepEqual(response.body.data.authority,bound);
  assert.deepEqual(response.body.data.roster,[]);
  assert.equal(response.body.data.groups[0].segments[0].status,'OPEN');
  const historical=await call('/day','2027-02-14');
  assert.equal(historical.response.body.data.authority,undefined);
}
// A weekly header alone cannot prove work for a current or upcoming day.
for(const date of [today,'2027-02-16']){
  for(const day_roster of [[],[{governed:true,projection_status:'current',version_id:'v',publication_id:'p',projection_id:'x'}]]){
    const {response}=await call('/day',date,today,true,{day_roster});
    assert.equal(response.code,503,'No dated occurrences under a current header');
    assert.equal(response.body.data,undefined);
  }
}
assert.equal((await call('/day','2027-02-14',today,true)).response.code,200,'Retain the issued historical record');

if(process.argv.includes('--print-queries')){
  const queries={};
  for(const [name,path] of Object.entries({window:'/generation-window',day:'/day',audit:'/audit',owner:'/current-owner',detail:'/audit/day'})){
    const {queries:[sql]}=await call(path,today);
    queries[name]=sql;
  }
  console.log(JSON.stringify(queries));
}else console.log('PASS same-day and future daily schedules refused, missing dates reported and verified history retained');
