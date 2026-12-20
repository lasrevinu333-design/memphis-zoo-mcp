export const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// bigint values may be serialized by PostgreSQL as base-ten strings.
function epochNumber(value) {
  if (typeof value === 'string' && /^[1-9][0-9]*$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

// A transferred handset can return to the same employee. The intervening
// assignment still invalidates a response started under the earlier epoch.
const unavailable = () => Object.assign(new Error('The schedule directory is unavailable. Refresh and try again.'),
  {status:503, code:'schedule_directory_unavailable'});
const changed = () => Object.assign(new Error('Phone assignment changed. Refresh the current identity.'),
  {status:403, code:'schedule_assignment_changed'});

export function scheduleAssignmentCheck(device, assignment, resolveDevice) {
  if (!assignment && !device) return null; // Named Manager read without a handset.
  const {canonical_device_pk: pk, canonical_device_id: phone, assigned_employee_id: employee,
    assignment_epoch: original, requested_device_id: requested} = assignment || {};
  const epoch = epochNumber(original);
  const matches = row => row?.device_active === true && row.employee_active === true &&
    row.canonical_device_pk === pk && row.canonical_device_id === phone &&
    row.assigned_employee_id === employee && epochNumber(row.assignment_epoch) === epoch;
  if (!validId(pk) || typeof phone !== 'string' || !phone.trim() || !validId(employee) || !epoch || !matches(assignment) ||
      (device && ((device.canonical_device_pk != null && device.canonical_device_pk !== pk) ||
       (device.canonical_device_id || device.device_id) !== phone ||
       device.assigned_employee_id !== employee || epochNumber(device.assignment_epoch) !== epoch))) throw changed();
  return async () => {
    let latest;
    try { latest = await resolveDevice(requested || phone); }
    catch { throw unavailable(); }
    if (!matches(latest)) throw changed();
  };
}

const literal = value => "'" + value.replace(/'/g, "''") + "'";

// Keep the existing normalized name and alias scores used for work status.
// Group by employee before resolving a tie, since one person can have several aliases.
function referenceCandidates(name) {
  return `with names as (
      select id as employee_id, display_name as label from public.employees where active
      union all
      select a.employee_id, a.alias_text from public.employee_aliases a
      join public.employees e on e.id = a.employee_id where e.active and a.active
    ), normalized as (
      select employee_id, btrim(regexp_replace(lower(label), '[^a-z0-9]+', ' ', 'g')) as candidate,
        btrim(regexp_replace(lower(${literal(name)}), '[^a-z0-9]+', ' ', 'g')) as wanted
      from names
    ), scored as (
      select employee_id, case
        when wanted = candidate then 1000 + length(candidate)
        when length(candidate) >= 3 and strpos(wanted, candidate) > 0 then 750 + length(candidate)
        when length(wanted) >= 3 and starts_with(candidate, wanted) then 650 + length(wanted)
        when length(wanted) >= 4 and strpos(candidate, wanted) > 0 then 550 + length(wanted)
        when length(split_part(wanted, ' ', 1)) >= 3 and
          split_part(candidate, ' ', 1) = split_part(wanted, ' ', 1) then 250
        else 0 end as score
      from normalized where wanted <> '' and candidate <> ''
    )
    select distinct employee_id from scored
    where score > 0 and score = (select max(score) from scored)
    order by employee_id limit 2`;
}

function displayCandidates(name) {
  // Treat employee text literally. Only the trailing prefix wildcard is ours.
  const prefix = name.replace(/[!%_]/g, '!$&') + '%';
  return `with matches as (
      select id as employee_id, lower(display_name) = lower(${literal(name)}) as exact
      from public.employees where active and display_name ilike ${literal(prefix)} escape '!'
    )
    select employee_id from matches
    where exact or not exists (select 1 from matches where exact)
    order by employee_id limit 2`;
}

export async function lookupScheduleEmployee(read, {employeeName, employeeCode, aliases = false}) {
  if (!employeeName && !employeeCode) throw Object.assign(new Error('Provide an employee ID, name or code.'), {status:400});
  const sql = employeeCode
    ? `select id as employee_id from public.employees where active
       and lower(employee_code) = lower(${literal(employeeCode)}) order by employee_id limit 2`
    : aliases ? referenceCandidates(employeeName) : displayCandidates(employeeName);
  const rows = await completeRows(read, sql);
  if (!rows.length) throw Object.assign(new Error('Active employee not found.'), {status:404,code:'employee_not_found'});
  if (rows.length > 1) throw Object.assign(new Error('More than one active employee matches. Select the employee ID.'),
    {status:409,code:'ambiguous_schedule_employee'});
  return rows[0].employee_id;
}

const validId = id => typeof id === 'string' && CANONICAL_UUID.test(id);

async function completeRows(read, sql) {
  let rows;
  try { rows = await read(sql, {requireComplete:true}); }
  catch { throw unavailable(); }
  if (!Array.isArray(rows) || rows.some(row => !validId(row?.employee_id))) throw unavailable();
  return rows;
}

export async function readScheduleDirectory(read, sql, {aliases = false} = {}) {
  const rows = await completeRows(read, sql);
  const seen = new Set();
  for (const row of rows) {
    const key = aliases ? row.alias_id : row.employee_id;
    const name = aliases ? row.employee_name : row.display_name;
    if (!validId(key) || seen.has(key) || typeof name !== 'string' || !name.trim() ||
        (aliases ? typeof row.active !== 'boolean' || typeof row.alias_text !== 'string' || !row.alias_text.trim()
          : row.active !== true || typeof row.absence_eligible !== 'boolean')) throw unavailable();
    seen.add(key);
  }
  return rows;
}
