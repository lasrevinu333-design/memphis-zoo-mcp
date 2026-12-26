import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const schedule = readFileSync(new URL('../src/schedule-api.js', import.meta.url), 'utf8');
const migrationFiles = [
  '20260716193526_foundation_repair_archive_cleanup.sql',
  '20260716193547_foundation_repair_schedule_audit.sql',
  '20260716193606_foundation_repair_schedule_window.sql',
  '20260716193627_foundation_repair_schedule_cron.sql',
  '20260716193644_foundation_repair_migration_log_compaction.sql',
  '20260716193725_foundation_repair_migration_runner_governance.sql',
  '20260716194539_foundation_repair_legacy_ledger_rollup.sql',
];
function migrationUrl(name) {
  const current = new URL(`../supabase/migrations/${name}`, import.meta.url);
  if (existsSync(current)) return current;
  return new URL(`../supabase/legacy_migrations/${name}`, import.meta.url);
}
const migration = migrationFiles
  .map((name) => readFileSync(migrationUrl(name), 'utf8'))
  .join('\n');

const readiness = schedule.match(/async function assertScheduleReadyForRead[\s\S]*?\n  }\n  async function loadFullDayScheduleItems/)?.[0] || '';
assert.ok(readiness, 'read-only schedule readiness helper must exist');
assert.doesNotMatch(readiness, /runRpc|runWriteSql|sch_ensure_daily_schedule/);
// The day reader delegates the current-date refusal to the shared history guard.
// Exercise the actual routes as well as the no-write and error contracts.
const historyGuard = schedule.match(/function requireHistoricalDate\(requested, current\) \{[\s\S]*?\n  \}/)?.[0] || '';
assert.match(historyGuard, /if \(!historicalDate\(requested, current\)\)/);
assert.match(historyGuard, /status: 503, code: 'schedule_not_ready'/);
assert.match(readiness, /requireHistoricalDate\(requested, authority\.current_service_date\);[\s\S]*requireHistoricalDate\(requested, currentServiceDate\);/);
assert.match(readiness, /error\.code = "weekly_schedule_rebuild_required"/);
assert.match(readiness, /error\.code = "schedule_not_found"/);
await import('./schedule-published-window-tests.mjs');
await import('./schedule-fixed-week-route-tests.mjs');

const windowRoute = schedule.match(/router\.get\("\/generation-window"[\s\S]*?\n  }\);/)?.[0] || '';
assert.ok(windowRoute, 'generation-window route must exist');
assert.doesNotMatch(windowRoute, /await maybeAutoGenerateWindow/);
assert.match(windowRoute, /trigger_auto_ignored/);
assert.match(schedule, /router\.post\("\/generate-range", requireSchedulePin/);

assert.equal(new Set(migrationFiles.map((name) => name.slice(0, 14))).size, migrationFiles.length);
assert.match(migration, /sch_ensure_schedule_window/);
assert.match(migration, /v_audit := public\.sch_audit_schedule_day\(v_date\)/);
assert.match(migration, /case when v_failed = 0 then 'completed' else 'failed' end/);
assert.doesNotMatch(migration, /then 'completed' else 'partial'/);
assert.match(migration, /mz-rolling-schedule-window-ready/);
assert.match(migration, /sch_audit_schedule_day_detail/);
assert.match(migration, /'readiness_status'/);
assert.match(migration, /truncate table public\.migration_log/);
assert.match(migration, /employee_planned_time_off[\s\S]*active = false/);
assert.match(migration, /Compact migration evidence; full SQL belongs in canonical source control/);
assert.match(migration, /legacy_application_write_rollups/);
assert.match(migration, /truncate table public\.migration_log_summary/);

console.log('FOUNDATION_REPAIR_TESTS_PASS');
