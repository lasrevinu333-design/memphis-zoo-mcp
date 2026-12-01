import { inspectionFailure, validateInspectionInput } from './manager-inspection-contract.mjs';

const base = '/dashboard-api/manager-inspections';
const fail = status => Object.assign(new Error('Manager inspection request failed'), { status });

function inputFromRequest(action, req) {
  if (action === 'preview' || action === 'submit') {
    if (!req.is('application/json') || !req.body || Object.hasOwn(req.body, 'operation_id')) throw fail(422);
    return { ...req.body, operation_id: req.get('Idempotency-Key') };
  }
  const input = { ...req.query };
  if (action === 'lookup') {
    if (Object.keys(input).length !== 1) throw fail(422);
    return { operation_id: input.request_id };
  }
  for (const key of ['limit', 'history_limit']) {
    if (Object.hasOwn(input, key)) {
      if (typeof input[key] !== 'string' || !/^\d{1,3}$/.test(input[key])) throw fail(422);
      input[key] = Number(input[key]);
    }
  }
  return input;
}

export function installManagerInspectionRoutes(app, { requireInspectionManager, runRpc, backendSecret, leadershipRecordBridge }) {
  app.use(base, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, requireInspectionManager);
  const handle = action => async (req, res) => {
    try {
      const input = validateInspectionInput(action, inputFromRequest(action, req));
      const actor = req.memphisAuth;
      if (!actor?.manager_id || !actor.credential_id || !actor.device_id) throw fail(403);
      const cohort = actor.auth_mode === 'custodial_leadership_pin';
      const inspector = cohort ? actor.claimed_manager_id : actor.manager_id;
      if (input.manager_id && input.manager_id.toLowerCase() !== inspector?.toLowerCase()) throw fail(403);
      const result = cohort ? await leadershipRecordBridge(req, 'inspection_' + action, input)
        : await runRpc('custodial_manager_inspection_v1', {
          p_manager_id: actor.manager_id, p_credential_id: actor.credential_id,
          p_device_id: actor.device_id, p_session_access: actor.access_level,
          p_backend_execution_secret: backendSecret(), p_action: action, p_input: input,
        });
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw fail(503);
      if (action === 'lookup') {
        if (result.found === false) throw fail(404);
        if (result.found !== true || !result.receipt?.id) throw fail(503);
      }
      if (action === 'history' && !Array.isArray(result.history)) throw fail(503);
      if (action === 'page' && (!Array.isArray(result.history) || !Object.hasOwn(result,'next_cursor'))) throw fail(503);
      if (action === 'detail' && !result.record) throw fail(404);
      const data = action === 'detail' ? result.record : action === 'history' ? result.history : action === 'lookup' ? result.receipt : result;
      if (input.operation_id && data.id !== input.operation_id.toLowerCase()) throw fail(503);
      if (input.location_score !== undefined &&
          (data.location_score !== input.location_score || data.score !== input.location_score || data.score_scale !== 10)) throw fail(503);
      res.json({ ok: true, data });
    } catch (error) {
      const outcome = inspectionFailure(error);
      res.status(outcome.status).json(outcome.body);
    }
  };
  app.get(base + '/options', handle('options'));
  app.get(base + '/context', handle('context'));
  app.get(base + '/history', handle('history'));
  app.get(base + '/history/page', handle('page'));
  app.get(base + '/history/detail', handle('detail'));
  app.get(base + '/summary', handle('summary'));
  app.get(base + '/receipt', handle('lookup'));
  app.post(base + '/preview', handle('preview'));
  app.post(base, handle('submit'));
}
