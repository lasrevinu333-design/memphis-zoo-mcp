#!/usr/bin/env node

import {assertBackupCaptureLineage} from './backup-capture-lineage.mjs';
import {resolveReleaseSchemaTarget} from './production-target-schema-profile.mjs';
import {assertReleaseWorkflowSource} from './release-migration-workflow-preflight.mjs';
import {readMigrationReplayPlan} from './migration-replay-order.mjs';
import {resolveReleaseMigrationSource} from './production-forward-source.mjs';
import { readExactGitBlobs } from './exact-git-blob-batch.mjs';

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildIntegratedBackendAuthorityReleaseEvidence } from "../src/integrated-backend-authority-release-evidence.js";
import { assertExactReleaseAttestation } from "../src/release-contract.js";

const root = realpathSync(resolve(fileURLToPath(new URL("..", import.meta.url))));
const retirementA = "20260810120000_retire_named_manager_shared_room_authority.sql";
const retirementB = "20260810130000_harden_named_manager_retired_archive_and_concurrency.sql";
const retirementC = "20260810140000_finalize_named_manager_messenger_retirement_integrity.sql";
const phaseA = "20260810143000_offline_actor_occurrence_reconciliation.sql";
const phaseB = "20260810150000_enforce_integrated_backend_authority.sql";
const phaseC = "20260810160000_close_offline_authority_integrity_gaps.sql";
const phaseD = "20260810170000_finish_offline_authority_operational_closure.sql";
const phaseE = "20260810190000_final_integrated_backend_operational_correction.sql";
const schedulerA = "20260810200000_static_weekly_scheduler_authority_integrated.sql";
const schedulerB = "20260810210000_static_weekly_scheduler_three_high_foundation_correction.sql";
const schedulerC = "20260810220000_static_weekly_scheduler_complete_authority_correction.sql";
const schedulerD = "20260810230000_static_weekly_scheduler_authority_closure_correction.sql";
const schedulerE = "20260812032055_static_weekly_manager_snapshot.sql";
const schedulerF = "20260812130000_static_weekly_employee_turnover.sql";
const phaseF = "20260813035530_offline_scan_authority_snapshot.sql";
const phaseG = "20260813050000_offline_snapshot_operational_truth_closure.sql";
const phaseH = "20260813060000_release_canary_operational_recovery.sql";
const phaseI = "20260813070000_operational_service_date_foundation.sql";
const phaseJ = "20260813141806_custodial_operational_boundary_closure.sql";
const phaseK = "20260813173000_device_sync_actor_groups.sql";
const phaseL = "20260813190000_release_phone_transport_and_offline_activation_closure.sql";
const phaseM = "20260813210000_custodial_u4_ops_closure.sql";
const phaseN = "20260814224034_reconcile_static_weekly_day_change_receipts.sql";
const restoreGeneration = "20260820125325_custodial_disaster_restore_generation_authority.sql";
const applicationReadAuthority = "20260820133000_create_application_read_authority.sql";
const ownerSqlProxyRetirement = "20260820133100_retire_owner_sql_proxy.sql";
const managerTrustBoundary = "20260820143000_bound_ops_manager_device_trust.sql";
const functionAuthorityRecovery = "20260820143200_finalize_function_authority_recovery.sql";
const phaseO = "20260820153000_append_only_cleaning_identity_corrections.sql";
const phaseP = "20260820154000_late_gps_is_advisory_only.sql";
const terminalWriterDetection = "20260820154500_precise_terminal_writer_detection.sql";
const releaseRecoveryRebind = "20260820155000_rebind_release_recovery_inventory_to_current_authority.sql";
const scanAlertRuntimeAuthorityClosure = "20260825134500_scan_alert_runtime_authority_closure.sql";
const applicationReaderDeviceIdentity = "20260825173000_restore_application_reader_device_identity.sql";
const applicationReaderCredentialFence = "20260825173500_fence_application_reader_device_credentials.sql";
const applicationReaderReleaseRecovery = "20260825174500_rebind_application_reader_release_recovery.sql";
const credentialReplacementLineage = "20260826020000_preserve_offline_work_across_manager_credential_recovery.sql";
const legacyScheduleWriterRetirement = "20260826114516_retire_legacy_daily_schedule_writers_after_static_weekly_cutover.sql";
const applicationReaderMessengerRuntime = "20260826155000_restore_application_reader_messenger_runtime.sql";
const applicationReaderEventsRuntime = "20260826160000_restore_application_reader_employee_events_runtime.sql";
const vacantRosterSlots = "20260827010500_static_weekly_vacant_roster_slots.sql";
const initialDraftRosterHydration = "20260827024500_static_weekly_initial_draft_roster_hydration.sql";
const registeredSourceDatedStatus = "20260827033500_static_weekly_registered_source_dated_status.sql";
const disasterRecoveryMutationFence = "20260827150000_disaster_recovery_global_mutation_fence.sql";
const applicationReaderFeedbackRuntime = "20260827151000_restore_application_reader_feedback_runtime.sql";
const outlookEventSyncAuthority = "20260827152000_adopt_outlook_event_sync_authority.sql";
const releaseHealthIdentityProjection = "20260827153000_scope_release_health_identity_projection.sql";
const messagingDurability = "20260914051527_messaging_read_horizon_and_send_idempotency.sql";
const nativeStartOperationalTruth = "20260916010000_project_native_start_into_operational_truth.sql";
const alignTwoInternalAbsences = "20260918010000_align_two_internal_absences.sql";
const pauseGuestNotificationsWhenDisabled = "20260918011000_pause_guest_notifications_when_disabled.sql";
const eventReminderWorkdayAndOwnerContract = "20260918012000_event_reminder_workday_and_owner_contract.sql";
const eventReminderStaticWeeklyAuthority = "20260920010000_event_reminder_static_weekly_authority.sql";
const lunchDeliveryFailureManagerAlert = "20260922050000_lunch_delivery_failure_manager_alert.sql";
const completedCleaningReminderCycles = "20260922070000_completed_cleaning_reminder_cycles.sql";
const verifiedVisitReminderState = "20260922090000_verified_visit_reminder_state.sql";
const lunchPublicationFile = "20260922163000_static_weekly_lunch_publication.sql";
const lunchProducerFile = "20260922200000_lunch_notification_producer.sql";
const restoreExistingEmployeeFile = "20260922235500_static_weekly_existing_employee_restore.sql";
const vacateRosterSlotFile = "20260923065000_static_weekly_vacate_roster_slot.sql";
const visitorAttendanceFile = "20260923121151_visitor_attendance_reader.sql";
const releaseInputPath = "release/integrated-backend-authority-input.json";
const releaseEvidencePath = "release/integrated-backend-authority-evidence.json";
const productionMigrationStatePath = "release/production-migration-state.json";
const forbiddenGitEnvironment = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
];

function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function parseArgs(argv) {
  let databaseMode = false;
  let acceptanceInput = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--database") {
      assert.equal(databaseMode, false, "--database may be supplied once");
      databaseMode = true;
    } else if (arg === "--acceptance-input") {
      assert.equal(acceptanceInput, null, "--acceptance-input may be supplied once");
      acceptanceInput = argv[index + 1];
      assert.ok(acceptanceInput && !acceptanceInput.startsWith("-"), "--acceptance-input requires a path");
      index += 1;
    } else {
      assert.fail("usage: integrated-backend-authority-cutover-check.mjs --acceptance-input /absolute/read-only/acceptance.json [--database]");
    }
  }
  assert.ok(acceptanceInput, "an immutable external --acceptance-input is required before release acceptance");
  return { databaseMode, acceptanceInput };
}

function cleanGitEnvironment() {
  const env = { ...process.env };
  for (const name of forbiddenGitEnvironment) delete env[name];
  return env;
}

function gitText(args) {
  return execFileSync("git", args, { cwd: root, env: cleanGitEnvironment(), encoding: "utf8" }).trim();
}

function gitBytes(args, input) {
  return execFileSync("git", args, { cwd: root, env: cleanGitEnvironment(), input, maxBuffer: 64 * 1024 * 1024 });
}

function mustBeRepositoryPath(path) {
  assert.equal(typeof path, "string");
  assert.match(path, /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]+$/, `invalid repository path: ${path}`);
  assert.equal(isAbsolute(path), false, `authority path must be repository-relative: ${path}`);
  return path;
}

function isOutside(candidate, containingDirectory) {
  const pathRelative = relative(containingDirectory, candidate);
  return pathRelative === ".." || pathRelative.startsWith(`..${sep}`) || isAbsolute(pathRelative);
}

function assertExternalReadonlyInput(acceptancePath) {
  assert.ok(isAbsolute(acceptancePath), "acceptance input must be an absolute path outside the worktree");
  const inputLstat = lstatSync(acceptancePath);
  assert.equal(inputLstat.isSymbolicLink(), false, "acceptance input must not be a symlink");
  assert.equal(inputLstat.isFile(), true, "acceptance input must be a regular file");
  assert.equal(inputLstat.mode & 0o777, 0o444, "acceptance input must be sealed mode 0444");
  const inputRealpath = realpathSync(acceptancePath);
  assert.equal(isOutside(inputRealpath, root), true, "acceptance input must remain outside the checked worktree");
  return { path: inputRealpath, bytes: readFileSync(inputRealpath) };
}

function releaseAttestationPublicKey() {
  const value = String(process.env.MEMPHIS_RELEASE_ATTESTATION_PUBLIC_KEY || "").replaceAll("\\n", "\n").trim();
  assert.ok(value, "MEMPHIS_RELEASE_ATTESTATION_PUBLIC_KEY is required");
  return `${value}\n`;
}

function assertNoForbiddenIndexFlags() {
  const records = gitBytes(["ls-files", "-v", "-z"]).toString("utf8").split("\0").filter(Boolean);
  for (const record of records) {
    const marker = record.slice(0, 1);
    const path = record.slice(2);
    assert.equal(record.slice(1, 2), " ", `invalid index flag record: ${record}`);
    assert.equal(marker === "S", false, `skip-worktree index flag is forbidden: ${path}`);
    assert.equal(/[a-z]/.test(marker), false, `assume-unchanged index flag is forbidden: ${path}`);
  }
}

function assertRepositoryIdentity(expectedCommit, expectedTree) {
  for (const name of forbiddenGitEnvironment) {
    assert.equal(Object.hasOwn(process.env, name), false, `${name} is forbidden: use the repository's actual worktree, Git directory, and index`);
  }
  assert.equal(realpathSync(process.cwd()), root, "cutover checker must run from its own repository root");
  assert.equal(gitText(["rev-parse", "--is-inside-work-tree"]), "true");
  assert.equal(realpathSync(gitText(["rev-parse", "--show-toplevel"])), root, "wrong worktree");
  assert.equal(gitText(["rev-parse", "--show-prefix"]), "", "cutover checker must run at the repository root");

  const dotGitPath = resolve(root, ".git");
  const dotGit = lstatSync(dotGitPath);
  assert.equal(dotGit.isSymbolicLink(), false, "repository .git entry must not be a symlink");
  const gitDirectory = realpathSync(gitText(["rev-parse", "--absolute-git-dir"]));
  if (dotGit.isDirectory()) {
    assert.equal(realpathSync(dotGitPath), gitDirectory, "wrong Git directory");
  } else {
    assert.equal(dotGit.isFile(), true, "repository .git entry must be a directory or gitdir file");
    const pointer = readFileSync(dotGitPath, "utf8").match(/^gitdir:\s*(.+)\s*$/);
    assert.ok(pointer, "invalid gitdir pointer");
    assert.equal(realpathSync(resolve(root, pointer[1])), gitDirectory, "wrong Git directory");
  }
  const indexPath = gitText(["rev-parse", "--git-path", "index"]);
  const indexLstat = lstatSync(indexPath);
  assert.equal(indexLstat.isSymbolicLink(), false, "repository index must not be a symlink/substitution");
  assert.equal(indexLstat.isFile(), true, "repository index must be a regular file");
  assertNoForbiddenIndexFlags();

  assert.match(expectedCommit, /^[a-f0-9]{40}$/, "expected_commit must be one exact lowercase SHA-1 commit id");
  assert.match(expectedTree, /^[a-f0-9]{40}$/, "expected_tree must be one exact lowercase SHA-1 tree id");
  const expectedCommitCheck = spawnSync("git", ["rev-parse", "--verify", `${expectedCommit}^{commit}`], { cwd: root, env: cleanGitEnvironment(), encoding: "utf8" });
  assert.equal(expectedCommitCheck.status, 0, "expected commit is unavailable or not exact");
  assert.equal(expectedCommitCheck.stdout.trim(), expectedCommit, "expected commit is unavailable or not exact");
  assert.equal(gitText(["rev-parse", `${expectedCommit}^{tree}`]), expectedTree, "expected commit does not resolve to expected tree");
  assert.equal(gitText(["rev-parse", "HEAD"]), expectedCommit, "HEAD does not equal immutable expected commit");
  assert.equal(gitText(["rev-parse", "HEAD^{tree}"]), expectedTree, "HEAD tree does not equal immutable expected tree");
  assert.equal(gitText(["status", "--porcelain=v1", "--untracked-files=all", "--ignored=no"]), "", "staged, unstaged, tracked, or untracked content is forbidden before release acceptance");
  for (const args of [["diff", "--quiet", "--ignore-submodules", "--"], ["diff", "--cached", "--quiet", "--ignore-submodules", "--"]]) {
    const diff = spawnSync("git", args, { cwd: root, env: cleanGitEnvironment(), encoding: "utf8" });
    assert.equal(diff.status, 0, `wrong or dirty Git index: git ${args.join(" ")}`);
  }
}

function trackedEntriesFromExpectedTree(expectedCommit, expectedTree) {
  const entries = gitBytes(["ls-tree", "-r", "-l", "-z", expectedTree]).toString("utf8").split("\0").filter(Boolean).map((record) => {
    const match = record.match(/^([0-7]{6})\s+(blob)\s+([a-f0-9]{40})\s+([0-9]+)\t(.+)$/);
    assert.ok(match, `expected tree contains a non-regular tracked entry: ${record}`);
    const [, mode, type, objectId, byteLength, rawPath] = match;
    const path = mustBeRepositoryPath(rawPath);
    assert.equal(type, "blob", `expected tracked entry is not a blob: ${path}`);
    assert.ok(["100644", "100755"].includes(mode), `expected tracked entry must be a regular non-symlink file: ${path}`);
    return { path, mode, object_id: objectId, byteLength: Number(byteLength) };
  });
  assert.ok(entries.length > 0, "expected tree must contain tracked paths");
  return readExactGitBlobs(entries, { expectedCommit, readGit: gitBytes });
}

function assertWorktreeMatchesExpectedBlob(blob) {
  const worktreePath = resolve(root, blob.path);
  const entry = lstatSync(worktreePath);
  assert.equal(entry.isSymbolicLink(), false, `authority worktree path must not be a symlink/substitution: ${blob.path}`);
  assert.equal(entry.isFile(), true, `authority worktree path must be a regular file: ${blob.path}`);
  assert.equal(realpathSync(worktreePath), worktreePath, `authority worktree path resolves outside its exact location: ${blob.path}`);
  const worktreeGitMode = (entry.mode & 0o111) === 0 ? "100644" : "100755";
  assert.equal(worktreeGitMode, blob.mode, `worktree mode differs from expected Git tree mode: ${blob.path}`);
  assert.deepEqual(readFileSync(worktreePath), blob.bytes, `worktree bytes differ from expected Git tree blob: ${blob.path}`);
}

function parseJsonBlob(blob, description) {
  try {
    return JSON.parse(blob.bytes.toString("utf8"));
  } catch (error) {
    throw new Error(`${description} is not valid JSON in the expected Git tree: ${error.message}`);
  }
}

function expectedReleaseEvidence(input, schemaFingerprint, frontendManifest, authorityInventory) {
  return buildIntegratedBackendAuthorityReleaseEvidence({
    input,
    schemaFingerprint,
    frontendManifest,
    authorityInventory,
    generatedEvidencePath: releaseEvidencePath,
  });
}

const { databaseMode, acceptanceInput } = parseArgs(process.argv.slice(2));
const acceptanceFile = assertExternalReadonlyInput(acceptanceInput);
const acceptance = assertExactReleaseAttestation(JSON.parse(acceptanceFile.bytes.toString("utf8")), {
  publicKeyPem: releaseAttestationPublicKey(),
});

// All repository/environment and immutable identity checks complete before any
// database handle is read or any release acceptance result is created.
assertRepositoryIdentity(acceptance.backend_commit_sha, acceptance.backend_tree_sha);
const expectedEntries = trackedEntriesFromExpectedTree(acceptance.backend_commit_sha, acceptance.backend_tree_sha);
const evidenceBlob = expectedEntries.find(({ path }) => path === releaseEvidencePath);
assert.ok(evidenceBlob, "expected tree omits generated release evidence");
const expectedBlobs = expectedEntries.filter(({ path }) => path !== releaseEvidencePath);
assert.ok(expectedBlobs.length > 0, "release authority inventory is empty");
const expectedMigrationCount = expectedBlobs.filter(({ path }) => /^supabase\/migrations\/[^/]+\.sql$/.test(path)).length;
assert.ok(expectedMigrationCount > 0, "release authority inventory must bind every migration in the exact tree");
for (const blob of [...expectedBlobs, evidenceBlob]) assertWorktreeMatchesExpectedBlob(blob);
assert.equal(evidenceBlob.object_id, acceptance.backend_evidence_blob_sha, "signed release attestation names the wrong evidence blob");
assert.equal(hash(evidenceBlob.bytes), acceptance.backend_evidence_sha256, "signed release attestation names the wrong evidence digest");

const blobByPath = new Map(expectedBlobs.map((blob) => [blob.path, blob]));
for (const required of [releaseInputPath, productionMigrationStatePath, "scripts/refresh-integrated-backend-authority-release.mjs", "scripts/integrated-backend-authority-cutover-check.mjs", "scripts/integrated-backend-authority-release-provenance-tests.mjs", "scripts/integrated-backend-authority-suite-order-tests.mjs", "scripts/final-operational-correction-database-tests.mjs", "scripts/named-manager-messenger-retirement-correction-database-tests.mjs", "scripts/empty-database-rebuild-check.mjs", "scripts/refresh-schema-fingerprint.mjs", "src/index.js", "src/offline-authority-http.js", "src/scan-evidence.js"]) {
  assert.ok(blobByPath.has(required), `immutable acceptance input omitted authority path ${required}`);
}
const input = parseJsonBlob(blobByPath.get(releaseInputPath), "release authority input");
const productionMigrationState = parseJsonBlob(blobByPath.get(productionMigrationStatePath), "production migration state");

const schemaTarget = resolveReleaseSchemaTarget(root);
const currentProductionProfile = schemaTarget.profile;
const currentReplayPlan = currentProductionProfile ? readMigrationReplayPlan(root) : null;
if (currentProductionProfile) {
  // Full source/preimage/forward-image/capture provenance validation; no SQL.
  assertReleaseWorkflowSource(root);
  assert.equal(productionMigrationState.target.canonical_source_schema_fingerprint, schemaTarget.deploymentFingerprint);
  assert.deepEqual(productionMigrationState.target.expected_catalog_counts, schemaTarget.deploymentCounts);
  assert.equal(productionMigrationState.target.production_ledger_count, currentProductionProfile.capture.target_ledger_count);
  assert.equal(productionMigrationState.observed_production.production_ledger_count, currentProductionProfile.capture.source_ledger_count);
  assert.equal(productionMigrationState.pending_migrations.length, currentProductionProfile.capture.pending_count);
  assert.deepEqual(productionMigrationState.pending_migrations.map((m) => m.file), currentReplayPlan.files.slice(currentReplayPlan.baseCount));
}
assert.equal(productionMigrationState.mode, "migration_required");
assert.ok(Array.isArray(productionMigrationState.pending_migrations));
if (!currentProductionProfile) {
assert.equal(productionMigrationState.pending_migrations.length, 23, "the candidate must identify exactly the twenty-three ordered Sep22-25 corrections");
}
const pendingReleaseMigrations = productionMigrationState.pending_migrations.map(({ file }) => file);
if (!currentProductionProfile) {
assert.deepEqual(pendingReleaseMigrations, [
  lunchDeliveryFailureManagerAlert,
  completedCleaningReminderCycles,
  verifiedVisitReminderState,
  lunchPublicationFile,
  lunchProducerFile,
  restoreExistingEmployeeFile,
  vacateRosterSlotFile,
  visitorAttendanceFile,
  "20260924022250_release_selection_and_occurrence_guards.sql",
  "20260924023930_notification_receipt_and_lunch_integrity.sql",
  "20260924032226_bind_release_selection_guard_recovery.sql",
  "20260924042758_static_weekly_canonical_shift_end_derivation.sql",
  "20260924044035_static_weekly_atomic_roster_completion.sql",
  "20260924053507_assigned_phone_activation_transport.sql",
  "20260924080839_custodial_legacy_installation_observation.sql",
  "20260924161004_owner_oc24_cleaning_and_inspection_boundaries.sql",
  "20260924172500_oc24_manual_contractor_lunch.sql",
  "20260924201258_native_provider_durable_authority.sql",
  "20260925015905_oc24_completion_selection_normalization.sql",
  "20260925020244_oc24_bound_legacy_completion_replay.sql",
  "20260925050718_static_weekly_staffing_command_ledger.sql",
  "20260925054802_static_weekly_staffing_atomic_acceptance.sql",
  "20260925190000_gps_exact_location_authority_boundary.sql",
]);
}
assert.equal(Object.hasOwn(productionMigrationState, "applied_release_migrations"), false,
  "captured state must use the exact ledger head instead of a duplicate partial applied-migration list");
const orderedMigrationFiles = expectedBlobs
  .map(({ path }) => path.match(/^supabase\/migrations\/([^/]+\.sql)$/)?.[1] || null)
  .filter(Boolean)
  .sort();
assert.equal(orderedMigrationFiles.length, expectedMigrationCount, "complete signed migration inventory is required");
assert.equal(new Set(orderedMigrationFiles.map((file) => file.slice(0, 14))).size, orderedMigrationFiles.length,
  "signed migration inventory contains a duplicate migration version");
const observedLedgerHead = String(productionMigrationState.observed_production?.ledger_head || "");
let appliedReleaseMigrations, unappliedReleaseMigrations;
if (currentProductionProfile) {
  appliedReleaseMigrations = currentReplayPlan.files.slice(0,currentReplayPlan.baseCount);
  unappliedReleaseMigrations = currentReplayPlan.files.slice(currentReplayPlan.baseCount);
  assert.deepEqual([...currentReplayPlan.files].sort(), orderedMigrationFiles);
} else {
appliedReleaseMigrations = orderedMigrationFiles.filter((file) => file.slice(0, 14) <= observedLedgerHead);
unappliedReleaseMigrations = orderedMigrationFiles.filter((file) => file.slice(0, 14) > observedLedgerHead);
assert.equal(appliedReleaseMigrations.length, productionMigrationState.observed_production?.source_authority_migration_count,
  "captured source migration count does not equal the complete signed applied prefix");
assert.equal(appliedReleaseMigrations.at(-1), `${observedLedgerHead}_${productionMigrationState.observed_production?.source_migration_name}.sql`,
  "captured ledger head is not the final migration in the complete signed applied prefix");
assert.deepEqual(unappliedReleaseMigrations, pendingReleaseMigrations,
  "every signed migration after the captured ledger head must be an exact ordered pending migration");
}
const releaseEvidence = parseJsonBlob(evidenceBlob, "release evidence");
const index = blobByPath.get("src/index.js").bytes.toString("utf8");
const deviceCredentialAuth = blobByPath.get("src/auth/device-credential-auth.js").bytes.toString("utf8");
const scheduleApi = blobByPath.get("src/schedule-api.js").bytes.toString("utf8");
const phaseCText = blobByPath.get(`supabase/migrations/${phaseC}`).bytes.toString("utf8");
const phaseDText = blobByPath.get(`supabase/migrations/${phaseD}`).bytes.toString("utf8");
const phaseEText = blobByPath.get(`supabase/migrations/${phaseE}`).bytes.toString("utf8");
const phaseFText = blobByPath.get(`supabase/migrations/${phaseF}`).bytes.toString("utf8");
const phaseGText = blobByPath.get(`supabase/migrations/${phaseG}`).bytes.toString("utf8");
const phaseHText = blobByPath.get(`supabase/migrations/${phaseH}`).bytes.toString("utf8");
const phaseIText = blobByPath.get(`supabase/migrations/${phaseI}`).bytes.toString("utf8");
const phaseJText = blobByPath.get(`supabase/migrations/${phaseJ}`).bytes.toString("utf8");
const phaseKText = blobByPath.get(`supabase/migrations/${phaseK}`).bytes.toString("utf8");
const phaseLText = blobByPath.get(`supabase/migrations/${phaseL}`).bytes.toString("utf8");
const phaseMText = blobByPath.get(`supabase/migrations/${phaseM}`).bytes.toString("utf8");
const phaseNText = blobByPath.get(`supabase/migrations/${phaseN}`).bytes.toString("utf8");
const phaseOText = blobByPath.get(`supabase/migrations/${phaseO}`).bytes.toString("utf8");
const phasePText = blobByPath.get(`supabase/migrations/${phaseP}`).bytes.toString("utf8");
const credentialReplacementLineageText = blobByPath.get(`supabase/migrations/${credentialReplacementLineage}`).bytes.toString("utf8");
const legacyScheduleWriterRetirementText = blobByPath.get(`supabase/migrations/${legacyScheduleWriterRetirement}`).bytes.toString("utf8");
const vacantRosterSlotsText = blobByPath.get(`supabase/migrations/${vacantRosterSlots}`).bytes.toString("utf8");
const initialDraftRosterHydrationText = blobByPath.get(`supabase/migrations/${initialDraftRosterHydration}`).bytes.toString("utf8");
const registeredSourceDatedStatusText = blobByPath.get(`supabase/migrations/${registeredSourceDatedStatus}`).bytes.toString("utf8");
const disasterRecoveryMutationFenceText = blobByPath.get(`supabase/migrations/${disasterRecoveryMutationFence}`).bytes.toString("utf8");
const applicationReaderFeedbackRuntimeText = blobByPath.get(`supabase/migrations/${applicationReaderFeedbackRuntime}`).bytes.toString("utf8");
const outlookEventSyncAuthorityText = blobByPath.get(`supabase/migrations/${outlookEventSyncAuthority}`).bytes.toString("utf8");
const releaseHealthIdentityProjectionText = blobByPath.get(`supabase/migrations/${releaseHealthIdentityProjection}`).bytes.toString("utf8");
const messagingDurabilityText = blobByPath.get(`supabase/migrations/${messagingDurability}`).bytes.toString("utf8");
const nativeStartOperationalTruthText = blobByPath.get(`supabase/migrations/${nativeStartOperationalTruth}`).bytes.toString("utf8");
const schemaFingerprint = blobByPath.get("supabase/canonical/schema-fingerprint.txt")?.bytes.toString("utf8").trim();
const frontendManifest = parseJsonBlob(blobByPath.get("release/frontend-release-manifest.json"), "frontend release manifest");

assert.equal(input.release_contract_version, "offline-authority.v5");
assert.match(input.backend_contract.device_credential_secret_gate, /Every active employee-device credential.*manager-code phone recovery.*legacy secret fallback is forbidden/i);
assert.ok(Array.isArray(input.cutover.phase_order) && input.cutover.phase_order.length >= 7);
assert.match(input.cutover.phase_order[1], /exact observed production ledger head.*catalog\/privilege fingerprint.*zero target-position collisions/i);
assert.match(input.cutover.phase_order[2], /fresh post-capture backup receipt.*exact pending-migration digest.*exact source attestation/i);
if (!currentProductionProfile) {
assert.match(input.cutover.phase_order[3], /twenty-three exact ordered pending migrations.*lunch-delivery manager alerts.*completed-cleaning reminder compatibility.*verified-visit five-minute overdue authority.*atomic static-weekly lunch publication.*durable lunch start\/end notification production.*existing-employee identity restoration.*dated roster-slot vacancy.*aggregate visitor-attendance reading.*release-selection and occurrence guards.*independent notification receipt and lunch integrity.*release-selector recovery bindings.*canonical dated shift-end derivation.*atomic roster completion.*assigned-phone activation transport.*legacy-installation observation.*owner cleaning and inspection boundaries.*manual contractor lunch authority.*durable native provider authority.*completion-selection normalization.*bound legacy completion replay.*durable staffing command ledger.*atomic staffing acceptance.*exact-location GPS authority boundary.*ledger to advance exactly twenty-three entries.*do not replay historical production migrations/i);
}
assert.match(input.cutover.phase_order[4], /retain the current immutable weighted-schedule publication by default.*only when a named manager approves a replacement.*derive exactly one replacement draft from the current publication.*expected-revision and idempotency guards.*do not create a competing draft.*preserve the current publication/i);
assert.ok(input.cutover.rollback.restoration_checks.some((value) => /retired 09:45 background writer.*manager-approved schedule or absence publication/i.test(value)));
assert.ok(input.cutover.rollback.restoration_checks.some((value) => /every active employee-device credential.*manager-code recovery.*legacy secret fallback/i.test(value)));
assert.equal(input.cutover.production_migration_state, productionMigrationStatePath);
assert.equal(productionMigrationState.artifact, "production-migration-state.v2");
assert.equal(productionMigrationState.project_ref, "rqquvtjdmugpigbndmne");
assert.match(String(productionMigrationState.observed_production?.ledger_head || ""), /^[0-9]{14}$/);
assert.match(String(productionMigrationState.observed_production?.source_migration_name || ""), /^[a-z][a-z0-9_]*$/);
assert.match(String(productionMigrationState.observed_production?.catalog_privilege_fingerprint || ""), /^[a-f0-9]{64}$/);
if (!currentProductionProfile) {
assert.equal(productionMigrationState.observed_production?.ledger_head, "20260920010000");
assert.equal(productionMigrationState.observed_production?.source_migration_name, "event_reminder_static_weekly_authority");
assert.equal(productionMigrationState.observed_production?.catalog_privilege_fingerprint, "750e7f040519f6d4555836cbd4d172a22f98911d5bab9918fa370238fff3f822");
assert.equal(productionMigrationState.observed_production?.production_ledger_count, 230);
assert.equal(productionMigrationState.observed_production?.source_authority_migration_count, expectedMigrationCount - pendingReleaseMigrations.length);
assert.equal(productionMigrationState.observed_production?.vacancy_functions_present, true);
assert.equal(productionMigrationState.observed_production?.hydrated_initial_draft_reader_present, true);
assert.equal(productionMigrationState.observed_production?.registered_source_dated_status_excluded, true);
assert.equal(productionMigrationState.observed_production?.outlook_event_sync_table_present, true);
assert.equal(productionMigrationState.target?.source_migration_file, "20260925190000_gps_exact_location_authority_boundary.sql");
assert.equal(productionMigrationState.target?.source_migration_name, "gps_exact_location_authority_boundary");
assert.equal(productionMigrationState.target?.source_migration_version, "20260925190000");
assert.equal(productionMigrationState.target?.production_ledger_version, null);
assert.equal(productionMigrationState.target?.canonical_source_schema_fingerprint, schemaFingerprint);
assert.equal(productionMigrationState.target?.public_function_count, 567);
assert.equal(productionMigrationState.target?.production_ledger_count, 253);
assert.equal(productionMigrationState.target?.source_authority_migration_count, expectedMigrationCount);
assert.equal(productionMigrationState.target?.pending_migration_count, pendingReleaseMigrations.length);
assert.equal(productionMigrationState.target?.registered_source_dated_status_excluded, true);
assert.equal(productionMigrationState.target?.expected_catalog_counts?.functions, 567);
assert.equal(productionMigrationState.target?.expected_catalog_counts?.triggers, 338);
assert.equal(productionMigrationState.target?.expected_catalog_counts?.policies, 43);
assert.equal(productionMigrationState.target?.expected_catalog_counts?.routine_grants, 383);
assert.equal(productionMigrationState.target?.expected_catalog_counts?.schema_grants, 9);
}
assert.match(releaseHealthIdentityProjectionText, /c\.relname in \('devices','employees','device_aliases'\)/);
assert.match(releaseHealthIdentityProjectionText, /Release health recovery inventory row is missing or duplicated/);
assert.match(messagingDurabilityText, /msg_mark_thread_read_through/);
assert.match(messagingDurabilityText, /p_client_message_id/);
assert.match(nativeStartOperationalTruthText, /create or replace function public\.custodial_open_work\(\)/i);
assert.match(nativeStartOperationalTruthText, /create or replace function public\.expire_stale_open_sessions\(/i);
assert.match(nativeStartOperationalTruthText, /v_location_dashboard_status/i);
assert.equal(productionMigrationState.source_binding?.kind, "external_exact_head_release_attestation");
assert.equal(productionMigrationState.authorization?.production_mutation_required, true);
assert.equal(productionMigrationState.authorization?.sequence_policy, "apply_exact_ordered_pending_migrations_after_release_admission");
if (!currentProductionProfile) {
  assert.equal(productionMigrationState.backup_evidence?.state, "fresh_verified_backup_required_after_fresh_source_capture_and_before_mutation");
  assert.equal(productionMigrationState.backup_evidence?.last_verified?.restore_verification, "passed");
} else {
  // This source declaration records a verified ancestor archive and a rolled
  // back target measurement. It cannot assert production/full-candidate admission.
  const backup = productionMigrationState.backup_evidence;
  const capture = productionMigrationState.target.normal_source_capture;
  assert.equal(backup.state, "AUTHENTIC_SOURCE_A_BACKUP_AND_REVIEWED_ROLLBACK_CAPTURE_FULL_REHEARSAL_STILL_REQUIRED");
  assert.equal(backup.last_verified.restore_verification, "SIGNED_ARCHIVE_VERIFIED_AND_REVIEWED_ROLLBACK_TARGET_CAPTURE_NOT_FULL_CANDIDATE");
  if(currentProductionProfile.schema!=='custodial.production-target-schema-profile.source311-existing.v1'){
    assert.equal(backup.last_verified.workflow_run_id, capture.original_backup_run_id);
    assert.equal(backup.last_verified.archive_digest, currentProductionProfile.archive_digest);
  }
  assertBackupCaptureLineage(productionMigrationState,currentProductionProfile,path=>blobByPath.get(path)?.bytes);
  assert.equal(capture.rollback_evidence.committed, false);
  assert.equal(capture.rollback_evidence.rollback_verified, true);
  for (const key of ["production_authorized", "candidate_migration_admission", "runtime_admission", "full_rehearsal_attestation"]) assert.equal(capture[key], false);
  assert.equal(productionMigrationState.target.production_ledger_version, null);
  assert.equal(productionMigrationState.target.execution_tail.version, currentReplayPlan.files.at(-1).slice(0,14));
}
assert.match(String(productionMigrationState.backup_evidence?.last_verified?.source_commit || ""), /^[a-f0-9]{40}$/);
assert.match(String(productionMigrationState.backup_evidence?.last_verified?.artifact_sha256 || ""), /^[a-f0-9]{64}$/);
for (const migration of appliedReleaseMigrations) {
  assert.match(migration, /^[0-9]{14}_[a-z][a-z0-9_]*\.sql$/, `invalid applied migration filename: ${migration}`);
  assert.ok(blobByPath.has(`supabase/migrations/${migration}`), `applied migration is absent from the exact signed backend tree: ${migration}`);
}
for (const [index, migration] of productionMigrationState.pending_migrations.entries()) {
  assert.equal(migration.order, index + 1, `pending migration order is not contiguous at ${migration.file}`);
  assert.match(String(migration.phase || ""), /^[a-z][a-z0-9_]+$/, `pending migration phase is invalid at ${migration.file}`);
  assert.match(String(migration.source_migration_version || ""), /^[0-9]{14}$/, `pending source migration version is invalid at ${migration.file}`);
  assert.match(String(migration.sha256 || ""), /^[a-f0-9]{64}$/, `pending migration digest is invalid at ${migration.file}`);
  const blob = blobByPath.get(`supabase/migrations/${migration.file}`);
  assert.ok(blob, `pending migration is absent from the exact backend tree: ${migration.file}`);
  assert.equal(hash(currentProductionProfile ? Buffer.from(resolveReleaseMigrationSource(root,migration).sql) : blob.bytes), migration.sha256, `pending migration digest mismatch: ${migration.file}`);
}
assert.equal(input.cutover.source_identity.kind, "external_signed_release_attestation");
assert.equal(input.cutover.source_identity.generated_evidence_path, releaseEvidencePath);
assert.equal(input.cutover.source_identity.generated_evidence_excluded_from_content_identity, true);
assert.equal(Object.hasOwn(input.cutover.source_identity, "authority_content_paths"), false, "manual authority inventory is forbidden");
assert.equal(input.cutover.source_identity.authority_inventory?.source, "all-tracked-paths-in-external-expected-tree");
assert.deepEqual(input.cutover.source_identity.authority_inventory?.exclude, [releaseEvidencePath]);
assert.match(index, /runCanonicalScanRpc/);
assert.doesNotMatch(index, /runPreparedScanRpc|prepared\?\.fallback|accepted legacy writer/);
assert.match(index, /getDeviceCredentialSecretReadiness/);
assert.match(deviceCredentialAuth, /device-credential-hmac\.v1/);
assert.match(deviceCredentialAuth, /device_credential_recovery_required/);
assert.doesNotMatch(scheduleApi, /maybeAutoRestroomRebalance|setInterval\([\s\S]{0,300}restroomRebalance/);
// Inspect the signed router bytes. The obsolete automatic-generation status
// label cannot establish where the dates or assignments came from.
assert.match(scheduleApi, /const historicalDailySql = .\(not a\.governed[\s\S]*?and a\.service_date < public\.sch_service_date\(now\(\)\)\)/);
assert.match(scheduleApi, /const publishedDaySql = .\(a\.governed and a\.authority_source = 'static_weekly_projection'\s+and a\.projection_status = 'current' and a\.publication_id is not null and a\.projection_id is not null\)/);
const scheduleWindow = scheduleApi.match(/^  router\.get\("\/generation-window", requireManagerRead,[\s\S]*?^  \}\);/m)?.[0];
const publishedReader = scheduleApi.match(/^  async function readPublishedScheduleWindow\(startDate, days\) \{[\s\S]*?^  \}/m)?.[0];
assert.ok(scheduleWindow && publishedReader, "Published schedule window and reader are required");
assert.doesNotMatch(scheduleWindow + publishedReader, /\b(?:runCommand|runRpc|runWriteSql|sch_ensure_daily_schedule)\b/,
  "Published schedule window must be read-only");
assert.match(scheduleWindow, /const window = await readPublishedScheduleWindow\(serviceDate, days\);/);
assert.match(scheduleWindow, /generated_days: 0,[\s\S]*trigger_auto_ignored: triggerAutoRequested,[\s\S]*generation_endpoint: null,/);
assert.match(publishedReader, /const rows = await runReadOnlySql\(/);
for (const fn of ["read_roster", "read_schedule_segments", "schedule_authority_state"]) {
  assert.ok(publishedReader.includes("public.static_weekly_v6_" + fn + "(d.service_date)"), "Missing dated authority " + fn);
}
assert.match(scheduleApi, /function retiredScheduleGeneration\(_req, res\) \{\s*return res\.status\(410\)\.json\(\{\s*ok: false,\s*code: "schedule_generation_retired"/);
for (const route of ["generate-daily", "generate-range", "sch2/preview", "sch2/publish",
  "manual-absences/publish", "manual-absences/return", "absence-preview", "absence-publish", "coverall/slots"]) {
  const start = 'router.post("/' + route + '",';
  assert.equal(scheduleApi.split(start).length, 2, "Exactly one retired route required for " + route);
  assert.ok(scheduleApi.includes(start + " requireSchedulePin, retiredScheduleGeneration);"), "Retired write route " + route);
}
assert.match(index, /tool_complete_session_authoritative/);
assert.match(phaseCText, /custodial_backend_authority_health/);
assert.match(phaseCText, /length\(coalesce\(p_execution_secret,''\)\)<32/);
assert.match(phaseDText, /issued_submission_proof/);
assert.match(phaseDText, /custodial_claim_offline_reconciliation_notifications/);
assert.match(phaseDText, /run_sql_migration\(text,text\)/);
assert.match(phaseEText, /custodial_terminal_writer_inventory/);
assert.match(phaseEText, /custodial_claim_offline_reconciliation_notification_recipients/);
assert.match(phaseEText, /assignment_fenced_proof_recovery/);
assert.match(phaseFText, /tool_get_offline_scan_authority_snapshot/);
assert.match(phaseFText, /custodial_scan_evidence_is_canonical/);
assert.match(phaseGText, /custodial_offline_scan_authority_snapshots/);
assert.match(phaseHText, /custodial_control_release_canary/);
assert.match(phaseHText, /custodial_release_authority_restore_definitions/);
assert.match(phaseIText, /custodial_run_release_canary_recovery_probe/);
assert.match(phaseIText, /operational_service_date_boundary/);
assert.match(phaseJText, /v_service_date date:=public\.sch_service_date\(p_now\)/);
assert.match(phaseJText, /v_local_date date:=public\.sch_service_date\(p_now\)/);
assert.match(phaseJText, /v_new text:='''employee_id'',v_existing\.employee_id,''assignment_epoch'',v_existing\.assignment_epoch/);
assert.match(phaseJText, /custodial_release_authority_restore_definitions/);
assert.match(phaseKText, /queue_authority_groups/);
assert.match(phaseKText, /custodial_offline_scan_authority_snapshots/);
assert.match(phaseKText, /tool_report_device_sync_status_v2/);
assert.match(phaseLText, /custodial_release_canary_transport_probes/);
assert.match(phaseLText, /custodial_record_release_canary_transport_probe/);
assert.match(phaseLText, /v_device\.confirmed_at>v_snapshot\.generated_at/);
assert.match(phaseLText, /v_started_at>=v_device\.expires_at or \(v_device\.revoked_at is not null and v_started_at>=v_device\.revoked_at\)/);
assert.match(phaseMText, /custodial_canonical_utc_millis/);
assert.match(phaseMText, /custodial_offline_authority_activation_events/);
assert.match(phaseMText, /custodial_release_authority_restore_inventory/);
assert.match(phaseMText, /custodial_release_authority_current_grant_definition/);
assert.match(phaseNText, /static_weekly_v4_begin_day_changes/);
assert.match(phaseNText, /deterministic_child_projection_chain\.v1/);
assert.match(phaseOText, /custodial_append_session_correction/);
assert.match(phaseOText, /Original cleaning identity is immutable/);
assert.match(phaseOText, /Inspection actor, cleaning identity, and snapshots are immutable/);
assert.match(phasePText, /post_session_advisory/);
assert.match(phasePText, /v_session_state not in \('active','pending_submit'\)/);
assert.match(credentialReplacementLineageText, /custodial_device_credential_replacements/);
assert.match(credentialReplacementLineageText, /custodial_credential_may_transmit_frozen_work/);
assert.match(credentialReplacementLineageText, /force row level security/i);
assert.match(credentialReplacementLineageText, /revoke all on table public\.custodial_device_credential_replacements from public,anon,authenticated,service_role/i);
assert.match(legacyScheduleWriterRetirementText, /static_weekly_reject_legacy_daily_schedule_write/i);
assert.match(legacyScheduleWriterRetirementText, /trg_static_weekly_fence_daily_schedule_assignments/i);
assert.match(legacyScheduleWriterRetirementText, /cron\.alter_job/i);
assert.match(legacyScheduleWriterRetirementText, /custodial_release_authority_restore_inventory/i);
assert.match(vacantRosterSlotsText, /static_weekly_v7_create_vacant_roster_slot/i);
assert.match(vacantRosterSlotsText, /static_weekly_v7_fill_vacant_roster_slot/i);
assert.match(vacantRosterSlotsText, /availability_state='vacant_unfilled'/i);
assert.match(vacantRosterSlotsText, /shift_start<lunch_start and lunch_end<shift_end/i);
assert.match(vacantRosterSlotsText, /grant\s+execute\s+on\s+function\s+public\.static_weekly_v7_create_vacant_roster_slot\b[^;]*\bto\s+static_weekly_control_plane\b[^;]*;/i);
assert.doesNotMatch(vacantRosterSlotsText, /grant\s+execute\s+on\s+function\s+public\.static_weekly_v7_(?:create|fill)_vacant_roster_slot\b[^;]*\bto\s+(?:public|anon|authenticated|service_role|static_weekly_release_operator|custodial_application_reader)\b[^;]*;/i);
assert.match(initialDraftRosterHydrationText, /static_weekly_v3_read_authority_source\(\s*p_source_id uuid,\s*p_service_date date\s*\)/i);
assert.match(initialDraftRosterHydrationText, /static_weekly_v4_hydrate_compiler_source/i);
assert.match(initialDraftRosterHydrationText, /grant\s+execute\s+on\s+function\s+public\.static_weekly_v3_read_authority_source\(uuid,date\)\s+to\s+static_weekly_control_plane/i);
assert.doesNotMatch(initialDraftRosterHydrationText, /grant\s+execute\s+on\s+function\s+public\.static_weekly_v3_read_authority_source\(uuid,date\)\s+to\s+(?:public|anon|authenticated|service_role|static_weekly_release_operator|custodial_application_reader)/i);
assert.match(registeredSourceDatedStatusText, /static_weekly_v5_registered_source_identity\(p_source jsonb\)/i);
assert.match(registeredSourceDatedStatusText, /item-'status'/i);
assert.doesNotMatch(registeredSourceDatedStatusText, /-'vacancyCapableSlotIds'/i);
assert.match(registeredSourceDatedStatusText, /custodial_release_authority_restore_inventory/i);
assert.doesNotMatch(registeredSourceDatedStatusText, /grant\s+execute\s+on\s+function\s+public\.static_weekly_v5_registered_source_identity\(jsonb\)\s+to\s+(?:public|anon|authenticated|service_role|static_weekly_release_operator|custodial_application_reader)/i);
assert.match(disasterRecoveryMutationFenceText, /create event trigger custodial_dr_guard_application_ddl/i);
assert.match(disasterRecoveryMutationFenceText, /create event trigger custodial_dr_install_application_mutation_fences/i);
assert.match(disasterRecoveryMutationFenceText, /custodial_heartbeat_application_mutation_lease/i);
assert.match(disasterRecoveryMutationFenceText, /where n\.nspname\s*=\s*'public'/i,
  "the mutation-fence installer must target the project-owned application schema");
assert.doesNotMatch(disasterRecoveryMutationFenceText, /n\.nspname\s+in\s*\(\s*'public'\s*,\s*'auth'/i,
  "the supported production postgres authority cannot install triggers on Supabase-owned auth tables");
assert.match(applicationReaderFeedbackRuntimeText, /grant select \([\s\S]*feedback_reminder_count[\s\S]*\) on table public\.system_feedback_items to custodial_application_reader/i);
assert.match(applicationReaderFeedbackRuntimeText, /create policy custodial_application_reader_system_feedback_runtime/i);
assert.match(applicationReaderFeedbackRuntimeText, /system_feedback_legacy_image_backups/i);
assert.match(applicationReaderFeedbackRuntimeText, /custodial_release_authority_restore_inventory/i);
assert.match(outlookEventSyncAuthorityText, /create table if not exists public\.events_app_outlook_sync/i);
assert.match(outlookEventSyncAuthorityText, /enable row level security/i);
assert.match(outlookEventSyncAuthorityText, /grant delete, insert, maintain, references, select, trigger, truncate, update[\s\S]*to service_role/i);
assert.match(outlookEventSyncAuthorityText, /revoke all privileges on table public\.events_app_outlook_sync[\s\S]*from public, anon, authenticated, service_role, custodial_application_reader,[\s\S]*postgres, supabase_admin/i);
assert.match(outlookEventSyncAuthorityText, /No mailbox credentials are stored/i);
assert.doesNotMatch(outlookEventSyncAuthorityText, /grant\s+[^;]+\s+to\s+(?:anon|authenticated|custodial_application_reader)\b/i);
assert.match(schemaFingerprint, /^[a-f0-9]{64}$/);
assert.equal(frontendManifest.frontend_commit_sha, acceptance.frontend_commit_sha, "signed release attestation names the wrong frontend commit");
assert.equal(frontendManifest.release_id, acceptance.release_id, "signed release attestation names the wrong semantic release");
assert.equal(schemaFingerprint, acceptance.schema_fingerprint, "signed release attestation names the wrong schema fingerprint");
assert.deepEqual(releaseEvidence, expectedReleaseEvidence(input, schemaFingerprint, frontendManifest, expectedBlobs), "generated release evidence is stale, incomplete, or self-referential");

const authorityContent = expectedBlobs.map(({ path, mode, object_id, bytes }) => ({ path, mode, object_id, sha256: hash(bytes) }));
const authorityContentSha256 = hash(Buffer.from(JSON.stringify(authorityContent)));
const sourceIdentity = {
  commit: acceptance.backend_commit_sha,
  tree: acceptance.backend_tree_sha,
  acceptance_input_sha256: hash(acceptanceFile.bytes),
  release_attestation_key_id: acceptance.signature.key_id,
  authority_content_sha256: authorityContentSha256,
  authority_path_count: authorityContent.length,
  tracked_path_count: expectedEntries.length,
  migration_path_count: expectedBlobs.filter(({ path }) => /^supabase\/migrations\/[^/]+\.sql$/.test(path)).length,
  inventory_source: "all tracked paths from caller-supplied expected tree in git ls-tree -r -z order",
  generated_evidence_excluded_from_content_identity: releaseEvidencePath,
};

const result = {
  ok: true,
  source_identity: sourceIdentity,
  authority_content: authorityContent,
  applied_release_migrations: appliedReleaseMigrations,
  pending_migrations: pendingReleaseMigrations,
  production_state: "migration_required",
  production_ready: false,
  canonical_writer_policy: "missing authoritative procedures fail closed without invoking legacy writers",
  database_gate: "not-requested",
};

if (databaseMode) {
  const container = String(process.env.CUSTODIAL_CUTOVER_DOCKER_CONTAINER || "").trim();
  const database = String(process.env.CUSTODIAL_CUTOVER_DATABASE || "postgres").trim();
  const secret = String(process.env.CUSTODIAL_BACKEND_PROOF_SECRET || "").trim();
  assert.match(container, /^mz_schema_rebuild_[a-zA-Z0-9_]+$/, "database gate requires an owned disposable rebuild container");
  assert.match(database, /^(postgres|mz_schema_rebuild_[a-zA-Z0-9_]+)$/, "database gate requires a disposable rebuild database");
  assert.ok(secret.length >= 32, "database gate requires the configured minimum-length backend proof secret");
  const q = (value) => `'${String(value).replaceAll("'", "''")}'`;
  const run = (statement) => execFileSync("docker", ["exec", container, "psql", "-v", "ON_ERROR_STOP=1", "-At", "-U", "supabase_admin", "-d", database, "-c", statement], { encoding: "utf8" }).trim();
  assert.equal(run(`select public.custodial_backend_authority_health(${q(secret)})->>'ok';`).split("\n").at(-1), "true", "configured secret must pass the canonical health gate");
  assert.equal(run(`select public.custodial_backend_authority_health(${q(secret)})->>'authority';`).split("\n").at(-1), "offline-authority.v5", "final health must expose the complete U4 authority closure");
  assert.equal(run(`select count(*) from information_schema.role_table_grants where table_schema='public' and grantee='service_role' and table_name in ('sessions','completion_responses','scan_events','maintenance_tickets') and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE');`).split("\n").at(-1), "0", "service role must not retain operational DML grants");
  assert.equal(run(`select count(*) from unnest(array[
    to_regprocedure('public.tool_get_offline_scan_authority_snapshot(text,text,text)'),
    to_regprocedure('public.tool_start_offline_occurrence(text,text,text,text,text,text,integer,text,text,text,text,text,text,text)'),
    to_regprocedure('public.tool_commit_cleaning_workflow_authoritative(text,text,text,text,text,text,jsonb,jsonb,text,text,text,text,text,text,text,text,text)'),
    to_regprocedure('public.tool_complete_session_authoritative(text,jsonb,text,text,text,text)'),
    to_regprocedure('public.custodial_close_maintenance_ticket_authoritative(uuid,text,text,text)'),
    to_regprocedure('public.custodial_finish_historical_session_authoritative(text,text,uuid,timestamptz,text)'),
    to_regprocedure('public.custodial_backend_authority_health(text)')
  ]) p(oid) where oid is not null;`).split("\n").at(-1), "7", "the exact bounded canonical command, historical-finish, snapshot, and health surface must be present");
  assert.equal(run(`select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('run_application_write','run_sql_write','run_sql_migration','force_close_session','tool_force_close_session') and has_function_privilege('service_role',p.oid,'EXECUTE');`).split("\n").at(-1), "0", "service role must not retain a generic or force-close writer");
  assert.equal(run(`select count(*) from public.custodial_terminal_writer_inventory i where application_callable and (mutates_terminal_truth or delegates_alternate_terminal_authority)
    and i.oid is distinct from to_regprocedure('public.tool_start_offline_occurrence(text,text,text,text,text,text,integer,text,text,text,text,text,text,text)')
    and i.oid is distinct from to_regprocedure('public.tool_commit_cleaning_workflow_authoritative(text,text,text,text,text,text,jsonb,jsonb,text,text,text,text,text,text,text,text,text)')
    and i.oid is distinct from to_regprocedure('public.tool_complete_session_authoritative(text,jsonb,text,text,text,text)')
    and i.oid is distinct from to_regprocedure('public.custodial_close_maintenance_ticket_authoritative(uuid,text,text,text)')
    and i.oid is distinct from to_regprocedure('public.custodial_finish_historical_session_authoritative(text,text,uuid,timestamptz,text)');`).split("\n").at(-1), "0", "service roles must not retain an alternate terminal writer by exact procedure identity");
  assert.equal(run(`select (has_function_privilege('service_role','public.purge_closed_scan_history_before(timestamp with time zone,text)'::regprocedure,'EXECUTE') or has_function_privilege('service_role','public.tool_purge_closed_scan_history_before(timestamp with time zone,text)'::regprocedure,'EXECUTE'))::text;`).split("\n").at(-1), "false", "service role must not retain either purge signature");
  const directWrite = spawnSync("docker", ["exec", container, "psql", "-v", "ON_ERROR_STOP=1", "-At", "-U", "supabase_admin", "-d", database, "-c", "set role service_role; insert into public.sessions default values;"], { encoding: "utf8" });
  assert.notEqual(directWrite.status, 0, "restoration check must prove direct application DML remains denied");
  result.database_gate = "passed";
}

console.log(JSON.stringify(result, null, 2));
