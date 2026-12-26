import {mapManagerBinding,recheckMapManager} from '../src/auth/private-map-manager.js';
const managerSession={role:'ops_manager',manager_id:'94000000-0000-4000-8000-000000000001',
  credential_id:'94000000-0000-4000-8000-000000000002',device_id:'synthetic',expires_at:'2099-01-01T00:00:00Z',
  permissions:{schema:'custodial.manager-permissions.v1',read:true,owner:false},token:'original'};
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { readGpsMapHistory, HISTORY_SQL } from '../src/gps-map-history.js';
import * as time from '../src/gps-time.js';
import * as advisory from '../src/work-session-offsite.js';

const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const start = src.indexOf('app.get("/dashboard-api/work-session-alerts", requireOpsManagerAuth,');
const end = src.indexOf('\nfunction offlineAuthorityManagerId', start);
assert.ok(start > 0 && end > start);
const now = Date.parse('2026-12-19T19:00:00Z');
const stamp = delta => new Date(now + delta).toISOString();
let handler, rows, sql, options;
vm.runInNewContext(src.slice(start, end), {
  ...time, ...advisory, Date: class extends Date { static now() { return now; } },
  app: { get: (_route, _gate, fn) => { handler = fn; } }, mapManagerBinding,recheckMapManager,requireOpsManagerAuth(_req,_res,next) { next(); },
  runReadOnlySql: async (query, opts) => { sql = query; options = opts; return rows; },
  APP_VERSION: 'test', RELEASE_ID: 'test', console: { error() {} }
});
async function dashboard(input) {
  rows = input;
  const res = { set(k, v) { this[k] = v; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  await handler({memphisAuth:managerSession}, res);
  assert.equal(res.code, 200);
  assert.equal(res['Cache-Control'], 'private, no-store');
  assert.equal(options?.requireComplete, true);
  assert.doesNotMatch(JSON.stringify(res.body), /PRIVATE|latitude|longitude|accuracy_m|distance_m|notes|original_employee_id/);
  return JSON.parse(JSON.stringify(res.body.data));
}
await dashboard([]);
if (process.argv.includes('--print-queries')) {
  console.log(JSON.stringify({ dashboard: sql, history: HISTORY_SQL }));
} else if (process.argv.includes('--postgres')) {
  const { readings, history, expected } = JSON.parse(readFileSync(0, 'utf8'));
  const data = await dashboard(readings);
  assert.equal(data.length, Object.keys(expected).length);
  assert.deepEqual(Object.fromEntries(data.map(r => [r.session_uuid, r.result])), expected);
  const paths = await readGpsMapHistory({ assertNamedManager: async () => true,
    runReadOnlySql: async query => { assert.equal(query, HISTORY_SQL); return history; }, now: () => now });
  const byId = Object.fromEntries(paths.map(p => [p.session.uuid, p]));
  assert.equal(byId.material.observations.length, 2);
  assert.equal(byId.native.observations.length, 1);
  assert.equal(byId.actor.incomplete, true);
  assert.equal(byId.actor.observations.length, 0);
  assert.equal(byId.finished, undefined);
  assert.equal(byId.empty.observations.length, 0);
  assert.doesNotMatch(JSON.stringify(paths), /PRIVATE|original_employee_id/);
  console.log('PASS PostgreSQL Dashboard and Map results for', data.length, 'synthetic visits');
} else {
  const base = {
    session_uuid:'visit', client_session_id:'visit', session_status:'active', employee_id:'employee',
    location_code:'AREA', device_identifier:'PHONE', started_at:stamp(-300000), ended_at:null, scanned_at:stamp(-100),
    ambiguous_capture:false, max_accuracy:100, max_speed:12, max_age_s:120, boundary_m:15, notes:'PRIVATE'
  };
  const sample = {
    observed_at:stamp(-2000), authoritative:true, authority_scope:'surveyed_location_radius',
    session_state:'active', evidence_scope:'active_work_advisory', session_uuid:'visit', client_session_id:'visit',
    original_employee_id:'employee', client_latitude:35.15, client_longitude:-89.99, accuracy_m:6,
    motion_speed_mps:2, notes:'PRIVATE'
  };
  const cases = [];
  for (const result of ['near','away','not_configured']) {
    const offsite = result === 'not_configured';
    const measure = offsite ? {...sample, authoritative:false, authority_scope:'advisory', client_latitude:35.3} : sample;
    function add(row, payload, valid=false) {
      cases.push({ row:{ ...base, result, ...row, payload_json:{ ...measure, ...payload } },
        expected: valid ? (offsite ? 'offsite_outside_zoo_campus' : result) : (offsite ? result : 'gps_unverified'),
        label: result + ' ' + Object.keys({...row, ...payload}).join(',') });
    }
    add({}, {}, true);
    add({max_age_s:30}, {}, true);
    add({}, {observed_at:stamp(-120000), accuracy_m:100, motion_speed_mps:12}, true);
    for (const change of [
      {session_status:'pending_submit'}, {ended_at:stamp(-50)}, {max_accuracy:5}, {max_speed:1},
      {max_age_s:1}, {max_age_s:undefined}, {max_speed:undefined}, {max_accuracy:null}, {ambiguous_capture:true},
      {client_session_id:'other'}, {started_at:stamp(-1999)}, {scanned_at:stamp(-2001)}, {scanned_at:stamp(1)}
    ]) add(change, {});
    for (const change of [
      {session_state:'completed'}, {evidence_scope:'post_session_advisory'}, {authoritative:offsite},
      {original_employee_id:'other'}, {original_employee_id:null}, {client_session_id:'PRIVATE'}, {session_uuid:'other'},
      {location_code:'PRIVATE'}, {device_identifier:'PRIVATE'}, {observed_at:stamp(-120001)},
      {accuracy_m:null}, {accuracy_m:0}, {accuracy_m:'2'}, {accuracy_m:101}, {client_latitude:91},
      {client_longitude:null}, {motion_speed_mps:12.01}, {motion_speed_mps:-1}, {motion_speed_mps:'3'}
    ]) add({}, change);
    if (!offsite) add({}, {authority_scope:'advisory'});
  }
  for (const result of ['offsite_outside_zoo_campus','PRIVATE','outside_scanned_location','inside_scanned_location'])
    cases.push({row:{...base, result, payload_json:{...sample,authoritative:false}}, expected:'gps_unverified', label:result});
  const data = await dashboard(cases.map(c => c.row));
  assert.equal(data.length,cases.length);
  cases.forEach(({expected,label}, i) => assert.equal(data[i].result,expected,label));
  for (const [i, item] of cases.entries()) {
    if (['near','away','offsite_outside_zoo_campus'].includes(item.expected))
      assert.equal(data[i].max_age_s, Math.min(120, item.row.max_age_s));
  }
  console.log('PASS', cases.length, 'Dashboard observation cases');
}
