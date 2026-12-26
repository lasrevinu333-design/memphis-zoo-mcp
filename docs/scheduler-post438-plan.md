# Scheduler follow-on candidate

This separate offline proposal covers the 24 reviewed units after Teton. The existing Teton operation still ends at version `20261214131300`. The active backup declaration still covers 437 records. Neither a database operation nor a release approval occurs here.

## Why the candidate has 24 new version numbers

The first required unit precedes the first of five numbered sources. Eleven more units must precede the fourth numbered source. Assigning only 19 new timestamps today would put those units in the wrong order during a version-sorted replay. This proposal assigns each of the 24 units a distinct prospective version in reviewed order. Each timestamp records the UTC second in which its candidate entry was created. No version was backdated.

The five former source IDs remain in the manifest for comparison. The plan excludes them from its projected ledger as separate entries. Do not run a generic migration-directory apply or combine those IDs with this plan. A database containing any former ID does not match the required predecessor. If an old source is already pending, retained or installed, reconcile its actual state and stop this selection.

## Local preparation

Run these commands from the Database checkout with a private directory already available as `$PRIVATE`. New outputs refuse to overwrite existing files. The source and plan contain private SQL. Keep them out of source control.

```sh
node scripts/scheduler-post438-package.mjs --prepare "$PRIVATE/source.json"
node scripts/scheduler-post438-plan.mjs --prepare "$PRIVATE/source.json" "$PRIVATE/plan.json"
node scripts/scheduler-post438-plan.mjs --verify "$PRIVATE/plan.json"
node --test scripts/scheduler-post438-source-tests.mjs scripts/scheduler-post438-package-tests.mjs scripts/scheduler-post438-plan-tests.mjs
```

The unchanged source report describes the original five numbered files and 19 unnumbered proposals. The new plan records a prospective replacement selection. Its 24 rows extend the expected 438 metadata rows to a projected 462. The release plan hash uses the existing ordered filename, version and raw SQL hash tuples. The projected recovery binding uses one complete original SQL statement per source. It assumes retention under the candidate filename. No installed-source copy is created.

## Operator boundary

`readSchedulerPlan(bytes)` rechecks the entire package against the pinned manifest and current sources before returning candidate data. Each entry contains the original `sql` for identity and ledger comparison and a distinct `body` for the reviewed single-transaction model. Preserve the transaction information and per-step capture and restoration instructions. The old one-file operator cannot consume these entries. The full plan digest binds the additional instructions.

After an uncertain response, call `compareSchedulerLedger(bytes, rows, bindings)`
with the captured ledger metadata and ordered original-file bindings from
the same reviewed state. The 438-entry predecessor requires 208 bindings.
The 462-entry projection requires 232. The comparison rejects partial
histories, omitted or misplaced bindings, extra fields and body-only hashes.
Never fill missing observations with the expected projection. A match
establishes metadata agreement only. Reconcile before retrying.

For all four stages together, run `node scripts/release-boundaries.mjs`
offline. See [the release sequence](regular-week-review.md#release-sequence)
for its limits.

Before any authorized installation, bind the actual predecessor ledger, protected catalog, inventory, owner, grants, release revision, signed backup and recovery evidence. Review the replacement mapping and its effect on every install path. Use a dedicated selector with the established authority lock order, one transaction, the accepted settings, ledger and failure checks, and post-commit readback. A matching future backup contract and preservation proof remain required. No existing release hold changes.

## Transaction checks

The separate `scripts/scheduler-post438-transaction.mjs` module consumes the
pinned private plan. Run its `-tests.mjs` file with `node --test`. The tests use
in-memory responses, including interruptions at all 24 steps. They perform
no restore, rehearsal or actual database migration.

The component has no dispatch, promotion or commit path. It is for an
independently verified disposable target. Its owner must first verify
physical isolation, the exact source and backup, catalog, inventory and
role permissions. The PostgreSQL adapter requires a dedicated idle PostgreSQL
17 client on a local socket. It leaves a pre-existing transaction alone. It
closes the client after accepting it for the check. A socket alone cannot
prove physical isolation.

It takes the four session locks before the serializable transaction, checks
the original role and transaction, reads all predecessor metadata, checks
each reviewed statement count and restores local settings. It records each
original source as one ledger statement inside that transaction. It compares
the projected target before rolling back even on success.

The local client requires a completed isolated recovery with its restore
ID, archive digest and positive generation. It stops on paused mutations,
outstanding leases, unresolved discrepancies or nonstandard replication
mode. The independent owner still has to verify the signed archive and
its reconciliation against the actual target.

After all four session locks, the client lists the application tables in
the four tracked schemas, the migration ledger and the three recovery
tables. Before the first serializable read it locks the ledger in
`SHARE ROW EXCLUSIVE` mode and the other tables in `SHARE` mode. A busy
table stops the check immediately. Ordinary reads remain possible under
these locks. Individual migration statements can require stronger locks.
The client checks table names and PostgreSQL object IDs again under the
locks to catch a table replaced while the check was starting. These
[PostgreSQL 17 lock rules](https://www.postgresql.org/docs/17/sql-lock.html)
also determine when the first snapshot is taken.

After the final ledger append, the same transaction runs
[`SET CONSTRAINTS ALL IMMEDIATE`](https://www.postgresql.org/docs/17/sql-set-constraints.html).
This checks deferred references after all units can supply their rows.
Any deferred trigger effects must appear in the subsequent ledger, settings,
record and catalog comparisons. The isolated test adapter must provide
`checkDeferredConstraints()` and return `true` only after this succeeds.
A missing method stops the check before the first unit. A failed check
still requires rollback and readback. This tests pending constraints only.
The actual commit and its independent readback remain unverified.

Scheduler, Manager and Viewer use the same cleanup sequence. After rollback
the driver must be idle. Keep the four session locks and open one fresh
read-only repeatable-read transaction. Recheck the original table IDs and
recovery state. In this same snapshot the checker queries
the outcome of the [original PostgreSQL transaction](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-PG-SNAPSHOT).
Only an aborted transaction on the same backend with the original roles
passes. If the baseline was established, the checker also rereads the
ordered predecessor ledger and session settings. It does this after an
interrupted unit as well as a successful one. It closes the session on an
uncertain outcome, a lost connection or any discrepancy during cleanup.
The read-only transaction must finish and the driver must be idle before
the session locks are released. A failed visit still fails after a
verified rollback.

After a successful check the package reader verifies the predecessor
ledger, source bindings, each retained original file and the clean checkout
again. A mismatch invalidates the result. Reconcile the change before
selecting a stage again.

### Schedule records during the isolated check

The owner reads the schedule in the original transaction before any unit
and after the last ledger addition. It checks the original data again in a
fresh read-only snapshot after rollback, before releasing the session locks.
This last check runs even when an individual unit fails. If it fails, close
the client and reconcile the original result.

The check requires all 72 public schedule tables present at the foundation.
They include both employee time-off sources, daily absence overrides, employee
aliases, groups and their workload and location records, shift and coverage
templates, historical rosters and assignments, generation records, both
CoverAll link tables, staffing, weekly publication and recurring approvals.
The reader compares every ordinary and partitioned table in the four
application schemas used by the catalog reader. This includes cleaning
sessions, device enrollment, private inspections and pending deliveries.
Every table and its ordered column names and types must agree with the
independently read catalog in the same snapshot. A missing table or field stops the check before the first
unit, even when every later read would omit it too.

Comparing historical records preserves them. Only the current scheduling
authority supplies assignments for current and future dates.

The reader uses the backup writer’s text encoding for every column. It compares the
column layout, row count and a digest of the sorted row hashes. Physical
row order can change. Duplicates, nulls and empty strings remain distinct.
The record summary reports the number of original application tables and
the schedule subset. It contains no record digests or row contents.

The first Scheduler unit checks each approved change to the recovery
inventory and adds 18 rows. Read that table again immediately after the
unit, before appending its ledger row. Its layout must match, its count
must increase by exactly 18 and the digest must change. Keep the new
digest for comparison after all later units and deferred effects. Keep
the original for rollback. Manager and Viewer have no such exception.

These checks cover the application catalog in the isolated transaction.
They cannot establish completeness against a signed archive, prove Storage
or authentication data, authorize installation or replace a restore.

Scheduler must add three empty tables. Manager must add six empty tables
and append an empty regular-week publication reference to each existing
manual binding. Viewer must preserve the entire checked set. An unexpected
change fails the check even when the migration history is correct.

### Catalog checks in the same snapshot

Each observation includes the canonical schema catalog. The record and
catalog readers use the same transaction. After rollback, the owner checks
the original catalog fingerprint again before releasing any lock. An
uncertain result discards the session, including after an interrupted unit.
The result exposes only section counts and fingerprints for the source
and target catalogs.

Scheduler adds 31 private routines. Manager adds 30 private routines and
18 service entry points. Check their signatures, owners and execution
permissions, including the helpers generated from earlier definitions.
Each of the nine new tables requires row security, a primary key, two
always-enabled triggers and owner-only access. Compare the existing grants
and original objects across each change. Viewer can replace only its
dashboard function and must match both reviewed definition digests.

Include the schedule exception commands in every record comparison. Before
and after each step, check the PostgreSQL 17 definitions for the retired
rebalance command and its projection, the original manual publication and
the regular week. A regular week must reference its own publication and
retain the original projection. The delivery reference must point to a
native admission. Preserve earlier manual records without that reference.

For the nine new tables, compare the nine primary keys and ten unique
constraints with their PostgreSQL 17 indexes. Check the column order and
require each key column to be non-null. The frame key includes the
publication and the Monday date so that one publication can cover several
weeks. Check the links in both directions. The frame can be written before
its continuation in the same transaction. Its three continuation fields
must be either all absent or all present. The reference back to the
continuation must remain deferred until the transaction checks it.

The admission for a regular week must reference its existing manager and
source document immediately. The writer creates the version and confirmation
later in the same transaction. Both references must be initially deferred
and must resolve before commit. Compare all four foreign keys. An extra
immediate reference can prevent publication even when both deferred
references are present. Check the Manager result and the Viewer input.

For all nine new tables, compare the [PostgreSQL 17 table rules](../scripts/schedule-stage-tables.json)
with the catalog. The 22 foreign keys include each hire's roster slot and
manager, its placement and the links from an approved week to later dates.
All 16 check constraints must be present and validated. Extra restrictions
can block valid writes even when all tables are empty. Check nullability,
default expressions, generated and identity columns and collation as well.
These rules apply on the first observation of each table and at later stages.

The [Scheduler routine inventory](../scripts/scheduler-post438-functions.json)
binds 53 exact replacements and 31 additions across the 24 proposed units.
Measure the final definitions after all changes. For example, the fourth
unit modifies staffing confirmation, then the nineteenth adds the private
absence observations. The earlier confirmation cannot serve as the input
to the Manager package. Keep the existing third-absence CoverAll rules.

The [Manager routine inventory](../scripts/schedule-manager-functions.json)
records the PostgreSQL 17 definitions observed in the isolated 20-unit
package. Preserve the complete original catalog fingerprint, then compare
the SHA-256 of each function's original UTF-8 definition. Scheduler must
supply the 22 expected predecessors. Manager must replace exactly those 22
functions and add 48. A reference to another function in the SQL does not
authorize a change to that function. Check the same 70 results at the
Viewer boundary. Compare the entire original catalog again after rollback.

To review a future change, capture both sides with the same rendering
search path as the catalog reader. Compare the names, signatures, definitions,
owners and grants with the reviewed SQL before updating the inventory.
Keep the database text private. An observation from an isolated fixture
does not establish the definitions on a populated target.

These checks cover the schedule records and selected structural changes.
Independent qualification still needs to cover the exact target catalog,
routine bodies, other application records, recovery and installed operation.
The production operator still selects only the foundation.

### Check access to new schedule records

The three Scheduler tables and six Manager tables need both SELECT and
INSERT for their actual owner. Check these grants in each snapshot where
the tables exist. The general catalog groups the two installation roles
under one label, so the local record reader uses the table's original
owner from the same transaction. A grant to the other installer cannot
stand in for a missing owner grant. The owner name stays in the local
comparison and is excluded from the returned summary.

The reviewed tables enable row security and leave it unforced for the
owner. Reject a change to either setting. PostgreSQL documents
[owner privileges](https://www.postgresql.org/docs/17/ddl-priv.html)
and [owner access under row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html).
This comparison changes no permissions. Actual Manager saves and dated
readback still require verification after installation.

### Confirm which transaction saved the release

A successful transaction and a matching list of migration names and hashes can still describe different writes. The Foundation operator checks the exact 437 original statements and the new entry before requesting a commit. It repeats the check in the fresh read-only snapshot after acknowledgment. If the reply is lost, an independent connection must pass the existing database identity check before it can report an outcome.

Each observation reads the transaction status, snapshot, ordered statement hashes and inserting transaction for every ledger row in one query. A commit requires the exact original prefix and every new entry written by the transaction recorded before submission. A rollback requires the entire previous history with no entries from that transaction. A partial result, stale snapshot, rewritten row, expired transaction status or failed connection leaves the lost reply unresolved. Preserve the original receipts. Never resubmit automatically.

Ledger inserts must run in the top-level transaction after closing any unit savepoint. PostgreSQL records the inserting transaction for each [row version](https://www.postgresql.org/docs/17/ddl-system-columns.html). Its [transaction IDs](https://www.postgresql.org/docs/17/transaction-id.html) use 32 bits on the row and 64 bits in the attempt. The reader requires a recent, completed top-level transaction visible to the [snapshot](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-PG-SNAPSHOT) before comparing row IDs after submission.

For Scheduler, Manager and Viewer the local PostgreSQL adapter checks the new entries before rollback and the original history after rollback. These stages remain rollback-only. The database status check alone grants no authority to install, retry, publish or proceed to another stage.

### Compare Foundation evidence with the ordinary Scheduler candidate

Use the same clean candidate throughout. An independently authorized owner must first authenticate the original Foundation run, signatures, approval, cleanup, archives and target. Keep private originals and independently recorded digests. The offline reader cannot authenticate a signature, supply missing evidence or qualify a backup.

    node scripts/scheduler-post438-handoff.mjs SELECTION FOUNDATION_INPUT EXPECTED_FOUNDATION_SHA RETAINED_438_DIR COMPARISON EXPECTED_COMPARISON_SHA

Supply the original selection, input to the Foundation reader (including its adjacent archives), digest of the reviewed Foundation export, complete private Foundation retention directory, and original Scheduler comparison with its independently checked digest. The latter file is the exact UTF-8 result of JSON.stringify on the isolated Scheduler check, followed by one LF. The reader compares the selection, 208 retained originals, transaction outcome, catalog and rollback proof. A matching report carries no execution authority.

The following observation functions are for a separately reviewed operator. They provide no connection, recovery, locks, runner, write or transaction control. Keep the raw snapshots private. Require independently admitted database identity, protected backups, reviewed release and recovery contracts, original settings, application exclusion and immutable receipts, including the exact reviewed revision. Reopen the selection and original evidence for each attempt.

1. Use the object returned by readSchedulerQualification. In the original locked serializable transaction call readSchedulerEvidence(query,'PREDECESSOR',xid,revision,qualification) and checkSchedulerPredecessor({qualification,before}) before any unit. This comparison is specific to the frozen parent and all fourteen unissued dates. Stop if any date changed.
2. Preserve readReboundInventory(query) immediately after unit one. Require the original 24 bodies, setting restorations, top-level full-source ledger entries and immediate deferred constraint checks. Collect WRITING evidence as above, call checkSchedulerLocked({qualification,before,checkpoint,locked}) and retain it before any separately authorized submission.
3. Only after an original acknowledgment, collect COMMITTED evidence in a new read-only repeatable-read snapshot using the original xid and revision. Supply compareSchedulerReadback({qualification,before,checkpoint,locked,fresh,acknowledgement}). The independently recorded acknowledgment includes xid, locked binding, planSha256, packageSha256, command COMMIT and idle status I. A lost response requires separate reconciliation. Never infer an acknowledgment, resubmit, start the next stage or report publication from these comparisons.

### Review the Manager calendar separately

reviewCalendarSegments() in scripts/regular-week-calendar-review.mjs returns the proposed PG17 function text in memory. It checks the reviewed Manager digest before inserting one condition. Each current or future date must have at least one segment, and every segment must match its governed date, status, version, publication and projection. A fully open day remains visible. This is an unallocated successor outside the selected plans. It requires independent PG17 tests, a new reviewed catalog and recovery binding before use. It cannot originate the seven-person schedule.
