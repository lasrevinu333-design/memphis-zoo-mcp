// A correct migration history alone cannot establish preservation of schedule data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {nativeTextColumnProjection} from './isolated-release-data-preservation.mjs';
import {regularWeekDataTables} from './regular-week-preservation.mjs';
import {APPLICATION_PRIVATE_SCHEMAS} from './schema-fingerprint-catalog.mjs';

const applicationSchemas=['public',...APPLICATION_PRIVATE_SCHEMAS];
const recovery='public.custodial_release_authority_restore_inventory';
const empty=createHash('sha256').update('').digest('hex');
const prefix='custodial_coverall.';
const binding=prefix+'manual_application_bindings';
const link='regular_week_publication_id';
// Minimum public inventory shared by the foundation and all three stages.
// Scan all application records. Retain this independent minimum even when a
// schedule table is already absent from the catalog before the first read.
export const publicScheduleTables=Object.freeze([
  'coverage_templates','coverall_assignment_links','daily_absence_overrides','daily_schedule_assignments',
  'daily_work_roster','employee_aliases','employee_planned_time_off','employee_pto',
  'employee_shift_templates','employees','location_group_memberships','location_group_workload_settings',
  'location_groups','locations','schedule_generation_runs','static_weekly_approved_initial_baselines',
  'static_weekly_approved_initial_confirmations','static_weekly_approved_template_catalog',
  'static_weekly_approved_template_confirmations','static_weekly_approved_template_retirements',
  'static_weekly_approved_template_source_configs','static_weekly_authority_source_documents',
  'static_weekly_capacity_source_commands','static_weekly_capacity_source_previews',
  'static_weekly_capacity_source_receipts','static_weekly_contractor_capacity_registrations',
  'static_weekly_coverall_access_links','static_weekly_manual_activation_confirmations',
  'static_weekly_manual_activation_packets','static_weekly_manual_repeat_confirmations',
  'static_weekly_recurring_acceptance_proofs','static_weekly_recurring_application_intents',
  'static_weekly_recurring_application_receipts','static_weekly_recurring_confirmation_receipts',
  'static_weekly_recurring_confirmations','static_weekly_recurring_dependency_changes',
  'static_weekly_recurring_dependency_checks','static_weekly_recurring_generation',
  'static_weekly_recurring_invalidated_principals','static_weekly_recurring_invalidations',
  'static_weekly_recurring_notification_plan_reads','static_weekly_recurring_publication_bindings',
  'static_weekly_recurring_source_bindings','static_weekly_recurring_terminal_intents',
  'static_weekly_recurring_terminal_receipts','static_weekly_sch022_staffing_witnesses',
  'static_weekly_schedule_application_intents','static_weekly_schedule_application_receipts',
  'static_weekly_schedule_control','static_weekly_staffing_absence_cancellations',
  'static_weekly_staffing_absences','static_weekly_staffing_command_receipts',
  'static_weekly_staffing_commands','static_weekly_staffing_staged_candidates',
  'static_weekly_vacancy_reviewed_preparations','weekly_roster_slot_incumbencies',
  'weekly_roster_slot_incumbency_closures','weekly_roster_slot_staffing_states','weekly_roster_slots',
  'weekly_schedule_authority_revisions','weekly_schedule_command_receipts',
  'weekly_schedule_compiled_projections','weekly_schedule_effective_range_closures',
  'weekly_schedule_exception_commands','weekly_schedule_lunch_documents',
  'weekly_schedule_objective_inputs','weekly_schedule_occurrences',
  'weekly_schedule_projection_assignments','weekly_schedule_publications',
  'weekly_schedule_slot_assignments','weekly_schedule_slot_availability','weekly_schedule_versions'
]);
const dated=new Map([
  ['dated_staffing_baselines','operation_id:uuid envelope:jsonb lunch:jsonb'],
  ['dated_staffing_lunch_proofs','projection_id:uuid document_identity:text projection_json:jsonb document_json:jsonb validator_fingerprint:text'],
  ['absence_alert_observations','service_date:date authority_revision:bigint operation_id:uuid accepted_at:timestamptz prior_day:jsonb accepted_day:jsonb']
].map(([name,s])=>[prefix+name,s.split(' ').map(c=>c.replace('timestamptz','timestamp with time zone').split(':'))]));
let manager;
function managerFields(){
  return manager??=new Map(regularWeekDataTables().map(t=>[
    prefix+t.table_name,t.columns.map(c=>[c.name,c.data_type])]));
}

export function scheduleSnapshot(records,source,target){
  assert.ok([438,462,482,483].includes(target)&&Array.isArray(records),'Missing schedule records');
  const seen=new Map(),prior=new Map();
  for(const row of records){
    const {name,fields,rows,digest}=row;
    assert.ok(typeof name==='string'&&!seen.has(name)&&Array.isArray(fields)&&fields.length>0&&
      fields.every(f=>Array.isArray(f)&&f.length===2&&f.every(v=>typeof v==='string'&&v.length>0))&&
      new Set(fields.map(f=>f[0])).size===fields.length,'Invalid schedule metadata');
    assert.ok(Number.isSafeInteger(rows)&&rows>=0&&typeof digest==='string'&&/^[0-9a-f]{64}$/.test(digest)
      &&(rows===0)===(digest===empty),'Invalid schedule observation');
    seen.set(name,fields);
    const newTable=source===438&&dated.has(name)||source===462&&name!==binding&&managerFields().has(name);
    if(newTable){
      assert.equal(rows,0,'Unexpected data in new schedule table');
      continue;
    }
    // Only the Manager step appends a nullable reference to existing rows.
    const expanded=source===462&&target===482&&name===binding;
    if(expanded)assert.equal(row.unlinked,true,'Earlier publication unexpectedly linked');
    prior.set(name,{fields:structuredClone(expanded?fields.slice(0,-1):fields),rows,digest});
  }
  assert.ok(seen.has(recovery),'Missing recovery inventory');
  for(const name of publicScheduleTables)assert.ok(seen.has('public.'+name),'Missing schedule table '+name);
  for(const [name,fields] of dated)
    assert.ok(isDeepStrictEqual(seen.get(name),target>=462?fields:undefined),'Unexpected Scheduler table '+name);
  for(const [name,fields] of managerFields()){
    const expected=target>=482?fields:name===binding?fields.slice(0,-1):undefined;
    assert.ok(isDeepStrictEqual(seen.get(name),expected),'Unexpected Manager table '+name);
  }
  return prior;
}

export function compareScheduleRecords(before,after){
  assert.ok(isDeepStrictEqual(before,after),'Schedule records changed');
}

export function scheduleTableCount(snapshot){
  return publicScheduleTables.length+[...snapshot.keys()].filter(name=>name.startsWith(prefix)).length;
}

// The first approved Scheduler file verifies each recovery edit internally
// and adds exactly 18 entries. Preserve that result through the remaining
// units, without replacing the pre-transaction evidence needed for rollback.
export function afterInventoryRebind(before,checkpoint){
  const prior=before.get(recovery);
  assert.ok(prior&&checkpoint?.name===recovery&&isDeepStrictEqual(prior.fields,checkpoint.fields)
    &&checkpoint.rows===prior.rows+18&&typeof checkpoint.digest==='string'
    &&/^[0-9a-f]{64}$/.test(checkpoint.digest)&&checkpoint.digest!==empty&&checkpoint.digest!==prior.digest,
    'Invalid recovery inventory checkpoint');
  const {rows,digest}=checkpoint;
  return new Map(before).set(recovery,{fields:prior.fields,rows,digest});
}

export async function readReboundInventory(query){
  const rows=await readTables(query,438,462,true);
  assert.ok(rows.length===1&&rows[0].name===recovery,'Recovery inventory checkpoint unavailable');
  return rows[0];
}

export function readScheduleRecords(query,source,target){
  return readTables(query,source,target,false);
}

// Use the existing backup column projection. Ordering fixed-size hashes keeps
// duplicates independent of physical order. Individual records stay in PostgreSQL.
async function readTables(query,source,target,inventoryOnly){
  const meta=await query(`select n.nspname as schema,c.relname as tab,
      pg_catalog.pg_get_userbyid(c.relowner) as table_owner,
      pg_catalog.json_agg(pg_catalog.json_build_array(a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod))
        order by a.attnum) as fields
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
    where c.relkind in ('r','p') and n.nspname::text=any($1::text[])
      and (not $2::boolean or (n.nspname='public' and c.relname='custodial_release_authority_restore_inventory'))
    group by n.nspname,c.relname,c.relowner order by n.nspname,c.relname`,[applicationSchemas,inventoryOnly]);
  assert.ok(meta.command==='SELECT'&&meta.rowCount===meta.rows.length&&meta.rowCount>0,'Missing schedule catalog');
  const parts=meta.rows.map(({schema,tab,fields},i)=>{
    assert.ok(applicationSchemas.includes(schema)&&/^[a-z_][a-z_0-9]*$/.test(tab),'Invalid schedule table');
    const expanded=source===462&&target===482&&schema+'.'+tab===binding;
    const columns=fields.map(f=>f[0]);
    if(expanded)assert.equal(columns.pop(),link,'Missing Manager publication reference');
    const projection=nativeTextColumnProjection(columns,'r');
    return `select ${i} as position,pg_catalog.count(*)::int as rows,
        pg_catalog.encode(pg_catalog.sha256(coalesce(pg_catalog.string_agg(h,''::bytea order by h),''::bytea)),'hex') as digest,
        ${expanded?'coalesce(pg_catalog.bool_and(unlinked),true)':'true'} as unlinked
      from (select pg_catalog.sha256(pg_catalog.convert_to(${projection},'UTF8')) as h
        ${expanded?',r.regular_week_publication_id is null as unlinked':''}
        from "${schema}"."${tab}" r) as records`;
  });
  const r=await query(parts.join('\nunion all\n')+'\norder by position');
  assert.ok(r.command==='SELECT'&&r.rowCount===parts.length&&r.rows.length===parts.length,'Incomplete schedule comparison');
  return r.rows.map(({position,rows,digest,unlinked},i)=>{
    assert.equal(position,i,'Unexpected schedule comparison order');
    const {schema,tab,fields}=meta.rows[i];
    const name=schema+'.'+tab;
    // The general schema fingerprint groups both installation roles. Retain
    // the actual owner locally for matching individual table permissions.
    const result={name,fields,rows,digest,unlinked};
    if(dated.has(name)||(name!==binding&&managerFields().has(name)))result.tableOwner=meta.rows[i].table_owner;
    return result;
  });
}
