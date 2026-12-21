#!/usr/bin/env node

import {resolveReleaseSchemaTarget} from './production-target-schema-profile.mjs';
import {assertBackupCaptureLineage} from './backup-capture-lineage.mjs';
import {refs as archived428} from './current428-archive.mjs';
import {checkHistoricalReplay} from './fixtures/database-checkout-sources.mjs';
import {resolveReleaseMigrationSource} from './production-forward-source.mjs';

import {authorityHttpFailure, rpcFailure, sqlStateHttpStatus} from "../src/offline-authority-http.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const phaseA = readFileSync("supabase/migrations/20260810143000_offline_actor_occurrence_reconciliation.sql", "utf8");
const phaseB = readFileSync("supabase/migrations/20260810150000_enforce_integrated_backend_authority.sql", "utf8");
const phaseC = readFileSync("supabase/migrations/20260810160000_close_offline_authority_integrity_gaps.sql", "utf8");
const phaseD = readFileSync("supabase/migrations/20260810170000_finish_offline_authority_operational_closure.sql", "utf8");
const phaseE = readFileSync("supabase/migrations/20260810190000_final_integrated_backend_operational_correction.sql", "utf8");
const schedulerAuthority = readFileSync("supabase/migrations/20260810220000_static_weekly_scheduler_complete_authority_correction.sql", "utf8");
const schedulerClosure = readFileSync("supabase/migrations/20260810230000_static_weekly_scheduler_authority_closure_correction.sql", "utf8");
const dayChangeReconciliation = readFileSync("supabase/migrations/20260814224034_reconcile_static_weekly_day_change_receipts.sql", "utf8");
const managedSchemaUsage = readFileSync("supabase/migrations/20260815163346_restore_explicit_public_schema_usage.sql", "utf8");
const runtimeReadAndScanAlertAuthority = readFileSync("supabase/migrations/20260822170000_repair_runtime_read_and_scan_alert_authority.sql", "utf8");
const coverAllSecondAbsencePolicy = readFileSync("supabase/migrations/20260822222500_correct_coverall_second_absence_policy.sql", "utf8");
const staticWeeklyRuntimeIdentity = readFileSync("supabase/migrations/20260823024500_provision_static_weekly_runtime_identity.sql", "utf8");
const staticWeeklyRegisteredRosterBootstrap = readFileSync("supabase/migrations/20260823143000_static_weekly_registered_roster_bootstrap.sql", "utf8");
const applicationReaderReleaseRecovery = readFileSync("supabase/migrations/20260825174500_rebind_application_reader_release_recovery.sql", "utf8");
const credentialReplacementLineageFile = "20260826020000_preserve_offline_work_across_manager_credential_recovery.sql";
const credentialReplacementLineage = readFileSync(`supabase/migrations/${credentialReplacementLineageFile}`, "utf8");
const legacyScheduleWriterRetirementFile = "20260826114516_retire_legacy_daily_schedule_writers_after_static_weekly_cutover.sql";
const legacyScheduleWriterRetirement = readFileSync(`supabase/migrations/${legacyScheduleWriterRetirementFile}`, "utf8");
const applicationReaderMessengerRuntimeFile = "20260826155000_restore_application_reader_messenger_runtime.sql";
const applicationReaderEventsRuntimeFile = "20260826160000_restore_application_reader_employee_events_runtime.sql";
const vacantRosterSlotsFile = "20260827010500_static_weekly_vacant_roster_slots.sql";
const vacantRosterSlots = readFileSync(`supabase/migrations/${vacantRosterSlotsFile}`, "utf8");
const initialDraftRosterHydrationFile = "20260827024500_static_weekly_initial_draft_roster_hydration.sql";
const initialDraftRosterHydration = readFileSync(`supabase/migrations/${initialDraftRosterHydrationFile}`, "utf8");
const registeredSourceDatedStatusFile = "20260827033500_static_weekly_registered_source_dated_status.sql";
const registeredSourceDatedStatus = readFileSync(`supabase/migrations/${registeredSourceDatedStatusFile}`, "utf8");
const disasterRecoveryMutationFenceFile = "20260827150000_disaster_recovery_global_mutation_fence.sql";
const disasterRecoveryMutationFence = readFileSync(`supabase/migrations/${disasterRecoveryMutationFenceFile}`, "utf8");
const applicationReaderFeedbackRuntimeFile = "20260827151000_restore_application_reader_feedback_runtime.sql";
const applicationReaderFeedbackRuntime = readFileSync(`supabase/migrations/${applicationReaderFeedbackRuntimeFile}`, "utf8");
const outlookEventSyncAuthorityFile = "20260827152000_adopt_outlook_event_sync_authority.sql";
const outlookEventSyncAuthority = readFileSync(`supabase/migrations/${outlookEventSyncAuthorityFile}`, "utf8");
const releaseHealthIdentityProjectionFile = "20260827153000_scope_release_health_identity_projection.sql";
const releaseHealthIdentityProjection = readFileSync(`supabase/migrations/${releaseHealthIdentityProjectionFile}`, "utf8");
const messagingDurabilityFile = "20260914051527_messaging_read_horizon_and_send_idempotency.sql";
const messagingDurability = readFileSync(`supabase/migrations/${messagingDurabilityFile}`, "utf8");
const nativeStartOperationalTruthFile = "20260916010000_project_native_start_into_operational_truth.sql";
const nativeStartOperationalTruth = readFileSync(`supabase/migrations/${nativeStartOperationalTruthFile}`, "utf8");
const alignTwoInternalAbsencesFile = "20260918010000_align_two_internal_absences.sql";
const alignTwoInternalAbsences = readFileSync(`supabase/migrations/${alignTwoInternalAbsencesFile}`, "utf8");
const pauseGuestNotificationsWhenDisabledFile = "20260918011000_pause_guest_notifications_when_disabled.sql";
const pauseGuestNotificationsWhenDisabled = readFileSync(`supabase/migrations/${pauseGuestNotificationsWhenDisabledFile}`, "utf8");
const eventReminderWorkdayAndOwnerContractFile = "20260918012000_event_reminder_workday_and_owner_contract.sql";
const eventReminderWorkdayAndOwnerContract = readFileSync(`supabase/migrations/${eventReminderWorkdayAndOwnerContractFile}`, "utf8");
const eventReminderStaticWeeklyAuthorityFile = "20260920010000_event_reminder_static_weekly_authority.sql";
const eventReminderStaticWeeklyAuthority = readFileSync(`supabase/migrations/${eventReminderStaticWeeklyAuthorityFile}`, "utf8");
const index = readFileSync("src/index.js", "utf8");
const scanAuthorityCutover = readFileSync("src/scan-authority-cutover.js", "utf8");
const schedulerControlPlane = readFileSync("src/static-weekly-control-plane.js", "utf8");
const auth = readFileSync("src/auth/device-credential-auth.js", "utf8");
const scheduleApi = readFileSync("src/schedule-api.js", "utf8");
const nativePhoneTransport = readFileSync("src/native-phone-transport.js", "utf8");
const populatedPreflightWorkflow = readFileSync(".github/workflows/custodial-populated-schema-preflight.yml", "utf8");
const schemaFingerprintRefresh = readFileSync("scripts/refresh-schema-fingerprint.mjs", "utf8");
const packageManifest = JSON.parse(readFileSync("package.json", "utf8"));
const releaseInput = JSON.parse(readFileSync("release/integrated-backend-authority-input.json", "utf8"));
const releaseAlignment = JSON.parse(readFileSync("release/schema-alignment-input.json", "utf8"));
const releaseEvidence = JSON.parse(readFileSync("release/integrated-backend-authority-evidence.json", "utf8"));
const productionMigrationState = JSON.parse(readFileSync("release/production-migration-state.json", "utf8"));
const canonicalCatalog = JSON.parse(readFileSync("supabase/canonical/schema-fingerprint-input.json", "utf8"));
const canonicalFingerprint = readFileSync("supabase/canonical/schema-fingerprint.txt", "utf8").trim();
const verifiedVisitReminderFile = "20260922090000_verified_visit_reminder_state.sql";
const lunchPublicationFile = "20260922163000_static_weekly_lunch_publication.sql";
const lunchProducerFile = "20260922200000_lunch_notification_producer.sql";
const restoreExistingEmployeeFile = "20260922235500_static_weekly_existing_employee_restore.sql";
const vacateRosterSlotFile = "20260923065000_static_weekly_vacate_roster_slot.sql";
const visitorAttendanceFile = "20260923121151_visitor_attendance_reader.sql";

const schemaTarget = resolveReleaseSchemaTarget(process.cwd());
const currentProductionProfile = schemaTarget.profile;
const currentReplayPlan = currentProductionProfile ? await checkHistoricalReplay() : null;
if (currentProductionProfile) {
  // The captured plan is checked in full. Its workflow must refuse the real
  // checkout, which includes 17 files outside that capture.
  assert.equal(productionMigrationState.source_binding.source_replay_manifest_sha256,currentReplayPlan.manifestSha256);
  assert.equal(productionMigrationState.observed_production.source_authority_migration_count,currentReplayPlan.baseCount);
  assert.equal(productionMigrationState.target.source_authority_migration_count,currentReplayPlan.files.length);
  assert.equal(productionMigrationState.target.pending_migration_count,currentReplayPlan.forwardCount);
  assert.equal(productionMigrationState.target.canonical_source_schema_fingerprint, schemaTarget.deploymentFingerprint);
  assert.deepEqual(productionMigrationState.target.expected_catalog_counts, schemaTarget.deploymentCounts);
  assert.equal(productionMigrationState.target.production_ledger_count, currentProductionProfile.capture.target_ledger_count);
  assert.equal(productionMigrationState.observed_production.production_ledger_count, currentProductionProfile.capture.source_ledger_count);
  assert.equal(productionMigrationState.pending_migrations.length, currentProductionProfile.capture.pending_count);
  assert.deepEqual(productionMigrationState.pending_migrations.map((m) => m.file), currentReplayPlan.files.slice(currentReplayPlan.baseCount));
}
const historicalPendingReleaseMigrations = [
  "20260922050000_lunch_delivery_failure_manager_alert.sql",
  "20260922070000_completed_cleaning_reminder_cycles.sql",
  verifiedVisitReminderFile,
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
];
const exactPendingReleaseMigrations = currentProductionProfile ? currentReplayPlan.files.slice(currentReplayPlan.baseCount) : historicalPendingReleaseMigrations;
const exactMigrationFiles = readdirSync("supabase/migrations").filter((name) => /^[0-9]{14}_.+\.sql$/.test(name)).sort();
const exactMigrationCount = exactMigrationFiles.length;

assert.match(phaseA, /Phase A is deliberately additive/i);
assert.match(phaseA, /custodial_start_offline_occurrence/i);
assert.match(phaseA, /client_session_id text not null unique/i);
assert.match(phaseA, /occurrence_fingerprint text not null unique/i);
assert.match(phaseA, /custodial_offline_submission_proofs/i);
assert.match(phaseB, /Phase B: final precedence/i);
assert.match(phaseB, /custodial_offline_employee_time_no_overlap/i);
assert.match(phaseB, /custodial_offline_device_time_no_overlap/i);
assert.match(phaseB, /custodial_offline_scan_event_evidence/i);
assert.match(phaseB, /custodial_quarantine_offline_submission/i);
assert.match(phaseB, /operational_commit_exception/i);
assert.match(phaseB, /malformed_scan_evidence/i);
assert.match(phaseB, /revoke all on table public\.custodial_offline_reconciliation_records[\s\S]*service_role/i);
assert.match(phaseB, /tool_complete_session_authoritative/i);
assert.match(phaseB, /Use tool_complete_session_authoritative through the authenticated scan backend/i);
assert.match(phaseB, /msg_delete_thread_permanently[\s\S]*Permanent Messenger thread deletion is retired/i);
assert.match(phaseB, /custodial_manager_list_offline_reconciliations/i);
assert.match(phaseB, /custodial_manager_get_offline_reconciliation/i);
assert.match(phaseB, /custodial_manager_dispose_offline_reconciliation/i);
assert.match(phaseC, /custodial_offline_reconciliation_outbox/i);
assert.match(phaseC, /custodial_reject_offline_evidence_truncate/i);
assert.match(phaseC, /custodial_lock_offline_reconciliation_keys/i);
assert.match(phaseC, /duplicate scan event identity in one payload/i);
assert.match(phaseC, /length\(coalesce\(p_execution_secret,''\)\)<32/i);
assert.match(phaseC, /custodial_manager_dispose_offline_reconciliation\([\s\S]*p_request_id uuid/i);
assert.match(phaseD, /issued_submission_proof text/i);
assert.match(phaseD, /custodial_claim_offline_reconciliation_notifications/i);
assert.match(phaseD, /custodial_finish_offline_reconciliation_notification/i);
assert.match(phaseD, /custodial_enqueue_offline_reconciliation_disposition_notice/i);
assert.match(phaseD, /app_apply_operational_command/i);
assert.match(phaseD, /app_apply_event_command/i);
assert.match(phaseD, /app_apply_schedule_command/i);
assert.match(phaseD, /revoke all on function public\.run_application_write\(text,text\), public\.run_sql_write\(text\), public\.run_sql_write\(text,text\), public\.run_sql_migration\(text,text\)/i);
assert.match(phaseD, /'durable_start_proof_replay',true/i);
assert.match(phaseE, /custodial_terminal_writer_inventory/i);
assert.match(phaseE, /custodial_claim_offline_reconciliation_notification_recipients/i);
assert.match(phaseE, /recipient_idempotent_delivery/i);
assert.match(schedulerAuthority, /static_weekly_control_plane noinherit nologin/i);
assert.match(staticWeeklyRuntimeIdentity, /create role static_weekly_runtime_20260823[\s\S]*login[\s\S]*password null[\s\S]*noinherit/i);
assert.match(staticWeeklyRuntimeIdentity, /grant static_weekly_control_plane to static_weekly_runtime_20260823/i);
assert.match(staticWeeklyRuntimeIdentity, /revoke static_weekly_release_operator from static_weekly_runtime_20260823/i);
assert.match(schedulerAuthority, /static_weekly_authority_source_documents/i);
assert.match(schedulerAuthority, /static_weekly_v3_register_authority_source/i);
assert.match(schedulerAuthority, /static_weekly_v3_constant_time_equal/i);
assert.match(schedulerAuthority, /static_weekly_v3_assert_rollback_lineage/i);
assert.match(schedulerAuthority, /static_weekly_v3_materialize_projection/i);
assert.match(schedulerClosure, /static_weekly_v4_hydrate_compiler_source/i);
assert.match(schedulerClosure, /static_weekly_v4_assert_projection_envelope/i);
assert.match(schedulerClosure, /operational_sign_verify_canary/i);
assert.doesNotMatch(schedulerControlPlane, /STATIC_WEEKLY_AUTHORITY_ATTESTATION_SECRET|createHmac\s*\(/);
assert.match(schedulerControlPlane, /static_weekly_v3_read_authority_source/);
assert.match(phaseE, /Custodial terminal history purge is retired/i);
assert.match(index, /tool_start_offline_occurrence/);
assert.match(index, /tool_commit_cleaning_workflow_authoritative/);
assert.match(index, /tool_complete_session_authoritative/);
assert.match(index, /CUSTODIAL_BACKEND_PROOF_SECRET/);
assert.match(index, /runCanonicalScanRpc/);
assert.match(scanAuthorityCutover, /return runRpc\(fn, prepared\.args\)/);
assert.doesNotMatch(index, /runPreparedScanRpc|prepared\?\.fallback|accepted legacy writer/);
assert.match(index, /tool_finish_session/);
assert.match(index, /custodial_finish_historical_session_authoritative/);
assert.match(index, /Exact UUID session and finish operation identities are required/);
assert.match(index, /import \{[^}]*authorityHttpFailure[^}]*rpcFailure[^}]*\} from "\.\/offline-authority-http\.js"/);
assert.match(index, /if \(error\) throw rpcFailure\(error, functionName\)/);
assert.match(index, /authorityHttpFailure\(error, "Scan RPC failed\."\)/);
for (const [status, codes] of [
  [403, ["42501","28000"]], [404, ["P0002"]], [422, ["22023","22003","22007","22008","22P02"]],
  [409, ["23505","23514","23P01","0A000","40901"]], [503, ["40001","40P01","55P03"]], [500, ["unknown"]]
]) {
  for (const sqlstate of codes) {
    assert.equal(sqlStateHttpStatus(sqlstate),status);
    const result = authorityHttpFailure(rpcFailure({sqlstate,message:"test"},"test"));
    assert.equal(result.status,status);
    assert.deepEqual(result.body,{ok:false,error:"test",code:sqlstate,retryable:status===503});
  }
}
assert.match(index, /scanRpcHttpOutcome/);
assert.match(index, /executeScanRpcTransport/);
assert.match(index, /collectBackendAuthorityHealth/);
assert.match(index, /scan_rpc_transport/);
assert.match(index, /custodial_get_release_canary_transport_probe_health/,
  "release health must read the durable exact-phone receipt instead of invoking the RPC implementation internally");
assert.match(index, /buildReleaseCanaryTransportProbeCall/,
  "the authenticated native canary route must use the exact transport recorder helper");
assert.match(nativePhoneTransport, /custodial_record_release_canary_transport_probe/,
  "the authenticated native canary route must persist its transport receipt");
assert.doesNotMatch(index, /collectBackendAuthorityHealth\([\s\S]{0,1400}executeScanRpcTransport\(/,
  "release health must not bypass the real phone HTTP and native-vault path");
assert.match(index, /action === "resume_canary" && authoritativeHealth\?\.ok !== true/,
  "physical canary resume must require the combined database and real scan-transport health probe");
assert.match(index, /runCustodialOfflineReconciliationNotificationWorker/);
assert.doesNotMatch(index, /run_application_write|force-close-session/);
// Both normal close routes share the current typed manager-outcome writer.
// The older untyped closer remains historical and is no longer HTTP authority.
const ownerActions = readFileSync("src/owner-access-api.js", "utf8");
const ownerOutcomeSql = readFileSync("supabase/migrations/20261006172928_custodial_manager_scheduler_permissions.sql", "utf8");
assert.ok(index.includes('import { installOwnerAccessRoutes } from "./owner-access-api.js";'));
assert.ok(index.includes(`installOwnerAccessRoutes(app, { store: opsTrustedDeviceStore, runRpc, backendSecret: offlineAuthoritySecret,
  leadershipTicketBridge:createCustodialLeadershipTicketBridge({env:process.env}) });`));
assert.ok(ownerActions.includes("const close = makeOpsAccessMiddleware({ env, trustedDeviceStore: store, requiredPermission: 'close_scan_tickets' });"));
const closeRouteStart = ownerActions.indexOf("app.post(['/admin-api/close-ticket', '/dashboard-api/close-ticket'], close, respond(async req => {");
assert.ok(closeRouteStart >= 0);
const closeRouteEnd = ownerActions.indexOf("\n  app.get(", closeRouteStart);
assert.ok(closeRouteEnd > closeRouteStart);
const closeRoute = ownerActions.slice(closeRouteStart, closeRouteEnd);
assert.ok(closeRoute.includes('assertServerAssignedActor(req.body);'));
assert.ok(closeRoute.includes("if (isCustodialLeadershipManagementSession(req.memphisAuth)) return cohortTicket(req,'close_outcome',"));
assert.ok(closeRoute.includes("if(!['mark_fixed','work_order_sent'].includes(body.outcome))"));
assert.ok(closeRoute.includes("exactBody(req.body, ['ticket_id', 'outcome', 'external_work_order_reference', 'close_notes'])"));
assert.ok(closeRoute.includes("return runRpc('custodial_close_scan_ticket_outcome_v1', { ...managerActionArguments(req),"));
assert.ok(closeRoute.includes('p_backend_execution_secret: backendSecret()'));
assert.ok(ownerActions.includes("if (!uuid.test(s?.manager_id || '') || !uuid.test(s?.credential_id || '') || !s?.device_id)"));
assert.ok(ownerActions.includes('p_manager_id: s.manager_id, p_credential_id: s.credential_id'));
assert.ok(ownerActions.includes('p_device_id: s.device_id, p_session_access: s.access_level'));
assert.ok(ownerOutcomeSql.includes("actor:=public.custodial_action_actor_v1(p_manager_id,p_credential_id,p_device_id,p_session_access,'close_scan_tickets');"));
assert.ok(ownerOutcomeSql.includes('PERFORM public.custodial_require_backend_execution_secret(p_backend_execution_secret);'));
assert.ok(ownerOutcomeSql.includes('result:=public.custodial_set_maintenance_ticket_outcome(p_ticket_id,p_outcome,p_manager_id,requested_reference,requested_notes,p_backend_execution_secret);'));
assert.ok(ownerOutcomeSql.includes("Delegated closure requires a verified scan-session ticket"));
assert.ok(ownerOutcomeSql.includes('FROM PUBLIC,anon,authenticated,static_weekly_control_plane;'));
assert.ok(ownerOutcomeSql.includes('TO service_role;'));
assert.doesNotMatch(ownerActions, /runRpc\(['"]custodial_close_maintenance_ticket_authoritative/);
assert.match(index, /notification_instance_key: recipient\.notification_instance_key/);
assert.match(index, /client_message_id: recipient\.client_message_id/);
assert.doesNotMatch(index, /custodial_issue_offline_actor_context/);
assert.match(index, /offline-reconciliations/);
assert.match(auth, /normalCommitEligible/);
assert.match(auth, /offline_recovery_only/);
assert.match(auth, /deviceCredentialSecretKeyId/);
assert.match(auth, /device_credential_recovery_required/);
assert.match(index, /getDeviceCredentialSecretReadiness/);
assert.doesNotMatch(scheduleApi, /maybeAutoRestroomRebalance|setInterval\([\s\S]{0,300}restroomRebalance/);
// The old generation handler and its owner label are gone. Verify the
// current reader, the inactive routes and the database's dated write fence.
assert.ok(scheduleApi.includes('runRpc("static_weekly_v24_read_device_schedule_delivery", {'));
assert.ok(scheduleApi.includes('return assertManualScheduleDeliveryOrigin(result);'));
assert.match(scheduleApi, /function retiredScheduleGeneration\(_req, res\) \{\s*return res\.status\(410\)\.json\(\{\s*ok: false,\s*code: "schedule_generation_retired"/);
for (const path of ['/generate-daily','/sch2/preview','/sch2/publish']) {
  assert.equal(scheduleApi.split(`router.post("${path}",`).length,2);
  assert.ok(scheduleApi.includes(`router.post("${path}", requireSchedulePin, retiredScheduleGeneration);`));
}
assert.match(legacyScheduleWriterRetirement,/from public\.static_weekly_v6_schedule_authority_state\(v_date\);\s*if v_authority\.governed then\s*raise exception using errcode='55000'/i);
assert.equal(releaseEvidence.backend_contract.authority, "offline-authority.v5");
assert.match(releaseInput.backend_contract.device_credential_secret_gate, /Every active employee-device credential.*manager-code phone recovery.*legacy secret fallback is forbidden/i);
assert.equal(packageManifest.scripts["release:populated-schema:preflight"], "node scripts/refresh-schema-fingerprint.mjs --preflight");
assert.equal(packageManifest.scripts["release:target-schema:preflight"], "node scripts/refresh-schema-fingerprint.mjs --target-preflight");
assert.match(schemaFingerprintRefresh, /schema_from_fingerprint/);
assert.match(schemaFingerprintRefresh, /target\?\.canonical_source_schema_fingerprint/);
assert.match(populatedPreflightWorkflow, /release:populated-schema:preflight/);
assert.match(releaseInput.cutover.phase_order[1], /exact observed production ledger head.*catalog\/privilege fingerprint.*zero target-position collisions/i);
assert.match(releaseInput.cutover.phase_order[2], /fresh post-capture backup receipt.*exact pending-migration digest.*exact source attestation/i);
if (!currentProductionProfile) {
assert.match(releaseInput.cutover.phase_order[3], /twenty-three exact ordered pending migrations.*lunch-delivery manager alerts.*completed-cleaning reminder compatibility.*verified-visit five-minute overdue authority.*atomic static-weekly lunch publication.*durable lunch start\/end notification production.*existing-employee identity restoration.*dated roster-slot vacancy.*aggregate visitor-attendance reading.*release-selection and occurrence guards.*independent notification receipt and lunch integrity.*release-selector recovery bindings.*canonical dated shift-end derivation.*atomic roster completion.*assigned-phone activation transport.*legacy-installation observation.*owner cleaning and inspection boundaries.*manual contractor lunch authority.*durable native provider authority.*completion-selection normalization.*bound legacy completion replay.*durable staffing command ledger.*atomic staffing acceptance.*exact-location GPS authority boundary.*ledger to advance exactly twenty-three entries.*do not replay historical production migrations/i);
}
assert.match(releaseInput.cutover.phase_order[4], /retain the current immutable weighted-schedule publication by default.*only when a named manager approves a replacement.*derive exactly one replacement draft from the current publication.*expected-revision and idempotency guards.*do not create a competing draft.*preserve the current publication/i);
assert.equal(releaseInput.cutover.production_migration_state, "release/production-migration-state.json");
assert.match(releaseInput.cutover.production_migration_evidence.github_actions,
  /repository.*workflow ref.*workflow commit.*run ID.*run-attempt.*cannot contain task-local fields/i);
if (!currentProductionProfile) {
assert.match(releaseInput.cutover.production_migration_evidence.task_local,
  /host networking.*db\.rqquvtjdmugpigbndmne\.supabase\.co.*verify-full.*encrypted archive stays local.*same isolated restore.*twenty-three-migration.*runtime.*write.*replay.*cleanup/i);
}
assert.match(releaseInput.cutover.production_migration_evidence.authorization_and_apply,
  /archive.*receipt\/result.*candidate commit\/tree.*runner.*signer IDs.*source\/target migration and catalog.*zero leases.*timestamps.*dedicated ephemeral verification key.*never the archive or rehearsal.*sanitized result and receipt hashes/i);
assert.equal(productionMigrationState.artifact, "production-migration-state.v2");
assert.equal(productionMigrationState.mode, "migration_required");
assert.equal(productionMigrationState.project_ref, "rqquvtjdmugpigbndmne");
if (!currentProductionProfile) {
assert.equal(productionMigrationState.observed_production.ledger_head, "20260920010000");
assert.equal(productionMigrationState.observed_production.source_migration_name, "event_reminder_static_weekly_authority");
assert.equal(productionMigrationState.observed_production.catalog_privilege_fingerprint, "750e7f040519f6d4555836cbd4d172a22f98911d5bab9918fa370238fff3f822");
assert.equal(productionMigrationState.observed_production.catalog_capture_format, "canonical_target.v1 expected-current; locked apply must recapture and compare exact catalog before DDL");
assert.equal(productionMigrationState.observed_production.public_function_count, 506);
assert.equal(productionMigrationState.observed_production.registered_source_count, 2);
assert.equal(productionMigrationState.observed_production.active_authority_key_count, 1);
assert.equal(productionMigrationState.observed_production.roster_slot_count, 22);
assert.equal(productionMigrationState.observed_production.roster_incumbency_count, 20);
assert.equal(productionMigrationState.observed_production.published_version_count, 2);
assert.equal(productionMigrationState.observed_production.draft_version_count, 0);
assert.equal(productionMigrationState.observed_production.publication_count, 2);
assert.equal(productionMigrationState.observed_production.command_receipt_count, 19);
assert.equal(productionMigrationState.observed_production.authority_revision, 19);
assert.equal(productionMigrationState.observed_production.projection_count, 4);
assert.equal(productionMigrationState.observed_production.occurrence_count, 1394);
assert.equal(productionMigrationState.observed_production.application_reader_identity_policy_count, 15);
assert.equal(productionMigrationState.observed_production.application_reader_credential_select, false);
assert.equal(productionMigrationState.observed_production.production_ledger_count, 230);
assert.equal(productionMigrationState.observed_production.source_authority_migration_count, exactMigrationCount - exactPendingReleaseMigrations.length);
assert.equal(productionMigrationState.observed_production.target_schedule_slot_count, 5);
assert.equal(productionMigrationState.observed_production.vacancy_functions_present, true);
assert.equal(productionMigrationState.observed_production.hydrated_initial_draft_reader_present, true);
assert.equal(productionMigrationState.observed_production.registered_source_dated_status_excluded, true);
assert.equal(productionMigrationState.observed_production.outlook_event_sync_table_present, true);
assert.equal(productionMigrationState.target.source_migration_file, "20260925190000_gps_exact_location_authority_boundary.sql");
assert.equal(productionMigrationState.target.source_migration_name, "gps_exact_location_authority_boundary");
assert.equal(productionMigrationState.target.source_migration_version, "20260925190000");
assert.equal(productionMigrationState.target.production_ledger_version, null);
assert.equal(productionMigrationState.target.canonical_source_schema_fingerprint, canonicalFingerprint);
assert.equal(productionMigrationState.target.public_function_count, 567);
assert.equal(productionMigrationState.target.production_ledger_count, 253);
assert.equal(productionMigrationState.target.source_authority_migration_count, exactMigrationCount);
assert.equal(productionMigrationState.target.pending_migration_count, exactPendingReleaseMigrations.length);
assert.equal(productionMigrationState.target.registered_source_dated_status_excluded, true);
assert.equal(productionMigrationState.target.expected_catalog_counts.functions, 567);
assert.equal(productionMigrationState.target.expected_catalog_counts.triggers, 338);
assert.equal(productionMigrationState.target.expected_catalog_counts.policies, 43);
assert.equal(productionMigrationState.target.expected_catalog_counts.routine_grants, 383);
assert.equal(productionMigrationState.target.expected_catalog_counts.schema_grants, 9);
}
assert.match(releaseHealthIdentityProjection, /bb04f7c05f72d959b4aba5a3a047adad1163eaf6b88aeeebd5d0f9f6a3b10baf/);
assert.match(releaseHealthIdentityProjection, /c\.relname in \('devices','employees','device_aliases'\)/);
assert.match(releaseHealthIdentityProjection, /Release health recovery inventory row is missing or duplicated/);
assert.match(releaseHealthIdentityProjection, /identity_projection_exact is not true or feedback_projection_exact is not true/);
assert.match(messagingDurability, /msg_mark_thread_read_through/);
assert.match(messagingDurability, /p_client_message_id/);
assert.match(nativeStartOperationalTruth, /create or replace function public\.custodial_open_work\(\)/i);
assert.match(nativeStartOperationalTruth, /create or replace function public\.expire_stale_open_sessions\(/i);
assert.match(nativeStartOperationalTruth, /v_location_dashboard_status/i);
assert.match(alignTwoInternalAbsences, /cardinality\(v_internal_ids\) <> 2/i);
assert.match(pauseGuestNotificationsWhenDisabled, /j\.job_type <> 'guest_cleanliness_report'/i);
assert.match(eventReminderWorkdayAndOwnerContract, /three_days_before.*two_days_before.*shift_plus_15/is);
assert.match(eventReminderStaticWeeklyAuthority, /projectionAvailability/);
assert.match(eventReminderStaticWeeklyAuthority, /static_weekly_v6_schedule_authority_state/);
assert.match(eventReminderStaticWeeklyAuthority, /static_weekly_v6_read_schedule_segments/);
if (!currentProductionProfile) {
assert.deepEqual(
  productionMigrationState.target.expected_catalog_counts,
  Object.fromEntries(Object.keys(productionMigrationState.target.expected_catalog_counts).map((section) => [section, canonicalCatalog[section].length])),
  "release target catalog counts must be generated from the complete canonical inventory",
);
}
assert.equal(productionMigrationState.authorization.production_mutation_required, true);
assert.equal(productionMigrationState.authorization.sequence_policy, "apply_exact_ordered_pending_migrations_after_release_admission");
if (!currentProductionProfile) {
assert.equal(productionMigrationState.backup_evidence.state, "fresh_verified_backup_required_after_fresh_source_capture_and_before_mutation");
assert.equal(productionMigrationState.backup_evidence.last_verified.workflow_run_id, 33102836824);
assert.equal(productionMigrationState.backup_evidence.last_verified.source_commit, "e679618b605c10ffc4055181797743cdf01978cb");
assert.equal(productionMigrationState.backup_evidence.last_verified.artifact_sha256, "f3e7782513e3b046b04b246d509528a4b7e6cb814c7747ce6538c1b968dac8ba");
assert.equal(productionMigrationState.backup_evidence.last_verified.archive_digest, "e3a545d1af72be16e592b6c24a53c92a7e69dc08e974774286e8f0007beffcbe");
assert.equal(productionMigrationState.backup_evidence.last_verified.restore_verification, "passed");
} else {
  const backup = productionMigrationState.backup_evidence;
  const capture = productionMigrationState.target.normal_source_capture;
  assert.equal(backup.state, "AUTHENTIC_SOURCE_A_BACKUP_AND_REVIEWED_ROLLBACK_CAPTURE_FULL_REHEARSAL_STILL_REQUIRED");
  // The ancestor backup and the later role-order capture have distinct
  // verified inputs. Use the same lineage checks as the cutover consumer.
  assertBackupCaptureLineage(productionMigrationState,currentProductionProfile,path=>readFileSync(path));
  assert.equal(backup.last_verified.restore_verification, "SIGNED_ARCHIVE_VERIFIED_AND_REVIEWED_ROLLBACK_TARGET_CAPTURE_NOT_FULL_CANDIDATE");
  assert.equal(capture.rollback_evidence.committed, false);
  assert.equal(capture.rollback_evidence.rollback_verified, true);
  for (const key of ["production_authorized", "candidate_migration_admission", "runtime_admission", "full_rehearsal_attestation"]) assert.equal(capture[key], false);
  assert.equal(productionMigrationState.target.production_ledger_version, null);
  assert.equal(productionMigrationState.target.source_migration_version, currentReplayPlan.files.at(-1).slice(0,14));
  assert.equal(productionMigrationState.target.execution_tail.version, productionMigrationState.target.source_migration_version);
}
assert.equal(Object.hasOwn(productionMigrationState, "applied_release_migrations"), false,
  "captured state must use the exact ledger head instead of a duplicate partial applied-migration list");
assert.equal(new Set(exactMigrationFiles.map((file) => file.slice(0, 14))).size, exactMigrationFiles.length,
  "migration inventory contains a duplicate version");
let exactAppliedReleaseMigrations, exactUnappliedReleaseMigrations;
if (currentProductionProfile) {
  exactAppliedReleaseMigrations = currentReplayPlan.files.slice(0,currentReplayPlan.baseCount);
  exactUnappliedReleaseMigrations = currentReplayPlan.files.slice(currentReplayPlan.baseCount);
  const capturedNames = new Set(currentReplayPlan.files);
  assert.deepEqual([...currentReplayPlan.files].sort(), exactMigrationFiles.filter(name => capturedNames.has(name)));
  assert.equal(exactMigrationFiles.length - capturedNames.size,14);
  assert.equal(archived428.length,3);
  assert.ok(archived428.every(row=>!exactMigrationFiles.includes(row.file)&&!capturedNames.has(row.file)));
  assert.equal(exactMigrationFiles.length + archived428.length - capturedNames.size,17);
  assert.equal(exactAppliedReleaseMigrations.length,productionMigrationState.observed_production.source_authority_migration_count);
  assert.deepEqual(exactUnappliedReleaseMigrations,exactPendingReleaseMigrations);
} else {
exactAppliedReleaseMigrations = exactMigrationFiles.filter(
  (file) => file.slice(0, 14) <= productionMigrationState.observed_production.ledger_head,
);
exactUnappliedReleaseMigrations = exactMigrationFiles.filter(
  (file) => file.slice(0, 14) > productionMigrationState.observed_production.ledger_head,
);
assert.equal(exactAppliedReleaseMigrations.length, productionMigrationState.observed_production.source_authority_migration_count,
  "captured source migration count must equal the complete applied prefix");
assert.equal(exactAppliedReleaseMigrations.at(-1),
  `${productionMigrationState.observed_production.ledger_head}_${productionMigrationState.observed_production.source_migration_name}.sql`,
  "captured ledger head must be the final migration in the complete applied prefix");
assert.deepEqual(exactUnappliedReleaseMigrations, exactPendingReleaseMigrations,
  "the complete migration suffix after the captured ledger head must equal the exact pending corrections");
}
assert.deepEqual(productionMigrationState.pending_migrations.map(({ file }) => file), exactPendingReleaseMigrations);
for (const [index, migration] of productionMigrationState.pending_migrations.entries()) {
  assert.equal(migration.order, index + 1);
  assert.equal(migration.source_migration_version, migration.file.slice(0, 14));
  const bytes = currentProductionProfile ? Buffer.from(resolveReleaseMigrationSource(process.cwd(),migration).sql) : readFileSync(`supabase/migrations/${migration.file}`);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), migration.sha256, `stale pending migration digest: ${migration.file}`);
}
assert.match(legacyScheduleWriterRetirement, /static_weekly_reject_legacy_daily_schedule_write/i);
assert.match(legacyScheduleWriterRetirement, /cron\.alter_job/i);
assert.match(vacantRosterSlots, /static_weekly_v7_create_vacant_roster_slot/i);
assert.match(vacantRosterSlots, /static_weekly_v7_fill_vacant_roster_slot/i);
assert.match(vacantRosterSlots, /shift_start<lunch_start and lunch_end<shift_end/i);
assert.match(initialDraftRosterHydration, /static_weekly_v3_read_authority_source\(\s*p_source_id uuid,\s*p_service_date date\s*\)/i);
assert.match(initialDraftRosterHydration, /static_weekly_v4_hydrate_compiler_source/i);
assert.doesNotMatch(initialDraftRosterHydration, /grant execute on function public\.static_weekly_v3_read_authority_source\(uuid,date\) to (?:public|anon|authenticated|service_role|static_weekly_release_operator|custodial_application_reader)/i);
assert.match(registeredSourceDatedStatus, /static_weekly_v5_registered_source_identity\(p_source jsonb\)/i);
assert.match(registeredSourceDatedStatus, /item-'status'/i);
assert.doesNotMatch(registeredSourceDatedStatus, /-'vacancyCapableSlotIds'/i);
assert.match(disasterRecoveryMutationFence, /create event trigger custodial_dr_guard_application_ddl/i);
assert.match(disasterRecoveryMutationFence, /custodial_heartbeat_application_mutation_lease/i);
assert.match(applicationReaderFeedbackRuntime, /create policy custodial_application_reader_system_feedback_runtime/i);
assert.match(applicationReaderFeedbackRuntime, /system_feedback_legacy_image_backups/i);
assert.match(outlookEventSyncAuthority, /create table if not exists public\.events_app_outlook_sync/i);
assert.match(outlookEventSyncAuthority, /grant delete, insert, maintain, references, select, trigger, truncate, update[\s\S]*to service_role/i);
assert.match(outlookEventSyncAuthority, /revoke all privileges on table public\.events_app_outlook_sync[\s\S]*from public, anon, authenticated, service_role, custodial_application_reader,[\s\S]*postgres, supabase_admin/i);
assert.doesNotMatch(outlookEventSyncAuthority, /grant\s+[^;]+\s+to\s+(?:anon|authenticated|custodial_application_reader)\b/i);
assert.equal(releaseEvidence.compatibility_window.accepted_engine.scan, "scan.v2");
assert.equal(releaseEvidence.compatibility_window.required_engine.scan, "scan.v4.snapshot-bound-authority");
// The generated path inventory is lexical. Only the capture defines replay order.
assert.deepEqual(releaseEvidence.migrations,exactMigrationFiles.map(name=>({name})));
assert.equal(exactUnappliedReleaseMigrations.at(-1),exactPendingReleaseMigrations.at(-1));
assert.match(applicationReaderReleaseRecovery, /application_reader_identity_projection_bounded/i);
assert.match(applicationReaderReleaseRecovery, /custodial_application_reader_device_identity/i);
assert.match(applicationReaderReleaseRecovery, /' grant '\|\|g\.privilege_type\|\|' \('\|\|quote_ident\(a\.attname\)/i);
assert.match(applicationReaderReleaseRecovery, /\('devices','device_id'\)/i);
const correctedAuthorityHealth = applicationReaderReleaseRecovery.match(
  /create or replace function public\.custodial_backend_authority_health\(p_backend_execution_secret text\)[\s\S]*?\$function\$;/i,
)?.[0] || "";
assert.match(correctedAuthorityHealth, /application_reader_identity_projection_bounded/i);
assert.doesNotMatch(correctedAuthorityHealth, /authority_column_grants_absent/i);
assert.match(staticWeeklyRegisteredRosterBootstrap, /static_weekly_v6_initialize_registered_roster/i);
assert.match(staticWeeklyRegisteredRosterBootstrap, /static_weekly_v3_assert_release_operator/i);
assert.match(staticWeeklyRegisteredRosterBootstrap, /grant execute on function public\.static_weekly_v6_initialize_registered_roster\(uuid,uuid,text\)\s+to static_weekly_release_operator/i);
assert.doesNotMatch(staticWeeklyRegisteredRosterBootstrap, /grant execute on function public\.static_weekly_v6_initialize_registered_roster\(uuid,uuid,text\) to (?:public|anon|authenticated|service_role|static_weekly_control_plane)/i);
assert.match(runtimeReadAndScanAlertAuthority, /grant execute on function public\.get_setting_int\(text, integer\)[\s\S]*to custodial_application_reader/i);
assert.match(runtimeReadAndScanAlertAuthority, /msg_get_or_create_memphis_thread\(p_msg_user_id\)/i);
assert.doesNotMatch(runtimeReadAndScanAlertAuthority.match(/create or replace function public\.sch_get_or_create_scan_alert_thread[\s\S]*?\$function\$;/i)?.[0] || "", /insert into public\.msg_threads/i);
assert.match(coverAllSecondAbsencePolicy, /app_apply_coverall_assignment_policy_v2/i);
assert.match(coverAllSecondAbsencePolicy, /preserves the first recorded absence for internal redistribution/i);
assert.match(coverAllSecondAbsencePolicy, /coverall_capacity_employee_id/i);
assert.match(coverAllSecondAbsencePolicy, /revoke all on function public\.app_apply_coverall_assignment_policy_v2\(jsonb\) from public\s*,\s*anon\s*,\s*authenticated/i);
assert.match(managedSchemaUsage, /grant usage on schema public[\s\S]*anon[\s\S]*authenticated[\s\S]*service_role[\s\S]*static_weekly_control_plane[\s\S]*static_weekly_release_operator/i);
assert.doesNotMatch(managedSchemaUsage, /grant usage on schema public[\s\S]*\bto public\b/i);
assert.match(releaseEvidence.compatibility_window.release_phone_transport_and_offline_activation_phase, /native-vault \/scan-api\/rpc/);
assert.match(releaseEvidence.compatibility_window.u4_ops_closure_phase,
  /wire timestamps.*activation boundaries.*UUID completion.*two-phase employee notification dispatch ledgers.*durable manager dispatch preparation.*outcome-unknown restart recovery.*notification recovery authority.*terminal notification retries.*authority set/);
assert.match(releaseEvidence.compatibility_window.atomic_day_change_reconciliation_phase, /existing complete child\/projection receipt chain.*before mutable Weekly Schedule authority/i);
assert.match(releaseEvidence.compatibility_window.managed_schema_authority_normalization_phase, /broad future-object defaults.*managed postgres\/supabase_admin deployment authority/i);
assert.match(releaseEvidence.compatibility_window.runtime_read_and_scan_alert_authority_phase, /restricted reader.*canonical Memphis conversation/i);
assert.match(releaseEvidence.compatibility_window.coverall_second_absence_policy_phase, /first absence.*internal.*second.*later absence.*distinct registered CoverAll capacity/i);
assert.match(releaseEvidence.compatibility_window.static_weekly_writer_and_device_secret_closure_phase,
  /removes the retired minute-driven 09:45 schedule writer.*manager-approved schedule or absence publication.*blocks canary resume.*manager-code recovery/i);
assert.match(releaseEvidence.compatibility_window.application_reader_runtime_recovery_phase,
  /restores restricted Messenger reads.*restores restricted Employee Events reads.*without granting browser roles/i);
assert.match(releaseEvidence.compatibility_window.static_weekly_vacancy_and_lunch_phase,
  /first-class empty schedule positions.*valid lunch inside its shift.*without synthetic identity.*static-weekly control plane/i);
assert.match(releaseEvidence.compatibility_window.disaster_recovery_foundation_phase,
  /fences application mutations.*quiescent restore lease.*restores scheduler state.*bounded feedback reader projection.*without exposing legacy images.*Outlook event-sync audit ledger.*without rewriting its rows.*browser authority/i);
assert.match(releaseEvidence.compatibility_window.native_start_operational_truth_phase,
  /attested native NFC Start.*manager.*scan.*GPS.*rollback.*health.*admission truth.*without fabricating a sessions row.*stale projected work.*terminal cancelled evidence.*function, view, grant, and index/i);
assert.match(dayChangeReconciliation, /static_weekly_v4_begin_day_changes/);
assert.equal(releaseEvidence.artifact, "integrated-backend-authority-release-evidence.v2");
assert.equal(releaseEvidence.release_id, "release-2026.07.19.custodial-v3.12");
assert.match(releaseAlignment.frontend_commit_sha || '', /^[0-9a-f]{40}$/);
assert.equal(releaseEvidence.frontend_commit_sha, releaseAlignment.frontend_commit_sha);
assert.equal(releaseEvidence.frontend_commit_state, "final_pair_bound");
assert.equal(releaseEvidence.schema_fingerprint, canonicalFingerprint);
assert.equal(releaseEvidence.cutover.source_identity.kind, "external_signed_release_attestation");
assert.equal(releaseEvidence.cutover.source_identity.generated_evidence_excluded_from_content_identity, true);
assert.equal(Object.hasOwn(releaseInput.cutover.source_identity, "authority_content_paths"), false, "manual authority inventory is forbidden");
assert.equal(releaseInput.cutover.source_identity.authority_inventory.source, "all-tracked-paths-in-external-expected-tree");
assert.deepEqual(releaseInput.cutover.source_identity.authority_inventory.exclude, ["release/integrated-backend-authority-evidence.json"]);
assert.equal(releaseEvidence.authority_content_identity.source, "complete_tracked_git_tree_from_external_signed_release_attestation");
assert.equal(releaseEvidence.authority_content_identity.generated_evidence_excluded_path, "release/integrated-backend-authority-evidence.json");
assert.ok(Array.isArray(releaseEvidence.authority_content_identity.expected_tree_inventory));
assert.ok(releaseEvidence.authority_content_identity.expected_tree_inventory.some(({ path }) => path === "src/index.js"));
assert.ok(releaseEvidence.authority_content_identity.expected_tree_inventory.some(({ path }) => path === "scripts/integrated-backend-authority-suite-order-tests.mjs"));
assert.equal(releaseEvidence.authority_content_identity.expected_tree_inventory.some(({ path }) => path === "release/integrated-backend-authority-evidence.json"), false);
assert.equal(releaseEvidence.authority_content_identity.authority_path_count, releaseEvidence.authority_content_identity.expected_tree_inventory.length);
assert.equal(releaseEvidence.authority_content_identity.migration_path_count, exactMigrationCount);
assert.equal(releaseEvidence.migrations.length, exactMigrationCount);
assert.equal(releaseEvidence.migrations.at(-1).name, exactMigrationFiles.at(-1));
assert.match(releaseEvidence.compatibility_window.credential_replacement_lineage_phase,
  /append-only same-device predecessor-to-successor transport lineage.*original actor, device, credential, or work evidence/i);
assert.equal(Object.hasOwn(releaseEvidence.authority_content_identity, "value"), false, "generated evidence must not self-assert a worktree-derived content hash");

if (!currentProductionProfile) {
const observedCatalog = JSON.parse(readFileSync("release/production-schema-observation-20260922.json", "utf8"));
assert.equal(observedCatalog.project_ref, productionMigrationState.project_ref);
assert.equal(observedCatalog.ledger_head, productionMigrationState.observed_production.ledger_head);
assert.equal(observedCatalog.ledger_count, productionMigrationState.observed_production.production_ledger_count);
assert.equal(observedCatalog.canonical_catalog_fingerprint, productionMigrationState.observed_production.catalog_privilege_fingerprint);
assert.equal(Object.keys(observedCatalog.catalog_arrays).length, 23);
assert.deepEqual(Object.keys(observedCatalog.catalog_arrays).sort(), Object.keys(canonicalCatalog).sort());
for (const [section, proof] of Object.entries(observedCatalog.catalog_arrays)) {
  assert.match(proof.actual, /^[0-9a-f]{64}$/);
  assert.equal(proof.actual, proof.expected, `source catalog section differs: ${section}`);
  assert.equal(proof.equal, true);
}
assert.deepEqual(observedCatalog.catalog_counts, productionMigrationState.observed_production.catalog_counts);
assert.equal(observedCatalog.unsupported_foreign_tables, 0);
assert.equal(observedCatalog.unsupported_composite_types, 0);
assert.equal(productionMigrationState.previous_observation.production_ledger_count, 226);
assert.equal(productionMigrationState.previous_observation.ledger_head, "20260916010000");

} else {
  // The Sep22 observation remains immutable historical evidence. The current
  // production source is the signed archive/capture bound by the closed profile.
  const source = productionMigrationState.observed_production;
  assert.equal(source.catalog_privilege_fingerprint,currentProductionProfile.source_fingerprint);
  assert.equal(source.catalog_capture_provenance.source_catalog.sha256,currentProductionProfile.source_catalog_sha256);
  assert.equal(source.catalog_capture_provenance.source_ledger.sha256,currentProductionProfile.source_ledger_sha256);
  assert.equal(source.production_ledger_count,currentProductionProfile.capture.source_ledger_count);
  assert.equal(source.source_authority_migration_count,currentReplayPlan.baseCount);
  assert.equal(productionMigrationState.target.normal_source_capture.report.sha256,currentProductionProfile.capture.report_sha256);
  assert.equal(productionMigrationState.target.normal_source_capture.report.bytes,currentProductionProfile.capture.report_bytes);
}

console.log("INTEGRATED_BACKEND_AUTHORITY_CONTRACT_PASS");
