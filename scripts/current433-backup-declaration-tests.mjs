import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {prepareCurrent433BackupDeclaration,prepareCurrent437BackupDeclaration} from './current433-backup-declaration.mjs';
import {validateBackupLedgerDeclarationV2} from './backup-ledger-binding-v2.mjs';
const prior=JSON.parse(readFileSync(new URL('../release/production-backup-source-extension-v2.ledger429.active.json',import.meta.url)));
const readSource=file=>readFileSync(new URL('../release/installed-source/'+file,import.meta.url));
const binding={schema:'custodial.current429-verified-deployment.v1',
  plan_sha256:'e4c75bc238aaf08c64ac6205bfd2c7910d99e59608b532a1e98e698e0e76ecde',
  target_ledger_count:433,target_ledger_head:'20261126010802',run_id:'123456',run_attempt:'1',
  target_catalog_fingerprint:'b'.repeat(64),target_ledger_sha256:'a'.repeat(64),
  target_ledger_metadata_sha256:'365ec0ae3dbc2225debe5f8f6858cb6bc1e69f792a08aa8a2a61fe76ff4c98ea'};
const recordedRelease={...prior.deployed_release,backend_commit:'a'.repeat(40),frontend_commit:'b'.repeat(40),
  migration_head:binding.target_ledger_head,status:'deployed',details_json:{
    current429_plan_sha256:binding.plan_sha256,current429_apply_run_id:binding.run_id,production_ledger_sha256:binding.target_ledger_sha256,
    observed_production_schema_fingerprint:binding.target_catalog_fingerprint,static_render_commit:'c'.repeat(40),
    recovery_service_identity:{backend:{service_id:'srv-application',deployment_id:'dep-application',deployment_commit:'a'.repeat(40)},
      static_weekly_control_plane:{service_id:'srv-scheduler',deployment_id:'dep-scheduler',deployment_commit:'c'.repeat(40)}}}};

test('preserve the exact 429 archive declaration and add only the four verified retained sources',()=>{
  assert.ok(validateBackupLedgerDeclarationV2(prior));
  const declaration=prepareCurrent433BackupDeclaration({prior,binding,recordedRelease,readSource});
  assert.equal(declaration.observed_ledger_count,433);
  assert.deepEqual(declaration.ledger.slice(0,429),prior.ledger);
  assert.deepEqual(declaration.source_bindings.slice(0,199),prior.source_bindings);
  assert.equal(declaration.ledger_sha256,binding.target_ledger_metadata_sha256);
  assert.equal(declaration.deployed_release.migration_head,binding.target_ledger_head);
  assert.ok(validateBackupLedgerDeclarationV2(declaration));
});
test('refuse before the split occurrence and after same-count ledger, source or runtime identity drift',()=>{
  for(const options of [
    {recordedRelease:{...prior.deployed_release,status:'deployed'}},
    {binding:{...binding,target_ledger_metadata_sha256:'0'.repeat(64)}},
    {recordedRelease:{...recordedRelease,backend_commit:'d'.repeat(40)}},
    {recordedRelease:{...recordedRelease,details_json:{...recordedRelease.details_json,current429_apply_run_id:'999'}}},
    {readSource:file=>Buffer.concat([readSource(file),Buffer.from(' ')])},
  ]) assert.throws(()=>prepareCurrent433BackupDeclaration({prior,binding,recordedRelease,readSource,...options}));
});

test('437 retains the reviewed SQL and requires the recorded release and matching runtime',()=>{
  const target={...binding,plan_sha256:'7608a0e85ec69508b5ae63477428eba875c88a96d58760a3b67d0f898e5d608a',
    target_ledger_count:437,target_ledger_head:'20261130160100',
    target_ledger_metadata_sha256:'3511f022c90c4fc606163b7c271c008b7c2467c5f9fb121fd4a0a4006f7fa305'};
  const deployed={...recordedRelease,migration_head:target.target_ledger_head,
    details_json:{...recordedRelease.details_json,current429_plan_sha256:target.plan_sha256}};
  const runtimeContract=readFileSync(new URL('../release/disaster-recovery-runtime-contract-437.json',import.meta.url));
  const args={prior,binding:target,recordedRelease:deployed,readSource,runtimeContract};
  const next=prepareCurrent437BackupDeclaration(args);
  assert.deepEqual(next.ledger.slice(0,429),prior.ledger);
  assert.deepEqual(next.source_bindings.slice(0,prior.source_bindings.length),prior.source_bindings);
  assert.equal(next.source_bindings.length,207);
  assert.equal(next.source_bindings_sha256,'a393de3eda45c31863a3255ac8e2d142d279028b4c0cb5acc17b0b2485ab8f36');
  assert.ok(validateBackupLedgerDeclarationV2(next));
  for(const overrides of [{runtimeContract:Buffer.from('wrong contract')},{binding},
    {binding:{...target,target_ledger_metadata_sha256:'0'.repeat(64)}},{recordedRelease},
    {readSource:name=>name.startsWith('20261130')?Buffer.from('wrong source'):readSource(name)}]){
    assert.throws(()=>prepareCurrent437BackupDeclaration({...args,...overrides}));
  }
});
