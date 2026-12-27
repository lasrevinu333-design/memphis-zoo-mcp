import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkLedgerCases} from './fixtures/release-ledger-cases.mjs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {chmodSync,mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileSchedulerPackage} from './scheduler-post438-package.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {ledgerMetadataDigest,sourceBindingsDigest} from './backup-ledger-binding-v2.mjs';
import {prepareSchedulerPlan,readSchedulerPlan,compareSchedulerLedger} from './scheduler-post438-plan.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex');
const read=f=>readFileSync(new URL('../'+f,import.meta.url));
const source=compileSchedulerPackage(),packet=JSON.parse(source);
const bytes=prepareSchedulerPlan(source),plan=readSchedulerPlan(bytes);
const prior=JSON.parse(read('release/production-backup-source-extension-v2.ledger437.active.json'));
const [foundation]=readCurrent437TetonPlan().pending;
const row=({version,file,sql})=>({version,name:file.slice(15,-4),statement_sha256:[sha(sql)]});
const binding=entry=>({ledger_version:entry.version,ledger_name:entry.file.slice(15,-4),statement_index:0,
  source_location:'retained_installed',source_file:entry.file,sql_sha256:sha(entry.sql)});
const before=[...prior.ledger,row(foundation)],after=[...before,...plan.pending.map(row)];
test('all 24 prospective files preserve v1 ordering, raw SQL and in-transaction bodies',()=>{
  assert.equal(plan.executionAuthorized,false);
  assert.equal(plan.production_mutation_authorized,false);
  assert.equal(plan.source_ledger_count,438);
  assert.equal(sha(bytes),'234f051460a132691850c8d80740ea8254d959c8d7f5cd5049348d59491be259');
  assert.equal(plan.plan_sha256,'d1f34f3acf6833b890385e6a50604e340e6e5fb78ab0aa908c152ad9bc4f862c');
  assert.equal(plan.expected_target_ledger_sha256,'baf73ca74f202620219bf3f025b87695489210f250249ec4dd01838185ceeff5');
  assert.equal(plan.expected_target_bindings_sha256,'bc2b04975ce9ff81a6858e9da3f21e81946e8c6e52159e75cc18b47568892208');
  assert.equal(plan.expected_target_ledger_count,462);
  assert.equal(plan.expected_target_ledger_head,plan.pending.at(-1).version);
  assert.equal(plan.pending.length,24);
  assert.equal(plan.plan_sha256,sha(JSON.stringify(plan.pending.map(x=>[x.file,x.version,x.sha256]))));
  assert.deepEqual(plan.transaction,packet.transaction);
  assert.equal(plan.sourcePackageSha256,sha(source));
  const numbered=packet.units.filter(u=>u.version).map(u=>u.version);
  assert.equal(numbered.length,5);
  assert.deepEqual(plan.pending.filter(x=>x.sourceVersion).map(x=>x.sourceVersion),numbered);
  assert.equal(plan.pending.filter(x=>!x.sourceVersion).length,19);
  let previous=numbered.at(-1);
  for(const [i,x] of plan.pending.entries()){
    const u=packet.units[i];
    assert.ok(x.version>previous);previous=x.version;
    assert.equal(x.sourceVersion,u.version);assert.equal(x.step,u.step);assert.equal(x.source,u.source);
    assert.equal(x.version,new Date(x.createdUtc).toISOString().replace(/\D/g,'').slice(0,14));
    assert.match(x.file,/^\d{14}_[a-z][a-z0-9_]*\.sql$/);
    assert.equal(x.file.slice(0,14),x.version);
    assert.ok(read(x.source).equals(Buffer.from(x.sql)));
    assert.equal(sha(x.sql),u.rawSha256);assert.equal(x.sha256,u.rawSha256);
    assert.equal(x.body,u.body);assert.deepEqual(x.restore,u.restore);assert.deepEqual(x.saveLocal,u.saveLocal);
  }
});
const earlier=[...prior.source_bindings,binding(foundation)];
const later=[...earlier,...plan.pending.map(binding)];
test('full and partial metadata are distinguished without claiming an installation',()=>{
  assert.equal(plan.source_ledger_sha256,ledgerMetadataDigest(before));
  assert.equal(plan.expected_target_ledger_sha256,ledgerMetadataDigest(after));
  assert.equal(plan.expected_target_bindings_sha256,sourceBindingsDigest([...prior.source_bindings,binding(foundation),...plan.pending.map(binding)]));
  const check=rows=>compareSchedulerLedger(bytes,rows,rows.length===before.length?earlier:later);
  assert.deepEqual(check(before),{match:'FOUNDATION_METADATA',executionAuthorized:false});
  assert.deepEqual(check(after),{match:'TARGET_METADATA',executionAuthorized:false});
  for(let n=1;n<24;n++)assert.throws(()=>check(after.slice(0,438+n)),/Unexpected ledger length/);
  for(const rows of [prior.ledger,[...after,after.at(-1)]])assert.throws(()=>check(rows));
  for(const change of [r=>r.reverse(),r=>r[150].name+='x',r=>r[437].statement_sha256[0]='0'.repeat(64),
    r=>r[438].statement_sha256=[sha(plan.pending[0].body)],r=>r[439].version=plan.pending[1].sourceVersion,
    r=>r[440]=r[441],r=>r[461].name='wrong',r=>r[461].statement_sha256.push('0'.repeat(64))]){
    const rows=structuredClone(after);change(rows);assert.throws(()=>check(rows));
  }
});
test('altered prepared files, unsafe flags and unpinned packages cannot enter the selection',()=>{
  assert.ok(prepareSchedulerPlan(source).equals(bytes));
  assert.throws(()=>prepareSchedulerPlan(source.subarray(0,-1)));
  for(const transform of [p=>p.executionAuthorized=true,p=>p.pending.reverse(),p=>p.pending.pop(),
    p=>p.pending[4].sql+=' ',p=>p.pending[15].version=p.pending[15].sourceVersion,p=>p.pending[0].restore=[],
    p=>p.source_ledger_sha256='0'.repeat(64),p=>p.transaction.ledgerWithinTransaction=false]){
    const p=JSON.parse(bytes);transform(p);
    assert.throws(()=>readSchedulerPlan(Buffer.from(JSON.stringify(p)+'\n')),/plan mismatch/);
  }
});
test('CLI publishes one private plan, refuses overwrite and never prints SQL or accepts apply',t=>{
  const dir=mkdtempSync(join(tmpdir(),'scheduler-plan-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'plan.json'),input=join(dir,'source.json');
  writeFileSync(input,source,{mode:0o600});
  const run=(...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('./scheduler-post438-plan.mjs',import.meta.url)),...args],
    {encoding:'utf8',cwd:dir});
  const first=run('--prepare',input,file);assert.equal(first.status,0,first.stderr);
  assert.equal(statSync(file).mode&0o077,0);assert.ok(readFileSync(file).equals(bytes));
  assert.equal(run('--prepare',input,file).status,1);assert.ok(readFileSync(file).equals(bytes));
  const next=run('--verify',file);assert.equal(next.status,0);assert.equal(next.stdout,first.stdout);
  assert.equal(JSON.parse(next.stdout).sha256,sha(bytes));assert.ok(!next.stdout.includes('CREATE '));
  assert.equal(run('--apply',file).status,1);
  const broad=join(dir,'shared.json');writeFileSync(broad,bytes,{mode:0o644});
  chmodSync(broad,0o644);assert.equal(run('--verify',broad).status,1);
  writeFileSync(file,'invalid');assert.equal(run('--verify',file).status,1);
});
checkLedgerCases('Scheduler',compareSchedulerLedger,{bytes,before,after,earlier,later});
