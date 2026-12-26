import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createScheduleRouter } from '../src/schedule-api.js';

const date = '2026-11-23';
const published = { service_date:date, version_id:'v', governed:true, source:'static_weekly_projection', projection_status:'current',
  publication_id:'p', projection_id:'x', same_authority:true, roster:[], assignments:[] };
const legacy = { ...published, version_id:null, service_date:date, current_service_date:'2026-11-24', governed:false, source:'legacy_daily_schedule', projection_status:'legacy_ungoverned',
  publication_id:null,projection_id:null };
async function audit(day, { path='/audit', rules=[], serviceDate=date, includeAi=false }={}) {
  const queries=[], writes=[];
  const denied=async (...args)=>{writes.push(args);throw Error('Unexpected write or external call');};
  const authorize=(_req,_res,next)=>next();
  const router=createScheduleRouter({runReadOnlySql:async sql=>{
    queries.push(sql);
    if (sql.includes('sch_validate_operational_schedule_rules')) {
      if (rules instanceof Error) throw rules;
      return rules;
    }
    return day==null?[]:[{...day,assignments:day.assignments.map((row,index)=>({assignment_id:'fixture-'+index,...row}))}];
  },runRpc:denied, runCommand:denied,requireAdminApiAuth:authorize});
  const route=router.stack.find(layer=>layer.route?.path===path).route;
  assert.equal(route.stack[0].handle,authorize);
  const res={status(code){this.code=code;return this;},json(body){this.body=body;}};
  await route.stack.at(-1).handle({query:{service_date:serviceDate,ai:includeAi?'1':'0'},body:{service_date:serviceDate,include_ai:includeAi}},res);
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
  // A vacant duty is different from an invalid assignment. Even when no one
  // can work, each area and interval must remain visible in Memphis time.
  const interval={group_name:'Aquarium',status:'OPEN',owner_type:'OPEN',assigned_employee_id:null,
    coverage_purpose:'area_owner',coverage_start:'09:00:00',coverage_end:'11:30:00'};
  const afternoon={...interval,coverage_start:'13:00:00',coverage_end:'15:30:00'};
  const uncovered={...published,assignments:[interval,afternoon]};
  const before=globalThis.fetch;
  const key=process.env.SCHEDULE_GEMINI_API_KEY;
  const prompts=[];
  try{
    process.env.SCHEDULE_GEMINI_API_KEY='fixture-only';
    let response;
    globalThis.fetch=async(_url,options)=>{
      prompts.push(JSON.parse(options.body).contents[0].parts[0].text);
      if(!response)throw Error('Offline fixture');
      return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify(response)}]}}]})};
    };
    for(const path of ['/audit','/ai/audit']){
      const all=Array.from({length:23},(_,i)=>({...interval,group_name:'Area '+i}));
      const full=await audit({...published,assignments:all},{path});
      assert.equal(full.res.body.data.ai_review,null);
      assert.deepEqual(full.res.body.data.issues.map(x=>x.group_name),all.map(x=>x.group_name));
      assert.deepEqual(full.res.body.data.issue_counts,{total:23,critical:0,error:0,warning:23,info:0});
      const single=await audit({...published,roster:[active],assignments:[assigned,
        {...interval,group_name:null,group_code:'WEST',coverage_start:'16:00',coverage_end:'24:00'}]},{path});
      assert.equal(single.res.body.data.balance.total_work_load,7.5);
      assert.match(single.res.body.data.summary,/1 uncovered interval\./);
      assert.match(single.res.body.data.issues[0].message,/WEST.*16:00.*24:00/);
      for(const answer of [null,'fail','pass','review']){
        response=answer&&{summary:answer==='review'?'Review the gaps':'Conflicting advice',logic_status:answer};
        const {res,queries}=await audit(uncovered,{path,includeAi:true});
        assert.equal(res.code,200);
        assert.equal(queries.length,1);
        const {issues,issue_counts,ai_review,summary,balance}=res.body.data;
        assert.deepEqual(issue_counts,{total:2,critical:0,error:0,warning:2,info:0});
        assert.equal(balance.employee_count,0);
        assert.match(summary,/2 uncovered intervals/i);
        assert.equal(ai_review.logic_status,'review');
        assert.doesNotMatch(ai_review.summary,/Conflicting advice/);
        assert.equal(ai_review.provider,answer==='review'?'gemini':'rule-based');
        assert.equal(issues.length,2);
        for(const [i,row] of uncovered.assignments.entries()){
          const issue=issues[i];
          assert.equal(issue.type,'open_coverage');
          assert.equal(issue.severity,'warning');
          for(const text of ['UNCOVERED',date,row.group_name,row.coverage_start,row.coverage_end,'Memphis']){
            assert.ok(issue.message.includes(text),issue.message);
          }
        }
        assert.match(prompts.at(-1),/uncovered.*publish/i);
        assert.doesNotMatch(prompts.at(-1),/open-coverage.*blockers/);
      }
      response={logic_status:'pass',summary:'Conflicting advice'};
      for(const [invalid,type] of [
        [{...assigned,active_roster_employee:false},'assigned_employee_not_on_active_roster'],
        [{...assigned,coverage_end:'18:00:00'},'coverage_outside_shift_window'],
        [{...interval,coverage_end:null},'open_coverage'],
        [{...interval,coverage_start:interval.coverage_end},'open_coverage'],
        [{...interval,coverage_end:'25:00'},'open_coverage'],
        [{...interval,assigned_employee_id:'a'},'open_coverage'],
        [{...interval,status:'REVIEW'},'open_coverage'],
        [{...interval,group_name:null},'open_coverage']
      ]){
        const {res}=await audit({...published,roster:[active],assignments:[interval,invalid]},{path,includeAi:true});
        const data=res.body.data;
        assert.equal(data.ai_review.logic_status,'fail');
        assert.ok(data.issues.some(x=>x.type===type&&['critical','error'].includes(x.severity)));
        assert.equal(data.issue_counts.warning,1);
      }
    }
    assert.equal(prompts.length,24);
  }finally{
    globalThis.fetch=before;
    if(key===undefined)delete process.env.SCHEDULE_GEMINI_API_KEY;
    else process.env.SCHEDULE_GEMINI_API_KEY=key;
  }
  console.log('PASS two manager audit routes, 24 local review responses, exact gaps and independent assignment errors');
  const old=rows?.legacy??{...legacy,roster:[{employee_id:'old',employee_name:'Legacy owner'}],assignments:[
    {...assigned,assigned_employee_id:'old',assigned_employee_name:'Legacy owner',load_points:99}]};
  const oldRule={violation_type:'invalid_gift_shop_template',group_name:'Legacy only'};
  const tested=await audit(old,{rules:[oldRule]});
  assert.equal(tested.queries.length,2);assert.equal(tested.res.body.data.balance.total_work_load,99);
  assert.deepEqual(tested.res.body.data.issues.map(x=>x.type),[oldRule.violation_type]);
  const unavailable=(await audit(old,{rules:new Error('Reader unavailable')})).res.body.data;
  assert.equal(unavailable.issues[0].type,'validator_unavailable');assert.match(unavailable.summary,/could not verify/);
  assert.equal((await audit({...published,current_service_date:date})).res.code,503);
  const off=await audit(rows?.empty??{...published,current_service_date:'2026-11-24'});
  assert.equal(off.res.body.data.balance.employee_count,0);assert.equal(off.res.body.data.issue_counts.total,0);
  for(const day of [null,rows?.stale??{...published,projection_status:'stale_staffing_change'},
    rows?.mixed??{...published,same_authority:false},{...published,projection_id:null},{...published,roster:null},
    {...published,service_date:'2026-11-24'}, {...published,version_id:null}]) {
    const {res,queries}=await audit(day);
    assert.equal(res.code,503);assert.equal(res.body.ok,false);assert.equal(queries.length,1);
  }
  console.log('Published and legacy totals, open and contractor work, both manager routes, dated hard rules, empty days, stale publication and inconsistent snapshot passed.');
}
