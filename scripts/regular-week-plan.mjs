// Offline proposal after the separate Scheduler plan. No dispatch, selection,
// migration-directory output, active backup declaration, connection or commit.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,openSync,readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {ledgerMetadataDigest,sourceBindingsDigest,validateBackupLedgerDeclarationV2} from './backup-ledger-binding-v2.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {compileSchedulerPackage} from './scheduler-post438-package.mjs';
import {prepareSchedulerPlan} from './scheduler-post438-plan.mjs';
import {reviewWeekBoundaries} from './regular-week-review-inventory.mjs';
import {regularWeekPreservationInventory} from './regular-week-preservation.mjs';
import {reviewWeekRecovery} from './regular-week-recovery-review.mjs';
import {splitSchemaStatements} from './isolated-event-owner-schema.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const allocationHash='bba04ccbd0162ce71b0bd2dc919cbb293c933d7e550b59c9e9add3236b01bc39';
const recoveryHash='46d7f80bda0803427f5bd261524a02617b34a5ecd21b692248bc76fd1cb8a731';
const dataHash='c6d55613a8ee50c2601f229956af150c3a6dab910bfad55311070c279b341c6b';
function read(name){
  const fd=openSync(new URL('../'+name,import.meta.url),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);
    assert.ok(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<5*1024*1024,'Expected bounded regular input');
    const bytes=readFileSync(fd);
    assert.equal(bytes.length,stat.size);
    return bytes;
  }finally{closeSync(fd);}
}
function project(rows,bindings,{file,version,sha256,sql}){
  assert.equal(sha(sql),sha256);
  const name=file.slice(15,-4);
  rows.push({version,name,statement_sha256:[sha256]});
  bindings.push({ledger_version:version,ledger_name:name,statement_index:0,
    source_location:'retained_installed',source_file:file,sql_sha256:sha256});
}
function predecessor(prior){
  const original=JSON.parse(read('release/production-backup-source-extension-v2.active.json'));
  validateBackupLedgerDeclarationV2(original);
  assert.equal(original.activation_status,'active');
  const rows=[...original.ledger],bindings=[...original.source_bindings];
  project(rows,bindings,readCurrent437TetonPlan().pending[0]);
  assert.equal(rows.length,prior.source_ledger_count);
  assert.equal(ledgerMetadataDigest(rows),prior.source_ledger_sha256);
  for(const u of prior.pending)project(rows,bindings,u);
  assert.equal(rows.length,462);
  assert.equal(ledgerMetadataDigest(rows),prior.expected_target_ledger_sha256);
  assert.equal(sourceBindingsDigest(bindings),prior.expected_target_bindings_sha256);
  return {rows,bindings};
}
function frame(unit,entry){
  const source='proposals/'+unit.file;
  assert.equal(entry.step,unit.step);
  assert.equal(entry.source,source);
  assert.equal(entry.rawSha256,unit.sha256);
  const bytes=read(source);
  assert.equal(bytes.length,unit.bytes);
  assert.equal(sha(bytes),unit.sha256);
  const sql=bytes.toString('utf8');
  assert.equal(sha(sql),unit.sha256);
  const {statements,psqlGuards}=splitSchemaStatements(sql);
  assert.equal(psqlGuards,0);
  assert.equal(statements.length,unit.statementCount+2);
  assert.deepEqual([statements[0],statements.at(-1)].map(s=>s.tokens.map(t=>t.value)),[['begin',';'],['commit',';']]);
  const body=sql.slice(statements[0].end,statements.at(-1).tokens[0].start);
  assert.equal(sha(body),unit.bodySha256);
  const restore=unit.restore.map(key=>{
    assert.ok(['lock_timeout','statement_timeout','search_path'].includes(key));
    return {key,sql:"select pg_catalog.set_config('"+key+"', $1, true)"};
  });
  const {version,createdUtc}=entry;
  assert.equal(createdUtc,new Date(createdUtc).toISOString());
  assert.equal(version,createdUtc.replace(/\D/g,'').slice(0,14));
  const file=version+'_'+unit.file.replace(/\.review\.sql$/,'').replaceAll('-','_')+'.sql';
  assert.match(file,/^\d{14}_[a-z][a-z0-9_]*\.sql$/);
  return {file,version,sha256:unit.sha256,sql,body,step:unit.step,createdUtc,source,
    requires:unit.requires,bodySha256:unit.bodySha256,statementCount:unit.statementCount,
    settings:unit.settings,restore};
}
export function prepareRegularWeekPlan(){
  assert.equal(arguments.length,0);
  return projectRegularWeekTarget().bytes;
}
// Reuse the same verified projections in later offline reviews. The returned
// rows describe a proposed target and cannot establish what is installed.
export function projectRegularWeekTarget(){
  assert.equal(arguments.length,0);
  const allocation=read('release/regular-week-prospective-versions.json');
  assert.equal(sha(allocation),allocationHash,'Unreviewed regular week versions');
  const manifest=JSON.parse(allocation),review=reviewWeekBoundaries();
  assert.equal(manifest.schema,'custodial.regular-week.prospective-versions.v1');
  assert.equal(manifest.scope,'separate_ordered_candidate_only');
  assert.equal(manifest.executionAuthorized,false);
  assert.equal(manifest.sourceBoundariesSha256,sha(JSON.stringify(review)));
  assert.equal(manifest.entries.length,review.steps.length);
  const priorBytes=prepareSchedulerPlan(compileSchedulerPackage());
  assert.equal(sha(priorBytes),review.predecessor.sha256);
  const prior=JSON.parse(priorBytes);
  assert.equal(prior.executionAuthorized,false);
  assert.equal(prior.production_mutation_authorized,false);
  const {rows,bindings}=predecessor(prior);
  const versions=new Set(rows.map(r=>r.version)),names=new Set(rows.map(r=>r.name));
  for(const folder of ['supabase/migrations','release/installed-source','release/pending-reviewed-sql']){
    for(const name of readdirSync(new URL('../'+folder+'/',import.meta.url))){
      const m=/^(\d{14})_(.+)\.sql$/i.exec(name);
      if(m){versions.add(m[1]);names.add(m[2]);}
    }
  }
  const pending=review.steps.map((step,i)=>{
    const u=frame(step,manifest.entries[i]);
    assert.ok(u.version>rows.at(-1).version&&!versions.has(u.version),'Conflicting week version');
    const name=u.file.slice(15,-4);
    assert.ok(!names.has(name),'Conflicting week name');
    names.add(name);versions.add(u.version);
    project(rows,bindings,u);
    return u;
  });
  const preservation=regularWeekPreservationInventory(),{summary:recovery}=reviewWeekRecovery();
  assert.equal(sha(JSON.stringify(preservation)),dataHash,'Week data inventory changed');
  assert.equal(sha(JSON.stringify(recovery)),recoveryHash,'Week recovery review changed');
  assert.deepEqual(preservation.inputs,review.steps.map(({file,sha256})=>({file,sha256})));
  const {authorityBeforeBegin,isolation,ledgerWithinTransaction,captureSettings}=prior.transaction;
  const plan={
    schema:'custodial.regular-week.prospective-plan.v1',status:'PROPOSED_ONLY',
    executionAuthorized:false,production_mutation_authorized:false,
    predecessorSha256:review.predecessor.sha256,allocationSha256:allocationHash,
    excluded:review.excluded.map(u=>'proposals/'+u.file),
    source_ledger_count:prior.expected_target_ledger_count,source_ledger_head:prior.expected_target_ledger_head,
    source_ledger_sha256:prior.expected_target_ledger_sha256,source_bindings_sha256:prior.expected_target_bindings_sha256,
    expected_target_ledger_count:rows.length,expected_target_ledger_head:rows.at(-1).version,
    expected_target_ledger_sha256:ledgerMetadataDigest(rows),expected_target_bindings_sha256:sourceBindingsDigest(bindings),
    transaction:{authorityBeforeBegin,isolation,ledgerWithinTransaction,captureSettings},
    preservation,recovery,pending,
  };
  return {bytes:Buffer.from(JSON.stringify(plan)+'\n'),rows,bindings};
}
export function readRegularWeekPlan(bytes){
  assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<5*1024*1024,'Invalid week plan');
  const expected=prepareRegularWeekPlan();
  assert.ok(expected.equals(bytes),'Regular week plan mismatch');
  return JSON.parse(expected);
}
// Compare only metadata supplied by the separately qualified reader. A lost
// acknowledgement or a partial result must never be treated as permission.
export function compareRegularWeekLedger(bytes,rows){
  assert.ok(Array.isArray(rows)&&[462,482].includes(rows.length),'Unexpected ledger length');
  const plan=readRegularWeekPlan(bytes),before=rows.length===plan.source_ledger_count;
  const digest=before?plan.source_ledger_sha256:plan.expected_target_ledger_sha256;
  assert.equal(ledgerMetadataDigest(rows),digest,'Regular week ledger metadata mismatch');
  return {match:before?'SCHEDULER_METADATA':'TARGET_METADATA',executionAuthorized:false};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  assert.equal(process.argv.length,2,'Review takes no arguments');
  const bytes=prepareRegularWeekPlan();
  const {pending,preservation,recovery,transaction,...metadata}=readRegularWeekPlan(bytes);
  console.log(JSON.stringify({...metadata,planSha256:sha(bytes),recoveryQualified:recovery.recoveryQualified,
    dataRelations:preservation.tables.length,steps:pending.map(u=>({step:u.step,source:u.source,
      version:u.version,sha256:u.sha256,statementCount:u.statementCount,restore:u.restore.map(r=>r.key)}))},null,2));
}
