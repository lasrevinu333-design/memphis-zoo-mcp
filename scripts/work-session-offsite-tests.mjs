import {test} from 'node:test';
import assert from 'node:assert/strict';
import perimeter from '../src/memphis-zoo-perimeter.cjs';
import {offsiteDuringCleaning} from '../src/work-session-offsite.js';

const now = Date.parse('2026-12-13T11:00:00Z');
const stamp = offset => new Date(now + offset).toISOString();
const sample = {
  session_status:'active', session_uuid:'visit-a', employee_id:'employee-a',
  started_at:stamp(-240000), scanned_at:stamp(-500), ended_at:null,
  max_accuracy:100, max_speed:12, boundary_m:15, max_age_s:120,
  ambiguous_capture:false, result:'not_configured', payload_json:{
    original_employee_id:'employee-a', session_uuid:'visit-a', client_session_id:'visit-a',
    evidence_scope:'active_work_advisory', session_state:'active', authoritative:false,
    client_latitude:35.31, client_longitude:-89.85, accuracy_m:7,
    observed_at:stamp(-1000), motion_speed_mps:null
  }
};
const check = (row={},payload={}) => offsiteDuringCleaning({...sample,...row,
  payload_json:{...sample.payload_json,...payload}}, now);
test('a quality checked offsite reading supports an advisory, without a surveyed position',()=>{
  assert.equal(check(),true);
  assert.equal(check({result:'location_uncalibrated'}),true);
  assert.equal(check({}, {observed_at:stamp(-120000),motion_speed_mps:12,accuracy_m:100}),true);
  assert.equal(sample.payload_json.authoritative,false);
});
test('no classification for expiry, impossible ordering or a different visit',()=>{
  for(const row of [{session_status:'pending_submit'},{session_status:'completed'},{session_uuid:'visit-b'},
    {ended_at:stamp(-750)},{employee_id:'employee-b'},{started_at:stamp(-999)},{scanned_at:stamp(-1001)},
    {scanned_at:stamp(1)},{ambiguous_capture:true},{ambiguous_capture:null},{started_at:null}])
    assert.equal(check(row),false,JSON.stringify(row));
  for(const p of [{observed_at:stamp(-120001)},{observed_at:stamp(1)},{observed_at:null},
    {observed_at:'invalid'},{session_uuid:'visit-b'},{client_session_id:'visit-b'},
    {evidence_scope:'post_session_advisory'},{original_employee_id:'employee-b'},
    {session_state:'pending_submit'},{authoritative:true}]) assert.equal(check({},p),false,JSON.stringify(p));
});
test('no reclassification of surveyed, uncertain, stale, rejected, or absent observations',()=>{
  for(const result of ['near','away','boundary_uncertain','gps_unverified','stale','future_clock',
    'low_accuracy','post_session','gps_duplicate_event','implausible_jump',null]) assert.equal(check({result}),false);
  for(const p of [{accuracy_m:101},{accuracy_m:0},{accuracy_m:'10'},{accuracy_m:null},{motion_speed_mps:12.001},
    {motion_speed_mps:-1},{motion_speed_mps:'9'},{client_latitude:Infinity},{client_longitude:null},
    {client_latitude:90.01},{client_longitude:-181}]) assert.equal(check({},p),false);
});
test('inside, every perimeter vertex, edge midpoint, and an overlapping uncertainty box are not offsite',()=>{
  const ring=perimeter.record.geometry.coordinates[0];
  const at=(lon,lat)=>check({},{client_latitude:lat,client_longitude:lon});
  assert.equal(at(-89.99,35.15),false);
  for(let i=1;i<ring.length;i++){
    const [x,y]=ring[i-1],[a,b]=ring[i];
    assert.equal(at(x,y),false);assert.equal(at((x+a)/2,(y+b)/2),false);
    for(const d of [-0.00005,0.00005]) assert.equal(at(x+d,y+d),false);
  }
});

test('invalid observation, receipt or start cannot label an employee off site',()=>{
 const instant=Date.parse('2026-03-02T12:00:01Z');
 const current={...sample,started_at:'2026-03-02T11:59:00Z',scanned_at:'2026-03-02T12:00:00.900+00:00',
  payload_json:{...sample.payload_json,observed_at:'2026-03-02T06:00:00-06:00'}};
 assert.equal(offsiteDuringCleaning(current,instant),true);
 const invalid='2026-02-30T12:00:00Z';
 for(const change of [{payload_json:{...current.payload_json,observed_at:invalid}},{scanned_at:invalid},{started_at:invalid}])
  assert.equal(offsiteDuringCleaning({...current,...change},instant),false);
});
