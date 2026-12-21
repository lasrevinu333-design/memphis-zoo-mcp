import test from 'node:test';
import {archivePath428,refs} from './current428-archive.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as fs from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {assertCurrent428ForwardMetadata,qualificationTransactionBody,readCurrent428SourceInventory,readVerifiedCurrent428ForwardQualificationSource} from './current428-forward-qualification-source.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');
const declaration=JSON.parse(readFileSync(new URL('../release/production-backup-source-extension-v2.native428.candidate.json',import.meta.url)));
// Explicit synthetic source descriptor using previously observed428 ledger
// metadata, not a signed archive. Never pass it to the original-owner reader.
const source=()=>({sourceBinding:{format:'memphis-zoo-disaster-recovery.v4',project_ref:declaration.project_ref,
 archive_digest:'241d1cd711d41708d00d3e61334275f0adde07d85d230d2c0d03fa9c5ff86da5',source_identity:{migration_ledger_count:428,migration_head:'20261115162648',migration_ledger_sha256:'7ee71df7d6e99fbe508721c7e4508fcd4a9f10c02a67f3769fa54d5b6a4077e7'}},
 binding:{schema:'custodial.backup-schema-extension.v2',captured_ledger_count:428,captured_migration_head:'20261115162648',ledger_sha256:declaration.ledger_sha256},
 ledger:structuredClone(declaration.ledger)});
test('detached observed428 metadata passes only the finite three-forward metadata preconditions',()=>assert.equal(assertCurrent428ForwardMetadata(source()),true));
for(const mutate of [s=>s.sourceBinding.archive_digest='a'.repeat(64),s=>s.sourceBinding.project_ref='a'.repeat(20),
 s=>s.sourceBinding.source_identity.migration_ledger_count=235,s=>s.sourceBinding.source_identity.migration_head='20261115162647',s=>s.sourceBinding.source_identity.migration_ledger_sha256='0'.repeat(64),
 s=>s.binding.schema='custodial.backup-schema-extension.v1',s=>s.binding.ledger_sha256='0'.repeat(64),s=>s.binding.captured_ledger_count=427,
 s=>s.ledger.pop(),s=>s.ledger[0].version=s.ledger[1].version,s=>s.ledger.at(-1).version='20261115162649',
 s=>s.ledger[0].version='20261115205201',s=>s.ledger[0].version='20261120002521',s=>s.ledger[0].version='20261120010931'])test('changed source boundary or already applied forward refuses',()=>{
 const s=source();mutate(s);assert.throws(()=>assertCurrent428ForwardMetadata(s));
});
test('detached metadata, copied descriptors and caller overrides cannot become a verified archive',()=>{
 for(const value of [source(),{},structuredClone(source().sourceBinding),null])assert.throws(()=>readVerifiedCurrent428ForwardQualificationSource(value));
 assert.throws(()=>readVerifiedCurrent428ForwardQualificationSource({},'override'));
});
test('exact historical fixture files and historical235 target gate remain separately pinned',()=>{
 for(const [file,pin,bytes]of [
  ['20261115205201_accepted_seven_pattern_update_reuse_existing_capacity.sql','ebbf6b7ff9c2c11d711be7e222c3b27c176cd22993de2ae1cd295cd3991f35bd',1326046],
  ['20261120002521_messenger_direct_reopen_intents_v2.sql','61789ecdf60c55f953ab234dc6a61f42e83dc86e414e7373f2d8af9f8b3d0848',19878],
  ['20261120010931_messenger_direct_intent_cleanup.sql','1aed43cb28f280d7a42ac2764795c94b6cf8643954b9dfc2076f85b23283bee4',2836]]){
  const raw=readFileSync(new URL('./fixtures/current428-archive/'+file+'.fixture',import.meta.url));assert.equal(raw.length,bytes);assert.equal(sha(raw),pin);
 }
 const historical=readFileSync(new URL('./release-migration-target-capture.mjs',import.meta.url));
 assert.equal(sha(historical),'3e06d8b3bd1f627da54b98cdb5dde236e7485868510b12cf4b0f0adfa90f43c1');
 assert.ok(historical.toString().includes('Signed archive must match the finite observed235 source declaration'));
});

test('classifies the historical 322-file inventory with exact installed statement aliases', () => {
 const active=JSON.parse(readFileSync(new URL('../release/production-backup-source-extension-v2.native428.active.json',import.meta.url)));
 const inventory=readCurrent428SourceInventory(active);
 assert.equal(inventory.source_files,322);
 assert.equal(inventory.historical_files,311);
 assert.equal(inventory.installed.length,8);
 assert.deepEqual(inventory.installed.find(row=>row.file==='20261111160601_active_work_gps_reader_policy.sql'),{
  file:'20261111160601_active_work_gps_reader_policy.sql',version:'20261111161430',
  installed_sha256:'6bc39e329941413b3487834e2a88f08d5d0cbbca77750983e4da71b5cdf48360',
 });
 assert.deepEqual(inventory.pending.map(file=>file.slice(0,14)),['20261115205201','20261120002521','20261120010931']);
 const changedBindings=structuredClone(active);
 changedBindings.source_bindings.pop();
 assert.throws(()=>readCurrent428SourceInventory(changedBindings));
 const changedLedger=structuredClone(active);
 changedLedger.ledger.find(row=>row.version==='20261111161430').statement_sha256[0]='0'.repeat(64);
 assert.throws(()=>readCurrent428SourceInventory(changedLedger));
});

test('later numbered files stay checked but cannot enter either historical or foundation work',async t=>{
 const active=JSON.parse(readFileSync(new URL('../release/production-backup-source-extension-v2.native428.active.json',import.meta.url)));
 const {readCurrent437TetonPlan}=await import('./current437-teton-forward-source.mjs');
 const selected=readCurrent437TetonPlan();
 assert.deepEqual(selected.pending.map(f=>f.file),['20261214131300_teton_weekly_and_manager_browser.sql']);
 assert.equal(selected.expected_target_ledger_count,438);

 // Use the real reader on private copies. Only its existing module dependencies
 // are shared. No archive is opened and no SQL is executed.
 const root=fs.mkdtempSync(join(tmpdir(),'custodial-numbered-inventory-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const manifest='release/scheduler-post438-prospective-versions.json';
 const reader='scripts/current428-forward-qualification-source.mjs';
 for(const name of [reader,manifest,'scripts/current428-archive.mjs','scripts/fixtures/current428-archive','scripts/fixtures/accepted-seven-current-week-forward.json',
  'supabase/canonical/migration-replay-order.json','supabase/migrations']){
  fs.cpSync(new URL('../'+name,import.meta.url),join(root,name),{recursive:true});
 }
 for(const name of ['disaster-recovery-archive.mjs','immutable-private-owner-profile.mjs',
  'backup-ledger-binding-v2.mjs','isolated-event-owner-schema.mjs']){
  fs.symlinkSync(fileURLToPath(new URL('./'+name,import.meta.url)),join(root,'scripts',name));
 }
 const isolated=await import(pathToFileURL(join(root,reader)).href);
 const read=()=>isolated.readCurrent428SourceInventory(active);
 const files=fs.readdirSync(join(root,'supabase/migrations')).sort();
 const later=files.slice(319);
 assert.equal(files.length,325);
 assert.deepEqual(later,[selected.pending[0].file,...JSON.parse(readFileSync(join(root,manifest))).entries
  .filter(row=>row.sourceVersion!==null).map(row=>row.source.slice('supabase/migrations/'.length))]);
 const snapshot=read();
 assert.deepEqual(Object.keys(snapshot).sort(),['historical_files','installed','pending','source_files']);
 assert.equal(snapshot.source_files,322);
 assert.equal(snapshot.pending.length,3);
 assert.equal(snapshot.installed.length,8);
 assert.ok(later.every(file=>!snapshot.pending.includes(file)&&!snapshot.installed.some(item=>item.file===file)));
 const archive=join(root,'scripts/fixtures/current428-archive');
 for(const name of snapshot.pending){
  const file=join(archive,name+'.fixture'),saved=join(root,'saved.fixture');
  const active=join(root,'supabase/migrations',name);
  fs.copyFileSync(file,active);
  assert.throws(read,/Superseded migration version/);
  fs.renameSync(file,saved);
  assert.throws(read,undefined,'No migration fallback for '+name);
  fs.unlinkSync(active);
  fs.symlinkSync(saved,file);
  assert.throws(read,/Invalid historical fixture/);
  fs.unlinkSync(file);
  fs.linkSync(saved,file);
  assert.throws(read,/Invalid historical fixture/);
  fs.unlinkSync(file);
  const altered=readFileSync(saved);altered[0]^=1;
  fs.writeFileSync(file,altered);
  assert.throws(read,/Changed historical fixture/);
  fs.renameSync(saved,file);
 }
 const unexpected=join(archive,'unexpected.fixture');
 fs.writeFileSync(unexpected,'extra');
 assert.throws(read,/Unexpected historical 428 inventory/);
 fs.unlinkSync(unexpected);
 assert.deepEqual(read(),snapshot);
 for(const name of later){
  const file=join(root,'supabase/migrations',name),saved=join(root,'saved.sql');
  fs.renameSync(file,saved);
  assert.throws(read,undefined,'missing '+name);
  fs.symlinkSync(saved,file);
  assert.throws(read,undefined,'linked '+name);
  fs.unlinkSync(file);
  const changed=readFileSync(saved);changed[changed.length-1]^=1;
  fs.writeFileSync(file,changed);
  assert.throws(read,undefined,'altered '+name);
  fs.renameSync(saved,file);
 }
 const extra=join(root,'supabase/migrations/20261216175501_unclassified.sql');
 fs.writeFileSync(extra,'SELECT 1;\n');
 assert.throws(read);
 fs.unlinkSync(extra);
 assert.deepEqual(read(),snapshot);
 fs.appendFileSync(join(root,manifest),'\n');
 assert.throws(read);
 assert.deepEqual(readCurrent437TetonPlan(),selected);
});

test('the three exact forwards leave commit and rollback to the caller', () => {
 const load = name => readFileSync(new URL('./fixtures/current428-archive/'+name+'.fixture', import.meta.url), 'utf8');
 const schedule = load('20261115205201_accepted_seven_pattern_update_reuse_existing_capacity.sql');
 assert.equal(qualificationTransactionBody('20261115205201', schedule), schedule.split('\nBEGIN;')[1].split('\nCOMMIT;')[0] + '\n');
 const reopen = load('20261120002521_messenger_direct_reopen_intents_v2.sql');
 assert.equal(qualificationTransactionBody('20261120002521', reopen), reopen);
 const cleanup = load('20261120010931_messenger_direct_intent_cleanup.sql');
 assert.match(cleanup, /BEGIN; SET LOCAL statement_timeout.*COMMIT;/);
 assert.equal(qualificationTransactionBody('20261120010931', cleanup), cleanup,
  'Quoted SQL in the cleanup job must remain byte-for-byte exact');
});

test('unexpected top-level transaction commands and psql directives refuse', () => {
 for (const sql of [
  'BEGIN; SELECT 1;', 'SELECT 1; COMMIT;', 'BEGIN; COMMIT;',
  'BEGIN; SELECT 1; COMMIT; SELECT 2; COMMIT;',
  'BEGIN; START TRANSACTION; SELECT 1; COMMIT;',
  "BEGIN; PREPARE TRANSACTION 'unit'; COMMIT;",
  'BEGIN; ROLLBACK; SELECT 1; COMMIT;',
  'BEGIN; SAVEPOINT unit; SELECT 1; COMMIT;',
 ]) assert.throws(() => qualificationTransactionBody('20261115205201', sql));
 for (const sql of [
  'BEGIN; SELECT 1; COMMIT;', 'SELECT 1; END AND CHAIN;',
  '\\restrict unit\nSELECT 1;\n\\unrestrict unit\n',
 ]) assert.throws(() => qualificationTransactionBody('20261120010931', sql));
});

// Extract only the file-custody closure and bind its real archive selector. Its URL is redirected to
// test-owned files; it never receives an archive/target or SQL execution port.
function fileCustodyUnit(unitImportUrl,ports={}){
 const source=readFileSync(new URL('./current428-forward-qualification-source.mjs',import.meta.url),'utf8');
 const a=source.indexOf('const identity=s=>'),z=source.indexOf('// Source inventory only.',a);
 assert.ok(a>0&&z>a);const exact=source.slice(a,z);assert.equal(exact.split('import.meta.url').length,2);
 const code=exact.replace('import.meta.url','unitImportUrl');
 const dependencies={assert,sha,dirname,archivePath428,refs,openSync:fs.openSync,closeSync:fs.closeSync,readFileSync:fs.readFileSync,
  lstatSync:fs.lstatSync,fstatSync:fs.fstatSync,constants:fs.constants,fileURLToPath,unitImportUrl,...ports};
 return new Function(...Object.keys(dependencies),code+'\nreturn sourceFile;')(...Object.values(dependencies));
}
function withCustodyFiles(run){
 const root=fs.mkdtempSync(join(tmpdir(),'custodial-current428-file-custody-'));
 const directory=join(root,'supabase','migrations');fs.mkdirSync(directory,{recursive:true});
 const path=join(directory,'synthetic.sql'),bytes=Buffer.from("SELECT 'unit only Ω';\n");fs.writeFileSync(path,bytes);
 const ref={file:'synthetic.sql',bytes:bytes.length,sha256:sha(bytes)};
 const url=pathToFileURL(join(root,'scripts','current428-forward-qualification-source.mjs')).href;
 try{return run({root,directory,path,bytes,ref,url});}finally{fs.rmSync(root,{recursive:true,force:true});}
}
test('actual file-custody closure accepts exact singly linked bytes and closes its descriptor',()=>withCustodyFiles(({url,ref,bytes})=>{
 let closes=0;const unit=fileCustodyUnit(url,{closeSync(fd){closes++;return fs.closeSync(fd);}});
 const value=unit(ref);assert.equal(value.sql,bytes.toString('utf8'));assert.equal(closes,1);
 assert.equal(value.identity[5],1n);assert.equal(value.identity[6],BigInt(bytes.length));
}));
test('file-custody closure refuses missing, symlinked, hard-linked, truncated or changed bytes',()=>{
 for(const kind of ['missing','symlink','hardlink','truncated','same-size-changed','invalid-utf8'])withCustodyFiles(({root,path,ref,url,bytes})=>{
  let selected=ref;
  if(kind==='missing')fs.unlinkSync(path);
  if(kind==='symlink'){const other=join(root,'original.sql');fs.renameSync(path,other);fs.symlinkSync(other,path);}
  if(kind==='hardlink')fs.linkSync(path,join(root,'extra-link.sql'));
  if(kind==='truncated')fs.truncateSync(path,1);
  if(kind==='same-size-changed')fs.writeFileSync(path,Buffer.alloc(bytes.length,120));
  if(kind==='invalid-utf8'){const bad=Buffer.from([0xff,0xfe]);fs.writeFileSync(path,bad);selected={...ref,bytes:bad.length,sha256:sha(bad)};}
  assert.throws(()=>fileCustodyUnit(url)(selected),kind);
 });
});
test('file-custody closure refuses symlinked ancestors before opening a source file',()=>withCustodyFiles(({root,directory,ref,url})=>{
 const actual=join(root,'actual-migrations');fs.renameSync(directory,actual);fs.symlinkSync(actual,directory);
 let opened=0;assert.throws(()=>fileCustodyUnit(url,{openSync(...args){opened++;return fs.openSync(...args);}})(ref));assert.equal(opened,0);
}));
test('same read cannot adopt a changed file, replacement inode or changed ancestor permissions',()=>{
 for(const kind of ['file-edit','file-replacement','ancestor-mode'])withCustodyFiles(({root,path,ref,url,bytes})=>{
  let closes=0,read=false;
  const unit=fileCustodyUnit(url,{readFileSync(fd){const value=fs.readFileSync(fd);assert.equal(read,false);read=true;
   if(kind==='file-edit')fs.appendFileSync(path,'-- changed');
   if(kind==='file-replacement'){fs.renameSync(path,join(root,'old-source.sql'));fs.writeFileSync(path,bytes);}
   if(kind==='ancestor-mode'){const mode=fs.statSync(root).mode&0o777;fs.chmodSync(root,mode===0o700?0o750:0o700);}
   return value;
  },closeSync(fd){closes++;return fs.closeSync(fd);}});
  assert.throws(()=>unit(ref),kind);assert.equal(read,true);assert.equal(closes,1);
 });
});

test('superseded weekly and Messenger drafts exist only as historical 428 fixtures',()=>{
 const base=fileURLToPath(new URL('../',import.meta.url));
 const fixture=JSON.parse(readFileSync(join(base,'scripts/fixtures/accepted-seven-current-week-forward.json')));
 const drafts=[fixture.forward.at(-1),...fixture.deferred];
 const names=fs.readdirSync(join(base,'supabase/migrations'));
 assert.deepEqual(drafts.map(d=>d.name.slice(0,14)),['20261115205201','20261120002521','20261120010931']);
 for(const d of drafts){
  assert.ok(!names.some(n=>n.slice(0,14)===d.name.slice(0,14)),'Historical draft in active migrations: '+d.name);
  const file=join(base,'scripts/fixtures/current428-archive',d.name+'.fixture');
  assert.equal(fs.lstatSync(file).nlink,1);
  assert.equal(sha(readFileSync(file)),d.sha256);
 }
 assert.equal(names.length,325);
});
