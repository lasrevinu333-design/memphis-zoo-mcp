import { deriveBoundedHomeTimeFacts } from './employee-home-time-facts.js';
import { normalizeWindow } from './static-weekly-schedule-model.js';

const issues = ['assigned_while_absent', 'pto_without_absence_override', 'working_without_assignments',
  'assigned_outside_active_roster', 'open_segments'];
const countFields = ['active_roster_rows', 'assignments_total', 'assignments_open', 'active_absences'];
const text = value => typeof value === 'string' && value.trim() !== '';
const clock = value => typeof value === 'string' && /^\d{2}:\d{2}(:00)?$/.test(value) ? value.slice(0, 5) : null;
const interval = (start, end) => normalizeWindow({ start: clock(start), end: clock(end) });
const overlap = (a, b) => a.startMinute < b.endMinute && b.startMinute < a.endMinute;
const samePublication = (row, day) => row?.governed === true && row.projection_status === 'current'
  && ['version_id', 'publication_id', 'projection_id'].every(key => text(day[key]) && row[key] === day[key]);

function workerFor(day, row) {
  const record = row.home_record;
  const employee = { ...day, employee_id: row.employee_id };
  if (record?.contract_version === 'employee-home-time-facts.v1') {
    // Dated transition records predate the reader for partial absence windows.
    // Keep their explicit shift checks but never certify the missing windows.
    if (record.service_date !== day.service_date || record.employee_id !== row.employee_id
        || record.projection_id !== day.projection_id || record.publication_id !== day.publication_id
        || record.source !== day.authority_source || record.projection_status !== 'current'
        || record.shift?.active !== row.active || record.schedule_status !== (row.active ? 'scheduled' : 'off')
        || !['working', 'absent', 'unavailable', 'departed_named_absent'].includes(row.staffing_state)
        || (row.staffing_state === 'working') !== row.active) return null;
    const shift = row.active ? interval(record.shift.start, record.shift.end) : null;
    if (shift && (shift.start !== clock(row.shift_start) || shift.end !== clock(row.shift_end))) return null;
    return { row, shift, blocked: [], absent: row.staffing_state === 'absent', incomplete: true };
  }
  const facts = deriveBoundedHomeTimeFacts(employee, record, row);
  if (typeof facts.shift?.active !== 'boolean' || record.roster.staffing_state !== row.staffing_state) return null;
  const availability = record.availability[0];
  const blocked = (availability.blockedWindows ?? []).map(window => normalizeWindow(window));
  const absent = availability.status === 'absent';
  const shift = facts.shift.active ? interval(facts.shift.start, facts.shift.end) : null;
  return { row, shift, blocked, absent, incomplete: false };
}

function auditWeekly(day) {
  const { day_roster: roster, day_segments: segments, day_pto: pto, service_date, weekday, generated_at } = day;
  if (![roster, segments, pto].every(Array.isArray) || !text(weekday) || !generated_at
      || !text(day.version_id) || day.historical_report != null) return null;
  const people = new Map(), slots = new Set(), assigned = new Set(), seen = new Set();
  const findings = Object.fromEntries(issues.map(key => [key, []]));
  let incomplete = false;
  for (const row of roster) {
    if (!samePublication(row, day) || !text(row.slot_id) || slots.has(row.slot_id)
        || typeof row.active !== 'boolean') return null;
    slots.add(row.slot_id);
    if (row.employee_id === null && !row.active) continue;
    if (!text(row.employee_id) || people.has(row.employee_id)) return null;
    const person = workerFor(day, row);
    if (!person) return null;
    incomplete ||= person.incomplete;
    people.set(row.employee_id, person);
  }
  for (const item of segments) {
    if (!samePublication(item, day) || item.service_date !== service_date || !text(item.segment_id)
        || seen.has(item.segment_id) || !text(item.group_name) || !text(item.group_code)
        || !Number.isSafeInteger(item.segment_number) || item.segment_number < 1) return null;
    seen.add(item.segment_id);
    const { assigned_employee_id: id, owner_type, status, group_name, group_code,
      coverage_start, coverage_end, segment_number, notes } = item;
    const work = interval(coverage_start, coverage_end);
    const detail = { service_date, group_name, group_code, segment_number, coverage_start, coverage_end, status };
    if (status === 'OPEN' || status === 'REVIEW') {
      if (id !== null || owner_type !== 'OPEN') return null;
      findings.open_segments.push({ ...detail, label: 'UNCOVERED', time_zone: 'America/Chicago', notes,
        reason_open: notes || (status === 'REVIEW' ? 'Review required' : 'Unassigned') });
      continue;
    }
    if (status !== 'ASSIGNED') return null;
    if (owner_type === 'COVERALL' && id === null) continue;
    if (owner_type !== 'EMPLOYEE' || !text(id)) return null;
    assigned.add(id);
    const person = people.get(id);
    const shift = person?.shift;
    const employee_name = person?.row.employee_name || item.assigned_employee_name;
    if (!shift || work.startMinute < shift.startMinute || work.endMinute > shift.endMinute) {
      findings.assigned_outside_active_roster.push({ ...detail, employee_name,
        roster_active: !!shift, roster_shift_start: shift?.start ?? null, roster_shift_end: shift?.end ?? null });
    }
    if (person?.absent || person?.blocked.some(window => overlap(window, work))) {
      findings.assigned_while_absent.push({ ...detail, employee_name, absence_notes: null,
        absence_type: person.absent ? 'absent' : 'partial_absence' });
    }
  }
  const workers = [...people.values()].filter(person => person.shift);
  for (const { row, shift } of workers) {
    if (!assigned.has(row.employee_id)) findings.working_without_assignments.push({
      employee_name: row.employee_name, service_date, shift_start: shift.start, shift_end: shift.end,
      source_type: row.source_type, notes: row.notes });
  }
  for (const entry of pto) {
    const { employee_id, employee_name, source_table, start_date, end_date, absence_type } = entry;
    if (!text(employee_id) || !text(employee_name) || !['employee_planned_time_off', 'employee_pto'].includes(source_table)
        || !(start_date <= service_date && service_date <= end_date)) return null;
    const person = people.get(employee_id);
    if (!person?.absent && !person?.blocked.length) {
      findings.pto_without_absence_override.push({ employee_name, source_table, start_date, end_date, absence_type });
    }
  }
  const counts = { assignments_total: segments.length, assignments_open: findings.open_segments.length,
    active_roster_rows: workers.length, active_absences: incomplete ? null :
      [...people.values()].filter(person => person.absent || person.blocked.length).length };
  // Warnings here describe a published result. They are never a veto on a
  // Manager publishing the best staffing available, including genuine gaps.
  const readiness_status = incomplete ? 'absence_windows_unavailable'
    : segments.length && segments.every(row => row.status === 'OPEN') ? 'open_assignments'
    : !workers.length ? 'missing_roster' : !segments.length ? 'missing_assignments'
    : counts.assignments_open ? 'open_assignments' : 'ready';
  const readiness_ok = readiness_status === 'ready';
  const issue_free = !incomplete && issues.every(key => findings[key].length === 0);
  return { service_date, weekday, generated_at, source: day.authority_source, projection_status: day.projection_status,
    publication_id: day.publication_id, projection_id: day.projection_id, version_id: day.version_id,
    ok: readiness_ok && issue_free, counts, ...findings, schedule_expected: true, expected_template_count: null,
    readiness_ok, readiness_status, issue_free, readiness_issues: readiness_ok ? [] : [{ code: readiness_status, service_date }] };
}

// Called only after the router verifies the authority and service-day cutoff.
export function buildDayAudit(day) {
  if (!day.governed) {
    const report = day.historical_report;
    return report?.service_date === day.service_date && typeof report.ok === 'boolean'
      && issues.every(key => Array.isArray(report[key]))
      && countFields.every(key => Number.isSafeInteger(report.counts?.[key]) && report.counts[key] >= 0)
      ? report : null;
  }
  try {
    return auditWeekly(day);
  } catch {
    // Missing or malformed clocks are never evidence of zero conflicts.
    return null;
  }
}
