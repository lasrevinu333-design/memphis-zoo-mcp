import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createScheduleRouter} from '../src/schedule-api.js';
import {readPublicSchedule} from '../src/public-dashboard-details.js';
import {fetchCurrentMemphisScheduleSegments} from '../src/ai/memphis-ai-daily.js';
import {generateWeeklyScheduleReply} from '../src/ai/memphis-ai-weekly.js';
const date='2027-01-16',id=n=>'30000000-0000-4000-8000-'+String(n).padStart(12,'0');
const bound={service_date:date,current_service_date:date,governed:true,authority_source:'static_weekly_projection',
 source:'static_weekly_projection',version_id:id(1),publication_id:id(2),projection_id:id(3),projection_status:'current'};
const open={...bound,segment_id:id(4),status:'OPEN',owner_type:'OPEN',assigned_employee_id:null,group_code:'AQUARIUM',
 group_name:'Aquarium',coverage_start:'09:00',coverage_end:'11:30'};
const second={...open,segment_id:id(5),coverage_start:'15:00',coverage_end:'15:30'};
const assigned={...open,segment_id:id(6),coverage_start:'11:30',coverage_end:'15:00',
 status:'ASSIGNED',owner_type:'EMPLOYEE',assigned_employee_id:id(7)};
const full=[open,assigned,second];
async function get(path,segments,items=[{...assigned,occurrence_id:id(6)}]){
 const queries=[],auth=(_req,_res,next)=>next();
 const router=createScheduleRouter({requireOpsManagerAuth:auth,requireAdminApiAuth:auth,runReadOnlySql:async sql=>{
   queries.push(sql);
   if(sql.includes('static_weekly_v27_read_home_time_facts')&&!sql.includes('day_roster'))return [];
   if(sql.includes('static_weekly_v5_read_employee_day'))return [{data:{...bound,employee_id:id(7),projection_authority_revision:4,
    shift:{start:'08:00',end:'17:00',active:true},all_items:items,current_items:[],items:[]}}];
   if(segments===null)throw Object.assign(Error('PRIVATE'),{code:'ZWS07'});
   if(sql.includes('projection_authority_revision::text')){
    return [{...bound,projection_authority_revision:'4',owned_ids:segments.filter(r=>r.assigned_employee_id===id(7)).map(r=>r.segment_id),
      segment_count:segments.length}];
   }
   return [{...bound,day_roster:[],day_segments:segments,assignments:segments.map(s=>({...s,assignment_id:s.segment_id})),
    same_authority:true,roster:[],assignment_count:segments.length,roster_count:0}];
 }});
 const res={status(code){this.code=code;return this;},setHeader(){},json(body){this.body=body;}};
 await router.stack.find(layer=>layer.route?.path===path).route.stack.at(-1).handle({
   query:{service_date:date,days:'1',employee_id:id(7),location_code:'TEST'},body:{service_date:date}},res);
 return {res,queries};
}
for(const path of ['/day','/audit','/ai/audit']){
 test(path+' rejects an empty or repeated current interval',async()=>{
  for(const rows of [[],[open,assigned,open]]){
    const {res}=await get(path,rows);
    assert.equal(res.code,503);assert.equal(res.body.data,undefined);
  }
  assert.equal((await get(path,full)).res.code,200);
 });
}
test('an incomplete reader is unavailable everywhere, never a gap or off day',async()=>{
 for(const path of ['/generation-window','/day','/audit/day','/audit','/ai/audit','/current-owner','/work-status']){
  const {res}=await get(path,null);assert.equal(res.code,503,path);
  assert.equal(res.body.data,undefined);assert.doesNotMatch(JSON.stringify(res.body),/PRIVATE/);
 }
});
test('employee final read uses the complete day and exact assigned occurrences before release',async()=>{
 for(const rows of [[],[open,second],[open,{...assigned,segment_id:id(8)},second],[...full,assigned]]){
  const {res}=await get('/work-status',rows);assert.equal(res.code,503);assert.equal(res.body.data,undefined);
 }
 const {res,queries}=await get('/work-status',full);
 assert.equal(res.code,200);assert.match(queries.at(-1),/static_weekly_v6_read_schedule_segments/);
 assert.doesNotMatch(JSON.stringify(res.body),/owned_ids|segment_count/);
 assert.equal((await get('/work-status',[open,second],[])).res.code,200,'shift without owned work');
});
test('viewer refuses an empty, mixed or duplicate schedule and retains both open intervals',async()=>{
 const read=assignments=>readPublicSchedule(async()=>[{data:{...bound,assignments,roster:[]}}],date);
 for(const rows of [[],[open,open],[open,{...assigned,projection_id:id(9)}],[{...open,service_date:'2027-01-15'}]]){
  const response=await read(rows);
  assert.equal(response.projection_status,'unavailable');assert.deepEqual(response.assignments,[]);
 }
 const mixed=await readPublicSchedule(async()=>[{data:{...bound,assignments:full,roster:null}}],date);
 assert.equal(mixed.projection_status,'unavailable');
 const good=await read(full);
 assert.deepEqual(good.assignments.map(r=>[r.status,r.coverage_start,r.coverage_end]),
  [['OPEN','09:00','11:30'],['ASSIGNED','11:30','15:00'],['OPEN','15:00','15:30']]);
 assert.doesNotMatch(JSON.stringify(good),/segment_id|assigned_employee_id/);
});

test('Messenger distinguishes an unverified reader from a real opening on daily and weekly answers',async()=>{
 const day={...bound,schema:'memphis.schedule-day.v1',status:'current',rows:[{working:true,employee_id:id(7)}]};
 const read=items=>async sql=>{
   if(sql.includes('custodial_memphis_schedule_day'))return [{data:day}];
   if(items===null)throw Object.assign(Error('PRIVATE'),{code:'ZWS07'});
   return [{authority:bound,segments:items,assignments:items}];
 };
 const weekly=items=>generateWeeklyScheduleReply({runReadOnlySql:read(items),todayServiceDate:date,relativeServiceDate:date});
 for(const items of [[],[open,open],null]){
   assert.equal(await fetchCurrentMemphisScheduleSegments(read(items),date,day),null);
   assert.equal((await weekly(items)).meta.publication_unavailable,true);
 }
 assert.deepEqual(await fetchCurrentMemphisScheduleSegments(read(full),date,day),full);
 assert.match((await weekly([open,second])).text,/UNCOVERED.*Aquarium 09:00-11:30.*UNCOVERED.*Aquarium 15:00-15:30/);
});
