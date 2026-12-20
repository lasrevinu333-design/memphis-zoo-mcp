import { validVisitCapture, gpsMilliseconds } from './gps-time.js';
import perimeter from './memphis-zoo-perimeter.cjs';

// The operational boundary can rule out being on site. It cannot verify
// proximity to a particular cleaning location. No position leaves this module.
function clearlyOutside(lat, lon, uncertainty) {
  if (perimeter.contains(lat, lon)) return false;
  // Conservatively enclose the reported accuracy circle in a lat/lon box.
  // If the box touches a polygon edge, keep the existing uncertain reading.
  const rad = Math.PI / 180;
  const angle = uncertainty / 6371000;
  const dy = angle / rad;
  const dx = Math.abs(lat) + dy >= 90 ? 180 : Math.asin(Math.sin(angle) / Math.cos(lat * rad)) / rad;
  const ring = perimeter.record.geometry.coordinates[0];
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
    if (Math.max(ax, bx) < lon - dx || Math.min(ax, bx) > lon + dx ||
        Math.max(ay, by) < lat - dy || Math.min(ay, by) > lat + dy) continue;
    const cross = (bx - ax) * (lat - ay) - (by - ay) * (lon - ax);
    if (Math.abs(cross) <= Math.abs(bx - ax) * dy + Math.abs(by - ay) * dx) return false;
  }
  return true;
}

// A stored result is useful only with its original, usable measurement.
// Map history can use an older point, while a current advisory also needs freshness.
export function usableWorkMeasurement(p, {max_accuracy, max_speed}) {
  const {client_latitude: lat, client_longitude: lon, accuracy_m: accuracy, motion_speed_mps: speed} = p;
  return [lat, lon, accuracy, max_accuracy, max_speed].every(Number.isFinite) &&
    Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && accuracy > 0 && accuracy <= max_accuracy &&
    max_speed > 0 && (speed == null || (Number.isFinite(speed) && speed >= 0 && speed <= max_speed));
}

function currentMeasurement(row, now) {
  const p = row.payload_json;
  if (row.session_status !== 'active' || row.ended_at != null || !row.session_uuid ||
      !p || p.evidence_scope !== 'active_work_advisory' || p.session_state !== 'active' ||
      !row.employee_id || p.original_employee_id !== row.employee_id ||
      p.session_uuid !== row.session_uuid || p.client_session_id !== (row.client_session_id ?? row.session_uuid) ||
      (p.location_code != null && p.location_code !== row.location_code) ||
      (p.device_identifier != null && p.device_identifier !== row.device_identifier) ||
      row.ambiguous_capture !== false || !usableWorkMeasurement(p, row) ||
      !Number.isFinite(row.max_age_s) || row.max_age_s <= 0) return false;
  return validVisitCapture(p.observed_at, row, now) &&
    now - gpsMilliseconds(p.observed_at) <= 1000 * Math.min(120, row.max_age_s);
}

export function surveyedDuringCleaning(row, now = Date.now()) {
  return row.payload_json?.authoritative === true &&
    row.payload_json.authority_scope === 'surveyed_location_radius' && currentMeasurement(row, now);
}

export function offsiteDuringCleaning(row, now = Date.now()) {
  if (!['location_uncalibrated', 'not_configured'].includes(row.result) ||
      row.payload_json?.authoritative !== false || !currentMeasurement(row, now) ||
      !Number.isFinite(row.boundary_m) || row.boundary_m < 0) return false;
  const {client_latitude: lat, client_longitude: lon, accuracy_m: accuracy} = row.payload_json;
  return clearlyOutside(lat, lon, Math.max(accuracy, row.boundary_m));
}
