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
all seven dates and checks recovery and rollback. Its Manager check reads
the stored projections and lunch rows for all three weeks. It compares every
period with the assigned employee, relief or uncovered interval and prints
only totals. It requires Node 22, Linux user and network namespaces and the locally
cached PostgreSQL 17.6 image and pinned Git history. Test databases are
temporary and networkless. They reconstruct selected predecessor procedures
and use synthetic actors, employment, dates and dependency responses.
They cannot establish hosted readiness, complete database compatibility,
live notification delivery or handset acceptance.

## Private DATA review

Run `node scripts/regular-week-preservation.mjs` for the expected typed
metadata, then `node --test scripts/regular-week-fence-tests.mjs scripts/regular-week-preservation-tests.mjs`.
Both isolated Python checks now use the candidate hire SQL and inspect the
actual fixture triggers, RLS and application role access. The native check
covers five new tables. The continuation check covers all six.

For a future qualified backup, compare the original same-snapshot namespace
and private relation census with the complete signed DATA catalog using
`compareRegularWeekBackupMetadata({namespaces,privateRelations,summary,catalog,checksumPaths})`.
This offline comparison requires the 59 columns in the six new tables and
all 23 in manual_application_bindings, including historical fields and its
appended publication ID. It also requires the composite frame key, both xid8
fields, date arrays, the typed text encoding and exact file membership even
for empty relations. It cannot authenticate an archive, verify rows or prove
recovery. Keep the signed source, owner, privileges, deployed identity,
runtime and full row comparisons as separate requirements.

A populated continuation and its native frame reference one another. The
existing immutable importer accepts only two fixed public cycles. A future
recovery candidate must handle this exact additional pair while preserving
the immediate frame reference and the deferred four-column receipt reference.
Exercise an initial publication without a continuation and multiple subsequent
weeks with exact row and original-outcome readback before qualification.

The isolated checks install the appointments reader. The nine-person
fixture retains the first hire admission and placement, checks recovery of
the first placement when the second publication fails, and reopens both
placements on the effective and last published dates. The replacement must
reject appointment reads against the superseded publication. Run both
Python checks with the nine-person inputs to cover failure and continuation.

## Dated changes to an edited week

The absence basis, pair comparison and staging proposals are ordered review
inputs. The staging proposal requires the exact source of the repaired
staffing writer and the prepared preview reader. It preserves both function
identities, metadata, permissions and their existing control checks. It adds
no public RPC and changes no release selection. A private preview has no
publication authority.

To exercise the isolated staging test, run the continuation check with the
three case 8 fixtures followed by the matching Scheduler checkout. The
fixtures must cover two original weeks and a third issued by continuation.
The check uses the local PostgreSQL 17.6 test image without network or host
mounts. The service gets synthetic inputs from two issued weeks. An inherited
local pipe connects the Manager's command reads, season check, preparation
and discard to the database in the same transaction. The service still
receives the original weeks, sources, manager and recipients as fixture data.

Check all of the following before trusting the result.

- A valid preview reaches PREPARED and reopens with both weeks intact.
- Discard and retry leave one discard receipt and no change to the published
  revision. This discards a private preview. Returning a published absence
  uses a different command.
- Five changed inputs, an unbound Splash Pad duty and a changed seasonal
  witness must fail. No failed preparation can leave a staged candidate,
  witness or PREPARED receipt.
- Each test branch rolls back. The synthetic ledger tests run separately
  from the guarded Manager path. No active seasonal duty is issued here.

Confirmation, delivery, dated cancellation and actual third-absence booking
still require integrated evidence. The existing writers, recovery inputs
and deployment controls remain in force.
