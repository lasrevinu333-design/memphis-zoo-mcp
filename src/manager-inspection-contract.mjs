import { z } from 'zod';

const uuid = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
const text = max => z.string().refine(value =>
  value.isWellFormed() && !value.includes('\0') && [...value].length <= max);
const rating = z.object({
  claim_id: text(200).refine(value => value.trim().length > 0),
  outcome: z.enum(['met', 'needs_attention', 'unverified']),
  note: text(1000),
  improvement: text(1000),
}).strict().refine(row =>
  (row.outcome === 'met' || row.note.trim().length > 0) &&
  (row.outcome !== 'needs_attention' || row.improvement.trim().length > 0));

const submission = z.object({
  operation_id: uuid,
  manager_id: uuid,
  location_id: uuid,
  location_score: z.number().int().min(1).max(10),
  binding: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  ratings: z.array(rating).max(64),
  location_note: text(2000),
  mode: z.enum(['employee', 'location_only']).optional(),
}).strict().refine(input => {
  if (input.mode === 'location_only') {
    return input.binding === null && input.ratings.length === 0;
  }
  return input.binding !== null && input.ratings.length > 0 &&
    new Set(input.ratings.map(row => row.claim_id)).size === input.ratings.length;
});

const historyFilters = { location_id: uuid.optional(), session_id: uuid.optional(), employee_id: uuid.optional() };
const schemas = new Map([
  ['options', z.object({}).strict()],
  ['context', z.object({ location_id: uuid, history_limit: z.number().int().min(5).max(50).default(5) }).strict()],
  ['history', z.object({ ...historyFilters, limit: z.number().int().min(1).max(500).default(100) }).strict()],
  ['page', z.object({ ...historyFilters, limit: z.number().int().min(1).max(50).default(25),
    cursor: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z,[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12},(?:true|false)$/).optional() }).strict()],
  ['detail', z.object({id: uuid, legacy: z.enum(['true','false']),
    amendment_cursor: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z,[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/).optional()
  }).strict().refine(row => row.amendment_cursor === undefined || row.legacy === 'false')],
  ['summary', z.object(historyFilters).strict()],
  ['lookup', z.object({ operation_id: uuid }).strict()],
  ['preview', submission],
  ['submit', submission],
]);

export function inspectionAction(operation) {
  if (typeof operation !== 'string' || !operation.startsWith('inspection_')) return null;
  const action = operation.slice('inspection_'.length);
  return schemas.has(action) ? action : null;
}

export function validateInspectionInput(action, input) {
  const parsed = schemas.get(action)?.safeParse(input);
  if (!parsed?.success || Buffer.byteLength(JSON.stringify(input)) > 65536) {
    throw Object.assign(new Error('Invalid manager inspection input'), { status: 422 });
  }
  return parsed.data;
}

export function inspectionFailure(error) {
  if ((error?.code === '22023' && error.message === 'inspection_feedback_too_long') ||
      (error?.status === 422 && error.code === 'inspection_feedback_too_long')) {
    return { status: 422, body: { ok: false, error: 'inspection_feedback_too_long', code: 'inspection_feedback_too_long' } };
  }
  const sqlStatus = { '42501': 403, '28000': 403, P0002: 404, '40001': 409,
    '23505': 409, '40901': 409, '23514': 422, '22023': 422, '22P02': 422 };
  const status = sqlStatus[error?.code] || error?.status;
  const codes = { 403: 'inspection_authority_denied', 404: 'inspection_not_found',
    409: 'inspection_conflict', 422: 'inspection_invalid', 503: 'inspection_unconfirmed' };
  const code = codes[status] || codes[503];
  return { status: codes[status] ? status : 503, body: { ok: false, error: code, code } };
}
