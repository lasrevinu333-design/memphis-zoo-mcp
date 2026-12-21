// Preserve separately captured originals outside the checkout. No connection,
// active declaration, installation, SQL execution or promotion path.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {closeSync,constants,fsyncSync,lstatSync,mkdirSync,openSync,readdirSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {privateSelectionPath,readSelectionFile,selectionIdentity,verifiedSelectionIdentity} from './release-selection-file.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const marker='capture.json';
const encode=value=>Buffer.from(JSON.stringify(value)+'\n');
const checks=new WeakMap();

export function recheckRetention(observed){
  checks.get(observed)?.();
}

function syncDirectory(path){
  const fd=openSync(path,constants.O_DIRECTORY|constants.O_RDONLY|constants.O_NOFOLLOW);
  try{fsyncSync(fd);}finally{closeSync(fd);}
}

// No trimming or line-ending changes. The outer BEGIN and COMMIT are part
// of the recorded original even where a transaction executes the inner body.
function capturedRow(row){
  assert.ok(row&&typeof row.version==='string'&&typeof row.name==='string'&&Array.isArray(row.statements)
    &&row.statements.length===1&&isDeepStrictEqual(Object.keys(row).sort(),['name','statements','version']),
  'Unexpected captured ledger row');
  const [sql]=row.statements;
  assert.ok(typeof sql==='string'&&sql.length>0&&sql.isWellFormed(),'Invalid original SQL');
  return {version:row.version,name:row.name,statement_sha256:[sha(sql)]};
}

export function stageRetention(summary,transitionFor,readPredecessor){
  function captureStageLedger(stage,ledger){
    const t=transitionFor(stage);
    assert.ok(Array.isArray(ledger)&&ledger.length===t.target.entries,'Complete ordered migration capture required');
    const rows=ledger.map(capturedRow);
    assert.ok(isDeepStrictEqual(rows,t.targetRows),'Captured target ledger mismatch');
    return {rows,additions:structuredClone(ledger.slice(t.previous.entries))};
  }
  function metadata(t,rows,bindings){
    return {schema:'custodial.schedule.retained-originals.v1',scope:'OFFLINE_CAPTURE_ONLY',
      executionAuthorized:false,production_mutation_authorized:false,recoveryQualified:false,
      candidate:summary.candidate,packageSha256:summary.packageSha256,previous:t.previous,target:t.target,rows,bindings};
  }
  function readRetainedStage(stage,directory){
    const t=transitionFor(stage),path=privateSelectionPath(directory);
    assert.deepEqual(selectionIdentity(),summary.candidate,'Reopen the reviewed release candidate');
    const dir=lstatSync(path);
    assert.ok(dir.isDirectory()&&dir.uid===process.getuid()&&(dir.mode&0o077)===0,'Private source directory required');
    const files=new Map(t.targetBindings.map(b=>[b.source_file,b]));
    assert.equal(files.size,t.targetBindings.length,'Duplicate original file');
    const names=[marker,...files.keys()].sort();
    const manifest=encode(metadata(t,t.targetRows,t.targetBindings));
    const check=()=>{
      const now=lstatSync(path);
      assert.ok(now.dev===dir.dev&&now.ino===dir.ino&&now.isDirectory(),'Source directory changed');
      assert.ok(isDeepStrictEqual(readdirSync(path).sort(),names),'Incomplete or unexpected source files');
      const bytes=readSelectionFile(join(path,marker));
      assert.ok(bytes.equals(manifest),'Wrong release capture');
      return bytes;
    };
    function readSource(file,location){
      const expected=files.get(file);
      assert.ok(expected&&location===expected.source_location,'Unknown retained source');
      const original=readSelectionFile(join(path,file));
      assert.ok(sha(original)===expected.sql_sha256,'Retained SQL changed');
      return original;
    }
    const {rows,bindings}=JSON.parse(check());
    for(const b of files.values())readSource(b.source_file,b.source_location);
    check();
    const observation=Object.freeze({rows,bindings,readSource});
    checks.set(observation,check);
    return observation;
  }

  function saveRetainedStage(stage,previous,capture,directory){
    const t=transitionFor(stage),path=privateSelectionPath(directory);
    assert.ok(capture&&isDeepStrictEqual(capture.rows,t.targetRows),'Captured target ledger mismatch');
    const added=t.targetBindings.slice(t.previous.sources);
    assert.ok(Array.isArray(capture.additions)&&capture.additions.length===added.length,
      'Exactly the new original statements are required');
    const snapshot=structuredClone(capture);
    const rows=snapshot.rows.map(({version,name,statement_sha256})=>({version,name,statement_sha256}));
    const fresh=added.map((b,i)=>{
      const raw=snapshot.additions[i],row=capturedRow(raw);
      assert.ok(isDeepStrictEqual(row,rows[t.previous.entries+i]),'Captured original does not match the reviewed migration');
      return Buffer.from(raw.statements[0]);
    });
    // Check every predecessor file before creating anything. No fallback
    // to packaged SQL for a missing or damaged original.
    const originals=readPredecessor(previous,t,true).concat(fresh);
    assert.ok(isDeepStrictEqual(snapshot,capture),'Captured target changed');
    const bindings=previous.bindings.concat(added).map(b=>({
      ledger_version:b.ledger_version,ledger_name:b.ledger_name,statement_index:b.statement_index,
      source_location:b.source_location,source_file:b.source_file,sql_sha256:b.sql_sha256}));
    assert.ok(isDeepStrictEqual(bindings,t.targetBindings)&&originals.length===bindings.length);
    assert.deepEqual(verifiedSelectionIdentity(),summary.candidate,'Stale release candidate');
    mkdirSync(path,{mode:0o700});
    const options={mode:0o600,flag:'wx',flush:true};
    for(const [i,b] of bindings.entries()){
      const file=join(path,b.source_file);
      writeFileSync(file,originals[i],options);
      assert.ok(readSelectionFile(file).equals(originals[i]),'Incomplete retained SQL write');
    }
    // Write the marker last. Never repair an interrupted directory in place.
    syncDirectory(path);
    writeFileSync(join(path,marker),encode(metadata(t,rows,bindings)),options);
    syncDirectory(path);
    syncDirectory(dirname(path));
    return readRetainedStage(stage,path);
  }
  return {captureStageLedger,readRetainedStage,saveRetainedStage};
}
