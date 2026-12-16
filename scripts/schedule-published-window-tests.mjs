import assert from 'node:assert/strict';
import { createScheduleRouter } from '../src/schedule-api.js';

const sources = ['static_weekly_projection', 'legacy_daily_schedule'];
const dates = ['2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03'];
const current = { governed: true, projection_status: 'current', source: sources[0], publication_id: 'p', projection_id: 'a' };
const rows = [
  { ...current, roster_count: 2, assignment_count: 3 },
  { ...current, projection_status: 'stale_staffing_change', roster_count: null, assignment_count: null },
  { ...current, roster_count: 0, assignment_count: 0 },
  { governed: false, projection_status: 'legacy_ungoverned', source: sources[1], roster_count: 1, assignment_count: 1 },
].map((row, index) => ({ ...row, service_date: dates[index] }));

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
const { response, sql } = await checkWindow(rows);
assert.equal(response.statusCode, 200);
assert.deepEqual(response.body.data.window.map(row => row.ready), [true, false, true, true]);
assert.equal(response.body.data.ready_days, 3);
assert.equal(response.body.data.missing_days, 1);
assert.equal(response.body.data.auto_generation.trigger_auto_ignored, true);
assert.match(response.body.data.ai_summary, /2026-11-01/);
for (const invalid of [rows.slice(1), [rows[0],rows[0],...rows.slice(2)], rows.map(row => ({...row,governed:null})),
  rows.map(row => ({...row,source:null})), rows.map(row => ({...row,projection_status:null}))]) {
  assert.equal((await checkWindow(invalid)).response.statusCode,503);
}
if (process.argv.includes('--print-query')) process.stdout.write(sql);
else console.log('Published schedule window passed current, stale, published-empty and legacy dates, a DST boundary, five incomplete-authority refusals and zero writes.');
