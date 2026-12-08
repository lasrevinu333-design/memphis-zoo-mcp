import assert from 'node:assert/strict';
import pg from 'pg';
import { stableJsonFileSha256 } from './disaster-recovery-crypto.mjs';
import { NATIVE_TEXT_PRESERVATION_SETTINGS } from './isolated-release-data-preservation.mjs';
import { CATALOG_RENDERING_SEARCH_PATH, captureCatalogFromSnapshot } from './schema-catalog-readonly-client.mjs';
import { fingerprintSchemaCatalog } from './schema-fingerprint-catalog.mjs';
import { readCurrent428PreservedRows, readCurrent428RecoveryDefinitions } from './current428-forward-readback.mjs';
import { current429, readPrivateForwardQualificationSource, readInspectionRollbackPlan, readInspectionReleasePlan } from './current429-forward-qualification-source.mjs';
import { assertCurrent429CatalogDelta, readCurrent429Registry } from './current429-forward-readback.mjs';
import { assertVerifiedImmutableBootstrapSource } from './immutable-private-source-bootstrap.mjs';

import {inspectionStages,measureInspectionReplayManifest,readInspectionRestoreInventory,verifyInspectionRollbackCapture} from './manager-inspection-rollback-readback.mjs';

const { Client } = pg;
const nativeQuery = Client.prototype.query;
const sha256 = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const inventory = 'public.custodial_release_authority_restore_inventory';
const guard = 'trg_custodial_release_authority_restore_inventory_immutable';
const ledgerSql = 'select version::text,name::text,statements from supabase_migrations.schema_migrations order by version';
import {checkInspectionReleaseObjects,checkInsightsCatalogDelta,verifyInspectionReleaseTarget} from './inspection-release-readback.mjs';

const stages = new Set([
  'SIGNED_RECONCILIATION', 'RESTORED_BASELINE', 'NORMALIZE_REGISTRY', 'VERIFY_NORMALIZED_CATALOG',
  'APPLY_FORWARD', 'VERIFY_CURRENT_WEEK', 'VERIFY_TARGET', 'ROLLBACK_READBACK',
  'INSPECTIONS_FORWARD','INSPECTIONS_TARGET','INSPECTIONS_ROLLBACK',
]);

export function current428CaptureRefusal(error) {
  if (!(error instanceof Error) || error.code !== 'CURRENT428_CAPTURE_REFUSED' || !stages.has(error.stage)) return null;
  const sqlstate = typeof error.sqlstate === 'string' && /^[0-9A-Z]{5}$/.test(error.sqlstate) ? error.sqlstate : null;
  const migration = typeof error.migration === 'string' && /^[0-9]{14}$/.test(error.migration) ? error.migration : null;
  return {stage:error.stage, sqlstate, migration, rollback_readback_verified:error.rollback_readback_verified === true};
}

// The same two fields were transformed by the restore initializer. Decode the
// archived row with the existing native codec and touch only those exact rows.
export const revertCurrent428RegistrySql = `with archived as materialized (
 select row_image from json_array_elements($1::json) e(raw)
 cross join lateral custodial_dr.immutable_import_text_record(null::${inventory},e.raw::text) row_image
), previous as (
 select (row_image).inventory_id inventory_id,(row_image).object_identity identity,
        (row_image).definition_sql definition,(row_image).definition_sha256 sha
 from archived where (row_image).object_kind='function' and $2::jsonb ? ((row_image).object_identity)
)
update only ${inventory} i set definition_sql=p.definition,definition_sha256=p.sha
from previous p where i.inventory_id=p.inventory_id and i.object_kind='function' and i.object_identity=p.identity
 and i.definition_sql=$2::jsonb->p.identity->>'definition_sql'
 and i.definition_sha256=$2::jsonb->p.identity->>'definition_sha256'`;

const reconciliationSql = `select current_database() db, current_user actor, session_user login,
 (select datdba::regrole::text from pg_database where datname=current_database()) owner,
 (select rolsuper from pg_roles where rolname=current_user) superuser,
 current_setting('cron.launch_active_jobs') cron_enabled,current_setting('cron.database_name') cron_db,
 current_setting('session_replication_role') replication, c.state, c.mutations_paused,
 m.final_manifest_sha256, e.evidence_json->>'reconciliation_id' reconciliation_id,
 e.evidence_json->>'intent_sha256' intent_sha256, e.evidence_json->>'discrepancy_snapshot_sha256' discrepancy_sha256,
 (select count(*)::text from custodial_dr.restore_discrepancies d where d.restore_id=c.restore_id and d.status<>'RESOLVED') unresolved,
 (select count(*)::text from custodial_dr.application_mutation_leases) leases
 from custodial_dr.restore_control c
 join custodial_dr.restore_manifests m using(restore_id,authority_generation,archive_digest)
 join custodial_dr.restore_events e using(restore_id,authority_generation)
 where c.singleton and c.restore_id=$1::uuid and c.authority_generation=$2::bigint and c.archive_digest=$3
 and m.database_verified and m.storage_verified and m.authority_invalidated and m.post_restore_verified
 and e.phase='PRODUCTION_RECONCILIATION' and e.outcome='RESOLVED'
 and e.evidence_json->>'final_manifest_sha256'=m.final_manifest_sha256
 and e.evidence_json->>'archive_digest'=c.archive_digest`;

// The role catalog deliberately denies SET ROLE to the migration owner for
// the application reader. Observe its existing EXECUTE grants alongside the
// actual security-definer results. Only counts, statuses and hashes leave SQL.
export const currentWeekReadbackSql = `with week as (
 select (transaction_timestamp() at time zone 'America/Chicago')::date today,
        date_trunc('week',transaction_timestamp() at time zone 'America/Chicago')::date monday
), days as (
 select today,monday+i service_date from week cross join generate_series(0,6) i
), authority_days as materialized (
 select d.*,a.governed,a.projection_status,a.projection_id,a.publication_id
 from days d cross join lateral public.static_weekly_v6_schedule_authority_state(d.service_date) a
), current_days as materialized (
 select * from authority_days where governed and projection_status='current'
  and publication_id is not null and projection_id is not null and service_date>=today
), employee_days as materialized (
 select d.service_date,r.employee_id,r.working,
        public.static_weekly_v5_read_employee_day(d.service_date,r.employee_id,transaction_timestamp()) payload
 from current_days d
 cross join lateral (
  select roster.employee_id,bool_or(roster.active) working
  from public.static_weekly_v6_read_roster(d.service_date) roster
  where roster.employee_id is not null group by roster.employee_id
 ) r
), employee_facts as materialized (
 select e.*,e.payload->>'projection_status'='current'
        and e.payload->>'governed'='true' and e.payload->>'service_date'=d.service_date::text
        and e.payload->>'employee_id'=e.employee_id::text
        and e.payload->>'publication_id'=d.publication_id::text and e.payload->>'projection_id'=d.projection_id::text is_current
 from employee_days e join authority_days d using(service_date)
), employee_items as materialized (
 select e.service_date,e.employee_id::text employee_id,
        item->>'occurrence_id' occurrence_id,
        case when item->>'source_type'='static_weekly_lunch_coverage' then item->>'responsibility_id' else '' end responsibility_id,
        (item->>'coverage_start')::time coverage_start,(item->>'coverage_end')::time coverage_end
 from employee_facts e cross join lateral jsonb_array_elements(
  case when jsonb_typeof(e.payload->'all_items')='array' then e.payload->'all_items' else '[]'::jsonb end
 ) item
 where e.is_current and item->>'status'='ASSIGNED'
   and item->>'source_type' in ('static_weekly_projection','static_weekly_lunch_coverage')
), normal_segments as materialized (
 select d.service_date,s.assigned_employee_id,s.segment_id,s.coverage_start,s.coverage_end,
        s.owner_type,s.status,s.source_type from current_days d
 cross join lateral public.static_weekly_v6_read_schedule_segments(d.service_date) s
 where s.projection_id=d.projection_id
), accepted_lunch as materialized (
 select d.service_date,l.coverer_id,l.coverer_name,l.responsibility_id,l.normal_occurrence_id,
        l.coverage_start,l.coverage_end from current_days d
 cross join lateral public.static_weekly_v8_read_lunch_segments(d.service_date) l
 where l.projection_id=d.projection_id
), nonemployee_lunch as materialized (
 select l.service_date,l.responsibility_id,l.normal_occurrence_id,l.coverage_start,l.coverage_end,
        registry.capacity_slot_id
 from accepted_lunch l left join public.static_weekly_contractor_capacity_registrations registry
  on registry.capacity_code=l.coverer_name
 where l.coverer_id is null
), contractor_checks as (
 select service_date,count(*)::int capacity_rows,
   (count(*) filter(where capacity_slot_id is null or responsibility_id is null or normal_occurrence_id is null
       or coverage_start is null or coverage_end is null or coverage_start>=coverage_end)
    +count(*)-count(distinct (capacity_slot_id,responsibility_id,normal_occurrence_id,coverage_start,coverage_end)))::int invalid_capacity_rows
 from nonemployee_lunch group by service_date
), authority_items as materialized (
 select s.service_date,s.assigned_employee_id::text employee_id,s.segment_id::text occurrence_id,''::text responsibility_id,
        s.coverage_start::time coverage_start,s.coverage_end::time coverage_end
 from normal_segments s where s.owner_type='EMPLOYEE' and s.status='ASSIGNED' and s.source_type='static_weekly_projection'
 union all
 select l.service_date,l.coverer_id::text,l.normal_occurrence_id::text,l.responsibility_id,l.coverage_start,l.coverage_end
 from accepted_lunch l where l.coverer_id is not null
), assignment_differences as (
 (select * from authority_items except all select * from employee_items)
 union all
 (select * from employee_items except all select * from authority_items)
)
select d.today::text,d.service_date::text,d.governed,d.projection_status,2::int coverage_version,
       count(e.employee_id)::int roster_employees,
       count(e.employee_id) filter(where e.is_current)::int current_employees,
       (select count(*)::int from authority_items i where i.service_date=d.service_date and i.responsibility_id='') normal_assignments,
       (select count(*)::int from assignment_differences i where i.service_date=d.service_date) assignment_differences,
       count(e.employee_id) filter(where e.is_current and
        (e.payload->>'schedule_status'='missing_assignments' or e.payload->>'phase'='schedule_missing'))::int employees_missing_assignments,
       coalesce(bool_and(e.payload->>'lunch_coverage_status' is not distinct from 'PERSISTED')
        filter(where e.is_current),false) lunch_coverage_current,
       coalesce(c.capacity_rows,0) capacity_rows,coalesce(c.invalid_capacity_rows,0) invalid_capacity_rows,
       coalesce(bool_and(e.is_current is true and e.working is false
          and e.payload->>'phase' is not distinct from 'off_day'
          and e.payload->>'schedule_status' is not distinct from 'off'
          and e.payload->'all_items' is not distinct from '[]'::jsonb
          and (coalesce(e.payload->'shift','null'::jsonb)='null'::jsonb or e.payload#>>'{shift,active}'='false')),false)
        and count(e.employee_id)>0
        and not exists(select 1 from normal_segments s where s.service_date=d.service_date)
        and not exists(select 1 from accepted_lunch l where l.service_date=d.service_date) explicit_off_day,
       encode(extensions.digest(convert_to(coalesce(string_agg(
        encode(extensions.digest(convert_to(e.payload::text,'UTF8'),'sha256'),'hex'),''
        order by e.employee_id),''),'UTF8'),'sha256'),'hex') employee_days_sha256,
       has_function_privilege('custodial_readonly_runtime_20260822',
        'public.static_weekly_v5_read_employee_day(date,uuid,timestamp with time zone)','EXECUTE') reader_execute
from authority_days d
left join employee_facts e on e.service_date=d.service_date
left join contractor_checks c on c.service_date=d.service_date
group by d.today,d.service_date,d.governed,d.projection_status,c.capacity_rows,c.invalid_capacity_rows
order by d.service_date`;

export function summarizeCurrentWeekCoverage(rows, {requireVersion2=false}={}) {
  assert.equal(rows.length, 7, 'Schedule authority must report all seven Chicago calendar days');
  const today = rows[0].today;
  const monday = new Date(rows[0].service_date + 'T00:00:00Z');
  const version2=rows[0].coverage_version===2;
  if(requireVersion2)assert.equal(version2,true,'Versioned exact employee, contractor and off-day evidence required');
  assert.equal(monday.getUTCDay(), 1, 'The schedule readback must begin on Monday');
  for (const [index, row] of rows.entries()) {
    assert.match(row.today, /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
    assert.equal(row.today, today);
    assert.equal(row.service_date, new Date(monday.getTime() + index * 86400000).toISOString().slice(0, 10));
    assert.equal(typeof row.governed, 'boolean');
    assert.ok(typeof row.projection_status === 'string' && /^[a-z0-9_]{1,80}$/.test(row.projection_status));
    assert.ok(Number.isSafeInteger(row.roster_employees) && row.roster_employees >= 0);
    assert.ok(Number.isSafeInteger(row.current_employees) && row.current_employees >= 0 && row.current_employees <= row.roster_employees);
    assert.ok(Number.isSafeInteger(row.normal_assignments) && row.normal_assignments >= 0);
    assert.ok(Number.isSafeInteger(row.assignment_differences) && row.assignment_differences >= 0);
    assert.ok(Number.isSafeInteger(row.employees_missing_assignments) && row.employees_missing_assignments >= 0
      && row.employees_missing_assignments <= row.current_employees);
    assert.equal(typeof row.lunch_coverage_current, 'boolean');
    assert.match(row.employee_days_sha256, sha256);
    assert.equal(typeof row.reader_execute, 'boolean');
    assert.equal(row.coverage_version,version2?2:undefined,'All days must use the same recognized evidence version');
    if(version2){
      assert.ok(Number.isSafeInteger(row.capacity_rows)&&row.capacity_rows>=0);
      assert.ok(Number.isSafeInteger(row.invalid_capacity_rows)&&row.invalid_capacity_rows>=0);
      assert.equal(typeof row.explicit_off_day,'boolean');
      if(row.explicit_off_day)assert.ok(row.normal_assignments===0&&row.capacity_rows===0&&row.roster_employees>0
        &&row.current_employees===row.roster_employees&&row.assignment_differences===0
        &&row.employees_missing_assignments===0&&row.lunch_coverage_current);
    }
  }
  assert.ok(rows.some(row => row.service_date === today));
  const remaining = rows.filter(row => row.service_date >= today);
  const missing = remaining.filter(row => !row.governed || row.projection_status !== 'current'
    || !row.reader_execute || row.current_employees !== row.roster_employees
    || (row.normal_assignments === 0 && !row.explicit_off_day) || row.assignment_differences !== 0
    || (version2&&row.invalid_capacity_rows!==0)
    || row.employees_missing_assignments !== 0 || !row.lunch_coverage_current);
  return { today, dates_checked: remaining.map(row => row.service_date),
    dates_missing_coverage: missing.map(row => row.service_date), working_coverage: missing.length === 0,
    ...(version2?{coverage_version:2,explicit_off_days:remaining.filter(row=>row.explicit_off_day).map(row=>row.service_date)}:{}) };
}

export async function readCurrentWeek(query,options) {
  const result = await query(currentWeekReadbackSql);
  assert.equal(result.rowCount, 7);
  return { days: result.rows, coverage: summarizeCurrentWeekCoverage(result.rows,options) };
}

export async function restoreCurrent429ProofBudgets(query) {
  await query("set local lock_timeout='5s'");
  await query("set local statement_timeout='180s'");
}

// Invoked by an owning disposable rehearsal after its existing signed
// reconciliation has committed. All catalog and SQL changes are rolled back.
// This function cannot choose an archive, start a restore, or sign anything.
export async function captureCurrent428RollbackTarget({client, archive, bootstrapSource, paused, reconciliation, verifyTarget}) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.match(process.env.GITHUB_RUN_ID ?? '', /^[1-9][0-9]*$/);
  assert.equal(process.env.OFFICIAL_LOCAL_STORAGE_PROVIDER, 'true');
  assert.equal(process.env.REHEARSAL_SCOPE, 'backup_only');
  const database = 'mz_schema_rebuild_' + process.env.GITHUB_RUN_ID;
  const source = readPrivateForwardQualificationSource(archive);
  const is429=source.archive_digest===current429.archiveDigest;
  const inspectSuccessor=process.env.INSPECTION_ROLLBACK_CAPTURE==='true';
  const integrated=process.env.INSPECTION_RELEASE_CAPTURE==='true';
  assert.ok(!(integrated&&inspectSuccessor));
  if(inspectSuccessor||integrated){
    assert.ok(is429);
    assert.equal(process.env.PRIVATE_REHEARSAL_SECONDARY_VM,'true');
    assert.equal(process.env.PRIVATE_CURRENT429_FORWARD_CAPTURE,'true');
  }
  assertVerifiedImmutableBootstrapSource(bootstrapSource, archive);
  assert.equal(paused.scope, 'original_owner_paused_restore_readback');
  assert.equal(paused.archive_digest, source.archive_digest);
  assert.match(paused.restore_id, uuid);
  assert.match(paused.final_manifest_sha256, sha256);
  assert.match(paused.discrepancy_snapshot_sha256, sha256);
  assert.ok(Number.isSafeInteger(paused.authority_generation) && paused.authority_generation > 0);
  assert.equal(reconciliation.ok, true);
  assert.equal(reconciliation.restore_id, paused.restore_id);
  assert.equal(reconciliation.idempotent_replay, false);
  assert.equal(reconciliation.resumed, true);
  assert.match(reconciliation.reconciliation_id, uuid);
  const verifyClient = () => {
    assert.equal(Object.getPrototypeOf(client), Client.prototype);
    assert.ok(!Object.hasOwn(client, 'query') && Client.prototype.query === nativeQuery);
    assert.equal(client.connectionParameters.host, '127.0.0.1');
    assert.equal(client.connectionParameters.database, database);
    assert.equal(client.connectionParameters.user, 'postgres');
  };
  const query = async (sql, params = []) => {
    verifyClient();
    const result = await Reflect.apply(nativeQuery, client, [sql, params]);
    verifyClient();
    return result;
  };
  const readReconciliation = async () => {
    const result = await query(reconciliationSql, [paused.restore_id, paused.authority_generation, source.archive_digest]);
    assert.equal(result.rowCount, 1, 'Exact signed reconciliation must have committed on this isolated copy');
    const row = result.rows[0];
    assert.match(row.intent_sha256, sha256);
    assert.deepEqual(row, {
      db: database, actor: 'postgres', login: 'postgres', owner: 'postgres', superuser: false,
      cron_enabled: 'off', cron_db: database, replication: 'origin', state: 'COMPLETE', mutations_paused: false,
      final_manifest_sha256: paused.final_manifest_sha256, reconciliation_id: reconciliation.reconciliation_id,
      intent_sha256: row.intent_sha256, discrepancy_sha256: paused.discrepancy_snapshot_sha256,
      unresolved: '0', leases: '0',
    });
  };
  const context = async () => {
    await query('set local search_path=pg_catalog');
    for (const [name, setting] of NATIVE_TEXT_PRESERVATION_SETTINGS) {
      await query('select set_config($1,$2,true)', [name, setting]);
    }
  };
  const catalog = async (includeSnapshot=false) => {
    const snapshot = await captureCatalogFromSnapshot(client);
    snapshot.cron_jobs = snapshot.cron_jobs.map(row => row.database === database ? {...row, database: 'postgres'} : row);
    return {
      fingerprint: fingerprintSchemaCatalog(snapshot).fingerprint,
      ...(includeSnapshot?{snapshot}:{}),
      counts: Object.fromEntries(Object.entries(snapshot).map(([name, rows]) => [name, rows.length])),
    };
  };
  const recovery = state => readCurrent428RecoveryDefinitions({client, archive, bootstrapSource, state});
  const data = () => readCurrent428PreservedRows({client, archive});
  await verifyTarget();
  verifyClient();
  assert.equal(client._txStatus, 'I', 'The owning runner must supply an idle native session');
  let initial, target, inspectionSuccessor, failure, version = null, rollbackVerified = false;
  let stage = 'SIGNED_RECONCILIATION';
  try {
    await query('begin isolation level serializable');
    await context();
    await query("set local lock_timeout='5s'");
    await query("set local statement_timeout='180s'");
    await query("select pg_advisory_xact_lock(hashtextextended('memphis-zoo-release-migration-plan',0))");
    await query("select pg_advisory_xact_lock(hashtextextended('memphis-zoo-application-mutation-fence',0))");
    await readReconciliation();
    stage = 'RESTORED_BASELINE';
    await query('lock table supabase_migrations.schema_migrations in access exclusive mode');
    await query(`lock table ${inventory} in access exclusive mode`);
    const beforeLedger = (await query(ledgerSql)).rows;
    assert.equal(stableJsonFileSha256(beforeLedger), source.source_ledger_file_sha256);
    initial = {catalog: await catalog(), recovery: await recovery('restored'), data: await data()};

    stage = 'NORMALIZE_REGISTRY';
    for (const recipe of bootstrapSource.recipes) await query(recipe.before);
    await query(`alter table ${inventory} disable trigger ${guard}`);
    const restored = await query(revertCurrent428RegistrySql, [
      '[' + bootstrapSource.registryRows.join(',') + ']', JSON.stringify(bootstrapSource.registrySource),
    ]);
    assert.equal(restored.rowCount, 47);
    await query(`alter table ${inventory} enable always trigger ${guard}`);
    const normal = await recovery('original');
    assert.deepEqual(normal, initial.recovery, 'Normalization must preserve native routine attributes and registry cardinality');
    stage = 'VERIFY_NORMALIZED_CATALOG';
    const normalized=await catalog(is429);
    assert.equal(normalized.fingerprint, source.source_catalog_fingerprint, 'Normalized source must equal the signed native catalog');
    assert.deepEqual(await data(), initial.data);
    source.assertCurrent();
    stage = 'VERIFY_CURRENT_WEEK';
    const weekBefore = await readCurrentWeek(query,{requireVersion2:is429});
    if(is429)assert.equal(weekBefore.coverage.working_coverage,true,'The restored current week must be usable before qualification');
    const registryBefore=is429?await readCurrent429Registry(query,'before'):null;

    stage = 'APPLY_FORWARD';
    const applyMigration=async migration=>{
      version = migration.version;
      await query(migration.body);
      if(is429)await restoreCurrent429ProofBudgets(query);
      await query(`insert into supabase_migrations.schema_migrations(version,statements,name,created_by,idempotency_key,rollback)
        values($1,$2::text[],$3,$4,null,null)`, [
        migration.version, [migration.sql], migration.file.slice(15, -4), 'isolated-forward-target-capture',
      ]);
    };
    for(const migration of source.pending)await applyMigration(migration);
    // The first 429 migration sets a transaction-local rendering path. Reapply
    // the original row reader's required settings before comparing any data.
    if(is429)await context();
    stage = 'VERIFY_TARGET';
    version = null;
    const afterLedger = (await query(ledgerSql)).rows;
    assert.deepEqual(afterLedger.slice(0, beforeLedger.length), beforeLedger);
    assert.deepEqual(afterLedger.slice(beforeLedger.length), source.pending.map(migration => ({
      version: migration.version, name: migration.file.slice(15, -4), statements: [migration.sql],
    })));
    assert.equal(afterLedger.length, source.expected_target_ledger_count);
    assert.equal(afterLedger.at(-1)?.version, source.expected_target_ledger_head);
    assert.deepEqual(await data(), initial.data, 'Forward migration changed original application rows');
    await readReconciliation();
    stage = 'VERIFY_CURRENT_WEEK';
    const weekAfter = await readCurrentWeek(query,{requireVersion2:is429});
    assert.deepEqual(weekAfter, weekBefore, 'Forward definitions changed an existing current-week employee read');
    const catalogAfter=await catalog(is429);
    if(is429){
      assertCurrent429CatalogDelta(normalized.snapshot,catalogAfter.snapshot);
      assert.deepEqual(await readCurrent429Registry(query,'after'),registryBefore);
    }
    delete catalogAfter.snapshot;
    target = {
      ...(is429?{checked_routine_and_grant_delta:true,recovery_inventory_exact:true,event_guards_preserved:true,
        event_guard_sha256:registryBefore.event_guard_sha256}:{}),
      catalog: catalogAfter,
      ledger_count: afterLedger.length,
      ledger_head: afterLedger.at(-1).version,
      ledger_sha256: stableJsonFileSha256(afterLedger),
      current_chicago_week: weekAfter.days,
      current_chicago_week_coverage: weekAfter.coverage,
    };
    if(inspectSuccessor){
      stage='INSPECTIONS_FORWARD';
      assert.equal(target.catalog.fingerprint,inspectionStages.sourceCatalog);
      assert.equal(target.ledger_sha256,inspectionStages.sourceLedger);
      const plan=readInspectionRollbackPlan();
      await verifyTarget();
      await query('savepoint manager_inspections');
      // The inventory uses PostgreSQL's unqualified regprocedure identities.
      // Use the same rendering context as the catalog that owns them.
      await query("select pg_catalog.set_config('search_path',$1,true)",[CATALOG_RENDERING_SEARCH_PATH]);
      const inventoryBefore=await readInspectionRestoreInventory(query,'before');
      for(const migration of plan.pending)await applyMigration(migration);
      version=null;
      stage='INSPECTIONS_TARGET';
      const inspectionLedger=(await query(ledgerSql)).rows;
      assert.deepEqual(inspectionLedger,afterLedger.concat(plan.pending.map(migration=>({
        version:migration.version,name:migration.file.slice(15,-4),statements:[migration.sql],
      }))));
      const inspectionCatalog=await catalog();
      assert.equal(inspectionCatalog.fingerprint,inspectionStages.targetCatalog);
      // The four intervening database migrations are bound by their own plan.
      const applicationReplay = measureInspectionReplayManifest(beforeLedger.slice(-17), inspectionLedger.slice(afterLedger.length));
      const inventoryAfter=await readInspectionRestoreInventory(query,'after');
      assert.deepEqual(inventoryAfter,inventoryBefore);
      const {rows:[counts]}=await query(`select
        (select count(*)::int from custodial_leadership_private.manager_inspection_results) inspection_rows,
        (select count(*)::int from custodial_leadership_private.manager_inspection_messenger_receipts) feedback_receipts`);
      assert.deepEqual(counts,{inspection_rows:0,feedback_receipts:0});
      await context();
      assert.deepEqual(await data(),initial.data);
      assert.deepEqual(await readCurrentWeek(query,{requireVersion2:true}),weekAfter);
      await readReconciliation();

      stage='INSPECTIONS_ROLLBACK';
      await query('rollback to savepoint manager_inspections');
      await query('release savepoint manager_inspections');
      assert.deepEqual((await query(ledgerSql)).rows,afterLedger);
      assert.deepEqual(await catalog(),target.catalog);
      assert.deepEqual(await readCurrent429Registry(query,'after'),registryBefore);
      assert.deepEqual(await data(),initial.data);
      assert.deepEqual(await readCurrentWeek(query,{requireVersion2:true}),weekAfter);
      assert.deepEqual(readInspectionRollbackPlan(),plan);
      inspectionSuccessor={
        scope:'isolated_manager_inspections_rollback',plan_sha256:plan.plan_sha256,
        ...applicationReplay,
        source_catalog_fingerprint:target.catalog.fingerprint,source_ledger_sha256:target.ledger_sha256,
        ledger_count:inspectionLedger.length,ledger_head:inspectionLedger.at(-1).version,
        ledger_sha256:stableJsonFileSha256(inspectionLedger),catalog:inspectionCatalog,...counts,
        original_rows_preserved:true,working_schedule_verified:true,registry_and_guards_verified:true,
        rollback_to_source_verified:true,
      };
      verifyInspectionRollbackCapture({target,inspection_successor:inspectionSuccessor});
    }
    if(integrated){
      stage='INSPECTIONS_FORWARD';
      const plan=readInspectionReleasePlan();
      assert.equal(target.catalog.fingerprint,inspectionStages.sourceCatalog);
      assert.equal(target.ledger_sha256,inspectionStages.sourceLedger);
      await query("select pg_catalog.set_config('search_path',$1,true)",[CATALOG_RENDERING_SEARCH_PATH]);
      const inventoryBefore=await readInspectionRestoreInventory(query,'before');
      let inspectionBaseline;
      for(const migration of plan.pending.slice(source.pending.length)){
        await applyMigration(migration);
        if(migration.version===readInspectionRollbackPlan().expected_target_ledger_head){
          const measured=await catalog(true);
          assert.equal(measured.fingerprint,inspectionStages.targetCatalog);
          inspectionBaseline=measured.snapshot;
          const staged=(await query(ledgerSql)).rows;
          assert.equal(stableJsonFileSha256(staged),inspectionStages.targetLedger);
          measureInspectionReplayManifest(beforeLedger.slice(-17),staged.slice(afterLedger.length));
        }
      }
      stage='INSPECTIONS_TARGET';
      await query("select pg_catalog.set_config('search_path',$1,true)",[CATALOG_RENDERING_SEARCH_PATH]);
      assert.deepEqual(await readInspectionRestoreInventory(query,'after'),inventoryBefore);
      await checkInspectionReleaseObjects(query);
      const ledger=(await query(ledgerSql)).rows;
      assert.deepEqual(ledger,beforeLedger.concat(plan.pending.map(({version,file,sql})=>({version,name:file.slice(15,-4),statements:[sql]}))));
      await context();
      assert.deepEqual(await data(),initial.data);
      assert.deepEqual(await readCurrentWeek(query,{requireVersion2:true}),weekAfter);
      await readReconciliation();
      const measured=await catalog(true);
      checkInsightsCatalogDelta(inspectionBaseline,measured.snapshot);
      delete measured.snapshot;
      target={...target,ledger_count:ledger.length,ledger_head:ledger.at(-1).version,
        ledger_sha256:stableJsonFileSha256(ledger),catalog:measured,
        inspection_release_objects_verified:true,inspection_inventory_verified:true,original_rows_preserved:true};
      verifyInspectionReleaseTarget(target);
    }
    source.assertCurrent();
  } catch (error) {
    failure = {error, stage, version};
  } finally {
    assert.equal((await query('rollback')).command, 'ROLLBACK');
  }

  if (initial) {
    try {
      await query('begin isolation level serializable read only');
      await context();
      // ROLLBACK discarded the previous transaction's local proof limits.
      if(is429 && process.env.PRIVATE_REHEARSAL_SECONDARY_VM==='true') await restoreCurrent429ProofBudgets(query);
      await readReconciliation();
      const rows = (await query(ledgerSql)).rows;
      assert.equal(stableJsonFileSha256(rows), source.source_ledger_file_sha256);
      assert.deepEqual({catalog: await catalog(), recovery: await recovery('restored'), data: await data()}, initial);
      source.assertCurrent();
      rollbackVerified = true;
    } catch (error) {
      failure = {error, stage:'ROLLBACK_READBACK', version:null};
    } finally {
      assert.equal((await query('rollback')).command, 'ROLLBACK');
    }
  }
  await verifyTarget();
  if (failure) {
    const sqlstate = failure.error?.code;
    throw Object.assign(new Error('Exact isolated target capture refused'), {
      code:'CURRENT428_CAPTURE_REFUSED', stage:failure.stage,
      sqlstate:typeof sqlstate === 'string' && /^[0-9A-Z]{5}$/.test(sqlstate) ? sqlstate : null,
      migration:failure.version, rollback_readback_verified:rollbackVerified,
    });
  }
  return Object.freeze({scope: is429?'isolated_current429_rollback_target':'isolated_current428_rollback_target', archive_digest: source.archive_digest,
    ...(is429?{plan_sha256:integrated?readInspectionReleasePlan().plan_sha256:source.plan_sha256}:{}),
    ...(inspectSuccessor?{inspection_successor:Object.freeze(inspectionSuccessor)}:{}),
    target: Object.freeze(target), application_tables_preserved: initial.data.tables,
    rollback_verified: true, runtime_admission: false, production_written: false});
}
