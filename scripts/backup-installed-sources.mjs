// The schedule adds retained originals outside the immutable predecessor set.
// Never search for another copy of missing data or execute a retained statement.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {constants,fstatSync,closeSync,lstatSync,openSync,readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {validateBackupLedgerDeclarationV2} from './backup-ledger-binding-v2.mjs';

const predecessor=new URL('../release/installed-source/',import.meta.url);
const schedule=new URL('../release/installed-schedule-source/',import.meta.url);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

// lstat of a directory with a trailing slash can follow the final symlink.
const assertDirectory=url=>assert.ok(lstatSync(fileURLToPath(url).slice(0,-1)).isDirectory(),'Retained source directory required');

export function readBackupSource(name,location){
  assert.equal(location,'retained_installed');
  assert.match(name,/^[0-9]{14}_[a-z][a-z0-9_]*\.sql$/);
  const folder=name.slice(0,14)<='20261130160100'?predecessor:schedule;
  assertDirectory(folder);
  const fd=openSync(new URL(name,folder),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);
    assert.ok(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=16*1024*1024,'Invalid retained source');
    const bytes=readFileSync(fd);
    assert.equal(bytes.length,stat.size);
    return bytes;
  }finally{closeSync(fd);}
}

// Validate the checked-in recovery inputs before opening a production snapshot.
// Database release identity, raw history and catalog remain independent checks.
export function checkBackupInstallation(active){
  validateBackupLedgerDeclarationV2(active);
  assert.equal(active.activation_status,'active');
  const originalBytes=readFileSync(new URL('../release/production-backup-source-extension-v2.ledger437.active.json',import.meta.url));
  assert.equal(digest(originalBytes),'a20eb231ee470bb93db3f066b54e6d1338c773827665678af65df3e49331a9d7');
  const initial=JSON.parse(originalBytes);
  validateBackupLedgerDeclarationV2(initial);
  const count=active.observed_ledger_count;
  assert.ok([437,438,462].includes(count),'Unsupported backup transition');
  if(count===437)assert.deepEqual(active,initial);
  else{
    for(const key of Object.keys(initial)){
      if(!['observed_ledger_count','observed_ledger_head','observed_catalog_fingerprint','ledger',
        'ledger_sha256','source_bindings','source_bindings_sha256'].includes(key))
        assert.deepEqual(active[key],initial[key],'Unverified change to '+key);
    }
    assert.deepEqual(Object.keys(active).sort(),Object.keys(initial).sort());
    assert.notEqual(active.observed_catalog_fingerprint,initial.observed_catalog_fingerprint);
    assert.deepEqual(active.ledger.slice(0,437),initial.ledger);
    assert.deepEqual(active.source_bindings.slice(0,207),initial.source_bindings);
  }
  const added=active.source_bindings.slice(207);
  assert.equal(added.length,count-437);
  let names=[];
  try{
    assertDirectory(schedule);
    names=readdirSync(schedule).sort();
  }catch(error){
    if(error.code!=='ENOENT'||added.length!==0)throw error;
  }
  assert.deepEqual(names,added.map(s=>s.source_file).sort(),'Incomplete or unexpected schedule originals');
  for(const record of active.source_bindings){
    assert.equal(digest(readBackupSource(record.source_file,record.source_location)),record.sql_sha256,'Retained source changed');
  }
  return active.source_bindings.length;
}
