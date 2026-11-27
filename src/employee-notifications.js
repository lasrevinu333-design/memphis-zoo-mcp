import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { makeDeviceCredentialMiddleware } from './auth/device-credential-auth.js';
import { deliverNativeLocationJob } from './native-location-dispatch.js';
import { deliverNativeLunchJob } from './native-lunch-dispatch.js';
import { deliverNativeMessageJob } from './native-message-dispatch.js';
import { deliverNativeEventJob } from './native-event-dispatch.js';
import { holdUnqualifiedNativeScheduleJob } from './native-schedule-job-preparation.js';
import { deliverNativeScheduleJob } from './native-schedule-dispatch.js';
import { prepareNativeScheduleSourceJobs } from './native-schedule-source-producer.js';
import { nativeAlertUtf8Prefix, nativeAlertPreview } from './native-alert-text.js';

const runtimeByApp = new WeakMap();
const API_PREFIX = '/employee-notifications-api';
const SWEEP_MS = 15_000;

function createSupabase(env) {
  const url = String(env.SUPABASE_URL || '').trim();
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
}
function clip(value, max) { return String(value ?? '').trim().slice(0, max); }
function isOriginalMessageJob(job) {
  return job?.job_type === 'employee_native_push'
    && (job.payload_json?.data_json?.kind === 'employee_message'
      || String(job.job_key || '').startsWith('employee-message-push:'))
    && job.payload_json?.data_json?.test_delivery !== true;
}
function authorizedMessagePush(projection, job, registration) {
  const fields = ['schema', 'job_id', 'job_key', 'lease_token', 'source_id', 'message_id', 'thread_id',
    'recipient_user_id', 'employee_id', 'device_id', 'device_identifier', 'credential_id', 'assignment_epoch',
    'registration_id', 'token_hash', 'logical_key', 'source_revision', 'payload'];
  const payload = job.payload_json;
  const tokenHash = crypto.createHash('sha256').update(String(registration?.fcm_token || '')).digest('hex');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const same = (field, value) => projection?.[field] === value;
  if (!projection || typeof projection !== 'object' || Array.isArray(projection)
    || !isDeepStrictEqual(Object.keys(projection).sort(), [...fields].sort())
    || !same('schema', 'custodial.employee-message-admission.v1')
    || !['job_id','job_key','lease_token','source_id'].every(field => same(field, job[field]))
    || !['employee_id','device_id','device_identifier','credential_id','assignment_epoch'].every(field => same(field, payload[field]))
    || !same('message_id', job.source_id) || !same('message_id', payload.data_json?.message_id)
    || !same('thread_id', payload.data_json?.thread_id) || !uuid.test(projection.recipient_user_id)
    || !same('registration_id', registration?.registration_id) || !same('token_hash', tokenHash)
    || !same('logical_key', `message:${job.source_id}:recipient:${projection.recipient_user_id}`)
    || !/^[0-9a-f]{64}$/.test(projection.source_revision)
    || !isDeepStrictEqual(projection.payload, payload)
    || payload.channel_id !== 'employee-messages' || payload.data_json?.kind !== 'employee_message'
    || payload.data_json.notification_type !== 'message'
    || payload.data_json.notification_key !== `message:${job.source_id}`
    || payload.data_json.route !== `messages.html?hub=employee&thread_id=${projection.thread_id}`) {
    // The SQL prepare may already have committed. Do not invent a release or
    // a fresh attempt from a malformed/lost authority response.
    throw deferredDeliveryError('employee_message_projection_unresolved');
  }
  const original = structuredClone(projection.payload);
  return { title: clip(original.title, 180) || 'Memphis Zoo',
    body: clip(original.body, 1000) || 'You have a new notification.', data_json: original.data_json };
}
const CUSTODIAL_EVENT_SPEECH = Object.freeze({
  trash_boxes: 'Place trash boxes',
  extra_cans: 'Set out extra trash cans',
  restroom_checks: 'Perform requested restroom checks',
});
export function buildEmployeeEventReminderBody(event = {}, employeeName) {
  // The full source fields remain in Events and the immutable preparation.
  // These explicitly ellipsized, source-bound previews fit the native wire.
  const name = nativeAlertPreview(String(employeeName ?? ''), 120);
  const title = nativeAlertPreview(String(event.event_name ?? ''), 180);
  const place = nativeAlertPreview(String(event.display_location ?? ''), 240);
  const date = clip(event.event_date, 40);
  const start = clip(event.start_time, 20);
  const end = clip(event.end_time, 20);
  if (!name || !title || !place || !date || !start || !end) {
    throw new Error('Event reminder is missing a named recipient or required event details.');
  }
  const attendance = event.attendee_count == null ? null : Number(event.attendee_count);
  if (attendance != null && (!Number.isSafeInteger(attendance) || attendance < 0)) {
    throw new Error('Event reminder attendance is invalid.');
  }
  // Only manager-selected, fixed custodial operations are speech sources.
  // Generic notes/source text/ticket detail can contain private VIP, catering,
  // or itinerary content and never enter the native spoken reminder.
  const approvedNotes = [...new Set(Array.isArray(event.custodial_note_codes) ? event.custodial_note_codes : [])]
    .map((code) => CUSTODIAL_EVENT_SPEECH[code]).filter(Boolean);
  const publicNotes = String(event.custodial_public_notes ?? '').trim();
  const required = `${name}, event reminder. ${title} is at ${place} on ${date}, from ${start} to ${end}.`
    + (attendance == null ? '' : ` Expected attendance is ${attendance}.`);
  // SQL verifies these same current-source prefixes. All required categories
  // remain in the reminder; the route opens the complete original event.
  if (nativeAlertUtf8Prefix(required, 1000) !== required) {
    throw new Error('event_reminder_required_details_exceed_native_byte_budget');
  }
  return nativeAlertUtf8Prefix(required
    + (approvedNotes.length || publicNotes ? ` Custodial preparation: ${[...approvedNotes, publicNotes].filter(Boolean).join('; ')}.` : ''), 1000);
}
function eventTimeWithZone(instant) {
  const date = new Date(String(instant || ''));
  if (Number.isNaN(date.getTime())) throw new Error('Event reminder has no confirmed time instant.');
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(date);
}
function credentialId(req) {
  return String(
    req.memphisDeviceCredential?.credential_id
      || req.memphisDeviceAuth?.credential?.credential_id
      || req.memphisDevice?.credential_id
      || req.memphisDevice?.credentialId
      || req.memphisAuth?.credential_id
      || '',
  ).trim();
}
// Original event receipts are server facts, not a provider boolean or a
// recipient reconstructed from a current device after assignment changed.
const EVENT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EVENT_KINDS = new Set(['three_days_before', 'two_days_before', 'shift_plus_15']);
function eventPending() {
  return Object.assign(new Error('Original event receipt is unavailable or no longer current.'), { status: 409 });
}
function exactEventKey(value) {
  if (typeof value !== 'string' || !value || value !== value.trim()
    || Buffer.byteLength(value, 'utf8') > 240 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw Object.assign(new Error('An exact bounded notification key is required.'), { status: 422 });
  }
  return value;
}
function eventInstant(value, nullable = false) {
  if (nullable && value === null) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    || !Number.isFinite(Date.parse(value)) || value.slice(0,4) === '0000'
    || new Date(`${value.slice(0,10)}T00:00:00Z`).toISOString().slice(0,10) !== value.slice(0,10)) throw eventPending();
  return value; // Preserve the original SQL offset/fraction; never retimestamp.
}
function originalEventAuth(req) {
  const auth = req.memphisDeviceAuth, d = req.memphisDevice, c = req.memphisDeviceCredential;
  const epoch = Number(d?.assignment_epoch); // Normal PostgreSQL bigint auth field.
  if (auth?.ok !== true || auth.credentialed !== true || auth.offline_recovery_only === true
    || auth.device !== d || auth.credential !== c || d?.device_active !== true || d.employee_active !== true
    || !EVENT_UUID.test(d.canonical_device_pk || '') || !EVENT_UUID.test(d.assigned_employee_id || '')
    || !/^KIOSK_(0[2-9]|10)$/.test(d.canonical_device_id || '')
    || !EVENT_UUID.test(c?.credential_id || '') || c.device_id !== d.canonical_device_pk
    || !c.confirmed_at || c.revoked_at !== null || !Number.isFinite(Date.parse(c.expires_at))
    || !['number', 'string'].includes(typeof d.assignment_epoch)
    || (typeof d.assignment_epoch === 'string' && !/^[1-9][0-9]*$/.test(d.assignment_epoch))
    || !Number.isSafeInteger(epoch) || epoch < 1) throw eventPending();
  return { credential_id: c.credential_id, employee_id: d.assigned_employee_id,
    device_id: d.canonical_device_pk, device_identifier: d.canonical_device_id, assignment_epoch: epoch };
}
function originalEventRow(row, auth, key = null) {
  if (!row || typeof row !== 'object' || Array.isArray(row)
    || !EVENT_UUID.test(row.instance_id || '') || !EVENT_UUID.test(row.event_id || '')
    || !['credential_id', 'employee_id', 'device_id', 'assignment_epoch'].every(k => row[k] === auth[k])
    || !Number.isSafeInteger(row.event_revision) || row.event_revision < 1 || row.event_revision > 2147483647
    || ![...EVENT_KINDS, 'day_before'].includes(row.notification_kind)
    || !['pending', 'leased', 'sent', 'failed', 'cancelled', 'opened'].includes(row.state)
    || exactEventKey(row.notification_key) !== row.notification_key
    || (key !== null && row.notification_key !== key)) throw eventPending();
  eventInstant(row.scheduled_for);
  if (row.state === 'sent' && (row.opened_at !== null || !eventInstant(row.sent_at))) throw eventPending();
  if (row.state === 'opened' && Date.parse(eventInstant(row.sent_at)) > Date.parse(eventInstant(row.opened_at))) throw eventPending();
  return row;
}
function originalEventOpenReceipt(row, auth, key) {
  originalEventRow(row, auth, key);
  if (row.state !== 'opened' || !EVENT_KINDS.has(row.notification_kind)
    || row.cancelled_at !== null
    || Date.parse(eventInstant(row.sent_at)) > Date.parse(eventInstant(row.opened_at))) throw eventPending();
  return { schema: 'custodial.employee-event-open-receipt.v1', instance_id: row.instance_id,
    notification_key: row.notification_key, event_id: row.event_id, notification_kind: row.notification_kind,
    ...auth, state: 'opened', opened_at: eventInstant(row.opened_at) };
}
function terminalDeliveryError(reason) {
  const normalized = clip(reason, 160) || 'employee_push_recipient_superseded';
  const error = new Error(`Employee push delivery cancelled: ${normalized}.`);
  error.code = normalized;
  error.terminal = true;
  error.permanent = true;
  return error;
}
function deferredDeliveryError(reason) {
  const normalized = clip(reason, 160) || 'employee_push_delivery_in_flight';
  const error = new Error(`Employee push delivery remains in flight: ${normalized}.`);
  error.code = normalized;
  error.deferFinish = true;
  return error;
}
const EMPLOYEE_TEST_KINDS = new Set(['event', 'message', 'due_soon', 'overdue']);
function buildManagerTestNotification(kind, { runId, deviceIdentifier }) {
  const notificationKey = `manager-test:${runId}:${kind}:${deviceIdentifier}`;
  if (kind === 'event') return {
    channel_id: 'employee-events',
    title: 'Assigned event reminder',
    body: 'Custodial notification verification — Memphis Zoo',
    data_json: {
      kind: 'employee_event', notification_type: 'event', notification_kind: 'test',
      notification_key: notificationKey, route: 'events.html?hub=employee', test_delivery: true,
    },
  };
  if (kind === 'message') return {
    channel_id: 'employee-messages',
    title: 'Operations Manager',
    body: 'Notification verification message for this custodial phone.',
    data_json: {
      kind: 'employee_message', notification_type: 'message',
      notification_key: notificationKey, route: 'messages.html?hub=employee', test_delivery: true,
    },
  };
  const overdue = kind === 'overdue';
  return {
    channel_id: overdue ? 'employee-overdue' : 'employee-due-soon',
    title: `Notification Test Location is ${overdue ? 'overdue' : 'due soon'}`,
    body: overdue
      ? 'Notification Test Location on your assigned route needs attention now.'
      : 'Notification Test Location on your assigned route is approaching its cleaning window.',
    data_json: {
      kind: 'employee_location_status', notification_type: 'location_status',
      notification_key: notificationKey, status_code: kind,
      location_name: 'Notification Test Location', route: 'employee-schedule.html?hub=employee',
      test_delivery: true,
    },
  };
}
export const employeeNotificationInternals = Object.freeze({ credentialId, buildManagerTestNotification, terminalDeliveryError });
function setCors(req, res) {
  const allowed = new Set(['https://lasrevinu333-design.github.io', 'https://localhost', 'capacitor://localhost']);
  const origin = String(req.headers.origin || '').trim();
  if (allowed.has(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Device-Id, X-Device-Credential, X-Memphis-Device-Credential');
  res.setHeader('Vary', 'Origin');
}
function fail(res, error) {
  const message = clip(error?.message || 'Employee notification request failed.', 1000);
  const status = error?.status || (/not found/i.test(message) ? 404 : /credential|assigned|unauthor/i.test(message) ? 403 : /required|valid/i.test(message) ? 422 : 500);
  res.status(status).json({ ok: false, error: message });
}

export function installEmployeeNotificationRoutes(app, {
  env = process.env,
  supabase = null,
  pushRuntime = null,
  runReadOnlySql = null,
  requireManager = null,
  registerOperationalJobHandler = null,
  beforeFinalDeliveryCheck = null,
} = {}) {
  if (!app || runtimeByApp.has(app)) return runtimeByApp.get(app) || null;
  const db = supabase || createSupabase(env);
  const authReadConfigured = typeof runReadOnlySql === 'function';
  const requireEmployee = makeDeviceCredentialMiddleware({ supabase: db, runReadOnlySql });
  const requireManagerWrite = typeof requireManager === 'function'
    ? requireManager
    : (_req, res) => res.status(503).json({ ok: false, error: 'Manager authorization is not configured.' });
  const workerId = `employee-native-push-${process.pid}-${crypto.randomUUID()}`;
  let activeSweep = null;
  let stopping = false;

  async function resolveAuthorizedDelivery(credential, assignmentEpoch) {
    const result = await db.rpc('mz_resolve_employee_push_delivery', {
      p_credential_id: credential,
      p_assignment_epoch: assignmentEpoch,
      p_now: new Date().toISOString(),
    });
    if (result.error) throw result.error;
    if (!result.data?.ok) throw terminalDeliveryError(result.data?.reason);
    const registration = result.data.registration;
    if (!registration?.registration_id || !registration?.fcm_token) {
      throw terminalDeliveryError('push_registration_missing');
    }
    return registration;
  }

  async function recordRegistrationDelivery(registration, { succeeded, permanent = false, error = null } = {}) {
    const tokenHash = crypto.createHash('sha256').update(String(registration?.fcm_token || '')).digest('hex');
    if (!registration?.registration_id || !/^[0-9a-f]{64}$/.test(tokenHash)
      || (registration.token_hash && registration.token_hash !== tokenHash)) {
      throw terminalDeliveryError('push_registration_binding_invalid');
    }
    const result = await db.rpc('mz_record_employee_push_delivery', {
      p_registration_id: registration.registration_id,
      p_token_hash: tokenHash,
      p_succeeded: succeeded === true,
      p_permanent: permanent === true,
      p_error: error ? clip(error, 2000) : null,
      p_now: new Date().toISOString(),
    });
    if (result.error) throw result.error;
    return result.data?.current === true;
  }

  async function claimEventDelivery(job, instance, credential, assignmentEpoch, registration) {
    const tokenHash = crypto.createHash('sha256').update(String(registration?.fcm_token || '')).digest('hex');
    if (!registration?.registration_id || !/^[0-9a-f]{64}$/.test(tokenHash)
      || (registration.token_hash && registration.token_hash !== tokenHash)) {
      throw terminalDeliveryError('push_registration_binding_invalid');
    }
    const result = await db.rpc('mz_claim_employee_event_push_delivery', {
      p_job_id: job.job_id,
      p_lease_token: job.lease_token,
      p_instance_id: instance.instance_id,
      p_credential_id: credential,
      p_assignment_epoch: assignmentEpoch,
      p_registration_id: registration.registration_id,
      p_token_hash: tokenHash,
      p_now: new Date().toISOString(),
    });
    if (result.error) throw result.error;
    if (!result.data?.ok) {
      if (result.data?.defer_finish === true) {
        throw deferredDeliveryError(result.data?.reason || 'event_push_delivery_in_flight');
      }
      throw terminalDeliveryError(result.data?.reason || 'event_push_instance_superseded');
    }
    return result.data;
  }

  async function recordEventDelivery(job, instance, credential, assignmentEpoch, registration, providerMessageId) {
    const tokenHash = crypto.createHash('sha256').update(String(registration?.fcm_token || '')).digest('hex');
    if (!registration?.registration_id || !/^[0-9a-f]{64}$/.test(tokenHash)
      || (registration.token_hash && registration.token_hash !== tokenHash)) {
      throw terminalDeliveryError('push_registration_binding_invalid');
    }
    const result = await db.rpc('mz_record_employee_event_push_delivery', {
      p_job_id: job.job_id,
      p_lease_token: job.lease_token,
      p_instance_id: instance.instance_id,
      p_credential_id: credential,
      p_assignment_epoch: assignmentEpoch,
      p_registration_id: registration.registration_id,
      p_token_hash: tokenHash,
      p_provider_message_id: providerMessageId,
      p_now: new Date().toISOString(),
    });
    if (result.error) throw result.error;
    if (result.data?.current !== true || result.data?.recorded !== true) {
      throw terminalDeliveryError(`${result.data?.reason || 'event_push_instance_superseded'}_after_provider_dispatch`);
    }
    return true;
  }

  async function releaseEventDelivery(job, instance, credential, assignmentEpoch, registration, errorMessage) {
    const tokenHash = crypto.createHash('sha256').update(String(registration?.fcm_token || '')).digest('hex');
    const result = await db.rpc('mz_release_employee_event_push_delivery', {
      p_job_id: job.job_id,
      p_lease_token: job.lease_token,
      p_instance_id: instance.instance_id,
      p_credential_id: credential,
      p_assignment_epoch: assignmentEpoch,
      p_registration_id: registration.registration_id,
      p_token_hash: tokenHash,
      p_error: errorMessage,
      p_now: new Date().toISOString(),
    });
    if (result.error) throw result.error;
    return result.data?.current === true && result.data?.released === true;
  }

  async function getNativeDeliveryReceipt(job, credential, assignmentEpoch) {
    const result = await db.rpc('mz_get_employee_native_push_delivery_receipt', {
      p_job_id: job.job_id,
      p_lease_token: job.lease_token,
      p_credential_id: credential,
      p_assignment_epoch: assignmentEpoch,
    });
    if (result.error) throw result.error;
    if (result.data?.current !== true) {
      throw terminalDeliveryError(result.data?.reason || 'employee_native_push_job_superseded');
    }
    return result.data;
  }

  async function releaseNativeDelivery(job, credential, assignmentEpoch, registration) {
    const tokenHash = crypto.createHash('sha256').update(String(registration?.fcm_token || '')).digest('hex');
    const result = await db.rpc('mz_release_employee_native_push_delivery', {
      p_job_id: job.job_id,
      p_lease_token: job.lease_token,
      p_credential_id: credential,
      p_assignment_epoch: assignmentEpoch,
      p_registration_id: registration.registration_id,
      p_token_hash: tokenHash,
    });
    if (result.error) throw result.error;
    return result.data?.current === true && result.data?.released === true;
  }

  async function prepareNativeDelivery(job, credential, assignmentEpoch, registration) {
    const tokenHash = crypto.createHash('sha256').update(String(registration?.fcm_token || '')).digest('hex');
    if (!registration?.registration_id || !/^[0-9a-f]{64}$/.test(tokenHash)
      || (registration.token_hash && registration.token_hash !== tokenHash)) {
      throw terminalDeliveryError('push_registration_binding_invalid');
    }
    const result = await db.rpc('mz_prepare_employee_native_push_delivery', {
      p_job_id: job.job_id,
      p_lease_token: job.lease_token,
      p_credential_id: credential,
      p_assignment_epoch: assignmentEpoch,
      p_registration_id: registration.registration_id,
      p_token_hash: tokenHash,
      p_now: new Date().toISOString(),
    });
    if (result.error) throw result.error;
    if (result.data?.already_recorded === true) return result.data;
    if (result.data?.current !== true || result.data?.dispatch_authorized !== true) {
      throw terminalDeliveryError(result.data?.reason || 'native_push_delivery_not_authorized');
    }
    return result.data;
  }

  async function recordNativeDelivery(job, credential, assignmentEpoch, registration, providerMessageId) {
    const tokenHash = crypto.createHash('sha256').update(String(registration?.fcm_token || '')).digest('hex');
    if (!registration?.registration_id || !/^[0-9a-f]{64}$/.test(tokenHash)
      || (registration.token_hash && registration.token_hash !== tokenHash)) {
      throw terminalDeliveryError('push_registration_binding_invalid');
    }
    const result = await db.rpc('mz_record_employee_native_push_delivery', {
      p_job_id: job.job_id,
      p_lease_token: job.lease_token,
      p_credential_id: credential,
      p_assignment_epoch: assignmentEpoch,
      p_registration_id: registration.registration_id,
      p_token_hash: tokenHash,
      p_provider_message_id: providerMessageId,
      p_now: new Date().toISOString(),
    });
    if (result.error) throw result.error;
    if (result.data?.current !== true || result.data?.recorded !== true) {
      throw terminalDeliveryError(`${result.data?.reason || 'employee_native_push_job_superseded'}_after_provider_dispatch`);
    }
    return true;
  }

  app.use(API_PREFIX, (req, res, next) => {
    setCors(req, res);
    if (req.method === 'OPTIONS') return res.sendStatus(200);
    next();
  });
  app.get(`${API_PREFIX}/health`, async (_req, res) => {
    let databaseReachable = false;
    if (db && authReadConfigured) {
      try {
        const rows = await runReadOnlySql('select true as employee_notification_auth_ready');
        databaseReachable = rows?.[0]?.employee_notification_auth_ready === true;
      } catch {
        databaseReachable = false;
      }
    }
    const ok = Boolean(db && pushRuntime?.configured && authReadConfigured && databaseReachable);
    res.status(ok ? 200 : 503).json({
      ok,
      contract_version: 'employee-native-push.v2',
      provider: 'fcm',
      messenger_fallback: false,
      notification_kinds: ['event_three_days_before', 'event_two_days_before', 'event_shift_plus_15', 'message', 'due_soon', 'overdue'],
      swipe_dismissal: 'local_only',
      dependencies: {
        database_reachable: databaseReachable,
        device_auth_resolver_configured: authReadConfigured,
        push_provider_configured: Boolean(pushRuntime?.configured),
      },
    });
  });

  app.post(`${API_PREFIX}/register`, requireEmployee, async (req, res) => {
    try {
      const id = credentialId(req);
      if (!id) throw Object.assign(new Error('An active employee device credential is required.'), { status: 403 });
      const token = clip(req.body?.token, 4096);
      const platform = clip(req.body?.platform, 16).toLowerCase();
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const result = await db.rpc('mz_register_employee_push', {
        p_credential_id: id,
        p_token: token,
        p_token_hash: tokenHash,
        p_platform: platform,
        p_app_version: clip(req.body?.app_version, 80) || null,
        p_app_build: clip(req.body?.app_build, 120) || null,
      });
      if (result.error) throw result.error;
      const row = Array.isArray(result.data) ? result.data[0] : result.data;
      res.status(200).json({ ok: true, data: {
        registration_id: row.registration_id,
        employee_id: row.employee_id,
        device_id: row.device_id,
        assignment_epoch: row.assignment_epoch,
        registered_at: row.registered_at,
      } });
    } catch (error) { fail(res, error); }
  });

  app.delete(`${API_PREFIX}/register`, requireEmployee, async (req, res) => {
    try {
      const id = credentialId(req);
      const result = await db.from('employee_push_registrations').update({
        active: false, revoked_at: new Date().toISOString(), revoked_reason: 'client_unregistered', updated_at: new Date().toISOString(),
      }).eq('credential_id', id).eq('active', true);
      if (result.error) throw result.error;
      res.status(200).json({ ok: true, data: { unregistered: true } });
    } catch (error) { fail(res, error); }
  });

  app.get(`${API_PREFIX}/events`, requireEmployee, async (req, res) => {
    try {
      const auth = originalEventAuth(req);
      const query = req.query || {};
      if (Object.keys(query).some(k => k !== 'notification_key')) throw eventPending();
      const key = Object.hasOwn(query, 'notification_key') ? exactEventKey(query.notification_key) : null;
      let selection = db.from('event_push_instances')
        .select('notification_key,event_id,notification_kind,scheduled_for,state,sent_at,opened_at,instance_id,credential_id,employee_id,device_id,assignment_epoch,event_revision,service_date,cancelled_at')
        .eq('credential_id', auth.credential_id).eq('employee_id', auth.employee_id)
        .eq('device_id', auth.device_id).eq('assignment_epoch', auth.assignment_epoch);
      if (key !== null) selection = selection.eq('notification_key', key);
      const result = await selection.order('scheduled_for', { ascending: false }).limit(key === null ? 100 : 2);
      if (result.error) throw result.error;
      if (!Array.isArray(result.data) || result.data.length > (key === null ? 100 : 1)) throw eventPending();
      const data = [], seen = new Set();
      for (const value of result.data) {
        const row = originalEventRow(value, auth, key);
        if (seen.has(row.instance_id) || seen.has(row.notification_key)) throw eventPending();
        seen.add(row.instance_id); seen.add(row.notification_key);
        let validity = 'UNKNOWN';
        if (row.cancelled_at !== null || row.state === 'cancelled' || !EVENT_KINDS.has(row.notification_kind)) {
          validity = 'WITHHELD';
        } else {
          // Existing service-callable owning guards; no private live-source RPC
          // exposure, raw Event payload, new grant or parser-derived approval.
          const event = await db.rpc('app_event_manager_digest_candidate', {
            p_event_id: row.event_id, p_at: new Date().toISOString(),
          });
          // SQL event_date is the original instance's service date. An advance
          // reminder_date is different; UTC instant calendar is not Zoo date.
          const sourceDate = value => typeof value === 'string'
            && /^\d{4}-\d{2}-\d{2}$/.test(value) && value.slice(0,4) !== '0000'
            && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
            && new Date(value + 'T00:00:00Z').toISOString().slice(0,10) === value;
          if (!event.error && Array.isArray(event.data) && event.data.length === 0) validity = 'WITHHELD';
          else if (!event.error && Array.isArray(event.data) && event.data.length === 1
            && Number.isSafeInteger(event.data[0]?.event_revision)
            && sourceDate(event.data[0]?.event_date)
            && eventInstant(event.data[0]?.occurrence_starts_at)) {
            if (event.data[0].event_revision !== row.event_revision
              || event.data[0].event_date !== row.service_date) validity = 'WITHHELD';
            else {
              const schedule = await db.rpc('mz_event_reminder_schedule', {
                p_event_id: row.event_id, p_event_revision: row.event_revision,
                p_employee_id: auth.employee_id, p_notification_kind: row.notification_kind,
              });
              if (!schedule.error && Array.isArray(schedule.data)) {
                if (schedule.data.length === 0) validity = 'WITHHELD';
                else if (schedule.data.length === 1
                  && sourceDate(schedule.data[0]?.reminder_date)
                  && Date.parse(eventInstant(schedule.data[0]?.scheduled_for)) === Date.parse(eventInstant(row.scheduled_for))) validity = 'CURRENT';
              }
            }
          }
        }
        const projected = { notification_key: row.notification_key, event_id: row.event_id,
          notification_kind: row.notification_kind, scheduled_for: eventInstant(row.scheduled_for), state: row.state,
          sent_at: eventInstant(row.sent_at, true), opened_at: eventInstant(row.opened_at, true),
          instance_id: row.instance_id, ...auth, event_revision: row.event_revision, event_validity: validity };
        if (validity === 'CURRENT' && row.state === 'opened') projected.open_receipt = originalEventOpenReceipt(row, auth, row.notification_key);
        data.push(projected);
      }
      // Missing rows/history are UNKNOWN, never deletion/denial or permission
      // to renew an original POST. Fixed key GET does not mutate any receipt.
      res.status(200).json({ ok: true, data });
    } catch (error) { fail(res, error); }
  });

  app.post(`${API_PREFIX}/opened`, requireEmployee, async (req, res) => {
    try {
      const auth = originalEventAuth(req);
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).length !== 1 || !Object.hasOwn(req.body, 'notification_key')) throw eventPending();
      const key = exactEventKey(req.body.notification_key);
      const result = await db.rpc('mz_mark_employee_event_opened', {
        p_credential_id: auth.credential_id,
        p_notification_key: key,
      });
      if (result.error) throw result.error;
      if (Array.isArray(result.data) && result.data.length !== 1) throw eventPending();
      const row = Array.isArray(result.data) ? result.data[0] : result.data;
      res.status(200).json({ ok: true, data: originalEventOpenReceipt(row, auth, key) });
    } catch (error) { fail(res, error); }
  });

  app.post(`${API_PREFIX}/test`, requireManagerWrite, async (req, res) => {
    try {
      if (!db || !pushRuntime?.configured) {
        throw Object.assign(new Error('Employee push delivery is not configured.'), { status: 503 });
      }
      const deviceIdentifier = clip(req.body?.device_id, 80).toUpperCase();
      if (!/^KIOSK_(0[2-9]|10)$/.test(deviceIdentifier)) {
        throw Object.assign(new Error('A canonical custodial KIOSK device ID is required.'), { status: 422 });
      }
      const requestedKinds = Array.isArray(req.body?.kinds) && req.body.kinds.length
        ? [...new Set(req.body.kinds.map((value) => clip(value, 40).toLowerCase()))]
        : [...EMPLOYEE_TEST_KINDS];
      if (requestedKinds.some((kind) => !EMPLOYEE_TEST_KINDS.has(kind))) {
        throw Object.assign(new Error('Notification kinds must be event, message, due_soon, or overdue.'), { status: 422 });
      }
      const deviceResult = await db.from('devices')
        .select('id,device_id,device_name,assigned_employee_id,assignment_epoch')
        .eq('device_id', deviceIdentifier).eq('active', true).single();
      if (deviceResult.error) throw deviceResult.error;
      const device = deviceResult.data;
      if (!device?.assigned_employee_id || !Number.isSafeInteger(Number(device.assignment_epoch))) {
        throw Object.assign(new Error('The target phone does not have an active employee assignment.'), { status: 409 });
      }
      const registrationResult = await db.from('employee_push_registrations')
        .select('registration_id,credential_id,device_id,employee_id,assignment_epoch,last_seen_at')
        .eq('device_id', device.id).eq('employee_id', device.assigned_employee_id)
        .eq('assignment_epoch', Number(device.assignment_epoch))
        .eq('active', true).is('revoked_at', null)
        .order('last_seen_at', { ascending: false }).limit(1).maybeSingle();
      if (registrationResult.error) throw registrationResult.error;
      const registration = registrationResult.data;
      if (!registration) {
        throw Object.assign(new Error('The target phone has not registered for employee notifications.'), { status: 409 });
      }
      const runId = crypto.randomUUID();
      const now = new Date().toISOString();
      const jobs = requestedKinds.map((kind) => {
        const notification = buildManagerTestNotification(kind, { runId, deviceIdentifier });
        return {
          job_key: `employee-manager-test:${runId}:${kind}:${registration.credential_id}`,
          job_type: 'employee_native_push',
          source_id: crypto.randomUUID(),
          available_at: now,
          payload_json: {
            credential_id: registration.credential_id,
            employee_id: registration.employee_id,
            device_id: registration.device_id,
            device_identifier: deviceIdentifier,
            assignment_epoch: Number(registration.assignment_epoch),
            channel_id: notification.channel_id,
            title: notification.title,
            body: notification.body,
            data_json: notification.data_json,
          },
        };
      });
      const inserted = await db.from('operational_notification_jobs')
        .insert(jobs).select('job_id,job_key,status,payload_json');
      if (inserted.error) throw inserted.error;
      const delivery = await sweep({ limit: Math.max(25, jobs.length) });
      res.status(202).json({ ok: true, data: {
        run_id: runId,
        device_id: deviceIdentifier,
        kinds: requestedKinds,
        jobs: (inserted.data || []).map((job) => ({
          job_id: job.job_id,
          job_key: job.job_key,
          status: job.status,
          channel_id: job.payload_json?.channel_id,
          notification_type: job.payload_json?.data_json?.notification_type,
        })),
        delivery,
      } });
    } catch (error) { fail(res, error); }
  });

  async function deliverClaimedJob(job) {
    if (job?.job_type === 'employee_native_push' && job.payload_json?.data_json?.kind === 'employee_schedule_ownership') {
      return deliverNativeScheduleJob({db,pushRuntime,job});
    }
    // Never allow SCHEDULE, malformed aliases or test flags to reach a legacy
    // sender before its separate source/qualification/lifecycle admission.
    holdUnqualifiedNativeScheduleJob(job);
    // Snapshot only the real MESSAGE lane before any await. Other kind and
    // explicit manager-test behavior remains unchanged.
    const originalMessage = isOriginalMessageJob(job);
    if (originalMessage) return deliverNativeMessageJob({db,pushRuntime,job});
    if (job?.job_type === 'employee_event_push') {
      return deliverNativeEventJob({db,pushRuntime,job,eventBody: projection => buildEmployeeEventReminderBody({
        ...projection,
        start_time: eventTimeWithZone(projection.start_instant_utc),
        end_time: eventTimeWithZone(projection.end_instant_utc),
      }, projection.employee_name)});
    }
    if (job?.job_type === 'employee_native_push' && job.payload_json?.data_json?.kind === 'employee_lunch_coverage'
      && !Object.hasOwn(job.payload_json.data_json, 'test_delivery')) {
      return deliverNativeLunchJob({ db, pushRuntime, job });
    }
    if (job?.job_type === 'employee_native_push' && job.payload_json?.data_json?.kind === 'employee_location_status'
      && !Object.hasOwn(job.payload_json.data_json, 'test_delivery')) {
      return deliverNativeLocationJob({ db, pushRuntime, job });
    }
    let registration = null;
    let eventInstance = null;
    let credential = null;
    let assignmentEpoch = null;
    let providerBoundaryPrepared = false;
    try {
      let push;
      let channelId;
      if (job.job_type === 'employee_event_push') {
        const instanceResult = await db.from('event_push_instances').select('*')
          .eq('instance_id', job.source_id).single();
        if (instanceResult.error) throw instanceResult.error;
        eventInstance = instanceResult.data;
        credential = eventInstance.credential_id;
        assignmentEpoch = eventInstance.assignment_epoch;
        channelId = 'employee-events';
        push = {
          title: 'Assigned event reminder',
          body: null,
          data_json: {
            kind: 'employee_event',
            notification_type: 'event',
            event_id: eventInstance.event_id,
            notification_key: eventInstance.notification_key,
            notification_kind: eventInstance.notification_kind,
            route: `events.html?hub=employee&event_id=${eventInstance.event_id}`,
          },
        };
      } else if (job.job_type === 'employee_native_push') {
        const payload = job.payload_json && typeof job.payload_json === 'object' ? job.payload_json : {};
        credential = clip(payload.credential_id, 80);
        assignmentEpoch = Number(payload.assignment_epoch);
        channelId = clip(payload.channel_id, 80) || 'employee-messages';
        push = {
          title: clip(payload.title, 180) || 'Memphis Zoo',
          body: clip(payload.body, 1000) || 'You have a new notification.',
          data_json: payload.data_json && typeof payload.data_json === 'object' ? payload.data_json : {},
        };
      } else {
        throw new Error(`Unsupported employee notification job type: ${clip(job.job_type, 120)}`);
      }
      if (!credential || !Number.isSafeInteger(assignmentEpoch) || assignmentEpoch < 1) {
        throw new Error('Employee native push job is missing its assignment-bound recipient.');
      }
      if (!eventInstance) {
        const receipt = await getNativeDeliveryReceipt(job, credential, assignmentEpoch);
        if (receipt.already_recorded === true) return { provider_message_id: receipt.provider_message_id, replayed: true };
        if (receipt.delivery_outcome_unknown === true) {
          throw terminalDeliveryError(receipt.reason || 'native_push_delivery_outcome_unknown');
        }
      }
      // A job can outlive either its credential or employee assignment.  Check
      // once after claim, then again immediately before the provider boundary.
      // The database resolver also reconciles stale registration state.
      registration = await resolveAuthorizedDelivery(credential, assignmentEpoch);
      if (typeof beforeFinalDeliveryCheck === 'function') {
        await beforeFinalDeliveryCheck({ job, credential, assignmentEpoch, registration });
      }
      registration = await resolveAuthorizedDelivery(credential, assignmentEpoch);
      if (push.data_json?.kind === 'employee_location_status' && push.data_json.test_delivery !== true) {
        const current = await db.rpc('mz_validate_employee_location_reminder', {
          p_job_id: job.job_id, p_lease_token: job.lease_token, p_now: new Date().toISOString(),
        });
        if (current.error) throw current.error;
        if (current.data?.current !== true) {
          throw terminalDeliveryError(current.data?.reason || 'location_reminder_superseded');
        }
      }
      if (eventInstance) {
        const claimed = await claimEventDelivery(job, eventInstance, credential, assignmentEpoch, registration);
        if (claimed.already_recorded === true) {
          return { provider_message_id: claimed.provider_message_id, replayed: true };
        }
        providerBoundaryPrepared = true;
        // Content is read only for this exact leased instance after the
        // database has authorized its dispatch. Raw manager/source notes and
        // stale legacy venue display never enter the spoken payload.
        const current = await db.rpc('mz_employee_event_push_current_projection', {
          p_job_id: job.job_id, p_lease_token: job.lease_token,
          p_instance_id: eventInstance.instance_id, p_credential_id: credential,
          p_assignment_epoch: assignmentEpoch,
        });
        if (current.error) {
          const error = current.error;
          error.deliveryNotAccepted = true;
          throw error;
        }
        if (current.data?.current !== true
          || current.data.event_id !== eventInstance.event_id
          || Number(current.data.event_revision) !== Number(eventInstance.event_revision)
          || current.data.instance_id !== eventInstance.instance_id
          || current.data.employee_id !== eventInstance.employee_id
          || current.data.notification_key !== eventInstance.notification_key) {
          const error = terminalDeliveryError(current.data?.reason || 'event_projection_identity_superseded');
          error.deliveryNotAccepted = true;
          throw error;
        }
        try {
          push.body = buildEmployeeEventReminderBody({
            ...current.data,
            start_time: eventTimeWithZone(current.data.start_instant_utc),
            end_time: eventTimeWithZone(current.data.end_instant_utc),
          }, current.data.employee_name);
        } catch (error) {
          error.deliveryNotAccepted = true;
          error.terminal = true;
          throw error;
        }
      } else {
        const prepared = await prepareNativeDelivery(job, credential, assignmentEpoch, registration);
        if (prepared.already_recorded === true) {
          return { provider_message_id: prepared.provider_message_id, replayed: true };
        }
        providerBoundaryPrepared = true;
        if (originalMessage) {
          push = authorizedMessagePush(prepared.message_projection, job, registration);
          channelId = 'employee-messages';
        }
      }
      // Carry the same immutable recipient/job identity through the handset
      // outbox. A saved receipt must never be relabelled after recovery or a
      // reassignment to another employee on the same KIOSK identifier.
      if (!eventInstance && ['employee_lunch_coverage','employee_location_status'].includes(push.data_json?.kind)) {
        push.data_json = {...push.data_json, receipt_job_id:job.job_id,
          receipt_credential_id:credential,receipt_assignment_epoch:String(assignmentEpoch),
          receipt_employee_id:job.payload_json.employee_id,receipt_device_id:job.payload_json.device_identifier};
      }
      const providerMessageId = await pushRuntime.send(push, registration, { channelId });
      const recorded = eventInstance
        ? await recordEventDelivery(job, eventInstance, credential, assignmentEpoch, registration, providerMessageId)
        : await recordNativeDelivery(job, credential, assignmentEpoch, registration, providerMessageId);
      if (!recorded) {
        throw terminalDeliveryError('push_registration_superseded_after_provider_dispatch');
      }
      return { provider_message_id: providerMessageId };
    } catch (error) {
      const errorMessage = clip(error?.message || 'FCM provider request failed.', 2000);
      if (error?.deferFinish === true) throw error;
      if (providerBoundaryPrepared && error?.deliveryNotAccepted === true) {
        const released = eventInstance
          ? await releaseEventDelivery(job, eventInstance, credential, assignmentEpoch, registration, errorMessage)
          : await releaseNativeDelivery(job, credential, assignmentEpoch, registration);
        if (!released) {
          throw terminalDeliveryError(eventInstance
            ? 'event_push_delivery_release_superseded'
            : 'native_push_delivery_release_superseded');
        }
        providerBoundaryPrepared = false;
      }
      if (providerBoundaryPrepared && error?.deliveryNotAccepted !== true && error?.terminal !== true) {
        error.terminal = true;
        error.permanent = true;
        error.code = eventInstance ? 'event_push_delivery_outcome_unknown' : 'native_push_delivery_outcome_unknown';
      }
      const authorityTerminal = error?.terminal === true;
      let providerResultSuperseded = false;
      if (registration?.registration_id && !authorityTerminal) {
        const current = await recordRegistrationDelivery(registration, {
          succeeded: false,
          permanent: error?.permanent === true,
          error: errorMessage,
        });
        if (!current) {
          providerResultSuperseded = true;
          error.permanent = false;
          error.terminal = false;
          error.code = 'push_registration_rotated_after_provider_failure';
        }
      }
      if (job.job_type === 'employee_event_push') {
        const eventUpdate = error?.terminal === true
          ? { state: 'cancelled', cancelled_at: new Date().toISOString(), last_error: errorMessage, updated_at: new Date().toISOString() }
          : {
            state: 'failed', dispatch_job_id: null, dispatch_lease_token: null, dispatch_registration_id: null,
            dispatch_token_hash: null, dispatch_started_at: null, last_error: errorMessage, updated_at: new Date().toISOString(),
          };
        const eventResult = await db.from('event_push_instances').update(eventUpdate)
          .eq('instance_id', job.source_id).in('state', ['pending', 'leased', 'failed'])
          .select('instance_id').maybeSingle();
        if (eventResult.error) throw eventResult.error;
      }
      if (error?.permanent === true && !authorityTerminal && !providerResultSuperseded) {
        error.terminal = true;
        error.code ||= 'push_token_rejected';
      }
      throw error;
    }
  }

  async function sweep({ limit = 25 } = {}) {
    if (stopping) return { ok: false, skipped: 'stopping' };
    if (!db || !pushRuntime?.configured || activeSweep) return { ok: false, skipped: activeSweep ? 'in_flight' : 'not_configured' };
    activeSweep = runSweep(limit);
    try { return await activeSweep; } finally { activeSweep = null; }
  }

  async function runSweep(limit) {
    // One bounded preparation pass in the existing sweep, not another timer.
    // It never delays current human-message delivery or authorizes native send.
    const schedulePreparation = prepareNativeScheduleSourceJobs({ db });
    const departurePreparation = prepareNativeScheduleSourceJobs({ db, departure: true });
    try {
      const now = new Date().toISOString();
      const enqueueResults = await Promise.allSettled([
        db.rpc('mz_enqueue_employee_event_pushes', { p_now: now }),
        db.rpc('mz_enqueue_employee_location_pushes', { p_now: now }),
        db.rpc('mz_enqueue_employee_lunch_coverage_pushes', { p_now: now }),
      ]);
      const failedEnqueue = enqueueResults.find(result => result.status === 'rejected');
      if (failedEnqueue) throw failedEnqueue.reason;
      const [eventsEnqueued, locationsEnqueued, lunchEnqueued] = enqueueResults.map(result => result.value);
      if (eventsEnqueued.error) throw eventsEnqueued.error;
      if (locationsEnqueued.error) throw locationsEnqueued.error;
      if (lunchEnqueued.error) throw lunchEnqueued.error;
      const ready = await db.from('operational_notification_jobs').select('job_key')
        .in('job_type', ['employee_event_push', 'employee_native_push']).in('status', ['pending', 'leased'])
        .lte('available_at', now).order('available_at').limit(limit);
      if (ready.error) throw ready.error;
      const jobs = [];
      for (const candidate of ready.data || []) {
        if (stopping) break;
        const claimed = await db.rpc('claim_operational_notification_job_by_key', {
          p_job_key: candidate.job_key, p_worker_id: workerId, p_lease_seconds: 120,
        });
        if (claimed.error) throw claimed.error;
        const job = Array.isArray(claimed.data) ? claimed.data[0] : claimed.data;
        if (['employee_event_push', 'employee_native_push'].includes(job?.job_type)) jobs.push(job);
      }
      for (const job of jobs) {
        let succeeded = false;
        let errorMessage = null;
        let terminal = false;
        let deferFinish = false;
        try {
          await deliverClaimedJob(job);
          succeeded = true;
        } catch (error) {
          errorMessage = clip(error?.message || 'FCM provider request failed.', 2000);
          terminal = error?.terminal === true;
          deferFinish = error?.deferFinish === true;
        }
        if (deferFinish) continue;
        const finished = terminal
          ? await db.rpc('finish_operational_notification_job_terminal', {
            p_job_id: job.job_id, p_lease_token: job.lease_token, p_error: errorMessage,
          })
          : await db.rpc('finish_operational_notification_job', {
            p_job_id: job.job_id, p_lease_token: job.lease_token, p_succeeded: succeeded,
            p_error: errorMessage, p_retry_seconds: 120,
          });
        if (finished.error) throw finished.error;
      }
      return {
        ok: true,
        enqueued: { events: eventsEnqueued.data, locations: locationsEnqueued.data, lunch: lunchEnqueued.data },
        claimed: jobs.length,
        schedule_preparation: await schedulePreparation,
        departure_preparation: await departurePreparation,
      };
    } finally {
      // Keep the existing single-flight lifecycle until its bounded source
      // work settles, including an unrelated ordinary-lane failure.
      await Promise.all([schedulePreparation, departurePreparation]);
    }
  }

  if (typeof registerOperationalJobHandler === 'function') {
    registerOperationalJobHandler('employee_event_push', deliverClaimedJob);
    registerOperationalJobHandler('employee_native_push', deliverClaimedJob);
  }

  const timer = setInterval(() => { void sweep().catch((error) => console.error('employee native push sweep failed:', error)); }, SWEEP_MS);
  timer.unref?.();
  function stop() {
    stopping = true;
    clearInterval(timer);
    return activeSweep ?? Promise.resolve();
  }
  const runtime = { sweep, stop, deliverClaimedJob, configured: Boolean(db && pushRuntime?.configured) };
  runtimeByApp.set(app, runtime);
  return runtime;
}
