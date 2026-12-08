import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { stableJsonFileSha256 } from './disaster-recovery-crypto.mjs';
import { current428CaptureRefusal } from './current428-rollback-target.mjs';

const sourceText = readFileSync(new URL('./current428-rollback-target.mjs', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const database = 'mz_schema_rebuild_1234';
const baseLedger = [{ version: '20261115000000', name: 'fixture', statements: ['select 1'] }];
const pending = [
  { file: '20261115000001_schedule.sql', version: '20261115000001', body: 'fixture schedule', sql: 'select 2' },
  { file: '20261115000002_open.sql', version: '20261115000002', body: 'fixture intent', sql: 'select 3' },
  { file: '20261115000003_cleanup.sql', version: '20261115000003', body: 'fixture cleanup', sql: 'select 4' },
];
const archiveDigest = 'a'.repeat(64);
const restoreId = '10000000-0000-4000-8000-000000000001';
const reconciliationId = '10000000-0000-4000-8000-000000000002';
const paused = {
  scope: 'original_owner_paused_restore_readback', archive_digest: archiveDigest, restore_id: restoreId,
  authority_generation: 1, final_manifest_sha256: 'b'.repeat(64), discrepancy_snapshot_sha256: 'c'.repeat(64),
};
const reconciliation = { ok: true, idempotent_replay: false, resumed: true, restore_id: restoreId, reconciliation_id: reconciliationId };
const originalProof = Object.freeze({ recipes: 51, registryRows: 7791, attributesSha256: 'e'.repeat(64) });
const data = Object.freeze({ tables: 200, rows_sha256: 'f'.repeat(64) });
const source = {
  archive_digest: archiveDigest, source_ledger_file_sha256: stableJsonFileSha256(baseLedger),
  source_catalog_fingerprint: 'original', expected_target_ledger_count: 4, expected_target_ledger_head: pending[2].version,
  pending, assertCurrent() {},
};

function fixture(options = {}) {
  const calls = [];
  const extra = ['one','two'].map((suffix,i)=>({
    file:'2026111500010'+i+'_inspection_'+suffix+'.sql',version:'2026111500010'+i,body:'fixture inspection '+suffix,sql:'select '+(30+i),
  }));
  const four=options.inspections
    ? [...pending,{file:'20261115000004_fourth.sql',version:'20261115000004',body:'fixture fourth',sql:'select 5'}]
    : pending;
  const appliedRows=migrations=>migrations.map(m=>({version:m.version,name:m.file.slice(15,-4),statements:[m.sql]}));
  const fixtureSource={...source,pending:four,expected_target_ledger_count:baseLedger.length+four.length,expected_target_ledger_head:four.at(-1).version};
  const stages={sourceCatalog:'target',sourceLedger:stableJsonFileSha256(baseLedger.concat(appliedRows(four))),targetCatalog:'inspections'};
  class Client {
    connectionParameters = { host: '127.0.0.1', database, user: 'postgres', ...options.connection };
    _txStatus = 'I';
    ledger = [...baseLedger];
    normal = false;
    changes = 0;
    disabled = false;
    path = 'pg_catalog';
    savepoint = null;
    async query(sql, args) {
      calls.push(sql);
      if (sql.startsWith('begin isolation level ')) { this._txStatus = 'T'; return {}; }
      if (sql === 'rollback') {
        this.ledger = [...baseLedger]; this.normal = false; this.changes = 0; this.disabled = false; this._txStatus = 'I';
        return { command: 'ROLLBACK' };
      }
      assert.equal(this._txStatus, 'T');
      if (sql.includes("e.phase='PRODUCTION_RECONCILIATION'")) {
        if (options.readbackTimeout && calls.includes('begin isolation level serializable read only'))
          throw Object.assign(new Error('fixture timeout'),{code:'57014'});
        const row = {
          db: database, actor: 'postgres', login: 'postgres', owner: 'postgres', superuser: false,
          cron_enabled: 'off', cron_db: database, replication: 'origin', state: 'COMPLETE', mutations_paused: false,
          final_manifest_sha256: paused.final_manifest_sha256, reconciliation_id: reconciliationId,
          intent_sha256: 'd'.repeat(64), discrepancy_sha256: paused.discrepancy_snapshot_sha256,
          unresolved: '0', leases: '0', ...options.record,
        };
        return { rowCount: 1, rows: [row] };
      }
      if (sql==='set local search_path=pg_catalog') { this.path='pg_catalog'; return {}; }
      if (sql.includes("pg_catalog.set_config('search_path'")) { this.path=args[0]; return {}; }
      if (sql==='savepoint manager_inspections') {
        this.savepoint={ledger:[...this.ledger],changes:this.changes,path:this.path};
        return {};
      }
      if (sql==='rollback to savepoint manager_inspections') { Object.assign(this,this.savepoint); return {}; }
      if (sql==='release savepoint manager_inspections') { this.savepoint=null; return {}; }
      if (sql.includes('from custodial_leadership_private.manager_inspection_results) inspection_rows'))
        return {rows:[{inspection_rows:0,feedback_receipts:0}]};
      if (sql.startsWith('select version::text')) return { rows: [...this.ledger] };
      if (sql.startsWith('with week as')) {
        const rows = ['16','17','18','19','20','21','22'].map(day => ({
          today: '2026-11-20', service_date: '2026-11-' + day, governed: true, projection_status: 'current',
          roster_employees: 8, current_employees: 8, reader_execute: true,
          normal_assignments: 26, assignment_differences: 0, employees_missing_assignments: 0, lunch_coverage_current: true,
          employee_days_sha256: (this.changes && options.changedSchedule ? 'b' : 'a').repeat(64),
          ...(options.inspections?{coverage_version:2,capacity_rows:0,invalid_capacity_rows:0,explicit_off_day:false}:{}),
          ...options.days?.[day],
        }));
        return {rowCount: rows.length, rows};
      }
      if (sql === 'fixture before' || /^(set local |select set_config|select pg_advisory_xact_lock|lock table)/.test(sql)) return {};
      if (sql.includes('disable trigger')) { this.disabled = true; return {}; }
      if (sql.includes('enable always trigger')) { this.disabled = false; return {}; }
      if (sql.startsWith('with archived')) {
        assert.equal(this.disabled, true);
        this.normal = true;
        return { rowCount: options.reversalCount ?? 47 };
      }
      if (four.concat(extra).some(migration => migration.body === sql)) {
        if(options.inspections && sql===four[0].body)this.path='pg_catalog,public,extensions';
        if(extra.some(m=>m.body===sql))assert.equal(this.path,'pg_catalog,public,extensions');
        assert.equal(this.disabled, false);
        assert.equal(this.normal, true);
        this.changes++;
        if (options.refuse === sql) throw Object.assign(new Error('private fixture error details'), {code:'23514'});
        return {};
      }
      if (sql.startsWith('insert into supabase_migrations.schema_migrations')) {
        const [version, statements, name] = args;
        this.ledger.push({ version, name, statements });
        return {};
      }
      assert.fail('Unexpected test SQL: ' + sql);
    }
  }
  const execute = new Function('assert', 'pg', 'stableJsonFileSha256', 'NATIVE_TEXT_PRESERVATION_SETTINGS',
    'captureCatalogFromSnapshot', 'fingerprintSchemaCatalog', 'readCurrent428PreservedRows',
    'readCurrent428RecoveryDefinitions', 'readPrivateForwardQualificationSource', 'current429',
    'assertVerifiedImmutableBootstrapSource', 'process', 'readCurrent429Registry','assertCurrent429CatalogDelta',
    'inspectionStages','readInspectionRollbackPlan','readInspectionRestoreInventory','verifyInspectionRollbackCapture','measureInspectionReplayManifest',
    'CATALOG_RENDERING_SEARCH_PATH',sourceText + '\nreturn captureCurrent428RollbackTarget;')(
    assert, { Client }, stableJsonFileSha256, [['row_security','off']],
    async client => ({ cron_jobs: [], footprint: [client.changes>four.length?'inspections':client.changes ? 'target' : client.normal ? options.original ?? 'original' : 'restored'] }),
    catalog => ({ fingerprint: catalog.footprint[0] }),
    async ({client}) => {
      assert.equal(client.path,'pg_catalog','row comparison must use the original data rendering context');
      return client.changes && options.dataChanged ? { ...data, rows_sha256: 'changed' } : data;
    },
    async ({client, state}) => {
      assert.equal(client.disabled, false);
      assert.equal(client.normal, state === 'original');
      return originalProof;
    },
    () => fixtureSource, {archiveDigest:options.inspections?archiveDigest:'9'.repeat(64)}, () => {},
    {env:{GITHUB_ACTIONS:'true',GITHUB_RUN_ID:'1234',OFFICIAL_LOCAL_STORAGE_PROVIDER:'true',REHEARSAL_SCOPE:'backup_only',
      ...(options.inspections?{INSPECTION_ROLLBACK_CAPTURE:'true',PRIVATE_REHEARSAL_SECONDARY_VM:'true',PRIVATE_CURRENT429_FORWARD_CAPTURE:'true'}:{})}},
    async()=>({event_guard_sha256:'3'.repeat(64)}),()=>{},stages,
    ()=>({pending:extra,plan_sha256:'4'.repeat(64)}),
    async(_query,phase)=>{
      assert.equal(client.path,'pg_catalog,public,extensions');
      assert.equal(client.changes,phase==='before'?four.length:four.length+extra.length);
      return {inventory_count:7820};
    },
    ({inspection_successor:inspection})=>{
      assert.equal(inspection.ledger_sha256,stableJsonFileSha256(baseLedger.concat(appliedRows([...four,...extra]))));
      assert.equal(inspection.source_replay_manifest_sha256,stableJsonFileSha256(baseLedger.concat(appliedRows(extra))));
      assert.equal(inspection.source_authority_migration_count,baseLedger.length+extra.length);
    },
    (installed,inspections)=>{
      assert.deepEqual(installed,baseLedger);
      assert.deepEqual(inspections,appliedRows(extra));
      assert.ok(!options.replayMismatch, 'Fixture application manifest mismatch');
      return {
        source_replay_manifest_sha256:stableJsonFileSha256(installed.concat(inspections)),
        source_authority_migration_count:installed.length+inspections.length,
      };
    },'pg_catalog,public,extensions');
  const client = new Client();
  return { calls, client, run: () => execute({
    client, archive: {}, bootstrapSource: { recipes: [{ before:'fixture before' }], registryRows: [], registrySource: {} },
    paused, reconciliation, verifyTarget: async () => calls.push('inspect fixture'),
  }) };
}

test('the original three forwards run only after signed-state and exact baseline checks, then roll back', async () => {
  const unit = fixture();
  const receipt = await unit.run();
  assert.equal(receipt.rollback_verified, true);
  assert.equal(receipt.target.catalog.fingerprint, 'target');
  assert.equal(receipt.target.ledger_count, 4);
  assert.equal(receipt.target.current_chicago_week.length, 7);
  assert.equal(receipt.target.current_chicago_week[0].service_date, '2026-11-16');
  assert.deepEqual(receipt.target.current_chicago_week_coverage, {
    today: '2026-11-20', dates_checked: ['2026-11-20', '2026-11-21', '2026-11-22'],
    dates_missing_coverage: [], working_coverage: true,
  });
  assert.equal(unit.calls.filter(sql => sql.startsWith('with week as')).length, 2);
  assert.deepEqual(unit.calls.filter(sql => sql.startsWith('fixture ') && sql !== 'fixture before'), pending.map(row => row.body));
  assert.deepEqual(unit.calls.filter(sql => /^(commit|rollback)/i.test(sql)), ['rollback','rollback']);
  assert.deepEqual(unit.client.ledger, baseLedger);
});

test('the six-migration owner restores both rendering contexts and its original rows after success or refusal',async()=>{
  const unit=fixture({inspections:true});
  const result=await unit.run();
  assert.equal(result.inspection_successor.rollback_to_source_verified,true);
  assert.equal(result.inspection_successor.ledger_count,result.target.ledger_count+2);
  assert.deepEqual(unit.calls.filter(sql=>/^(savepoint|release savepoint|rollback|commit)/.test(sql)),
    ['savepoint manager_inspections','rollback to savepoint manager_inspections','release savepoint manager_inspections','rollback','rollback']);
  assert.deepEqual(unit.client.ledger,baseLedger);
  const broken=fixture({inspections:true,refuse:'fixture inspection two'});
  await assert.rejects(broken.run,error=>{
    assert.deepEqual(current428CaptureRefusal(error),{stage:'INSPECTIONS_FORWARD',sqlstate:'23514',migration:'20261115000101',rollback_readback_verified:true});
    return true;
  });
  assert.deepEqual(broken.client.ledger,baseLedger);
  assert.ok(!broken.calls.includes('commit'));
  const mismatch=fixture({inspections:true,replayMismatch:true});
  await assert.rejects(mismatch.run,error=>{
    const refusal=current428CaptureRefusal(error);
    assert.equal(refusal.stage,'INSPECTIONS_TARGET');
    assert.equal(refusal.rollback_readback_verified,true);
    return true;
  });
  assert.deepEqual(mismatch.client.ledger,baseLedger);
  assert.ok(!mismatch.calls.includes('commit'));
});

test('only the current VM reapplies its proof budgets for the independent post-rollback read',async()=>{
  for (const options of [{}, {inspections:true}, {inspections:true,refuse:'fixture inspection two'}, {inspections:true,readbackTimeout:true}]) {
    const unit=fixture(options);
    if (options.refuse || options.readbackTimeout) {
      await assert.rejects(unit.run,error=>{
        const status=current428CaptureRefusal(error);
        assert.equal(status.stage,options.refuse?'INSPECTIONS_FORWARD':'ROLLBACK_READBACK');
        assert.equal(status.sqlstate,options.refuse?'23514':'57014');
        assert.equal(status.rollback_readback_verified,!!options.refuse);
        return true;
      });
    } else await unit.run();
    const first=unit.calls.indexOf('begin isolation level serializable read only');
    assert.ok(first>0 && unit.calls[first-1]==='rollback');
    const verification=unit.calls.slice(first);
    const early=verification.findIndex(sql=>sql.includes("e.phase='PRODUCTION_RECONCILIATION'"));
    assert.ok(early>0);
    const limits=verification.filter(sql=>sql.includes('_timeout='));
    assert.deepEqual(limits,options.inspections?["set local lock_timeout='5s'","set local statement_timeout='180s'"]:[]);
    assert.deepEqual(verification.slice(0,early).filter(sql=>sql.includes('_timeout=')),limits);
    assert.deepEqual(verification.filter(sql=>sql==='commit'||sql==='rollback'),['rollback']);
  }
});

test('unchanged missing schedule or lunch data proves preservation without proving working coverage', async () => {
  const missingProjection = {
    projection_status: 'missing_projection', current_employees: 0, normal_assignments: 0, lunch_coverage_current: false,
  };
  const unit = fixture({days: {
    '19': missingProjection,
    '20': missingProjection,
    '21': {normal_assignments: 0},
    '22': {lunch_coverage_current: false},
  }});
  const receipt = await unit.run();
  assert.equal(receipt.rollback_verified, true);
  assert.deepEqual(receipt.target.current_chicago_week_coverage, {
    today: '2026-11-20', dates_checked: ['2026-11-20', '2026-11-21', '2026-11-22'],
    dates_missing_coverage: ['2026-11-20', '2026-11-21', '2026-11-22'], working_coverage: false,
  });
  const pastOnly = await fixture({days: {'19': missingProjection}}).run();
  assert.equal(pastOnly.target.current_chicago_week_coverage.working_coverage, true);
  const partial = await fixture({days: {
    '20': { assignment_differences: 1 },
    '21': { employees_missing_assignments: 1 },
  }}).run();
  assert.deepEqual(partial.target.current_chicago_week_coverage.dates_missing_coverage, ['2026-11-20', '2026-11-21']);
  const wrongWeek = fixture({days: {'21': {service_date: '2026-11-28'}}});
  await assert.rejects(wrongWeek.run, error => current428CaptureRefusal(error)?.stage === 'VERIFY_CURRENT_WEEK');
});

test('foreign host, unresolved reconciliation, changed restore registry and incorrect original schema refuse before forward SQL', async () => {
  for (const options of [
    { connection: { host: 'foreign.invalid' } }, { record: { unresolved: '1' } },
    { record: { discrepancy_sha256: '0'.repeat(64) } }, { reversalCount: 46 }, { original:'incorrect' },
  ]) {
    const unit = fixture(options);
    await assert.rejects(unit.run);
    assert.ok(unit.calls.every(sql => !pending.some(row => sql === row.body)));
    assert.equal(unit.client.disabled, false);
  }
});

test('mid-batch SQL refusal and changed data take the same rollback and independent readback', async () => {
  for (const options of [{refuse: pending[1].body}, {dataChanged:true}, {changedSchedule:true}]) {
    const unit = fixture(options);
    await assert.rejects(unit.run, error => {
      const proof = current428CaptureRefusal(error);
      assert.deepEqual(proof, options.refuse ? {
        stage:'APPLY_FORWARD', sqlstate:'23514', migration:pending[1].version, rollback_readback_verified:true,
      } : {
        stage:options.changedSchedule ? 'VERIFY_CURRENT_WEEK' : 'VERIFY_TARGET',
        sqlstate:null, migration:null, rollback_readback_verified:true,
      });
      return true;
    });
    assert.deepEqual(unit.calls.filter(sql => /^(commit|rollback)/i.test(sql)), ['rollback','rollback']);
    assert.deepEqual(unit.client.ledger, baseLedger);
    assert.equal(unit.client.disabled, false);
  }
});

test('the existing disposable runner uses the original signed reconciler once, only for an exact empty discrepancy set', async () => {
  const runner = readFileSync(new URL('./run-private-backup-only-rehearsal.mjs', import.meta.url), 'utf8');
  const from = runner.indexOf("    if(!catalogOnly&&(current428Capture||current429Capture)){");
  const to = runner.indexOf("    phase='verified_waiting_cleanup';", from);
  assert.ok(from > 0 && to > from);
  const body = new Function('ports', `const { assert, pg, source, secretEnv, baseEnv, run, verifyTarget,
   current428Baseline, result, randomBytes, process, archive, bootstrapSource,
   captureCurrent428RollbackTarget }=ports;
   const catalogOnly=ports.catalogOnly===true;
   let current428Capture=true, current429Capture=false, current428Target=null, isolatedReconciliation=null, phase;
   return async()=>{${runner.slice(from,to)}return {current428Target,isolatedReconciliation,phase};};`);
  const commit = 'c'.repeat(40), tree = 'd'.repeat(40);
  for (const scenario of ['verified', 'open', 'manifest changed', 'catalog diagnostic']) {
    const calls = [];
    const opened = scenario === 'open' ? [{ category:'storage_state' }] : [];
    const run = async (command, args, options) => {
      calls.push(args.at(-1));
      if (command === 'git') return args.at(-1) === 'HEAD' ? commit : tree;
      assert.equal(options.env.SUPABASE_DB_URL, 'postgresql://fixture-loopback');
      if (args[0] === 'scripts/create-production-restore-reconciliation.mjs') {
        assert.equal(options.env.RESTORE_RECONCILIATION_RESOLUTIONS_JSON, '[]');
        return JSON.stringify({intent: {...paused, resolutions:[],
          final_manifest_sha256: scenario === 'manifest changed' ? '0'.repeat(64) : paused.final_manifest_sha256 }});
      }
      assert.equal(args[0], 'scripts/apply-production-restore-reconciliation.mjs');
      assert.equal(options.env.RESTORE_RECONCILIATION_APPLY, 'true');
      assert.equal(JSON.parse(options.env.RESTORE_RECONCILIATION_JSON).intent.restore_id, restoreId);
      return JSON.stringify(reconciliation);
    };
    const execute = body({catalogOnly:scenario==='catalog diagnostic',
      assert, pg: { Client: class { async connect() {} async end() { calls.push('close'); } } },
      source: {sourceBinding: {project_ref:'fixture-project'}}, secretEnv:{SUPABASE_DB_URL:'postgresql://fixture-loopback'},
      baseEnv: {}, run, verifyTarget: async () => true,
      current428Baseline:{...paused, open_discrepancies:opened}, result:{resume_eligible:true},
      randomBytes: () => Buffer.alloc(32), process:{execPath:'node',env:{GITHUB_SHA:commit,GITHUB_RUN_ID:'1234'}},
      archive: {}, bootstrapSource:{}, captureCurrent428RollbackTarget: async ({reconciliation: applied}) => {
        assert.deepEqual(applied,reconciliation);
        calls.push('capture');
        return {rollback_verified:true};
      },
    });
    if (scenario === 'catalog diagnostic') {
      const receipt=await execute();
      assert.equal(receipt.current428Target,null);
      assert.equal(receipt.isolatedReconciliation,null);
      assert.deepEqual(calls,[]);
    } else if (scenario === 'verified') {
      const receipt = await execute();
      assert.deepEqual(receipt.current428Target, {rollback_verified:true,candidate_commit:commit,candidate_tree:tree});
      assert.deepEqual(calls.slice(-4), [
        'scripts/create-production-restore-reconciliation.mjs', 'scripts/apply-production-restore-reconciliation.mjs', 'capture', 'close',
      ]);
    } else {
      await assert.rejects(execute);
      assert.ok(!calls.includes('scripts/apply-production-restore-reconciliation.mjs'));
      assert.ok(!calls.includes('capture'));
    }
  }
});
