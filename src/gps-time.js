// Use the same calendar and zone rules for a scan, an assigned phone and
// an active visit. Date.parse alone silently rolls impossible dates forward.
export function concreteGpsCaptureTime(value) {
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

export function gpsMilliseconds(value) {
  const stamp = concreteGpsCaptureTime(value);
  return stamp === null ? NaN : Date.parse(stamp);
}

// A PostgreSQL Date already represents an instant. Date.parse(Date) would
// convert it to display text and lose its fractional seconds.
export const databaseGpsTime = value => value instanceof Date ? value.getTime() : gpsMilliseconds(value);

// Preserve the last three digits of PostgreSQL timestamps when comparing
// a capture with either scan boundary. Never round a later receipt down.
export function visitMicros(value) {
  const ms = databaseGpsTime(value);
  if (!Number.isSafeInteger(ms)) return null;
  const fraction = typeof value === 'string' ? /\.(\d+)/.exec(value)?.[1] ?? '' : '';
  return BigInt(ms) * 1000n + BigInt(fraction.padEnd(6, '0').slice(3));
}

export function validVisitCapture(captured, row, now) {
  if (!Number.isSafeInteger(now)) return false;
  // Earlier readers stored a numeric Unix timestamp in milliseconds.
  const observed = typeof captured === 'string' ? visitMicros(captured)
    : Number.isSafeInteger(captured) && captured > 0 ? BigInt(captured) * 1000n : null;
  const start = visitMicros(row.started_at), received = visitMicros(row.scanned_at);
  return start !== null && observed !== null && received !== null
    && start <= observed && observed <= received && received <= BigInt(now) * 1000n;
}
