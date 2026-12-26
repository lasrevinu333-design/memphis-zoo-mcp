import test from 'node:test';
import assert from 'node:assert/strict';
import {types} from 'pg';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {publicDashboardDetails} from '../src/public-dashboard-details.js';

const stamp='2026-11-09T10:00:00.000004Z', future='2026-11-09T10:00:00.000005Z';
const opening='2026-11-09T04:00:00-06:00', yesterday='2026-11-09T03:59:59.999999-06:00';
const snapshot={snapshot_at:stamp,operational_day_start:opening,active_locations:1,open_ticket_count:1};
const location={location_id:'room',location_code:'R',location_type:'restroom',status_code:'okay',status_color:'green',
 latest_completed_at:opening,latest_employee_name:'Cleaner',services_performed:['Sweep'],duration_display:'5 min',
 latest_completed_at_display:'04:00',latest_completed_session_uuid:'clean',latest_completed_session_id:'closed',
 latest_verified_check_at:stamp,latest_verified_checker_name:'Checker',latest_checked_at:stamp};
function viewer(changes,generated_at=stamp){
 const data={snapshot,meta:{contracts:{dashboard:'dashboard.v1'},generated_at},restrooms:[{...location,...changes}],exhibits:[],open_tickets:[]};
 return publicDashboardDetails(data).restrooms[0];
}
const source=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');
const body=source.slice(source.indexOf('async function runPublicDashboardSummary('),source.indexOf('async function runCanaryChecks()'));
async function read(includeProtectedTicketNote=false){
 const queries=[];
 const runReadOnlySql=async sql=>{
  queries.push(sql);
  if(sql.includes('v_admin_health_snapshot'))return [snapshot];
  if(sql.includes('v_location_dashboard_status'))return [location];
  if(sql.includes('v_open_maintenance_tickets'))return [{ticket_id:'ticket',maintenance_issue:'Other issue',recorded_issue_note:'PRIVATE_NOTE'}];
  assert.ok(sql.includes('read_current_verified_dashboard_checks_v1()'));
  return [];
 };
 const summary=vm.runInNewContext(body+'\nrunPublicDashboardSummary',{runReadOnlySql,runReadOnlySnapshot:qs=>Promise.all(qs.map(runReadOnlySql)),
  APP_VERSION:'test',RELEASE_ID:'test',DASHBOARD_CONTRACT_VERSION:'dashboard.v1',SCAN_CONTRACT_VERSION:'test',
  SCHEDULE_CONTRACT_VERSION:'test',MESSAGING_CONTRACT_VERSION:'test',EVENTS_CONTRACT_VERSION:'test'});
 const result=await summary({includeProtectedTicketNote});
 assert.equal(queries.length,4);
 return {result,queries};
}
test('public response excludes ticket notes even when a test adapter returns them',async()=>{
 const {result,queries}=await read();
 assert.doesNotMatch(JSON.stringify(publicDashboardDetails(result)),/PRIVATE_NOTE/);
 assert.doesNotMatch(queries.join(' '),/issue_payload/);
 assert.match((await read(true)).result.open_tickets[0].maintenance_issue,/PRIVATE_NOTE/);
});
test('Dashboard SQL preserves exact clocks before pg can collapse a future instant',async()=>{
 const parse=value=>types.getTypeParser(types.builtins.TIMESTAMPTZ)(value.replace('T',' ').replace('Z','+00'));
 assert.equal(parse(stamp).getTime(),parse(future).getTime());
 const {queries}=await read();
 const fields=['snapshot_at','location.open_session_started_at','location.latest_completed_at','location.latest_checked_at','latest_verified_check_at'];
 for(const field of fields)assert.ok(queries.some(sql=>sql.includes("to_char("+field+" at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') as "+field.split('.').at(-1))),field);
});
test('closed work uses the service day and both cutoffs, active work survives midnight',()=>{
 const active=viewer({open_session_status:'active',open_session_started_at:yesterday,open_session_uuid:'active',open_session_employee_name:'Active'});
 assert.equal(active.open_session_start_observed,true);
 assert.equal(active.open_session_employee_name,'Active');
 const pending=viewer({latest_completed_at:null,open_session_status:'pending_submit',open_session_started_at:opening,open_session_uuid:'saved'});
 assert.equal(pending.status_code,'okay');
 assert.equal(pending.open_session_start_observed,true);
 assert.equal(pending.latest_employee_name,null);
 assert.equal(active.latest_employee_name,'Cleaner');
 assert.equal(active.latest_verified_checker_name,'Checker');
 assert.equal(active.latest_completed_at,opening);
 for(const other of [yesterday,future,'bad']){
  const stale=viewer({latest_completed_at:other});
  assert.equal(stale.latest_employee_name,null);
  assert.deepEqual(stale.services_performed,[]);
  assert.equal(stale.latest_completed_session_uuid,null);
  assert.equal(stale.latest_completed_at_display,null);
  assert.equal(stale.duration_display,null);
  assert.notEqual(stale.status_code,'okay');
  const check=viewer({latest_verified_check_at:other,latest_checked_at:other});
  assert.equal(check.latest_employee_name,'Cleaner');
  assert.equal(check.latest_verified_checker_name,null);
  assert.equal(check.latest_checked_at,null);
 }
 assert.equal(viewer({latest_completed_at:stamp},opening).latest_employee_name,null);
 assert.equal(viewer({latest_completed_at:opening},opening).latest_employee_name,'Cleaner');
});
