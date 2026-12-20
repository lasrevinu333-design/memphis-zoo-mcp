import {validVisitCapture} from '../src/gps-time.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {types} from 'pg';
import {offsiteDuringCleaning, surveyedDuringCleaning} from '../src/work-session-offsite.js';
import {readGpsMapHistory, HISTORY_SQL} from '../src/gps-map-history.js';
import perimeter from '../src/memphis-zoo-perimeter.cjs';

const parsePgTime = types.getTypeParser(types.builtins.TIMESTAMPTZ);
const time = ms => parsePgTime('2026-12-19 20:40:00.' + ms + '+00');
const id = n => '30000000-0000-4000-8000-' + String(n).padStart(12,'0');
const worker = id(1), other = id(2);
const visit = {
  session_status:'active', session_uuid:'visit', client_session_id:'visit', employee_id:worker,
  started_at:time(400), scanned_at:time(860), ended_at:null, ambiguous_capture:false,
  max_accuracy:100, max_speed:12, max_age_s:120, boundary_m:15, result:'location_uncalibrated',
  payload_json:{
    original_employee_id:worker, session_uuid:'visit', client_session_id:'visit',
    evidence_scope:'active_work_advisory', session_state:'active', authoritative:false,
    client_latitude:0, client_longitude:0, accuracy_m:7, observed_at:time(850).toISOString()
  }
};
const check = (row={},payload={},now=time(900)) => offsiteDuringCleaning(
  {...visit,...row,payload_json:{...visit.payload_json,...payload}},now.getTime());

test('a valid pg receipt ten milliseconds after capture is still eligible',()=>{
  assert.ok(visit.scanned_at instanceof Date);
  assert.equal(check(),true);
  assert.equal(check({started_at:time(850),scanned_at:time(850)}),true);
});
test('a pg start one millisecond after capture must reject the reading',()=>{
  assert.equal(check({started_at:time(851),scanned_at:time(860).toISOString()}),false);
});
test('a pg receipt after the server clock cannot confirm an advisory',()=>{
  assert.equal(check({started_at:new Date(time(400).getTime()-1000),scanned_at:time(901)},
    {observed_at:'2026-12-19T20:40:00Z'},
    time(900)),false);
  assert.equal(check({started_at:time(400),scanned_at:time(901)},
    {observed_at:time(850).toISOString()},time(900)),false);
});
test('off-site advice still requires the original employee and valid observation quality',()=>{
  const receipt = {scanned_at:visit.scanned_at.toISOString()};
  for (const payload of [{original_employee_id:other},{accuracy_m:0},{accuracy_m:101},
    {motion_speed_mps:13},{observed_at:time(861).toISOString()}]) assert.equal(check(receipt,payload),false);
  assert.equal(check(receipt,{},new Date(time(850).getTime()+120001)),false);
});

async function history(native, actor) {
  const [lon,lat] = perimeter.record.geometry.coordinates[0][0];
  const row = {
    source_kind:native?'native_offline_context':'session', open_work_id:id(3),
    work_session_id:native?null:id(3), work_context_id:native?id(3):null,
    work_session_uuid:visit.session_uuid, client_session_id:visit.client_session_id,
    employee_id:worker, work_device_id:id(4), work_location_id:id(5),
    location_code:'TEST', device_identifier:'TEST', work_status:'active', max_accuracy:100, max_speed:12,
    started_at:visit.started_at, ended_at:null, event_id:id(6),
    event_device_id:id(4), event_location_id:id(5), event_session_id:native?null:id(3),
    event_device_identifier:'TEST', event_location_code:'TEST', association_count:1,
    event_result:visit.result, received_at:visit.scanned_at,
    payload_json:{...visit.payload_json, original_employee_id:actor, client_latitude:lat, client_longitude:lon}
  };
  const [path] = await readGpsMapHistory({assertNamedManager:async()=>true,
    runReadOnlySql: async()=>[row], now:()=>time(900).getTime()});
  return path;
}
test('the history reader keeps the recorded actor for comparison',()=>{
  assert.ok(HISTORY_SQL.includes("se.payload_json->'original_employee_id'"));
});
test('a conflicting GPS actor withholds the path for native and materialized visits',async()=>{
  for (const native of [true,false]) {
    const path = await history(native, other);
    assert.equal((await history(native,null)).incomplete,true);
    assert.equal((await history(native,'')).incomplete,true);
    assert.equal(path.incomplete,true);
    assert.equal(path.observations.length,0);
    assert.equal(path.session.employeeId,worker);
    assert.equal(JSON.stringify(path).includes(other),false);
  }
});
test('matching actor is retained without exporting the raw actor field',async()=>{
  for (const native of [true,false]) {
    const path = await history(native, worker);
    assert.equal(path.incomplete,false);
    assert.equal(path.observations[0].employee_id,worker);
    assert.equal(path.observations[0].quality,'stored_active_work_measurement');
    assert.equal(Object.hasOwn(path.observations[0].payload_json,'original_employee_id'),false);
  }
});

test('the Dashboard cannot label a different worker’s surveyed GPS as the current visit',async()=>{
  const src = readFileSync(new URL('../src/index.js',import.meta.url),'utf8');
  const start = src.indexOf('app.get("/dashboard-api/work-session-alerts", requireOpsManagerAuth,');
  const end = src.indexOf('\nfunction offlineAuthorityManagerId',start);
  assert.ok(start>0 && end>start);
  const now = Date.now();
  const rows = ['near','away'].flatMap(result=>[worker,other].map(actor=>({
    ...visit,result,started_at:new Date(now-2000),scanned_at:new Date(now-500),
    payload_json:{...visit.payload_json,observed_at:new Date(now-1000).toISOString(),authoritative:true,
      authority_scope:'surveyed_location_radius',original_employee_id:actor}
  })));
  const capture=now-1000;
  for(const overrides of [
    {started_at:new Date(capture+1)}, {scanned_at:new Date(capture-1)},
    {started_at:null}, {scanned_at:null}, {scanned_at:new Date(now+60000)},
    {payload_json:{...rows[0].payload_json,observed_at:'2026-02-30T12:00:00Z'}},
    {payload_json:{...rows[0].payload_json,observed_at:new Date(capture).toISOString().slice(0,-1)}}
  ])rows.push({...rows[0],...overrides});
  rows.push({...rows[0],started_at:new Date(capture),scanned_at:new Date(capture)});
  let handler;
  vm.runInNewContext(src.slice(start,end),{
    app:{get:(_path,_auth,fn)=>{handler=fn;}}, requireOpsManagerAuth:()=>{},
    runReadOnlySql:async()=>rows, offsiteDuringCleaning, surveyedDuringCleaning, validVisitCapture, APP_VERSION:'test',RELEASE_ID:'test'
  });
  const res = {set(){},status(code){this.code=code;return this;},json(data){this.body=data;}};
  await handler({},res);
  assert.equal(res.code,200);
  const data = JSON.parse(JSON.stringify(res.body.data));
  assert.deepEqual(data.map(r=>r.result),['near','gps_unverified','away','gps_unverified',
    ...Array(7).fill('gps_unverified'),'near']);
  for(const invalid of data.slice(4,-1))assert.equal(invalid.payload_json.observed_at,undefined);
  assert.equal(data.at(-1).payload_json.observed_at,new Date(capture).toISOString());
  assert.doesNotMatch(JSON.stringify(data),/original_employee_id|client_latitude|client_longitude/);
});
