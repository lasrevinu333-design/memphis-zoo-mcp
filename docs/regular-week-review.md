# Manager week database review

The Manager and Scheduler changes need a coordinated database release.
All inputs below are proposals, outside the [existing follow-on plan](scheduler-post438-plan.md).
The foundation and the 24 reviewed units remain separate prerequisites.
No installation, recovery or publication authority comes from this review.

Run `node scripts/regular-week-review-inventory.mjs` from Database. It compares
the exact ten sources, transaction endings and prerequisites, rebuilds the
prospective predecessor in memory and lists the six additional tables.
It never opens a connection or prints SQL. Run
`node --test scripts/regular-week-review-inventory-tests.mjs` to check
source drift and membership refusals.

## Review dependencies

| Input in proposals | Purpose |
| --- | --- |
| regular-manager-hires.review.sql | Record appointments, identify the original request and reserve vacant regular positions. |
| regular-week-publication.review.sql | Check the effective date and authority, preserve issued dates, verify gaps and record the original outcome. |
| regular-week-appointments.review.sql | Read prior confirmed placements when revising an edited week. |
| regular-week-native-authority.review.sql | Bind the immutable reviewed document and its seven-day periods. |
| regular-week-lunch.review.sql | Validate every lunch against the assignments, parent duties and approved hours. |
| regular-week-lunch-readers.review.sql | Read dated relief work through the employee and operations interfaces. |
| regular-week-native-writer.review.sql | Publish one revision with all shifts, work, uncovered periods and lunch records. |
| regular-week-continuation.review.sql | Issue only the next unissued period. Requires the preceding proposals before the first manager publication. |
| recurring-current-roster.review.sql | Rollback only. Check current roster and notification eligibility. |
| regular-week-lunch-interval.review.sql | Rollback only. Check the roster change with relief start and end alerts for each actual interval. |

The last two inputs roll back. A coordinated successor needs independent
review of their combined effects. Keep the historical release selection
and original signed evidence intact. Never concatenate this table into a
migration or strip the rollback statements.

## Recovery and delivery

Account for the additional tables in the private custodial_coverall schema,
including records of hires, placements, native admissions, frames,
confirmations and continuations. Preserve the changed application bindings,
the complete employee and placement history, credentials and sessions,
all issued revisions and original receipts, dependent occurrences, lunch
proofs and pending delivery records. Review function definitions, triggers,
ownership and grants with the installed predecessor. Prove a failure leaves
no half-issued week and a lost response recovers only the original command.
The source comparison cannot establish any of these installed facts.

Until qualified, preserve the existing publication. Check absences, returns,
CoverAll, changes in employment, pending delivery and conflicts against a
manager revision before enabling operations. The continuation refuses
exceptions that it cannot prove. Its original receipt describes acceptance at
the time of issue. Current status requires a new dated read.

## Isolated checks

Use the matching Scheduler checkout and an unused private directory outside
both repositories. With those locations in SCHEDULER and CASES, run the
following from the Database checkout. The private files can contain names
from the reference schedule. Keep them out of the repository and all packages.

```bash
python3 scripts/export-regular-week-test-fixtures.py "$SCHEDULER" "$CASES"
python3 scripts/verify-regular-week-native.py "$CASES"/{case,prior}-8.json
python3 scripts/verify-regular-week-continuation.py "$CASES"/{case,prior,continuation}-9.json
```

The generated cases cover seven, eight and nine regular employees, a fully
open Thursday, a last day without shifts and lunch after a handoff.
The continuation check uses a different authorized manager, reopens
all seven dates and checks recovery and rollback. It requires the locally
cached PostgreSQL 17.6 image and pinned Git history. Test databases are
temporary and networkless. They reconstruct selected predecessor procedures
and use synthetic actors, employment, dates and dependency responses.
They cannot establish hosted readiness, complete database compatibility,
live notification delivery or handset acceptance.
