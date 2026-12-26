# Manager week database review

The Manager and Scheduler changes need a coordinated database release.
All inputs below are proposals, outside the [existing follow-on plan](scheduler-post438-plan.md).
The foundation and the 24 reviewed units remain separate prerequisites.
No installation, recovery or publication authority comes from this review.

Run `node scripts/regular-week-review-inventory.mjs` from Database. It compares
the 22 sources, transaction endings and prerequisites, rebuilds the
prospective predecessor in memory and lists the six additional tables.
It never opens a connection or prints SQL. Run
`node --test scripts/regular-week-review-inventory-tests.mjs` to check
source drift and membership refusals.

The proposal directory reserves names beginning with regular- or
recurring-current-roster, including capitalization and underscore variants.
Keep drafts and backup copies outside the directory.

Use `node scripts/regular-week-review-inventory.mjs --boundaries` to check
the 20 ordered proposals separately from the two rollback checks. The
report counts 180 statements and 54 local settings. A future transaction
must restore each setting to its entry value before the next unit. Otherwise
the lunch reader's search path carries into the native writer. The report
contains no SQL and grants no execution authority.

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
| regular-week-absence-basis.review.sql | Read the original approved week and exact current employees, dates, absences and receipts. |
| regular-week-absence-pair.review.sql | Compare every proposed duty and lunch against the independent database inputs. |
| regular-week-absence-stage.review.sql | Bind a private preview and refresh recipients to the existing command. |
| regular-week-absence-accept.review.sql | Verify the locked preview, save the work and relief together, and read the current revision after an absence or return. |
| regular-week-coverall.review.sql | Bind the confirmed hours to the two saved absences, verify nonemployee assignment and lunch, and retain the exact return. |
| regular-week-manager-publication.review.sql | Allow a Manager with scheduling permission to review, publish and recover a receipt without a second approver. Keep hiring permission separate. |
| regular-week-manager-repeat.review.sql | Apply the same scheduling permission to the original seven-person week. Keep explicit staffing changes under their own controls. |
| regular-week-calendar.review.sql | Read the first unissued dates of the approved pattern and identify any staffing conflicts. |
| regular-week-issuance.review.sql | Issue only the next seven dates of the saved Manager revision. |
| regular-week-initial-calendar.review.sql | Continue the original seven-person pattern exactly while it remains the approved publication. |
| regular-week-roster.review.sql | Read the active dated roster and lunch from the same accepted Manager week. Keep CoverAll capacity separate from employees. |
| regular-week-employee-day.review.sql | Apply the same accepted shift and absences to My Schedule. Require current records before showing a day off. |
| recurring-current-roster.review.sql | Rollback only. Check current roster and notification eligibility. |
| regular-week-lunch-interval.review.sql | Rollback only. Check the roster change with relief start and end alerts for each actual interval. |

The last two inputs roll back. A coordinated successor needs independent
review of their combined effects. Keep the historical release selection
and original signed evidence intact. Never concatenate this table into a
migration or strip the rollback statements.

## Separate proposal for the Manager week

The 437-entry declaration and the selected foundation step ending at 438
remain unchanged. The earlier Scheduler proposal would add 24 entries.
This proposal checks that exact projected history of 462 entries and would
extend it to 482. These counts describe the proposed sequence. A new
production read is required before selecting any operation.

Manager step 12 requires the confirmation with Scheduler step 19's
absence observations. The combined database test loads that confirmation,
the standing comparison from step 22 and both CoverAll checks from step 18.
It checks the actual 22 incoming and 70 outgoing Manager definitions before
rollback and again when exercising the synthetic publication. This verifies
the handoff and preserves the observation hooks. It does not establish
notification eligibility, delivery or acceptance on any phone.

Step 13 checks a regular-week CoverAll choice against the accepted
availability, the confirmed hours and the lunch helper. Use the start of
the verified projection for both capacity checks. Manual publications
still require the original roster, lunch plan and helper. Neither path
can use an expired shift or promise a contractor booking.

Run `node scripts/regular-week-plan.mjs` to print identifiers, counts,
source hashes and the proposed ledger digests. Each prospective version in
`release/regular-week-prospective-versions.json` records a distinct UTC
second in review order. The generator rejects changes to the inputs,
earlier plan, dependency order, preservation inventory or recovery review.
No migration files are generated. No calendar service is enabled.

Run `node --test scripts/regular-week-plan-tests.mjs scripts/scheduler-post438-transaction-tests.mjs`
for offline transaction tests. The two readers reject each other's input.
The Manager proposal keeps the original source intact for the ledger. For
each unit, the transaction check uses only the reviewed statements inside
its wrappers, then restores and verifies all session settings. It checks
the resulting ledger inside the transaction and always rolls back.
For recovery after an uncertain response, use
`compareRegularWeekLedger(bytes,rows,bindings)`. Supply the full ordered ledger
metadata and ordered original-file bindings captured for the same state.
A partial sequence, an extra field or a stale list of original files fails.
A match grants no permission to retry or proceed.

The test doubles cannot establish the permissions, data or installed
identities of a real target.

After generating the synthetic cases described below, run the combined
checks from the Database checkout with its pinned Node dependencies.

```bash
python3 scripts/verify-original-week-calendar.py "$SCHEDULER" --full-package
for size in 7 8 9
do
  python3 scripts/verify-regular-week-continuation.py \
    "$CASES"/{case,prior,continuation}-"$size".json --calendar --full-package --backup-rows || exit 1
done
```

The roster test first shows how the previous reader missed an absence and a
changed lunch. It checks the published Monday and an unchanged Tuesday, then
verifies stale data, inactive employees, contractor coverage, duplicate rows
and the original manual and historical readers. My Schedule must show an absence
on Monday and the assigned work on Tuesday. A missing or stale roster cannot
establish a day off. The test rolls back before
the package test starts.

The tests build selected predecessor objects in an empty disposable
PostgreSQL 17.6 cluster. They roll back all 20 units together and compare
the original objects and settings. In the same disposable cluster they
apply the units again, check the six new tables and the changed application
bindings, then exercise dated reads and retries. They never open an
operational database or load a backup. The scope excludes the installed
migration ledger, the populated recovery test and notification delivery.

## Viewer totals after the Manager changes

The Viewer proposal follows the 482-entry Manager result. It would add one
entry for a total of 483. It does not change the 437-entry backup declaration,
the 438 foundation selection, the 24 Scheduler changes or the 20 Manager
changes. The proposed sequence does not establish the current database state.

Run `node scripts/viewer-plan.mjs` in the Database checkout to inspect the
reviewed versions and hashes. Only `proposals/viewer-cleaning-counts.review.sql`
is proposed for the forward change. Its matching inverse is a recovery input
and must never be run as the next forward step. The existing public function
keeps its owner and permissions. The change counts actual cleanings and
excludes checks. A form awaiting submission no longer increases the active
count. Incomplete evidence makes totals unavailable.

The offline workflow runs `node --test scripts/viewer-plan-tests.mjs` with
the other source checks. Run `python3 scripts/verify-viewer-cleaning-counts.py`
separately with the pinned PostgreSQL image already present. It creates a
temporary database with synthetic records and no network. It checks both
the standalone change with its inverse and the packaged statements with
transaction rollback. It never loads a backup.

After an uncertain reply, compare the complete ordered ledger and its
source bindings with `compareViewerLedger(bytes,rows,bindings)`. A match
establishes metadata agreement only. A missing entry or a digest mismatch
requires investigation. No automatic retry or publication is authorized
by these checks. Before acceptance, verify the installed function, owner,
permissions and recovery evidence on the qualified target. Confirm the
same service-day totals through the hosted Viewer and the API after a
real cleaning, a check-only visit and a delayed synchronization.

## Release sequence

Run `node scripts/release-boundaries.mjs` from Database without arguments.
It checks the source selection against the pinned backup metadata, compares
each ordered ledger and source list against the final projection, and prints
counts, versions and digests. The foundation digest identifies its selected
file, version and hash. The later digests identify complete proposal files.

| Stage | Ledger entries | Ordered source bindings |
| --- | ---: | ---: |
| Pinned backup declaration | 437 | 207 |
| Foundation | 438 | 208 |
| Scheduler proposal | 462 | 232 |
| Manager proposal | 482 | 252 |
| Viewer proposal | 483 | 253 |

Only the first row describes the active declaration. The foundation
operator ends at 438. The three proposals add 45 separate inputs beyond
that point. Keep the four plans separate. Each new entry binds the original
file with its transaction wrappers. The 230 older entries without retained
files have historical statement hashes only.

When using the three comparison functions, pass the exact metadata shapes
from the reviewed ledger and source list. The ledger fields are `version`,
`name` and `statement_sha256`. The source fields are `ledger_version`,
`ledger_name`, `statement_index`, `source_location`, `source_file` and
`sql_sha256`. Never substitute projected lists for missing recovery evidence.
The command opens no connection and reads no signed backup. A local match
cannot establish deployment, actual source retention or successful recovery.

### Select one follow-on stage

Use a clean Database checkout with its locked dependencies. Run these
commands with an existing owner-only directory outside the checkout. The
private package includes SQL and must stay out of logs and public artifacts.

```sh
node scripts/release-boundaries.mjs --prepare "$PRIVATE/schedule.package"
node scripts/release-boundaries.mjs --verify "$PRIVATE/schedule.package"
```

The default command without arguments still prints the review. Preparation
creates a new private file and refuses overwrite. Verification reconstructs
the package against the clean commit, tree and release inventory. Both
commands print the same summary, including the package digest and length.
A different commit requires a fresh package even when the SQL is unchanged.

The package carries three separate plans. The existing foundation operator
is still required for 437 to 438. This selection has no connection options,
automatic dispatch, deployment, installation, recovery or commit path.

After the independent isolation and recovery checks, an owner can use
`openFollowOnPackage(bytes)` from `scripts/release-boundaries.mjs` with
bytes from `readSelectionFile(path)` in `scripts/release-selection-file.mjs`.
Call `checkLocalClient(stage, observed, client)` on the result for a single
disposable transaction. The same selector exposes `checkIsolated(stage,
observed, owner)` for the dedicated test adapter. The stage is required.

| Requested stage | Prior ledger entries | Prior original files | Proposed changes |
| --- | ---: | ---: | ---: |
| Scheduler | 438 | 208 | 24 |
| Manager | 462 | 232 | 20 |
| Viewer | 482 | 252 | 1 |

Supply `observed.rows` and `observed.bindings` from the same independently
verified capture, in the metadata shapes above. The synchronous
`observed.readSource(filename, location)` must return a Buffer of the
captured original for each binding, including earlier additions. Missing
evidence blocks the check. Never synthesize an observation from this
package. A target already recorded, a skipped stage or a partial history
must be reconciled before any further attempt. The owner retains the
client on a refusal before handoff. Once the transaction adapter accepts
the idle client, it closes the connection.

The underlying adapter reads the real transaction ledger under its locks
and always rolls back. A successful check does not advance the database
to the next stage. The full signed backup, original catalog and data,
physical target, authority and release checks remain independently required.


## Preserve originals from a verified capture

Use a fresh private directory outside the checkout for each stage. The
opened package accepts `Foundation`, `Scheduler`, `Manager` and `Viewer` for
retention. The first predecessor has 437 entries and 207 original files.
Keep the first 230 historical entries in order with their observed hashes.
Never create files to fill that historical gap.

After the independent owner has verified the captured database, call
`captureStageLedger(stage, ledger)` on the opened package with the full
ordered version, name and statements rows from the same snapshot. It
returns the complete hashed `rows` and only the new raw rows in `additions`.
The original SQL must include the recorded outer transaction. Keep both
the input and the result private. An independently verified capture in
this compact form can also be supplied directly.

Call `saveRetainedStage(stage, previous, capture, directory)` with the
verified predecessor observation and that result. It checks all previous
originals, writes the complete set in an exclusive directory and adds
`capture.json` last. Leave any interrupted directory alone. Start again
in a new directory after reconciling the capture. Reopen the saved result
with `readRetainedStage(stage, directory)` to obtain the observation for
a subsequent check. Both calls verify every original. The last capture
has 483 entries and 253 originals. No additional stage follows Viewer.

A byte match proves consistency with the selected revision. The source of
the observation, the signed archive, the actual installation and recovery
still need separate evidence. This operation leaves the active backup
declaration and the installed-source directory untouched.

## Confirm the foundation before retaining it

The foundation capture records the normalized source catalog counts and
the measured target counts. The verifier requires the complete inventory,
including schema ownership. Only functions and routine grants increase,
by four each (the Teton rule, view items, weekly reminder and Hospital Monday reminder). The apply job checks the original counts against its locked
source before executing the reviewed change. It verifies the complete
catalog and history before commit and again in a fresh read-only snapshot.

The existing apply artifact includes files named
`current429-production-migration-commit-*.json`. Keep the entire original
artifact private. Follow the evidence for the same transaction in order.

| File ending | Proof recorded |
| --- | --- |
| `attempt.json` | The exact transaction was prepared for commit. Its outcome is unknown. |
| `acknowledged.json` | The server acknowledged the commit. The fresh database check remains outstanding. |
| `readback.json` | The original transaction committed. Application locks were released and the fresh database, operational day and remaining civil week passed. |
| `verified.json` | The database checks passed and the schedule API returned a successful HTTP response with its health flag set. |
| `health-unverified.json` | The database passed but API health failed or could not be established. No response leaves the HTTP status unknown. |
| `unknown.json` | The commit reply was lost. Reconcile the original transaction, even if the observer saw a commit. |

Never retry from a failed job or an incomplete artifact. A failed API probe
can follow a successful commit. Preserve the readback for reconciliation.
These records do not establish phone delivery or the correct staffing plan.

After independently authenticating the original GitHub runs, approval,
signed rehearsal and apply artifact, use the opened package's
`retainVerifiedFoundation({evidence, previous, ledger, directory})`. Supply
the verified 437 predecessor, the full fresh ordered 438 ledger and a new
private destination. The evidence object holds the private apply artifact
directory, the completed apply run and jobs responses, the string runId,
the original rehearsal run ID as origin, its string artifactId, its receipt
digest as receiptSha256 and its independently verified target. Use a
private copy with owner-only directories and files. Preserve original
bytes and filenames. Missing or conflicting records stop the handoff.

The reader compares the run, revision, transaction, signed target and
ledger before saving. It cannot authenticate downloaded files on its own.
The returned observation supports the isolated Scheduler check only.
Production release authority and backup qualification remain separate.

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

The exporter captures the six named successful publications. Other checks
can publish the same headcount without replacing a case. It verifies the
receipt and projection IDs before writing any of the files.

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

With `--calendar --full-package --backup-rows`, the synthetic cases also
read the six new tables and the changed application bindings from the
committed fixture. The check runs a read-only snapshot, compares the
writer's output against an independent projection, casts each value
back to its PostgreSQL type and compares the decoded bytes. It follows
the hire, placement, approval and calendar records across the seven
tables. Missing and duplicated rows, reordered rows, altered fields
and lost SQL nulls must fail. Only aggregate results go to the test log.
This check covers the row format. It cannot establish recovery from an
actual backup.

To check the initial two weeks and three automatic renewals, run the
following additional checks with the same fixtures and Bash.

```bash
for count in 7 8 9
do
  python3 scripts/verify-regular-week-continuation.py \
    "$CASES"/{case,prior,continuation}-"$count".json \
    --calendar --full-package --backup-rows --series || exit 1
done
node --test scripts/regular-week-recovery-review-tests.mjs
```

The series compares the committed rows at two, three and five weeks.
It checks that earlier records stay intact and that each later week has
its own matching receipt. Retrying each original request after week five
must return its initial outcome without advancing the revision. A changed
request using the same key must fail. The Manager comparison checks the
exact dated gaps against the reviewed week, including opening hours.

Before requesting inserts, the proposed planner reads hires, placements,
Manager confirmations, native publications, weeks and continuation
receipts. It checks completion and closure of all six streams, including
empty files. The placement must refer directly to its hire. The four
publication references retain their original timing and columns. All six
tables require their original ALWAYS statement guards and matching catalog
even when empty.

Each native publication requires exactly one matching approval. Compare
the original PostgreSQL text of the request and the admitted body without
parsing and reformatting those bytes. The review keeps a fingerprint for
text comparison and compares the two stored database digests separately.
It preserves original rows for the database to validate. The manager,
publication key, version, source, review identity, start and end dates must
agree with the original receipt. An older appointment record without a
native week cannot authorize a current publication.

The draft must name the approving manager and the effective start. Its
original horizon must match the publisher's calculation from the prior
end date. The approved roster and requested names and identities must
agree. A position cannot be filled twice. Each new appointment must
match a saved hire and placement. Compare employee, position, name,
manager, account and any bound registration. Eligibility must start by
the first day of the approved week. A second publication cannot claim the
same hire as new. Pending hires can wait for their first publication.
Preserve earlier placements that predate native weeks. Each shift needs
a person on the roster, with at most one shift per person per weekday.

Inside the original publication transaction the revision advances once
per new hire, once for the draft, once for publication and once per
initial week. Extensions must advance the last issued revision for that
publication. Dated edits can consume intermediate revisions. A later
Manager request preserves the original approver. Automatic extensions
keep that approver separate from the calendar actor.

The two writers record dates without schedule recipients in ascending
order. Check each date against its own receipt and the approved weekday.
A day with any shifts needs recipients even if an area is uncovered.
An unstaffed day can still have an OFF recipient. Never manufacture a
claim of no recipients from missing data. Checking these claims cannot
prove that employees actually received their schedules.

Within each publication, the first and last approved dates determine the
original weeks. Those weeks cannot claim a continuation. Later weeks must
be contiguous and have one matching receipt each. The planner checks the
reference and result against the recorded publication, source, version,
manager, request, operation, projection, dates and revision. It distinguishes
a Manager request from an automatic extension approved by the original
manager. File order and receipt UUID order do not determine the schedule.

The planner tests use synthetic streams and simulated database responses.
They include two publications on the same dates and an omitted middle week
with its receipt. The five-week PostgreSQL fixture also passes the actual
text columns from each snapshot through the same history checks. Each
roster includes 21 additional cases covering approvals, employee and
hire identities, revisions and dates without recipients. The Viewer
tests reconstruct four preceding pairs of Manager and Viewer plans
and compare their full hashes.

The original signed catalog and external comparison remain necessary.
A consistent shorter sequence alone cannot show that a trailing week and
its receipt were both omitted. The series removes one or all three added
weeks with their matching receipts. In both cases the remaining history
is internally valid. The original snapshot counts must reject both files.
The planner tests preserve those counts and require refusal before any
insert request. A separate comparison detects an altered earlier lunch.
These checks do not qualify the importer.
The active importer remains unchanged.

For a future qualified backup, compare the original same-snapshot namespace
and private relation census with the complete signed DATA catalog using
`compareRegularWeekBackupMetadata({namespaces,privateRelations,summary,catalog,checksumPaths})`.
This offline comparison requires the 60 columns in the six new tables and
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

The five staffing inputs are ordered proposals. The confirmation change
requires the reviewed, empty regular-week tables. It extends the lunch proof
before the first issuance and refuses a later attempt to change that proof.
Keep the native projection writer, the v11 confirmation and the existing
seasonal gate together. The Manager services require the new restricted
frame read. The current reader checks the original admission, the accepted
change, the saved lunch document and the same projection revision. The
initial publication receipt remains the record of the original decision.

In a prepared isolated environment, use the same inputs as the earlier
continuation test. Append the matching Scheduler directory to exercise the
Manager service and the real compiler with the PostgreSQL fixture.

```bash
for size in 7 8 9
do
  python3 scripts/verify-regular-week-continuation.py \
    "$CASES"/{case,prior,continuation}-"$size".json "$SCHEDULER" || exit 1
done
```

This uses a disposable PostgreSQL cluster without network or data mounts.
Actor, dates, employment and source reads are synthetic. The driver connects
the Manager's command reads, season check, stage, discard and confirmation
to selected database functions through a private pipe. Append
`--full-package` after the Scheduler directory to run the same exercise
against the complete proposal and verify both weeks again in a second
empty cluster. Synthetic ledger
checks run in their own rolled-back transaction. A private discard remains
distinct from a return after confirmation. A prepared change alone confers
no publication authority.

The fixture must refuse altered candidates, a changed seasonal witness,
an unbound Splash Pad assignment, the wrong actor, a stale revision and
a changed receipt key. An interruption while writing the second lunch
document must leave the first week unchanged and the preview available.
The fixture commits in its temporary cluster to exercise deferred checks.
It reopens the absence, return and subsequent absence in fresh transactions
and compares the same work and relief in the Manager service. The original
frame, confirmed changes, restored duties and subsequent week are separate
immutable records.

The final four changes affect one date. A second employee who owns work
that day calls out and then returns while the first employee remains out.
Compare all other duties, loans and relief with the prior approval. After
the return, compare all seven days with the earlier one-absence schedule.
The isolated database uses six synthetic phone records. One qualifies.
One changes employees between preview and approval. The others are
inactive, unconfirmed, revoked or expired. Compare the exact queued
employee, date, device, assignment epoch, credential, projection, revision
and lunch identity. Explicitly account for the employees without a current
device. The earlier tests use empty device tables. No real phone is
enrolled and no delivery worker runs.

Before testing the second return, the fixture requests a third absence on
the same date. The Manager confirms one registered nonemployee capacity
ending 45 minutes early. Check the original command, saved projection,
lunch identity, immutable selection and exact retry. Compare the worker's
proposed changes against the saved day, including the uncovered closing
intervals. Refuse a different actor, helper, time, slot or retained plan.
Confirm the third change and reopen all seven days. The private writer
checks that the assigned contractor matches the registered capacity, date,
hours and original approval. Keep both sides of lunch relief separate
from employee identity. Match each missing phone recipient. The contractor
has no employee device. No shift is extended to fill the closing gaps.

For the edited week, compare the English, Spanish and combined handouts
against each saved duty, break and finish. Reject conflicting hours and
identities. Use the same approved frame when reading a scoped handout.
Returning the third employee must reproduce every duty, loan and relief
from the two-absence schedule. Returning the second must reproduce the
one-absence schedule. Each transition keeps the prior receipts.

The comparison covers the selected functions on synthetic data only.
It cannot establish installed function identity, recovery readiness, hosted
behavior, delivery or a booking for a third simultaneous absence. The
existing recovery inputs and deployment controls remain in force.

## Reviewing the completed foundation before Scheduler

Use the exact clean Database revision from the two original GitHub runs.
The protected workflow must already have verified the signed rehearsal and
completed installation and readback. Stop on an uncertain outcome, a failed
job, missing evidence or a changed revision. Preserve the original files.
Never repeat the installation to generate a missing record.

The authorized reviewer obtains the original downloads and full JSON
responses directly from GitHub. Keep private files in an owner-only
directory outside the checkouts. Use the original artifact names with a
`.zip` extension. Put the responses into one JSON object with `rehearsal`
and `apply` members. Each has `run`, `jobs` (attempt 1), and `artifacts`
from that run. Include the complete protected environment review array as
`apply.approvals`. Use complete responses without omitted pages.

The seven employee-day records for the restored week carry one UTC
transaction timestamp. The calendar uses the Memphis civil date when the
transaction began. A later completion, including one after midnight or
04:00, does not change the dates that were actually checked. Verification
compares that time with the result and the existing secondary VM job limit.
The release review and the offline handoff also compare the original job
and signing times. Keep earlier records without the timestamp as historical
evidence. Never add a timestamp to an old record.

A readable week can still belong to an earlier publication. Before starting
a long run, check the current civil week through Sunday and any dates the
run could cross. Separately check the operational day that starts at 04:00.
The foundation apply job checks the transaction's employee week and
operational day before the first change. It also checks the upcoming week
when the job's 15-minute limit can reach Monday at midnight in Memphis, or
the next service day when it can reach 04:00. The extra reads use the same
frozen snapshot. Before commit the job checks each of those operational
dates again against the same publication, projection and full roster,
including individual shifts and off days. A change in row order alone is
harmless. The release record retains only the service date, status, count
and two publication checks. The independent readback after commit still
checks the current schedule. If a required date is unavailable, the job stops
before applying the plan. Check the dated schedule and original job result
before any further action.

The release check compares the full day of employee lunch relief with
the published loans. It also compares the relief due at the snapshot time
with the employee reader's current list. Coverage starts at the first
posted second and excludes the end time. At a handoff the next assignment
takes effect. Check the loan, responsibility, occurrence, covering employee,
date, projection and interval. The regular owner can be someone else.

A missing assigned interval is a delivery failure. A manager-approved gap
creates no assignment to send. Registered contractor coverage is checked
separately. The release receipt contains aggregate results only.

A missing projection needs reconciliation. It does not establish an off
day or an approved gap. After publication compare each dated shift, lunch,
assignment, handoff and uncovered interval with the approved revision.

Run `node scripts/teton438-handoff.mjs INPUT EXPORT` in Database. Use the
reported SHA-256 from the reviewer independently in API and Scheduler with
`node scripts/prepare-teton438-binding.mjs EXPORT SHA256 OUTPUT`. Choose a
new private output name for each service. Compare the files byte for byte.
They must agree on the observed transaction, schedule readback, service
health, prior deployment and catalog delta. Keep the originals for review.

These offline checks can detect inconsistent evidence. They cannot establish
the origin of supplied files or independently authenticate the signature.
The output is a proposal only. Active configuration, separate release review,
signing, deployment and the Scheduler prerequisite checks remain unchanged.
