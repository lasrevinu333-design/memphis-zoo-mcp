import {isDeepStrictEqual} from 'node:util';
import {isIsoServiceDate} from './static-weekly-schedule-model.js';
import {postgresJsonbContentDigest as digest} from './static-weekly-schedule-program.js';

const weekMilliseconds = 7 * 86400000;
const timeOf = day => Date.parse(day + 'T12:00:00Z');
const dayOf = day => new Date(timeOf(day)).getUTCDay();
const identity = value => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export function approvedManualRouteCandidates(candidates) {
  // The authority read is bounded. A malformed or oversized optional result
  // is a miss used by the ordinary, independently validated calculation.
  return Array.isArray(candidates) && candidates.length <= 8 ? candidates : [];
}

function equivalentInputs(input) {
  const {serviceDate, sourceDigest, inputDigest, ...coverage} = input;
  return coverage;
}

// Only the authenticated manual-period basis supplies candidates. The caller
// rebuilds the earlier day from the exact source and runs the same hard-rule
// and weighted-plan validators before a route can enter a new period.
export function reuseApprovedManualRoute({input, source, candidates, expectedRevision, prepareEarlier, validate}) {
  if (!candidates.length || !Number.isSafeInteger(expectedRevision)) return null;
  const version = source.version || source.versions?.[0];
  if (!isIsoServiceDate(version?.effectiveStart)) return null;
  const applicable = [];
  for (const record of candidates) {
    const {origin, dayBasis} = record || {};
    if (!isIsoServiceDate(origin?.serviceDate) || !Array.isArray(dayBasis?.input?.absentPersonIds)) return null;
    const priorDate = origin.serviceDate;
    if (priorDate >= input.serviceDate || dayOf(priorDate) !== input.weekday) continue;
    if (!isDeepStrictEqual(dayBasis.input.absentPersonIds, input.absentPersonIds)) continue;
    applicable.push(record);
  }
  if (!applicable.length) return null;
  applicable.sort((a, b) => b.origin.serviceDate.localeCompare(a.origin.serviceDate));
  const [{origin, dayBasis}, second] = applicable;
  if (second?.origin.serviceDate === origin.serviceDate) return null;
  const priorDate = origin.serviceDate;
  if (priorDate < version.effectiveStart || (version.effectiveEnd && priorDate >= version.effectiveEnd)
    || origin.publicationId !== version.publicationId || origin.versionId !== version.id
    || !identity(origin.projectionId) || !hash(origin.lunchDocumentIdentity)
    || !Number.isSafeInteger(origin.authorityRevision) || origin.authorityRevision < 0 || origin.authorityRevision > expectedRevision
    || dayBasis.kind !== 'ABSENCE' || dayBasis.serviceDate !== priorDate || dayBasis.input.serviceDate !== priorDate
    || dayBasis.plan?.status !== 'COMPLETE_APPROVED_FORMULA_ADJUSTMENT_DRAFT' || dayBasis.plan.serviceDate !== priorDate) return null;

  const anchor = timeOf(version.effectiveStart);
  const frame = new Date(anchor + Math.floor((timeOf(priorDate) - anchor) / weekMilliseconds) * weekMilliseconds)
    .toISOString().slice(0, 10);
  const earlierSource = {...source, serviceDate: frame};
  if (digest(earlierSource) !== dayBasis.input.sourceDigest) return null;
  try {
    const earlier = prepareEarlier(earlierSource, priorDate, dayBasis.input.inputDigest);
    if (!isDeepStrictEqual(earlier, dayBasis.input) || !isDeepStrictEqual(equivalentInputs(earlier), equivalentInputs(input))) return null;
    validate(dayBasis, earlier);
    const {planDigest, ...original} = dayBasis.plan;
    const plan = {...structuredClone(original), serviceDate: input.serviceDate, inputDigest: input.inputDigest, solverInvoked: false};
    const rebound = {...plan, planDigest: digest(plan)};
    validate({input, plan: rebound}, input);
    return {plan: rebound, routeReuseOrigin: {...origin, inputDigest: earlier.inputDigest, planDigest}};
  } catch {
    // An invalid optional predecessor never forces its old route or prevents a
    // fresh solve. Same-date retained plans keep their existing strict checks.
    return null;
  }
}
