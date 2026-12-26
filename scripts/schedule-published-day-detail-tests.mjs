import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createScheduleRouter } from '../src/schedule-api.js';

const id = n => '30000000-0000-4000-8000-' + String(n).padStart(12, '0');
const date = '2027-02-15';
const current = { governed: true, projection_status: 'current', publication_id: id(1), projection_id: id(2), version_id: id(3) };
const source = 'static_weekly_projection';
const person = (n, status = 'working', blockedWindows = []) => {
  const row = { ...current, source_type: source, employee_id: id(n), slot_id: id(n + 100), employee_name: 'Staff ' + n,
    active: status === 'working', staffing_state: status, shift_start: '07:00:00', shift_end: '16:00:00' };
  const availability = [{ serviceDate: date, dayOfWeek: 1, incumbentPersonId: row.employee_id, slotId: row.slot_id,
    status, blockedWindows, shift: { start: '07:00', end: '16:00' } }];
  return { ...row, home_record: { ...current, contract_version: 'employee-home-projected-record.v1', service_date: date,
    employee_id: row.employee_id, employee_active: true, roster: { ...row }, availability } };
};
const segment = (n, employee = 11, start = '08:00:00', end = '10:00:00') => ({ ...current, service_date: date, segment_id: id(n + 200),
  group_code: 'GROUP', group_name: 'Test restroom', segment_number: n, status: employee ? 'ASSIGNED' : 'OPEN',
  assigned_employee_id: employee ? id(employee) : null, owner_type: employee ? 'EMPLOYEE' : 'OPEN',
  coverage_start: start, coverage_end: end });
const pto = n => ({ employee_id: id(n), employee_name: 'Staff ' + n, source_table: 'employee_pto',
  start_date: date, end_date: date, absence_type: 'PTO' });
const published = () => ({ ...current, service_date: date, authority_source: source, generated_at: date + 'T08:00:00Z',
  weekday: 'Monday', day_roster: [person(11)], day_segments: [segment(1)], day_pto: [] });

async function audit(day, status = 200) {
  let reads = 0;
  const allow = (_req, _res, next) => next();
  const router = createScheduleRouter({ requireOpsManagerAuth: allow, requireAdminApiAuth: allow, runReadOnlySql: async sql => {
    reads++;
    assert.match(sql, /static_weekly_v27_read_home_time_facts/);
    assert.doesNotMatch(sql, /daily_absence_overrides|weekly_schedule_compiled_projections/);
    return [day];
  } });
  const route = router.stack.find(layer => layer.route?.path === '/audit/day').route;
  assert.equal(route.stack[0].handle, allow);
  const response = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
  await route.stack.at(-1).handle({ query: { service_date: date } }, response);
  assert.equal(reads, 1);
  assert.equal(response.code, status);
  assert.doesNotMatch(JSON.stringify(response.body), /home_record|blockedWindows|incumbentPersonId/);
  if (status !== 200) assert.equal(response.body.data, undefined);
  return response.body.data;
}
const clean = await audit(published());
assert.equal(clean.ok, true);
assert.equal(clean.publication_id, current.publication_id);
assert.deepEqual(clean.counts, { active_roster_rows: 1, assignments_total: 1, assignments_open: 0, active_absences: 0 });
const day = published();
day.day_roster = [person(11, 'working', [{ start: '10:00', end: '11:00' }]), person(12, 'absent'),
  person(13), person(14, 'unavailable'), { ...person(15), employee_id: null, home_record: null, active: false }];
day.day_pto = [pto(12), { ...pto(13), source_table: 'employee_planned_time_off' }];
day.day_segments.push(segment(2, 11, '10:45', '11:15'), segment(3, 11, '11:00', '12:00'),
  segment(4, 12), segment(5, 11, '15:55', '16:15'), segment(6, 21),
  segment(7, null, '12:05', '12:45'), { ...segment(8, null), owner_type: 'COVERALL', status: 'ASSIGNED' });
const report = await audit(day);
assert.equal(report.ok, false);
assert.equal(report.readiness_status, 'open_assignments');
assert.deepEqual(report.counts, { active_roster_rows: 2, assignments_total: 8, assignments_open: 1, active_absences: 2 });
assert.deepEqual(report.assigned_while_absent.map(item => item.segment_number), [2, 4]);
assert.deepEqual(report.assigned_outside_active_roster.map(item => item.segment_number), [4, 5, 6]);
assert.deepEqual(report.pto_without_absence_override.map(item => item.employee_name), ['Staff 13']);
assert.deepEqual(report.working_without_assignments.map(item => item.employee_name), ['Staff 13']);
const gap = report.open_segments[0];
assert.deepEqual([gap.label, gap.service_date, gap.group_name, gap.coverage_start, gap.coverage_end, gap.time_zone],
  ['UNCOVERED', date, 'Test restroom', '12:05', '12:45', 'America/Chicago']);
// The Manager may issue every area open without leaving a roster slot.
const unstaffed = { ...published(), day_roster: [], day_segments: [segment(1, null)] };
const allOpen = await audit(unstaffed);
assert.equal(allOpen.readiness_status, 'open_assignments');
assert.equal(allOpen.readiness_ok, false);
assert.equal(allOpen.open_segments[0].label, 'UNCOVERED');
assert.equal(allOpen.counts.active_roster_rows, 0);
await audit({ ...unstaffed, current_service_date:date, day_segments: [] },503);
assert.equal((await audit({ ...unstaffed, current_service_date:'2027-02-16', day_segments: [] })).readiness_status, 'missing_roster');
assert.equal((await audit({ ...unstaffed, day_segments: [segment(1)] })).readiness_status, 'missing_roster');
const dated = published();
dated.day_roster[0].home_record = { ...current, source, contract_version: 'employee-home-time-facts.v1',
  employee_id: id(11), service_date: date, schedule_status: 'scheduled', shift: { active: true, start: '07:00', end: '16:00' } };
const partial = await audit(dated);
assert.equal(partial.readiness_status, 'absence_windows_unavailable');
assert.equal(partial.counts.active_absences, null);
assert.equal(partial.issue_free, false);
for (const damage of [
  row => { row.projection_status = 'stale_staffing_change'; },
  row => { row.day_segments[0].version_id = id(99); },
  row => { row.day_segments[0].service_date = '2027-02-16'; },
  row => { row.day_segments[0].coverage_end = '10:43:37'; },
  row => { row.day_segments[0].assigned_employee_id = null; },
  row => { row.day_segments.push(row.day_segments[0]); },
  row => { row.day_roster[0].publication_id = id(98); },
  row => { row.day_roster[0].home_record = null; },
  row => { row.day_roster[0].home_record.roster.slot_id = id(512); },
  row => { row.day_roster[0].home_record.projection_id = id(97); },
  row => { row.day_roster[0].home_record.availability[0].blockedWindows = [{}]; },
  row => { row.day_pto = null; },
  row => { row.historical_report = { ok: true }; },
]) {
  const damaged = published();
  damage(damaged);
  await audit(damaged, 503);
}
if (process.argv.includes('--postgres')) {
  const record = JSON.parse(readFileSync(0, 'utf8'));
  const actual = await audit(record);
  assert.equal(actual.counts.active_absences, 1);
  assert.equal(actual.assigned_while_absent[0].group_name, 'Test restroom');
  assert.deepEqual(actual.pto_without_absence_override.map(item => item.employee_name), ['Planned', 'Recorded']);
  assert.equal(actual.ok, false);
}
console.log('PASS published day audit, exact gaps, dated conflicts, partial absence boundaries, PTO and incomplete records');
