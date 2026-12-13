#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// This fixture is restricted to an owned, network-none PostgreSQL container.
// Synthetic SQL regression evidence is never reported as physical NFC proof.
const container = String(process.env.BUILD52_RECOVERY_TEST_DOCKER_CONTAINER || '');
const database = String(process.env.BUILD52_RECOVERY_TEST_DATABASE || 'postgres');
assert.match(container, /^mz_schema_rebuild_[a-zA-Z0-9_]+$/);
assert.match(database, /^(postgres|mz_schema_rebuild_[a-zA-Z0-9_]+)$/);
const inspection = JSON.parse(execFileSync('docker', ['inspect', container], { encoding: 'utf8' }))[0];
assert.equal(inspection.HostConfig.NetworkMode, 'none');
assert.equal(Object.keys(inspection.HostConfig.PortBindings || {}).length, 0);
const root = fileURLToPath(new URL('../', import.meta.url));
const q = value => `'${String(value).replaceAll("'", "''")}'`;
function sql(statement) {
  return execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-q', '-At',
    '-v', 'ON_ERROR_STOP=1', '-U', 'supabase_admin', '-d', database], {
    input: statement, encoding: 'utf8', timeout: 90_000, maxBuffer: 16 * 1024 * 1024,
  }).trim().split('\n').at(-1);
}
const secret = `isolated-recovery-closure-${randomUUID()}`;
const manager = '00000000-0000-4000-8000-000000000001';
const device = 'KIOSK_08';
let checks = 0;
function equal(actual, expected, description) { assert.deepEqual(actual, expected, description); checks++; }

assert.equal(inspection.Id,process.env.OWNED_CONTAINER_ID);
assert.equal(inspection.Config.Labels['custodial.audit.owner'],process.env.OWNED_CONTAINER_OWNER);
assert.equal(inspection.HostConfig.ReadonlyRootfs,true);
assert.equal(database,'postgres');
const closureSql = readFileSync(new URL('../supabase/migrations/20260929125440_custodial_recovery_inventory_closure.sql', import.meta.url),'utf8');
const closurePreflight = closureSql.match(/do \$preflight\$[\s\S]*?end \$preflight\$;/)?.[0];
assert.ok(closurePreflight,'exact closure preflight is extractable for privileged drift challenges');
const closureCapture = closureSql.match(/do \$capture\$[\s\S]*?end \$capture\$;/)?.[0];
assert.ok(closureCapture,'exact closure capture is extractable for existing-row integrity challenges');
const capturedFenceIdentity = 'public.custodial_activation_legacy_lineage_bindings.custodial_disaster_restore_mutation_fence';
const capturedFenceSql = sql(`select definition_sql from public.custodial_release_authority_restore_inventory
  where object_kind='trigger' and object_identity=${q(capturedFenceIdentity)}`);
const capturedFenceHash = sql(`select definition_sha256 from public.custodial_release_authority_restore_inventory
  where object_kind='trigger' and object_identity=${q(capturedFenceIdentity)}`);
equal(sql(`select encode(extensions.digest(convert_to(definition_sql,'UTF8'),'sha256'),'hex')
  from public.custodial_release_authority_restore_inventory
  where object_kind='trigger' and object_identity=${q(capturedFenceIdentity)}`),
  capturedFenceHash,'existing activation fence replay SQL directly hashes to its pinned digest');
function challengeExistingFence(setClause, expectedFailure) {
  assert.throws(() => sql(`begin;
    set local search_path=pg_catalog,public,extensions;
    alter table public.custodial_release_authority_restore_inventory
      disable trigger trg_custodial_release_authority_restore_inventory_immutable;
    update public.custodial_release_authority_restore_inventory set ${setClause}
      where object_kind='trigger' and object_identity=${q(capturedFenceIdentity)};
    ${closureCapture}
    rollback;`), expectedFailure,
  'the real migration capture must refuse a changed existing activation fence row');
  checks++;
}
challengeExistingFence(`definition_sql='select 1;'`, /refusing changed captured activation\/provider restore fence/);
challengeExistingFence(`definition_sha256='${'0'.repeat(64)}'`, /refusing changed captured activation\/provider restore fence/);
equal(sql(`select definition_sql from public.custodial_release_authority_restore_inventory
  where object_kind='trigger' and object_identity=${q(capturedFenceIdentity)}`),
  capturedFenceSql,'failed existing-row challenges roll back without changing replay SQL');
for (const [routine,returnType,body] of [
  ['acquire_application_mutation_fence','bigint','return 0;'],
  ['guard_application_mutation','trigger','return null;'],
  ['install_application_mutation_fences','void','return;'],
]) {
  assert.throws(() => sql(`begin;
    create or replace function custodial_dr.${routine}() returns ${returnType}
      language plpgsql security definer set search_path=pg_catalog,custodial_dr
      as $changed$ begin ${body} end $changed$;
    ${closurePreflight}
    rollback;`), /disaster fence privileged predecessor changed/,
    `${routine} drift must fail in the real closure preflight`);
  checks++;
}
for (const routine of ['install_application_mutation_fences','install_application_mutation_fences_after_ddl']) {
  for (const role of ['custodial_application_reader','mz_recovery_acl_probe']) {
    assert.throws(() => sql(`begin;
      do $probe$ begin if not exists(select 1 from pg_roles where rolname='mz_recovery_acl_probe')
        then create role mz_recovery_acl_probe noinherit;end if;end $probe$;
      grant execute on function custodial_dr.${routine}() to ${role};
      ${closurePreflight}
      rollback;`), /disaster fence routine ACL changed/,
      `${routine} must reject unlisted ${role} direct EXECUTE before the installer`);
    checks++;
  }
}

assert.equal(checks,11);
console.log(JSON.stringify({marker:'HISTORICAL_180_RECOVERY_FENCE_PASS',checks}));
