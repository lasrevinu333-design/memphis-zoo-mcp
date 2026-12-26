import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {SCHEMA_CATALOG_NAMES} from './schema-fingerprint-catalog.mjs';
import {readCurrent429Registry} from './current429-forward-readback.mjs';
import {readInspectionRestoreInventory} from './manager-inspection-rollback-readback.mjs';
import {stableJsonFileSha256} from './disaster-recovery-crypto.mjs';
import {assertCurrent438TetonAppend,readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const expected = JSON.parse(readFileSync(new URL('./teton438-pg17-catalog.json', import.meta.url)));
const names = new Set(expected.after.functions.map(row => row.function_name));
const scoped = row => row.schema_name === 'custodial_coverall' && names.has(row.function_name);

// The 437 snapshot includes recovery and all three application namespaces.
// Keep counts separate from the full catalog comparison and fingerprint.
export function catalogCounts(catalog){
  return Object.fromEntries(Object.entries(catalog).map(([name,rows])=>{
    assert.ok(Array.isArray(rows),'Expected catalog row array');
    return [name,rows.length];
  }));
}

export function assertTeton438Counts(before,after){
  const keys=[...SCHEMA_CATALOG_NAMES,'recovery_schema_owners','private_schema_owners'].sort();
  for(const counts of [before,after]){
    assert.ok(counts&&Object.getPrototypeOf(counts)===Object.prototype,'Missing 438 catalog counts');
    assert.deepEqual(Object.keys(counts).sort(),keys,'Incomplete 438 catalog counts');
    assert.ok(keys.every(k=>Number.isSafeInteger(counts[k])&&counts[k]>=0),'Invalid 438 catalog count');
    assert.equal(counts.recovery_schema_owners,1);
    assert.equal(counts.private_schema_owners,3);
    assert.ok(counts.tables>0&&counts.columns>0&&counts.functions>0&&counts.routine_grants>0);
  }
  // Pre-existing grants on reconcile_manual_application_date are preserved.
  // Only grants for the four added routines change the total.
  const delta=Object.fromEntries(['functions','routine_grants'].map(k=>
    [k,expected.after[k].length-expected.before[k].length]));
  for(const k of keys)assert.equal(after[k],before[k]+(delta[k]??0),'Unexpected 438 change in '+k);
}

export function assertTeton438Catalog(before, after) {
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  const owner=r=>r.schema_name==='custodial_leadership_private' && r.function_name==='execute';
  const [entry]=before.functions.filter(owner),[updated]=after.functions.filter(owner);
  assert.equal(before.functions.filter(owner).length,1);
  assert.equal(after.functions.filter(owner).length,1);
  assert.equal(sha(entry.definition),previousRoutine);
  assert.equal(sha(updated.definition),foundationManagerDigest);
  assert.deepEqual({...updated,definition:entry.definition},entry);
  // Normalize only that independently verified body for the original Teton comparison.
  after={...after,functions:after.functions.map(row=>owner(row)?entry:row)};
  for (const key of Object.keys(before)) {
    if (key !== 'functions' && key !== 'routine_grants') {
      assert.deepEqual(after[key], before[key], key);
      continue;
    }
    assert.deepEqual(after[key].filter(row => !scoped(row)), before[key].filter(row => !scoped(row)), key);
    if (key === 'routine_grants') {
      const originalGrant=row=>scoped(row) && row.function_name==='reconcile_manual_application_date';
      const retained=before[key].filter(originalGrant);
      assert.ok(retained.some(row=>row.grantee==='migration_owner' && row.privilege_type==='EXECUTE'));
      assert.deepEqual(after[key].filter(originalGrant),retained);
    }
    for (const [catalog, phase] of [[before,'before'],[after,'after']]) {
      const rows = catalog[key].filter(scoped).map(row => {
        if (key === 'routine_grants') return row;
        const {definition,...metadata} = row;
        return {...metadata, definition_sha256:sha(definition)};
      });
      // A comment on the pre-existing generator belongs to its owner. Preserve
      // its exact value across the change. New helpers must have no comments.
      const original = before.functions.find(r => scoped(r) && r.function_name === 'reconcile_manual_application_date');
      const wanted = expected[phase][key].map(row =>
        key === 'functions' && row.function_name === 'reconcile_manual_application_date' ?
          {...row,comment:original?.comment} : row);
      const newGrant=row=>key!=='routine_grants' || row.function_name!=='reconcile_manual_application_date';
      assert.deepEqual(rows.filter(newGrant),wanted.filter(newGrant),phase+' '+key);
    }
  }
  assert.ok(Object.hasOwn(before,'functions') && Object.hasOwn(before,'routine_grants'));
}

// Compare all originals and the four already-modified 437 registry definitions.
// readInspectionRestoreInventory binds both new native definitions, their native
// pg_get_functiondef, 7,820 rows, the ALWAYS trigger, and both DDL guards.
export async function readTeton438Registry(query) {
  await query('savepoint teton438_registry_rendering');
  await query("select pg_catalog.set_config('search_path','pg_catalog,public,extensions',true)");
  const gps = await readCurrent429Registry(query,'after');
  const census = await readInspectionRestoreInventory(query,'after');
  const {rows:[row]}=await query(`select public.static_weekly_digest_text(
    string_agg(to_jsonb(i)::text,E'\\n' order by i.restore_order,i.object_kind collate "C",i.object_identity collate "C")) as all_sha256
    from public.custodial_release_authority_restore_inventory i`);
  assert.match(row.all_sha256,/^[a-f0-9]{64}$/);
  const {rows:[owner]}=await query(`select
    count(*)::int as total,
    count(*) filter (where i.restore_order=100626)::int as matched,
    public.static_weekly_digest_text(string_agg(to_jsonb(i)::text,E'\\n' order by i.restore_order,i.object_kind collate "C",i.object_identity collate "C")
        filter (where i.restore_order<>100626)) as intact,
    max(public.static_weekly_digest_text((to_jsonb(i)-'definition_sql'-'definition_sha256'-'captured_at')::text))
        filter (where i.restore_order=100626) as identity,
    max(i.definition_sha256) filter (where i.restore_order=100626 and i.object_kind='function'
        and i.object_identity='custodial_leadership_private.execute(text,jsonb)'
        and i.definition_sql=pg_get_functiondef('custodial_leadership_private.execute(text,jsonb)'::regprocedure)
        and i.definition_sha256=public.static_weekly_digest_text(i.definition_sql) and i.captured_at is not null) as authority,
    count(*) filter (where i.restore_order=1000275 and i.object_kind='grant'
        and i.object_identity='custodial_leadership_private.execute(text,jsonb)'
        and i.definition_sha256='52ba82714c3c5526b878370970d40bfeb57ce1fdda7d18ad8490b91e8f1d39cf'
        and i.definition_sql=public.custodial_release_authority_current_grant_definition(i.object_identity)
        and public.static_weekly_digest_text(i.definition_sql)=i.definition_sha256)::int as rights
    from public.custodial_release_authority_restore_inventory i`);
  assert.equal(owner.total,7820);assert.equal(owner.matched,1);assert.equal(owner.rights,1);
  for(const h of [owner.intact,owner.identity,owner.authority])assert.match(h,/^[a-f0-9]{64}$/);
  await query('rollback to savepoint teton438_registry_rendering');
  await query('release savepoint teton438_registry_rendering');
  return {owner,gps,census,all_sha256:row.all_sha256,event_guard_sha256:gps.event_guard_sha256};
}


const previousRoutine='075a72969b50ddded398a13bde16447dae60d2dc293fcf9cf74b467b60c50b13';
export const foundationManagerDigest='a43c513f12ff66cae0b04f1701297101bb6f9e31cef25163355cfc8de0de45d4';
export function assertManagerRegistry(before,after){
  // Verify every registry row. The owner definition and capture timestamp are
  // the only fields updated. Also check both independent original guard reads.
  const exact=({gps,census,owner,all_sha256,...guards},required)=>{
    for(const h of [gps.other_inventory_sha256,census.other_rows_sha256,all_sha256,owner.intact,owner.identity])
      assert.match(h,/^[a-f0-9]{64}$/);
    assert.equal(owner.authority,required);assert.equal(owner.matched,1);assert.equal(owner.total,7820);assert.equal(owner.rights,1);
    const {authority,...unmodified}=owner;
    const {other_inventory_sha256,...g}=gps;
    const {other_rows_sha256,...c}=census;
    return {g,c,unmodified,guards};
  };
  assert.deepEqual(exact(before,previousRoutine),exact(after,foundationManagerDigest));
  assert.notEqual(before.all_sha256,after.all_sha256);
  assert.notEqual(before.gps.other_inventory_sha256,after.gps.other_inventory_sha256);
  assert.notEqual(before.census.other_rows_sha256,after.census.other_rows_sha256);
}

export function checkTeton438Target(before, after) {
  assertCurrent438TetonAppend(before.ledger,after.ledger);
  assertTeton438Catalog(before.catalog,after.catalog);
  assertManagerRegistry(before.registry,after.registry);
  return {original_rows:437, ledger_sha256:stableJsonFileSha256(after.ledger),
    registry_sha256:before.registry.all_sha256, delta_checked:true};
}

// Called by the two existing owning transactions after their distinct caller,
// source, identity and lock proofs. This helper never opens a connection or
// starts, commits, or rolls back a transaction on the caller's behalf.
export async function executeTeton438Plan(query, plan, actor) {
  assert.deepEqual(plan.pending.map(({file,sha256})=>[file,sha256]),[
    ['20261214131300_teton_weekly_and_manager_browser.sql','b2c77ff04067be2f38a15062624276b7cc47dad7118da5315c99e392c9a48343']]);
  assert.ok(actor==='isolated-forward-target-capture' || /^Custodial signed migration workflow [1-9][0-9]*$/.test(actor));
  const canonical=readCurrent437TetonPlan().pending[0];
  assert.deepEqual(plan.pending[0],canonical);
  await query('savepoint before_combined_release');
  const initial=await readTeton438Registry(query);
  assert.equal(initial.owner.authority,previousRoutine);
  const applied=await query(canonical.body+"\nselect statement_timestamp()::text as applied_at");
  assert.ok(Array.isArray(applied));
  const when=applied.at(-1).rows[0].applied_at;
  const stamp=await query("select captured_at=$1::timestamptz as exact from public.custodial_release_authority_restore_inventory where restore_order=100626",[when]);
  assert.deepEqual(stamp.rows,[{exact:true}]);
  assertManagerRegistry(initial,await readTeton438Registry(query));
  await query('release savepoint before_combined_release');
  await query("set local lock_timeout='5s'");
  await query("set local statement_timeout='180s'");
  const result=await query(`insert into supabase_migrations.schema_migrations(version,statements,name,created_by,idempotency_key,rollback)
    values($1,$2::text[],$3,$4,null,null)`,[canonical.version,[canonical.sql],canonical.file.slice(15,-4),actor]);
  assert.equal(result.rowCount,1);
}
