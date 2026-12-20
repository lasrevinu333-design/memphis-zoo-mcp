import {withRecurringDependencyStatus} from './static-weekly-recurring-dependency-result.js';

// A manager can replace the weekly pattern part way through the published
// calendar. Keep all issued dates covered in the SAME transaction. Each native
// write advances authority, so always feed its revision to the following write.
function reject() {
  const code = 'static_manual_activation_coverage_mismatch';
  throw Object.assign(new Error('Published dates or lunch coverage changed. Refresh the schedule review.'), {code});
}
function civil(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) reject();
  const ms = Date.parse(day + 'T00:00:00Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10) !== day) reject();
  return ms;
}
const dayAt = ms => new Date(ms).toISOString().slice(0,10);
const day = 86_400_000;
export function validatePublicationWindow(basis) {
  const start = civil(basis?.serviceDate);
  const through = civil(basis.previousPublishedThrough);
  if (civil(basis.windowEnd) !== start + 6 * day || !Number.isSafeInteger(basis.expectedRevision) ||
      basis.expectedRevision < 0 || basis.expectedRevision === Number.MAX_SAFE_INTEGER) reject();
  const lastFrame = Math.max(0, Math.floor((through - start) / (7 * day)));
  return {start, through, projectedThrough:dayAt(start + (lastFrame * 7 + 6) * day)};
}

export function matchesPublishedFrame(snapshot, frame, origin, revision) {
  const publication = snapshot?.current_publication;
  const projection = snapshot?.latest_projection;
  if (snapshot?.projection_status !== 'current' || snapshot.authority_revision !== revision ||
      snapshot.projection_authority_revision !== frame.authorityRevision ||
      snapshot.week_start !== frame.frameStart || snapshot.week_end !== frame.frameEnd ||
      publication?.publication_id !== frame.publicationId || publication.version_id !== frame.versionId ||
      publication.authority_source_id !== frame.sourceId || publication.effective_start !== origin ||
      projection?.projection_id !== frame.projectionId ||
      projection.publication_id !== frame.publicationId || projection.version_id !== frame.versionId ||
      projection.week_start !== frame.frameStart || projection.week_end !== frame.frameEnd ||
      !Array.isArray(projection.assignments)) return false;

  return matchesPublishedAssignments(projection, frame);
}

// Sparse historical rows rely on their parent. Explicit row bindings must agree.
export function matchesPublishedAssignments(projection, frame) {
  if (!Array.isArray(projection.assignments) || projection.assignments.some(row => !row ||
      (row.projection_id != null && row.projection_id !== frame.projectionId) ||
      (row.publication_id != null && row.publication_id !== frame.publicationId) ||
      (row.version_id != null && row.version_id !== frame.versionId) ||
      (row.projection_status != null && row.projection_status !== 'current'))) return false;
  const first = civil(frame.frameStart);
  const dates = Array.from({length:7}, (_, offset) => dayAt(first + offset * day));
  const assignmentDates = new Set(projection.assignments.map(row => row?.service_date));
  return assignmentDates.size === dates.length && dates.every(date => assignmentDates.has(date));
}

export function matchesPublishedLunch(document, frame, date) {
  return document?.persistence_status === 'PERSISTED' && document.service_date === date &&
    (document.projection_status == null || document.projection_status === 'current') &&
    document.projection_id === frame.projectionId && document.document_identity === frame.lunchDocumentIdentity;
}

export async function matchesPublishedLunchWeek(frame, firstLunch, readLunch) {
  if (!matchesPublishedLunch(firstLunch, frame, frame.frameStart)) return false;
  const first = civil(frame.frameStart);
  for (let offset = 1; offset < 7; offset++) {
    const date = dayAt(first + offset * day);
    if (!matchesPublishedLunch(await readLunch(date), frame, date)) return false;
  }
  return true;
}

export async function preserveIssuedSchedule({basis, activation, materialize, reconcile, verify, readLunch}) {
  const {start,through,projectedThrough} = validatePublicationWindow(basis);
  const {publicationId, operationId, managerId, sourceId, versionId} = activation ?? {};
  let revision = activation?.authorityRevision;
  if (!publicationId || !operationId || !managerId || activation.frameStart !== basis.serviceDate ||
      activation.frameEnd !== basis.windowEnd || !Number.isSafeInteger(revision) || revision <= basis.expectedRevision ||
      managerId !== basis.managerId || !sourceId || sourceId !== basis.sourceId || !versionId ||
      !activation.projectionId || !activation.lunchDocumentIdentity) reject();
  const periods = [activation], projections = new Set([activation.projectionId]);
  const operations = new Set([operationId]);
  for (let ms = start + 7 * day; ms <= through; ms += 7 * day) {
    const weekStart = dayAt(ms);
    const result = await materialize({publicationId, weekStart, expectedRevision:revision,
      idempotencyKey:'activation:' + operationId + ':' + weekStart});
    const r = result?.data?.recurring_materialization;
    if (result?.operation !== 'materialize_projection' || result.replayed !== false ||
        r?.schema !== 'custodial.approved-manual-recurring-confirmation.v2' ||
        r.kind !== 'RECURRING_MANUAL_MATERIALIZATION' || !r.operationId || operations.has(r.operationId) ||
        r.status !== 'PERSISTED_CURRENT' || r.samePhysicalTransaction !== true ||
        r.sourceId !== sourceId || r.versionId !== versionId ||
        r.managerId !== managerId || r.publicationId !== publicationId || r.frameStart !== weekStart ||
        r.frameEnd !== dayAt(ms+6*day) || !r.projectionId || projections.has(r.projectionId) ||
        result.data.projection_id !== r.projectionId || !r.lunchDocumentIdentity ||
        !Number.isSafeInteger(r.authorityRevision) || r.authorityRevision !== revision + 1 ||
        r.authorityRevision !== result.revision) reject();
    revision = r.authorityRevision;
    periods.push(r);
    projections.add(r.projectionId);
    operations.add(r.operationId);
  }
  // Keep the original activation receipt intact. Dependency reconciliation
  // uses a different response shape and may advance the current revision.
  const state = await reconcile();
  withRecurringDependencyStatus({revision}, state);
  if (state.blockedPublications.some(block => block.publicationId === publicationId)) reject();
  revision = state.authorityRevision;
  // The snapshot identifies the whole frame. Lunch readback selects authority
  // for a service date, so also verify each date where the old plan can overlap.
  for (const frame of periods) {
    const {snapshot, lunch} = await verify(frame.frameStart) ?? {};
    if (!matchesPublishedFrame(snapshot, frame, basis.serviceDate, revision) ||
        !await matchesPublishedLunchWeek(frame, lunch, readLunch)) reject();
  }
  return {through:projectedThrough, authorityRevision:revision};
}
