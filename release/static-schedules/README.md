# Seven-person schedule and retained references

The only approved recurring schedule is the [seven-person week](../../config/schedules/accepted-seven-20261115/OWNER_ACCEPTANCE.json). This week repeats unchanged. An absence affects only the dates entered. A manager with scheduling permission can review and publish directly without another approver. Custodians can see their own assigned work and have no access to the scheduling controls. A staffing shortage can leave an area uncovered. Show every affected area and its start and end times in Memphis time before and after publication. In the approved week, China and restrooms and Event Center and restrooms are both uncovered on Monday from 7 to 8 a.m. Keep the scheduled start times intact.

Keep the registration JSON in this directory as a read-only reference. Offline checks use it to verify employee, position and location identities. Ordinary schedule reads use the accepted week and its verified reference facts. Never register, publish or restore the earlier roster as a fallback. Preserve existing employee history and accepted work.

Hiring one or two employees requires their actual identities, assignments, effective dates and an approved schedule revision. A vacant position or a planning document cannot count as coverage.

## Offline checks

Run `npm run test:static-weekly-owner-correction` for the accepted week and `node scripts/regular-week-service-tests.mjs --scheduling-http` for the manager workflow with local test data. These checks do not publish a live schedule.

Historical compatibility tests that use the frozen weighted packet require an absolute `STATIC_WEEKLY_BASE_PACKET_PATH` pointing to the approved test copy. The stored digest must match. The transition comparison takes its evidence directory and recurring packet as separate arguments. The Friday exception comparison takes its phone document and transition packet. These historical inputs are never defaults for a manager or employee.
