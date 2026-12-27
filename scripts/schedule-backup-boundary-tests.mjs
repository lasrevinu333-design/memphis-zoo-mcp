import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {projectViewerTarget} from './viewer-plan.mjs';
import {validateBackupLedgerDeclarationV2,bindBackupLedgerV2,ledgerMetadataDigest,sourceBindingsDigest}
  from './backup-ledger-binding-v2.mjs';

const original=JSON.parse(readFileSync(new URL('../release/production-backup-source-extension-v2.ledger437.active.json',import.meta.url)));
assert.equal(original.observed_ledger_count,437);
const {rows,bindings}=projectViewerTarget();
assert.deepEqual(rows.slice(0,437),original.ledger);
assert.deepEqual(bindings.slice(0,207),original.source_bindings);
function projected(count){
  const ledger=rows.slice(0,count),source_bindings=bindings.slice(0,count-230);
  return {...structuredClone(original),activation_status:'candidate',ledger,source_bindings,
    ledger_sha256:ledgerMetadataDigest(ledger),source_bindings_sha256:sourceBindingsDigest(source_bindings),
    observed_catalog_fingerprint:'a'.repeat(64),observed_ledger_count:count,observed_ledger_head:ledger.at(-1).version};
}
for(const count of [438,462]){
  test('review only the exact projected '+count+' history without selecting it for a backup',()=>{
    const candidate=projected(count);
    assert.equal(validateBackupLedgerDeclarationV2(candidate),true);
    assert.equal(candidate.source_bindings.length,count===438?208:232);
    assert.throws(()=>bindBackupLedgerV2({declaration:candidate}),/Candidate declaration is not active/);
    // Even a recalculated aggregate cannot legitimize a substitution.
    for(const edit of [
      d=>d.ledger[1].statement_sha256[0]='0'.repeat(64),
      d=>d.source_bindings.at(-1).source_file='20261220013224_foreign.sql',
      d=>d.source_bindings.pop(),
      d=>d.observed_ledger_head='20261220000000',
      d=>d.ledger.at(-1).statement_sha256.push('b'.repeat(64)),
      d=>{d.source_bindings.at(-1).sql_sha256='c'.repeat(64);d.ledger.at(-1).statement_sha256[0]='c'.repeat(64);},
      d=>d.application_upgrade_claimed=true,d=>d.production_mutation_authorized=true
    ]){
      const changed=structuredClone(candidate);edit(changed);
      changed.ledger_sha256=ledgerMetadataDigest(changed.ledger);
      changed.source_bindings_sha256=sourceBindingsDigest(changed.source_bindings);
      assert.throws(()=>validateBackupLedgerDeclarationV2(changed),String(edit));
    }
  });
}
test('no partial stage or subsequent Manager or Viewer history',()=>{
  for(const count of [439,447,461,463,482,483])
    assert.throws(()=>validateBackupLedgerDeclarationV2(projected(count)),/Unreviewed ledger boundary/);
  assert.equal(validateBackupLedgerDeclarationV2(original),true);
});

import {createHash} from 'node:crypto';
import {prepareScheduleBackupCandidate} from './prepare-schedule-backup-candidate.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {prepareSchedulerPlan} from './scheduler-post438-plan.mjs';
import {compileSchedulerPackage} from './scheduler-post438-package.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');
const plan=prepareSchedulerPlan(compileSchedulerPackage());
const additions=[...readCurrent437TetonPlan().pending,...JSON.parse(plan).pending];
const fixtureFiles=new Map(additions.map(u=>[u.file,Buffer.from(u.sql)]));
for (const count of [438,462]){
 test('candidate '+count+' requires all original files and preserves deployed 437 identity',()=>{
  const preview=projected(count);
  const files=[];
  const readSource=(name,location)=>{
    assert.equal(location,'retained_installed');
    files.push(name);
    return fixtureFiles.get(name)??readFileSync(new URL('../release/installed-source/'+name,import.meta.url));
  };
  const binding={
    schema:count===438?'custodial.teton438-verified-deployment.v1':'custodial.scheduler462-verified-deployment.v1',
    candidate_commit:'a3877cec2ed325291e077ceb9cec07054476e04a',candidate_tree:'a862e4a2ba5ae74b010700b2822ad33f69467bbe',
    plan_sha256:count===438?readCurrent437TetonPlan().plan_sha256:sha(plan),
    run_id:'70000000001',run_attempt:'1',postgres_transaction_id:'34343',
    target_ledger_count:count,target_ledger_head:preview.observed_ledger_head,
    target_catalog_fingerprint:preview.observed_catalog_fingerprint,target_ledger_sha256:sha('test ledger'),
    target_ledger_metadata_sha256:preview.ledger_sha256,verified_readback_sha256:sha('438 readback'),
    ...(count===462?{package_sha256:'2f663ce8b6664e4856d660b8c5082fae717b1d8375b8d5a32fb9f4a1ed058aa4',verified_sha256:sha('462 readback'),publication_verified:false,
       original_transaction_readback:'COMMITTED',production_target_verified:true,application_locks_release_verified:true,
       source_bindings_sha256:preview.source_bindings_sha256,retained_originals:232,retry_safe:false}:{})
  };
  const input={prior:original,binding,retained:{rows:preview.ledger,bindings:preview.source_bindings,readSource},
   observedRawLedgerSha256:binding.target_ledger_sha256,observedCatalog:binding.target_catalog_fingerprint,
   release:{...original.deployed_release,status:'deployed'}};
  const result=prepareScheduleBackupCandidate(input);
  assert.deepEqual(result,preview);
  if(count===462){
    for(const package_sha256 of [undefined,sha('other package')])
      assert.throws(()=>prepareScheduleBackupCandidate({...input,binding:{...binding,package_sha256}}));
  }
  assert.throws(()=>prepareScheduleBackupCandidate({...input,binding:{...binding,candidate_tree:'a'.repeat(40)}}));
  assert.equal(files.length,count===438?208:232);
  assert.equal(new Set(files).size,files.length);
  assert.equal(result.deployed_release.migration_head,'20261130160100');
  assert.equal(result.activation_status,'candidate');
  assert.throws(()=>bindBackupLedgerV2({declaration:result}),/not active/);
  for(const patch of [{observedRawLedgerSha256:sha('other')},{observedCatalog:sha('other')},
      {release:{...input.release,status:'pending'}},{release:{...input.release,migration_head:binding.target_ledger_head}},
      {retained:{...input.retained,rows:preview.ledger.slice(1)}},{retained:{...input.retained,readSource:()=>Buffer.from('changed')}},
      {binding:{...binding,plan_sha256:sha('different plan')}},{binding:{...binding,run_attempt:'2'}},
      {binding:{...binding,candidate_commit:'f'.repeat(40)}}])assert.throws(()=>prepareScheduleBackupCandidate({...input,...patch}));
 });
}
