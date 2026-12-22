import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const pkg=JSON.parse(read('package.json'));
const workflow=read('.github/workflows/backup-source-contracts.yml');
const commands={
 'test:backup-binding':'node --test scripts/backup-release-schema-binding-tests.mjs scripts/backup-ledger-binding-v2-tests.mjs',
 'test:backup-source-preflight':'node --test scripts/production-backup-source-preflight-tests.mjs',
 'test:backup-pg-dump-retry':'node --test scripts/production-backup-pg-dump-retry-tests.mjs',
 'test:backup-private-namespaces':'node scripts/backup-private-namespace-compatibility-tests.mjs',
 'test:backup-leadership-guard':'node scripts/leadership-restore-generation-tests.mjs',
 'test:backup-encrypted-readback':'python3 scripts/test-encrypted-backup-readback.py',
 'test:backup-ci-wiring':'node --test scripts/backup-contract-ci-wiring-tests.mjs',
};
test('aggregate requires all seven offline suites with no failure masking',()=>{
 for(const [name,command]of Object.entries(commands))assert.equal(pkg.scripts[name],command);
 assert.equal(pkg.scripts['test:backup-source-contracts'],['test:backup-ci-wiring',...Object.keys(commands).filter(k=>k!=='test:backup-ci-wiring')].map(k=>'npm run --silent '+k).join(' && '));
});
test('the readback fixture leaves a clean source tree for schedule verification',()=>{
 const dir=mkdtempSync(join(tmpdir(),'backup-import-'));
 try{
  const files=['test-encrypted-backup-readback.py','verify-encrypted-backup-readback.py'];
  for(const file of files)writeFileSync(join(dir,file),read('scripts/'+file));
  // Load the fixture as a module. Use normal cache behavior even when the
  // enclosing test process has PYTHONDONTWRITEBYTECODE or PYTHONPYCACHEPREFIX.
  execFileSync('python3',['-I','-c','import runpy,sys;runpy.run_path(sys.argv[1])',files[0]],{cwd:dir});
  assert.deepEqual(readdirSync(dir).sort(),files);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
const scheduleChecks=[
 'scheduler-post438-source','scheduler-post438-package','scheduler-post438-plan','scheduler-post438-transaction',
 'regular-week-review-inventory','regular-week-fence','regular-week-preservation',
 'regular-week-recovery-review','regular-week-plan','viewer-plan'
];
const scheduleCommand=['node --test --test-concurrency=2',...scheduleChecks.map(n=>'scripts/'+n+'-tests.mjs')]
 .join(' \\\n            ');
test('source workflow runs on PR and main pushes covering every contract dependency',()=>{
 assert.match(workflow,/on:\n  pull_request:\n    paths:/);assert.match(workflow,/  push:\n    branches: \[main\]\n    paths:/);
 const paths=['scripts/**','release/**','supabase/**','proposals/**','docs/regular-week-review.md','package*.json','.github/workflows/**'];
 const sections=[...workflow.matchAll(/^    paths:\n((?:      - '[^'\n]+'\n)+)/gm)];
 assert.equal(sections.length,2);
 for(const [,section] of sections)assert.deepEqual(section.trimEnd().split('\n'),paths.map(p=>"      - '"+p+"'"));
 assert.ok(workflow.endsWith('        run: |\n          '+scheduleCommand+'\n'));
 assert.match(workflow,/run: npm run test:backup-source-contracts\n/);assert.match(workflow,/run: npm run test:ci-workflows\n/);
});
test('offline job has no production credentials, database, dispatch, deploy, or artifact access',()=>{
 assert.match(workflow,/permissions:\n  contents: read\n/);assert.match(workflow,/persist-credentials: false/);
 assert.doesNotMatch(workflow,/secrets\.|vars\.|pull_request_target|workflow_dispatch|workflow_call|environment:|continue-on-error|actions: (read|write)|contents: write|id-token:|upload-artifact|download-artifact|backup:production|restore:|DATABASE_URL|SUPABASE|\bgh\s|\bdocker\s/);
 const runs=[...workflow.matchAll(/^        run: (.+)$/gm)].map(x=>x[1]);
 assert.deepEqual(runs,['npm ci --ignore-scripts --no-audit --no-fund','python3 --version && openssl version','npm run test:backup-source-contracts','npm run test:ci-workflows','|']);
 assert.match(workflow,/timeout-minutes: 10/);
});
test('source selects only reviewed active v2 and preserves inactive candidate and historical v1',()=>{
 assert.equal(JSON.parse(read('release/production-backup-source-extension-v2.candidate.json')).activation_status,'candidate');
 assert.equal(JSON.parse(read('release/production-backup-source-extension.json')).schema,'custodial.backup-schema-extension-declaration.v1');
 assert.doesNotMatch(read('scripts/production-backup.mjs'),/production-backup-source-extension-v2\.candidate\.json/);
 assert.match(read('scripts/production-backup.mjs'),/production-backup-source-extension-v2\.active\.json/);
 const active=JSON.parse(read('release/production-backup-source-extension-v2.active.json'));
 assert.equal(active.activation_status,'active');
 const prior429=JSON.parse(read('release/production-backup-source-extension-v2.ledger429.active.json'));
 assert.equal(prior429.observed_catalog_fingerprint,'52104aa4ab0ada870ac17d6ad7d3bc014a374873c7ca0c54e179e01b632e0f3d');
 assert.equal(prior429.observed_ledger_count,429);assert.equal(prior429.observed_ledger_head,'20261122145828');
 if(active.observed_ledger_count===429)assert.deepEqual(active,prior429);
 else{
  assert.ok([433,437].includes(active.observed_ledger_count));
  assert.equal(active.observed_ledger_head,active.observed_ledger_count===433?'20261126010802':'20261130160100');
  if(active.observed_ledger_count===437)assert.equal(read('release/disaster-recovery-runtime-contract.json'),read('release/disaster-recovery-runtime-contract-437.json'));
  assert.deepEqual(active.ledger.slice(0,429),prior429.ledger);
  assert.equal(active.deployed_release.migration_head,active.observed_ledger_head);
 }
 const previous428=JSON.parse(read('release/production-backup-source-extension-v2.native428.active.json'));assert.equal(previous428.observed_ledger_count,428);
 const previous426=JSON.parse(read('release/production-backup-source-extension-v2.basecamp426.active.json'));assert.equal(previous426.observed_ledger_count,426);assert.equal(previous426.observed_catalog_fingerprint,'1569d0087224a6fe4f26e9763fdd7a8587d8c8a0ac76a74ac17c09a638c6fdc8');
 const previous425=JSON.parse(read('release/production-backup-source-extension-v2.messenger425.active.json'));assert.equal(previous425.observed_ledger_count,425);assert.equal(previous425.observed_catalog_fingerprint,'819f49a7c344f973e409513355bd76156dd16379ff7dcf9f7b6a71d432febe0f');
 const previous424=JSON.parse(read('release/production-backup-source-extension-v2.v80-424.active.json'));assert.equal(previous424.observed_ledger_count,424);assert.equal(previous424.observed_catalog_fingerprint,'5a423172d0911422cff099200ba600e0fcd5d806e836745208d368afc61fa8af');
 const previous420=JSON.parse(read('release/production-backup-source-extension-v2.events420.active.json'));assert.equal(previous420.observed_ledger_count,420);assert.equal(previous420.observed_catalog_fingerprint,'afb1cd060e0f5a67833c5f15730010acadc6f737899ef955f6b0d2c8b6bedea5');
 const previous=JSON.parse(read('release/production-backup-source-extension-v2.ledger419.active.json'));
 assert.equal(previous.observed_ledger_count,419);assert.equal(previous.observed_catalog_fingerprint,'53cb0b65c062a0e1334ef19cc669f0a0731168b38c37830245b3dea4585316fc');
});
test('published offline tests do not depend on private evidence or live captures',()=>{
 assert.doesNotMatch(workflow,/evidence\//);
 for(const file of ['scripts/backup-ledger-binding-v2-tests.mjs','scripts/production-backup-source-preflight-tests.mjs'])
  assert.doesNotMatch(read(file),/\.\.\/evidence\/|\/mnt\/ai_models\/|live-expanded-catalog|live-source-2026/);
 const provenance=JSON.parse(read('release/backup-installed-source-provenance.json'));assert.equal(provenance.statement_source_bindings.length,189);
});

test('native retry qualification is explicit opt-in and never part of offline aggregate',()=>{
 assert.equal(pkg.scripts['test:backup-pg-dump-retry:native'],'RUN_SYNTHETIC_BACKUP_RETRY_NATIVE=1 node scripts/production-backup-pg-dump-retry-native-tests.mjs');
 assert.doesNotMatch(pkg.scripts['test:backup-source-contracts'],/:native|RUN_SYNTHETIC_BACKUP_RETRY_NATIVE/);
 assert.match(read('scripts/production-backup-pg-dump-retry-native-tests.mjs'),/assert.equal\(process.env.RUN_SYNTHETIC_BACKUP_RETRY_NATIVE, '1'/);
});
