import {requireReaderInput} from './fixtures/reader-inputs.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const get=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const foundation='foundation-security-gate.yml',teton='production-backup-teton438-rehearsal.yml';
const repo='lasrevinu333-design/memphis-zoo-mcp',ref='refs/heads/codex/custodial-429-rehearsal-preparation';
const workflow=file=>get('.github/workflows/'+file);
test('use a separate run-specific label per phase and leave the earlier job intact',()=>{
 const lines=workflow(foundation).split('\n').filter(line=>line.startsWith('    runs-on: '));
 assert.equal(lines.length,2);
 for(const [i,job] of ['validate','remaining_contracts'].entries()){
  assert.ok(lines[i].includes("github.ref == '"+ref+"' && format('custodial-438-"+job+"-{0}', github.run_id)"));
  assert.ok(lines[i].includes("github.ref == 'refs/heads/codex/mod-full-name-20261114' && 'custodial-foundation-isolated'"));
  assert.ok(lines[i].includes("github.repository_id == '1211694350' && github.actor_id == '274282025' && github.triggering_actor == github.actor && github.run_attempt == '1'"));
 }
 assert.ok(workflow(teton).includes("inputs.use_secondary_drive_vm && format('custodial-438-rehearse-{0}', github.run_id)"));
 assert.ok(!workflow(teton).includes('custodial-foundation-isolated'));
});
test('secondary scratch checks bind the exact job, attempt and run to the selected runner',()=>{
 const control={PATH:process.env.PATH,GITHUB_ACTIONS:'true',RUNNER_ENVIRONMENT:'self-hosted',GITHUB_RUN_ID:'1276',GITHUB_RUN_ATTEMPT:'1',
  GITHUB_JOB:'rehearse',GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:'1211694350',GITHUB_REF:ref,
  GITHUB_ACTOR:'lasrevinu333-design',GITHUB_TRIGGERING_ACTOR:'lasrevinu333-design',GITHUB_ACTOR_ID:'274282025',
  GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_WORKFLOW_REF:repo+'/.github/workflows/'+teton+'@'+ref,RUNNER_NAME:'custodial-438-rehearse-1276'};
 const check=delta=>spawnSync('/bin/bash',['-eu','-c','source scripts/current429-vm-scratch.sh; require_current429_runner_identity'],{env:{...control,...delta}}).status;
 assert.equal(check({}),0);
 for(const field of Object.keys(control).filter(k=>k!=='PATH'))assert.equal(check({[field]:'invalid'}),1,field);
 for(const name of ['custodial-foundation-zorin','custodial-438-validate-1276','custodial-438-rehearse-1277'])assert.equal(check({RUNNER_NAME:name}),1);
 assert.equal(check({GITHUB_RUN_ATTEMPT:'2'}),1);
 const earlier=repo+'/.github/workflows/production-backup-migration-rehearsal.yml@'+ref;
 assert.equal(check({GITHUB_WORKFLOW_REF:earlier}),1);
 assert.equal(check({GITHUB_WORKFLOW_REF:earlier,RUNNER_NAME:'custodial-foundation-zorin'}),0);
});
test('historical comparison accepts only the exact reviewed successor and refuses crossed roles',async()=>{
 const {beforeDedicatedRoute}=await import('./fixtures/isolated-custodial-route.mjs');
 for(const [path,expected] of [
  ['.github/workflows/'+foundation,'602ec49ba7145ce4d88ecdab613b0da816897ed9ed896ce6dd0a0749b278932d'],
  ['.github/workflows/'+teton,'fbf8b09fa4bbebc912d130062d89734daa8ff80eff910ddb96bc08de5444aa4c'],
  ['scripts/run-sealed-canonical304-fixture.mjs','f482e41c54934b3f02b5111bc204ad0f8dbeee960b146942b98c6e9904bcbd92'],
  ['scripts/run-teton438-rehearsal.mjs','f2311c0620d1add46e8db8ac3184637a596fbf61d9480766df16a56bca76a4a4'],
  ['scripts/current429-vm-scratch.sh','8691c827ae8fd20b97a1ac5c5c0fa11c4c0a569772421b78843ecf2aabb61b0b']]){
   const source=path==='.github/workflows/'+foundation ? requireReaderInput(path,get(path)) : get(path);
   const prior=beforeDedicatedRoute(path,source);
   assert.notEqual(prior,source);
   assert.equal(createHash('sha256').update(prior).digest('hex'),expected);
   assert.equal(beforeDedicatedRoute(path+'.other',source),source);
   for(const edit of [source+'\n',source.replace('custodial-438-','custodial-unreviewed-')]){
    assert.notEqual(edit,source);assert.equal(beforeDedicatedRoute(path,edit),edit);
   }
 }
});
