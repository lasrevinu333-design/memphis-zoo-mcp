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

export function offsiteDuringCleaning(row, now = Date.now()) {
  if (row.session_status !== 'active' || row.ended_at != null || !row.session_uuid ||
      !['location_uncalibrated', 'not_configured'].includes(row.result)) return false;
  const p = row.payload_json;
  if (!p || p.evidence_scope !== 'active_work_advisory' || p.session_state !== 'active' ||
      p.authoritative !== false || !row.employee_id || p.original_employee_id !== row.employee_id ||
      p.session_uuid !== row.session_uuid || p.client_session_id !== row.session_uuid ||
      row.ambiguous_capture !== false) return false;
  const {client_latitude: lat, client_longitude: lon, accuracy_m: accuracy, motion_speed_mps: speed} = p;
  const observed = typeof p.observed_at === 'string' ? Date.parse(p.observed_at) : NaN;
  const received = Date.parse(row.scanned_at), started = Date.parse(row.started_at);
  if (![lat, lon, accuracy, observed, received, started, now, row.max_accuracy, row.max_speed,
      row.boundary_m, row.max_age_s].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180 ||
      accuracy <= 0 || accuracy > row.max_accuracy ||
      (speed != null && (!Number.isFinite(speed) || speed < 0 || speed > row.max_speed)) ||
      observed < started || observed > received || received > now ||
      now - observed > 1000 * Math.min(120, row.max_age_s)) return false;
  return clearlyOutside(lat, lon, Math.max(accuracy, row.boundary_m));
}
