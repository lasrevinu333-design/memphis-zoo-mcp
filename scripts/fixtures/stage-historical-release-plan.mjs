// Original isolated correction regression from Git tree 2d8573e. Its synthetic
// ledger belongs to these exact 130 base and 23 pending migrations. Never copy
// an application configuration, live backup, database URL or signed receipt.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';
import {basename,dirname,resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export function stageHistoricalReleasePlan(checkout,destination){
 assert.equal(realpathSync(checkout),checkout);
 assert.equal(realpathSync(destination),destination);
 assert.match(basename(destination),/^mz-releaseplan-23\.[a-zA-Z0-9]{8}$/);
 const stat=lstatSync(destination);
 assert.ok(stat.isDirectory()&&stat.uid===process.getuid()&&(stat.mode&0o077)===0);
 assert.deepEqual(readdirSync(destination),[]);
 function read(path){
  const file=resolve(checkout,path);
  assert.equal(realpathSync(file),file);
  assert.ok(lstatSync(file).isFile());
  return readFileSync(file);
 }
 const bytes=read('scripts/fixtures/release-plan-23/inventory.json');
 assert.equal(sha(bytes),'fe24c61d4e31c4dcac051a5fb96f8c8bab2a1feab8767566d9e6606cc05630cd');
 const inventory=JSON.parse(bytes);
 assert.equal(inventory.commit,'97525db511df11b7b003d35b821a957bf8effe91');
 for(const row of inventory.files){
  let value=read(row.archived??row.path);
  if(row.gzip_sha256){
   assert.equal(sha(value),row.gzip_sha256);
   value=gunzipSync(value,{maxOutputLength:row.bytes});
  }
  assert.equal(value.length,row.bytes,row.path);
  assert.equal(sha(value),row.sha256,row.path);
  const target=resolve(destination,row.path);
  assert.ok(target.startsWith(destination+'/'));
  mkdirSync(dirname(target),{recursive:true,mode:0o700});
  writeFileSync(target,value,{flag:'wx',mode:0o600});
 }
 const files=readdirSync(resolve(destination,'supabase/migrations')).sort();
 const state=JSON.parse(readFileSync(resolve(destination,'release/production-migration-state.json')));
 assert.equal(files.length,153);
 assert.deepEqual(state.pending_migrations.map(row=>row.file),files.slice(130));
 // Every imported package matches both the predecessor and the installed npm
 // lock. Keep the DB container independent of all other checkout contents.
 const locked=JSON.parse(read('package-lock.json')).packages;
 const installed=JSON.parse(read('node_modules/.package-lock.json')).packages;
 for(const row of inventory.pg){
  for(const packages of [locked,installed]){
   assert.equal(packages[row.path].integrity,row.integrity,row.path);
   assert.equal(packages[row.path].version,row.version,row.path);
  }
  assert.equal(JSON.parse(read(row.path+'/package.json')).version,row.version);
  cpSync(resolve(checkout,row.path),resolve(destination,row.path),{
   recursive:true,errorOnExist:true,force:false,
   filter:path=>{assert.equal(lstatSync(path).isSymbolicLink(),false);return true;},
  });
 }
 return {historical_commit:inventory.commit,source_files:inventory.files.length,base:130,pending:23};
}
