import {createManualEventsRouter} from './manual-events-router.js';
import {makeCityWorkOrderReader} from './city-work-orders.js';
import { makeEmployeeFeedbackOriginalReceiptReader } from './employee-feedback-original-receipt.js';
import { listSharedEvents } from "./events-api.js";
import { makeSharedManagerEventsHandler, retiredEventIntake } from "./shared-events-feed.js";
import { makeOperationsBoardHandler } from "./operations-board.js";
import { installPublicDashboardDetails } from "./public-dashboard-details.js";
import { readOperationsMailLedger } from "./operations-mail-ledger.js";
import { installBoundManagerHeldReviewRoute } from "./manager-held-event-review-reader.js";
import { installManagerHeldEventCorrectionRoutes } from "./manager-held-event-correction-route.js";
import "dotenv/config";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "crypto";
import express from "express";
import { currentWeekScheduleReadinessSql, inspectionCallerReadinessSql, insightsDependencyReadinessSql, releasePostgrestReady } from "./current429-rpc-readiness.js";
import { setAllowedCorsOrigin, requireHealthDiagnostics, healthResponse, releaseMonitorAuthority, isReleaseMonitorRequest } from "./security-http-boundaries.js";
import { createGeneralJsonMiddleware, createGeneralUrlencodedMiddleware } from "./request-json-parser.js";
import { parse as parseAttendanceDocument } from "parse5";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { createClient } from "@supabase/supabase-js";
import {
  EVENTS_CONTRACT_VERSION,
  createEventMaintenanceController,
  createEventsEmployeeRouter,
  createEventsPublicRouter,
  createMessagingRouter,
  createScheduleRouter,
} from "./routes/index.js";
import { APP_VERSION, RELEASE_ID } from "./app-version.js";
import { assertConfiguredReleaseIdentity, buildReleaseManifest, hasVerifiedCurrent429Deployment, releaseAttestationRequired } from "./release-manifest.js";
import { observeProductionSchemaIdentity } from "./production-schema-identity.js";
import { assertOpsManagerSessionSecret, authenticateOpsAccessRequest, authenticatePresentedOpsAccessRequest, createSupabaseTrustedDeviceStore, installSharedAuthRoutes, makeOpsAccessMiddleware, configureCustodialLeadershipVerifier } from "./auth/shared-access-auth.js";
import { assertServerAssignedActor, authenticatedManagerActor } from "./manager-authority.js";
import { installOwnerAccessRoutes } from "./owner-access-api.js";
import { authoritativeFeedbackPayload, makeFeedbackSubmitAuthority } from "./feedback-authority.js";
import { attachFeedbackDelivery, employeeFeedbackReceipt } from "./feedback-delivery-status.js";
import { feedbackTriageHandler } from "./feedback-triage.js";
import { feedbackTriageStatusHandler } from "./feedback-triage-status.js";
import { makeFeedbackPrivateReader, feedbackManagerPageRedirect } from "./feedback-private-reader.js";
import { makeCompletionEvidenceReader } from "./completion-taxonomy-manager.js";
import { hasCanonicalCompletionSelection } from "./completion-selection-read-boundary.js";
import { makeManagerNotificationHistoryHandler } from "./manager-notification-history.js";
import { installGpsMapContextRoute } from "./gps-map-context-route.js";
import { offsiteDuringCleaning } from "./work-session-offsite.js";
import { installAssignedPhoneLocationRoutes } from "./assigned-phone-location.js";
import { createPlacesAdminRouter } from "./places-api.js";
import { isMcpReadOnlyNoAuthEnabled, makeMcpConnectorMiddleware } from "./auth/mcp-connector-auth.js";
import {
  buildMcpBearerChallenge,
  createSelfContainedMcpOAuthService,
} from "./auth/mcp-self-contained-oauth.js";
import {
  getDeviceCredentialSecretReadiness,
  createSupabaseDeviceCredentialStore,
  installDeviceCredentialRoutes,
  configureCustodialLeadershipSecurityBridge,
  createDeviceCoverageFetch,
  makeDeviceCredentialMiddleware,
  authenticateDeviceCredentialRequest,
  prepareVerifiedNativeOfflineWorkArguments,
  verifyNativeDeviceRequestAttestation,
} from "./auth/device-credential-auth.js";
import { runReadOnlySql as runSupabaseReadOnlySql, runReadOnlySnapshot, withReadOnlySnapshot } from "./supabase/read.js";
import { readOriginalScanCompletion, SCAN_COMPLETION_READBACK_PATH } from './scan-completion-readback.js';
import { installRetainedNativeEvidenceRoute } from "./native-retained-wire-intake.js";
import { installNativePrivateCustodyExchangeRoute, installNativePrivateCustodyCurrentQueryRoute, installSameOriginalRecoveryTargetRoute } from "./native-private-custody-http-route.js";
import { createPrivateCustodyFixedReadOnlySql } from "./native-private-custody-exchange.js";
import { installSameOriginalRecoveryManagerComposition } from "./same-original-recovery-manager-composition.js";
import { installOriginalInventorySeparationManagerComposition } from "./original-inventory-separation-manager-composition.js";
import { installSameOriginalRecoveryNativeChallengeComposition } from "./same-original-recovery-native-challenge-composition.js";
import { createGeminiConsoleRouter } from "./gemini-console-api.js";
import { createGeminiControlledRepairWorker } from "./gemini-controlled-worker.js";
import { createMcpServer as createCanonicalMcpServer } from "./mcp/create-mcp-server.js";
import { getToolManifest } from "./mcp/tool-manifest.js";
import { validateRuntimeEnv } from "./config/env.js";
import { authorityHttpFailure, deferJsonParserErrors, malformedScanAuthorityOutcome, rpcFailure, scanRpcHttpOutcome, sqlStateHttpStatus } from "./offline-authority-http.js";
import { installLeadershipHttpRoutes } from "./leadership-bootstrap.js";
import {installCustodialRecordRoutes} from './custodial-record-operations.mjs';
import {createCustodialLeadershipRecordBridge} from './auth/custodial-leadership-record-operation.mjs';
import { installManagerInspectionRoutes } from './manager-inspection-routes.mjs';
import { createInspectionFeedbackHandler, INSPECTION_FEEDBACK_JOB } from './manager-inspection-feedback.js';
import {createCustodialLeadershipMessagingBridge} from './auth/custodial-leadership-messaging.mjs';
import {createCustodialLeadershipApiProxy,createCustodialLeadershipRemoteVerifier,createCustodialLeadershipSecurityBridge,createCustodialLeadershipGeminiBridge,createCustodialLeadershipTicketBridge} from "./auth/custodial-leadership-runtime.js";
import { installCustodialEmployeeAdminRoutes } from "./custodial-employee-admin.js";
import { installManagerNotificationRoutes } from "./manager-notifications.js";
import { installEmployeeNotificationRoutes } from "./employee-notifications.js";
import { installNativeProviderRoutes } from "./native-provider-api.js";
import { installOperationalAnalyticsRoutes } from "./operational-analytics-api.js";
import { normalizeAttendanceRecord, toNullableNonNegativeInteger, canonicalAttendanceTimestamp, isCurrentAttendanceTimestamp, parseAttendanceDisplayInteger } from "./attendance-state.js";
import { makeVisitorAttendanceCollectorHandler } from "./visitor-attendance-collector.js";
import { normalizeCanonicalScanEvidence } from "./scan-evidence.js";
import { buildReleaseCanaryTransportProbeCall } from "./native-phone-transport.js";
import { makeRestoreMutationGate, withApplicationMutationLease } from "./restore-mutation-gate.js";
import { runCanonicalScanRpc } from "./scan-authority-cutover.js";
import {
  guestFeatureState,
  normalizeFeedbackInput,
  normalizeGuestReportInput,
  signExpiringFeedbackToken,
  verifyExpiringFeedbackToken,
} from "./public-submission-controls.js";

assertOpsManagerSessionSecret(process.env);
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if (String(req.headers["x-forwarded-proto"] || req.protocol || "").toLowerCase() === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});
// The scan authority route owns a bounded parser that exposes valid function
// identity to authentication while deferring malformed-input handling until an
// authenticated device can durably quarantine it.
app.use(createGeneralJsonMiddleware());
app.use(createGeneralUrlencodedMiddleware());
const selfContainedMcpOAuth = createSelfContainedMcpOAuthService();
const mcpReadOnlyNoAuthEnabled = isMcpReadOnlyNoAuthEnabled(process.env);
app.use(selfContainedMcpOAuth.router);


const supabaseAdmin =
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;
// Same existing database authority, with strict exact-count response syntax
// for the read-only roster coverage queries only. No policy activation or
// new credential/role/source fallback is introduced by this client.
const deviceCoverageClient =
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { fetch: createDeviceCoverageFetch() },
      })
    : null;
const restoreGateRequired = process.env.NODE_ENV === "production"
  || /^(1|true|yes)$/i.test(String(process.env.CUSTODIAL_RESTORE_GATE_REQUIRED || ""));
app.use(makeRestoreMutationGate({ supabase: supabaseAdmin, required: restoreGateRequired, serviceName: "memphis-zoo-backend" }));
const BACKEND_COMMIT_SHA = String(
  process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || process.env.SOURCE_VERSION || "unknown"
).trim() || "unknown";
const geminiControlledRepairWorker = createGeminiControlledRepairWorker({
  supabase: supabaseAdmin,
  releaseId: RELEASE_ID,
  backendCommit: BACKEND_COMMIT_SHA,
});
const opsTrustedDeviceStore = createSupabaseTrustedDeviceStore(supabaseAdmin);

const SCAN_RPC_ALLOWLIST = new Set([
  "tool_get_system_settings",
  "tool_list_active_employees",
  "tool_get_location_scan_state",
  "tool_get_offline_scan_authority_snapshot",
  "tool_start_offline_occurrence",
  "tool_finish_session",
  "tool_complete_session",
  "tool_ping_device",
  "tool_commit_cleaning_workflow",
  "tool_report_device_sync_status",
  "tool_report_device_sync_status_v2",
  "tool_get_device_rollback_readiness",
  "tool_evaluate_location_proximity",
  "tool_evaluate_location_proximity_v2"
]);
const OFFLINE_RECOVERY_FUNCTIONS = new Set([
  "tool_start_offline_occurrence",
  "tool_commit_cleaning_workflow",
]);
const NATIVE_CUSTODIAL_ORIGINS = new Set([
  "https://localhost",
  "http://localhost",
  "capacitor://localhost",
  "ionic://localhost",
]);

const SCAN_CONTRACT_VERSION = "scan.v4.snapshot-bound-authority";
const DASHBOARD_CONTRACT_VERSION = "dashboard.v1";
const MESSAGING_CONTRACT_VERSION = "messaging.v5";
const SCHEDULE_CONTRACT_VERSION = "schedule.v2";
const COVERALL_ASSIGNMENTS_CONTRACT_VERSION = "coverall-assignments.v2.secure-links";
const OPERATIONAL_ANALYTICS_CONTRACT_VERSION = "operational-analytics.v1";
const GUEST_REPORTS_CONTRACT_VERSION = "guest-reports.v2.approval-gated";
const FEEDBACK_CONTRACT_VERSION = "feedback.v3.enrolled-authority";
const OPS_MANAGER_AUTH_CONTRACT_VERSION = "ops-manager-auth.v6.http-only-boundary";
const GEMINI_CONSOLE_CONTRACT_VERSION = "gemini-console.v2";
const CANARY_RESTROOM_CODE = "TETM";
const CANARY_EXHIBIT_CODE = "TETX";
const HEALTH_PROBE_DEVICE_ID = "canary-check";
const ATTENDANCE_SOURCE_URL = String(process.env.ND_MEMZOO_ATTENDANCE_URL || "https://nd.memzoo.org").trim();
const ATTENDANCE_TIMEOUT_MS = toSafeInt(process.env.ND_MEMZOO_ATTENDANCE_TIMEOUT_MS, 8000);
const ATTENDANCE_CACHE_MS = toSafeInt(process.env.ND_MEMZOO_ATTENDANCE_CACHE_MS, 60000);
const ATTENDANCE_STALE_AFTER_MS = toSafeInt(process.env.ND_MEMZOO_ATTENDANCE_STALE_AFTER_MS, 60 * 60 * 1000);
const ATTENDANCE_CF_CLEARANCE = String(process.env.ND_MEMZOO_CF_CLEARANCE || "").trim();
const FEEDBACK_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const FEEDBACK_IMAGE_BUCKET = String(process.env.FEEDBACK_IMAGE_BUCKET || "system-feedback-private").trim();
const FEEDBACK_REMINDER_SWEEP_MS = toSafeNonNegativeInt(process.env.FEEDBACK_REMINDER_SWEEP_MS, 60000);
const FEEDBACK_REMINDER_MAX_COUNT = toSafeInt(process.env.FEEDBACK_REMINDER_MAX_COUNT, 3);
const FEEDBACK_LINK_TTL_MS = toSafeInt(process.env.FEEDBACK_LINK_TTL_MS, 7 * 24 * 60 * 60 * 1000);
const GUEST_FEATURE = guestFeatureState(process.env);
const OPERATIONAL_NOTIFICATION_WORKER_ID = `render-${process.pid}-${randomUUID()}`;
const OPERATIONAL_NOTIFICATION_SWEEP_MS = toSafeNonNegativeInt(process.env.OPERATIONAL_NOTIFICATION_SWEEP_MS, 15_000);
let attendanceCache = { data: null, fetched_at_ms: 0 };
let feedbackReminderSweepInFlight = false;
let feedbackSchemaEnsured = false;
let feedbackSchemaEnsurePromise = null;
let operationalNotificationWorkerInFlight = false;
let shutdownStarted = false;
const ownedSweeps = new Set();
const operationalNotificationJobHandlers = new Map();

function registerOperationalNotificationJobHandler(jobType, handler) {
  const normalizedType = String(jobType || "").trim();
  if (!normalizedType || typeof handler !== "function") throw new Error("A durable operational job handler is required.");
  operationalNotificationJobHandlers.set(normalizedType, handler);
}

function requireGuestIssuesApproved(req, res, next) {
  if (!GUEST_FEATURE.enabled) {
    res.status(503).json({
      ok: false,
      error: "Guest cleanliness reporting is awaiting Memphis Zoo approval.",
      code: "guest_feature_not_approved",
      feature: GUEST_FEATURE,
    });
    return;
  }
  next();
}

function requireGuestMarketingReviewAuth(req, res, next) {
  if (!GUEST_FEATURE.enabled) return requireGuestIssuesApproved(req, res, next);
  const configured = String(process.env.GUEST_MARKETING_REVIEW_SECRET || "").trim();
  if (!configured) {
    res.status(503).json({ ok: false, error: "The Memphis Zoo Marketing review integration is not configured.", code: "marketing_review_not_configured" });
    return;
  }
  const supplied = String(req.get("x-guest-marketing-review-secret") || "").trim();
  if (!supplied || !safeStringEqual(supplied, configured)) {
    res.status(401).json({ ok: false, error: "Unauthorized" });
    return;
  }
  req.guestMarketingReview = { actor: "marketing_review_integration" };
  next();
}

const custodialLeadershipVerifier=createCustodialLeadershipRemoteVerifier({env:process.env});
configureCustodialLeadershipVerifier(custodialLeadershipVerifier);
configureCustodialLeadershipSecurityBridge(createCustodialLeadershipSecurityBridge({env:process.env,verify:custodialLeadershipVerifier}));
const requireOpsManagerAuth = makeOpsAccessMiddleware({ trustedDeviceStore: opsTrustedDeviceStore });
const requireOpsManagerWrite = makeOpsAccessMiddleware({ requireWrite: true, trustedDeviceStore: opsTrustedDeviceStore });
// When both existing operator credentials are configured, Streamable HTTP uses
// standards-oriented mixed authentication: initialize/tools-list and safe
// diagnostics are anonymous, while each protected tool enforces OAuth scopes.
// The static connector token and legacy SSE lanes remain available.
const requireMcpAuth = selfContainedMcpOAuth.enabled
  ? selfContainedMcpOAuth.middleware
  : makeMcpConnectorMiddleware();
const requireLegacyMcpAuth = makeMcpConnectorMiddleware({
  allowFullNoAuth: false,
  allowReadOnlyNoAuth: false,
});
const requireEmployeeDeviceCredential = makeDeviceCredentialMiddleware({
  supabase: supabaseAdmin,
  runReadOnlySql,
  requireEnrolledCredential: true,
});
// Events reads must not confirm, repair, touch, audit or consume recovery authority.
const requireEmployeeEventsDeviceCredential = makeDeviceCredentialMiddleware({
  supabase: supabaseAdmin,
  runReadOnlySql,
  requireEnrolledCredential: true,
  readOnlyValidation: true,
});
const requireFeedbackSubmitAuthority = makeFeedbackSubmitAuthority({
  requireEmployeeDeviceCredential,
  requireOpsManagerWrite,
  authenticatePresentedOpsAccessRequest,
});

function requireDeviceOrOpsAccess(req, res, next) {
  const ops = authenticateOpsAccessRequest(req);
  if (ops.ok) {
    requireOpsManagerAuth(req, res, () => {
      req.memphisDevice = null;
      next();
    });
    return;
  }
  if (ops.presented) {
    res.status(ops.status || 401).json({ ok: false, error: ops.error || "Unauthorized" });
    return;
  }
  requireEmployeeDeviceCredential(req, res, next);
}

function requireScanRpcAuthorization(req, res, next) {
  const fn = String(req.body?.fn || "").trim();
  if (req.memphisDeviceAuth?.offline_recovery_only === true && !OFFLINE_RECOVERY_FUNCTIONS.has(fn)) {
    res.status(403).json({ ok: false, error: "A revoked or stale device credential may activate or submit only work bound to its frozen offline snapshot." });
    return;
  }
  if (req.memphisAuth?.read_only && !SCAN_READ_FUNCTIONS.has(fn)) {
    res.status(403).json({ ok: false, error: "Read-only Ops Manager access cannot run scan mutations." });
    return;
  }
  next();
}

// Durable public-ingest limiter. Raw IP addresses are never persisted.
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 10;

function publicSubmissionRateLimit(scope) {
  return async (req, res, next) => {
    try {
      const ip = String(req.ip || req.socket?.remoteAddress || "unknown").trim();
      const bucketKey = createHmac("sha256", getFeedbackLinkSecret()).update(`${scope}:${ip}`).digest("hex");
      await runOperationalCommand("public_rate_limit", { bucket_key: bucketKey, scope });
      const rows = await runReadOnlySql(
        `select public.app_get_public_rate_limit_count(${sqlLiteral(bucketKey)},${sqlLiteral(scope)}) as request_count`
      );
      const count = Number(rows?.[0]?.request_count);
      if (!Number.isFinite(count) || count > RATE_LIMIT_MAX) {
        res.setHeader("Retry-After", "60");
        res.status(429).json({ ok: false, error: "Rate limit exceeded. Try again in a minute." });
        return;
      }
      next();
    } catch (error) {
      console.error(`${scope} submission rate limit failed:`, error?.message || error);
      res.status(503).json({ ok: false, error: "Submission protection is temporarily unavailable." });
    }
  };
}

// Purge stale rate limit buckets periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of scanRateLimitBuckets) {
    if (now - bucket.windowStart > RATE_LIMIT_WINDOW_MS * 2) {
      scanRateLimitBuckets.delete(key);
    }
  }
}, RATE_LIMIT_WINDOW_MS).unref?.();

const SCAN_READ_LIMIT_PER_MINUTE = toSafeInt(process.env.SCAN_READ_LIMIT_PER_MINUTE, 120);
const SCAN_WRITE_LIMIT_PER_MINUTE = toSafeInt(process.env.SCAN_WRITE_LIMIT_PER_MINUTE, 30);
const SCAN_SHARED_IP_EMERGENCY_LIMIT_PER_MINUTE = toSafeInt(process.env.SCAN_SHARED_IP_EMERGENCY_LIMIT_PER_MINUTE, 1000);
const scanRateLimitBuckets = new Map();

const SCAN_READ_FUNCTIONS = new Set([
  "tool_get_system_settings",
  "tool_list_active_employees",
  "tool_get_location_scan_state",
  "tool_get_offline_scan_authority_snapshot",
]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || req.ip || req.socket?.remoteAddress || "unknown")
    .split(",")[0]
    .trim();
}

function consumeRateLimitBucket({ key, limit, now = Date.now() }) {
  const normalizedLimit = Math.max(1, Number(limit) || 1);
  let bucket = scanRateLimitBuckets.get(key);
  if (!bucket || now - bucket.windowStart >= RATE_LIMIT_WINDOW_MS) {
    bucket = { windowStart: now, count: 0 };
    scanRateLimitBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return {
    allowed: bucket.count <= normalizedLimit,
    count: bucket.count,
    limit: normalizedLimit,
    retryAfterSeconds: Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - bucket.windowStart)) / 1000)),
  };
}

function canonicalizeScanArguments(fn, args, device) {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw Object.assign(new Error("Scan RPC args must be a JSON object."), { status: 422, code: "22023" });
  }
  const canonicalArgs = { ...args };
  const canonicalDeviceId = String(device?.canonical_device_id || device?.device_id || "").trim();
  if (canonicalDeviceId) {
    if ("p_device_id" in canonicalArgs || [
      "tool_get_location_scan_state",
      "tool_get_offline_scan_authority_snapshot",
      "tool_start_offline_occurrence",
      "tool_finish_session",
      "tool_complete_session",
      "tool_ping_device",
      "tool_commit_cleaning_workflow",
    ].includes(fn)) canonicalArgs.p_device_id = canonicalDeviceId;
    if ("p_device_identifier" in canonicalArgs || [
      "tool_report_device_sync_status",
      "tool_report_device_sync_status_v2",
      "tool_get_device_rollback_readiness",
      "tool_evaluate_location_proximity",
      "tool_evaluate_location_proximity_v2",
    ].includes(fn)) canonicalArgs.p_device_identifier = canonicalDeviceId;
  }

  const assignedEmployeeName = String(device?.assigned_employee_name || "").trim();
  if (assignedEmployeeName && fn === "tool_complete_session") canonicalArgs.p_submitted_by_employee_name = assignedEmployeeName;
  return canonicalArgs;
}

function concreteGpsCaptureTime(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(text);
  if (!parts) return null;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const hour = Number(parts[4]);
  const minute = Number(parts[5]);
  const second = Number(parts[6]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > monthDays[month - 1]
      || hour > 23 || minute > 59 || second > 59) return null;
  if (parts[8] !== "Z") {
    const zoneHour = Number(parts[8].slice(1, 3));
    const zoneMinute = Number(parts[8].slice(4, 6));
    if (zoneHour > 14 || zoneMinute > 59 || (zoneHour === 14 && zoneMinute !== 0)) return null;
  }
  return Number.isFinite(Date.parse(text)) ? text : null;
}

function prepareScanRpcCall(fn, args) {
  const normalizedFn = String(fn || "").trim();
  const nextArgs = { ...args };
  if (normalizedFn === "tool_evaluate_location_proximity_v2") {
    // PostgreSQL accepts relative literals such as "now" as timestamptz.
    // Such text is not a phone capture time. Settle it as unavailable instead
    // of allowing the database cast to manufacture fresh GPS authority.
    nextArgs.p_observed_at = concreteGpsCaptureTime(nextArgs.p_observed_at);
  }
  if (normalizedFn === "tool_start_offline_occurrence") {
    const clientSessionId = String(nextArgs.p_client_session_id || nextArgs.client_session_id || "").trim();
    const clientStartedAt = String(nextArgs.p_client_started_at || nextArgs.started_at || "").trim();
    if (!clientSessionId || !clientStartedAt) {
      const error = new Error("p_client_session_id and p_client_started_at are required to activate an offline occurrence.");
      error.status = 422;
      throw error;
    }
    nextArgs.p_client_session_id = clientSessionId;
    nextArgs.p_client_started_at = clientStartedAt;
    const snapshotId = String(nextArgs.p_snapshot_id || nextArgs.snapshot_id || "").trim().toLowerCase();
    const snapshotEmployeeId = String(nextArgs.p_snapshot_employee_id || nextArgs.snapshot_employee_id || nextArgs.employee_id || "").trim().toLowerCase();
    const snapshotEpoch = Number(nextArgs.p_snapshot_assignment_epoch ?? nextArgs.snapshot_assignment_epoch ?? nextArgs.assignment_epoch);
    const nativeScanEntryId = String(nextArgs.p_native_scan_entry_id || "").trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(snapshotId) || !/^[0-9a-f-]{36}$/.test(snapshotEmployeeId)
        || !Number.isInteger(snapshotEpoch) || snapshotEpoch < 1
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(nativeScanEntryId)) {
      throw Object.assign(new Error("p_snapshot_id, p_snapshot_employee_id, and p_snapshot_assignment_epoch from the issued offline snapshot are required."), { status: 422, code: "22023" });
    }
    nextArgs.p_snapshot_id = snapshotId;
    nextArgs.p_snapshot_employee_id = snapshotEmployeeId;
    nextArgs.p_snapshot_assignment_epoch = snapshotEpoch;
    nextArgs.p_native_scan_entry_id = nativeScanEntryId;
  }
  if (normalizedFn === "tool_complete_session") {
    const sessionIdentifier = String(nextArgs.p_session_uuid || nextArgs.p_client_session_id || "").trim();
    const completionId = String(nextArgs.p_client_completion_id || nextArgs.p_operation_id || "").trim();
    if (!sessionIdentifier) {
      const error = new Error("Exact p_session_uuid or p_client_session_id is required for completion.");
      error.status = 422;
      throw error;
    }
    if (!UUID_PATTERN.test(completionId)) {
      const error = new Error("p_client_completion_id must be a UUID for idempotent completion.");
      error.status = 422;
      throw error;
    }
    return {
      fn: normalizedFn,
      args: {
        p_session_uuid: sessionIdentifier,
        p_response_json: nextArgs.p_response_json,
        p_submitted_by_employee_name: nextArgs.p_submitted_by_employee_name || null,
        p_device_id: nextArgs.p_device_id || null,
        p_client_completion_id: completionId,
      },
    };
  }
  if (normalizedFn === "tool_finish_session") {
    const sessionIdentifier = String(nextArgs.p_session_uuid || nextArgs.p_client_session_id || "").trim();
    const finishOperationId = String(nextArgs.p_finish_operation_id || nextArgs.p_operation_id || "").trim();
    const clientEndedAt = String(nextArgs.p_client_ended_at || "").trim();
    if (!UUID_PATTERN.test(sessionIdentifier) || !UUID_PATTERN.test(finishOperationId)) {
      throw Object.assign(new Error("Exact UUID session and finish operation identities are required for a historical finish."), { status: 422, code: "22023" });
    }
    if (clientEndedAt && !Number.isFinite(Date.parse(clientEndedAt))) {
      throw Object.assign(new Error("p_client_ended_at must be an ISO-8601 timestamp when supplied."), { status: 422, code: "22007" });
    }
    return {
      fn: "custodial_finish_historical_session_authoritative",
      args: {
        p_session_identifier: sessionIdentifier,
        p_device_id: nextArgs.p_device_id,
        p_finish_operation_id: finishOperationId,
        p_client_ended_at: clientEndedAt || null,
        p_backend_execution_secret: offlineAuthoritySecret(),
      },
    };
  }
  if (normalizedFn === "tool_commit_cleaning_workflow") {
    const clientSessionId = String(nextArgs.p_client_session_id || "").trim();
    const clientCompletionId = String(nextArgs.p_client_completion_id || "").trim();
    if (!clientSessionId || !UUID_PATTERN.test(clientCompletionId)) {
      const error = new Error("p_client_session_id is required and p_client_completion_id must be a UUID for idempotent completion.");
      error.status = 422;
      throw error;
    }
    if (!nextArgs.p_correlation_id) nextArgs.p_correlation_id = `scan-commit:${clientSessionId}:${clientCompletionId}`;
    if (!nextArgs.p_response_json || typeof nextArgs.p_response_json !== "object" || Array.isArray(nextArgs.p_response_json)) {
      throw Object.assign(new Error("p_response_json must be a JSON object."), { status: 422, code: "22023" });
    }
    nextArgs.p_scan_evidence = normalizeCanonicalScanEvidence(nextArgs.p_scan_evidence);
  }
  return { fn: normalizedFn, args: nextArgs };
}

function offlineAuthoritySecret() {
  const secret = String(process.env.CUSTODIAL_BACKEND_PROOF_SECRET || "").trim();
  if (secret.length < 32) {
    const error = new Error("Offline authority is unavailable until CUSTODIAL_BACKEND_PROOF_SECRET is configured.");
    error.status = 503;
    error.code = "offline_authority_not_configured";
    throw error;
  }
  return secret;
}

function nativeRouteProofSecret() {
  const secret = String(process.env.CUSTODIAL_NATIVE_ROUTE_PROOF_SECRET || "").trim();
  if (secret.length < 32 || secret === offlineAuthoritySecret()) {
    const error = new Error("Native route authority is unavailable until a distinct CUSTODIAL_NATIVE_ROUTE_PROOF_SECRET is configured.");
    error.status = 503;
    error.code = "native_route_authority_not_configured";
    throw error;
  }
  return secret;
}

function bindOfflineActorProof(fn, args, credential) {
  const normalizedFn = String(fn || "").trim();
  if (!["tool_commit_cleaning_workflow", "tool_complete_session", "tool_start_offline_occurrence", "tool_get_offline_scan_authority_snapshot"].includes(normalizedFn)) return { fn: normalizedFn, args };
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw Object.assign(new Error("Offline authority arguments must be a JSON object."), { status: 422, code: "22023" });
  }
  const nextArgs = { ...args };
  const secret = offlineAuthoritySecret();
  if (!credential?.credential_id) {
    const error = new Error("An authenticated device credential is required for offline authority.");
    error.status = 401;
    throw error;
  }
  if (normalizedFn === "tool_get_offline_scan_authority_snapshot") {
    return {
      fn: normalizedFn,
      args: {
        p_device_id: nextArgs.p_device_id,
        p_authenticated_credential_id: credential.credential_id,
        p_backend_execution_secret: secret,
      },
    };
  }
  if (normalizedFn === "tool_start_offline_occurrence") {
    nextArgs.p_authenticated_credential_id = credential.credential_id;
    // The native-vault HMAC binds the frozen snapshot credential separately
    // from the current transport credential. SQL accepts a difference only
    // through an explicit manager-enrollment successor lineage on this device.
    nextArgs.p_backend_execution_secret = secret;
    return { fn: normalizedFn, args: nextArgs };
  }
  if (normalizedFn === "tool_complete_session") {
    const authoritativeArgs = {
      p_session_uuid: nextArgs.p_session_uuid,
      p_response_json: nextArgs.p_response_json,
      p_device_id: nextArgs.p_device_id || null,
      p_client_completion_id: nextArgs.p_client_completion_id,
      p_authenticated_credential_id: credential.credential_id,
      p_backend_execution_secret: secret,
    };
    return {
      fn: "tool_complete_session_authoritative",
      args: authoritativeArgs,
    };
  }
  if (!nextArgs.p_response_json || typeof nextArgs.p_response_json !== "object" || Array.isArray(nextArgs.p_response_json)) {
    throw Object.assign(new Error("p_response_json must be a JSON object."), { status: 422, code: "22023" });
  }
  nextArgs.p_scan_evidence = normalizeCanonicalScanEvidence(nextArgs.p_scan_evidence);
  const response = { ...nextArgs.p_response_json };
  const requested = response.__custodial_offline_reconciliation_v1;
  if (!requested || typeof requested !== "object" || Array.isArray(requested)) {
    throw Object.assign(new Error("A canonical offline reconciliation control object is required."), { status: 422, code: "22023" });
  }
  const requestedControl = requested;
  delete response.__custodial_offline_reconciliation_v1;
  const authoritativeArgs = {
    p_client_session_id: nextArgs.p_client_session_id,
    p_client_completion_id: nextArgs.p_client_completion_id,
    p_device_id: nextArgs.p_device_id,
    p_location_code: nextArgs.p_location_code,
    p_client_started_at: String(nextArgs.p_client_started_at || ""),
    p_client_ended_at: String(nextArgs.p_client_ended_at || ""),
    p_response_json: response,
    p_scan_evidence: nextArgs.p_scan_evidence,
    p_correlation_id: nextArgs.p_correlation_id || null,
    p_context_id: String(requestedControl.context_id || ""),
    p_submission_proof: String(requestedControl.submission_proof || ""),
    p_authenticated_credential_id: credential.credential_id,
    p_native_finish_scan_entry_id: nextArgs.p_native_finish_scan_entry_id,
    p_native_completion_attestation_version: nextArgs.p_native_completion_attestation_version,
    p_native_completion_attestation: nextArgs.p_native_completion_attestation,
    p_native_route_proof_secret: nextArgs.p_native_route_proof_secret,
    p_backend_execution_secret: secret,
  };
  return {
    fn: "tool_commit_cleaning_workflow_authoritative",
    args: authoritativeArgs,
  };
}

async function executeScanRpcTransport(fn, args, device, credential, req) {
  const normalizedFn = String(fn || "").trim();
  if (!SCAN_RPC_ALLOWLIST.has(normalizedFn)) {
    throw Object.assign(new Error(`Function not allowed: ${normalizedFn}`), { status: 400, code: "scan_function_not_allowed" });
  }
  if (isNativeCustodialScanRequest(req)) {
    req.memphisNativeRequestAttestation = verifyNativeDeviceRequestAttestation(req);
  }
  const canonicalArgs = canonicalizeScanArguments(normalizedFn, args, device);
  const preparedBase = prepareScanRpcCall(normalizedFn, canonicalArgs);
  if (normalizedFn === "tool_start_offline_occurrence") {
    preparedBase.args = prepareVerifiedNativeOfflineWorkArguments(req, preparedBase.args, "start");
    preparedBase.args.p_native_route_proof_secret = nativeRouteProofSecret();
  } else if (normalizedFn === "tool_commit_cleaning_workflow") {
    preparedBase.args = prepareVerifiedNativeOfflineWorkArguments(req, preparedBase.args, "completion");
    preparedBase.args.p_native_route_proof_secret = nativeRouteProofSecret();
  }
  const proofBound = bindOfflineActorProof(preparedBase.fn, preparedBase.args, credential);
  const prepared = { ...preparedBase, ...proofBound };
  const data = await runCanonicalScanRpc(runRpc, prepared);
  return scanRpcHttpOutcome(normalizedFn, data);
}

async function collectBackendAuthorityHealth() {
  const [authorityHealth, deviceCredentialSecret] = await Promise.all([
    runRpc("custodial_backend_authority_health", {
      p_backend_execution_secret: offlineAuthoritySecret(),
    }),
    getDeviceCredentialSecretReadiness({ supabase: supabaseAdmin, env: process.env }),
  ]);
  const canaryDeviceId = configuredReleaseCanaryDeviceId();
  const scanTransportProbe = canaryDeviceId
    ? await runRpc("custodial_get_release_canary_transport_probe_health", {
        p_device_identifier: canaryDeviceId,
        p_backend_commit_sha: BACKEND_COMMIT_SHA,
        p_release_id: RELEASE_ID,
        p_backend_execution_secret: offlineAuthoritySecret(),
      })
    : { ready: true, configured: false, reason: "release_canary_not_required" };
  const scanTransportReady = scanTransportProbe?.ready === true;
  return {
    ...authorityHealth,
    ok: authorityHealth?.ok === true && scanTransportReady && deviceCredentialSecret.ready === true,
    device_credential_secret: deviceCredentialSecret,
    scan_rpc_transport: {
      ...scanTransportProbe,
      ready: scanTransportReady,
      probe_function: "tool_get_system_settings",
      path: "/scan-api/rpc",
    },
  };
}

function isNativeCustodialScanRequest(req) {
  const origin = String(req.headers?.origin || "").trim();
  const edition = String(req.headers?.["x-memphis-app-edition"] || "").trim().toLowerCase();
  return NATIVE_CUSTODIAL_ORIGINS.has(origin) && edition === "custodial";
}

async function recordReleaseCanaryTransportProbe(req, deviceIdentifier) {
  const call = buildReleaseCanaryTransportProbeCall({
    req,
    deviceIdentifier,
    backendCommitSha: BACKEND_COMMIT_SHA,
    releaseId: RELEASE_ID,
    nativeRouteProofSecret: nativeRouteProofSecret(),
  });
  return runRpc(call.fn, call.args);
}

const MAX_SCAN_RPC_BYTES = 1024 * 1024;
const scanAuthorityJsonParser = express.json({
  limit: `${MAX_SCAN_RPC_BYTES}b`,
  strict: true,
  verify(req, _res, buffer) {
    req.scanAuthorityRawBody = Buffer.from(buffer);
  },
});
const parseScanAuthorityJsonBeforeAuthentication = deferJsonParserErrors(
  scanAuthorityJsonParser,
  "scanAuthorityJsonError",
);

async function rejectInvalidAuthenticatedScanAuthorityJson(req, res, next) {
  const parseError = req.scanAuthorityJsonError;
  if (!parseError) {
    next();
    return;
  }
    const credentialId = String(req.memphisDeviceCredential?.credential_id || "").trim();
    const rawBody = req.scanAuthorityRawBody || parseError.body || Buffer.alloc(0);
    const declaredLength = Number.parseInt(String(req.headers["content-length"] || rawBody.length || 0), 10);
    const contentLength = Number.isFinite(declaredLength) && declaredLength >= 0
      ? Math.min(declaredLength, 10 * 1024 * 1024)
      : Math.min(rawBody.length, 10 * 1024 * 1024);
    const digest = createHash("sha256")
      .update(`${credentialId}:${parseError.type || "invalid_json"}:${contentLength}:`)
      .update(rawBody)
      .digest("hex");
    try {
      if (credentialId && offlineAuthoritySecret()) {
        await runRpc("custodial_quarantine_malformed_scan_http", {
          p_request_digest: digest,
          p_authenticated_credential_id: credentialId,
          p_content_length: contentLength,
          p_backend_execution_secret: offlineAuthoritySecret(),
        });
      }
    } catch (quarantineError) {
      const failure = authorityHttpFailure(quarantineError, "Malformed scan payload quarantine is unavailable.");
      res.status(failure.status).json(failure.body);
      return;
    }
    const outcome = malformedScanAuthorityOutcome({ deviceQuarantined: Boolean(credentialId && offlineAuthoritySecret()) });
    res.status(outcome.status).json(outcome.body);
}

function scanRpcRateLimit(req, res, next) {
  const fn = String(req.body?.fn || "").trim();
  const ip = clientIp(req);
  const now = Date.now();
  const shared = consumeRateLimitBucket({ key: `scan:ip:${ip}`, limit: SCAN_SHARED_IP_EMERGENCY_LIMIT_PER_MINUTE, now });
  if (!shared.allowed) {
    res.setHeader("Retry-After", String(shared.retryAfterSeconds));
    res.status(429).json({ ok: false, error: "Shared network emergency rate limit exceeded.", scope: "shared_ip_emergency" });
    return;
  }

  const deviceKey = String(req.memphisDevice?.canonical_device_id || req.memphisDevice?.device_id || req.memphisAuth?.device_id || "ops").trim();
  const isRead = SCAN_READ_FUNCTIONS.has(fn)
    || req.method === 'POST' && req.originalUrl === SCAN_COMPLETION_READBACK_PATH;
  const limit = isRead ? SCAN_READ_LIMIT_PER_MINUTE : SCAN_WRITE_LIMIT_PER_MINUTE;
  const deviceBucket = consumeRateLimitBucket({ key: `scan:${isRead ? "read" : "write"}:${deviceKey}`, limit, now });
  if (!deviceBucket.allowed) {
    res.setHeader("Retry-After", String(deviceBucket.retryAfterSeconds));
    res.status(429).json({
      ok: false,
      error: `Device ${isRead ? "read" : "write"} rate limit exceeded.`,
      scope: isRead ? "device_read" : "device_write",
      device_id: deviceKey,
    });
    return;
  }
  next();
}

function isHealthPath(req) {
  return String(req.path || "") === "/health";
}

function buildHealthPayload(area, extra = {}) {
  const contracts = {
    scan: SCAN_CONTRACT_VERSION,
    dashboard: DASHBOARD_CONTRACT_VERSION,
    messaging: MESSAGING_CONTRACT_VERSION,
    schedule: SCHEDULE_CONTRACT_VERSION,
    coverall_assignments: COVERALL_ASSIGNMENTS_CONTRACT_VERSION,
    operational_analytics: OPERATIONAL_ANALYTICS_CONTRACT_VERSION,
    events: EVENTS_CONTRACT_VERSION,
    guest_reports: GUEST_REPORTS_CONTRACT_VERSION,
    feedback: FEEDBACK_CONTRACT_VERSION,
    ops_manager_auth: OPS_MANAGER_AUTH_CONTRACT_VERSION,
    gemini_console: GEMINI_CONSOLE_CONTRACT_VERSION,
  };
  return {
    ok: true,
    app: "memphis-zoo-mcp",
    area,
    version: APP_VERSION,
    release_id: RELEASE_ID,
    backend_commit_sha: BACKEND_COMMIT_SHA,
    contracts,
    release_manifest: area === "version" ? buildReleaseManifest({ appVersion: APP_VERSION, releaseId: RELEASE_ID, contracts }) : undefined,
    ...extra,
  };
}

function staticWeeklyControlPlanePublicUrl(env = process.env) {
  const value = String(env.STATIC_WEEKLY_CONTROL_PLANE_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (!value) return null;
  const g12PreviewOrigin = env.STATIC_WEEKLY_CONTROL_PLANE_ALLOW_INSECURE_LOOPBACK_REHEARSAL === "true"
    && /^http:\/\/(?:custodian-g12-manager\.localhost|custodian-g12-employee\.localhost)(?::\d+)?$/i.test(value);
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(value) && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(value) && !g12PreviewOrigin) {
    throw new Error("STATIC_WEEKLY_CONTROL_PLANE_PUBLIC_URL must be one HTTPS origin or a local HTTP origin.");
  }
  return value;
}

function getSupabaseConfig() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY || !supabaseAdmin) {
    throw new Error("Supabase is not configured. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.");
  }
  return supabaseAdmin;
}

const ALLOWED_CORS_ORIGINS = String(process.env.ALLOWED_CORS_ORIGINS || "")
  .split(",").map((s) => s.trim()).filter(Boolean);
const DEFAULT_CORS_ORIGINS = [
  "https://memphis-zoo-infrastructure-map.lasrevinu333.chatgpt.site",
  "https://memphis-zoo-mcp.onrender.com",
  "https://lasrevinu333-design.github.io",
  "https://memphis-zoo-infrastructure-map.lasrevinu333.chatgpt.site",
  "https://nousresearch.github.io",
  "https://localhost",
  "http://localhost",
  "capacitor://localhost",
  "ionic://localhost",
];
const CORS_ORIGINS_SET = new Set([...ALLOWED_CORS_ORIGINS, ...DEFAULT_CORS_ORIGINS]);
const TRUSTED_DEVICE_CORS_HEADERS = [
  "Content-Type",
  "Authorization",
  "X-Memphis-Auth",
  "X-Device-Id",
  "X-Device-Label",
  "X-Device-Credential",
  "X-Memphis-Device-Credential",
  "X-Memphis-App-Edition",
  "X-Memphis-Native-Attestation-Version",
  "X-Memphis-Native-Request-Id",
  "X-Memphis-Native-Request-Timestamp",
  "X-Memphis-Native-Request-Attestation",
  "X-Device-Security-CSRF",
  "X-CSRF-Token",
  "X-Admin-Key",
  "X-Ops-Access-Key",
  "Idempotency-Key",
].join(", ");

function setCorsOrigin(res, req) {
  setAllowedCorsOrigin(res, req, CORS_ORIGINS_SET);
  res.setHeader("Access-Control-Expose-Headers", "X-Device-Enrollment-Required, Retry-After");
}

function setAdminApiCors(res, req) {
  setCorsOrigin(res, req);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", TRUSTED_DEVICE_CORS_HEADERS);
}

function setPublicDashboardCors(res, req) {
  setCorsOrigin(res, req);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", TRUSTED_DEVICE_CORS_HEADERS);
}

function setScanApiCors(res, req) {
  setCorsOrigin(res, req);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", TRUSTED_DEVICE_CORS_HEADERS);
}

function setMessagingApiCors(res, req) {
  setCorsOrigin(res, req);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", TRUSTED_DEVICE_CORS_HEADERS);
}

function setScheduleApiCors(res, req) {
  setCorsOrigin(res, req);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS,PATCH,DELETE");
  res.setHeader("Access-Control-Allow-Headers", TRUSTED_DEVICE_CORS_HEADERS);
}

function setGuestApiCors(res, req) {
  setCorsOrigin(res, req);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", TRUSTED_DEVICE_CORS_HEADERS);
}

function setFeedbackApiCors(res, req) {
  setCorsOrigin(res, req);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Memphis-Auth, X-Device-Id, X-Feedback-Reminder-Secret, X-Ops-Access-Key, X-Admin-Key, Idempotency-Key, X-CSRF-Token");
}

function setGeminiApiCors(res, req) {
  setCorsOrigin(res, req);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", TRUSTED_DEVICE_CORS_HEADERS);
}


function getFeedbackReminderSecret() {
  return String(process.env.FEEDBACK_REMINDER_SECRET || "").trim();
}

function safeStringEqual(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function releaseCanaryConfigurationRequired(env = process.env) {
  return env.NODE_ENV === "production" && /^(1|true|yes)$/i.test(String(env.RENDER || ""));
}

function configuredReleaseCanaryDeviceId({ required = releaseCanaryConfigurationRequired() } = {}) {
  const deviceId = String(process.env.CUSTODIAL_RELEASE_CANARY_DEVICE_ID || "").trim().toUpperCase();
  if (!deviceId) {
    if (required) {
      throw Object.assign(new Error("CUSTODIAL_RELEASE_CANARY_DEVICE_ID is required for the production release."), {
        status: 503,
        code: "release_canary_not_configured",
      });
    }
    return null;
  }
  if (!/^KIOSK_(0[2-9]|10)$/.test(deviceId)) {
    throw new Error("CUSTODIAL_RELEASE_CANARY_DEVICE_ID must identify KIOSK_02 through KIOSK_10.");
  }
  return deviceId;
}

function requireReleaseSchemaIdentityToken(req, res, next) {
  const configured = String(process.env.MEMPHIS_RELEASE_SCHEMA_IDENTITY_TOKEN || "").trim();
  if (configured.length < 32) {
    res.status(503).json({ ok: false, error: "Release schema observation is not configured." });
    return;
  }
  const match = String(req.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  const supplied = String(match?.[1] || "").trim();
  if (!supplied || !safeStringEqual(supplied, configured)) {
    res.status(401).json({ ok: false, error: "Unauthorized" });
    return;
  }
  next();
}

let _feedbackLinkSecretGenerated = null;
function getFeedbackLinkSecret() {
  const secret = String(process.env.FEEDBACK_LINK_SECRET || "").trim();
  if (secret) return secret;
  const serviceSecret = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (serviceSecret) return serviceSecret;
  if (!_feedbackLinkSecretGenerated) {
    _feedbackLinkSecretGenerated = randomUUID() + randomUUID();
    console.warn("[security] FEEDBACK_LINK_SECRET is unset. Generated a random feedback link secret at startup. Feedback links will not survive restarts.");
  }
  return _feedbackLinkSecretGenerated;
}

function signFeedbackLinkToken(feedbackId, purpose = "ack") {
  return signExpiringFeedbackToken({
    secret: getFeedbackLinkSecret(),
    feedbackId,
    purpose,
    ttlMs: FEEDBACK_LINK_TTL_MS,
  });
}

function verifyFeedbackLinkToken(token, feedbackId, purpose = "ack") {
  return verifyExpiringFeedbackToken({ secret: getFeedbackLinkSecret(), token, feedbackId, purpose });
}

function requireFeedbackSignedLinkOrOps(purpose) {
  return (req, res, next) => {
    if (purpose === "image") res.setHeader("Cache-Control", "no-store");
    const feedbackId = String(req.params.feedbackId || "").trim();
    if (verifyFeedbackLinkToken(req.query.token || req.body?.token, feedbackId, purpose)) {
      req.feedbackSignedLink = { purpose, feedback_id: feedbackId };
      next();
      return;
    }
    if (purpose === "ack") return requireOpsManagerWrite(req, res, next);
    return requireOpsManagerAuth(req, res, next);
  };
}

function requireFeedbackReminderSecret(req, res) {
  const configuredSecret = getFeedbackReminderSecret();
  if (!configuredSecret) {
    res.status(503).json({ ok: false, error: "FEEDBACK_REMINDER_SECRET is not configured on the server." });
    return false;
  }
  const providedSecret = String(req.header("x-feedback-reminder-secret") || req.body?.secret || "").trim();
  if (!providedSecret || !safeStringEqual(providedSecret, configuredSecret)) {
    res.status(401).json({ ok: false, error: "Unauthorized" });
    return false;
  }
  return true;
}

async function runRpc(functionName, args = {}) {
  if (functionName === "sch_generate_daily_schedule") {
    const client = getSupabaseConfig();
    const { data, error } = await client.rpc("sch_generate_daily_schedule_privileged", {
      p_service_date: args?.p_service_date,
      p_force: args?.p_force === true,
    });
    if (error) throw rpcFailure(error, "sch_generate_daily_schedule_privileged");
    return data;
  }
  const client = getSupabaseConfig();
  const { data, error } = await client.rpc(functionName, args);
  if (error) throw rpcFailure(error, functionName);
  return data;
}

function toSafeInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? fallback), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return Math.max(1, fallback);
  return parsed;
}

function toSafeNonNegativeInt(value, fallback = 0) {
  const raw = value == null || String(value).trim() === "" ? fallback : value;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return Math.max(0, Number(fallback) || 0);
  return parsed;
}

function sqlLiteral(value) {
  if (value == null) return "null";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || "").trim());
}

function stableRequestFingerprint(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function requestOperationId(req) {
  const value = String(
    req?.body?.operation_id
      || req?.body?.operationId
      || req?.header?.("idempotency-key")
      || "",
  ).trim();
  if (!value) return randomUUID();
  if (!isUuid(value)) throw Object.assign(new Error("operation_id must be a UUID."), { status: 422 });
  return value;
}

function requiredRequestOperationId(req) {
  const value = String(
    req?.body?.operation_id
      || req?.body?.operationId
      || req?.header?.("idempotency-key")
      || "",
  ).trim();
  if (!isUuid(value)) {
    throw Object.assign(new Error("operation_id must be a stable UUID."), { status: 422, code: "22023" });
  }
  return value;
}

function parseAttendanceMetric(text, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`\\b${escaped}\\s*:\\s*(.*?)(?=\\s+(?:Last Year|Planned|Yesterday Plan|Yesterday)\\s*:|$)`, "gi");
  const matches = [...text.matchAll(pattern)];
  if (matches.length === 0) return null;
  if (matches.length !== 1) throw new Error(`Attendance ${label} field is duplicated.`);
  const parsed = parseAttendanceDisplayInteger(matches[0][1]);
  if (parsed == null) throw new Error(`Attendance ${label} value is invalid.`);
  return parsed;
}

function parseAttendanceHtml(html) {
  const source = String(html || "");
  if (source.length > 2_000_000) throw new Error("Attendance source HTML exceeds the bounded page size.");
  const ignored = new Set(["script", "style", "template", "noscript"]);
  const blocks = new Set(["div", "p", "br", "hr", "li", "ul", "ol", "section", "article", "header", "footer", "table", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6"]);
  const children = node => ignored.has(node.tagName) ? [] : node.childNodes || [];
  const descendants = node => {
    const result = [], pending = [node];
    while (pending.length) {
      const next = pending.pop(); result.push(next);
      if (result.length > 100_000) throw new Error("Attendance source HTML has too many nodes.");
      for (const child of children(next)) pending.push(child);
    }
    return result;
  };
  // Preserve split inline labels/numbers; block boundaries separate metrics.
  // Comments, executable text and inert templates are not observations.
  const textOf = node => {
    if (node.nodeName === "#text") return node.value;
    const text = children(node).map(textOf).join("");
    return blocks.has(node.tagName) ? ` ${text} ` : text;
  };
  const hasClass = (node, name) => (node.attrs || []).some(attr => attr.name === "class" && attr.value.split(/\s+/).includes(name));
  const document = parseAttendanceDocument(source, { sourceCodeLocationInfo: true });
  const headings = descendants(document).filter(node => node.tagName === "h5" && textOf(node).trim().toLowerCase() === "attendance");
  if (headings.length !== 1) throw new Error("Attendance card heading is missing or ambiguous.");
  let card = headings[0].parentNode;
  for (let ancestor = card; ancestor && ancestor.tagName !== "body"; ancestor = ancestor.parentNode) {
    if (hasClass(ancestor, "card")) { card = ancestor; break; }
  }
  if (card?.tagName !== "div" || !card.sourceCodeLocation?.endTag ||
      descendants(card).filter(node => hasClass(node, "card-body")).length !== 1) {
    throw new Error("Attendance card boundary is missing or ambiguous.");
  }
  const counts = descendants(card).filter(node => node.tagName === "h1");
  if (counts.length !== 1) throw new Error("Attendance value is missing or ambiguous.");
  const attendance = parseAttendanceDisplayInteger(textOf(counts[0]).trim());
  if (attendance == null) throw new Error("Parsed attendance value is invalid.");
  const text = textOf(card).replace(/\s+/g, " ").trim();
  return {
    attendance,
    last_year: parseAttendanceMetric(text, "Last Year"),
    planned: parseAttendanceMetric(text, "Planned"),
    yesterday: parseAttendanceMetric(text, "Yesterday"),
    yesterday_plan: parseAttendanceMetric(text, "Yesterday Plan"),
    parse_method: "html_attendance_card",
  };
}

async function loadStoredAttendance() {
  const rows = await runReadOnlySql(`
    select attendance, last_year, planned, yesterday, yesterday_plan, source,
      fetched_at::text as fetched_at, updated_at::text as updated_at
    from public.current_attendance_state
    where id = 1
    limit 1
  `);
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return normalizeAttendanceRecord(rows[0], { staleAfterMs: ATTENDANCE_STALE_AFTER_MS });
}

async function persistAttendanceState(payload = {}) {
  const attendance = toNullableNonNegativeInteger(payload.attendance);
  const lastYear = toNullableNonNegativeInteger(payload.last_year);
  const planned = toNullableNonNegativeInteger(payload.planned);
  const yesterday = toNullableNonNegativeInteger(payload.yesterday);
  const yesterdayPlan = toNullableNonNegativeInteger(payload.yesterday_plan);
  const source = payload.source == null ? null : String(payload.source);
  const fetchedAt = canonicalAttendanceTimestamp(payload.fetched_at);
  if (!isCurrentAttendanceTimestamp(fetchedAt, Date.now())) {
    throw Object.assign(new Error("A valid current source timestamp is required."), { status: 422 });
  }

  if (attendance == null) {
    throw Object.assign(new Error("attendance is required and must be a nonnegative integer."), { status: 422 });
  }
  for (const [name, original, normalized] of [
    ["last_year", payload.last_year, lastYear],
    ["planned", payload.planned, planned],
    ["yesterday", payload.yesterday, yesterday],
    ["yesterday_plan", payload.yesterday_plan, yesterdayPlan],
  ]) {
    if (original != null && original !== "" && normalized == null) {
      throw Object.assign(new Error(`${name} must be a nonnegative integer when provided.`), { status: 422 });
    }
  }

  await runOperationalCommand("attendance_state_upsert", {
    attendance, last_year: lastYear, planned, yesterday, yesterday_plan: yesterdayPlan,
    source, fetched_at: fetchedAt,
  });

  return await loadStoredAttendance();
}

async function fetchCurrentAttendance(options = {}) {
  const now = Date.now();
  const cacheAge = now - attendanceCache.fetched_at_ms;
  if (!options.force && attendanceCache.data && attendanceCache.data.stale === false
    && cacheAge >= 0 && cacheAge < ATTENDANCE_CACHE_MS
    && isCurrentAttendanceTimestamp(attendanceCache.data.fetched_at, now)) {
    return { ...attendanceCache.data, cached: true };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ATTENDANCE_TIMEOUT_MS);

  try {
    const requestHeaders = {
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
      "accept-encoding": "gzip, deflate, br, zstd",
      "accept-language": "en-US,en;q=0.9",
      "cache-control": "no-cache",
      pragma: "no-cache",
      priority: "u=0, i",
      "sec-ch-ua": '"Google Chrome";v="147", "Not.A/Brand";v="8", "Chromium";v="147"',
      "sec-ch-ua-mobile": "?0",
      "sec-ch-ua-platform": '"Windows"',
      "sec-fetch-dest": "document",
      "sec-fetch-mode": "navigate",
      "sec-fetch-site": "none",
      "sec-fetch-user": "?1",
      "upgrade-insecure-requests": "1",
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36",
    };

    if (ATTENDANCE_CF_CLEARANCE) {
      requestHeaders.cookie = `cf_clearance=${ATTENDANCE_CF_CLEARANCE}`;
    }

    const response = await fetch(ATTENDANCE_SOURCE_URL, {
      method: "GET",
      signal: controller.signal,
      headers: requestHeaders,
    });

    if (!response.ok) throw new Error(`Attendance source returned HTTP ${response.status}`);

    const contentType = String(response.headers.get("content-type") || "").toLowerCase();
    const html = await response.text();
    const parsed = parseAttendanceHtml(html);

    const fetchedAt = new Date(now).toISOString();
    const current = isCurrentAttendanceTimestamp(fetchedAt, Date.now());
    const data = {
      ...parsed,
      source_url: ATTENDANCE_SOURCE_URL,
      source: "scrape",
      content_type: contentType,
      fetched_at: fetchedAt,
      cached: false,
      stale: !current,
      ...(!current ? { warning: "Attendance observation is no longer current." } : {}),
    };

    if (current && now >= attendanceCache.fetched_at_ms) attendanceCache = { data, fetched_at_ms: now };
    return data;
  } catch (error) {
    if (attendanceCache.data) {
      attendanceCache.data = {
        ...attendanceCache.data,
        cached: true,
        stale: true,
        warning: error?.message || "Attendance fetch failed.",
      };
      return { ...attendanceCache.data };
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function runReadOnlySql(sql, { requireComplete = false, signal } = {}) {
  const result = await runSupabaseReadOnlySql({ sql, signal });
  if (requireComplete && (result.response_truncated || result.row_limit_truncated ||
      result.omitted_oversized_rows !== 0 || result.rowCount !== result.originalRowCount)) {
    throw new Error("Complete bounded event source unavailable.");
  }
  return result.rows;
}

async function runOperationalCommand(command, payload = {}) {
  return runRpc("app_apply_operational_command", {
    p_command: String(command || "").trim(),
    p_payload: payload,
  });
}

async function runScheduleCommand(command, payload = {}) {
  return runRpc("app_apply_schedule_command", {
    p_command: String(command || "").trim(),
    p_payload: payload,
  });
}

async function runScanAlertQueue({ limit, dryRun, cooldownMinutes, managerEscalationGraceMinutes }) {
  return runRpc("custodial_backend_queue_due_scan_alerts", {
    p_limit: limit,
    p_dry_run: dryRun === true,
    p_cooldown_minutes: cooldownMinutes,
    p_manager_escalation_grace_minutes: managerEscalationGraceMinutes,
    p_backend_execution_secret: offlineAuthoritySecret(),
  });
}

const eventMaintenanceController = createEventMaintenanceController({
  runReadOnlySql,
  runRpc,
  runScanAlertQueue,
});

async function runAdminBundleViaSqlRead(limits = {}) {
  const pLocationLimit = toSafeInt(limits.p_location_limit, 60);
  const pActivityLimit = toSafeInt(limits.p_activity_limit, 20);
  const pTicketLimit = toSafeInt(limits.p_ticket_limit, 100);
  const pExceptionLimit = toSafeInt(limits.p_exception_limit, 25);
  const pDeviceLimit = toSafeInt(limits.p_device_limit, 100);
  const sql = `select public.tool_admin_bundle(${pLocationLimit},${pActivityLimit},${pTicketLimit},${pExceptionLimit},${pDeviceLimit}) as data`;
  const rows = await runReadOnlySql(sql);
  if (Array.isArray(rows) && rows.length > 0) return rows[0]?.data ?? {};
  return {};
}

async function ensureGuestReportsSchema() {
  const rows = await runReadOnlySql("select to_regclass('public.guest_cleanliness_reports') is not null as present");
  if (!rows?.[0]?.present) throw new Error("Required table public.guest_cleanliness_reports is missing. Apply source-controlled migrations.");
}

async function resolveGuestReportLocation(locationCode) {
  const code = String(locationCode || "").trim().toUpperCase();
  if (!code) throw new Error("location_code is required.");
  const rows = await runReadOnlySql(`
    select l.id as location_id, l.location_code, l.location_name, l.location_type, l.form_type
    from public.locations l
    where l.active = true and upper(l.location_code) = ${sqlLiteral(code)}
    order by l.location_name
    limit 1
  `);
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error("Location not found.");
  }
  return rows[0];
}

async function resolveOpsManagerRecipients() {
  const rows = await runReadOnlySql(`
    select distinct mu.id as user_id, mu.display_name, mu.role, m.manager_id, m.system_key
    from public.msg_users mu
    join public.ops_manager_managers m on m.manager_id = mu.ops_manager_id
    where coalesce(mu.is_active, true) = true
      and m.active = true
      and m.revoked_at is null
      and m.is_system_principal = false
    order by mu.display_name
  `);
  return Array.isArray(rows) ? rows.filter((row) => isUuid(row.user_id)) : [];
}

async function deliverCustodialOfflineReconciliationNotification(notification) {
  const recipients = (notification?.notification_kind==='unfinished_work_timeout' ? await runRpc('custodial_unfinished_work_recipient_v1',{p_backend_execution_secret:offlineAuthoritySecret()}) : await resolveOpsManagerRecipients()).filter(recipient=>notification?.notification_kind!=='unfinished_work_timeout'||recipient.system_key==='eric_custodial_manager');
  if (!recipients.length) {
    const error = new Error("No active named manager recipient is available for offline reconciliation recovery.");
    error.terminal = true;
    throw error;
  }
  const memphisRows = await runReadOnlySql("select public.msg_get_memphis_user_id() as memphis_user_id");
  const memphisUserId = Array.isArray(memphisRows) && memphisRows.length ? memphisRows[0].memphis_user_id : null;
  if (!isUuid(memphisUserId)) throw new Error("Memphis bot identity is unavailable.");
  const payload = notification?.payload_json && typeof notification.payload_json === "object" ? notification.payload_json : {};
  const isDisposition = notification?.notification_kind === "offline_reconciliation_disposition";
  const isUnfinished = notification?.notification_kind === 'unfinished_work_timeout';
  const subject = isUnfinished ? 'Unfinished work needs your attention' : isDisposition ? "Offline reconciliation disposition recorded" : "Offline reconciliation quarantined";
  const body = isUnfinished ? [subject,'The employee did not complete this work before its existing deadline.','Review the original work and explicitly clear it when appropriate. Work, history and recovery keys remain preserved.','Open Unfinished work from the management home: ./unfinished-work.html'].join('\n') : [
    subject,
    `Reconciliation: ${payload.reconciliation_id || notification?.reconciliation_id || "unknown"}`,
    isDisposition ? `Disposition: ${payload.disposition || "recorded"}` : `Reason: ${payload.reason || "offline_authority_rejected"}`,
    "Open the named-manager offline reconciliation queue to review immutable evidence.",
  ].join("\n");
  const claimed = await runRpc("custodial_claim_offline_reconciliation_notification_recipients", {
    p_outbox_id: notification.outbox_id,
    p_worker_id: OPERATIONAL_NOTIFICATION_WORKER_ID,
    p_outbox_lease_token: notification.lease_token,
    p_recipients: recipients.map((recipient) => ({ manager_id: recipient.manager_id, user_id: recipient.user_id })),
    p_backend_execution_secret: offlineAuthoritySecret(),
  });
  const claimedRecipients = Array.isArray(claimed) ? claimed : (claimed ? [claimed] : []);
  const results = [];
  for (const recipient of claimedRecipients) {
    let succeeded = false;
    let terminal = false;
    let errorMessage = null;
    let message = null;
    try {
      const thread = await runRpc("msg_get_or_create_direct_thread", { p_user_a: memphisUserId, p_user_b: recipient.recipient_user_id });
      message = await runRpc("msg_send_message", {
        p_thread_id: thread.id,
        p_sender_user_id: memphisUserId,
        p_body: body,
        p_message_type: "bot_response",
        p_metadata_json: {
          channel: "offline_reconciliation_recovery",
          reconciliation_id: payload.reconciliation_id || notification?.reconciliation_id || null,
          disposition_id: payload.disposition_id || notification?.disposition_id || null,
          recipient_manager_id: recipient.manager_id || null,
          client_message_id: recipient.client_message_id,
          notification_instance_key: recipient.notification_instance_key,
        },
      });
      if (!isUuid(message?.id)) throw new Error("Messenger did not return the durable message identity.");
      succeeded = true;
    } catch (error) {
      terminal = error?.terminal === true;
      errorMessage = String(error?.message || "Offline reconciliation recipient delivery failed.").slice(0, 500);
    }
    const retrySeconds = Math.min(3600, Math.max(15, 15 * (2 ** Math.min(8, Number(recipient.attempts || 1) - 1))));
    const finished = await runRpc("custodial_finish_offline_reconciliation_notification_recipient", {
      p_delivery_recipient_id: recipient.delivery_recipient_id,
      p_worker_id: OPERATIONAL_NOTIFICATION_WORKER_ID,
      p_lease_token: recipient.lease_token,
      p_succeeded: succeeded,
      p_message_id: message?.id || null,
      p_error: errorMessage,
      p_retry_seconds: retrySeconds,
      p_terminal: terminal,
      p_delivery_evidence: {
        channel: "messenger",
        reconciliation_id: payload.reconciliation_id || notification?.reconciliation_id || null,
        disposition_id: payload.disposition_id || notification?.disposition_id || null,
        recipient_manager_id: recipient.manager_id || null,
      },
      p_backend_execution_secret: offlineAuthoritySecret(),
    });
    results.push({
      manager_id: recipient.manager_id,
      recipient_user_id: recipient.recipient_user_id,
      state: finished?.state,
      message_id: finished?.message_id || message?.id || null,
      error: errorMessage,
    });
  }
  const failed = results.filter((result) => result.state === "failed");
  const incomplete = results.filter((result) => result.state !== "delivered");
  return {
    recipient_manager_ids: recipients.map((recipient) => recipient.manager_id).filter(isUuid),
    delivered_count: results.filter((result) => result.state === "delivered").length,
    recipient_results: results,
    succeeded: incomplete.length === 0,
    terminal: failed.length > 0,
    error: failed.length ? "One or more named-manager recipients are unavailable." : (incomplete.length ? "One or more named-manager recipient deliveries are pending retry." : null),
  };
}

async function runCustodialOfflineReconciliationNotificationWorker({ limit = 10 } = {}) {
  let executionSecret;
  try {
    executionSecret = offlineAuthoritySecret();
  } catch (error) {
    return { claimed: 0, completed: 0, skipped: "offline_authority_not_configured", error: error.code || "offline_authority_not_configured", results: [] };
  }
  const claimed = await runRpc("custodial_claim_offline_reconciliation_notifications", {
    p_worker_id: OPERATIONAL_NOTIFICATION_WORKER_ID,
    p_limit: Math.max(1, Math.min(50, Number(limit) || 10)),
    p_lease_seconds: 120,
    p_backend_execution_secret: executionSecret,
  });
  const notifications = Array.isArray(claimed) ? claimed : (claimed ? [claimed] : []);
  const results = [];
  for (const notification of notifications) {
    let succeeded = false;
    let terminal = false;
    let errorMessage = null;
    let delivery = {};
    try {
      delivery = await deliverCustodialOfflineReconciliationNotification(notification);
      succeeded = delivery?.succeeded === true;
      terminal = delivery?.terminal === true;
      errorMessage = delivery?.error || null;
    } catch (error) {
      terminal = error?.terminal === true;
      errorMessage = String(error?.message || "Offline reconciliation notification delivery failed.").slice(0, 2000);
    }
    const retrySeconds = Math.min(3600, Math.max(15, 15 * (2 ** Math.min(8, Number(notification.attempts || 1) - 1))));
    const finished = await runRpc("custodial_finish_offline_reconciliation_notification", {
      p_outbox_id: notification.outbox_id,
      p_worker_id: OPERATIONAL_NOTIFICATION_WORKER_ID,
      p_lease_token: notification.lease_token,
      p_succeeded: succeeded,
      p_error: errorMessage,
      p_retry_seconds: retrySeconds,
      p_terminal: terminal,
      p_delivery_json: delivery,
      p_backend_execution_secret: executionSecret,
    });
    results.push({ outbox_id: notification.outbox_id, succeeded, terminal: finished?.terminal === true, state: finished?.state, error: errorMessage });
  }
  return { claimed: notifications.length, completed: results.filter((result) => result.succeeded).length, results };
}

async function createGuestCleanlinessReport({ operationId, requestFingerprint, location, issueType, severity, notes, reporter = {}, reporterContext = {} }) {
  const issue = String(issueType || "Cleanliness issue").trim() || "Cleanliness issue";
  const level = String(severity || "normal").trim().toLowerCase() || "normal";
  const noteText = notes == null ? null : String(notes).trim() || null;
  const metadata = {
    ...reporterContext,
    reporter: {
      name: String(reporter.name || "").trim() || null,
      phone: String(reporter.phone || "").trim() || null,
      email: String(reporter.email || "").trim() || null,
    },
    submitted_via: "guest_qr",
  };
  const existingRows = await runReadOnlySql(`
    select id, operation_id, request_fingerprint, location_code, location_name,
           issue_type, severity, notes, status, source, submitted_at, resolved_at,
           notification_status, notified_employee_user_id, notified_ops_count,
           marketing_review_status, marketing_reviewed_at, marketing_reviewed_by,
           marketing_review_notes, dispatched_at, resolved_by, metadata_json
    from public.guest_cleanliness_reports
    where operation_id=${sqlLiteral(operationId)}::uuid
    limit 1
  `);
  if (existingRows?.[0]) {
    if (existingRows[0].request_fingerprint && existingRows[0].request_fingerprint !== requestFingerprint) {
      throw Object.assign(new Error("operation_id conflicts with another guest report submission."), { status: 409 });
    }
    return { ...existingRows[0], newly_inserted: false };
  }
  const reportId = randomUUID();
  await runOperationalCommand("guest_report_create", {
    id: reportId, operation_id: operationId, request_fingerprint: requestFingerprint,
    location_code: location.location_code, location_name: location.location_name || null,
    issue_type: issue, severity: level, notes: noteText, metadata_json: metadata,
  });
  const rows = await runReadOnlySql(`
    select id, operation_id, request_fingerprint, location_code, location_name,
           issue_type, severity, notes, status, source, submitted_at, resolved_at,
           notification_status, notified_employee_user_id, notified_ops_count,
           marketing_review_status, marketing_reviewed_at, marketing_reviewed_by,
           marketing_review_notes, dispatched_at, resolved_by, metadata_json
    from public.guest_cleanliness_reports
    where operation_id=${sqlLiteral(operationId)}::uuid
    limit 1
  `);
  if (!Array.isArray(rows) || !rows.length) throw new Error("Guest report could not be created.");
  if (rows[0].request_fingerprint && rows[0].request_fingerprint !== requestFingerprint) {
    throw Object.assign(new Error("operation_id conflicts with another guest report submission."), { status: 409 });
  }
  return { ...rows[0], newly_inserted: rows[0].id === reportId };
}

function buildGuestReportNotificationBody(report, ownerName) {
  const severityLabel = String(report.severity || "normal").toUpperCase();
  const notes = report.notes ? ` Notes: ${report.notes}` : "";
  const owner = ownerName ? ` Current owner: ${ownerName}.` : "";
  return `Guest cleanliness report for ${report.location_name || report.location_code} (${report.location_code}). Issue: ${report.issue_type}. Severity: ${severityLabel}.${owner}${notes}`.trim();
}

async function notifyGuestReportRecipients({ report, currentOwner, opsRecipients, memphisUserId }) {
  const notified = { employee_user_id: null, ops_count: 0, errors: [] };
  const recipientIds = [];
  const ownerUserId = currentOwner?.msg_user_id || currentOwner?.user_id || null;
  if (isUuid(ownerUserId)) {
    recipientIds.push({ user_id: ownerUserId, kind: "current_owner", display_name: currentOwner?.assigned_employee_name || currentOwner?.display_name || null });
  }
  for (const ops of opsRecipients || []) {
    if (!recipientIds.some((entry) => entry.user_id === ops.user_id)) {
      recipientIds.push({ user_id: ops.user_id, kind: "ops_manager", display_name: ops.display_name || null });
    }
  }

  const body = buildGuestReportNotificationBody(report, currentOwner?.assigned_employee_name || null);
  const sendResults = await Promise.allSettled(recipientIds.map(async (recipient) => {
    await assertGuestNotificationAllowed();
    const thread = await runRpc("msg_get_or_create_direct_thread", { p_user_a: memphisUserId, p_user_b: recipient.user_id });
    await assertGuestNotificationAllowed();
    await runRpc("msg_send_message", {
      p_thread_id: thread.id,
      p_sender_user_id: memphisUserId,
      p_body: body,
      p_message_type: "bot_response",
      p_metadata_json: {
        channel: "memphis",
        source: "guest_cleanliness_report",
        report_id: report.id,
        location_code: report.location_code,
        recipient_kind: recipient.kind,
      },
      p_client_message_id: `guest-report:${report.id}:${recipient.user_id}`,
    });
    return recipient;
  }));
  for (let i = 0; i < recipientIds.length; i++) {
    const recipient = recipientIds[i];
    const result = sendResults[i];
    if (result.status === "fulfilled") {
      if (recipient.kind === "current_owner") notified.employee_user_id = recipient.user_id;
      if (recipient.kind === "ops_manager") notified.ops_count += 1;
    } else {
      notified.errors.push({ user_id: recipient.user_id, error: result.reason?.message || "notification_failed" });
    }
  }

  notified.paused=sendResults.some(item=>item.status==="rejected"&&item.reason?.code==="guest_reporting_paused");
  const totalAttempted = recipientIds.length;
  const totalSucceeded = totalAttempted - notified.errors.length;
  const notificationStatus = totalAttempted === 0
    ? "failed"
    : (notified.errors.length === 0 ? "sent" : (totalSucceeded === 0 ? "failed" : "partial"));

  if (notified.paused && totalSucceeded===0) return notified;
  await runOperationalCommand("guest_report_notification", {
    id: report.id, notification_status: notificationStatus, notified_employee_user_id: notified.employee_user_id,
    notified_ops_count: Number(notified.ops_count || 0), delivered_count: totalSucceeded,
    notification_errors: notified.errors,
  });

  return notified;
}

async function getGuestCleanlinessReportById(reportId) {
  if (!isUuid(reportId)) throw new Error("Guest report id is invalid.");
  const rows = await runReadOnlySql(`
    select id, operation_id, location_code, location_name, issue_type, severity, notes,
           status, source, submitted_at, resolved_at, notification_status,
           notified_employee_user_id, notified_ops_count, marketing_review_status,
           marketing_reviewed_at, marketing_reviewed_by, marketing_review_notes,
           dispatched_at, resolved_by, metadata_json
    from public.guest_cleanliness_reports
    where id = ${sqlLiteral(reportId)}::uuid
    limit 1
  `);
  if (!Array.isArray(rows) || !rows.length) throw new Error("Guest report was not found.");
  return rows[0];
}

async function assertGuestNotificationAllowed() {
  const paused=()=>Object.assign(new Error("Guest reporting is paused pending approval."),{code:"guest_reporting_paused",deferGuest:true});
  if(!GUEST_FEATURE.enabled) throw paused();
  const rows=await runReadOnlySql("select coalesce((select setting_value = 'true'::jsonb from public.system_settings where setting_key='guest_issues_feature_approved' limit 1),false) as approved");
  if(rows?.[0]?.approved!==true) throw paused();
}

async function processGuestCleanlinessNotificationJob(job, { assertActive = () => {} } = {}) {
  assertActive();
  await assertGuestNotificationAllowed();
  const report = await getGuestCleanlinessReportById(job.source_id);
  if (report.status !== "open" || report.marketing_review_status !== "approved") {
    throw new Error("Guest report has not completed Marketing approval.");
  }
  const currentOwnerRows = await runReadOnlySql(`select * from public.sch_get_current_owner(${sqlLiteral(report.location_code)}, now())`);
  const currentOwner = Array.isArray(currentOwnerRows) && currentOwnerRows.length ? currentOwnerRows[0] : null;
  const opsRecipients = await resolveOpsManagerRecipients();
  const memphisRows = await runReadOnlySql("select public.msg_get_memphis_user_id() as memphis_user_id");
  const memphisUserId = Array.isArray(memphisRows) && memphisRows.length ? memphisRows[0].memphis_user_id : null;
  if (!isUuid(memphisUserId)) throw new Error("Memphis bot identity is unavailable.");
  assertActive();
  await assertGuestNotificationAllowed();
  const notification = await notifyGuestReportRecipients({ report, currentOwner, opsRecipients, memphisUserId });
  assertActive();
  if(notification.paused) throw Object.assign(new Error("Guest reporting is paused pending approval."),{code:"guest_reporting_paused",deferGuest:true});
  const deliveredCount = Number(notification.ops_count || 0) + (notification.employee_user_id ? 1 : 0);
  if (notification.errors.length || deliveredCount === 0) {
    throw new Error(notification.errors.length
      ? `Notification delivery failed for ${notification.errors.length} recipient(s).`
      : "No active notification recipient was available.");
  }
  return notification;
}

async function runOperationalNotificationWorker({ limit = 10 } = {}) {
  if (shutdownStarted) return { ok: true, skipped: "shutdown" };
  if (operationalNotificationWorkerInFlight) return { ok: true, skipped: "in_flight" };
  operationalNotificationWorkerInFlight = true;
  try {
    const maxJobs = Math.max(1, Math.min(50, Math.trunc(Number(limit) || 10)));
    const results = [];
    let claimFailed = false;
    for (let i = 0; i < maxJobs && !shutdownStarted; i++) {
      let job = null;
      try {
        const result = await withApplicationMutationLease({
          supabase: supabaseAdmin,
          serviceName: "memphis-zoo-operational-notification-worker",
          operation: async (mutationLease) => {
            mutationLease.assertActive();
            if (shutdownStarted) return null;
            // Claim only the next job, after restore-lease entry, so later
            // jobs retain the original attempt budget until ready to run.
            const claimed = await runRpc("claim_operational_notification_jobs_v2", {
              p_worker_id: OPERATIONAL_NOTIFICATION_WORKER_ID,
              p_limit: 1,
              p_lease_seconds: 120,
              p_guest_reporting_enabled: GUEST_FEATURE.enabled === true,
            });
            job = Array.isArray(claimed) ? claimed[0] : claimed;
            if (!job) return null;
            let succeeded = false;
            let errorMessage = null;
            let terminal = false;
            let deferFinish = false;
            let deferGuest = false;
            try {
              mutationLease.assertActive();
              if (job.job_type === "guest_cleanliness_report") {
                await processGuestCleanlinessNotificationJob(job, mutationLease);
              } else {
                const handler = operationalNotificationJobHandlers.get(String(job.job_type || "").trim());
                if (!handler) throw new Error(`Unsupported operational notification job type: ${job.job_type}`);
                await handler(job, mutationLease);
              }
              mutationLease.assertActive();
              succeeded = true;
            } catch (error) {
              errorMessage = String(error?.message || "Operational notification failed.").slice(0, 2000);
              deferGuest = error?.deferGuest === true && job.job_type === "guest_cleanliness_report";
              terminal = error?.terminal === true;
              deferFinish = error?.deferFinish === true;
            }
            if (deferGuest) {
              mutationLease.assertActive();
              await runRpc("pause_guest_notification_job",{p_job_id:job.job_id,p_lease_token:job.lease_token});
              return {job_id:job.job_id,succeeded:false,paused:true,terminal:false};
            }
            if (deferFinish) {
              return { job_id: job.job_id, succeeded: false, terminal: false, deferred: true, error: errorMessage };
            }
            const retrySeconds = Math.min(3600, Math.max(15, 15 * (2 ** Math.min(8, Number(job.attempts || 1) - 1))));
            mutationLease.assertActive();
            if (terminal) {
              await runRpc("finish_operational_notification_job_terminal", {
                p_job_id: job.job_id,
                p_lease_token: job.lease_token,
                p_error: errorMessage,
              });
            } else {
              await runRpc("finish_operational_notification_job", {
                p_job_id: job.job_id,
                p_lease_token: job.lease_token,
                p_succeeded: succeeded,
                p_error: errorMessage,
                p_retry_seconds: retrySeconds,
              });
            }
            mutationLease.assertActive();
            return { job_id: job.job_id, succeeded, terminal, error: errorMessage };
          },
        });
        if (!result) break;
        results.push(result);
      } catch {
        console.error("Operational notification job settlement could not be confirmed.", {
          job_id: job?.job_id ?? null,
        });
        // Never redispatch or claim the same original manually after an
        // uncertain finish. Its durable lease/provider state is authoritative.
        if (!job) {
          claimFailed = true;
          break;
        }
        results.push({ job_id: job.job_id, succeeded: false, settlement_unknown: true });
      }
    }
    const custodial = shutdownStarted ? { skipped: "shutdown" }
      : await runCustodialOfflineReconciliationNotificationWorker({ limit });
    return {
      ok: !claimFailed && !results.some(item => item.settlement_unknown),
      claimed: results.length,
      completed: results.filter((item) => item.succeeded).length,
      results,
      custodial_offline_reconciliation: custodial,
    };
  } finally {
    operationalNotificationWorkerInFlight = false;
  }
}

async function listGuestCleanlinessReports({ status, locationCode, marketingReviewStatus, limit = 100, publicFieldsOnly = false } = {}) {
  const filters = [];
  if (status) filters.push(`status = ${sqlLiteral(String(status).trim().toLowerCase())}`);
  if (locationCode) filters.push(`upper(location_code) = ${sqlLiteral(String(locationCode).trim().toUpperCase())}`);
  if (marketingReviewStatus) filters.push(`marketing_review_status = ${sqlLiteral(String(marketingReviewStatus).trim().toLowerCase())}`);
  const where = filters.length ? `where ${filters.join(" and ")}` : "";
  const projection = publicFieldsOnly
    ? "id, location_code, location_name, issue_type, severity, status, submitted_at, resolved_at"
    : `id, operation_id, location_code, location_name, issue_type, severity, notes, status, source,
       submitted_at, resolved_at, notification_status, notified_employee_user_id,
       notified_ops_count, marketing_review_status, marketing_reviewed_at,
       marketing_reviewed_by, marketing_review_notes, dispatched_at, resolved_by, metadata_json`;
  const rows = await runReadOnlySql(`
    select ${projection}
    from public.guest_cleanliness_reports
    ${where}
    order by submitted_at desc
    limit ${Math.max(1, Math.min(500, Number(limit) || 100))}
  `);
  return Array.isArray(rows) ? rows : [];
}

async function reviewGuestCleanlinessReport(reportId, { action, actor, notes = null } = {}) {
  if (!isUuid(reportId)) throw Object.assign(new Error("Guest report id is invalid."), { status: 422 });
  const normalizedAction = String(action || "").trim().toLowerCase();
  if (!["approve", "reject"].includes(normalizedAction)) throw Object.assign(new Error("action must be approve or reject."), { status: 422 });
  const reviewedBy = String(actor || "authenticated_manager").trim().slice(0, 160) || "authenticated_manager";
  const reviewNotes = notes == null ? null : String(notes).trim().slice(0, 2000) || null;
  const before = await getGuestCleanlinessReportById(reportId);
  if (before.status !== "pending_marketing_review" || before.marketing_review_status !== "pending") {
    throw Object.assign(new Error("Guest report is not awaiting Marketing review."), { status: 409 });
  }
  if (normalizedAction === "approve") {
    await runOperationalCommand("guest_report_review", { id: reportId, action: "approve", actor: reviewedBy, notes: reviewNotes });
  } else {
    await runOperationalCommand("guest_report_review", { id: reportId, action: "reject", actor: reviewedBy, notes: reviewNotes });
  }
  const reviewed = await getGuestCleanlinessReportById(reportId);
  if (reviewed.marketing_review_status !== (normalizedAction === "approve" ? "approved" : "rejected")) {
    throw Object.assign(new Error("Guest Marketing review did not complete."), { status: 409 });
  }
  return reviewed;
}

async function resolveGuestCleanlinessReport(reportId, { actor, notes = null } = {}) {
  if (!isUuid(reportId)) throw Object.assign(new Error("Guest report id is invalid."), { status: 422 });
  const resolvedBy = String(actor || "authenticated_manager").trim().slice(0, 160) || "authenticated_manager";
  const closeNotes = notes == null ? null : String(notes).trim().slice(0, 2000) || null;
  const before = await getGuestCleanlinessReportById(reportId);
  if (before.status !== "open" || before.marketing_review_status !== "approved") {
    throw Object.assign(new Error("Only an approved open guest report can be resolved."), { status: 409 });
  }
  await runOperationalCommand("guest_report_resolve", { id: reportId, actor: resolvedBy, notes: closeNotes });
  const resolved = await getGuestCleanlinessReportById(reportId);
  if (resolved.status !== "resolved") throw Object.assign(new Error("Guest report resolution did not complete."), { status: 409 });
  return resolved;
}

async function ensureSystemFeedbackSchema() {
  if (feedbackSchemaEnsured) return;
  if (feedbackSchemaEnsurePromise) return feedbackSchemaEnsurePromise;
  feedbackSchemaEnsurePromise = (async () => {
    const rows = await runReadOnlySql(`
      select
        to_regclass('public.system_feedback_items') is not null as table_present,
        exists (
          select 1 from information_schema.columns
          where table_schema = 'public'
            and table_name = 'system_feedback_items'
            and column_name = 'metadata_json'
        ) as metadata_column_present
    `);
    if (!rows?.[0]?.table_present || !rows?.[0]?.metadata_column_present) {
      throw new Error("Required table public.system_feedback_items is missing or incomplete. Apply source-controlled migrations.");
    }
    feedbackSchemaEnsured = true;
  })();
  try {
    await feedbackSchemaEnsurePromise;
  } finally {
    feedbackSchemaEnsurePromise = null;
  }
}

function normalizeFeedbackCategory(value) {
  const category = String(value || "other").trim().toLowerCase().replace(/[^a-z0-9_ -]/g, "").replace(/\s+/g, "_");
  return category || "other";
}

function normalizeFeedbackPriority(value) {
  const priority = String(value || "normal").trim().toLowerCase();
  if (["low", "normal", "high", "urgent"].includes(priority)) return priority;
  return "normal";
}

function getFeedbackPublicOrigin() {
  return String(process.env.FEEDBACK_PUBLIC_BASE_URL || process.env.PUBLIC_BASE_URL || process.env.SCHEDULE_PUBLIC_BASE_URL || "https://memphis-zoo-mcp.onrender.com").replace(/\/+$/, "");
}

function buildSystemFeedbackAckUrl(feedbackId) {
  const id = String(feedbackId || "");
  const token = signFeedbackLinkToken(id, "ack");
  const suffix = token ? `?token=${encodeURIComponent(token)}` : "";
  return `${getFeedbackPublicOrigin()}/feedback-api/acknowledge/${encodeURIComponent(id)}${suffix}`;
}

function buildSystemFeedbackImageUrl(feedbackId) {
  const id = String(feedbackId || "");
  const token = signFeedbackLinkToken(id, "image");
  const suffix = token ? `?token=${encodeURIComponent(token)}` : "";
  return `${getFeedbackPublicOrigin()}/feedback-api/image/${encodeURIComponent(id)}${suffix}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[ch]));
}

function getSystemFeedbackMetadata(item) {
  const value = item?.metadata_json;
  if (value && typeof value === "object") return value;
  if (typeof value === "string") {
    try { return JSON.parse(value); } catch { return {}; }
  }
  return {};
}

function validateSystemFeedbackImageAttachment(input) {
  if (!input) return null;
  if (typeof input !== "object" || Array.isArray(input)) throw new Error("image_attachment must be an object.");
  const dataUrl = String(input.data_url || input.dataUrl || "").trim();
  const type = String(input.type || input.mime_type || "").trim().toLowerCase();
  const name = String(input.name || input.filename || "feedback-image").replace(/[\r\n]/g, " ").trim().slice(0, 180) || "feedback-image";
  const dataUrlMatch = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([a-z0-9+/=\s]+)$/i);
  if (!dataUrlMatch) throw new Error("image_attachment must be a base64 data URL for png, jpg, webp, or gif.");
  const mimeType = (type && type.startsWith("image/") ? type : dataUrlMatch[1]).replace("image/jpg", "image/jpeg");
  const base64 = dataUrlMatch[2].replace(/\s+/g, "");
  const size = Number(input.size || Math.floor((base64.length * 3) / 4)) || 0;
  if (size > FEEDBACK_IMAGE_MAX_BYTES) throw new Error("image_attachment is too large. Maximum size is 5 MB.");
  const body = Buffer.from(base64, "base64");
  const signatures = {
    "image/png": (value) => value.length >= 8 && value.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])),
    "image/jpeg": (value) => value.length >= 3 && value[0] === 0xff && value[1] === 0xd8 && value[2] === 0xff,
    "image/gif": (value) => value.length >= 6 && ["GIF87a","GIF89a"].includes(value.subarray(0, 6).toString("ascii")),
    "image/webp": (value) => value.length >= 12 && value.subarray(0, 4).toString("ascii") === "RIFF" && value.subarray(8, 12).toString("ascii") === "WEBP",
  };
  if (!body.length || !signatures[mimeType]?.(body)) throw new Error("image_attachment content does not match its declared image type.");
  return {
    name,
    type: mimeType,
    size,
    base64,
    sha256: createHash("sha256").update(body).digest("hex"),
    uploaded_at: new Date().toISOString(),
  };
}

async function storeSystemFeedbackImageAttachment(operationId, imageAttachment, { assertActive = () => {} } = {}) {
  if (!imageAttachment) return null;
  if (!supabaseAdmin) throw new Error("Feedback image storage is not configured.");
  const extension = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
  }[imageAttachment.type] || "bin";
  const objectPath = `feedback/${operationId}/${imageAttachment.sha256}.${extension}`;
  const body = Buffer.from(String(imageAttachment.base64 || ""), "base64");
  if (!body.length || body.length > FEEDBACK_IMAGE_MAX_BYTES) throw new Error("image_attachment is empty or too large.");
  assertActive();
  const { error } = await supabaseAdmin.storage
    .from(FEEDBACK_IMAGE_BUCKET)
    .upload(objectPath, body, {
      contentType: imageAttachment.type,
      upsert: false,
      cacheControl: "private, max-age=3600",
    });
  if (error && !/already exists|duplicate/i.test(String(error.message || ""))) throw new Error(error.message || "Feedback image upload failed.");
  assertActive();
  return {
    name: imageAttachment.name,
    type: imageAttachment.type,
    size: body.length,
    sha256: imageAttachment.sha256,
    storage_bucket: FEEDBACK_IMAGE_BUCKET,
    storage_path: objectPath,
    uploaded_at: imageAttachment.uploaded_at,
  };
}

async function migrateLegacySystemFeedbackImageJob(job, mutationLease = {}) {
  const feedbackId = String(job?.source_id || "").trim();
  if (!isUuid(feedbackId)) throw new Error("Legacy feedback image job has an invalid feedback id.");
  const rows = await runReadOnlySql(`
    select id, operation_id, metadata_json
    from public.system_feedback_items
    where id = ${sqlLiteral(feedbackId)}::uuid
    limit 1
  `);
  const item = rows?.[0];
  if (!item) return { migrated: false, reason: "feedback_missing" };
  const metadata = getSystemFeedbackMetadata(item);
  const legacy = metadata?.image_attachment?.data_url;
  if (!legacy) return { migrated: false, reason: "already_migrated_or_no_image" };
  const validatedImage = validateSystemFeedbackImageAttachment(metadata.image_attachment);
  const storedImage = await storeSystemFeedbackImageAttachment(`legacy-${feedbackId}`, validatedImage, mutationLease);
  const updatedMetadata = { ...metadata, image_attachment: storedImage };
  mutationLease.assertActive?.();
  // The content-addressed object belongs to this original even if the
  // following write is uncertain. Another exact retry may already refer to it.
  await runOperationalCommand("feedback_legacy_image_migration", {
    id: feedbackId, metadata_json: updatedMetadata,
    storage_bucket: storedImage.storage_bucket, storage_path: storedImage.storage_path,
  });
  return { migrated: true, feedback_id: feedbackId };
}

registerOperationalNotificationJobHandler("feedback_image_migration", migrateLegacySystemFeedbackImageJob);
registerOperationalNotificationJobHandler(INSPECTION_FEEDBACK_JOB, createInspectionFeedbackHandler({ runRpc, backendSecret: offlineAuthoritySecret }));

function summarizeSystemFeedback({ category, priority, message, hubContext, submittedBy }) {
  const cleanMessage = String(message || "").replace(/\s+/g, " ").trim();
  const clipped = cleanMessage.length > 220 ? `${cleanMessage.slice(0, 217)}...` : cleanMessage;
  const who = submittedBy ? ` from ${submittedBy}` : "";
  return `${priority.toUpperCase()} ${category.replace(/_/g, " ")} feedback${who} via ${hubContext}: ${clipped}`;
}

async function createSystemFeedbackItem(payload = {}, { revalidate, assertActive }) {
  async function requireCurrent() {
    assertActive?.();
    await revalidate();
    assertActive?.();
  }
  const normalized = normalizeFeedbackInput(payload);
  const { category, priority, message, submittedBy, hubContext, deviceId, pageUrl } = normalized;
  const identityVerification = payload.identity_verification && typeof payload.identity_verification === "object"
    && !Array.isArray(payload.identity_verification)
    ? payload.identity_verification
    : { status: "unverified", kind: "public_anonymous" };
  const feedbackId = randomUUID();
  const operationId = String(payload.operation_id || payload.operationId || "").trim();
  if (!isUuid(operationId)) throw Object.assign(new Error("operation_id must be a UUID."), { status: 422 });
  const validatedImage = validateSystemFeedbackImageAttachment(payload.image_attachment || payload.image || null);
  const requestFingerprint = stableRequestFingerprint({
    category,
    priority,
    message,
    submittedBy,
    hubContext,
    deviceId,
    pageUrl,
    identityVerification,
    imageSha256: validatedImage?.sha256 || null,
  });
  const existingRows = await runReadOnlySql(`
    select id, operation_id, request_fingerprint, category, priority, message, submitted_by,
           hub_context, device_id, page_url, status, summary, notification_status,
           notified_ops_count, last_feedback_reminder_at, feedback_reminder_count,
           acknowledged_at, acknowledged_by, metadata_json, created_at, updated_at
    from public.system_feedback_items
    where operation_id = ${sqlLiteral(operationId)}::uuid
    limit 1
  `);
  if (Array.isArray(existingRows) && existingRows.length) {
    if (existingRows[0].request_fingerprint && existingRows[0].request_fingerprint !== requestFingerprint) {
      throw Object.assign(new Error("operation_id conflicts with another feedback submission."), { status: 409 });
    }
    return { ...existingRows[0], newly_inserted: false };
  }
  await requireCurrent();
  const imageAttachment = await storeSystemFeedbackImageAttachment(operationId, validatedImage, { assertActive });
  await requireCurrent();
  const metadata = {
    submitted_via: "system_feedback",
    user_agent: String(payload.user_agent || "").slice(0, 500) || null,
    page_title: String(payload.page_title || "").slice(0, 200) || null,
    identity_verification: identityVerification,
    image_attachment: imageAttachment,
  };
  const summary = summarizeSystemFeedback({ category, priority, message, hubContext, submittedBy });
  const command = {
    id: feedbackId, operation_id: operationId, request_fingerprint: requestFingerprint,
    category, priority, message, submitted_by: submittedBy, hub_context: hubContext,
    device_id: deviceId, page_url: pageUrl, summary, metadata_json: metadata,
  };
  assertActive?.();
  if (hubContext === "employee") {
    // The fixed database entry locks and rechecks the current original
    // assignment in the same transaction as feedback_create.
    await runRpc("custodial_feedback_create_current_employee", { p_payload: command });
  } else {
    await runOperationalCommand("feedback_create", command);
  }
  // A failed mutation/readback cannot disown the original's private object.
  // A concurrent admitted retry can still publish its exact reference.
  const rows = await runReadOnlySql(`
    select id, operation_id, request_fingerprint, category, priority, message, submitted_by, hub_context, device_id, page_url,
           status, summary, notification_status, notified_ops_count, last_feedback_reminder_at,
           feedback_reminder_count, acknowledged_at, acknowledged_by, metadata_json, created_at, updated_at
    from public.system_feedback_items
    where operation_id = ${sqlLiteral(operationId)}::uuid
    limit 1
  `);
  if (!Array.isArray(rows) || !rows.length) throw new Error("System feedback could not be created.");
  if (rows[0].request_fingerprint && rows[0].request_fingerprint !== requestFingerprint) {
    throw Object.assign(new Error("operation_id conflicts with another feedback submission."), { status: 409 });
  }
  return { ...rows[0], newly_inserted: rows[0].id === feedbackId };
}

function buildSystemFeedbackNotificationBody(item, { reminder = false } = {}) {
  const category = String(item.category || "feedback").replace(/_/g, " ");
  const who = item.submitted_by ? ` Submitted by: ${item.submitted_by}.` : "";
  const device = item.device_id ? ` Device: ${item.device_id}.` : "";
  const image = getSystemFeedbackMetadata(item).image_attachment ? ` Image: ${buildSystemFeedbackImageUrl(item.id)}.` : "";
  const ack = item.id ? ` Acknowledge: ${buildSystemFeedbackAckUrl(item.id)}.` : "";
  const prefix = reminder ? "Reminder: unacknowledged program feedback is still open." : "Program feedback submitted.";
  return `${prefix} Priority: ${String(item.priority || "normal").toUpperCase()}. Category: ${category}. Hub: ${item.hub_context || "unknown"}.${who}${device}${image}${ack} Message: ${item.message}`.trim();
}

async function notifySystemFeedbackRecipients({ item, opsRecipients, memphisUserId, reminder = false }) {
  const notified = { ops_count: 0, errors: [] };
  const body = buildSystemFeedbackNotificationBody(item, { reminder });
  const eligibleRecipients = (opsRecipients || []).filter((ops) => isUuid(ops.user_id));
  const sendResults = await Promise.allSettled(eligibleRecipients.map(async (ops) => {
    const thread = await runRpc("msg_get_or_create_direct_thread", { p_user_a: memphisUserId, p_user_b: ops.user_id });
    await runRpc("msg_send_message", {
      p_thread_id: thread.id,
      p_sender_user_id: memphisUserId,
      p_body: body,
      p_message_type: "bot_response",
      p_metadata_json: {
        channel: "memphis",
        source: "system_feedback",
        feedback_id: item.id,
        priority: item.priority,
        category: item.category,
        reminder,
      },
    });
    return ops;
  }));
  for (let i = 0; i < eligibleRecipients.length; i++) {
    const result = sendResults[i];
    if (result.status === "fulfilled") {
      notified.ops_count += 1;
    } else {
      notified.errors.push({ user_id: eligibleRecipients[i].user_id, error: result.reason?.message || "notification_failed" });
    }
  }

  await runOperationalCommand("feedback_notification", {
    id: item.id,
    notification_status: eligibleRecipients.length === 0 ? "failed" : (notified.errors.length === 0 ? "sent" : (notified.ops_count ? "partial" : "failed")),
    notified_ops_count: Number(notified.ops_count || 0), reminder_increment: reminder ? 1 : 0,
    notification_errors: notified.errors,
  });

  return notified;
}

async function listSystemFeedbackItems({ status, priority, hubContext, limit = 100 } = {}) {
  const filters = [];
  if (status) filters.push(`status = ${sqlLiteral(String(status).trim().toLowerCase())}`);
  if (priority) filters.push(`priority = ${sqlLiteral(normalizeFeedbackPriority(priority))}`);
  if (hubContext) filters.push(`hub_context = ${sqlLiteral(String(hubContext).trim().toLowerCase())}`);
  const where = filters.length ? `where ${filters.join(" and ")}` : "";
  const rows = await runReadOnlySql(`
    select id, category, priority, message, submitted_by, hub_context, device_id, page_url,
           status, summary, notification_status, notified_ops_count, last_feedback_reminder_at,
           feedback_reminder_count, acknowledged_at, acknowledged_by, metadata_json, created_at, updated_at,
           public.custodial_feedback_triage_version(status,updated_at) as triage_version
    from public.system_feedback_items
    ${where}
    order by created_at desc
    limit ${Math.max(1, Math.min(500, Number(limit) || 100))}
  `);
  return Array.isArray(rows) ? rows : [];
}

async function getSystemFeedbackItemById(feedbackId) {
  if (!isUuid(feedbackId)) throw new Error("feedback id is invalid.");
  const rows = await runReadOnlySql(`
    select id, category, priority, message, submitted_by, hub_context, device_id, page_url,
           status, summary, notification_status, notified_ops_count, last_feedback_reminder_at,
           feedback_reminder_count, acknowledged_at, acknowledged_by, metadata_json, created_at, updated_at,
           public.custodial_feedback_triage_version(status,updated_at) as triage_version
    from public.system_feedback_items
    where id = ${sqlLiteral(feedbackId)}::uuid
    limit 1
  `);
  if (!Array.isArray(rows) || !rows.length) throw new Error("System feedback item not found.");
  return rows[0];
}

async function acknowledgeSystemFeedbackItem(feedbackId, acknowledgedBy = "ops_manager") {
  if (!isUuid(feedbackId)) throw new Error("feedback id is invalid.");
  const actor = String(acknowledgedBy || "ops_manager").trim().slice(0, 120) || "ops_manager";
  await runOperationalCommand("feedback_status", {
    id: feedbackId, status: "acknowledged", actor, metadata_patch: { acknowledged_via: "feedback-api" },
  });
  return getSystemFeedbackItemById(feedbackId);
}

async function listSystemFeedbackReminderDueItems({ limit = 25 } = {}) {
  const rows = await runReadOnlySql(`
    select id, category, priority, message, submitted_by, hub_context, device_id, page_url,
           status, summary, notification_status, notified_ops_count, last_feedback_reminder_at,
           feedback_reminder_count, acknowledged_at, acknowledged_by, metadata_json, created_at, updated_at
    from public.system_feedback_items
    where status not in ('acknowledged', 'resolved', 'closed', 'reminder_exhausted')
      and feedback_reminder_count < ${Number(FEEDBACK_REMINDER_MAX_COUNT)}
      and (last_feedback_reminder_at is null or last_feedback_reminder_at <= now() - interval '10 minutes')
    order by coalesce(last_feedback_reminder_at, created_at) asc
    limit ${Math.max(1, Math.min(100, Number(limit) || 25))}
  `);
  return Array.isArray(rows) ? rows : [];
}

async function markSystemFeedbackReminderExhausted(item, reason = "max_reminders_reached") {
  if (!item?.id) return null;
  await runOperationalCommand("feedback_reminder_exhausted", { id: item.id, reason });
  return { ...item, status: "reminder_exhausted" };
}

async function runSystemFeedbackReminderSweep() {
  // Dashboard-only: reminders are surfaced via the dashboard, not via Messenger.
  // The schema and reminder-count logic exist for future activation, but the
  // contract test explicitly requires that this sweep does NOT send messages.
  if (feedbackReminderSweepInFlight) return { ok: true, skipped: "in_flight" };
  feedbackReminderSweepInFlight = true;
  try {
    await ensureSystemFeedbackSchema();
    return { ok: true, checked: 0, reminded: 0, skipped: "dashboard_only" };
  } finally {
    feedbackReminderSweepInFlight = false;
  }
}

async function runPublicDashboardSummary({ includeProtectedTicketNote = false } = {}) {
  const [snapshotRows, locationRows, ticketRows, verifiedCheckRows] = await runReadOnlySnapshot([
    `
      select snapshot_at, operational_day_start, active_sessions, pending_submit_sessions, closed_sessions_today, open_ticket_count,
             overdue_locations, due_soon_locations, in_progress_locations, active_locations, operational_day_start::text as operational_day_start_text
      from public.v_admin_health_snapshot
      order by snapshot_at desc
      limit 1
    `,
    `
      select location.location_id, location.location_code, location.location_name, location.location_type, location.form_type,
             location.latest_employee_name, location.latest_completed_at, location.latest_checked_at,
             location.latest_completed_session_id, location.latest_completed_session_uuid,
             location.latest_completed_at_display, location.services_performed, location.open_ticket_count,
             location.status_code, location.status_color, location.duration_display,
             location.open_session_status, location.open_session_uuid, location.open_session_device_identifier,
             location.open_session_employee_name, location.open_session_started_at_display,
             original_completion.latest_original_completion
      from public.v_location_dashboard_status as location
      left join custodial_release_identity.read_current_original_dashboard_completions_v1() as original_completion
        on original_completion.location_id = location.location_id
       and location.latest_completed_session_uuid = (original_completion.latest_original_completion->>'session_uuid')
      order by case location.status_color when 'red' then 1 when 'yellow' then 2 when 'blue' then 3 when 'green' then 4 when 'black' then 5 else 9 end,
               location.open_ticket_count desc, location.location_name
    `,
    `
      select ticket_id, location_code, location_name, maintenance_issue, reported_by, fixture_type, fixture_identifier, issue_source,
             ${includeProtectedTicketNote ? "issue_payload->'top_level_note' as recorded_issue_note," : ""}
             out_of_order, date_submitted_display, created_at_display
      from public.v_open_maintenance_tickets
      order by date_submitted desc nulls last, created_at desc nulls last, location_code
    `,
    `
      select location_id,latest_verified_check_at,latest_verified_checker_name,
             latest_verified_check_session_uuid,latest_verified_check_completion_id
      from custodial_release_identity.read_current_verified_dashboard_checks_v1()
    `,
  ]);

  const snapshot = Array.isArray(snapshotRows) && snapshotRows.length ? snapshotRows[0] : {};
  const locations = Array.isArray(locationRows) ? locationRows : [];
  const tickets = Array.isArray(ticketRows) ? ticketRows.map(({ recorded_issue_note, ...ticket }) => {
    // The current completion form's Other issue label retains its explanatory
    // note in protected ticket evidence. Display that existing text without
    // exposing the raw payload or changing the authoritative category/history.
    if (includeProtectedTicketNote && typeof ticket.maintenance_issue === "string" && ticket.maintenance_issue.trim().toLowerCase() === "other issue"
      && typeof recorded_issue_note === "string" && recorded_issue_note.trim()) {
      ticket.maintenance_issue = `${ticket.maintenance_issue}: ${recorded_issue_note.trim()}`.slice(0, 500);
    }
    return ticket;
  }) : [];
  const verifiedChecks = new Map((Array.isArray(verifiedCheckRows) ? verifiedCheckRows : [])
    .map((row) => [String(row.location_id || "").toLowerCase(), row]));
  const locationsWithVerifiedChecks = locations.map((row) => ({
    ...row,
    ...(verifiedChecks.get(String(row.location_id || "").toLowerCase()) || {}),
    // The original must come from the same SQL projection and exact latest session.
    // A newer check-only receipt selected by the protected reader is unavailable here.
    latest_original_completion: row.latest_original_completion?.location_id === row.location_id
      && row.latest_original_completion?.session_uuid === row.latest_completed_session_uuid
      && hasCanonicalCompletionSelection(row.latest_original_completion)
      ? row.latest_original_completion : null,
  }));
  return {
    snapshot,
    meta: {
      app: "memphis-zoo-mcp",
      version: APP_VERSION,
      release_id: RELEASE_ID,
      contracts: {
        scan: SCAN_CONTRACT_VERSION,
        dashboard: DASHBOARD_CONTRACT_VERSION,
        messaging: MESSAGING_CONTRACT_VERSION,
        schedule: SCHEDULE_CONTRACT_VERSION,
        events: EVENTS_CONTRACT_VERSION,
      },
      generated_at: new Date().toISOString(),
    },
    restrooms: locationsWithVerifiedChecks.filter((row) => String(row.location_type || row.form_type || "").toLowerCase() === "restroom"),
    exhibits: locationsWithVerifiedChecks.filter((row) => String(row.location_type || row.form_type || "").toLowerCase() !== "restroom"),
    open_tickets: tickets,
  };
}

async function runCanaryChecks() {
  const checks = {};
  const failures = [];

  async function safeCheck(name, fn) {
    try {
      const result = await fn();
      checks[name] = { ok: true, ...result };
      return true;
    } catch (error) {
      const message = error?.message || String(error);
      checks[name] = { ok: false, error: message };
      failures.push(`${name}: ${message}`);
      return false;
    }
  }

  await safeCheck("restroom_scan_state", async () => {
    const state = await runRpc("tool_get_location_scan_state", {
      p_location_code: CANARY_RESTROOM_CODE,
      p_device_id: HEALTH_PROBE_DEVICE_ID,
    });
    if (!state || state.location_code !== CANARY_RESTROOM_CODE) throw new Error("restroom scan state missing expected location code");
    if (String(state.form_type || state.location_type || "").toLowerCase() !== "restroom") throw new Error(`expected restroom form_type, got ${state.form_type || state.location_type || "unknown"}`);
    return { location_code: state.location_code, form_type: state.form_type || null, location_type: state.location_type || null, suggested_action: state.suggested_action || null };
  });

  await safeCheck("exhibit_scan_state", async () => {
    const state = await runRpc("tool_get_location_scan_state", {
      p_location_code: CANARY_EXHIBIT_CODE,
      p_device_id: HEALTH_PROBE_DEVICE_ID,
    });
    if (!state || state.location_code !== CANARY_EXHIBIT_CODE) throw new Error("exhibit scan state missing expected location code");
    if (String(state.form_type || state.location_type || "").toLowerCase() !== "exhibit") throw new Error(`expected exhibit form_type, got ${state.form_type || state.location_type || "unknown"}`);
    return { location_code: state.location_code, form_type: state.form_type || null, location_type: state.location_type || null, suggested_action: state.suggested_action || null };
  });

  await safeCheck("dashboard_summary", async () => {
    const summary = await runPublicDashboardSummary();
    if (!summary || !summary.meta || summary.meta.version !== APP_VERSION) throw new Error("dashboard summary missing expected meta version");
    if (!Array.isArray(summary.restrooms) || !Array.isArray(summary.exhibits) || !Array.isArray(summary.open_tickets)) throw new Error("dashboard summary missing expected arrays");
    const restroomFound = summary.restrooms.some((row) => row.location_code === CANARY_RESTROOM_CODE);
    const exhibitFound = summary.exhibits.some((row) => row.location_code === CANARY_EXHIBIT_CODE);
    if (!restroomFound) throw new Error(`restroom canary ${CANARY_RESTROOM_CODE} not found in restroom rows`);
    if (!exhibitFound) throw new Error(`exhibit canary ${CANARY_EXHIBIT_CODE} not found in exhibit rows`);
    return { restrooms_count: summary.restrooms.length, exhibits_count: summary.exhibits.length, open_tickets_count: summary.open_tickets.length };
  });

  await safeCheck("open_session_consistency", async () => {
    const rows = await runReadOnlySql(`
      select count(*)::int as inconsistent_count
      from public.v_location_dashboard_status
      where (open_session_status in ('active','pending_submit') and open_session_employee_name is null)
         or (open_session_status is null and open_session_employee_name is not null)
    `);
    const inconsistentCount = Array.isArray(rows) && rows.length ? Number(rows[0].inconsistent_count || 0) : 0;
    if (inconsistentCount !== 0) throw new Error(`found ${inconsistentCount} inconsistent open session rows`);
    return { inconsistent_count: inconsistentCount };
  });

  await safeCheck("ticket_count_consistency", async () => {
    const rows = await runReadOnlySql(`
      select
        (select count(*)::int from public.v_open_maintenance_tickets) as view_count,
        (select count(*)::int from public.maintenance_tickets where status = 'open') as table_count
    `);
    const row = Array.isArray(rows) && rows.length ? rows[0] : {};
    const viewCount = Number(row.view_count || 0);
    const tableCount = Number(row.table_count || 0);
    if (viewCount !== tableCount) throw new Error(`ticket counts differ: view=${viewCount}, table=${tableCount}`);
    return { view_count: viewCount, table_count: tableCount };
  });

  return {
    ok: failures.length === 0,
    checks,
    failure_count: failures.length,
    failures,
  };
}

function createMcpServer({ readOnly = false, advertiseOAuth = false } = {}) {
  return createCanonicalMcpServer({
    name: process.env.APP_NAME,
    version: RELEASE_ID,
    releaseId: RELEASE_ID,
    backendCommitSha: BACKEND_COMMIT_SHA,
    readOnly,
    // A tokenless request gets every manifest read tool. When OAuth is
    // available the same mixed tool list also advertises guarded writes so a
    // write attempt can trigger linking without ever executing anonymously.
    includePrivilegedTools: !readOnly || advertiseOAuth,
    allowNoAuth: advertiseOAuth || mcpReadOnlyNoAuthEnabled,
    oauth: advertiseOAuth
      ? {
          enabled: true,
          scopes: selfContainedMcpOAuth.config.scopes,
          challenge: buildMcpBearerChallenge(selfContainedMcpOAuth.config),
        }
      : { enabled: false },
  });
}

app.use("/custodial-leadership-api",createCustodialLeadershipApiProxy({env:process.env}));
installSharedAuthRoutes(app, { setCors: setAdminApiCors, supabase: supabaseAdmin, trustedDeviceStore: opsTrustedDeviceStore });
installDeviceCredentialRoutes(app, {
  setCors: setAdminApiCors,
  supabase: supabaseAdmin,
  coverageSupabase: deviceCoverageClient,
  runReadOnlySql,
  requireOpsAuth: requireOpsManagerAuth,
  requireOpsWrite: requireOpsManagerWrite,
});
installRetainedNativeEvidenceRoute(app, { db: supabaseAdmin, runReadOnlySql });
// Fixed native-only custody, still behind the existing restore mutation gate.
// No development/production default client, legacy WORK writer or ordinary
// manager-cookie authentication substitutes for this explicit capability set.
const privateCustodyCredentialStore = createSupabaseDeviceCredentialStore(supabaseAdmin);
const privateCustodyReadOnlySql = createPrivateCustodyFixedReadOnlySql({ runSupabaseReadOnlySql, runReadOnlySql });
if (privateCustodyCredentialStore && supabaseAdmin) {
  installNativePrivateCustodyExchangeRoute(app, {
    env: process.env, store: privateCustodyCredentialStore,
    db: supabaseAdmin, runReadOnlySql: privateCustodyReadOnlySql,
    // Explicit compatible source pair only; no operational rollout or
    // already-issued QUERY replacement is authorized by this registration.
    originalQueryReply: 'bounded-original-frame-piece.v1',
  });
  installNativePrivateCustodyCurrentQueryRoute(app, {
    env: process.env, store: privateCustodyCredentialStore,
    runReadOnlySql: privateCustodyReadOnlySql,
  });
  installSameOriginalRecoveryTargetRoute(app, {
    env: process.env, store: privateCustodyCredentialStore,
    runReadOnlySql: privateCustodyReadOnlySql,
  });
  installSameOriginalRecoveryNativeChallengeComposition(app, {
    env: process.env, store: privateCustodyCredentialStore,
    runReadOnlySql: privateCustodyReadOnlySql, db: supabaseAdmin,
  });
  if (opsTrustedDeviceStore) {
    app.use('/admin-api/device-security/same-original-recovery', (req,res,next) => {
      setAdminApiCors(res,req);
      if(req.method==='OPTIONS')return res.sendStatus(200);
      next();
    });
    installSameOriginalRecoveryManagerComposition(app, {
      env: process.env, trustedDeviceStore: opsTrustedDeviceStore,
      securityStore: privateCustodyCredentialStore, db: supabaseAdmin,
    });
    app.use('/admin-api/device-security/original-inventory-separation', (req,res,next) => {
      setAdminApiCors(res,req);
      if(req.method==='OPTIONS')return res.sendStatus(200);
      next();
    });
    installOriginalInventorySeparationManagerComposition(app, {
      env: process.env, trustedDeviceStore: opsTrustedDeviceStore,
      securityStore: privateCustodyCredentialStore, db: supabaseAdmin,
    });
  }
} else {
  app.post('/device-auth/private-custody', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.originalUrl !== '/device-auth/private-custody')
      return res.status(404).json({ ok: false, error: 'native_private_custody_exact_path_required', state: 'DENIED' });
    return res.status(503).json({ ok: false, error: 'native_private_custody_auth_pending', state: 'PENDING_REVIEW' });
  });
  app.post('/device-auth/private-custody-current-read', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.originalUrl !== '/device-auth/private-custody-current-read')
      return res.status(404).json({ ok: false, error: 'native_private_custody_exact_path_required', state: 'DENIED' });
    return res.status(503).json({ ok: false, error: 'native_private_custody_auth_pending', state: 'PENDING_REVIEW' });
  });
}

// Production integrations are installed explicitly at their canonical route
// boundary. Startup must never depend on prototype interception or import-order
// side effects.
installLeadershipHttpRoutes(app, { supabase: supabaseAdmin });
installCustodialEmployeeAdminRoutes(app, { supabase: supabaseAdmin, requireEmployeeDeviceCredential });
const managerNotificationRuntime = installManagerNotificationRoutes(app, { supabase: supabaseAdmin });
app.get('/manager-notifications-api/history', requireOpsManagerAuth, makeManagerNotificationHistoryHandler({ db: supabaseAdmin }));
const employeeNotificationRuntime = installEmployeeNotificationRoutes(app, {
  supabase: supabaseAdmin,
  pushRuntime: managerNotificationRuntime,
  runReadOnlySql: async (sql) => runSupabaseReadOnlySql({ sql }).then((result) => result.rows),
  requireManager: requireOpsManagerWrite,
  registerOperationalJobHandler: registerOperationalNotificationJobHandler,
});
// The strict native protocol shares the established employee API boundary and
// global restore admission. A manager login or legacy device fallback is never
// accepted here; each native request still requires the exact device HMAC.
installNativeProviderRoutes(app, {
  db: supabaseAdmin,
  requireCurrentCredential: requireEmployeeDeviceCredential,
});
installOperationalAnalyticsRoutes(app, { supabase: supabaseAdmin });
app.get("/mcp-tools.json", requireOpsManagerAuth, (_req, res) => {
  res.status(200).json(getToolManifest({ includePlanned: true }));
});
app.get("/status/deep", requireOpsManagerAuth, (_req, res) => {
  const env = validateRuntimeEnv({ strict: false });
  res.status(env.ok ? 200 : 503).json({
    ok: env.ok,
    app: {
      name: process.env.APP_NAME || "memphis-zoo-mcp",
      version: RELEASE_ID,
      release_id: RELEASE_ID,
    },
    env,
    tools: getToolManifest({ includePlanned: true }),
    generated_at: new Date().toISOString(),
  });
});


app.use("/admin-api", (req, res, next) => { setAdminApiCors(res, req); if (req.method === "OPTIONS") { res.sendStatus(200); return; } next(); });
app.use("/admin-api/manual-events", createManualEventsRouter({runReadOnlySql,requireOpsManagerAuth,requireOpsManagerWrite}));
app.use("/admin-api/places", createPlacesAdminRouter({ client: supabaseAdmin, requireManagerWrite: requireOpsManagerWrite, runReadOnlySql, leadershipRecordBridge:createCustodialLeadershipRecordBridge({env:process.env}) }));
app.use("/dashboard-api", (req, res, next) => { setPublicDashboardCors(res, req); if (req.method === "OPTIONS") { res.sendStatus(200); return; } next(); });
app.use("/scan-api", (req, res, next) => { setScanApiCors(res, req); if (req.method === "OPTIONS") { res.sendStatus(200); return; } next(); });
app.use("/messaging-api", (req, res, next) => { setMessagingApiCors(res, req); if (req.method === "OPTIONS") { res.sendStatus(200); return; } next(); }, createMessagingRouter({ leadershipMessagingBridge:createCustodialLeadershipMessagingBridge({env:process.env}), runReadOnlySql, runRpc, buildHealthPayload, requireDeviceAccess: requireDeviceOrOpsAccess, requireOpsManagerAuth, registerOperationalJobHandler: registerOperationalNotificationJobHandler, appVersion: APP_VERSION, releaseId: RELEASE_ID, contractVersion: MESSAGING_CONTRACT_VERSION }));
app.use("/schedule-api", (req, res, next) => { setScheduleApiCors(res, req); if (req.method === "OPTIONS") { res.sendStatus(200); return; } next(); }, createScheduleRouter({ runReadOnlySql, runRpc, runCommand: runScheduleCommand, buildHealthPayload, requireAdminApiAuth: requireOpsManagerWrite, requireOpsManagerAuth, requireDeviceAccess: requireDeviceOrOpsAccess,
  revalidateDeviceAccess: request => authenticateDeviceCredentialRequest(request, {
    supabase:supabaseAdmin,runReadOnlySql,requireEnrolledCredential:true,readOnlyValidation:true,
  }), publicTrafficRateLimit: publicSubmissionRateLimit, appVersion: APP_VERSION, releaseId: RELEASE_ID, contractVersion: SCHEDULE_CONTRACT_VERSION }));
app.use("/guest-api", (req, res, next) => { setGuestApiCors(res, req); if (req.method === "OPTIONS") { res.sendStatus(200); return; } next(); });
app.use("/feedback-api", (req, res, next) => { setFeedbackApiCors(res, req); if (req.method === "OPTIONS") { res.sendStatus(200); return; } next(); });
app.use(
  "/gemini-api",
  (req, res, next) => { setGeminiApiCors(res, req); if (req.method === "OPTIONS") { res.sendStatus(200); return; } next(); },
  createGeminiConsoleRouter({
    leadershipBridge:createCustodialLeadershipGeminiBridge({env:process.env}),
    supabase: supabaseAdmin,
    runReadOnlySql,
    requireOpsManagerAuth,
    buildHealthPayload,
    appVersion: APP_VERSION,
    releaseId: RELEASE_ID,
    schemaFingerprint: buildReleaseManifest({ appVersion: APP_VERSION, releaseId: RELEASE_ID }).schema.fingerprint,
    backendCommit: BACKEND_COMMIT_SHA,
    frontendCommit: buildReleaseManifest({ appVersion: APP_VERSION, releaseId: RELEASE_ID }).frontend.commit_sha,
  }),
);
app.use("/dashboard-api/events", createEventsPublicRouter({ runReadOnlySql, buildHealthPayload, appVersion: APP_VERSION, releaseId: RELEASE_ID, maintenanceController: eventMaintenanceController }));
app.use(
  "/employee-events-api",
  (req, res, next) => {
    setMessagingApiCors(res, req);
    if (req.method === "OPTIONS") {
      res.sendStatus(200);
      return;
    }
    next();
  },
  createEventsEmployeeRouter({
    runReadOnlySql,
    appVersion: APP_VERSION,
    releaseId: RELEASE_ID,
    requireDeviceAccess: requireEmployeeEventsDeviceCredential,
    readSyncStatus: readOutlookEventSyncStatus,
    readSchools: readSharedSchoolSnapshot,
    revalidateDeviceAccess: request => authenticateDeviceCredentialRequest(request, {
      supabase:supabaseAdmin,runReadOnlySql,requireEnrolledCredential:true,readOnlyValidation:true,
    }),
  }),
);
app.use("/admin-api/events", retiredEventIntake);
app.use(["/version", "/release-manifest", "/scheduler-runtime-config", "/healthz", "/health", "/health/dependencies"], (req, res, next) => {
  setPublicDashboardCors(res, req);
  if (req.method === "OPTIONS") {
    res.sendStatus(200);
    return;
  }
  next();
});
app.get("/healthz", (_req, res) => {
  res.status(200).json({
    ok: true,
    process_alive: true,
    probe_scope: "process_liveness",
    dependencies_ready: null,
    release_id: RELEASE_ID,
    app_version: APP_VERSION,
  });
});
app.get("/version", (_req, res) => { setPublicDashboardCors(res, _req); res.status(200).json(buildHealthPayload("version")); });
app.get("/release-manifest", (_req, res) => { setPublicDashboardCors(res, _req); res.status(200).json(buildReleaseManifest({ appVersion: APP_VERSION, releaseId: RELEASE_ID, contracts: buildHealthPayload("contracts").contracts })); });
app.get("/scheduler-runtime-config", (req, res) => {
  setPublicDashboardCors(res, req);
  try {
    const publicUrl = staticWeeklyControlPlanePublicUrl();
    res.status(publicUrl ? 200 : 503).json({
      ok: Boolean(publicUrl),
      data: { configured: Boolean(publicUrl), public_url: publicUrl },
      meta: { version: APP_VERSION, release_id: RELEASE_ID },
      ...(publicUrl ? {} : { error: "The weekly scheduler service is not configured." }),
    });
  } catch (error) {
    res.status(503).json({ ok: false, data: { configured: false, public_url: null }, error: error.message });
  }
});
app.get(["/health", "/health/dependencies"], requireHealthDiagnostics(requireOpsManagerAuth), serveHealthDependencies);
app.get("/admin-api/release-monitor/dependencies", requireReleaseSchemaIdentityToken, serveHealthDependencies);
async function serveHealthDependencies(req, res) {
  res.setHeader('Cache-Control','private, no-store');
  setPublicDashboardCors(res, req);
  try {
    const canaryDeviceId = configuredReleaseCanaryDeviceId();
    const releaseMonitor = isReleaseMonitorRequest(req);
    // The privilege name is data. Keep SQL validation and the dedicated read-only transaction intact.
    const {rows} = await withReadOnlySnapshot(read => read(`
      select
        true as database_reachable,
        current_setting('transaction_read_only')::boolean as transaction_read_only,
        pg_has_role(current_user, 'custodial_application_reader', 'member') as dedicated_reader_member,
        exists(
          select 1 from pg_roles
          where rolname = current_user
            and not rolsuper
            and not rolbypassrls
            and not rolcreaterole
            and not rolcreatedb
        ) as reader_role_restricted,
        to_regclass('public.sessions') is not null as sessions_table,
        to_regclass('public.msg_messages') is not null as messages_table,
        to_regclass('public.operational_notification_jobs') is not null as notification_outbox_table,
        to_regclass('public.msg_message_audit') is not null as message_audit_table,
        to_regprocedure('public.tool_finish_session_exact(text,text,uuid,timestamp with time zone)') is not null as exact_finish_rpc,
        to_regprocedure('public.msg_ensure_ops_manager_user(uuid)') is not null as manager_messaging_rpc,
        exists(select 1 from pg_proc p cross join lateral aclexplode(p.proacl) acl
          join pg_roles r on r.oid=acl.grantee
          where p.oid=to_regprocedure('public.claim_operational_notification_jobs_v2(text,integer,integer,boolean)')
          and r.rolname='service_role') as worker_claim_rpc,
        (select count(*) = 3 from (values
          ('public.custodial_feedback_create_current_employee(jsonb)'),
          ('public.custodial_assign_employee_device_at_epoch(text,uuid,uuid,text,uuid,bigint)'),
          ('public.msg_set_memphis_thread_context_for_turn(uuid,uuid,uuid,text,text,text,text,date,text,jsonb)')
        ) as forward_routines(signature)
        where has_function_privilege('service_role',to_regprocedure(signature),$1::text)
          and not coalesce(has_function_privilege('anon',to_regprocedure(signature),$1::text),false)
          and not coalesce(has_function_privilege('authenticated',to_regprocedure(signature),$1::text),false)
        ) as current429_callers,
        ${inspectionCallerReadinessSql} as manager_inspection_callers,
        ${insightsDependencyReadinessSql} as insights_dependencies,
        ${releaseMonitor ? currentWeekScheduleReadinessSql + ' as current_week_schedule_ready,' : ''}
        (select count(*)::int from public.operational_notification_jobs where status in ('pending','leased')) as notification_backlog,
        (select count(*)::int from public.operational_notification_jobs where status = 'dead') as notification_dead_letters,
        (select count(*)::int from public.operational_notification_jobs where status = 'leased' and leased_until < now()) as expired_worker_leases,
        (select count(*)::int from public.operational_notification_jobs
          where status = 'leased' and leased_until < now() and attempts >= max_attempts) as exhausted_worker_leases
    `, ['EXECUTE']));
    const dependencies = rows?.[0] || {};
    let canaryPaused = null;
    let canaryControlInitialized = false;
    if (canaryDeviceId) {
      canaryPaused = await runRpc("custodial_release_canary_is_paused", {
        p_device_identifier: canaryDeviceId,
        p_backend_execution_secret: offlineAuthoritySecret(),
      });
      canaryControlInitialized = typeof canaryPaused === "boolean";
    }
    const requiredSchemaPresent = [
      "sessions_table",
      "messages_table",
      "notification_outbox_table",
      "message_audit_table",
      "exact_finish_rpc",
      "manager_messaging_rpc",
      "worker_claim_rpc",
      "current429_callers",
      "manager_inspection_callers",
      "insights_dependencies",
    ].every((key) => dependencies[key] === true);
    const readAuthorityReady = dependencies.transaction_read_only === true
      && dependencies.dedicated_reader_member === true
      && dependencies.reader_role_restricted === true;
    const canaryReady = !releaseCanaryConfigurationRequired()
      || (Boolean(canaryDeviceId) && canaryControlInitialized && canaryPaused === false);
    const deviceCredentialSecret = await getDeviceCredentialSecretReadiness({ supabase: supabaseAdmin, env: process.env });
    const ok = dependencies.database_reachable === true
      && readAuthorityReady
      && requiredSchemaPresent
      && (!releaseMonitor || dependencies.current_week_schedule_ready === true)
      && canaryReady
      && deviceCredentialSecret.ready === true;
    res.status(ok ? 200 : 503).json(healthResponse(req, buildHealthPayload("dependencies", {
      ok,
      process_alive: true,
      database_reachable: dependencies.database_reachable === true,
      read_authority_ready: readAuthorityReady,
      required_schema_present: requiredSchemaPresent,
      current429_callers_ready: dependencies.current429_callers === true,
      insights_dependencies_ready: dependencies.insights_dependencies === true,
      manager_inspection_callers_ready: dependencies.manager_inspection_callers === true,
      ...(releaseMonitor ? {current_week_schedule_ready: dependencies.current_week_schedule_ready === true} : {}),
      release_canary: {
        configured: Boolean(canaryDeviceId),
        device_identifier: canaryDeviceId,
        control_initialized: canaryControlInitialized,
        paused: canaryPaused,
      },
      device_credential_secret: deviceCredentialSecret,
      worker: {
        durable_database_leases: dependencies.worker_claim_rpc === true,
        backlog: Number(dependencies.notification_backlog || 0),
        dead_letters: Number(dependencies.notification_dead_letters || 0),
        expired_leases: Number(dependencies.expired_worker_leases || 0),
        exhausted_leases: Number(dependencies.exhausted_worker_leases || 0),
      },
      schema_fingerprint: buildReleaseManifest({ appVersion: APP_VERSION, releaseId: RELEASE_ID }).schema.fingerprint,
    })));
  } catch (error) {
    res.status(503).json(healthResponse(req, buildHealthPayload("dependencies", {
      ok: false,
      process_alive: true,
      database_reachable: false,
      required_schema_present: false,
      error: "Dependency verification failed.",
    })));
  }
}
app.get("/admin-api/health", requireOpsManagerAuth, (_req, res) => { res.status(200).json(buildHealthPayload("admin", { authenticated: true })); });
app.post("/admin-api/release-canary-rollback", requireOpsManagerWrite, async (req, res) => {
  try {
    const action = String(req.body?.action || "").trim();
    const reason = String(req.body?.reason || "").trim();
    const canaryDeviceId = configuredReleaseCanaryDeviceId();
    if (!canaryDeviceId) {
      throw Object.assign(new Error("No physical release canary is configured."), { status: 503, code: "release_canary_not_configured" });
    }
    if (!["pause_canary", "resume_canary", "restore_authority"].includes(action) || !reason) {
      throw Object.assign(new Error("action, reason, and the configured physical canary are required."), { status: 422 });
    }
    let authoritativeHealth;
    try {
      authoritativeHealth = await collectBackendAuthorityHealth();
    } catch (error) {
      // A missing or failing authoritative RPC is the reason this post-
      // enforcement safety control exists. Preserve its bounded evidence;
      // never route to a legacy/direct-SQL writer.
      authoritativeHealth = { ok: false, code: error?.code || "authority_probe_failed", message: String(error?.message || "authority probe failed") };
    }
    if (action === "resume_canary" && authoritativeHealth?.ok !== true) {
      throw Object.assign(new Error("The physical release canary cannot resume until database authority and scan RPC transport are healthy."), {
        status: 503,
        code: "release_canary_health_not_ready",
      });
    }
    const control = await runRpc("custodial_control_release_canary", {
      p_manager_id: offlineAuthorityManagerId(req), p_request_id: requiredRequestOperationId(req),
      p_device_identifier: canaryDeviceId, p_action: action, p_reason: reason, p_authoritative_health: authoritativeHealth,
      p_backend_execution_secret: offlineAuthoritySecret(),
    });
    if (action === "restore_authority") {
      authoritativeHealth = await collectBackendAuthorityHealth();
    }
    res.status(200).json({ ok: true, ...control, authoritative_health: authoritativeHealth });
  } catch (error) {
    const failure = authorityHttpFailure(error, "Canary rollback control is unavailable.");
    res.status(failure.status).json(failure.body);
  }
});
app.get("/admin-api/release-schema-identity", requireReleaseSchemaIdentityToken, async (_req, res) => {
  try {
    // This endpoint is intentionally authenticated and uses only the shared
    // SELECT-only executor. It reports a fingerprint calculated from the
    // connected catalog, never the source target fingerprint.
    const observed = await observeProductionSchemaIdentity();
    res.status(200).json({ ok: true, ...observed });
  } catch (error) {
    res.status(503).json({ ok: false, error: "Production schema identity observation failed." });
  }
});
app.get("/dashboard-api/health", (_req, res) => { res.status(200).json(buildHealthPayload("dashboard")); });
app.get("/schedule-api/health", (_req, res) => { res.status(200).json(buildHealthPayload("schedule", { contract_version: SCHEDULE_CONTRACT_VERSION })); });
app.get("/guest-api/health", (_req, res) => { res.status(200).json(buildHealthPayload("guest_reports", { contract_version: GUEST_REPORTS_CONTRACT_VERSION })); });
app.get("/feedback-api/health", (_req, res) => { res.status(200).json(buildHealthPayload("feedback", { contract_version: FEEDBACK_CONTRACT_VERSION })); });
app.get("/feedback-api/image/:feedbackId", requireFeedbackSignedLinkOrOps("image"), async (req, res) => {
  try {
    await ensureSystemFeedbackSchema();
    const item = await getSystemFeedbackItemById(String(req.params.feedbackId || ""));
    const image = getSystemFeedbackMetadata(item).image_attachment;
    if (image?.storage_bucket && image?.storage_path) {
      if (!supabaseAdmin) throw new Error("Feedback image storage is not configured.");
      const { data, error } = await supabaseAdmin.storage
        .from(String(image.storage_bucket))
        .download(String(image.storage_path));
      if (error) throw new Error(error.message || "Feedback image download failed.");
      const arrayBuffer = await data.arrayBuffer();
      res.setHeader("Content-Type", String(image.type || data.type || "application/octet-stream"));
      res.setHeader("Cache-Control", "no-store");
      res.status(200).send(Buffer.from(arrayBuffer));
      return;
    }
    const dataUrl = String(image?.data_url || "");
    const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([a-z0-9+/=\s]+)$/i);
    if (!match) {
      res.status(404).send("No feedback image found.");
      return;
    }
    const body = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    res.setHeader("Content-Type", match[1].replace("image/jpg", "image/jpeg"));
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(body);
  } catch (error) {
    res.status(404).send(error?.message || "Feedback image lookup failed");
  }
});
app.get("/feedback-api/acknowledge/:feedbackId", requireFeedbackSignedLinkOrOps("ack"), async (req, res) => {
  try {
    await ensureSystemFeedbackSchema();
    const item = await getSystemFeedbackItemById(String(req.params.feedbackId || ""));
    const token = String(req.query.token || "");
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Confirm feedback acknowledgement</title><style>body{font-family:Arial,sans-serif;background:#111827;color:#f8fafc;display:grid;place-items:center;min-height:100vh;margin:0}.card{max-width:620px;padding:28px;border-radius:24px;background:rgba(8,17,29,.92);border:1px solid rgba(255,255,255,.14)}button{min-height:48px;border:0;border-radius:999px;padding:0 20px;background:#84c341;color:#102106;font-weight:900}</style></head><body><main class="card"><h1>Confirm acknowledgement</h1><p>${escapeHtml(item.summary || item.message || item.id)}</p><form method="post"><input type="hidden" name="token" value="${escapeHtml(token)}"><button type="submit">Acknowledge feedback</button></form></main></body></html>`);
  } catch (error) {
    res.status(404).send(error?.message || "Feedback acknowledgement failed");
  }
});
app.post("/feedback-api/acknowledge/:feedbackId", requireFeedbackSignedLinkOrOps("ack"), async (req, res) => {
  try {
    await ensureSystemFeedbackSchema();
    const actor = req.feedbackSignedLink
      ? "confirmed_signed_feedback_link"
      : String(req.memphisAuth?.manager_display_name || req.memphisAuth?.manager_id || "ops_manager");
    const item = await acknowledgeSystemFeedbackItem(String(req.params.feedbackId || ""), actor);
    if (/application\/json/i.test(String(req.get("accept") || "")) || /application\/json/i.test(String(req.get("content-type") || ""))) {
      res.status(200).json({ ok: true, data: item, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: FEEDBACK_CONTRACT_VERSION } });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(200).send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Feedback acknowledged</title></head><body><main><h1>Feedback acknowledged</h1><p>${escapeHtml(item.summary || item.id)}</p></main></body></html>`);
  } catch (error) {
    res.status(500).json({ ok: false, error: error?.message || "Feedback acknowledgement failed" });
  }
});
app.post("/feedback-api/reminders/run", async (req, res) => {
  try {
    if (!requireFeedbackReminderSecret(req, res)) return;
    const result = await runSystemFeedbackReminderSweep();
    res.status(200).json({ ok: true, data: result, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: FEEDBACK_CONTRACT_VERSION } });
  } catch (error) {
    res.status(500).json({ ok: false, error: error?.message || "Feedback reminder sweep failed" });
  }
});
// One original parsed body/header transcript; re-authentication after awaits
// may refuse a changed actor but may never adopt another actor's cached data.
function feedbackSubmissionActor(req) {
  const d=req.memphisDevice||{},c=req.memphisDeviceCredential||{},m=req.memphisAuth||{};
  return JSON.stringify([m.manager_id||null,m.credential_id||null,
    req.memphisDeviceAuth?.credentialed===true,d.canonical_device_pk||null,
    d.canonical_device_id||d.device_id||null,d.assigned_employee_id||d.employee_id||null,
    d.assignment_epoch==null?null:String(d.assignment_epoch),c.credential_id||null]);
}
function originalFeedbackRequest(req) {
  const headers=Object.freeze({...req.headers}),body=JSON.parse(JSON.stringify(req.body||{}));
  const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
  const request={method:req.method,originalUrl:req.originalUrl,url:req.url,headers,body:freeze(body),
    query:Object.freeze({...req.query}),scanAuthorityRawBody:req.scanAuthorityRawBody==null?undefined:Buffer.from(req.scanAuthorityRawBody)};
  request.get=request.header=name=>headers[String(name).toLowerCase()];
  return request;
}
async function revalidateFeedbackSubmission(request,expectedActor) {
  await new Promise((resolve,reject)=>{
    const denied={statusCode:403,status(code){this.statusCode=code;return this;},
      setHeader(){},json(value){reject(Object.assign(new Error(value?.error||'Original feedback authority is unavailable.'),
        {status:this.statusCode,code:value?.code||'feedback_authority_unavailable'}));}};
    try{Promise.resolve(requireFeedbackSubmitAuthority(request,denied,error=>error?reject(error):resolve())).catch(reject);}
    catch(error){reject(error);}
  });
  if(feedbackSubmissionActor(request)!==expectedActor)throw Object.assign(
    new Error('Original feedback authority changed. Its original operation remains pending.'),
    {status:409,code:'feedback_original_authority_changed'});
  return request;
}
app.post("/feedback-api/original-receipt", requireFeedbackSubmitAuthority, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const request=originalFeedbackRequest(req),actor=feedbackSubmissionActor(req);
    // Populate the fixed copied request from fresh credential authority. Never
    // accept a browser-supplied actor or fall back to a public receipt reader.
    await revalidateFeedbackSubmission(request,actor);
    const reader=makeEmployeeFeedbackOriginalReceiptReader({
      revalidate: original=>revalidateFeedbackSubmission(original,actor),
      readItem: async operationId=>{
        const rows=await runReadOnlySql(`select id,operation_id,request_fingerprint,category,priority,message,
          hub_context,device_id,page_url,metadata_json from public.system_feedback_items
          where operation_id=${sqlLiteral(operationId)}::uuid limit 1`);
        return Array.isArray(rows)&&rows.length===1?rows[0]:null;
      },
    });
    res.status(200).json(await reader(request));
  } catch (error) {
    res.status([401,403,409].includes(error?.status)?error.status:503).json({ok:false,
      error:'Original feedback receipt is not confirmed. Keep the saved original.'});
  }
});
app.post("/feedback-api/submit", publicSubmissionRateLimit("feedback"), requireFeedbackSubmitAuthority, async (req, res) => {
  try {
    const request=originalFeedbackRequest(req),actor=feedbackSubmissionActor(req);
    const operationId=requestOperationId(request);
    await ensureSystemFeedbackSchema();
    await revalidateFeedbackSubmission(request,actor);
    const item = await createSystemFeedbackItem({
      ...authoritativeFeedbackPayload(request),
      operation_id: operationId,
      user_agent: String(request.get("user-agent") || "").slice(0, 500),
    }, {
      revalidate: () => revalidateFeedbackSubmission(request,actor),
      assertActive: req.restoreMutationLease?.assertActive,
    });
    await revalidateFeedbackSubmission(request,actor);
    const [deliveryItem] = await attachFeedbackDelivery([item], { client: supabaseAdmin });
    await revalidateFeedbackSubmission(request,actor);
    const notification = { ops_count: 0, errors: [], skipped: "messenger_disabled", email_delivery: deliveryItem.email_delivery };
    const safeItem = {
      binding: employeeFeedbackReceipt(item),
      id: item.id,
      operation_id: item.operation_id,
      status: item.status,
      notification_status: item.notification_status,
      email_delivery: deliveryItem.email_delivery,
      created_at: item.created_at,
      newly_inserted: item.newly_inserted,
    };
    res.status(item.newly_inserted === false ? 200 : 201).json({ ok: true, data: { item: safeItem, notification }, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: FEEDBACK_CONTRACT_VERSION } });
  } catch (error) {
    console.error("system feedback submit failed:", error);
    res.status(error?.status || 500).json({ ok: false, error: error?.message || "System feedback submit failed" });
  }
});
app.get("/guest-api/status", (_req, res) => {
  res.status(200).json({ ok: true, data: GUEST_FEATURE, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: GUEST_REPORTS_CONTRACT_VERSION } });
});
app.get("/guest-api/locations/:locationCode", requireGuestIssuesApproved, async (req, res) => {
  try {
    const location = await resolveGuestReportLocation(req.params.locationCode);
    res.status(200).json({ ok: true, data: location, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: GUEST_REPORTS_CONTRACT_VERSION } });
  } catch (error) {
    res.status(404).json({ ok: false, error: error?.message || "Location lookup failed" });
  }
});
app.post("/guest-api/report-status", requireGuestIssuesApproved, publicSubmissionRateLimit("guest"), async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { operation_id: id, location_code: location } = req.body || {};
  if (!isUuid(id) || typeof location !== "string" || !/^[A-Z0-9_-]{1,48}$/.test(location)) {
    return res.status(400).json({ ok: false, error: "Invalid report reference." });
  }
  try {
    const rows = await runReadOnlySql(`select exists(select 1 from public.guest_cleanliness_reports
      where operation_id = ${sqlLiteral(id)}::uuid and location_code = ${sqlLiteral(location)}) as accepted`);
    if (typeof rows?.[0]?.accepted !== "boolean") throw Error("receipt unavailable");
    res.json({ ok: true, data: { operation_id: id, accepted: rows[0].accepted } });
  } catch { res.status(503).json({ ok: false, error: "Report status unavailable." }); }
});
app.post("/guest-api/report-cleanliness", requireGuestIssuesApproved, publicSubmissionRateLimit("guest"), async (req, res) => {
  try {
    await ensureGuestReportsSchema();
    const { locationCode, issueType, severity, notes, reporter } = normalizeGuestReportInput(req.body || {});
    const location = await resolveGuestReportLocation(locationCode);
    const operationId = requestOperationId(req);
    const requestFingerprint = stableRequestFingerprint({
      locationCode: String(location.location_code || "").trim().toUpperCase(),
      issueType,
      severity: severity.toLowerCase(),
      notes: notes == null ? null : String(notes).trim() || null,
      reporter: {
        name: String(reporter.name || "").trim() || null,
        phone: String(reporter.phone || "").trim() || null,
        email: String(reporter.email || "").trim().toLowerCase() || null,
      },
    });
    const report = await createGuestCleanlinessReport({
      operationId,
      requestFingerprint,
      location,
      issueType,
      severity,
      notes,
      reporter,
      reporterContext: {
        ip: req.ip || null,
        user_agent: String(req.get("user-agent") || "").slice(0, 500),
      },
    });
    const safeReport = {
      id: report.id,
      operation_id: report.operation_id,
      location_code: report.location_code,
      location_name: report.location_name,
      issue_type: report.issue_type,
      severity: report.severity,
      status: report.status,
      submitted_at: report.submitted_at,
      notification_status: report.notification_status,
      newly_inserted: report.newly_inserted,
    };
    res.status(report.newly_inserted === false ? 200 : 202).json({
      ok: true,
      data: { report: safeReport, location, notification: { status: "awaiting_marketing_review" } },
      meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: GUEST_REPORTS_CONTRACT_VERSION },
    });
  } catch (error) {
    console.error("guest cleanliness report failed:", error);
    res.status(error?.status || 500).json({ ok: false, error: error?.message || "Guest cleanliness report failed" });
  }
});
app.get("/guest-api/locations/:locationCode/issues", requireGuestIssuesApproved, async (req, res) => {
  try {
    await ensureGuestReportsSchema();
    const location = await resolveGuestReportLocation(req.params.locationCode);
    const rows = await listGuestCleanlinessReports({
      status: "open",
      locationCode: location.location_code,
      limit: Math.max(1, Math.min(25, Number(req.query.limit) || 10)),
      publicFieldsOnly: true,
    });
    res.status(200).json({ ok: true, data: rows, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: GUEST_REPORTS_CONTRACT_VERSION } });
  } catch (error) {
    res.status(error?.status || 404).json({ ok: false, error: error?.message || "Guest issue list failed" });
  }
});
app.get("/dashboard-api/guest-cleanliness-issues", requireOpsManagerAuth, requireGuestIssuesApproved, async (req, res) => {
  try {
    await ensureGuestReportsSchema();
    const status = req.query.status ? String(req.query.status) : "";
    const locationCode = req.query.location_code ? String(req.query.location_code) : "";
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    const rows = await listGuestCleanlinessReports({ status, locationCode, marketingReviewStatus: "approved", limit });
    res.status(200).json({ ok: true, data: rows, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: GUEST_REPORTS_CONTRACT_VERSION } });
  } catch (error) {
    console.error("guest cleanliness issue list failed:", error);
    res.status(500).json({ ok: false, error: error?.message || "Guest cleanliness issue list failed" });
  }
});
app.get("/marketing-api/guest-cleanliness-issues", requireGuestMarketingReviewAuth, async (req, res) => {
  try {
    await ensureGuestReportsSchema();
    const rows = await listGuestCleanlinessReports({
      status: "pending_marketing_review",
      marketingReviewStatus: "pending",
      limit: req.query.limit ? Number(req.query.limit) : 100,
    });
    res.status(200).json({ ok: true, data: rows, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: GUEST_REPORTS_CONTRACT_VERSION } });
  } catch (error) {
    res.status(500).json({ ok: false, error: error?.message || "Guest Marketing review queue failed" });
  }
});
app.post("/marketing-api/guest-cleanliness-issues/:reportId/review", requireGuestMarketingReviewAuth, async (req, res) => {
  try {
    const item = await reviewGuestCleanlinessReport(String(req.params.reportId || ""), {
      action: req.body?.action,
      notes: req.body?.notes,
      actor: req.guestMarketingReview.actor,
    });
    if (item.status === "open") startOwnedSweep("guest dispatch", runOperationalNotificationWorker);
    res.status(200).json({ ok: true, data: item, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: GUEST_REPORTS_CONTRACT_VERSION } });
  } catch (error) {
    res.status(error?.status || 500).json({ ok: false, error: error?.message || "Guest Marketing review failed" });
  }
});
app.post("/dashboard-api/guest-cleanliness-issues/:reportId/resolve", requireOpsManagerWrite, requireGuestIssuesApproved, async (req, res) => {
  try {
    const actor = String(req.memphisAuth?.manager_display_name || req.memphisAuth?.manager_id || "authenticated_manager");
    const item = await resolveGuestCleanlinessReport(String(req.params.reportId || ""), { actor, notes: req.body?.notes });
    res.status(200).json({ ok: true, data: item, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: GUEST_REPORTS_CONTRACT_VERSION } });
  } catch (error) {
    res.status(error?.status || 500).json({ ok: false, error: error?.message || "Guest report resolution failed" });
  }
});
// The captured immutable mail URL points to this backend. Redirect only its
// exact UUID to the existing manager frontend; data still requires manager auth.
app.get("/system-feedback.html", feedbackManagerPageRedirect);
app.get("/dashboard-api/system-feedback/:feedbackId", requireOpsManagerAuth,
  makeFeedbackPrivateReader({getItem:getSystemFeedbackItemById,
    attachDelivery:(rows)=>attachFeedbackDelivery(rows,{client:supabaseAdmin})}));
app.get("/dashboard-api/system-feedback", requireOpsManagerAuth, async (req, res) => {
  try {
    await ensureSystemFeedbackSchema();
    const status = req.query.status ? String(req.query.status) : "";
    const priority = req.query.priority ? String(req.query.priority) : "";
    const hubContext = req.query.hub_context ? String(req.query.hub_context) : "";
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    const rows = await attachFeedbackDelivery(await listSystemFeedbackItems({ status, priority, hubContext, limit }), { client: supabaseAdmin });
    res.status(200).json({ ok: true, data: rows, meta: { version: APP_VERSION, release_id: RELEASE_ID, contract_version: FEEDBACK_CONTRACT_VERSION } });
  } catch (error) {
    console.error("system feedback list failed:", error);
    res.status(500).json({ ok: false, error: error?.message || "System feedback list failed" });
  }
});
app.post("/dashboard-api/system-feedback/:feedbackId/status", requireOpsManagerWrite, feedbackTriageHandler({runRpc,leadershipRecordBridge:createCustodialLeadershipRecordBridge({env:process.env})}));
// Read ONLY the immutable original receipt through its fixed scoped RPC.
// An unavailable reader remains UNKNOWN; never fall back to the action writer.
app.post("/dashboard-api/system-feedback/:feedbackId/triage-status", feedbackTriageStatusHandler({readOriginalReceipt:(args,req)=>req.memphisAuth?.auth_mode==='custodial_leadership_pin'
  ?createCustodialLeadershipRecordBridge({env:process.env})(req,'feedback_triage_status',{request_id:args.p_request,feedback_id:args.p_feedback,status:args.p_action,expected_version:args.p_expected_version,expected_manager_id:args.p_manager,expected_credential_id:args.p_credential})
  :runRpc("custodial_feedback_triage_receipt",args),requireOpsManagerWrite}));
app.get("/dashboard-api/canary", requireOpsManagerAuth, serveDashboardCanary);
app.get("/admin-api/release-monitor/dashboard-canary", requireReleaseSchemaIdentityToken, serveDashboardCanary);
async function serveDashboardCanary(_req, res) {
  res.setHeader('Cache-Control','private, no-store');
  try { const result = await runCanaryChecks(); res.status(result.ok ? 200 : 503).json(buildHealthPayload("dashboard_canary", result)); }
  catch (error) { console.error("dashboard canary failed:", error); res.status(500).json({ ok: false, area: "dashboard_canary", version: APP_VERSION, release_id: RELEASE_ID, error: isReleaseMonitorRequest(_req)?"Dashboard canary failed":error.message || "Dashboard canary failed" }); }
}
app.get("/dashboard-api/current-attendance", async (_req, res) => {
  try {
    const stored = await loadStoredAttendance();
    if (stored && !stored.stale) {
      res.status(200).json({ ok: true, data: stored, meta: { version: APP_VERSION, release_id: RELEASE_ID, mode: "stored" } });
      return;
    }
    try {
      const data = await fetchCurrentAttendance({ force: Boolean(stored) });
      res.status(200).json({ ok: true, data, meta: { version: APP_VERSION, release_id: RELEASE_ID, mode: "scrape_fallback" } });
    } catch (error) {
      if (!stored) throw error;
      res.status(200).json({
        ok: true,
        data: { ...stored, stale: true, warning: error?.message || stored.warning || "Attendance source refresh failed." },
        meta: { version: APP_VERSION, release_id: RELEASE_ID, mode: "stale_stored_fallback" },
      });
    }
  }
  catch (error) { console.error("current attendance fetch failed:", error); res.status(502).json({ ok: false, error: error.message || "Current attendance fetch failed", source_url: ATTENDANCE_SOURCE_URL }); }
});
app.post("/collector-api/visitor-attendance", makeVisitorAttendanceCollectorHandler({
  persist: persistAttendanceState,
  accepted: () => { attendanceCache = { data: null, fetched_at_ms: 0 }; },
}));
app.post("/admin-api/attendance-update", requireOpsManagerWrite, async (req, res) => {
  try {
    const payload = req.body && typeof req.body === "object" ? req.body : {};
    const data = await persistAttendanceState(payload);
    attendanceCache = { data: null, fetched_at_ms: 0 };
    res.status(200).json({ ok: true, data, meta: { version: APP_VERSION, release_id: RELEASE_ID } });
  } catch (error) {
    console.error("attendance update failed:", error);
    res.status(400).json({ ok: false, error: error.message || "Attendance update failed" });
  }
});
app.post("/admin-api/bundle", requireOpsManagerWrite, async (req, res) => {
  try { const payload = req.body && typeof req.body === "object" ? req.body : {}; const data = await runAdminBundleViaSqlRead(payload); res.status(200).json({ ok: true, data }); }
  catch (error) { console.error("admin bundle failed:", error); res.status(500).json({ ok: false, error: error.message || "Admin bundle failed" }); }
});
installOwnerAccessRoutes(app, { store: opsTrustedDeviceStore, runRpc, backendSecret: offlineAuthoritySecret,
  leadershipTicketBridge:createCustodialLeadershipTicketBridge({env:process.env}) });
async function readSharedSchoolSnapshot(signal) {
  const mail = await readOperationsMailLedger({client:supabaseAdmin,signal});
  return mail.schools;
}
async function readOutlookEventSyncStatus(signal) {
  const request = supabaseAdmin.rpc("custodial_outlook_event_sync_v1", {p_action:"status",p_observation:{}});
  const result = await (signal ? request.abortSignal(signal) : request);
  if (result.error) return null;
  return result.data;
}
app.get("/dashboard-api/events-feed", requireOpsManagerAuth, makeSharedManagerEventsHandler({readEvents: signal => listSharedEvents(runReadOnlySql,{signal}),readSyncStatus:readOutlookEventSyncStatus,readSchools:readSharedSchoolSnapshot,requireOpsManagerAuth}));
installBoundManagerHeldReviewRoute(app, { client: supabaseAdmin, requireOpsManagerAuth });
installManagerHeldEventCorrectionRoutes(app, { client: supabaseAdmin, requireOpsManagerWrite });
const readCityWorkOrders=makeCityWorkOrderReader();
app.get("/dashboard-api/operations", requireOpsManagerAuth, makeOperationsBoardHandler({readEvents: signal => listSharedEvents(runReadOnlySql,{signal}), readMail: signal => readOperationsMailLedger({client:supabaseAdmin,signal}),readCity:readCityWorkOrders,requireOpsManagerAuth}));
installPublicDashboardDetails(app, {readSummary:runPublicDashboardSummary,
  readEvents:signal=>listSharedEvents(runReadOnlySql,{audience:'public',signal}),readMail:signal=>readOperationsMailLedger({client:supabaseAdmin,signal}),readCity:readCityWorkOrders,runReadOnlySql});
installGpsMapContextRoute(app, {
  requireOpsManagerAuth,
  runReadOnlyQuery: async sql => runSupabaseReadOnlySql({ sql }),
});
installAssignedPhoneLocationRoutes(app, {
  parseJson: parseScanAuthorityJsonBeforeAuthentication, requireDevice: requireEmployeeDeviceCredential,
  requireManager: requireOpsManagerAuth, rateLimit: scanRpcRateLimit,
  verifyNative: verifyNativeDeviceRequestAttestation, runRpc,
});
app.get("/dashboard-api/summary", requireOpsManagerAuth, async (_req, res) => {
  try { const data = await runPublicDashboardSummary({ includeProtectedTicketNote: true }); res.status(200).json({ ok: true, data }); }
  catch (error) { console.error("dashboard summary failed:", error); res.status(500).json({ ok: false, error: error.message || "Dashboard summary failed" }); }
});
app.get("/dashboard-api/work-session-alerts", requireOpsManagerAuth, async (_req, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const readings = await runReadOnlySql(`
      select
        work.session_id,
        work.session_uuid,
        work.client_session_id,
        work.status as session_status,
        work.started_at,
        work.location_code,
        work.location_name,
        work.device_identifier,
        work.employee_name,
        work.ended_at, work.employee_id, latest.ambiguous_capture,
        greatest(25, public.get_setting_int('gps_max_accuracy_m', 100)) as max_accuracy,
        greatest(2, public.get_setting_int('gps_max_human_speed_mps', 12)) as max_speed,
        greatest(5, public.get_setting_int('gps_boundary_hysteresis_m', 15)) as boundary_m,
        greatest(30, public.get_setting_int('gps_max_observation_age_seconds', 120)) as max_age_s,
        coalesce(latest.result, 'gps_unverified') as result,
        coalesce(latest.payload_json, '{}'::jsonb) as payload_json,
        latest.scanned_at
      from public.custodial_open_work() work
      left join lateral (
        select se.result, se.payload_json, se.scanned_at,
          count(*) over (partition by (se.payload_json->>'observed_at')::timestamptz) > 1 as ambiguous_capture
        from public.scan_events se
        where se.event_type = 'work_position_check'
          and se.device_id = work.device_id and se.location_id = work.location_id
          and se.device_identifier = work.device_identifier and se.location_code = work.location_code
          and (
            (work.source_kind = 'session' and se.session_id = work.session_id)
            or (work.source_kind = 'native_offline_context' and se.session_id is null
              and work.client_session_id is not null and se.payload_json->>'client_session_id' = work.client_session_id
              and se.payload_json->>'session_uuid' = work.session_uuid)
          )
        -- Offline replay can arrive after a newer capture. Compare the stored
        -- phone capture instant first. Missing capture time stays unknown.
        order by (se.payload_json->>'observed_at')::timestamptz desc nulls last,
                 se.scanned_at desc, se.id desc
        limit 1
      ) latest on true
      order by work.started_at
    `);
    const rows = (readings || []).map(workAlert);
    res.status(200).json({ ok: true, data: rows || [], meta: { version: APP_VERSION, release_id: RELEASE_ID } });

    // This advisory uses capture time and identity, never a position, distance or free text.
    function workAlert(row) {
      const raw = row.payload_json || {};
      const payload_json = {};
      for (const key of ['session_uuid', 'client_session_id', 'location_code', 'device_identifier']) {
        if (typeof raw[key] === 'string') payload_json[key] = raw[key];
      }
      const captured = raw.observed_at ?? raw.position?.timestamp ?? row.observed_at;
      if (typeof captured === 'string' || Number.isFinite(captured)) payload_json.observed_at = captured;
      const alert = {};
      for (const key of ['session_id', 'session_uuid', 'client_session_id', 'session_status', 'started_at',
        'location_code', 'location_name', 'device_identifier', 'employee_name', 'result', 'scanned_at']) {
        if (Object.hasOwn(row, key)) alert[key] = row[key];
      }
      // A private advisory only. Never write a surveyed result or affect NFC admission.
      if (['not_configured', 'location_uncalibrated'].includes(alert.result) && offsiteDuringCleaning(row)) {
        alert.result = 'offsite_outside_zoo_campus';
      }
      return {...alert, payload_json};
    }
  } catch (error) {
    console.error("work session alert lookup failed:", error);
    res.status(500).json({ ok: false, error: error.message || "Work session alert lookup failed" });
  }
});
function offlineAuthorityManagerId(req) {
  const managerId = String(req?.memphisAuth?.manager_id || "").trim();
  if (!isUuid(managerId)) {
    const error = new Error("An authenticated named manager identity is required.");
    error.status = 403;
    throw error;
  }
  return managerId;
}

function optionalCorrectionUuid(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) return null;
  if (!isUuid(normalized)) throw Object.assign(new Error(`${label} must be a UUID.`), { status: 422, code: "22023" });
  return normalized;
}

function optionalCorrectionTimestamp(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) return null;
  if (Number.isNaN(Date.parse(normalized))) throw Object.assign(new Error(`${label} must be an ISO timestamp.`), { status: 422, code: "22023" });
  return normalized;
}

const completionEvidenceRecordBridge = createCustodialLeadershipRecordBridge({env:process.env});
installManagerInspectionRoutes(app, {
  requireInspectionManager: makeOpsAccessMiddleware({ trustedDeviceStore: opsTrustedDeviceStore, requiredPermission: 'record_inspections' }),
  runRpc, backendSecret: offlineAuthoritySecret, leadershipRecordBridge: completionEvidenceRecordBridge,
});
app.get("/admin-api/custodial/cleaning-sessions/:sessionUuid/completion-evidence", requireOpsManagerAuth,
  makeCompletionEvidenceReader({ runRpc, managerId: offlineAuthorityManagerId, backendSecret: offlineAuthoritySecret, leadershipRecordBridge: completionEvidenceRecordBridge }));
// Query transport preserves opaque dot-only identities without URL path normalization.
app.get("/admin-api/custodial/cleaning-sessions/completion-evidence", requireOpsManagerAuth,
  makeCompletionEvidenceReader({ runRpc, managerId: offlineAuthorityManagerId, backendSecret: offlineAuthoritySecret, leadershipRecordBridge: completionEvidenceRecordBridge }));
installCustodialRecordRoutes(app,{requireOpsManagerAuth,requireOpsManagerWrite,runRpc,
  managerId:offlineAuthorityManagerId,backendSecret:offlineAuthoritySecret,
  leadershipRecordBridge:createCustodialLeadershipRecordBridge({env:process.env})});

// Original occurrence evidence is append-only. These bounded, named-manager
// endpoints can inspect it and append a disposition, never rewrite it.
app.get("/admin-api/custodial/offline-reconciliations", requireOpsManagerAuth, async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(100, Number.parseInt(String(req.query?.limit || "50"), 10) || 50));
    const before = String(req.query?.before || "").trim() || null;
    if (before && Number.isNaN(Date.parse(before))) throw Object.assign(new Error("before must be an ISO timestamp."), { status: 400 });
    const data = await runRpc("custodial_manager_list_offline_reconciliations", {
      p_manager_id: offlineAuthorityManagerId(req), p_limit: limit, p_before: before,
      p_backend_execution_secret: offlineAuthoritySecret(),
    });
    res.status(200).json({ ok: true, contract_version: "offline-authority.v2", data });
  } catch (error) { const failure = authorityHttpFailure(error, "Offline reconciliation recovery is unavailable."); res.status(failure.status).json(failure.body); }
});
app.get("/admin-api/custodial/offline-reconciliations/:reconciliationId", requireOpsManagerAuth, async (req, res) => {
  try {
    const reconciliationId = String(req.params?.reconciliationId || "").trim();
    if (!isUuid(reconciliationId)) throw Object.assign(new Error("reconciliationId must be a UUID."), { status: 400 });
    const data = await runRpc("custodial_manager_get_offline_reconciliation", {
      p_manager_id: offlineAuthorityManagerId(req), p_reconciliation_id: reconciliationId,
      p_backend_execution_secret: offlineAuthoritySecret(),
    });
    res.status(200).json({ ok: true, contract_version: "offline-authority.v2", data });
  } catch (error) { const failure = authorityHttpFailure(error, "Offline reconciliation recovery is unavailable."); res.status(failure.status).json(failure.body); }
});
app.post("/admin-api/custodial/offline-reconciliations/:reconciliationId/dispositions", requireOpsManagerWrite, async (req, res) => {
  try {
    const reconciliationId = String(req.params?.reconciliationId || "").trim();
    const disposition = String(req.body?.disposition || "").trim();
    const reason = String(req.body?.reason || "").trim();
    if (!isUuid(reconciliationId) || !["reviewed", "retained_for_recovery", "superseded_by_new_occurrence"].includes(disposition) || !reason) {
      throw Object.assign(new Error("A reconciliation UUID, supported disposition, and reason are required."), { status: 400 });
    }
    const data = await runRpc("custodial_manager_dispose_offline_reconciliation", {
      p_manager_id: offlineAuthorityManagerId(req), p_reconciliation_id: reconciliationId,
      p_disposition: disposition, p_reason: reason, p_request_id: requiredRequestOperationId(req),
      p_backend_execution_secret: offlineAuthoritySecret(),
    });
    res.status(data?.replayed === true ? 200 : 201).json({ ok: true, contract_version: "offline-authority.v2", data });
  } catch (error) { const failure = authorityHttpFailure(error, "Offline reconciliation disposition is unavailable."); res.status(failure.status).json(failure.body); }
});
app.get("/scan-api/health", (_req, res) => {
  res.status(200).json(buildHealthPayload("scan", {
    available_functions: Array.from(SCAN_RPC_ALLOWLIST),
    rate_limits: {
      reads_per_device_per_minute: SCAN_READ_LIMIT_PER_MINUTE,
      writes_per_device_per_minute: SCAN_WRITE_LIMIT_PER_MINUTE,
      shared_ip_emergency_per_minute: SCAN_SHARED_IP_EMERGENCY_LIMIT_PER_MINUTE,
    },
  }));
});
app.get("/scan-api/authority-health", requireOpsManagerAuth, serveAuthorityHealth);
app.get("/admin-api/release-monitor/authority", requireReleaseSchemaIdentityToken, serveAuthorityHealth);
async function serveAuthorityHealth(_req, res) {
  res.setHeader('Cache-Control','private, no-store');
  try {
    const canaryDeviceId = configuredReleaseCanaryDeviceId();
    let canaryPaused = null;
    let canaryControlInitialized = false;
    if (canaryDeviceId) {
      canaryPaused = await runRpc("custodial_release_canary_is_paused", {
        p_device_identifier: canaryDeviceId,
        p_backend_execution_secret: offlineAuthoritySecret(),
      });
      canaryControlInitialized = typeof canaryPaused === "boolean";
    }
    const data = await collectBackendAuthorityHealth();
    const canaryReady = !releaseCanaryConfigurationRequired()
      || (Boolean(canaryDeviceId) && canaryControlInitialized && canaryPaused === false);
    const ok = data?.ok === true && canaryReady;
    res.status(ok ? 200 : 503).json({
      ok,
      data: {
        ...(isReleaseMonitorRequest(_req)?releaseMonitorAuthority(data):data),
        release_canary: {
          configured: Boolean(canaryDeviceId),
          ...(isReleaseMonitorRequest(_req)?{}:{device_identifier:canaryDeviceId}),
          control_initialized: canaryControlInitialized,
          paused: canaryPaused,
        },
      },
    });
  } catch (error) {
    const failure = authorityHttpFailure(error, "Offline authority health is unavailable.");
    res.status(failure.status).json(failure.body);
  }
}
// Fixed original readback only. Normal native authentication is repeated
// around the fixed SQL reader; no browser callback or returned JSON is auth.
app.post(SCAN_COMPLETION_READBACK_PATH, parseScanAuthorityJsonBeforeAuthentication,
  requireEmployeeDeviceCredential, scanRpcRateLimit, async (req, res) => {
    res.setHeader('Cache-Control','private, no-store');
    if(req.scanAuthorityJsonError){
      res.status(400).json({ok:false,code:'scan_completion_request_invalid'});return;
    }
    try{
      const revalidateCurrentRequest=async request=>{
        const auth=await authenticateDeviceCredentialRequest(request,{
          supabase:supabaseAdmin,runReadOnlySql,requireEnrolledCredential:true,
        });
        if(!auth.ok)throw Object.assign(new Error(auth.code||'scan_completion_current_auth_required'),{
          status:auth.status||403,code:auth.code||'scan_completion_current_auth_required',
        });
        request.memphisDeviceAuth=auth;request.memphisDevice=auth.device;
        request.memphisDeviceCredential=auth.credential;
        request.memphisNativeRequestAttestation=verifyNativeDeviceRequestAttestation(request);
        return auth;
      };
      const data=await readOriginalScanCompletion({runReadOnlySql,request:req,
        completionPayload:req.body?.completion_payload,revalidateCurrentRequest});
      res.status(200).json({ok:true,data});
    }catch(error){
      res.status(error?.status||503).json({ok:false,code:error?.code||'scan_completion_readback_unavailable'});
    }
  });

app.post("/scan-api/rpc", parseScanAuthorityJsonBeforeAuthentication, requireDeviceOrOpsAccess, rejectInvalidAuthenticatedScanAuthorityJson, requireScanRpcAuthorization, scanRpcRateLimit, async (req, res) => {
  try {
    const canaryDeviceId = configuredReleaseCanaryDeviceId();
    const requestDeviceId = String(req.memphisDevice?.canonical_device_id || req.memphisDevice?.device_id || "").trim().toUpperCase();
    const fn = String(req.body?.fn || "").trim();
    let canaryPaused = false;
    if (canaryDeviceId && requestDeviceId === canaryDeviceId) {
      canaryPaused = await runRpc("custodial_release_canary_is_paused", {
        p_device_identifier: canaryDeviceId,
        p_backend_execution_secret: offlineAuthoritySecret(),
      });
      const nativeProbe = fn === "tool_get_system_settings" && isNativeCustodialScanRequest(req);
      if (canaryPaused === true && !nativeProbe) {
        res.status(503).json({ ok: false, code: "release_canary_paused", retryable: false, error: "The physical release canary is operator-paused." });
        return;
      }
    }
    const outcome = await executeScanRpcTransport(fn, req.body?.args, req.memphisDevice, req.memphisDeviceCredential, req);
    let canaryTransportProbe = null;
    if (canaryPaused === true && outcome.status === 200 && outcome.body?.ok === true) {
      canaryTransportProbe = await recordReleaseCanaryTransportProbe(req, canaryDeviceId);
    }
    res.status(outcome.status).json({
      ...outcome.body,
      meta: {
        version: APP_VERSION,
        release_id: RELEASE_ID,
        contract_version: SCAN_CONTRACT_VERSION,
        requested_device_id: req.memphisDevice?.requested_device_id || null,
        canonical_device_id: req.memphisDevice?.canonical_device_id || req.memphisDevice?.device_id || null,
        release_canary_transport_probe: canaryTransportProbe,
      },
    });
  } catch (error) {
    console.error("scan rpc failed:", error);
    const failure = authorityHttpFailure(error, "Scan RPC failed.");
    res.status(failure.status).json(failure.body);
  }
});
app.get("/", (_req, res) => { res.status(200).send("Memphis Zoo MCP server is running."); });
// Streamable HTTP applies request and per-tool authority before adapters run.
// Legacy SSE remains token-only.
app.get("/mcp", requireMcpAuth, (_req, res) => { res.status(405).send("GET not supported on /mcp for this server."); });
app.options("/mcp", (_req, res) => { res.sendStatus(200); });
app.post("/mcp", requireMcpAuth, async (req, res) => {
  let server;
  try { server = createMcpServer({ readOnly: selfContainedMcpOAuth.enabled ? false : Boolean(req.memphisMcpAuth?.read_only), advertiseOAuth: selfContainedMcpOAuth.enabled }); const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined }); res.on("close", () => { transport.close(); try { server.close(); } catch {} }); await server.connect(transport); await transport.handleRequest(req, res, req.body); }
  catch (error) { console.error("MCP request failed:", error); if (!res.headersSent) { res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null }); } }
});
const sseTransports = new Map();
app.get("/sse", requireLegacyMcpAuth, async (req, res) => {
  let server;
  try {
    server = createMcpServer();
    const transport = new SSEServerTransport("/messages", res);
    const sessionId = transport.sessionId || randomUUID();
    sseTransports.set(sessionId, { transport, server });
    res.on("close", () => {
      sseTransports.delete(sessionId);
      try { server.close(); } catch {}
    });
    await server.connect(transport);
  }
  catch (error) { console.error("SSE connection failed:", error); if (!res.headersSent) res.status(500).send("SSE connection failed"); }
});
app.post("/messages", requireLegacyMcpAuth, async (req, res) => {
  try {
    const sessionId = String(req.query.sessionId || req.query.session_id || "").trim();
    if (!sessionId) { res.status(400).send("sessionId is required"); return; }
    const entry = sseTransports.get(sessionId);
    if (!entry) { res.status(404).send("Unknown or expired SSE session"); return; }
    await entry.transport.handlePostMessage(req, res, req.body);
  }
  catch (error) { console.error("SSE post message failed:", error); if (!res.headersSent) res.status(500).send("SSE post message failed"); }
});

// Global Express error handler
app.use((err, req, res, next) => {
  console.error('[unhandled-error]', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Internal server error' });
});

const port = Number(process.env.PORT || 3000);
// A production Render process must never start with a silently disabled canary boundary.
configuredReleaseCanaryDeviceId();
if (releaseCanaryConfigurationRequired()) {
  offlineAuthoritySecret();
  nativeRouteProofSecret();
}
assertConfiguredReleaseIdentity();
if (releaseAttestationRequired() && hasVerifiedCurrent429Deployment()) {
  if (!await releasePostgrestReady({url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SERVICE_ROLE_KEY})) {
    throw new Error("Required PostgREST endpoints for Custodial and Manager Inspections are unavailable.");
  }
}
function startOwnedSweep(name, sweep) {
  if (shutdownStarted) return;
  const work = Promise.resolve().then(sweep).catch(() => console.error(`[${name}] sweep failed.`));
  ownedSweeps.add(work);
  void work.then(() => ownedSweeps.delete(work));
}

const sweepTimers = [];
const EVENT_MAINTENANCE_SWEEP_MS = toSafeNonNegativeInt(process.env.EVENT_MAINTENANCE_SWEEP_MS, 60_000);
if (EVENT_MAINTENANCE_SWEEP_MS > 0) {
  sweepTimers.push(setInterval(() => {
    startOwnedSweep("event maintenance", () => eventMaintenanceController.runMaintenance("scheduled_worker"));
  }, EVENT_MAINTENANCE_SWEEP_MS).unref());
}
if (FEEDBACK_REMINDER_SWEEP_MS > 0) {
  sweepTimers.push(setInterval(() => {
    startOwnedSweep("feedback reminder", runSystemFeedbackReminderSweep);
  }, FEEDBACK_REMINDER_SWEEP_MS).unref());
}
if (OPERATIONAL_NOTIFICATION_SWEEP_MS > 0) {
  sweepTimers.push(setInterval(() => {
    startOwnedSweep("operational notification", runOperationalNotificationWorker);
  }, OPERATIONAL_NOTIFICATION_SWEEP_MS).unref());
}
const httpServer = app.listen(port, () => {
  console.log("Memphis Zoo MCP server initialized.");
  console.log(`App version: ${APP_VERSION}`);
  console.log(`Listening on http://localhost:${port}`);
  console.log("Version endpoint: /version");
  console.log("Dashboard canary endpoint: /dashboard-api/canary");
  console.log("Dashboard attendance endpoint: /dashboard-api/current-attendance");
  console.log("Admin attendance update endpoint: /admin-api/attendance-update");
  console.log("Messaging API endpoint: /messaging-api");
  console.log("Dashboard events endpoint: /dashboard-api/events");
  console.log("Employee events endpoint: /employee-events-api");
  console.log("Admin events endpoint: /admin-api/events");
  console.log("Schedule API endpoint: /schedule-api");
  console.log("Feedback API endpoint: /feedback-api");
  console.log("MCP endpoint: /mcp");
  console.log("Legacy SSE endpoint: /sse");
  console.log("Legacy messages endpoint: /messages");
  console.log("Admin API endpoint: /admin-api");
  console.log("Dashboard API endpoint: /dashboard-api");
  console.log("Scan API endpoint: /scan-api");
  if (!shutdownStarted) geminiControlledRepairWorker.start();
  startOwnedSweep("operational notification startup", runOperationalNotificationWorker);
});

async function gracefulShutdown(signal) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  console.log(`[shutdown] ${signal} received; draining connections and active work.`);
  const forcedExit = setTimeout(() => {
    console.error("[shutdown] Grace period expired with unsettled work.");
    process.exit(1);
  }, 25_000);
  forcedExit.unref?.();

  for (const timer of sweepTimers) clearInterval(timer);
  const httpDrain = new Promise((resolve, reject) => {
    httpServer.close(error => error ? reject(error) : resolve());
  });
  for (const { transport, server } of sseTransports.values()) {
    try { transport.close(); } catch {}
    try { server.close(); } catch {}
  }
  sseTransports.clear();

  const results = await Promise.allSettled([
    httpDrain, eventMaintenanceController.stop(), employeeNotificationRuntime.stop(), geminiControlledRepairWorker.stop(), ...ownedSweeps,
  ]);
  clearTimeout(forcedExit);
  const failed = results.some(result => result.status === "rejected");
  if (failed) console.error("[shutdown] One or more drains failed.");
  else console.log("[shutdown] Connections and active work drained.");
  process.exit(failed ? 1 : 0);
}

process.once("SIGTERM", () => { gracefulShutdown("SIGTERM"); });
process.once("SIGINT", () => { gracefulShutdown("SIGINT"); });
