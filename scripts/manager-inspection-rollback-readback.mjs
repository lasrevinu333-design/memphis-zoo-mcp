import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {stableJsonFileSha256} from './disaster-recovery-crypto.mjs';
import {readInspectionRollbackPlan} from './current429-forward-qualification-source.mjs';

// Expected values from the exact 429 catalog and the measured native migration
// deltas. A capture must independently read these values from the restored DB.
export const inspectionStages = Object.freeze({
  sourceCatalog: 'faccafaac111dd4f09298018e571254fd3a37400af03558e932a474ba17d1014',
  sourceCounts: 'da8c43dc5f159207e3db62139fee5c089654300089e42fabd283dbb8f8bb3b19',
  sourceLedger: '8131cf3c49fd7aa111b3a410268911a498a70aa948332bf940db8dd1e5aeb3d4',
  targetCatalog: '93af97b483af264fbb91d2bcfbe234b3954008e38ef69aa1dc397b6e781d5fef',
  targetLedger: '748bb7e1f239630eee0a730c5253fdf633110fdf57362bd2b99b8ae60d0580a0',
  applicationManifest: 'ee444398b9b6600264d123d98a0c95d59b53257074fc2f774ef8da506022e65c',
});
// The database recorded these eight app migrations under release-time filenames.
const applicationFilenames = new Map([
  ['20261110235315_active_cleaning_dashboard_status_precedence.sql', '20261110235223_active_cleaning_dashboard_status_precedence.sql'],
  ['20261110235935_native_active_session_gps_binding.sql', '20261110235651_native_active_session_gps_binding.sql'],
  ['20261111161430_active_work_gps_reader_policy.sql', '20261111160601_active_work_gps_reader_policy.sql'],
  ['20261113225605_custodial_native_provider_best_effort_timing_qualified.sql', '20261113132242_native_provider_best_effort_timing.sql'],
  ['20261113225713_custodial_assigned_phone_location_qualified.sql', '20261111172325_assigned_phone_location.sql'],
  ['20261113225746_custodial_approved_manual_exact_shift_count_compatibility_qualified.sql', '20261113164433_approved_manual_exact_shift_count_compatibility.sql'],
  ['20261115101824_custodial_manual_off_day_phone_targets_qualified.sql', '20261115094558_manual_off_day_phone_targets.sql'],
  ['20261115162648_native_alert_generation_pending.sql', '20261115133604_native_alert_generation_pending.sql'],
]);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function measureInspectionReplayManifest(installedRows, inspectionRows) {
  assert.equal(installedRows.length, 17);
  assert.equal(inspectionRows.length, 2);
  const prefix = readFileSync(new URL('../supabase/canonical/migration-replay-order.json', import.meta.url));
  assert.equal(sha256(prefix), '84ac9ee339abf929a2d50c411b0c69b4cb05699f71fa13ee9ddb17606cd5dabe');
  const manifest = JSON.parse(prefix);
  const files = manifest.phases.at(-1).files;
  for (const row of [...installedRows, ...inspectionRows]) {
    const installed = row.version + '_' + row.name + '.sql';
    assert.equal(row.statements.length, 1);
    const [sql] = row.statements;
    assert.equal(typeof sql, 'string');
    let digest = sha256(sql);
    // This one installed statement omits the app file's final newline.
    if (installed === '20261111161430_active_work_gps_reader_policy.sql') {
      assert.equal(digest, '6bc39e329941413b3487834e2a88f08d5d0cbbca77750983e4da71b5cdf48360');
      digest = sha256(sql + '\n');
    }
    files.push({name: applicationFilenames.get(installed) ?? installed, sha256: digest});
  }
  const manifestSha256 = sha256(JSON.stringify(manifest, null, 2) + '\n');
  assert.equal(manifestSha256, inspectionStages.applicationManifest, 'Restored statements must reproduce the reviewed application manifest');
  return {
    source_replay_manifest_sha256: manifestSha256,
    source_authority_migration_count: manifest.phases.reduce((total, phase) => total + phase.files.length, 0),
  };
}
const nativeHashes = {
  before: ['fa2f76a58fe3fc24f2c07ac4827549656451301347094e043d5b1abe94430f20','f92cb203c31ebb06322984cdcc10ab64cc37719e58e4a0ba1aa4fd2e0ae80ed5'],
  after: ['3e6c7d8d45702340a913bc15a38302e97364f20d68ac2adc81dabe7e914cf39a','a316b8b7a2f8cfca03a599d7448d487a02839a668675fcd0158fa9ee38b2a80b'],
};

export async function readInspectionRestoreInventory(query,phase) {
  assert.ok(Object.hasOwn(nativeHashes,phase));
  const {rows}=await query(`with bound as materialized (
    select i.inventory_id, i.definition_sha256,
       i.definition_sql=pg_get_functiondef(r.oid) and
       i.definition_sha256=public.static_weekly_digest_text(i.definition_sql) as matches
    from public.custodial_release_authority_restore_inventory i
    join (values ('public.custodial_native_alert_message_current(uuid,jsonb,timestamptz)'::regprocedure),
      ('public.mz_prepare_employee_native_push_delivery(uuid,uuid,uuid,bigint,uuid,text,timestamptz)'::regprocedure)) r(oid)
    on i.object_kind='function' and case when position('(' in i.object_identity)>0 then to_regprocedure(i.object_identity) end=r.oid
  ) select count(*)::int inventory_count,
    (select array_agg(definition_sha256 order by definition_sha256 collate "C") from bound) native_hashes,
    (select bool_and(matches is true) from bound) native_exact,
    public.static_weekly_digest_text(string_agg(to_jsonb(i)::text,E'\\n' order by i.restore_order, i.object_kind collate "C", i.object_identity collate "C")
      filter (where b.inventory_id is null)) other_rows_sha256,
    public.static_weekly_digest_text(string_agg((to_jsonb(i)-'definition_sql'-'definition_sha256'-'captured_at')::text,E'\\n' order by i.inventory_id)
      filter (where b.inventory_id is not null)) native_identity_sha256,
    (select count(*)=1 and bool_and(tgenabled='A') from pg_trigger
      where tgrelid='public.custodial_release_authority_restore_inventory'::regclass and tgname='trg_custodial_release_authority_restore_inventory_immutable') registry_guard,
    (select jsonb_agg(jsonb_build_array(evtname,evtenabled,public.static_weekly_digest_text(pg_get_functiondef(evtfoid))) order by evtname)
      from pg_event_trigger where evtname in ('custodial_dr_guard_application_ddl','custodial_dr_install_application_mutation_fences')) as ddl_guards
    from public.custodial_release_authority_restore_inventory i left join bound b using(inventory_id)`);
  assert.equal(rows.length,1);
  const {native_hashes,native_exact,...preserved}=rows[0];
  assert.deepEqual(native_hashes,nativeHashes[phase].toSorted());
  assert.equal(native_exact,true);
  assert.equal(preserved.inventory_count,7820);
  assert.equal(preserved.registry_guard,true);
  assert.deepEqual(preserved.ddl_guards.map(([name,mode])=>[name,mode]),[
    ['custodial_dr_guard_application_ddl','O'],['custodial_dr_install_application_mutation_fences','O']]);
  const hash=/^[0-9a-f]{64}$/;
  for(const value of [preserved.other_rows_sha256,preserved.native_identity_sha256,...preserved.ddl_guards.map(g=>g[2])])assert.match(value,hash);
  return preserved;
}

export function verifyInspectionRollbackCapture(capture) {
  const plan=readInspectionRollbackPlan();
  const {target,inspection_successor:s}=capture;
  assert.equal(target.ledger_count,433);
  assert.equal(target.ledger_head,'20261126010802');
  assert.equal(target.ledger_sha256,inspectionStages.sourceLedger);
  assert.equal(target.catalog.fingerprint,inspectionStages.sourceCatalog);
  assert.equal(stableJsonFileSha256(target.catalog.counts),inspectionStages.sourceCounts);
  assert.equal(s?.scope,'isolated_manager_inspections_rollback');
  assert.equal(s.plan_sha256,plan.plan_sha256);
  assert.equal(s.source_replay_manifest_sha256, inspectionStages.applicationManifest);
  assert.equal(s.source_authority_migration_count, 330);
  assert.equal(s.source_catalog_fingerprint,target.catalog.fingerprint);
  assert.equal(s.source_ledger_sha256,target.ledger_sha256);
  assert.equal(s.ledger_count,plan.expected_target_ledger_count);
  assert.equal(s.ledger_head,plan.expected_target_ledger_head);
  assert.equal(s.ledger_sha256,inspectionStages.targetLedger);
  assert.equal(s.catalog.fingerprint,inspectionStages.targetCatalog);
  assert.deepEqual(Object.keys(s.catalog.counts).sort(),Object.keys(target.catalog.counts).sort());
  const delta={tables:2,columns:28,constraints:16,indexes:6,functions:12,triggers:2,table_grants:16,routine_grants:12};
  for(const key of Object.keys(delta))assert.ok(Object.hasOwn(target.catalog.counts,key));
  for(const [key,count] of Object.entries(target.catalog.counts)){
    assert.ok(Number.isSafeInteger(count)&&count>=0);
    assert.equal(s.catalog.counts[key],count+(delta[key]??0));
  }
  assert.equal(s.inspection_rows,0);
  assert.equal(s.feedback_receipts,0);
  assert.equal(s.registry_and_guards_verified,true);
  assert.equal(s.original_rows_preserved,true);
  assert.equal(s.working_schedule_verified,true);
  assert.equal(s.rollback_to_source_verified,true);
}
