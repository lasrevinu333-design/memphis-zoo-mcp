import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createScheduleRouter } from '../src/schedule-api.js';

const date = '2026-11-23';
const published = { service_date:date, version_id:'v', governed:true, source:'static_weekly_projection', projection_status:'current',
  publication_id:'p', projection_id:'x', same_authority:true, roster:[], assignments:[] };
const legacy = { ...published, version_id:null, service_date:date, current_service_date:'2026-11-24', governed:false, source:'legacy_daily_schedule', projection_status:'legacy_ungoverned',
  publication_id:null,projection_id:null };
async function audit(day, { path='/audit', rules=[], serviceDate=date }={}) {
  const queries=[], writes=[];
  const denied=async (...args)=>{writes.push(args);throw Error('Unexpected write or external call');};
  const authorize=(_req,_res,next)=>next();
  const router=createScheduleRouter({runReadOnlySql:async sql=>{
    queries.push(sql);
    if (sql.includes('sch_validate_operational_schedule_rules')) {
      if (rules instanceof Error) throw rules;
      return rules;
    }
    return day==null?[]:[day];
  },runRpc:denied, runCommand:denied,requireAdminApiAuth:authorize});
  const route=router.stack.find(layer=>layer.route?.path===path).route;
  assert.equal(route.stack[0].handle,authorize);
  const res={status(code){this.code=code;return this;},json(body){this.body=body;}};
  await route.stack.at(-1).handle({query:{service_date:serviceDate,ai:'0'},body:{service_date:serviceDate,include_ai:false}},res);
  assert.deepEqual(writes,[]);
  return {res,queries};
}
if (process.argv.includes('--print-query')) {
  process.stdout.write((await audit(published)).queries[0]);
} else {
  const real=process.argv.indexOf('--postgres-rows');
  const rows=real>=0?JSON.parse(readFileSync(process.argv[real+1],'utf8')):null;
  const active={employee_id:'a',employee_name:'Published owner'};
  const assigned={assigned_employee_id:'a',assigned_employee_name:'Published owner',owner_type:'EMPLOYEE',
    group_name:'Published restroom',status:'ASSIGNED',coverage_start:'12:00:00',coverage_end:'13:00:00',
    shift_start:'11:00:00',shift_end:'16:00:00',active_roster_employee:true,load_points:7.5,is_restroom:true};
  const day=rows?.published??{...published,roster:[active],assignments:[assigned,
    {group_name:'Published open',status:'OPEN',coverage_purpose:'area_owner'},
    {group_name:'Contractor duty',status:'ASSIGNED',owner_type:'COVERALL'},
    {group_name:'Shop reminder',status:'ASSIGNED',coverage_purpose:'reminder',invalid_gift_reminder:true}]};
  for (const path of ['/audit','/ai/audit']) {
    const {res,queries}=await audit(day,{path,rules:new Error('Legacy-only routine must not execute')});
    assert.equal(res.code,200,JSON.stringify(res.body));
    const data=res.body.data;assert.equal(queries.length,1);
    assert.equal(data.publication_id,day.publication_id);assert.equal(data.projection_id,day.projection_id);
    assert.equal(data.balance.total_work_load,7.5); assert.equal(data.balance.employee_count,1);
    assert.deepEqual(data.balance.employee_loads.map(x=>[x.employee_name,x.work_load,x.work_segments,x.restroom_segments]),
      [['Published owner',7.5,1,1]]);
    assert.deepEqual(data.issues.map(x=>[x.type,x.group_name]),[
      ['invalid_gift_shop_daily_assignment','Shop reminder'],['open_coverage','Published open']]);
  }
  const old=rows?.legacy??{...legacy,roster:[{employee_id:'old',employee_name:'Legacy owner'}],assignments:[
    {...assigned,assigned_employee_id:'old',assigned_employee_name:'Legacy owner',load_points:99}]};
  const oldRule={violation_type:'invalid_gift_shop_template',group_name:'Legacy only'};
  const tested=await audit(old,{rules:[oldRule]});
  assert.equal(tested.queries.length,2);assert.equal(tested.res.body.data.balance.total_work_load,99);
  assert.deepEqual(tested.res.body.data.issues.map(x=>x.type),[oldRule.violation_type]);
  const unavailable=(await audit(old,{rules:new Error('Reader unavailable')})).res.body.data;
  assert.equal(unavailable.issues[0].type,'validator_unavailable');assert.match(unavailable.summary,/could not verify/);
  const off=await audit(rows?.empty??published);
  assert.equal(off.res.body.data.balance.employee_count,0);assert.equal(off.res.body.data.issue_counts.total,0);
  for(const day of [null,rows?.stale??{...published,projection_status:'stale_staffing_change'},
    rows?.mixed??{...published,same_authority:false},{...published,projection_id:null},{...published,roster:null},
    {...published,service_date:'2026-11-24'}, {...published,version_id:null}]) {
    const {res,queries}=await audit(day);
    assert.equal(res.code,503);assert.equal(res.body.ok,false);assert.equal(queries.length,1);
  }
  console.log('Published and legacy totals, open and contractor work, both manager routes, dated hard rules, empty days, stale publication and inconsistent snapshot passed.');
}
