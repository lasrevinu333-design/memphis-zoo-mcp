import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { materializeVerifiedArchive, postgresTextColumnsLineEncoding } from './disaster-recovery-archive.mjs';
import { signBinding, archiveSignatureBinding } from './disaster-recovery-crypto.mjs';
import { encodeProductionBackupTextColumnsDataRow } from './production-backup-pg-dump-command.mjs';
import { storageObjectArchivePath } from './disaster-recovery-storage.mjs';
import { classifyRows, projectVerifiedRows, measureArchive, checkSource } from './current429-storage-metadata.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const buckets = [{id:'internal-bucket',public:'false'},{id:'public-bucket',public:'true'}];
const object = {id,bucket_id:buckets[0].id,name:'private-synthetic-member',owner:null,owner_id:null,metadata:'{"size":4}'};
const inventory = {bucketRecords:buckets.map(({id})=>({id})),objectRecords:[{object_id:id,bucket_id:object.bucket_id,name:object.name,size_bytes:4}]};
const totals = {storage_bucket_count:2,storage_object_count:1,storage_bytes:4};
const sha = value => createHash('sha256').update(value).digest('hex');

for (const [name, owner, ownerId, bucket, expected] of [
  ['private both SQL NULL',null,null,0,'both_null'], ['private legacy owner',id,null,0,'legacy_only'],
  ['private modern owner',null,id,0,'owner_id_only'], ['both same',id,id,0,'both_same'],
  ['public both SQL NULL',null,null,1,'both_null'], ['public owned',id,id,1,'both_same'],
]) test(name,()=>{
  const row={...object,owner,owner_id:ownerId,bucket_id:buckets[bucket].id};
  const summary=classifyRows(buckets,[row],{...inventory,objectRecords:[{...inventory.objectRecords[0],bucket_id:row.bucket_id}]},totals);
  assert.equal(summary.objects_by_visibility_and_owner[bucket?'public':'private'][expected],1);
  assert.equal(summary.original_matches_single_private_double_null,!bucket&&owner===null&&ownerId===null);
  assert.equal(summary.object_bytes,4);
  assert.equal(summary.signed_totals_match,true);
  for (const forbidden of [id,second,object.name,buckets[0].id,buckets[1].id]) assert(!JSON.stringify(summary).includes(forbidden));
});

test('mismatched identity, counts, bytes, nullability and noncanonical owner/public values refuse',()=>{
  const changes = [
    row => {delete row.owner;}, row => {delete row.owner_id;}, row => {row.owner='';},
    row => {row.owner_id='not-a-uuid';}, row => {row.owner=id;row.owner_id=second;},
    row => {row.owner_id=false;}, row => {row.id=second;},row => {row.name+='x';},
    row => {row.bucket_id=buckets[1].id;},row => {row.metadata='{"size":5}';}
  ];
  for (const change of changes) {
    const row={...object};change(row);assert.throws(()=>classifyRows(buckets,[row],inventory,totals));
  }
  for (const p of [null,true,'t','False','0']) assert.throws(()=>classifyRows([{...buckets[0],public:p},buckets[1]],[object],inventory,totals));
  for (const key of Object.keys(totals)) assert.throws(()=>classifyRows(buckets,[object],inventory,{...totals,[key]:0}));
  assert.throws(()=>classifyRows([buckets[0],buckets[0]],[object],inventory,totals));
});

// Use the normal signed archive and DATA readers, a synthetic key and the producer's native wire encoding.
test('branded archive streams through both SQL tables, refuses digest substitutions and signed count disagreements',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'unit-signed-storage-metadata-'));
  const digestKey=randomBytes(32).toString('hex'),keyId='local-only';
  const entries=new Map();
  const encoded = rows => rows.map(row=>encodeProductionBackupTextColumnsDataRow(JSON.stringify(row))+'\n').join('');
  const table=(schema,name,rows,types)=>{
    const data_file='database/'+schema+'.'+name+'.jsonl';entries.set(data_file,encoded(rows));
    return {schema_name:schema,table_name:name,columns:Object.entries(types).map(([name,data_type])=>({name,data_type,generated:'',identity:''})),
      primary_key:['id'],row_count:String(rows.length),data_file,data_encoding:postgresTextColumnsLineEncoding};
  };
  const catalog=[table('public','empty',[],{id:'bigint'}),table('auth','empty',[],{id:'bigint'}),
    table('storage','buckets',buckets,{id:'text',public:'boolean'}),
    table('storage','objects',[object],{id:'uuid',bucket_id:'text',name:'text',owner:'uuid',owner_id:'text',metadata:'jsonb'})];
  const file=storageObjectArchivePath(object.bucket_id,object.name);
  entries.set(file,'unit');
  entries.set('inventory/table-catalog.json',JSON.stringify(catalog)+'\n');
  entries.set('inventory/storage-buckets.json',JSON.stringify(buckets.map(row=>({...row,public:row.public==='true'})))+'\n');
  entries.set('inventory/storage-objects.json',JSON.stringify([{id:object.id,bucket_id:object.bucket_id,name:object.name,file,
    size_bytes:4,sha256:sha('unit'),database_row:{...object,metadata:JSON.parse(object.metadata)}}])+'\n');
  const identity={database_catalog_sha256:sha(entries.get('inventory/table-catalog.json'))};
  const summary={ok:true,format:'memphis-zoo-disaster-recovery.v4',project_ref:'unitunitunitunitunit',source_identity:identity,
    consistent_database_snapshot:true,backed_up_schemas:['public','auth','storage'],table_count:4,database_row_count:3,...totals};
  entries.set('backup-summary.json',JSON.stringify(summary)+'\n');
  const sums=[...entries].map(([name,value])=>sha(value)+'  '+name).join('\n')+'\n';
  entries.set('SHA256SUMS',sums);
  const digest=sha(sums);
  entries.set('archive-signature.json',JSON.stringify({format:'memphis-zoo-disaster-recovery-signature.v1',algorithm:'hmac-sha256',key_id:keyId,
    archive_digest:digest,signature:signBinding(archiveSignatureBinding({archiveDigest:digest,projectRef:summary.project_ref,sourceIdentity:identity,archiveFormat:summary.format}),digestKey)}));
  try {
    for (const [name,value] of entries) { const p=join(folder,name);mkdirSync(dirname(p),{recursive:true});writeFileSync(p,value,{flag:'wx'}); }
    const open=()=>materializeVerifiedArchive({sourceDir:folder,archiveVerifyKey:digestKey,archiveVerifyKeyId:keyId});
    const archive=open();
    try {
      const summary=await projectVerifiedRows(archive,totals);assert.equal(summary.original_matches_single_private_double_null,true);
      await assert.rejects(projectVerifiedRows(archive,{...totals,storage_object_count:2}));
      await assert.rejects(measureArchive(archive));
      await assert.rejects(projectVerifiedRows({},totals));
      // The archive reader seals its synthetic copy read-only. Simulate an external
      // edit of this disposable member without requiring a privileged test process.
      const member = join(archive.directory,'database/storage.objects.jsonl');
      chmodSync(member, 0o600);
      writeFileSync(member, 'changed');
      await assert.rejects(projectVerifiedRows(archive,totals));
    } finally { archive.cleanup(); }
    writeFileSync(join(folder,'inventory/storage-buckets.json'),'[]');assert.throws(open);
  } finally { rmSync(folder,{recursive:true,force:true}); }
});

test('exact signed backup, ledger and approved original profile are mandatory',()=>{
  const binding={archive_digest:'b9af0fe84aea83d1e9143198ee4f0ed00f8c58a338121297ca013fd74ea9191f',
    source_identity:{backup_tool_commit:'75c5ef7badbd4e0298830a53460ec38aaf404c20',backup_tool_tree:'1b68053e55857f2ea8bc8b3eb04cc6e37f2f71dc',
    migration_head:'20261122145828',migration_ledger_count:429,migration_ledger_sha256:'9ecf46a88a43308ec6c0f862ffbf803ae3366ab88f838e276c79dcefc8fd35fc'},
    summary:{format:'memphis-zoo-disaster-recovery.v4',storage_bucket_count:3,storage_object_count:1,storage_bytes:146239}};
  const profile={sourceBinding:binding,source_profile:'immutable-private-fresh-postgres',owner_profile:{id:'immutable-private-current-postgres',actor:'postgres'}};
  checkSource(binding,profile);
  for (const key of Object.keys(binding.source_identity)) {
    const wrong=structuredClone(binding);wrong.source_identity[key]='other';assert.throws(()=>checkSource(wrong,{...profile,sourceBinding:wrong}));
  }
  for(const wrong of [{...binding,archive_digest:'0'.repeat(64)},{...binding,summary:{...binding.summary,storage_object_count:0}}])assert.throws(()=>checkSource(wrong,{...profile,sourceBinding:wrong}));
  assert.throws(()=>checkSource(binding,{...profile,source_profile:'native-text-v4-fresh-supabase-admin'}));
  assert.throws(()=>checkSource(binding,{...profile,owner_profile:{id:profile.owner_profile.id,actor:'other'}}));
});

test('actual workflow expressions isolate metadata scope from hosted/deployment jobs, all earlier routes keep their scope',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/production-backup-migration-rehearsal.yml',import.meta.url),'utf8');
  const job=name=>workflow.split('\n  '+name+':\n')[1].split(/\n  \w+:\n/)[0];
  const predicate=name=>job(name).match(/    if: >-\n\s*\$\{\{ ([\s\S]*?) \}\}/)[1];
  const sign=job('sign_current429_vm').match(/    if: ([^\n]+)/)[1];
  const literal=(field)=>job('rehearse').match(new RegExp(field+': \\$\\{\\{ (.*?) \\}\\}'))[1];
  const github={actor:'lasrevinu333-design',triggering_actor:'lasrevinu333-design',repository:'lasrevinu333-design/memphis-zoo-mcp',
    ref:'refs/heads/codex/custodial-429-rehearsal-preparation',run_attempt:'1',sha:'0'.repeat(40)};
  const standard={backup_run_id:'47982306332',current429_candidate_commit:github.sha,official_local_storage_provider:true,
    private_current429_forward_capture:true,private_context_cost_diagnostic_only:false,private_current428_forward_capture:false};
  const evaluate=(expr,inputs,context={})=>runInNewContext(expr,{inputs,github:{...github,...context},needs:{rehearse:{result:'success'},sign_current429_vm:{result:'success'}},cancelled:()=>false},{timeout:100});
  const restricted=['inspection_rollback','inspection_readback_diagnostic','inspection_release'];
  for(const scope of ['full_candidate','backup_only',...restricted,'target_capture','reviewed_target_capture','inspection_storage_metadata']){
    for(const vm of [false,true]) for(const deploy of [false,true]){
      const inputs={...standard,rehearsal_scope:scope,use_secondary_drive_vm:vm,deploy_current429_if_verified:deploy};
      const diag=scope==='inspection_storage_metadata';
      const expectedRehearsal=vm?(scope==='backup_only'||scope==='inspection_release'||(!deploy&&[...restricted.slice(0,2),'inspection_storage_metadata'].includes(scope))):!restricted.includes(scope)&&!diag;
      assert.equal(evaluate(predicate('rehearse'),inputs),expectedRehearsal);
      assert.equal(evaluate(sign,inputs),vm&&scope!=='inspection_readback_diagnostic'&&!diag);
      assert.equal(evaluate(predicate('apply_current429'),inputs),deploy&&(scope==='backup_only'||(vm&&scope==='inspection_release')));
      assert.equal(evaluate(literal('timeout-minutes'),inputs),diag?20:vm?1140:scope==='backup_only'?350:45);
      if(diag&&expectedRehearsal){
        for(const n of ['CUSTODIAL_BACKEND_PROOF_SECRET','CUSTODIAL_NATIVE_ROUTE_PROOF_SECRET','DEVICE_CREDENTIAL_SECRET','OPS_MANAGER_SESSION_SECRET']){
          const expr=literal('REHEARSAL_'+n);assert.equal(evaluate(expr,inputs),'');
        }
        for(const [k,v] of Object.entries({actor:'other',triggering_actor:'other',run_attempt:'2',repository:'elsewhere',ref:'refs/heads/main'}))assert.equal(evaluate(predicate('rehearse'),inputs,{[k]:v}),false);
        for(const [k,v] of Object.entries({backup_run_id:'0',current429_candidate_commit:'other',official_local_storage_provider:false,private_current429_forward_capture:false,private_current428_forward_capture:true,private_context_cost_diagnostic_only:true}))assert.equal(evaluate(predicate('rehearse'),{...inputs,[k]:v}),false);
      }
    }
  }
  const source=job('rehearse');
  const before=source.indexOf('timeout --signal=TERM --kill-after=10s 180s node scripts/current429-storage-metadata.mjs');
  const fallback=source.indexOf('node scripts/run-private-backup-only-rehearsal.mjs --dispatch');
  assert(before>source.indexOf('open_current429_vm_scratch')&&before>source.indexOf('source-binding')&&before<fallback);
  assert.match(source.slice(before,fallback),/\n            exit 0\n/);
  assert.match(source,/trap cleanup EXIT/);
  assert.match(source,/success\(\) && inputs.rehearsal_scope == 'inspection_storage_metadata'/);
  assert.match(source,/failure\(\) && inputs.rehearsal_scope == 'inspection_storage_metadata'/);
  assert.match(source,/always\(\) && inputs.rehearsal_scope != 'inspection_storage_metadata'/);
  assert.match(source,/if: inputs.use_secondary_drive_vm && inputs.rehearsal_scope != 'inspection_storage_metadata'\n        run: \|\n          node --input-type=module/);
});
