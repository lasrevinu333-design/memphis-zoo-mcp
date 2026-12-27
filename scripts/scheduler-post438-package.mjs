// Private offline input to a later, separately authorized release. This file
// has no database client or dispatch path. It cannot turn a proposal into a
// migration, sign a release, or change the existing one-file operator.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {closeSync, constants, fstatSync, linkSync, mkdtempSync,
  openSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {splitSchemaStatements} from './isolated-event-owner-schema.mjs';
import {reviewSchedulerSequence} from './scheduler-post438-source-review.mjs';
import {readCurrent437TetonPlan} from './current437-teton-forward-source.mjs';
import {ledgerMetadataDigest,sourceBindingsDigest} from './backup-ledger-binding-v2.mjs';
import {release} from './teton438-release.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const sequenceDigest='d5d761312599a07a484290b3682fd1e8c179fe03e219ad300c170b2235196911';
const maxBytes=4*1024*1024;

function readRegular(path) {
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);
    assert.ok(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=maxBytes,'Expected bounded regular file');
    const bytes=readFileSync(fd);
    assert.equal(bytes.length,stat.size,'File changed during preparation');
    return bytes;
  }finally{closeSync(fd);}
}

function frame(unit){
  // Only the pinned sequence chooses a path. Recheck the actual packaged
  // bytes after source review, then slice with the same SQL lexer.
  const raw=readRegular(new URL('../'+unit.source,import.meta.url));
  assert.equal(sha(raw),unit.rawSha256,'Changed source at step '+unit.step);
  const sql=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw);
  const {statements,psqlGuards}=splitSchemaStatements(sql);
  assert.equal(psqlGuards,0);
  const wrapped=statements[0].tokens[0].value==='begin';
  assert.equal(statements.length,unit.statementCount+(wrapped?2:0));
  const start=wrapped?statements[0].end:0;
  const end=wrapped?statements.at(-1).tokens[0].start:sql.length;
  const body=sql.slice(start,end);
  assert.equal(sha(body),unit.bodySha256,'Changed inner SQL at step '+unit.step);
  assert.equal(sha(sql),unit.rawSha256);
  const restore=unit.restoreLocal.map(key=>{
    assert.ok(['lock_timeout','statement_timeout','search_path'].includes(key));
    return {key,sql:"select pg_catalog.set_config('"+key+"', $1, true)"};
  });
  // Prefix/suffix are for original source and ledger comparison only.
  // Do not execute them. The caller owns the single outer transaction.
  return {...unit,prefix:sql.slice(0,start),body,suffix:sql.slice(end),restore};
}

export function compileSchedulerPackage(){
  const q=reviewSchedulerSequence();
  assert.equal(q.sequenceSha256,sequenceDigest,'Reviewed Scheduler sequence changed');
  assert.equal(q.sourceCoverage,'FOUNDATION_ONLY');
  assert.equal(q.executionAuthorized,false);
  const units=q.sequence.map(frame);
  const packet={
    format:'custodial.scheduler.post438.source.v1',executionAuthorized:false,
    requiredFoundation:{...q.foundation,count:438,backupRun:release.runId,archiveDigest:release.archiveDigest},
    predecessor:q.predecessor,sequenceSha256:q.sequenceSha256,orderedSourceSha256:q.orderedSourceSha256,
    unversionedSteps:q.unversionedSteps,
    transaction:{
      authorityBeforeBegin:q.requiredPriorAuthority,temporaryUntilEnd:q.temporaryUntilTransactionEnd,
      tableLockSteps:q.tableSteps,advisoryLockSteps:q.authoritySteps,
      isolation:'serializable',ledgerWithinTransaction:true,
      // Capture and compare all three values at each boundary, including
      // steps with no declared SET LOCAL. Restore by key, never by default.
      captureSettings:"select pg_catalog.current_setting('lock_timeout') as lock_timeout, "+
        "pg_catalog.current_setting('statement_timeout') as statement_timeout, "+
        "pg_catalog.current_setting('search_path') as search_path"
    },units
  };
  const encoded=Buffer.from(JSON.stringify(packet)+'\n');
  assert.ok(encoded.length<=maxBytes);
  return encoded;
}

// This predicts metadata only. Never present five disjoint numbered rows
// as an installable continuation or assign a version to fill a gap.
function ledgerPlan(p){
  const prior=JSON.parse(readRegular(new URL('../release/production-backup-source-extension-v2.ledger437.active.json',import.meta.url)));
  assert.equal(prior.ledger.length,437);
  assert.equal(ledgerMetadataDigest(prior.ledger),p.predecessor.ledgerSha256);
  assert.equal(sourceBindingsDigest(prior.source_bindings),p.predecessor.bindingSha256);
  const [foundation]=readCurrent437TetonPlan().pending;
  assert.equal(foundation.version,p.requiredFoundation.target);
  assert.equal(foundation.file,p.requiredFoundation.source);
  const row={version:foundation.version,name:foundation.file.slice(15,-4),statement_sha256:[foundation.sha256]};
  const binding={ledger_version:row.version,ledger_name:row.name,statement_index:0,
    source_location:'retained_installed',source_file:foundation.file,sql_sha256:foundation.sha256};
  const numbered=[],missing=[];
  let after=foundation.version;
  for(const u of p.units){
    if(!u.version){
      if(missing.at(-1)?.after!==after)missing.push({after,before:null,steps:[]});
      missing.at(-1).steps.push(u.step);
      continue;
    }
    assert.ok(u.version>after,'Numbered sources must stay ordered');
    if(missing.at(-1)?.after===after)missing.at(-1).before=u.version;
    const name=u.source.split('/').at(-1).slice(15,-4);
    assert.equal(u.source,'supabase/migrations/'+u.version+'_'+name+'.sql');
    numbered.push({step:u.step,version:u.version,name,statement_sha256:[u.rawSha256]});
    after=u.version;
  }
  assert.deepEqual(missing.flatMap(r=>r.steps),p.unversionedSteps);
  return {status:'INCOMPLETE',projected438:ledgerMetadataDigest([...prior.ledger,row]),
    bindingIfRetained:sourceBindingsDigest([...prior.source_bindings,binding]),numbered,missing};
}

export function verifySchedulerPackage(bytes){
  // Compare to a fresh compilation including all instructions and SQL.
  // Do not parse paths, trust a supplied checksum or echo private SQL.
  const expected=compileSchedulerPackage();
  assert.ok(Buffer.isBuffer(bytes)&&expected.equals(bytes),'Scheduler source package mismatch');
  const p=JSON.parse(expected);
  return {format:p.format,sha256:sha(expected),bytes:expected.length,steps:p.units.length,
    restorations:p.units.reduce((n,u)=>n+u.restore.length,0),
    unversionedSteps:p.unversionedSteps,ledgerPlan:ledgerPlan(p),executionAuthorized:false};
}

export function saveSchedulerPackage(target){
  const path=resolve(target),bytes=compileSchedulerPackage();
  const temp=mkdtempSync(join(dirname(path),'.post438-'));
  try{
    const staged=join(temp,'candidate');
    writeFileSync(staged,bytes,{mode:0o600,flag:'wx',flush:true});
    const receipt=verifySchedulerPackage(readRegular(staged));
    linkSync(staged,path); // Same filesystem; fails without clobbering an older package.
    return receipt;
  }finally{rmSync(temp,{recursive:true,force:true});}
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [action,path]=process.argv.slice(2);
  try{
    assert.ok(process.argv.length===4&&['--prepare','--verify'].includes(action),
      'Expected --prepare NEW_PRIVATE_FILE or --verify FILE');
    const receipt=action==='--prepare'?saveSchedulerPackage(path):verifySchedulerPackage(readRegular(path));
    console.log(JSON.stringify(receipt));
  }catch(error){
    console.error(error.code==='EEXIST'?'Destination already exists':error.message.split('\n')[0]);
    process.exitCode=1;
  }
}
