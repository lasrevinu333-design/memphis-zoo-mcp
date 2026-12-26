import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {selectCanonical304Source,verifyCanonical304Predecessors} from './fixtures/sealed-canonical304-source-fixture.mjs';
import {readDatabaseInventory, checkDatabaseInventory} from './fixtures/database-checkout-sources.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
test('only the reviewed weekly reader can select the original sealed comparison',()=>{
  const path='src/ai/memphis-ai-weekly.js';
  const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
  const original=selectCanonical304Source(path,source);
  const reference=verifyCanonical304Predecessors(root).refs.get(path);
  assert.equal(createHash('sha256').update(original).digest('hex'),reference.sha256);
  assert.equal(Buffer.byteLength(original),reference.bytes);
  for(const changed of [original,source.replace('UNCOVERED','UNCOVEREd'),source.replace('readMemphisIntervalRows','readMemphisIntervalRowS')]){
    assert.notEqual(source,changed);
    assert.throws(()=>selectCanonical304Source(path,changed),/Unknown current source/);
  }
});
test('the GPS history comparison needs the complete current device and location binding',()=>{
  const path='src/gps-map-history.js';
  const text=readFileSync(new URL('../'+path,import.meta.url),'utf8');
  const historical=selectCanonical304Source(path,text);
  assert.equal(createHash('sha256').update(historical).digest('hex'),
    '9c6c43cfdb4147951bb2449922f0677f5f4b443dd8333ea65436dae956402727');
  const previous=text.split('\n');
  previous.splice(117,2);
  previous.splice(73,2);
  const prior=previous.join('\n');
  assert.equal(createHash('sha256').update(prior).digest('hex'),
    '386b4890c8416ccc4b79fef6112cebc87c71a755207c895e93a51feea5461383');
  for(const variant of [prior,historical,text.replace('session.deviceIdentifier','session.deviceIdentifieR'),
    text.replace('session.locationCode','session.locationCodE'),text.slice(0,-1)]){
    assert.notEqual(text,variant);
    assert.throws(()=>selectCanonical304Source(path,variant),/Unknown current source/);
  }
});

test('the real closure command validates this checkout before requiring private scratch',()=>{
  // No runner or scratch environment. The command must stop before it
  // creates a directory, imports a database or starts a container.
  const result=spawnSync(process.execPath,['scripts/final-closure-database-isolated-tests.mjs'],{
    cwd:root,env:{PATH:process.env.PATH},encoding:'utf8',timeout:30000,
  });
  assert.ifError(result.error);
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/AssertionError.*Private secondary directory required for closure/);
});

test('the exact historical prefix and every subsequent input are independently protected',()=>{
  const all=readDatabaseInventory();
  assert.equal(all.length,328);
  const prior=all.slice(0,323);
  assert.equal(createHash('sha256').update(JSON.stringify(prior)).digest('hex'),
    '929378a3c19875768cc9868f70ac3c4527781884796e80a963655c8d72c66b82');
  assert.throws(()=>checkDatabaseInventory(prior),assert.AssertionError);
  for(const i of [322,323,324,325,326,327]){
    const changed=structuredClone(all);
    changed[i][1]='0'.repeat(64);
    assert.throws(()=>checkDatabaseInventory(changed),assert.AssertionError);
    assert.throws(()=>checkDatabaseInventory(all.toSpliced(i,1)),assert.AssertionError);
  }
});
