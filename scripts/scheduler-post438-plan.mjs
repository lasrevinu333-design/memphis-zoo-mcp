// Offline proposal, never an operator. The 437 -> 438 foundation remains
// independent. Neither Supabase's migration directory nor backup admission
// is changed by this file. Never combine the five old IDs with this plan.
import assert from 'node:assert/strict';
import {compareReleaseLedger} from './release-ledger-comparison.mjs';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,linkSync,mkdtempSync,openSync,readFileSync,
  readdirSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileSchedulerPackage,verifySchedulerPackage} from './scheduler-post438-package.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {ledgerMetadataDigest,sourceBindingsDigest,validateBackupLedgerDeclarationV2} from './backup-ledger-binding-v2.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex');
const allocationDigest='f56c1dd2f2c3428b349d807cc8b74b01e8c3928197088eac7e8e03edb569c4df';
const maxBytes=5*1024*1024;
function readFile(file,privateFile=false){
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const s=fstatSync(fd);
    assert.ok(s.isFile()&&s.nlink===1&&s.size>0&&s.size<=maxBytes,'Expected bounded regular file');
    if(privateFile)assert.equal(s.mode&0o077,0,'Expected private package');
    const bytes=readFileSync(fd);
    assert.equal(bytes.length,s.size,'Read length changed');
    return bytes;
  }finally{closeSync(fd);}
}
const releaseFile=file=>readFile(new URL('../release/'+file,import.meta.url));
const metadata=x=>({version:x.version,name:x.file.slice(15,-4),statement_sha256:[x.sha256]});
// These are projected backup identities only. There is no installed-source
// write. Real retention must bind the exact original bytes after acceptance.
const projectedBinding=x=>({ledger_version:x.version,ledger_name:x.file.slice(15,-4),statement_index:0,
  source_location:'retained_installed',source_file:x.file,sql_sha256:x.sha256});

export function prepareSchedulerPlan(sourceBytes){
  return schedulerTarget(sourceBytes).bytes;
}
function schedulerTarget(sourceBytes){
  const receipt=verifySchedulerPackage(sourceBytes);
  const packet=JSON.parse(sourceBytes);
  const manifest=releaseFile('scheduler-post438-prospective-versions.json');
  assert.equal(sha(manifest),allocationDigest,'Unreviewed candidate version list');
  const allocation=JSON.parse(manifest);
  assert.equal(allocation.schema,'custodial.scheduler.post438.prospective-versions.v1');
  assert.equal(allocation.executionAuthorized,false);
  assert.equal(allocation.sourcePackageSha256,receipt.sha256);
  assert.equal(allocation.entries.length,24);
  assert.equal(receipt.steps,24);
  const [foundation]=readCurrent437TetonPlan().pending;
  const prior=JSON.parse(releaseFile('production-backup-source-extension-v2.ledger437.active.json'));
  validateBackupLedgerDeclarationV2(prior);
  assert.equal(prior.activation_status,'active');
  const rows=[...prior.ledger,metadata(foundation)];
  const bindings=[...prior.source_bindings,projectedBinding(foundation)];
  assert.equal(rows.length,438);
  assert.equal(ledgerMetadataDigest(rows),receipt.ledgerPlan.projected438);
  assert.equal(sourceBindingsDigest(bindings),receipt.ledgerPlan.bindingIfRetained);
  const numbered=receipt.ledgerPlan.numbered;
  assert.deepEqual(numbered.map(x=>x.step),[2,3,4,16,17]);
  const names=new Set([...rows,...numbered].map(r=>r.name));
  const used=new Set([...rows,...numbered].map(r=>r.version));
  // The canonical directory and old source sequence are already checked by
  // verifySchedulerPackage. Catch a conflicting allocation in release custody.
  const aliases=new Set(numbered.map(x=>x.version));
  for(const location of ['installed-source','pending-reviewed-sql']){
    for(const name of readdirSync(new URL('../release/'+location+'/',import.meta.url))){
      const match=/^(\d{14})_(.+)\.sql$/i.exec(name);
      if(!match)continue;
      assert.ok(!aliases.has(match[1]),'Old standalone source already selected or retained');
      used.add(match[1]);names.add(match[2]);
    }
  }
  let previous=numbered.at(-1).version;
  const pending=packet.units.map((u,i)=>{
    const a=allocation.entries[i];
    assert.equal(a.step,i+1);assert.equal(a.step,u.step);
    assert.equal(a.source,u.source);assert.equal(a.sourceVersion,u.version);
    assert.equal(a.rawSha256,u.rawSha256);
    assert.equal(a.createdUtc,new Date(a.createdUtc).toISOString());
    assert.equal(a.version,a.createdUtc.replace(/\D/g,'').slice(0,14));
    assert.ok(a.version>previous&&!used.has(a.version),'Conflicting candidate migration version');
    used.add(a.version);previous=a.version;
    const stem=a.source.split('/').at(-1).replace(/^\d{14}_/,'').replace(/(?:\.review)?\.sql$/,'').replaceAll('-','_');
    const name='scheduler_'+stem;
    assert.ok(!names.has(name),'Conflicting candidate name');names.add(name);
    const file=a.version+'_'+name+'.sql';
    assert.match(file,/^\d{14}_[a-z][a-z0-9_]*\.sql$/);
    const sql=u.prefix+u.body+u.suffix;
    assert.equal(sha(sql),a.rawSha256);
    assert.equal(sha(u.body),u.bodySha256);
    return {file,version:a.version,sha256:a.rawSha256,sql,body:u.body,
      step:a.step,createdUtc:a.createdUtc,source:a.source,sourceVersion:a.sourceVersion,
      bodySha256:u.bodySha256,statementCount:u.statementCount,saveLocal:u.saveLocal,restore:u.restore};
  });
  const targetRows=[...rows,...pending.map(metadata)];
  const targetBindings=[...bindings,...pending.map(projectedBinding)];
  const plan={
    schema:'custodial.scheduler.post438.prospective-plan.v1',status:'PROPOSED_ONLY',
    executionAuthorized:false,production_mutation_authorized:false,
    sourcePackageSha256:receipt.sha256,allocationSha256:allocationDigest,
    foundation:packet.requiredFoundation,sequenceSha256:packet.sequenceSha256,
    source_ledger_count:rows.length,source_ledger_head:foundation.version,
    source_ledger_sha256:ledgerMetadataDigest(rows),excluded_source_versions:numbered.map(x=>x.version),
    plan_sha256:sha(JSON.stringify(pending.map(({file,version,sha256})=>[file,version,sha256]))),
    expected_target_ledger_count:rows.length+pending.length,expected_target_ledger_head:pending.at(-1).version,
    expected_target_ledger_sha256:ledgerMetadataDigest(targetRows),
    expected_target_bindings_sha256:sourceBindingsDigest(targetBindings),
    transaction:packet.transaction,pending
  };
  const bytes=Buffer.from(JSON.stringify(plan)+'\n');
  assert.ok(bytes.length<=maxBytes);
  return {bytes,rows:targetRows,bindings:targetBindings};
}
const projectSchedulerTarget=()=>schedulerTarget(compileSchedulerPackage());

export function readSchedulerPlan(bytes){
  const expected=prepareSchedulerPlan(compileSchedulerPackage());
  assert.ok(Buffer.isBuffer(bytes)&&bytes.equals(expected),'Scheduler plan mismatch');
  return JSON.parse(expected);
}

// Compare the exact ordered ledger projection and its original-file bindings.
// This proves no catalog, permissions, freshness, data preservation or delivery.
export function compareSchedulerLedger(bytes,rows,bindings){
  assert.ok(Array.isArray(rows)&&[438,462].includes(rows.length),'Unexpected ledger length');
  return compareReleaseLedger(bytes,rows,bindings,projectSchedulerTarget,'Scheduler','FOUNDATION_METADATA');
}

function save(source,target){
  const bytes=prepareSchedulerPlan(readFile(source,true));
  const path=resolve(target),temporary=mkdtempSync(join(dirname(path),'.scheduler-plan-'));
  try{
    const staged=join(temporary,'candidate');
    writeFileSync(staged,bytes,{mode:0o600,flag:'wx',flush:true});
    const stored=readFile(staged,true);
    const result=summary(stored);
    linkSync(staged,path);
    return result;
  }finally{rmSync(temporary,{recursive:true,force:true});}
}
function summary(bytes){
  const p=readSchedulerPlan(bytes);
  const {pending,transaction,...facts}=p;
  return {...facts,sha256:sha(bytes),bytes:bytes.length,steps:pending.length,
    proposals:pending.filter(x=>!x.sourceVersion).length,restorations:pending.reduce((n,x)=>n+x.restore.length,0)};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [action,file,target]=process.argv.slice(2);
  try{
    assert.ok((action==='--prepare'&&process.argv.length===5)||(action==='--verify'&&process.argv.length===4),
      'Expected --prepare SOURCE_PACKAGE NEW_PLAN or --verify PLAN');
    console.log(JSON.stringify(action==='--prepare'?save(file,target):summary(readFile(file,true))));
  }catch(e){
    console.error(e.code==='EEXIST'?'Destination already exists':e.message.split('\n')[0]);
    process.exitCode=1;
  }
}
