import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

assert.doesNotMatch(
  source,
  /from\s+public\.v_recent_scan_activity/i,
  'public dashboard summary must not query v_recent_scan_activity'
);

assert.doesNotMatch(
  source,
  /recent_activity\s*:/,
  'public dashboard summary response must not expose a recent_activity array'
);

assert.match(
  source,
  /import\s*\{\s*runReadOnlySql\s+as\s+runSupabaseReadOnlySql,\s*runReadOnlySnapshot\s*\}\s*from\s*["']\.\/supabase\/read\.js["']/,
  'dashboard catalog reads share the restricted read-only SQL adapter'
);

assert.match(source,/async function runPublicDashboardSummary\([^\n]*\) \{[\s\S]{0,160}await runReadOnlySnapshot\(\[/,
  'dashboard sections use one server-owned database snapshot');

// Exercise the actual bounded reader, with the SQL adapter replaced by a local double.
const body=source.match(/^async function runReadOnlySql\(sql,[\s\S]*?^\}/m)?.[0];
assert.ok(body);
let calls=0,reply;
const signal=new AbortController().signal;
const reader=Function('runSupabaseReadOnlySql','"use strict"; return ('+body+')')(async args=>{
  calls++;assert.equal(args.sql,'WITH sample AS (SELECT 1) SELECT * FROM sample');assert.equal(args.signal,signal);
  return reply;
});
const query='WITH sample AS (SELECT 1) SELECT * FROM sample';
const clean={rows:[{ok:true}],rowCount:1,originalRowCount:1,response_truncated:false,row_limit_truncated:false,omitted_oversized_rows:0};
reply=clean;
assert.equal(await reader(query,{signal,requireComplete:true}),clean.rows);
for(const violation of [{response_truncated:true},{row_limit_truncated:true},{omitted_oversized_rows:1},{originalRowCount:2}]){
 reply={...clean,...violation};
 await assert.rejects(reader(query,{signal,requireComplete:true}),/Complete bounded event source unavailable/);
 assert.equal(await reader(query,{signal}),clean.rows);
}
assert.equal(calls,9);
const aborted=Function('runSupabaseReadOnlySql','"use strict"; return ('+body+')')(async ({signal})=>signal.throwIfAborted());
await assert.rejects(aborted(query,{signal:AbortSignal.abort()}),e=>e.name==='AbortError');
assert.match(
  source,
  /app\.get\(["']\/dashboard-api\/work-session-alerts["'],\s*requireOpsManagerAuth[\s\S]{0,2200}where se\.event_type = 'work_position_check'[\s\S]{0,1600}res\.status\(200\)\.json\(\{\s*ok:\s*true,\s*data:\s*rows \|\| \[\]/,
  'dashboard work-session alerts must return authoritative GPS evidence for open sessions instead of a permanent empty fallback'
);

console.log('dashboard backend contract tests passed');
