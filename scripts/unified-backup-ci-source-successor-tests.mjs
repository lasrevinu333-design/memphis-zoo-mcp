import {beforeOrdinaryCatalogDiagnostic} from './fixtures/before-ordinary-catalog-diagnostic.mjs';
import {beforeContextCleanupBackup,withRehearsalContext} from './fixtures/rehearsal-shell-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {beforeOwnedFixturePermissions,beforeArchiveReader,restoreUnifiedBackupPackage,restoreUnifiedBackupWorkflow,restoreUnifiedQualifiedSource,verifyUnifiedBackupCiInputs} from './fixtures/unified-backup-ci-source-successor.mjs';
const root=new URL('../',import.meta.url),sha=value=>createHash('sha256').update(value).digest('hex');
const document=JSON.parse(readFileSync(new URL('scripts/fixtures/unified-backup-ci-source-successor.json',root)));
for(const row of document.qualified_sources)test('complete original owned fixture entry survives its exact source successor: '+row.path,()=>{
 const source=readFileSync(new URL(row.path,root),'utf8');
 if(row.path==='scripts/current-owned-sql-ci-entry.py'){
  assert.equal(sha(source),'7d5289349cdae61a1dcf3fc060ad248408545533b7067a8282a703abce853763');
  assert.equal(sha(beforeOwnedFixturePermissions(row.path,source)),'49c613dea7f3e4f74be796a50dbde9043bda6ca24e86ebf01c2895e14b46080a');
  assert.doesNotMatch(source,/os\.umask\(/);
  for(const change of ['relay.chmod(0o755)','umask=0o022','assert T.stat().st_mode & 0o777 == 0o700',"'database startup'"]){
   const mutant=source.replace(change,'');
   assert.notEqual(mutant,source);
   assert.equal(restoreUnifiedQualifiedSource(row.path,mutant),mutant);
  }
 }
 assert.equal(sha(beforeArchiveReader(row.path,source)),row.current_sha256);
 assert.equal(sha(restoreUnifiedQualifiedSource(row.path,source)),row.prior_sha256);
 for(const mutant of [source+'\n',source.replace(/./,'!')]){
  assert.notEqual(mutant,source);assert.equal(restoreUnifiedQualifiedSource(row.path,mutant),mutant);assert.notEqual(sha(mutant),row.prior_sha256);
 }
});
test('integrated package adds exactly nine backup verification commands and preserves every previous dependency and command',()=>{
 const bytes=readFileSync(new URL('package.json',root));
 assert.equal(sha(restoreUnifiedBackupPackage(bytes)),document.package.prior_sha256);
 const changed=JSON.parse(bytes);changed.scripts.start='true';const mutant=Buffer.from(JSON.stringify(changed,null,2)+'\n');
 assert.equal(restoreUnifiedBackupPackage(mutant),mutant);assert.notEqual(sha(mutant),document.package.prior_sha256);
 assert.equal(Object.keys(document.package.added_scripts).length,9);
});
for(const row of document.workflows)test('complete genuine workflow predecessor survives exact integration: '+row.name,()=>{
 const source=readFileSync(new URL('.github/workflows/'+row.name,root),'utf8');
 assert.equal(sha(restoreUnifiedBackupWorkflow(source,row.name)),row.prior_sha256);
 for(const mutant of [source+'\n',source.replace('npm ci --ignore-scripts','npm ci --ignore-scripts || true')]){
  assert.notEqual(mutant,source);assert.equal(restoreUnifiedBackupWorkflow(mutant,row.name),mutant);assert.notEqual(sha(mutant),row.prior_sha256);
 }
});
test('current rehearsal retains authenticated dependency probe and original private cleanup ownership',()=>{
 const source=withRehearsalContext(readFileSync(new URL('.github/workflows/production-backup-migration-rehearsal.yml',root),'utf8'));
 assert.ok(source.includes('"$auth_dir/dependency-manager-authorization.header"'));
 const start=source.indexOf('          cleanup() {'),stop=source.indexOf('          trap cleanup EXIT',start);assert.ok(start>0&&stop>start);
 const cleanup=source.slice(start,stop),early='if test "${private_route_active:-false}" = true; then\n              trap - EXIT\n              exit "$status"\n            fi';
 assert.equal(cleanup.split(early).length,2);assert.ok(cleanup.indexOf(early)<cleanup.indexOf('for owned_pid'));
 assert.ok(cleanup.includes('rm -rf -- "$auth_dir"'));
 for(const mutant of [source.replace(early,''),source.replace('"$auth_dir/dependency-manager-authorization.header"','')])
  assert.equal(restoreUnifiedBackupWorkflow(mutant,'production-backup-migration-rehearsal.yml'),mutant);
 assert.equal(verifyUnifiedBackupCiInputs(root).release_admission,false);
});

test('the hosted rehearsal sources the reviewed shell in the same execution context', () => {
  const name = 'production-backup-migration-rehearsal.yml';
  const actual = readFileSync(new URL('.github/workflows/' + name, root), 'utf8');
  const line = '          source scripts/prepare-backup-rehearsal-context.sh';
  assert.equal(actual.split(line).length, 2);
  assert.equal(sha(withRehearsalContext(actual)), 'ff7fe72eb74ae25cf1c113cdeb740715523046e02a1aaa0d375ef77cbba168c9');
  const predecessor=beforeOrdinaryCatalogDiagnostic('.github/workflows/'+name, actual);
  assert.equal(sha(withRehearsalContext(predecessor)), 'bbb4e0eedfc622c50ebe7251313a89f47e1052776d00b9ab7d1e2f47201674f3');
  const changed = actual.replace(line, '          bash scripts/prepare-backup-rehearsal-context.sh');
  assert.equal(withRehearsalContext(changed), changed);
  const reviewed = document.workflows.find(row => row.name === name);
  const expanded = withRehearsalContext(actual);
  assert.equal(sha(restoreUnifiedBackupWorkflow(expanded, name)), reviewed.prior_sha256);
  const changedCleanup = expanded.replace('trap cleanup EXIT', 'trap - EXIT');
  assert.notEqual(changedCleanup, expanded);
  assert.equal(restoreUnifiedBackupWorkflow(changedCleanup, name), changedCleanup);
  assert.notEqual(sha(restoreUnifiedBackupWorkflow(changed, name)), reviewed.prior_sha256);
});

test('the fresh backup projection accepts only complete reviewed file pairs', () => {
  const workflow=readFileSync(new URL('.github/workflows/production-backup-migration-rehearsal.yml',root),'utf8');
  const shell=readFileSync(new URL('scripts/prepare-backup-rehearsal-context.sh',root),'utf8');
  const runner=readFileSync(new URL('scripts/run-official-local-storage-rehearsal.mjs',root),'utf8');
  const expanded=withRehearsalContext(workflow);
  for (const [source,expected] of [
    [workflow,'8a5b5c2a7181a68e9f68c3f3c41e8166f71645f5be9c6da1762cb51789bb7c84'],
    [shell,'e549dcc1117a65a9eb99369fd7ffb726aac9ae5f3449920214a5b0db53d97595'],
    [expanded,'0fdc8690ae4ee822230aae5aa5389d3adcdae2ac50986787eb447f2c042097f6'],
    [runner,'056d5577f49af25e04061a2b3e577398200ab36763ac9e542058ce8bde4bb2b3'],
  ]) {
    const previous=beforeContextCleanupBackup(source);
    assert.equal(sha(previous),expected);
    assert.equal(beforeContextCleanupBackup(previous),previous);
    for (const unrelated of [source+'\n',source.slice(1)])
      assert.equal(beforeContextCleanupBackup(unrelated),unrelated);
  }
  assert.equal(withRehearsalContext(beforeContextCleanupBackup(workflow)),beforeContextCleanupBackup(expanded));
});

test('both current jobs pin the fixed-week test package and every reviewed file',()=>{
 const pkg=JSON.parse(readFileSync(new URL('package.json',root)));
 assert.equal(pkg.scripts['test:schedule-fixed-week-route'],'node scripts/schedule-fixed-week-route-tests.mjs');
 assert.ok(!Object.hasOwn(pkg.scripts,'test:restroom-rebalance-route'));
 for(const name of ['foundation-security-gate.yml','custodial-production-repair.yml']){
  const source=readFileSync(new URL('.github/workflows/'+name,root),'utf8');
  const rows=[...source.matchAll(/^          ([a-f0-9]{64})  (\S+)$/gm)];
  assert.equal(rows.length,7);
  assert.equal(rows[0][2],'package.json');
  for(const [,digest,path] of rows)assert.equal(sha(readFileSync(new URL(path,root))),digest,path);
  const mutant=source.replace(rows[0][1],'0'.repeat(64));
  assert.equal(restoreUnifiedBackupWorkflow(mutant,name),mutant);
 }
});
