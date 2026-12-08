import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertHistoricalStaffingPeriod,
  assertStoredStaleHistoricalPeriod,
} from './manual-period-repair-calendar-extension.mjs';

const projectionId = 'a9722576-070e-4aa7-9586-5e7edd8c6850';

function period(serviceDate, activationDate, weekStart, weekEnd, staffingRevision, status) {
  return {
    serviceDate, activationDate, expectedWeekStart: weekStart, currentPublicationId: 'next-publication',
    state: {
      authority: {
        governed: true, service_date: serviceDate, publication_id: 'previous-publication',
        projection_id: projectionId, week_start: weekStart, projection_authority_revision: 3,
        staffing_authority_revision: staffingRevision, projection_status: status,
      },
      matching_projection_rows: 1,
      projections: [{id: projectionId, week_start: weekStart, week_end: weekEnd}],
    },
  };
}

function previousSunday(revision = 2, status = 'current') {
  return period('2026-11-29', '2026-11-30', '2026-11-23', '2026-11-29', revision, status);
}
test('a published Friday-start week ends on Thursday', () => {
  const prior = period('2026-11-26', '2026-11-27', '2026-11-20', '2026-11-26', null, 'current');
  assert.equal(assertHistoricalStaffingPeriod(prior), 'current');
  prior.expectedWeekStart = '2026-11-23';
  assert.throws(() => assertHistoricalStaffingPeriod(prior), assert.AssertionError);
});
test('the existing stale-only assertion reproduces the Monday failure', () => {
  assert.throws(() => assertStoredStaleHistoricalPeriod(previousSunday()), assert.AssertionError);
  assert.equal(assertHistoricalStaffingPeriod(previousSunday()), 'current');
});
test('an earlier week with no applicable staffing revision is current', () => {
  assert.equal(assertHistoricalStaffingPeriod(previousSunday(null)), 'current');
});
test('a revision equal to or newer than the projection still invalidates the earlier week', () => {
  for (const revision of [3, 7]) {
    const input = previousSunday(revision, 'stale_staffing_change');
    assert.equal(assertHistoricalStaffingPeriod(input), 'stale_staffing_change');
    assert.doesNotThrow(() => assertStoredStaleHistoricalPeriod(input));
    input.state.authority.projection_status = 'current';
    assert.throws(() => assertHistoricalStaffingPeriod(input), assert.AssertionError);
  }
});
for (let day = 24; day <= 29; day++) {
  test(`staffing that applies within the historical week invalidates the projection on November ${day}`, () => {
    const input = period('2026-11-' + (day - 1), '2026-11-' + day,
      '2026-11-23', '2026-11-29', 7, 'stale_staffing_change');
    assert.equal(assertHistoricalStaffingPeriod(input), 'stale_staffing_change');
    assert.doesNotThrow(() => assertStoredStaleHistoricalPeriod(input));
  });
}
test('current is refused inside the week even if the recorded staffing revision is older', () => {
  const input = period('2026-11-28', '2026-11-29', '2026-11-23', '2026-11-29', 2, 'current');
  assert.throws(() => assertHistoricalStaffingPeriod(input), assert.AssertionError);
});
test('changed identity, missing rows, bad revisions and invalid date boundaries fail', () => {
  for (const change of [
    p => { p.state.authority.publication_id = p.currentPublicationId; },
    p => { p.state.authority.projection_status = 'missing_projection'; },
    p => { p.state.authority.projection_authority_revision = 0; },
    p => { p.state.authority.staffing_authority_revision = '2'; },
    p => { p.state.projections[0].id = 'wrong'; },
    p => { p.state.matching_projection_rows = 0; },
    p => { p.state.projections.push({...p.state.projections[0]}); },
    p => { p.state.projections[0].week_end = '2026-11-31'; },
    p => { p.activationDate = '2026-12-01'; },
  ]) {
    const input = previousSunday();
    change(input);
    assert.throws(() => assertHistoricalStaffingPeriod(input), assert.AssertionError);
  }
});
