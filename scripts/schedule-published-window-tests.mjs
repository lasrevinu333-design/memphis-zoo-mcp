import assert from 'node:assert/strict';
import { createScheduleRouter } from '../src/schedule-api.js';

const sources = ['static_weekly_projection', 'legacy_daily_schedule'];
const dates = ['2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03'];
const current = { governed: true, version_id: 'v', projection_status: 'current', source: sources[0], publication_id: 'p', projection_id: 'a' };
const rows = [
  { ...current, roster_count: 2, assignment_count: 3 },
  { ...current, projection_status: 'stale_staffing_change', roster_count: null, assignment_count: null },
  { ...current, roster_count: 0, assignment_count: 0 },
  { governed: false, projection_status: 'legacy_ungoverned', source: sources[1], roster_count: 1, assignment_count: 1 },
].map((row, index) => ({ ...row, service_date: dates[index], current_service_date:'2026-11-04' }));

async function checkWindow(result) {
  const queries = [], writes = [];
  const unexpected = (...args) => { writes.push(args); throw Error('Unexpected mutation'); };
  const authorize = (_request, _response, next) => next();
  const router = createScheduleRouter({
    runReadOnlySql: async sql => { queries.push(sql); return result; },
    runCommand: unexpected, runRpc: unexpected, requireAdminApiAuth: authorize, requireOpsManagerAuth: authorize,
  });
  const route = router.stack.find(layer => layer.route?.path === '/generation-window').route;
  assert.equal(route.stack[0].handle, authorize);
  const response = {status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; }};
  await route.stack.at(-1).handle({query:{service_date:dates[0],days:'4',trigger_auto:'1'}}, response);
  assert.equal(queries.length, 1);
  assert.deepEqual(writes, []);
  return { response, sql: queries[0] };
}
// Old clients may still try to force daily generation. Require admin auth first,
// then refuse both routes before resolving dates, reading or writing a schedule.
const manager = (_req, _res, next) => next();
const admin = (req, res, next) => req.admin ? next() : res.status(403).json({ok:false});
const calls = [];
const unexpected = (...args) => { calls.push(args); throw Error('Unexpected schedule call'); };
const retired = createScheduleRouter({
  runReadOnlySql: unexpected, runCommand: unexpected, runRpc: unexpected,
  requireAdminApiAuth: admin, requireOpsManagerAuth: manager,
});
function capture(complete = () => {}) {
  return {status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; complete(this); }};
}
for (const path of ['/generate-daily', '/generate-range']) {
  const route = retired.stack.find(layer => layer.route?.path === path && layer.route.methods.post).route;
  assert.equal(route.stack[0].handle, admin);
  for (const allowed of [false, true]) {
    const req = { method:'POST', admin:allowed, body:{ service_date:dates[0], days:7, force:true } };
    const res = await new Promise((resolve, reject) => route.dispatch(req, capture(resolve), reject));
    assert.equal(res.statusCode, allowed ? 410 : 403);
    if (allowed) {
      assert.equal(res.body.code, 'schedule_generation_retired');
      assert.match(res.body.error, /Weekly Schedule/);
    }
    assert.deepEqual(calls, []);
  }
}
const missing = createScheduleRouter({
  requireAdminApiAuth: admin, requireOpsManagerAuth: manager,
  runCommand: unexpected, runRpc: unexpected,
  runReadOnlySql: async query => query.includes('static_weekly_v6_schedule_authority_state')
    ? [{ service_date: query.match(/'(\d{4}-\d{2}-\d{2})'::date/)[1], governed:false, current_service_date:dates[1], authority_source:sources[1], projection_status:'legacy_ungoverned' }]
    : [{ current_service_date:dates[1], roster_count:0, assignment_count:0 }],
});
const day = missing.stack.find(layer => layer.route?.path === '/day').route;
assert.equal(day.stack[0].handle, manager);
for (const date of dates.slice(0, 2)) {
  const res = capture();
  await day.stack.at(-1).handle({query:{service_date:date}}, res);
  const historical = date === dates[0];
  assert.equal(res.statusCode, historical ? 404 : 503);
  assert.equal(res.body.code, historical ? 'schedule_not_found' : 'schedule_not_ready');
  if (!historical) assert.match(res.body.error, /Weekly Schedule/);
  assert.doesNotMatch(res.body.error, /generat/i);
  assert.deepEqual(calls, []);
}
const { response, sql } = await checkWindow(rows);
assert.equal(response.statusCode, 200);
assert.deepEqual(response.body.data.window.map(row => row.ready), [true, false, true, true]);
assert.equal(response.body.data.ready_days, 3);
assert.equal(response.body.data.missing_days, 1);
assert.equal(response.body.data.auto_generation.trigger_auto_ignored, true);
assert.deepEqual(response.body.data.auto_generation, {
  running:false, last_started_at:null, last_completed_at:null, last_window_start:null,
  generated_days:0, trigger_auto_requested:true, trigger_auto_ignored:true, generation_endpoint:null,
});
assert.match(response.body.data.ai_summary, /2026-11-01/);
for (const invalid of [rows.slice(1), [rows[0],rows[0],...rows.slice(2)], rows.map(row => ({...row,governed:null})),
  rows.map(row => ({...row,source:null})), rows.map(row => ({...row,projection_status:null}))]) {
  assert.equal((await checkWindow(invalid)).response.statusCode,503);
}
for(const altered of [
 {...rows[0],version_id:null}, {...rows[0],source:sources[1]}, {...rows[0],projection_id:null}, {...rows[0],publication_id:null},
 {...rows[0],assignment_count:null}, {...rows[0],roster_count:-1}, {...rows[0],assignment_count:'2'},
 {...rows[0],governed:false}, {...rows[3],service_date:dates[0],projection_id:'stale'},
 {...rows[3],service_date:dates[0],roster_count:null},
]){
 assert.equal((await checkWindow([altered,...rows.slice(1)])).response.statusCode,503);
}

// Keep the historical empty publication above. A present or future day
// needs actual dated occurrences, including explicit OPEN intervals.
for(const now of [dates[0],dates[2]]){
  const sample=rows.map(row=>({...row,current_service_date:now}));
  for(const roster_count of [0,5]){
    sample[2].roster_count=roster_count;
    const {response}=await checkWindow(sample);
    assert.equal(response.statusCode,200);
    const data=response.body.data;
    assert.equal(data.window[2].ready,false);
    assert.equal(data.window[2].assignment_count,null);
    assert.match(data.ai_summary,/Missing days: .*2026-11-02/);
  }
  Object.assign(sample[2],{roster_count:0,assignment_count:23});
  assert.equal((await checkWindow(sample)).response.body.data.window[2].ready,true);
}

if (process.argv.includes('--print-query')) process.stdout.write(sql);
else console.log('Published schedule window passed current, stale, published-empty and legacy dates, a DST boundary, incomplete-authority refusals and zero writes.');
