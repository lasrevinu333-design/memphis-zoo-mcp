#!/usr/bin/env node

import assert from "node:assert/strict";
import { PHONE_READINESS_QUERY, evaluatePhoneReadiness } from "./phone-production-readiness.mjs";

assert.match(PHONE_READINESS_QUERY, /custodial_offline_actor_contexts context/i);
assert.match(PHONE_READINESS_QUERY, /reconciliation\.state='committed'/i);
assert.match(PHONE_READINESS_QUERY, /context\.status='committed'/i);
assert.match(PHONE_READINESS_QUERY, /start_evidence\.client_event_id=context\.native_scan_entry_id::text/i);
assert.match(PHONE_READINESS_QUERY, /start_event\.event_type='scan_start' and start_event\.result='ok'/i);
assert.match(PHONE_READINESS_QUERY, /finish_event\.event_type='scan_finish' and finish_event\.result='ok'/i);
assert.match(PHONE_READINESS_QUERY, /start_event\.payload_json->>'entry_source'='native-nfc'/i);
assert.match(PHONE_READINESS_QUERY, /finish_event\.payload_json->>'entry_source'='native-nfc'/i);
assert.match(PHONE_READINESS_QUERY, /native_start_attestation_version='custodial-native-start\.v1'/i);
assert.match(PHONE_READINESS_QUERY, /native_completion_attestation_version='custodial-native-completion\.v2'/i);
assert.match(PHONE_READINESS_QUERY, /finish_event\.scanned_at=context\.native_completed_at/i);
assert.doesNotMatch(PHONE_READINESS_QUERY, /coalesce\(se\.result,''\) not ilike '%fail%'/i,
  "readiness must not treat arbitrary non-failure scan rows as accepted NFC evidence");

assert.match(PHONE_READINESS_QUERY, /order by coalesce\(p\.observed_at,p\.evaluated_at\) desc[\s\S]*?limit 1/i,
  "readiness must classify the newest proximity row rather than find an older favorable row");
assert.match(PHONE_READINESS_QUERY, /case when latest\.result='near' and latest\.authoritative and latest\.authority_scope='surveyed_location_radius'[\s\S]+?then latest\.observed_at end/i);
assert.doesNotMatch(PHONE_READINESS_QUERY, /latest\.result in \('near','ok'\)/i,
  "readiness must accept only the canonical proximity success result");
assert.doesNotMatch(PHONE_READINESS_QUERY, /max\(p\.evaluated_at\)/i,
  "away, stale, and low-accuracy evaluations must not become positive readiness timestamps");

const nowMs = Date.parse("2026-08-14T18:00:00.000Z");
const ready = {
  device_id: "KIOSK_02",
  device_pk: "device-pk",
  active: true,
  assigned_employee_id: "employee-pk",
  last_seen_at: "2026-08-14T17:59:00.000Z",
  sync_updated_at: "2026-08-14T17:59:00.000Z",
  frontend_version: "release-under-test",
  queue_count: 0,
  retry_count: 0,
  queue_detail_empty: true,
  last_error: null,
  active_credentials: 1,
  active_push_registrations: 1,
  uses_native_generations: false,
  last_push_delivery_at: "2026-08-14T17:55:00.000Z",
  last_successful_auth_at: "2026-08-14T17:55:00.000Z",
  last_scan_start_at: "2026-08-14T17:50:00.000Z",
  last_scan_at: "2026-08-14T17:54:00.000Z",
  last_proximity_at: "2026-08-14T17:53:00.000Z",
  last_notification_ack_at: "2026-08-14T17:52:00.000Z",
};

assert.equal(evaluatePhoneReadiness([ready], { expectedRelease: ready.frontend_version, nowMs }).ok, true);

const options = { expectedRelease: ready.frontend_version, nowMs };
const native = {
  ...ready, uses_native_generations: true, last_push_delivery_at: null,
  native_finalized_at: "2026-08-14T17:50:00.000Z",
  native_received_at: "2026-08-14T17:51:00.000Z",
  native_displayed_at: "2026-08-14T17:52:00.000Z",
};
const delivered = evaluatePhoneReadiness([native], options);
assert.equal(delivered.ok, true);
assert.equal(delivered.devices[0].evidence.last_push_delivery_at, native.native_received_at);
assert.equal(delivered.devices[0].evidence.legacy_push_delivery_at, null);
assert.match(PHONE_READINESS_QUERY, /group by f\.finalized_at,ev\.generation_id,ev\.job_id,ev\.record_id/i);
assert.match(PHONE_READINESS_QUERY, /req\.attestation_digest=ev\.first_attestation_digest/i);
assert.match(PHONE_READINESS_QUERY, /o\.provider_outcome='provider_accepted'/i);
for (const patch of [
  { uses_native_generations: undefined }, { native_finalized_at: null },
  { native_received_at: null }, { native_displayed_at: null },
  { native_received_at: "2026-08-14T17:53:00.000Z" },
  { native_finalized_at: "2026-08-13T17:59:59.999Z" },
  { native_displayed_at: "2026-08-14T18:00:00.001Z" },
]) {
  const stale = evaluatePhoneReadiness([{ ...native, last_push_delivery_at: ready.last_push_delivery_at, ...patch }], options);
  assert.equal(stale.ok, false);
  assert.match(stale.devices[0].gaps.join("\n"), /native push delivery is missing/);
}
const unacknowledged = evaluatePhoneReadiness([{ ...native, last_notification_ack_at: null }], options);
assert.equal(unacknowledged.ok, false);
assert.equal(unacknowledged.devices[0].gaps.length, 1);
assert.match(unacknowledged.devices[0].gaps[0], /notification acknowledgement is missing/);
assert.equal(evaluatePhoneReadiness([], options).ok, false);
assert.match(PHONE_READINESS_QUERY, /max\(c\.last_used_at\)[\s\S]+c\.last_used_at > c\.confirmed_at and c\.last_used_at <= now\(\)/i);
assert.match(PHONE_READINESS_QUERY, /a\.device_id=c\.device_id and a\.credential_id=c\.credential_id/i);
assert.match(PHONE_READINESS_QUERY, /a\.success and a\.created_at <= c\.last_used_at/i);
assert.match(PHONE_READINESS_QUERY, /a\.event_type in \('device_credential_confirmed','custodial_enrollment_operation_confirmed'\)/i);
for (const field of ["last_seen_at", "sync_updated_at", "last_successful_auth_at",
  "last_scan_start_at", "last_scan_at", "last_proximity_at", "last_notification_ack_at", "last_push_delivery_at"]) {
  for (const value of [null, "invalid", new Date(nowMs - 86400001), new Date(nowMs + 1)]) {
    const result = evaluatePhoneReadiness([{ ...ready, [field]: value }], options);
    assert.equal(result.ok, false, field);
    assert.equal(result.devices[0].gaps.length, 1, field);
  }
}

assert.doesNotMatch(PHONE_READINESS_QUERY, /max\((start|finish)_event\.scanned_at\)/);
assert.match(PHONE_READINESS_QUERY, /order by finish_event\.scanned_at desc,start_event\.scanned_at desc,context\.context_id\s+limit 1/);
assert.match(PHONE_READINESS_QUERY, /start_evidence\.session_id=reconciliation\.session_id/);
assert.match(PHONE_READINESS_QUERY, /finish_evidence\.session_id=reconciliation\.session_id/);
assert.match(PHONE_READINESS_QUERY, /completed_session\.employee_id=context\.employee_id/);
assert.match(PHONE_READINESS_QUERY, /finish_event\.location_id=context\.location_id/);
assert.match(PHONE_READINESS_QUERY, /latest\.original_employee=d\.assigned_employee_id::text and latest\.original_epoch=d\.assignment_epoch::text/);
assert.match(PHONE_READINESS_QUERY, /a\.client_session_id=latest\.session_uuid and a\.location_id=latest\.location_id/);
assert.doesNotMatch(PHONE_READINESS_QUERY, /coalesce\(p\.observed_at,p\.evaluated_at\) as observed_at/);
assert.match(PHONE_READINESS_QUERY, /c\.credential_id=n\.credential_id/);
assert.match(PHONE_READINESS_QUERY, /s\.oldest_item_at is null and s\.queue_authority_groups='\[\]'::jsonb/);

for (const patch of [
  { last_scan_start_at: ready.last_scan_at },
  { last_scan_start_at: new Date(Date.parse(ready.last_scan_at) + 1) },
  { queue_count: false }, { queue_count: '' }, { queue_count: null },
  { retry_count: 3 }, { retry_count: undefined }, { queue_detail_empty: false },
  { queue_detail_empty: null }, { active_credentials: 'unknown' }, { active_push_registrations: true },
  { device_id: '' }, { last_seen_at: [ready.last_seen_at] },
]) {
  assert.equal(evaluatePhoneReadiness([{ ...ready, ...patch }], options).ok, false, JSON.stringify(patch));
}
assert.match(PHONE_READINESS_QUERY, /isfinite\(expires_at\) and expires_at>now\(\)/);
assert.match(PHONE_READINESS_QUERY, /not \(coalesce\(metadata_json,'\{\}'::jsonb\) \? 'retained_original_enrollment'\)/);
assert.match(PHONE_READINESS_QUERY, /employee\.active and employee\.employee_code/);
assert.equal(evaluatePhoneReadiness([{ ...ready, device_id: 'KIOSK_01' }], options).ok, false);
for (const [maxStaleMinutes, limit] of [[15, 5], [3, 3]]) {
  for (const extra of [0, 1]) {
    const sync_updated_at = new Date(nowMs - limit * 60000 - extra);
    const check = evaluatePhoneReadiness([{ ...ready, sync_updated_at }], { ...options, maxStaleMinutes });
    assert.equal(check.ok, extra === 0);
    assert.equal(check.max_queue_stale_minutes, limit);
  }
}
const duplicates = evaluatePhoneReadiness([ready, { ...ready }], options);
assert.equal(duplicates.ok, false);
assert.equal(duplicates.ready_device_count, 0);
const inverted = { ...native, native_displayed_at: new Date(Date.parse(native.native_received_at) - 1) };
assert.equal(evaluatePhoneReadiness([inverted], options).ok, false);
const redacted = evaluatePhoneReadiness([{ ...ready, last_error: "private detail" }], options);
assert.equal(redacted.ok, false);
assert.doesNotMatch(JSON.stringify(redacted), /private detail/);

const noBoundScan = evaluatePhoneReadiness([{ ...ready, last_scan_start_at: null, last_scan_at: null }], {
  expectedRelease: ready.frontend_version,
  nowMs,
});
assert.equal(noBoundScan.ok, false);
assert.match(noBoundScan.devices[0].gaps.join("\n"), /accepted native NFC scan is missing.*start\/finish required/i);

for (const rejectedResult of ["away", "stale", "low_accuracy"]) {
  const rejected = evaluatePhoneReadiness([{ ...ready, last_proximity_at: null }], {
    expectedRelease: ready.frontend_version,
    nowMs,
  });
  assert.equal(rejected.ok, false, `${rejectedResult} proximity must not count as ready`);
  assert.match(rejected.devices[0].gaps.join("\n"), /GPS proximity result is missing/i);
}

console.log("PHONE_PRODUCTION_READINESS_CONTRACT_PASS");
