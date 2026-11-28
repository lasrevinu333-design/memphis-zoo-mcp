import {managerOnDuty,chicagoServiceDate} from './manager-on-duty.js';
import {bindCurrentNamedManagerRead} from './shared-events-feed.js';
// Manager-only display projection. Never returns source mail, generic event
// notes, recipients, credentials or raw GPS payloads. No mutation endpoint.
const text = (v, max = 1000) => typeof v === 'string' ? v.trim().slice(0, max) : null;
const count = v => Number.isSafeInteger(v) && v >= 0 ? v : null;
// Direct PostgreSQL reads return timestamptz as Date; RPC snapshots use ISO
// strings. Both represent the stored instant, never a guessed local cutoff.
const instant = v => v instanceof Date ? (Number.isFinite(v.getTime()) ? v.toISOString() : null)
  : typeof v === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(v)
    && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
const CODES = Object.freeze({trash_boxes:'Trash boxes requested', extra_cans:'Extra trash cans requested',
  restroom_checks:'Restroom checks requested'});
export function projectOperationsEvents(rows) {
  if (!Array.isArray(rows) || rows.length > 500 ||
    rows.some(row => typeof row?.id !== 'string' || !row.id.trim())) {
    throw new Error('operations_events_invalid');
  }
  return rows.map(row => ({
    id: row.id, revision: count(row.revision), name: text(row.event_name, 180),
    location: text(row.display_location || row.venue_name, 240), date: text(row.event_date, 10),
    end_date: text(row.end_date, 10), start_time: text(row.start_time, 8), end_time: text(row.end_time, 8),
    timezone: 'America/Chicago', start_at: instant(row.start_instant_utc), end_at: instant(row.end_instant_utc),
    attendees: count(row.attendee_count), status: text(row.status, 32),
    superseded_by: text(row.superseded_by_event_id, 80), needs_review: row.needs_review === true,
    // These fields are explicitly manager-approved custodial speech/display
    // fields in the existing Events contract. e.notes/source_text are excluded.
    custodial_notes: text(row.custodial_public_notes),
    requirements: [...new Set(Array.isArray(row.custodial_note_codes) ? row.custodial_note_codes : [])]
      .map(code => CODES[code]).filter(Boolean),
    updated_at: instant(row.updated_at),
  }));
}

export async function readOperationsSource(reader, timeoutMs = 7000, parentSignal) {
  if (typeof reader !== 'function' || parentSignal?.aborted) return null;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const aborted = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve(null), {once:true}));
  const timer = setTimeout(cancel, timeoutMs);
  parentSignal?.addEventListener('abort', cancel, {once:true});
  try {
    return await Promise.race([aborted, reader(controller.signal)]);
  } catch { return null; }
  finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', cancel);
  }
}

export function shareOperationsEventsRead(readEvents, timeoutMs) {
  let pending = null;
  return async signal => {
    if (signal?.aborted) return null;
    if (!pending) {
      const flight = {controller:new AbortController(), subscribers:0};
      pending = flight;
      flight.result = readOperationsSource(readEvents, timeoutMs, flight.controller.signal)
        .finally(() => { if (pending === flight) pending = null; });
    }
    const flight = pending;
    flight.subscribers++;
    let leave;
    try {
      if (!signal) return await flight.result;
      const disconnected = new Promise(resolve => {
        leave = () => resolve(null);
        signal.addEventListener('abort', leave, {once:true});
        if (signal.aborted) leave();
      });
      return await Promise.race([flight.result, disconnected]);
    } finally {
      if (leave) signal.removeEventListener('abort', leave);
      if (--flight.subscribers === 0 && pending === flight) {
        pending = null;
        flight.controller.abort();
      }
    }
  };
}

export function makeOperationsBoardHandler({readEvents, readMail = null, readCity = null, requireOpsManagerAuth, now = () => new Date(), sourceTimeoutMs} = {}) {
  if (typeof readEvents !== 'function') throw new Error('operations_event_reader_required');
  if (typeof requireOpsManagerAuth !== 'function') throw new Error('operations_manager_middleware_required');
  // Concurrent polls share one bounded physical read per audience.
  const pendingEvents = shareOperationsEventsRead(async signal=>projectOperationsEvents(await readEvents(signal)),sourceTimeoutMs);
  return async function operationsBoard(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Vary', 'Authorization, Cookie, X-Device-Id');
    const currentManager = bindCurrentNamedManagerRead(req, res, requireOpsManagerAuth);
    if (!await currentManager()) return;
    try {
      const [events,mail,city]=await Promise.all([
        pendingEvents(),
        readOperationsSource(readMail,sourceTimeoutMs),
        readOperationsSource(readCity,sourceTimeoutMs),
      ]);
      if (!await currentManager()) return;
      const generatedAt=now();
      return res.status(200).json({ok:true,data:{schema:'custodial.operations-board.v1',
        generated_at:generatedAt.toISOString(),timezone:'America/Chicago',events,
        events_state:events===null?'unavailable':'available',
        manager_on_duty:managerOnDuty(chicagoServiceDate(generatedAt)),
        // Server-owned projection only. Imported snapshots do not assert
        // unattended mailbox completeness or freshness.
        schools:mail?.schools||{state:'unavailable',reason:'outlook_school_producer_not_bound',rows:[]},
        spiceworks:mail?.spiceworks||{state:'unavailable',reason:'outlook_spiceworks_producer_not_bound',rows:[]},
        spiceworks_activity:mail?.spiceworks_activity||{state:'unavailable',reason:'outlook_spiceworks_producer_not_bound',rows:[]},
        city:city||{state:'unavailable',reason:'city_source_unavailable',rows:[]},
        staff_locations:{state:'unavailable',reason:'qualified_manager_location_projection_not_bound',rows:[]},
        // No general school departure cutoff has established source authority.
        school_departure_policy:null,
      }});
    } catch {
      if (!res.headersSent && !res.writableEnded) return res.status(503).json({ok:false,error:'Operational source unavailable.'});
    }
  };
}
