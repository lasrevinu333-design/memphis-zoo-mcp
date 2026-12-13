#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";

const { Client } = pg;

export const DEFAULT_EXPECTED_DEVICE_IDS = Object.freeze(
  Array.from({ length: 9 }, (_, index) => `KIOSK_${String(index + 2).padStart(2, "0")}`),
);

export const MANUAL_PHYSICAL_REQUIREMENTS = Object.freeze([
  "Fully Kiosk license is active and the kiosk configuration survives reboot",
  "Wake and unlock Custodial deliberately. The correct physical NFC tag starts the right location once and the same tag finishes it once",
  "Screen off blocks accidental taps. Background work stays current. Wake returns to the Custodial clock and swipe returns to the kiosk",
  "Alerts and voice play at intelligible speed and remain audible for their full duration",
  "Measure from tone end to first audible speech. Aim for 3.1 seconds and stay under five seconds. Verify the whole announcement plays",
  "Offline work survives reconnect without duplication or loss",
]);

export const PHONE_READINESS_QUERY = `
with expected(device_id) as (
  select unnest($1::text[])
), valid_credentials as (
  select device_id, credential_id, confirmed_at, last_used_at
  from public.device_auth_credentials
  where isfinite(confirmed_at) and confirmed_at<=now() and revoked_at is null
    and isfinite(expires_at) and expires_at>now()
    and not (coalesce(metadata_json,'{}'::jsonb) ? 'retained_original_enrollment')
)
select
  e.device_id,
  d.id as device_pk,
  d.active,
  employee.id as assigned_employee_id,
  d.assignment_epoch,
  d.last_seen_at,
  s.frontend_version,
  s.queue_count,
  s.retry_count,
  (s.oldest_item_at is null and s.queue_authority_groups='[]'::jsonb) as queue_detail_empty,
  s.last_error,
  s.updated_at as sync_updated_at,
  (select count(*)::integer from valid_credentials c where c.device_id=d.id) as active_credentials,
  (select count(*)::integer from public.employee_push_registrations p
   join valid_credentials c on c.device_id=p.device_id and c.credential_id=p.credential_id
   where p.device_id=d.id and p.active and p.revoked_at is null
     and p.employee_id=d.assigned_employee_id and p.assignment_epoch=d.assignment_epoch) as active_push_registrations,
  (select max(p.last_successful_delivery_at) from public.employee_push_registrations p
   join valid_credentials c on c.device_id=p.device_id and c.credential_id=p.credential_id
   where p.device_id=d.id and p.active and p.revoked_at is null
     and p.employee_id=d.assigned_employee_id and p.assignment_epoch=d.assignment_epoch) as last_push_delivery_at,
  exists (select 1 from public.employee_native_push_generations history
          where history.device_id=d.id or history.device_identifier=d.device_id) as uses_native_generations,
  push.finalized_at as native_finalized_at,
  push.received_at as native_received_at,
  push.displayed_at as native_displayed_at,
  -- Ordinary proofs touch the credential. A successful audit row alone
  -- may be a logout, enrollment or restricted offline recovery instead.
  (select max(c.last_used_at) from valid_credentials c
   where c.device_id=d.id and c.last_used_at > c.confirmed_at and c.last_used_at <= now()
     and exists (
       select 1 from public.device_auth_events a
       where a.device_id=c.device_id and a.credential_id=c.credential_id
         and a.success and a.created_at <= c.last_used_at
         and a.event_type in ('device_credential_confirmed','custodial_enrollment_operation_confirmed')
     )) as last_successful_auth_at,
  nfc.last_scan_start_at,
  nfc.last_scan_at,
  proximity.last_proximity_at,
  (select max(n.acknowledged_at) from public.device_notification_acknowledgements n
   join valid_credentials c on c.device_id=d.id and c.credential_id=n.credential_id
   where n.device_identifier=e.device_id and n.employee_id=d.assigned_employee_id
     and n.assignment_epoch=d.assignment_epoch and n.acknowledged_at>=c.confirmed_at) as last_notification_ack_at
from expected e
left join public.devices d on d.device_id=e.device_id
-- Use the employee eligibility rules of the native device transport.
left join public.employees employee on employee.id=d.assigned_employee_id
  and employee.active and employee.employee_code ~* '^EMP[0-9]+$'
left join public.device_sync_status s on s.device_id=d.id
-- The current transport writes attested receipts, not the legacy delivery
-- timestamp. Pair the two actions on one record before choosing a delivery.
left join lateral (
  select f.finalized_at,
         min(ev.server_received_at) filter (where ev.action='received') as received_at,
         max(ev.server_received_at) filter (where ev.action='displayed') as displayed_at
  from public.employee_native_push_generations g
  join public.employee_push_registrations r on r.registration_id=g.registration_id
    and r.device_id=g.device_id and r.employee_id=g.employee_id
    and r.assignment_epoch=g.assignment_epoch and r.credential_id=g.credential_id
    and r.active and r.revoked_at is null
  join valid_credentials c on c.credential_id=g.credential_id and c.device_id=g.device_id
  join public.employee_native_provider_events ev on ev.generation_id=g.generation_id
    and ev.credential_id=g.credential_id and ev.action in ('received','displayed')
  join public.employee_native_provider_event_requests req on req.native_request_id=ev.first_native_request_id
    and req.attestation_digest=ev.first_attestation_digest and req.credential_id=ev.credential_id
    and req.server_received_at=ev.server_received_at
  join public.employee_native_alert_finalizations f on f.job_id=ev.job_id
    and f.payload->>'generation_id'=g.generation_id::text
    and f.content_sha256=ev.original_event->>'content_sha256'
    and f.finalized_at>=g.activated_at and f.finalized_at<=ev.server_received_at
  join public.employee_native_alert_outcomes o on o.job_id=f.job_id and o.operation_id=f.outcome_operation_id
    and o.provider_outcome='provider_accepted' and o.recorded_at between f.finalized_at and now()
  where g.device_id=d.id and g.device_identifier=d.device_id
    and g.employee_id=d.assigned_employee_id and g.assignment_epoch=d.assignment_epoch
    and g.revoked_at is null and g.dispatch_retired_at is null
    and ev.server_received_at<=now()
    and ev.original_event->>'principal_digest'=g.principal_digest
    and ev.original_event->>'token_digest'=g.token_digest
    and ev.original_event->>'receipt_device_id'=g.device_identifier
    and ev.original_event->>'receipt_employee_id'=g.employee_id::text
    and ev.original_event->>'receipt_assignment_epoch'=g.assignment_epoch::text
    and ev.original_event->>'receipt_credential_id'=g.credential_id::text
    and ev.original_event->>'receipt_job_id'=ev.job_id::text
    and ev.original_event->>'generation_id'=ev.generation_id::text
    and ev.original_event->>'record_id'=ev.record_id and ev.original_event->>'action'=ev.action
  group by f.finalized_at,ev.generation_id,ev.job_id,ev.record_id
  having min(ev.server_received_at) filter (where ev.action='received')
      <= max(ev.server_received_at) filter (where ev.action='displayed')
  order by f.finalized_at desc, received_at desc, ev.job_id, ev.record_id
  limit 1
) push on true
left join lateral (
  -- Keep both times on one original visit, including overlapping offline work.
  select start_event.scanned_at as last_scan_start_at,
         finish_event.scanned_at as last_scan_at
  from public.custodial_offline_actor_contexts context
  join valid_credentials c on c.device_id=context.device_id and c.credential_id=context.credential_id
  join public.custodial_offline_reconciliation_records reconciliation
    on reconciliation.context_id=context.context_id and reconciliation.state='committed'
   and reconciliation.occurrence_id=context.occurrence_id
   and reconciliation.occurrence_fingerprint=context.occurrence_fingerprint
   and reconciliation.original_employee_id=context.employee_id and reconciliation.device_id=context.device_id
   and reconciliation.location_id=context.location_id and reconciliation.credential_id=context.credential_id
   and reconciliation.client_session_id=context.client_session_id
  join public.custodial_offline_scan_event_evidence start_evidence
    on start_evidence.context_id=context.context_id
   and start_evidence.reconciliation_id=reconciliation.reconciliation_id
   and start_evidence.session_id=reconciliation.session_id
   and start_evidence.client_event_id=context.native_scan_entry_id::text
  join public.scan_events start_event
    on start_event.client_event_id=start_evidence.client_event_id
   and start_event.session_id=reconciliation.session_id
  join public.custodial_offline_scan_event_evidence finish_evidence
    on finish_evidence.context_id=context.context_id
   and finish_evidence.reconciliation_id=reconciliation.reconciliation_id
   and finish_evidence.session_id=reconciliation.session_id
   and finish_evidence.client_event_id=context.native_finish_scan_entry_id::text
  join public.scan_events finish_event
    on finish_event.client_event_id=finish_evidence.client_event_id
   and finish_event.session_id=reconciliation.session_id
  join public.sessions completed_session
    on completed_session.id=reconciliation.session_id and completed_session.status='closed'
   and completed_session.device_id=context.device_id and completed_session.employee_id=context.employee_id
   and completed_session.location_id=context.location_id and completed_session.client_session_id=context.client_session_id
   and completed_session.started_at=context.started_at and completed_session.ended_at=context.native_completed_at
  where context.device_id=d.id and context.employee_id=d.assigned_employee_id
    and context.assignment_epoch=d.assignment_epoch and context.status='committed'
    and context.native_scan_entry_id is not null
    and context.native_start_attestation_version='custodial-native-start.v1'
    and context.native_start_attestation_sha256 ~ '^[0-9a-f]{64}$'
    and context.native_finish_scan_entry_id is not null
    and context.native_completion_attestation_version='custodial-native-completion.v2'
    and context.native_completion_attestation_sha256 ~ '^[0-9a-f]{64}$'
    and context.native_finish_scan_entry_id<>context.native_scan_entry_id
    and context.native_completed_at>context.started_at
    and start_event.device_id=context.device_id and start_event.location_id=context.location_id
    and start_event.event_type='scan_start' and start_event.result='ok'
    and start_event.payload_json->>'entry_source'='native-nfc'
    and start_event.scanned_at=context.started_at
    and finish_event.device_id=context.device_id and finish_event.location_id=context.location_id
    and finish_event.event_type='scan_finish' and finish_event.result='ok'
    and finish_event.payload_json->>'entry_source'='native-nfc'
    and finish_event.scanned_at=context.native_completed_at
  order by finish_event.scanned_at desc,start_event.scanned_at desc,context.context_id
  limit 1
) nfc on true
left join lateral (
  -- First choose the newest reading, even when it failed. Evaluation time can
  -- help order missing captures but cannot substitute for a GPS observation.
  select case when latest.result='near' and latest.authoritative and latest.authority_scope='surveyed_location_radius'
           and latest.original_employee=d.assigned_employee_id::text and latest.original_epoch=d.assignment_epoch::text
           and latest.observed_at<=latest.evaluated_at and latest.evaluated_at<=now()
           and exists (
             select 1 from public.custodial_offline_actor_contexts a
             join valid_credentials c on c.device_id=a.device_id and c.credential_id=a.credential_id
             where a.client_session_id=latest.session_uuid and a.location_id=latest.location_id
               and a.device_id=d.id and a.employee_id=d.assigned_employee_id and a.assignment_epoch=d.assignment_epoch
               and a.started_at<=latest.observed_at
               and (a.status='activated' or (a.status='committed' and latest.observed_at<=a.native_completed_at))
           ) then latest.observed_at end as last_proximity_at
  from (
    select lower(btrim(p.result)) as result,
           p.metadata_json->'authoritative'='true'::jsonb as authoritative,
           p.metadata_json->>'original_employee_id' as original_employee,
           p.metadata_json->>'original_assignment_epoch' as original_epoch,
           p.metadata_json->>'authority_scope' as authority_scope,
           p.observed_at,p.evaluated_at,p.session_uuid,p.location_id
    from public.device_location_proximity_status p
    where p.device_id=d.id
    order by coalesce(p.observed_at,p.evaluated_at) desc,p.evaluated_at desc,p.location_id,p.session_uuid
    limit 1
  ) latest
) proximity on true
order by e.device_id
`;

function recent(value, cutoffMs, nowMs) {
  if (!(value instanceof Date) && typeof value !== "string") return false;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) && timestamp >= cutoffMs && timestamp <= nowMs;
}

export function evaluatePhoneReadiness(rows, {
  expectedRelease,
  maxStaleMinutes = 15,
  activityWindowHours = 24,
  nowMs = Date.now(),
} = {}) {
  if (!expectedRelease) throw new Error("expectedRelease is required");
  const freshnessCutoff = nowMs - maxStaleMinutes * 60_000;
  // The manager phone-assignment reader expires pending-work counts in five minutes.
  const queueMinutes = Math.min(5, maxStaleMinutes);
  const queueCutoff = nowMs - queueMinutes * 60_000;
  const activityCutoff = nowMs - activityWindowHours * 60 * 60_000;
  const ids = new Set(), duplicates = new Set();
  for (const { device_id } of rows) {
    if (ids.has(device_id)) duplicates.add(device_id);
    ids.add(device_id);
  }
  const devices = rows.map((row) => {
    const gaps = [];
    if (!DEFAULT_EXPECTED_DEVICE_IDS.includes(row.device_id) || duplicates.has(row.device_id)) gaps.push("employee kiosk identifier is unknown or duplicated");
    if (!row.device_pk) gaps.push("device record is missing");
    if (row.active !== true) gaps.push("device is not active");
    if (!row.assigned_employee_id) gaps.push("active employee assignment is missing");
    if (!recent(row.last_seen_at, freshnessCutoff, nowMs)) gaps.push(`device heartbeat is older than ${maxStaleMinutes} minutes`);
    if (!recent(row.sync_updated_at, queueCutoff, nowMs)) gaps.push(`sync status is older than ${queueMinutes} minutes`);
    if (row.frontend_version !== expectedRelease) gaps.push(`frontend is ${row.frontend_version || "missing"}; expected ${expectedRelease}`);
    if (row.queue_count !== 0) gaps.push(`offline queue contains ${row.queue_count ?? "unknown"} item(s)`);
    if (row.retry_count !== 0 || row.queue_detail_empty !== true) gaps.push("offline queue details do not confirm an empty queue");
    if (row.last_error) gaps.push("sync reports an error");
    if (!Number.isSafeInteger(row.active_credentials) || row.active_credentials < 1) gaps.push("active confirmed device credential is missing");
    if (!Number.isSafeInteger(row.active_push_registrations) || row.active_push_registrations < 1) gaps.push("employee-bound active push registration is missing");
    if (!recent(row.last_successful_auth_at, activityCutoff, nowMs)) gaps.push(`successful device authentication is missing within ${activityWindowHours} hours`);
    if (!recent(row.last_scan_start_at, activityCutoff, nowMs) || !recent(row.last_scan_at, activityCutoff, nowMs)
        || new Date(row.last_scan_start_at).getTime() >= new Date(row.last_scan_at).getTime()) gaps.push(`accepted native NFC scan is missing within ${activityWindowHours} hours (start/finish required)`);
    if (!recent(row.last_proximity_at, activityCutoff, nowMs)) gaps.push(`GPS proximity result is missing within ${activityWindowHours} hours`);
    if (!recent(row.last_notification_ack_at, activityCutoff, nowMs)) gaps.push(`notification acknowledgement is missing within ${activityWindowHours} hours`);
    const nativeTimes = [row.native_finalized_at, row.native_received_at, row.native_displayed_at];
    const pushDelivered = row.uses_native_generations === false
      ? recent(row.last_push_delivery_at, activityCutoff, nowMs)
      : row.uses_native_generations === true
        && nativeTimes.every(value => recent(value, activityCutoff, nowMs))
        && new Date(row.native_finalized_at).getTime() <= new Date(row.native_received_at).getTime()
        && new Date(row.native_received_at).getTime() <= new Date(row.native_displayed_at).getTime();
    if (!pushDelivered) gaps.push(`successful native push delivery is missing within ${activityWindowHours} hours`);
    return {
      device_id: row.device_id,
      automated_ready: gaps.length === 0,
      gaps,
      evidence: {
        frontend_version: row.frontend_version || null,
        queue_count: row.queue_count == null ? null : Number(row.queue_count),
        retry_count: row.retry_count == null ? null : Number(row.retry_count),
        queue_detail_empty: row.queue_detail_empty === true,
        last_seen_at: row.last_seen_at || null,
        sync_updated_at: row.sync_updated_at || null,
        last_successful_auth_at: row.last_successful_auth_at || null,
        last_scan_start_at: row.last_scan_start_at || null,
        last_scan_at: row.last_scan_at || null,
        last_proximity_at: row.last_proximity_at || null,
        last_notification_ack_at: row.last_notification_ack_at || null,
        last_push_delivery_at: row.uses_native_generations === false
          ? row.last_push_delivery_at || null : row.native_received_at || null,
        legacy_push_delivery_at: row.last_push_delivery_at || null,
        native_finalized_at: row.native_finalized_at || null,
        native_received_at: row.native_received_at || null,
        native_displayed_at: row.native_displayed_at || null,
      },
    };
  });
  return {
    ok: devices.length > 0 && devices.every((device) => device.automated_ready),
    scope: "automated_phone_handoff_only",
    evaluated_at: new Date(nowMs).toISOString(),
    expected_release: expectedRelease,
    max_stale_minutes: maxStaleMinutes,
    max_queue_stale_minutes: queueMinutes,
    activity_window_hours: activityWindowHours,
    ready_device_count: devices.filter((device) => device.automated_ready).length,
    expected_device_count: devices.length,
    devices,
    physical_acceptance_required_separately: MANUAL_PHYSICAL_REQUIREMENTS,
  };
}

async function main() {
  const databaseUrl = String(process.env.SUPABASE_DB_URL || process.env.DATABASE_URL || "").trim();
  const databaseCaCertPath = String(process.env.SUPABASE_DB_CA_CERT_PATH || "").trim();
  const expectedIds = String(process.env.PHONE_READINESS_EXPECTED_DEVICE_IDS || DEFAULT_EXPECTED_DEVICE_IDS.join(","))
    .split(",").map((value) => value.trim()).filter(Boolean);
  const maxStaleMinutes = Number(process.env.PHONE_READINESS_MAX_STALE_MINUTES || 15);
  const activityWindowHours = Number(process.env.PHONE_READINESS_ACTIVITY_WINDOW_HOURS || 24);
  const enforce = String(process.env.PHONE_READINESS_ENFORCE || "false").toLowerCase() === "true";
  const manifest = JSON.parse(readFileSync(new URL("../release/frontend-release-manifest.json", import.meta.url), "utf8"));
  if (!databaseUrl) throw new Error("SUPABASE_DB_URL or DATABASE_URL is required");
  if (!expectedIds.length) throw new Error("At least one expected device identifier is required");
  if (!Number.isFinite(maxStaleMinutes) || maxStaleMinutes <= 0) throw new Error("PHONE_READINESS_MAX_STALE_MINUTES must be positive");
  if (!Number.isFinite(activityWindowHours) || activityWindowHours <= 0) throw new Error("PHONE_READINESS_ACTIVITY_WINDOW_HOURS must be positive");

  const client = new Client({
    connectionString: databaseUrl,
    application_name: "memphis-zoo-phone-readiness-monitor",
    ...(databaseCaCertPath ? {
      ssl: { ca: readFileSync(resolve(databaseCaCertPath), "utf8"), rejectUnauthorized: true },
    } : {}),
  });
  await client.connect();
  try {
    await client.query("begin read only");
    await client.query("set local statement_timeout = '10s'");
    const result = await client.query(PHONE_READINESS_QUERY, [expectedIds]);
    await client.query("commit");
    const report = evaluatePhoneReadiness(result.rows, {
      expectedRelease: manifest.release_id,
      maxStaleMinutes,
      activityWindowHours,
    });
    console.log(JSON.stringify(report, null, 2));
    if (enforce && !report.ok) process.exitCode = 1;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}

const isMain = process.argv[1]
  && pathToFileURL(resolve(process.argv[1])).href === pathToFileURL(fileURLToPath(import.meta.url)).href;
if (isMain) await main();
