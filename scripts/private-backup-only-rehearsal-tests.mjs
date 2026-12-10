import {withRehearsalContext} from './fixtures/rehearsal-shell-source.mjs';
import test from 'node:test';
import {removeCurrentBoundedOrdinaryConsumerSource} from './immutable-current-bounded-stage-source.mjs';
import {removeOrdinaryProgressObservations} from './immutable-ordinary-progress-source-proof.mjs';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,openSync,fsyncSync,closeSync,mkdtempSync,readdirSync,rmSync,existsSync,mkdirSync,symlinkSync,renameSync,chmodSync,lstatSync} from 'node:fs';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import {PG_IMAGE,privatePostgresProcessDiagnostic,selectPrivateProfile,freshIntentEnvelope,assertOwnedPg,assertPrivateResult,safeSourcePreparationFailure,originalOwnerMetadataDiagnostics,targetCreationOperation,targetCreationMetadata,classifyPinnedPostgresPullFailure,privateSubprocessOperation} from './run-private-backup-only-rehearsal.mjs';
import {stageOwnedStorageWorker,verifyOwnedDiagnosticBinding,storageWorkerActor,assertPrivatePgOwnerProfile,assertPinnedPgResources,pinnedPgMemory,pinnedPgRestoreMemory,privatePgPortIsolation,resourceProfile,assertPrivatePgNetwork,assertPrivateNetworkMembers,privateRestoreFailureDiagnostic,privateRestoreStreamDiagnostic,privateRestoreStageDiagnostic,projectPrivateRestoreDiagnostic,readPrivateRestoreDiagnostics,exactPrivateRestoreInvocation,privateEvidenceFile,privateEvidenceReceipt,safeStartupFailure,hostMemoryAvailability,hostStartupDiagnostic,hostStageDiagnostic,nativeClientFailureGuard,withOwnedNativeClient,ownedHostStartupRecorder,selectedMode,STORAGE_CREDENTIAL_NONSECRET_SQL,stable,IMAGE} from './run-official-local-storage-rehearsal.mjs';
import {captureVerifiedOriginalRestoreIntent} from './disaster-recovery-crypto.mjs';
import {captureVerifiedImmutableFreshRestoreIntent} from './immutable-private-fresh-restore-intent.mjs';
import {diskScratchArchiveDigest,secondaryVmIntentMs,storageGateDeadline} from './run-official-local-storage-rehearsal.mjs';
const key='offline-fixture-independent-intent-key-32bytes',keyId='fixture';
const binding={archive_digest:'a'.repeat(64),source_identity_sha256:'b'.repeat(64),project_ref:'a'.repeat(20),
  source_identity:{migration_head:'20261111161430',release:{release_id:'original-release',backend_commit:'c'.repeat(40),
    frontend_commit:'d'.repeat(40),migration_head:'20260920010000',migration_manifest_sha256:'e'.repeat(64)}}};
const names=['employee_message_original_outcomes','group_original_creations'];
const source=()=>({selection:{privateTables:names.map(table_name=>({schema_name:'custodial_release_identity',table_name}))}});
test('private selection is exact; new namespace names never substitute',()=>{
  assert.equal(selectPrivateProfile(source()),'private');assert.equal(selectPrivateProfile({selection:{privateTables:[]}}),'native');
  for(const values of [[names[0]],[...names,'other'],[names[0],names[0]],['custodial_employment']])
    assert.throws(()=>selectPrivateProfile({selection:{privateTables:values.map(table_name=>({table_name}))}}));
});
test('the current signed restore worker inherits the GitHub run marker through the closed child environment',()=>{
  const runner=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
  const start=runner.indexOf('const secretEnv={');
  const end=runner.indexOf('\n    requireOwnerProfile();',start);
  assert.ok(start>=0&&end>start);
  const makeEnvironment=new Function('baseEnv','process','archive','key','keyId','envelope','source','contextDiagnosticOnly',
    runner.slice(start,end)+'\nreturn secretEnv;');
  const fixtureProcess={env:{GITHUB_ACTIONS:'true',GITHUB_RUN_ID:'123',UNRELATED_ENV:'omitted'}};
  const env=makeEnvironment({},fixtureProcess,{directory:'fixture'},key,keyId,{}, {sourceBinding:binding},false);
  const child=spawnSync(process.execPath,['-e',`console.log(JSON.stringify({
    hosted:process.env.GITHUB_ACTIONS, run:process.env.GITHUB_RUN_ID,
    scope:process.env.REHEARSAL_SCOPE, provider:process.env.OFFICIAL_LOCAL_STORAGE_PROVIDER,
    unrelated:process.env.UNRELATED_ENV,
  }));`],{env,encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);
  assert.deepEqual(JSON.parse(child.stdout),{hosted:'true',run:'123',scope:'backup_only',provider:'true'});
});
test('fresh intent preserves separate runtime and schema identities; no retry or resume',()=>{
  const e=freshIntentEnvelope(binding,key,keyId);
  const verified=captureVerifiedOriginalRestoreIntent(e,key,keyId);
  assert.equal(verified.target_migration_head,'20261111161430');assert.equal(verified.target_release_identity.migration_head,'20260920010000');
  assert.equal(verified.authority_generation,1);assert.equal(verified.retry_of_restore_id,null);assert.equal(verified.resume_after_verification,false);
  assert.notEqual(freshIntentEnvelope(binding,key,keyId).intent.restore_id,e.intent.restore_id);
  const issued=new Date('2026-11-21T00:00:00.000Z');
  const short=freshIntentEnvelope(binding,key,keyId,issued);
  const long=freshIntentEnvelope(binding,key,keyId,issued,6*60*60*1000);
  assert.equal(short.intent.expires_at,'2026-11-21T01:00:00.000Z');
  assert.equal(long.intent.expires_at,'2026-11-21T06:00:00.000Z');
  assert.equal(long.intent.resume_after_verification,false);
  assert.throws(()=>freshIntentEnvelope(binding,key,keyId,issued,5*60*60*1000),/Closed disposable rehearsal intent lifetime/);
  assert.throws(()=>freshIntentEnvelope(binding,key,keyId,issued,secondaryVmIntentMs),/Closed disposable rehearsal intent lifetime/);
  const vmEnvelope=freshIntentEnvelope({...binding,archive_digest:diskScratchArchiveDigest},key,keyId,issued,secondaryVmIntentMs);
  assert.equal(vmEnvelope.intent.expires_at,'2026-11-21T20:00:00.000Z');
  assert.equal(vmEnvelope.intent.resume_after_verification,false);
});
test('intent signature rejects tampering and wrong key',()=>{
  for(const field of ['archive_digest','target_project_ref','target_migration_head','authority_generation','resume_after_verification']){
    const e=freshIntentEnvelope(binding,key,keyId);e.intent[field]=field==='resume_after_verification'?true:'changed';
    assert.throws(()=>captureVerifiedOriginalRestoreIntent(e,key,keyId));
  }
  assert.throws(()=>captureVerifiedOriginalRestoreIntent(freshIntentEnvelope(binding,key,keyId),'different-key-'.repeat(4),keyId));
});
test('fresh branded capture cannot accept public forged archive',()=>{
  assert.throws(()=>captureVerifiedImmutableFreshRestoreIntent({verifiedArchive:binding,
    originalIntentEnvelope:freshIntentEnvelope(binding,key,keyId),intentVerifyKey:key,intentVerifyKeyId:keyId}));
});
const identity={id:'1'.repeat(64),name:'mz_schema_rebuild_123',owner:'a'.repeat(32),ownerProfile:{id:'immutable-private-current-postgres',actor:'postgres'},networkId:'2'.repeat(64),networkName:'mz_schema_rebuild_123_private_'+'a'.repeat(32)};
const pg=()=>({Id:identity.id,Name:'/'+identity.name,Config:{Image:PG_IMAGE,ExposedPorts:{'5432/tcp':{}},Labels:{'custodial.private-backup-rehearsal':identity.owner,'custodial.private-owner-profile':identity.ownerProfile.id,'custodial.private-owner-actor':identity.ownerProfile.actor}},
  HostConfig:{PortBindings:{},PublishAllPorts:false,NetworkMode:identity.networkName},State:{Running:true},NetworkSettings:{Ports:{'5432/tcp':null},Networks:{[identity.networkName]:{NetworkID:identity.networkId,IPAddress:'172.20.0.2'}}}});
test('owned target validates exact ID/image/label/network, never published ports',()=>{
  assert.equal(assertOwnedPg(pg(),identity),'172.20.0.2');
  for(const change of [p=>p.Id='3'.repeat(64),p=>p.Config.Image='postgres:latest',p=>p.Config.Labels={},p=>p.State.Running=false,
    p=>p.NetworkSettings.Ports['5432/tcp']=[{HostIp:'127.0.0.1',HostPort:'1234'}],
    p=>p.NetworkSettings.Ports['5432/tcp']=[{HostIp:'0.0.0.0',HostPort:'5432'}],
    p=>p.NetworkSettings.Networks[identity.networkName].NetworkID='wrong',p=>p.NetworkSettings.Networks[identity.networkName].IPAddress='localhost']){
    const p=pg();change(p);assert.throws(()=>assertOwnedPg(p,identity));
  }
});
function resultFixture(){
  const e=freshIntentEnvelope(binding,key,keyId);
  const s={...source(),sourceBinding:{...binding,summary:{table_count:365,database_row_count:1234,storage_object_count:1}}};
  const r={ok:true,restore_id:e.intent.restore_id,authority_generation:1,database_only:true,mutations_paused:true,
    state:'PAUSED_RECONCILIATION',database_tables:365,database_rows:1234,complete_restore:false,resume_allowed:false,
    retry_allowed:false,rerun_import_allowed:false,archive_digest:binding.archive_digest,
    original_data_readback:{private_data:{state:'MATCH',tables:names.map(table_name=>({table_name,state:'MATCH'}))},ordinary_data:{state:'MATCH'},storage_data:{status:'MATCH'}},
    authority_observation:{outcome:'AUTHORITY_COMPLETION_OBSERVED'},
    authority_data_readback:{schema:'custodial.immutable-private-post-authority-data-readback.v1',state:'MATCH',
      private_data:{state:'MATCH'},ordinary_data:{state:'SOURCE_TRANSFORMATION_VERIFIED'},storage_data:{status:'MATCH'},
      comparison_only:true,metadata_only:true,complete_restore:false,resume_allowed:false,retry_allowed:false,
      rerun_import_allowed:false,inventory_acknowledged:false,effects:false},storage:{provider_verified:true,object_bytes_verified:true,
      metadata_and_ownership_verified:true,scope:'OFFICIAL_LOCAL_FILE_BACKEND_SAME_ORIGINAL',production_provider_verified:false,
      owner_access_probes:[{status:'VERIFIED_CURRENT_RESTORED_ROLE_BOUNDARY'}]}};
  return {e,s,r};
}
test('success requires private/ordinary/storage readback plus provider and held state',()=>{
  let {e,s,r}=resultFixture();assert.equal(assertPrivateResult(r,s,e.intent),true);
  for(const mutate of [r=>r.original_data_readback.private_data.state='DIFFERENT',r=>r.original_data_readback.private_data.tables.pop(),
    r=>r.original_data_readback.ordinary_data.state='UNSUPPORTED',r=>r.original_data_readback.storage_data.status='DIFFERENT',
    r=>r.storage.provider_verified=false,r=>r.storage.object_bytes_verified=false,r=>r.storage.owner_access_probes=[],
    r=>r.storage.production_provider_verified=true,r=>r.authority_observation.outcome='UNKNOWN',r=>r.database_tables--,
    r=>r.resume_allowed=true,r=>r.state='READY',r=>r.authority_data_readback.private_data.state='DIFFERENT',r=>r.authority_data_readback.ordinary_data.state='CURRENT_TARGET_SOURCE_REQUIRES_OWNER_CHECK']){
    const {e,s,r}=resultFixture();mutate(r);assert.throws(()=>assertPrivateResult(r,s,e.intent));
  }
});
test('workflow dispatches authenticated private selection before native target and bypasses legacy cleanup',()=>{
  const w=withRehearsalContext(readFileSync(new URL('../.github/workflows/production-backup-migration-rehearsal.yml',import.meta.url),'utf8'));
  const start=w.indexOf('node scripts/run-private-backup-only-rehearsal.mjs --dispatch'),native=w.indexOf('          docker pull "$image"');
  assert.ok(start>0&&native>start);const branch=w.slice(start,native);
  assert.match(branch,/--dispatch \| tee -a "\$receipt"; then exit 0; else status=\$\?; fi/);
  assert.match(branch,/test "\$status" = 3/);
  assert.ok(w.indexOf('source-binding')<start);assert.ok(w.indexOf('restore:prepare-isolated')>native);
  const cleanup=w.slice(w.indexOf('          cleanup() {'),w.indexOf('          trap cleanup EXIT'));
  assert.match(cleanup,/if test "\$\{private_route_active:-false\}" = true; then\s+trap - EXIT\s+exit "\$status"\s+fi\s+for owned_pid/);
  assert.ok(w.indexOf('private_route_active=true')<w.indexOf('trap cleanup EXIT'));
  assert.match(w,/python3 scripts\/extract-rehearsal-archive.py/);
  assert.doesNotMatch(w,/tar -C \"\$backup_dir\" -xzf/);
  assert.ok(branch.indexOf('test "$status" = 3')<branch.indexOf('private_route_active=false'));
});
test('the secondary VM verification precedes decryption, with hosted signing and SQL apply',()=>{
  const workflow=withRehearsalContext(readFileSync(new URL('../.github/workflows/production-backup-migration-rehearsal.yml',import.meta.url),'utf8'));
  const [vmJob,hostedJobs]=workflow.split('\n  sign_current429_vm:');
  const [signJob,applyJob]=hostedJobs.split('\n  apply_current429:');
  assert.match(vmJob,/github\.run_attempt == '1' && inputs\.backup_run_id == '47982306332'/);
  assert.match(vmJob,/inputs\.current429_candidate_commit == github\.sha/);
  const prepare=vmJob.indexOf('open_current429_vm_scratch');
  assert.ok(prepare>0&&prepare<vmJob.indexOf('openssl enc -d'));
  const memoryProbe=vmJob.indexOf("requirePinnedPgRestoreMemory('immutable-private-fresh-postgres'");
  assert.ok(memoryProbe>0&&memoryProbe<vmJob.indexOf('actions/download-artifact@'));
  assert.match(vmJob,/if: "!inputs\.use_secondary_drive_vm && \(inputs\.rehearsal_scope/);
  assert.match(signJob,/runs-on: ubuntu-24\.04/);
  assert.ok(signJob.indexOf('current429-vm-cleanup.json"')<signJob.indexOf('release:migrations:attest-rehearsal'));
  assert.match(applyJob,/runs-on: ubuntu-24\.04/);
  assert.match(applyJob,/needs\.sign_current429_vm\.result == 'success'/);
  assert.doesNotMatch(vmJob,/SUPABASE_MIGRATION_DB_URL/);
});
test('VM scratch rejects pre-existing mounts and inconclusive mount probes', () => {
  const path = new URL('./current429-vm-scratch.sh', import.meta.url).pathname;
  const source = readFileSync(path, 'utf8');
  for (const target of ['/mnt/docker', '/var/lib/containerd']) {
    const guard = 'require_current429_unmounted ' + target + ' || return 1';
    assert.ok(source.indexOf(guard) < source.indexOf('vm_scratch="$(mktemp'));
    assert.ok(source.indexOf(guard) >= 0 && source.lastIndexOf(guard) > source.indexOf('close_current429_vm_scratch()'));
  }
  const probe = 'source "$1"; mountpoint() { return "$PROBE_STATUS"; }; require_current429_unmounted /fixture';
  for (const [code, expected] of [[32, 0], [0, 1], [1, 1], [127, 1]]) {
    const run = spawnSync('bash', ['-ec', probe, 'test', path], { env: { PROBE_STATUS: String(code) } });
    assert.equal(run.status, expected, run.stderr.toString());
  }
});

test('only the secondary VM gets extra schema replay time and uses the same isolated adapter',()=>{
  const runner=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
  const start=runner.indexOf('const schemaReplayTimeoutMs =');
  const end=runner.indexOf("if(requireOwnerProfile().id",start);
  assert.ok(start>0&&end>start);
  const replay=new Function('secondaryVm','run','secretEnv','schemaDatabaseUrl','process',
    `return (async () => { ${runner.slice(start,end)} })();`);
  const ownTarget='postgresql://supabase_admin:fixture@127.0.0.1:45678/mz_schema_rebuild_1';
  return Promise.all([[true,900000],[false,300000]].map(([vm,timeout])=>{
    const run=async (executable,args,options)=>{
      assert.equal(executable,process.execPath);
      assert.deepEqual(args,['scripts/restore-isolated-event-owner-schema.mjs']);
      assert.deepEqual(options,{env:{SUPABASE_DB_URL:ownTarget},timeout,diagnosticOperation:'RESTORE_AUTHENTICATED_SCHEMA'});
    };
    return replay(vm,run,{},ownTarget,process);
  }));
});
test('new runner has no hydration, legacy intent producer or migration invocation',()=>{
  const s=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(s,/['"](?:--publish|-p|restore:prepare-isolated|restore:intent|release:migrations:apply)['"]/);
  assert.match(s,/captureVerifiedImmutableFreshRestoreIntent\(\{verifiedArchive:archive/);
  assert.ok(s.indexOf('await prepareVerifiedImmutableBootstrapSource(archive)')<s.indexOf("phase='create_owned_target'"));
  assert.match(s,/closeOwnedRelay\(relay,sockets/);assert.match(s,/await Promise.allSettled\(\[\.\.\.pendingConnections\]\)/);
  assert.match(s,/database_restore_outcome|disposable_database_restore_outcome/);
});

test('source preparation failure exposes only exact closed code and phase, never operands',()=>{
  const error={code:'IMMUTABLE_BOOTSTRAP_SOURCE_UNAVAILABLE',source_phase:'ORIGINAL_REGISTRY',message:'private fixture',actual:'private fixture'};
  assert.deepEqual(safeSourcePreparationFailure(error),{code:error.code,source_phase:'ORIGINAL_REGISTRY'});
  assert.equal(safeSourcePreparationFailure({...error,source_phase:'private fixture'}),null);
  assert.equal(safeSourcePreparationFailure({...error,code:'other'}),null);
  assert.equal(safeSourcePreparationFailure({get code(){throw Error('must not invoke')}}),null);
});

test('signed owner diagnostic emits only fixed identities, bounded owner enums and hashes',()=>{
  const marker='private SQL must not escape';
  const inventory={'inventory/original-guards.json':JSON.stringify([{owner:'postgres',definition:marker,prosrc:marker},
    {owner:marker,definition:marker,prosrc:marker}]),'inventory/original-relations.json':JSON.stringify([
    {schema_name:'custodial_release_identity',table_name:'group_original_creations',owner_name:'postgres'}]),
    'inventory/original-acls.json':JSON.stringify({routines:[{kind:'FUNCTION',identity:'custodial_release_identity.guard_group_original_creation()',owner_name:'postgres',prosecdef:true,grants:marker}],namespaces_columns:[{kind:'SCHEMA',schema_name:'custodial_release_identity',owner_name:'postgres',grants:marker}]})};
  const result=originalOwnerMetadataDiagnostics(inventory);
  assert.equal(result.guards[0].owner,'postgres');assert.equal(result.guards[1].owner,'OTHER_OR_MISSING');
  assert.match(result.guards[0].definition_sha256,/^[a-f0-9]{64}$/);assert.equal(result.admission_changed,false);
  assert.equal(result.release_identity_namespace_owner,'postgres');
  assert.equal(result.recipe_function_count,25);assert.equal(new Set(result.recipe_functions.map(r=>r.identity)).size,25);
  assert.equal(result.recipe_functions[0].owner,'postgres');
  assert.equal(result.recipe_functions[0].owner_evidence,'EXACT_ACL_MATCH');
  assert.equal(result.recipe_functions[1].owner_evidence,'MISSING');
  assert.equal(result.recipe_functions[1].owner,'OTHER_OR_MISSING');
  assert.ok(result.recipe_functions.every(r=>r.security_definer==='NOT_REPRESENTED_IN_ACL_INVENTORY'));
  assert.equal(result.restore_control.role,'TARGET_CREATED_RESTORE_CONTROL');
  assert.equal(result.restore_control.source_inventory_match_count,0);
  assert.equal(JSON.stringify(result).includes(marker),false);
  const acls=JSON.parse(inventory['inventory/original-acls.json']);
  acls.routines.push({...acls.routines[0],owner_name:marker});
  inventory['inventory/original-acls.json']=JSON.stringify(acls);
  const duplicate=originalOwnerMetadataDiagnostics(inventory).recipe_functions[0];
  assert.equal(duplicate.owner_evidence,'AMBIGUOUS');assert.equal(duplicate.owner,'OTHER_OR_MISSING');
  assert.equal(duplicate.acl_match_count,2);
  acls.routines.shift();inventory['inventory/original-acls.json']=JSON.stringify(acls);
  assert.equal(originalOwnerMetadataDiagnostics(inventory).recipe_functions[0].owner,'OTHER_OR_MISSING');
  acls.routines=result.recipe_functions.map(({identity},i)=>({kind:'FUNCTION',identity,owner_name:i%2?'supabase_admin':'postgres'}));
  inventory['inventory/original-acls.json']=JSON.stringify(acls);
  const complete=originalOwnerMetadataDiagnostics(inventory);
  assert.ok(complete.recipe_functions.every((r,i)=>r.acl_match_count===1&&r.owner_evidence==='EXACT_ACL_MATCH'&&r.owner===(i%2?'supabase_admin':'postgres')));
  assert.deepEqual(complete.recipe_functions.map(r=>r.identity),result.recipe_functions.map(r=>r.identity));
});


test('Storage worker exact owner contracts reject relabeling and arbitrary role inputs',()=>{
  const legacy={id:'immutable-private-legacy-supabase-admin',actor:'supabase_admin'};
  const current={id:'immutable-private-current-postgres',actor:'postgres'};
  assert.equal(storageWorkerActor('native-text-v4-fresh-supabase-admin'),'supabase_admin');
  assert.equal(storageWorkerActor('immutable-private-fresh-supabase-admin',legacy),'supabase_admin');
  assert.equal(storageWorkerActor('immutable-private-fresh-postgres',current),'postgres');
  assert.equal(resourceProfile('immutable-private-fresh-postgres').work_ms,19800000);
  const vm=resourceProfile('immutable-private-fresh-postgres',true);
  assert.equal(vm.work_ms,18*60*60*1000);
  assert.ok(vm.work_ms+60*60*1000<secondaryVmIntentMs);
  assert.throws(()=>resourceProfile('immutable-private-fresh-supabase-admin',true));
  assert.throws(()=>resourceProfile('immutable-private-fresh-postgres','true'));
  assert.equal(resourceProfile('immutable-private-fresh-supabase-admin').work_ms,1800000);
  for(const [profile,owner] of [
    ['native-text-v4-fresh-supabase-admin',current],['immutable-private-fresh-supabase-admin',current],
    ['immutable-private-fresh-postgres',legacy],['immutable-private-fresh-postgres',{...current,actor:'supabase_admin'}],
    ['immutable-private-fresh-postgres',{...current,extra:true}],['caller-profile',current],['immutable-private-fresh-postgres',undefined],
  ])assert.throws(()=>storageWorkerActor(profile,owner));
});
test('Storage gate retains the host deadline through the secondary VM import and readbacks',()=>{
  const start=Date.parse('2026-12-07T00:00:00.000Z'),hour=3600000;
  const time=ms=>new Date(start+ms).toISOString();
  const input={source_profile:'immutable-private-fresh-postgres',secondary_vm:true,work_deadline_ms:start+18*hour,
    intent:{archive_digest:diskScratchArchiveDigest,approved_at:time(0),expires_at:time(secondaryVmIntentMs)}};
  for(const elapsed of [1000,5.5*hour,10*hour,18*hour-1])
    assert.equal(storageGateDeadline(input,start+elapsed),input.work_deadline_ms);
  assert.throws(()=>storageGateDeadline(input,input.work_deadline_ms));
  for(const drift of [{secondary_vm:undefined},{secondary_vm:'true'},{secondary_vm:false},
    {source_profile:'immutable-private-fresh-supabase-admin'},{work_deadline_ms:start+18*hour+1},
    {work_deadline_ms:NaN},{intent:{...input.intent,archive_digest:'0'.repeat(64)}},
    {intent:{...input.intent,expires_at:time(6*hour)}}])assert.throws(()=>storageGateDeadline({...input,...drift},start));
  for(const profile of ['native-text-v4-fresh-supabase-admin','immutable-private-fresh-supabase-admin','immutable-private-fresh-postgres']){
    const work=resourceProfile(profile).work_ms;
    const ordinary={source_profile:profile,secondary_vm:false,work_deadline_ms:start+work,
      intent:{approved_at:time(0),expires_at:time(6*hour)}};
    assert.equal(storageGateDeadline(ordinary,start+1),start+work);
    assert.equal(storageGateDeadline({...ordinary,intent:{...ordinary.intent,expires_at:time(5000)}},start+1),start+5000);
    assert.throws(()=>storageGateDeadline({...ordinary,work_deadline_ms:start+work+1},start));
  }
  const source=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
  assert.match(source,/const input=\{secondary_vm:secondaryVm,work_deadline_ms:deadline,/);
  const gate=source.slice(source.indexOf('async function containerGate(){'),source.indexOf('async function host(){'));
  assert.match(gate,/const deadline=storageGateDeadline\(input\);/);
  assert.doesNotMatch(gate,/resourceProfile\(input\.source_profile\)/);
});
test('only the secondary VM uses rollback proof limits for its isolated table comparison',async()=>{
  const {restoreCurrent429ProofBudgets}=await import('./current428-rollback-target.mjs');
  const source=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
  const start=source.indexOf('        const baseline=await readCurrent428RestoredBaseline(');
  const end=source.indexOf("        assert.equal((await reader.query('rollback')).command",start);
  assert.ok(start>source.indexOf("await reader.query('begin isolation level serializable read only')")&&end>start);
  assert.match(source.slice(source.lastIndexOf('const reader=new pg.Client',start),start),/statement_timeout:60000/);
  const body=source.slice(start,end);
  const run=new Function('reader','secondaryVm','restoreCurrent429ProofBudgets','readCurrent428RestoredBaseline',
    'readCurrent428PreservedRows','archive','bootstrapSource','result','return (async()=>{'+body+'})()');
  for(const vm of [true,false]){
    const calls=[];
    const reader={query:async sql=>{calls.push(sql);}};
    const archive={};
    await run(reader,vm,restoreCurrent429ProofBudgets,async()=>{calls.push('baseline');},async input=>{
      assert.equal(input.client,reader);assert.equal(input.archive,archive);calls.push('compare');
    },archive,{},{});
    assert.deepEqual(calls,vm?['baseline',"set local lock_timeout='5s'","set local statement_timeout='180s'",'compare']:['baseline','compare']);
    await assert.rejects(run(reader,vm,restoreCurrent429ProofBudgets,async()=>{},async()=>{throw Error('comparison refused');},archive,{},{}),/comparison refused/);
  }
});
test('private Docker ownership is tied to source profile and rejects missing or mixed labels',()=>{
  assert.equal(assertPrivatePgOwnerProfile(pg(),identity.ownerProfile),true);
  for(const mutate of [
    p=>delete p.Config.Labels['custodial.private-owner-profile'],p=>p.Config.Labels['custodial.private-owner-actor']='supabase_admin',
    p=>p.Config.Labels['custodial.private-owner-profile']='immutable-private-legacy-supabase-admin',
    p=>p.Config.Labels['custodial.private-backup-rehearsal']='unowned',p=>delete p.NetworkSettings.Ports,
    p=>p.NetworkSettings.Ports['5432/tcp']=[{HostIp:'127.0.0.1',HostPort:'5432'}],
  ]){const value=pg();mutate(value);assert.throws(()=>assertPrivatePgOwnerProfile(value,identity.ownerProfile));}
  assert.throws(()=>assertOwnedPg(pg(),{...identity,ownerProfile:undefined}));
});
test('only authenticated owner selects DATA actor; administrator schema replay stays separate',()=>{
  const runner=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
  assert.match(runner,/ownerProfile=readVerifiedImmutableBootstrapOwnerProfile\(bootstrapSource,archive\)/);
  assert.match(runner,/secretEnv.SUPABASE_DB_URL='postgresql:\/\/'\+requireOwnerProfile\(\).actor/);
  assert.match(runner,/env:\{\.\.\.secretEnv,SUPABASE_DB_URL:schemaDatabaseUrl\}/);
  assert.match(runner,/assertPrivatePgOwnerProfile\(value,ownerProfile\)/);
  const worker=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
  assert.match(worker,/context.rows\[0\].session_user===expectedActor && context.rows\[0\].current_user===expectedActor/);
  assert.match(worker,/assertPrivatePgOwnerProfile\(pg,a.owner_profile\)/);
  assert.match(worker,/assertPrivatePgOwnerProfile\(boundedPg,a.owner_profile\)/);
  assert.match(worker,/const selectedStorage=officialStorageForArchive\(s.archive_digest,a.source_profile,typed\)/);
  assert.match(worker,/DB_MIGRATIONS_FREEZE_AT:selectedStorage.freezeAt/);
  assert.match(worker,/freezeAt:supportedOfficialStartupMigration\(rows,profile\)/);
});


test('private parent admits exactly one internal owned network and provider borrows it',()=>{
  const netIdentity={networkId:identity.networkId,networkName:identity.name+'_private_'+identity.owner,owner:identity.owner,
    pgid:identity.id,pgName:identity.name,address:'172.20.0.2'};
  const network={Id:netIdentity.networkId,Name:netIdentity.networkName,Internal:true,
    Labels:{'custodial.private-backup-rehearsal':identity.owner},Containers:{[identity.id]:{Name:identity.name,IPv4Address:'172.20.0.2/16'}}};
  assert.equal(assertPrivatePgNetwork(network,netIdentity),true);
  assert.equal(assertPrivateNetworkMembers(network,netIdentity),true);
  const provider='f'.repeat(64),attached=structuredClone(network);attached.Containers[provider]={Name:'owned_provider',IPv4Address:'172.20.0.3/16'};
  assert.equal(assertPrivateNetworkMembers(attached,netIdentity,provider),true);
  assert.throws(()=>assertPrivateNetworkMembers(attached,netIdentity));
  delete attached.Containers[provider];assert.equal(assertPrivateNetworkMembers(attached,netIdentity),true);
  for(const mutate of [n=>n.Internal=false,n=>n.Id='b'.repeat(64),n=>n.Name+='other',n=>n.Labels={},
    n=>n.Containers[identity.id].Name='other',n=>n.Containers[identity.id].IPv4Address='172.20.0.9/16',
    n=>delete n.Containers[identity.id],n=>n.Containers['e'.repeat(64)]={Name:'foreign'}]){
    const value=structuredClone(network);mutate(value);assert.throws(()=>assertPrivateNetworkMembers(value,netIdentity));
  }
  const value=pg();value.NetworkSettings.Networks.foreign={NetworkID:'e'.repeat(64),IPAddress:'172.21.0.2'};
  assert.throws(()=>assertOwnedPg(value,identity));
  const runner=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
  assert.match(runner,/assertPrivatePgNetwork\(JSON.parse\(await docker\(\['network','inspect',networkId\],options\)\)\[0\],networkIdentity\)/);
});

test('private cleanup only removes provider, including uncertain birth; borrowed network remains',async()=>{
  const worker=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
  const start=worker.indexOf("      if(!cid){const candidates="),end=worker.indexOf('    }catch(e){cleanupFailure=e;failure??=e;}',start);
  assert.ok(start>0&&end>start);const body=worker.slice(start,end);
  const provider='d'.repeat(64),pgid=identity.id,namespace='mz_schema_rebuild_storage_fixture';
  const privateNetwork={networkId:identity.networkId,networkName:identity.name+'_private_'+identity.owner,owner:identity.owner,
    pgid,pgName:identity.name,address:'172.20.0.2'};
  const network={Id:privateNetwork.networkId,Name:privateNetwork.networkName,Internal:true,
    Labels:{'custodial.private-backup-rehearsal':identity.owner},Containers:{[pgid]:{Name:identity.name,IPv4Address:'172.20.0.2/16'}}};
  const inspect={Id:provider,ImageId:'sha256:'+'e'.repeat(64),Config:{Labels:{'custodial.owner':namespace},Image:IMAGE}};
  for(const initialCid of [null,provider]){
    const calls=[];const run=async args=>{calls.push(args);
      if(args[1]==='inspect')return JSON.stringify(inspect);
      if(args[1]==='network'&&args[2]==='inspect')return JSON.stringify([network]);
      if(args[1]==='ps'&&args.includes('--no-trunc'))return provider;
      return '';
    };
    const invoke=new Function('ports',`const {run,namespace,verifiedImageId,inspectFormat,providerImage,privateNetwork,networkId,network,pgid,assertPrivateNetworkMembers,insist}=ports;
      let cid=ports.cid,serviceAbsent=false,borrowedNetworkRetained=false,networkAbsent=false;const failure=null;
      return (async()=>{${body};return {serviceAbsent,borrowedNetworkRetained,networkAbsent};})();`);
    const result=await invoke({run,namespace,verifiedImageId:inspect.ImageId,inspectFormat:'fixed',providerImage:IMAGE,privateNetwork,
      networkId:privateNetwork.networkId,network:privateNetwork.networkName,pgid,assertPrivateNetworkMembers,
      insist:(condition,message)=>assert.ok(condition,message),cid:initialCid});
    assert.deepEqual(result,{serviceAbsent:true,borrowedNetworkRetained:true,networkAbsent:false});
    assert.ok(calls.some(args=>args[1]==='rm'&&args[3]===provider));
    assert.ok(calls.filter(args=>args[1]==='network').every(args=>args[2]==='inspect'));
  }
  const exportPattern=worker.match(/for\(const name of readdirSync\(custody\)\)if\(\/(.+)\/\.test\(name\)\)copyFileSync/);
  assert.ok(exportPattern,'original custody export filter present');
  const accepted=new RegExp(exportPattern[1]);
  for(const file of ['PINNED_OFFICIAL_IMAGE_METADATA.json','PINNED_OFFICIAL_MIRROR_METADATA.json'])
    assert.equal(accepted.test(file),true);
  for(const file of ['PINNED_OFFICIAL_providerImage_METADATA.json','provider.env','../PINNED_OFFICIAL_IMAGE_METADATA.json'])
    assert.equal(accepted.test(file),false);
  const privateCreation=worker.slice(worker.indexOf('    if(!privateNetwork){'),worker.indexOf("    await run(['docker','pull',providerImage]"));
  assert.match(privateCreation,/if\(!privateNetwork\).*network','create/s);
  assert.match(privateCreation,/else assertPrivateNetworkMembers/);
  assert.match(worker,/insist\(!relayClosing,'Relay inspection refused after cleanup starts.'\)/);
  assert.match(worker,/seconds:10,abortSignal:relayInspectionController.signal/);
  assert.ok(worker.indexOf('relayClosing=true;relayInspectionController.abort()')<worker.indexOf('await Promise.allSettled([...relayPending])'));
  assert.ok(worker.indexOf('await Promise.allSettled([...relayPending])')<worker.indexOf("await run(['docker','rm','-f',cid]"));
});

const privateSentinels=['PII_Ada_Fixture_731','SELECT private_note FROM private_table','fixture-password-DO-NOT-EXPORT',
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmaXh0dXJlIn0.syntheticToken123','postgresql://fixture-user:fixture-password@private.invalid/db'];
const assertNoPrivate=value=>{const text=typeof value==='string'?value:JSON.stringify(value);
  for(const sentinel of privateSentinels)assert.equal(text.includes(sentinel),false);};
test('private errors and catalog receipts never export PII, SQL, tokens, configs or stack operands',()=>{
  const payload=privateSentinels.join('\n'),raw=Buffer.from(payload);
  const digest=createHash('sha256').update(raw).digest('hex');
  assert.deepEqual(privateRestoreStreamDiagnostic(raw),{classification:'PRIVATE_SUBPROCESS_STREAM_WITHHELD',bytes:raw.length,sha256:digest,private_payload_exported:false});
  const error=Object.assign(new Error(payload),{code:'42501',detail:payload,query:payload,name:payload,syscall:payload,stack:payload});
  assert.deepEqual(safeStartupFailure(error,'connect_gate',true),{phase:'connect_gate',classification:'PRIVATE_RESTORE_FAILURE',sql_state:'42501',private_payload_exported:false});
  assertNoPrivate(privateRestoreFailureDiagnostic(error,payload));
  for(const code of ['JOHN1','PII_Ada_Fixture_731',undefined])assert.equal(Object.hasOwn(privateRestoreFailureDiagnostic({...error,code},'connect_gate'),'sql_state'),false);
  let reads=0;const accessor=Object.defineProperty({},'code',{get(){reads++;throw Error(payload);}});
  privateRestoreFailureDiagnostic(accessor,'connect_gate');privateRestoreFailureDiagnostic(new Proxy({},{getOwnPropertyDescriptor(){throw Error(payload);}}),'connect_gate');
  assert.equal(reads,0);
  const snapshot={sha256:'c'.repeat(64),catalog:{routines:[{definition:payload}],role_settings:[{settings:payload}],policies:[{expression:payload}]},arbitrary:payload};
  for(const name of ['STORAGE_CATALOG_BEFORE_PROVIDER.json','STORAGE_CATALOG_AFTER_PROVIDER.json']){
    const receipt=privateEvidenceReceipt(name,Buffer.from(JSON.stringify(snapshot)));assertNoPrivate(receipt);
    assert.equal(receipt.catalog_counts.routines,1);assert.equal(receipt.sha256,snapshot.sha256);assert.equal(Object.hasOwn(receipt,'catalog'),false);
  }
  const credential=privateEvidenceReceipt('STORAGE_ROLE_CREDENTIAL_NONSECRET_INVARIANCE.json',Buffer.from(JSON.stringify({
    before:{rolconfig:payload,settings:payload},after:{rolconfig:payload,settings:payload},role:payload,only_ephemeral_password_initialized:true})));
  assertNoPrivate(credential);assert.equal(credential.catalog_invariance_verified,true);assert.equal(Object.hasOwn(credential,'sha256'),false);
  for(const incomplete of [{},{before:null,after:null},{before:[],after:[]},{before:{a:1},after:{a:2}}])
    assert.equal(privateEvidenceReceipt('STORAGE_ROLE_CREDENTIAL_NONSECRET_INVARIANCE.json',Buffer.from(JSON.stringify(incomplete))).catalog_invariance_verified,false);
  const rows=privateEvidenceReceipt('ARCHIVED_STORAGE_MIGRATIONS_FULL_TUPLES.json',Buffer.from(JSON.stringify({rows:[{sql:payload}],count:1,sha256:'b'.repeat(64)})));
  assertNoPrivate(rows);assert.equal(Object.hasOwn(rows,'rows'),false);
  const pinned=privateEvidenceReceipt('PINNED_OFFICIAL_IMAGE_METADATA.json',Buffer.from(JSON.stringify({config_image_id:'sha256:'+'a'.repeat(64),default_root:true,repo_digests:[payload]})));
  assertNoPrivate(pinned);assert.equal(pinned.config_image_id,'sha256:'+'a'.repeat(64));assert.equal(Object.hasOwn(pinned,'repo_digests'),false);
  const relay=privateEvidenceReceipt('OWNED_LOOPBACK_RELAY_CLOSED.json',Buffer.from(JSON.stringify({listener_closed:true,owned_sockets_remaining:0,before_container_removal:true,unexpected:payload})));
  assertNoPrivate(relay);assert.equal(relay.listener_closed,true);assert.equal(relay.owned_sockets_remaining,0);
  for(const name of ['provider.env','input.json','PRIVATE_ROWS.sql','unexpected.json','../FINAL.json','provider-audit/raw.log']){
    assert.equal(privateEvidenceFile(name),false);assert.equal(privateEvidenceReceipt(name,raw),null);
  }
});

test('private subprocess persistence hashes arbitrary stdout/stderr without exporting payloads',async()=>{
  const worker=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
  const start=worker.indexOf('function runner('),end=worker.indexOf('export function redactProviderLogs(',start);
  const root=mkdtempSync(resolve(tmpdir(),'private-output-contract-')),groups=new Set();
  const hash=value=>createHash('sha256').update(value).digest('hex');
  const durable=(path,value)=>{const fd=openSync(path,'wx',0o600);try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd);}finally{closeSync(fd);}};
  const factory=new Function('ports',`const {insist,Date,stopping,memoryFloor,resolve,durable,hash,stable,spawn,liveGroups,ticks,CAP,pause,existsSync,Buffer,writeFileSync,privateRestoreStreamDiagnostic,redactProviderLogs}=ports;
    ${worker.slice(start,end)}return runner;`);
  try{
    const runner=factory({insist:(condition,message)=>assert.ok(condition,message),Date,stopping:false,memoryFloor:()=>{},resolve,durable,hash,stable,spawn,
      liveGroups:groups,ticks:pid=>readFileSync('/proc/'+pid+'/stat','utf8').split(') ')[1].split(' ')[19],CAP:1048576,
      pause:ms=>new Promise(r=>setTimeout(r,ms)),existsSync,Buffer,writeFileSync,privateRestoreStreamDiagnostic,redactProviderLogs:()=>assert.fail('Private output cannot use credential-only redaction')});
    const run=runner(root,()=>Date.now()+10000,{deadline:null},{privateData:true});
    const payload=privateSentinels.join('\n');
    const source=`process.stdout.write(${JSON.stringify(payload)});process.stderr.write(${JSON.stringify(payload)});`;
    assert.equal(await run([process.execPath,'-e',source]),payload);
    await assert.rejects(run([process.execPath,'-e',source+'process.exitCode=1;']));
    const controller=new AbortController(),started=Date.now();
    const pending=run([process.execPath,'-e','setInterval(()=>{},1000);'],{seconds:60,abortSignal:controller.signal});
    const refused=assert.rejects(pending,/Owned inspector cancelled for relay cleanup/);
    await new Promise(resolve=>setTimeout(resolve,50));controller.abort();await refused;
    assert.ok(Date.now()-started<5000,'Cancellation must not consume the45s cleanup window');
    await assert.rejects(run([process.execPath,'-e',source],{abortSignal:controller.signal}),/cancelled before child birth/);
    const wait=JSON.parse(readFileSync(resolve(root,'003.ACTUAL_WAIT.json'),'utf8'));
    assert.equal(wait.signal,'SIGKILL');assert.equal(existsSync('/proc/'+wait.pid),false);
    const nativeGuard=nativeClientFailureGuard(()=>{for(const pid of groups)process.kill(-pid,'SIGKILL');});
    const emitter=nativeGuard.observe(new EventEmitter());
    const nativePending=nativeGuard.run(()=>run([process.execPath,'-e','setInterval(()=>{},1000);'],{seconds:60}));
    const nativeRefused=assert.rejects(nativePending);
    await new Promise(resolve=>setTimeout(resolve,50));emitter.emit('error',Object.assign(new Error(payload),{code:'08006'}));await nativeRefused;
    const nativeWait=JSON.parse(readFileSync(resolve(root,'004.ACTUAL_WAIT.json'),'utf8'));
    assert.equal(nativeWait.signal,'SIGKILL');assert.equal(existsSync('/proc/'+nativeWait.pid),false);assert.equal(groups.size,0);
    await assert.rejects(nativeGuard.run(()=>run([process.execPath,'-e',source])));assert.equal(existsSync(resolve(root,'005.INTENT.json')),false);
    for(const file of readdirSync(root))assertNoPrivate(readFileSync(resolve(root,file),'utf8'));
    assert.ok(readdirSync(root).filter(name=>/\.(stdout|stderr)$/.test(name)).length===8);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('private terminal and connection failures are metadata-only and retain nonzero refusal',()=>{
  const source=readFileSync(new URL('./production-restore.mjs',import.meta.url),'utf8');
  assert.match(source,/if\(freshPrivateDatabase\)console.error\(JSON.stringify\(\{ok:false,restore_phase:restorePhase,restore_table:null,/);
  const begin=source.lastIndexOf('if(archiveContainsPrivateData && (archiveLifecycleFailed || archiveCleanupFailed))'),end=source.indexOf('}else{',begin);
  assert.ok(begin>0&&end>begin);const branch=source.slice(begin,end+1);
  const invoke=new Function('ports',`const {archiveContainsPrivateData,archiveLifecycleFailed,archiveCleanupFailed,archiveLifecycleFailure,archiveCleanupFailure,archiveFreshFailureOutput,console,process,privateRestoreFailureDiagnostic}=ports;${branch}`);
  const output=[],process={exitCode:0};const error=Object.assign(new Error(privateSentinels.join('\n')),{code:'42501'});
  invoke({archiveContainsPrivateData:true,archiveLifecycleFailed:true,archiveCleanupFailed:true,archiveLifecycleFailure:error,archiveCleanupFailure:error,
    archiveFreshFailureOutput:{ok:false,metadata_only:true},console:{error:value=>output.push(value)},process,privateRestoreFailureDiagnostic});
  assert.equal(process.exitCode,1);output.forEach(assertNoPrivate);
});


test('private parent cancels only owned pending inspectors before target cleanup',async()=>{
  const source=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
  const start=source.indexOf('  const run=(command,args,'),end=source.indexOf('  const docker=',start);
  assert.ok(start>0&&end>start);const children=new Set();
  const factory=new Function('ports',`const contextDiagnosticOnly=false;const {stopping,root,baseEnv,spawn,children,phase}=ports;${source.slice(start,end)}return run;`);
  const run=factory({stopping:false,root:tmpdir(),baseEnv:{},spawn,children,phase:'OFFLINE_INSPECTOR_CANCEL'});
  const controller=new AbortController(),started=Date.now();
  const pending=run(process.execPath,['-e','setInterval(()=>{},1000);'],{timeout:60000,abortSignal:controller.signal});
  const rejected=assert.rejects(pending,/Owned subprocess refused/);
  await new Promise(resolve=>setTimeout(resolve,50));const [pid]=children;assert.ok(pid>0);controller.abort();await rejected;
  assert.equal(children.size,0);assert.equal(existsSync('/proc/'+pid),false);assert.ok(Date.now()-started<5000);
  await assert.rejects(run(process.execPath,['-e','throw new Error("must not run")'],{abortSignal:controller.signal}),/Cancelled/);
  assert.ok(source.indexOf('closing=true;inspectionController.abort()')<source.indexOf('await Promise.allSettled([...pendingConnections])'));
  assert.match(source,/timeout:10000,abortSignal:inspectionController.signal/);
  assert.equal((source.match(/assert.equal\(closing,false,'Target inspection refused during cleanup'\)/g)||[]).length,2);
});


test('creation diagnostics distinguish startup assertions using only bounded booleans and closed labels',()=>{
  const good=pg();good.State={Running:true,Status:'running',OOMKilled:false,ExitCode:0,Error:''};
  const current=targetCreationMetadata('POSTGRES',good,identity);
  assert.equal(current.running,true);assert.equal(current.postgres_port_key_present,true);assert.equal(current.all_ports_unpublished,true);
  assert.equal(current.network_count,1);assert.equal(current.container_id_matches,true);
  const missing=pg();missing.NetworkSettings.Ports={};const absent=targetCreationMetadata('POSTGRES',missing,identity);
  assert.equal(absent.ports_object_present,true);assert.equal(absent.postgres_port_key_present,false);assert.equal(absent.port_key_count,0);
  assert.equal(assertOwnedPg(missing,identity),'172.20.0.2','Empty runtime map requires all independent isolation proofs');
  delete missing.HostConfig.PortBindings;assert.throws(()=>assertOwnedPg(missing,identity));
  const stopped=pg();stopped.State={Running:false,Status:'exited',OOMKilled:true,ExitCode:137,Error:privateSentinels.join('\n')};
  const failed=targetCreationMetadata('POSTGRES',stopped,identity);assert.equal(failed.running,false);assert.equal(failed.oom_killed,true);assert.equal(failed.exit_code,137);assert.equal(failed.state_error_present,true);assertNoPrivate(failed);
  const bad=pg();bad.Config.Env=privateSentinels;bad.Config.Labels['custodial.private-owner-profile']=privateSentinels[0];
  bad.NetworkSettings.Ports['5432/tcp']=[{HostIp:privateSentinels[0],HostPort:'5432'}];bad.NetworkSettings.Networks[privateSentinels[0]]={};
  const denied=targetCreationMetadata('POSTGRES',bad,identity);assert.equal(denied.owner_profile_matches,false);assert.equal(denied.all_ports_unpublished,false);assert.equal(denied.sole_expected_network,false);assertNoPrivate(denied);
  const net=targetCreationMetadata('NETWORK',{Id:identity.networkId,Internal:true,Labels:{'custodial.private-backup-rehearsal':identity.owner},Containers:{[identity.id]:{private:privateSentinels}}},identity);
  assert.equal(net.internal,true);assert.equal(net.sole_expected_postgres,true);assertNoPrivate(net);
  let reads=0;const getter=Object.defineProperty({},'Config',{get(){reads++;throw Error(privateSentinels[0]);}});
  assertNoPrivate(targetCreationMetadata('POSTGRES',getter,identity));assert.equal(reads,0);
  assertNoPrivate(targetCreationMetadata('POSTGRES',new Proxy({},{ownKeys(){throw Error(privateSentinels[0]);}}),identity));
  assert.equal(targetCreationOperation('START_OWNED_POSTGRES'),'START_OWNED_POSTGRES');assert.equal(targetCreationOperation(privateSentinels[0]),null);
  assert.equal(targetCreationMetadata(privateSentinels[0],good,identity),null);
  const nested=pg();nested.NetworkSettings.Ports['5432/tcp']=new Proxy([],{get(){reads++;throw Error(privateSentinels[0]);}});
  nested.NetworkSettings.Networks[identity.networkName].IPAddress={toString(){reads++;throw Error(privateSentinels[0]);}};
  const bounded=targetCreationMetadata('POSTGRES',nested,identity);assert.equal(bounded.all_ports_unpublished,false);assert.equal(bounded.network_ipv4_present,false);assert.equal(reads,0);
});

test('creation subprocess diagnostic survives refusal and cleanup without leaking raw output',async()=>{
  const source=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
  const start=source.indexOf('  const run=(command,args,'),end=source.indexOf('  const docker=',start);
  const factory=new Function('ports',`const contextDiagnosticOnly=false;const {root,spawn,targetCreationOperation}=ports;const stopping=false,baseEnv={},children=new Set(),phase='create_owned_target';
    let creationOperation='START_OWNED_POSTGRES',creationProcess=null;${source.slice(start,end)}return {run,receipt:()=>creationProcess};`);
  const {run,receipt}=factory({root:tmpdir(),spawn,targetCreationOperation});
  const payload=privateSentinels.join('\n'),program=`process.stdout.write(${JSON.stringify(payload)});process.stderr.write(${JSON.stringify(payload)});process.exitCode=17;`;
  await assert.rejects(run(process.execPath,['-e',program]),/Owned subprocess refused/);
  const captured=receipt();assert.equal(captured.operation,'START_OWNED_POSTGRES');assert.equal(captured.exit_code,17);
  assert.equal(captured.stdout_bytes,Buffer.byteLength(payload));assert.equal(captured.stderr_bytes,Buffer.byteLength(payload));assert.equal(captured.spawn_error,false);assert.equal(captured.timed_out,false);assertNoPrivate(captured);
  await run(process.execPath,['-e',''],{cleanup:true});assert.deepEqual(receipt(),captured,'Cleanup cannot overwrite the original creation observation');
  await assert.rejects(run(process.execPath,['-e','setInterval(()=>{},1000);'],{timeout:80}));assert.equal(receipt().timed_out,true);assertNoPrivate(receipt());
});


test('exact pinned pull diagnostic uses only closed transport labels and never authorizes retries',()=>{
  for(const [text,expected] of [
    ['toomanyrequests: You have reached your unauthenticated pull rate limit','REGISTRY_RATE_LIMIT'],
    ['unauthorized: authentication required','REGISTRY_ACCESS_DENIED'],
    ['net/http: TLS handshake timeout','TRANSPORT_TIMEOUT'],['dial tcp: lookup registry.invalid: no such host','DNS_FAILURE'],
    ['x509: certificate signed by unknown authority','TLS_CERTIFICATE_ERROR'],
    ['Cannot connect to the Docker daemon','DOCKER_DAEMON_UNAVAILABLE'],['manifest unknown','PINNED_IMAGE_MANIFEST_UNAVAILABLE'],
    [privateSentinels.join('\n'),'UNKNOWN'],['x'.repeat(65537)+'toomanyrequests:','UNKNOWN'],[{},'UNKNOWN'],
  ]){const result=classifyPinnedPostgresPullFailure(text);assert.equal(result,expected);assertNoPrivate(result);}
  const source=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
  assert.match(source,/operationAtStart==='PULL_PINNED_POSTGRES_IMAGE'&&command==='docker'&&args.length===2&&args\[0\]==='pull'&&args\[1\]===PG_IMAGE/);
  assert.match(source,/pinnedPull&&\(code!==0\|\|failed\)\?\{docker_pull_failure:pullErrorTruncated\?'UNKNOWN'/);
});


test('private PG accepts only two unpublished runtime maps with independent configuration proof',()=>{
  for(const runtime of [{},{'5432/tcp':null}])for(const configured of [{},null]){
    const value=pg();value.NetworkSettings.Ports=runtime;value.HostConfig.PortBindings=configured;
    assert.equal(assertOwnedPg(value,identity),'172.20.0.2');
    assert.equal(assertPrivatePgOwnerProfile(value,identity.ownerProfile),true);
    assert.ok(Object.values(privatePgPortIsolation(value,identity.networkName)).every(v=>v===true));
  }
  const mutations=[
    p=>delete p.Config.ExposedPorts,p=>p.Config.ExposedPorts=null,p=>p.Config.ExposedPorts={},
    p=>p.Config.ExposedPorts={'5432/udp':{}},p=>p.Config.ExposedPorts={'5432/tcp':{},'80/tcp':{}},
    p=>p.Config.ExposedPorts={'5432/tcp':null},p=>p.Config.ExposedPorts={'5432/tcp':[]},
    p=>delete p.HostConfig,p=>delete p.HostConfig.PortBindings,p=>p.HostConfig.PortBindings=[],
    p=>p.HostConfig.PortBindings={'5432/tcp':null},p=>p.HostConfig.PortBindings={'5432/tcp':[]},
    p=>p.HostConfig.PublishAllPorts=true,p=>delete p.HostConfig.PublishAllPorts,p=>p.HostConfig.PublishAllPorts='false',
    p=>delete p.HostConfig.NetworkMode,p=>p.HostConfig.NetworkMode='host',p=>p.HostConfig.NetworkMode='bridge',
    p=>p.HostConfig.NetworkMode='default',p=>p.HostConfig.NetworkMode='container:'+identity.id,
    p=>p.HostConfig.NetworkMode=identity.networkId,p=>p.HostConfig.NetworkMode='other',
    p=>delete p.NetworkSettings.Ports,p=>p.NetworkSettings.Ports=null,p=>p.NetworkSettings.Ports=[],
    p=>p.NetworkSettings.Ports={'5432/tcp':[]},p=>p.NetworkSettings.Ports={'5432/tcp':{}},
    p=>p.NetworkSettings.Ports={'80/tcp':null},p=>p.NetworkSettings.Ports={'5432/tcp':null,'80/tcp':null},
    p=>p.NetworkSettings.Networks.foreign={NetworkID:'e'.repeat(64),IPAddress:'172.21.0.2'},
    p=>{p.NetworkSettings.Networks.foreign=p.NetworkSettings.Networks[identity.networkName];delete p.NetworkSettings.Networks[identity.networkName];p.HostConfig.NetworkMode='foreign';},
  ];
  for(const host of ['127.0.0.1','0.0.0.0','::1','::',''])for(const port of ['5432','12345','']){
    mutations.push(p=>p.HostConfig.PortBindings={'5432/tcp':[{HostIp:host,HostPort:port}]});
    mutations.push(p=>p.NetworkSettings.Ports={'5432/tcp':[{HostIp:host,HostPort:port}]});
  }
  for(const runtime of [{},{'5432/tcp':null}])for(const mutate of mutations){
    const value=pg();value.NetworkSettings.Ports=structuredClone(runtime);mutate(value);
    assert.throws(()=>assertPrivatePgOwnerProfile(value,identity.ownerProfile));assert.throws(()=>assertOwnedPg(value,identity));
  }
  let accessed=0;const sentinel=privateSentinels.join('\n');
  const accessor=pg();Object.defineProperty(accessor.HostConfig,'PortBindings',{get(){accessed++;throw Error(sentinel);}});
  assert.equal(privatePgPortIsolation(accessor,identity.networkName).host_port_bindings_absent,false);
  for(const field of ['Config','HostConfig','NetworkSettings']){
    const value=pg();value[field]=new Proxy({},{getOwnPropertyDescriptor(){accessed++;throw Error(sentinel);}});
    assertNoPrivate(privatePgPortIsolation(value,identity.networkName));
  }
  const secret=pg();secret.HostConfig.PortBindings={'5432/tcp':[{HostIp:sentinel,HostPort:sentinel}]};secret.Config.ExposedPorts[sentinel]={};
  assertNoPrivate(privatePgPortIsolation(secret,identity.networkName));assert.equal(accessed,0);
  const worker=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
  for(const field of ['.Config \"ExposedPorts\"','.HostConfig.PortBindings','.HostConfig.PublishAllPorts','.HostConfig.NetworkMode'])
    assert.ok(worker.slice(worker.indexOf('const inspectFormat='),worker.indexOf('const hash =')).includes(field));
});

test('schema and provider child failures retain closed operation/status only and cleanup cannot overwrite',async()=>{
  const source=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
  const start=source.indexOf('  const run=(command,args,'),end=source.indexOf('  const docker=',start);
  const factory=new Function('ports',`const contextDiagnosticOnly=false;const {root,spawn,privateSubprocessOperation}=ports;const stopping=false,baseEnv={},children=new Set(),phase='prepare_schema_only';
    let subprocessFailure=null;${source.slice(start,end)}return {run,receipt:()=>subprocessFailure};`);
  for(const operation of ['REPLAY_FIXED_ROLE_CATALOG','CREATE_EMPTY_DATABASE','RESTORE_AUTHENTICATED_SCHEMA','RESTORE_PRIVATE_DATA_AND_STORAGE']){
    const {run,receipt}=factory({root:tmpdir(),spawn,privateSubprocessOperation});
    const payload=privateSentinels.join('\n');
    await assert.rejects(run(process.execPath,['-e',`process.stderr.write(${JSON.stringify(payload)});process.exitCode=17;`],{diagnosticOperation:operation}));
    const captured=receipt();assert.equal(captured.operation,operation);assert.equal(captured.exit_code,17);
    assert.equal(captured.stderr_bytes,Buffer.byteLength(payload));assert.equal(captured.stdout_bytes,0);assertNoPrivate(captured);
    await run(process.execPath,['-e',''],{cleanup:true,diagnosticOperation:operation});assert.deepEqual(receipt(),captured);
  }
  assert.equal(privateSubprocessOperation(privateSentinels[0]),null);
  const {run,receipt}=factory({root:tmpdir(),spawn,privateSubprocessOperation});
  await assert.rejects(run(process.execPath,['-e','process.exitCode=17;'],{diagnosticOperation:privateSentinels[0]}));assert.equal(receipt(),null);
  for(const operation of ['REPLAY_FIXED_ROLE_CATALOG','CREATE_EMPTY_DATABASE','RESTORE_AUTHENTICATED_SCHEMA','RESTORE_PRIVATE_DATA_AND_STORAGE'])
    assert.equal((source.match(new RegExp("diagnosticOperation:'"+operation+"'",'g'))||[]).length,1);
});


test('host startup diagnostics preserve the4GiB memory guard and never expose arbitrary values',()=>{
  const required=4*1024**3;
  for(const [text,available,met] of [
    ['MemAvailable: 4194303 kB\n',required-1024,false],['MemAvailable: 4194304 kB\n',required,true],
    ['MemAvailable: 8388608 kB\n',required*2,true],['MemAvailable: 0 kB\n',0,false],
    [privateSentinels.join('\n'),null,false],['MemAvailable: 9999999999999999999999 kB\n',null,false],
  ]){
    const memory=hostMemoryAvailability(text,required);assert.deepEqual(memory,{required_bytes:required,available_bytes:available,floor_met:met});
    const diagnostic=hostStartupDiagnostic('CHECK_MEMORY_FLOOR',memory,new Error(privateSentinels.join('\n')));
    assert.equal(diagnostic.required_memory_bytes,required);assert.equal(diagnostic.available_memory_bytes,available);
    assert.equal(diagnostic.memory_floor_met,met);assert.equal(diagnostic.ok,false);assertNoPrivate(diagnostic);
  }
  for(const code of ['ERR_MODULE_NOT_FOUND','ENOMEM','ENOSPC','original_restore_intent_capture_invalid']){
    const diagnostic=hostStartupDiagnostic('CAPTURE_ORIGINAL_INTENT',null,{code,message:privateSentinels.join('\n')});
    assert.equal(diagnostic.code,code);assertNoPrivate(diagnostic);
  }
  let reads=0;const bad=new Proxy({},{getOwnPropertyDescriptor(){reads++;throw Error(privateSentinels[0]);}});
  assertNoPrivate(hostStartupDiagnostic(privateSentinels[0],bad,bad));
  const accessor=Object.defineProperty({},'code',{get(){reads++;throw Error(privateSentinels[0]);}});
  assert.equal(Object.hasOwn(hostStartupDiagnostic('SELECT_MODE',null,accessor),'code'),false);assert.equal(reads,0);
  const extra={required_bytes:required,available_bytes:required,secret:privateSentinels,floor_met:privateSentinels[0]};
  assertNoPrivate(hostStartupDiagnostic('HOST_STARTUP_READY',extra));
  assert.equal(hostStartupDiagnostic(privateSentinels[0],null,{code:privateSentinels[0]}).phase,'HOST_STARTUP_REFUSED');
});

test('host startup receipts require canonical owned directories and reject symlink or identity drift',()=>{
  const tmp=mkdtempSync(resolve(tmpdir(),'host-startup-receipt-'));
  const base=resolve(tmp,'official-local-storage-provider-evidence');
  try{
    assert.throws(()=>ownedHostStartupRecorder('relative'));assert.throws(()=>ownedHostStartupRecorder(resolve(tmp,'absent')));
    mkdirSync(resolve(tmp,'target'),{mode:0o700});symlinkSync(resolve(tmp,'target'),resolve(tmp,'alias'));
    assert.throws(()=>ownedHostStartupRecorder(resolve(tmp,'alias')));assert.deepEqual(readdirSync(resolve(tmp,'target')),[]);
    symlinkSync(resolve(tmp,'target'),base);assert.throws(()=>ownedHostStartupRecorder(tmp));assert.deepEqual(readdirSync(resolve(tmp,'target')),[]);rmSync(base);
    mkdirSync(base,{mode:0o777});chmodSync(base,0o777);assert.throws(()=>ownedHostStartupRecorder(tmp));assert.deepEqual(readdirSync(base),[]);chmodSync(base,0o700);
    const record=ownedHostStartupRecorder(tmp),[name]=readdirSync(base),directory=resolve(base,name);
    assert.equal(lstatSync(directory).mode&0o077,0);assert.deepEqual(readdirSync(directory),[]);
    record.record('IMPORT_POSTGRES_CLIENT',null,Object.assign(new Error(privateSentinels.join('\n')),{code:'ERR_MODULE_NOT_FOUND'}));
    const file=resolve(directory,'HOST_STARTUP.json'),receipt=JSON.parse(readFileSync(file,'utf8'));assert.equal(receipt.phase,'IMPORT_POSTGRES_CLIENT');assertNoPrivate(receipt);
    assert.throws(()=>record.record('HOST_STARTUP_READY',null),'Receipt is exclusive and cannot overwrite');
    const second=ownedHostStartupRecorder(tmp),secondName=readdirSync(base).find(x=>x!==name),secondDir=resolve(base,secondName);
    renameSync(secondDir,secondDir+'-retained');mkdirSync(secondDir,{mode:0o700});
    assert.throws(()=>second.record('CHECK_MEMORY_FLOOR',null));assert.deepEqual(readdirSync(secondDir),[]);
  }finally{rmSync(tmp,{recursive:true,force:true});}
});

test('exact host startup flow reports early failures before custody without targets, SQL or raw text',async()=>{
  const source=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
  const begin=source.indexOf('  const startup=ownedHostStartupRecorder(process.env.RUNNER_TEMP)'),end=source.indexOf('  const started=Date.now();',begin);
  assert.ok(begin>0&&end>begin);
  const memoryBegin=source.indexOf('function memoryFloor('),memoryEnd=source.indexOf('export function requirePinnedPgRestoreMemory',memoryBegin);
  const memoryFactory=new Function('ports',`const {hostMemoryAvailability,readFileSync,insist}=ports;${source.slice(memoryBegin,memoryEnd)}return memoryFloor;`);
  const factory=new Function('ports',`const {root,process,ownedHostStartupRecorder,selectedMode,pathToFileURL,resolve,loadModule,memoryFloor,mkdtempSync}=ports;
    return async()=>{${source.slice(begin,end).replaceAll('await import(','await loadModule(')}return {intent,custody};};`);
  const env={REHEARSAL_SCOPE:'backup_only',OFFICIAL_LOCAL_STORAGE_PROVIDER:'true',RESTORE_APPLY:'true',RESTORE_DATABASE_ONLY:'true',
    SUPABASE_DB_URL:'postgresql://postgres:postgres@127.0.0.1:54321/mz_schema_rebuild_test',
    RESTORE_INTENT_JSON:JSON.stringify(freshIntentEnvelope(binding,key,keyId)),RESTORE_INTENT_VERIFY_KEY:key,RESTORE_INTENT_VERIFY_KEY_ID:keyId};
  for(const phase of ['SELECT_MODE','IMPORT_ARCHIVE','IMPORT_STORAGE','IMPORT_POSTGRES_CLIENT','CHECK_MEMORY_FLOOR','PARSE_ORIGINAL_INTENT',
    'IMPORT_CRYPTO','CAPTURE_ORIGINAL_INTENT','CREATE_CUSTODY','HOST_STARTUP_READY']){
    const tmp=mkdtempSync(resolve(tmpdir(),'host-startup-stage-')),calls=[];
    try{
      const failure=Object.assign(new Error(privateSentinels.join('\n')),{code:'ERR_MODULE_NOT_FOUND'});
      const e={...env,RUNNER_TEMP:tmp};if(phase==='SELECT_MODE')e.REHEARSAL_SCOPE='denied';
      if(phase==='PARSE_ORIGINAL_INTENT')e.RESTORE_INTENT_JSON=privateSentinels.join('\n');
      if(phase==='CAPTURE_ORIGINAL_INTENT')e.RESTORE_INTENT_VERIFY_KEY='wrong-key-'.repeat(4);
      const loadModule=async spec=>{const text=String(spec);let stage,module;
        if(text.endsWith('disaster-recovery-archive.mjs')){stage='IMPORT_ARCHIVE';module={};}
        else if(text.endsWith('disaster-recovery-storage.mjs')){stage='IMPORT_STORAGE';module={};}
        else if(text==='pg'){stage='IMPORT_POSTGRES_CLIENT';module={Client:class{constructor(){assert.fail('No database client during startup');}}};}
        else if(text.endsWith('disaster-recovery-crypto.mjs')){stage='IMPORT_CRYPTO';module={captureVerifiedOriginalRestoreIntent};}
        else assert.fail('Unexpected import');calls.push(stage);if(stage===phase)throw failure;return module;
      };
      const memoryFloor=memoryFactory({hostMemoryAvailability,readFileSync:path=>{assert.equal(path,'/proc/meminfo');return phase==='CHECK_MEMORY_FLOOR'?'MemAvailable: 4194303 kB\n':'MemAvailable: 4194304 kB\n';},insist:(v,m)=>assert.ok(v,m)});
      const run=factory({root:'/fixture',process:{env:e},ownedHostStartupRecorder,selectedMode,pathToFileURL:value=>value,resolve,loadModule,memoryFloor,
        mkdtempSync:path=>{calls.push('CREATE_CUSTODY');if(phase==='CREATE_CUSTODY')throw Object.assign(new Error(privateSentinels[0]),{code:'ENOSPC'});return mkdtempSync(path);}});
      if(phase==='HOST_STARTUP_READY'){const result=await run();assert.deepEqual(result.intent,JSON.parse(e.RESTORE_INTENT_JSON).intent);}
      else await assert.rejects(run());
      const base=resolve(tmp,'official-local-storage-provider-evidence'),dirs=readdirSync(base);assert.equal(dirs.length,1);
      const receipt=JSON.parse(readFileSync(resolve(base,dirs[0],'HOST_STARTUP.json'),'utf8'));assert.equal(receipt.phase,phase);assert.equal(receipt.ok,phase==='HOST_STARTUP_READY');assertNoPrivate(receipt);
      if(phase==='CHECK_MEMORY_FLOOR'){assert.equal(receipt.required_memory_bytes,4*1024**3);assert.equal(receipt.available_memory_bytes,4*1024**3-1024);assert.equal(calls.includes('CREATE_CUSTODY'),false);}
      if(phase==='CAPTURE_ORIGINAL_INTENT')assert.equal(receipt.code,'original_restore_intent_capture_invalid');
      if(phase!=='HOST_STARTUP_READY')assert.equal(readdirSync(tmp).some(x=>x.startsWith('official-storage-')),false);
    }finally{rmSync(tmp,{recursive:true,force:true});}
  }
  assert.match(source,/startupPhase='CHECK_MEMORY_FLOOR';memoryFloor\(4\*1024\*\*3/);
});


test('owned pg lifecycle catches idle errors without swallowing failure and closes connect refusals',async()=>{
  for(const mode of ['valid','connect_refusal','query_refusal','query_idle_error','between_queries','close_idle_error']){
    let constructed=0,connected=0,queries=0,closed=0,notices=0,current;
    const payload=privateSentinels.join('\n'),error=Object.assign(new Error(payload),{code:'08006'});
    class Native extends EventEmitter{
      constructor(){super();constructed++;current=this;}
      async connect(){connected++;assert.equal(this.listenerCount('error'),1);if(mode==='connect_refusal')throw error;}
      async query(){queries++;if(mode==='query_refusal')throw error;if(mode==='query_idle_error')this.emit('error',error);return {rows:[{ok:true}]};}
      async end(){closed++;if(mode==='close_idle_error')this.emit('error',error);}
    }
    const guard=nativeClientFailureGuard(()=>{notices++;throw new Error('Diagnostic callback failure must not escape');}),tracked=new Set();
    const work=()=>withOwnedNativeClient(Native,{},guard,tracked,async db=>{
      await db.query('INERT');if(mode==='between_queries')current.emit('error',error);await db.query('INERT');return true;
    });
    if(mode==='valid')assert.equal(await work(),true);else await assert.rejects(work());
    assert.equal(constructed,1);assert.equal(connected,1);assert.equal(closed,1);assert.equal(tracked.size,0);
    assert.equal(queries,mode==='connect_refusal'?0:['query_refusal','query_idle_error','between_queries'].includes(mode)?1:2);
    if(['query_idle_error','between_queries','close_idle_error'].includes(mode)){
      assert.equal(notices,1);assert.doesNotThrow(()=>current.emit('error',error));assert.equal(notices,1);
      await assert.rejects(withOwnedNativeClient(Native,{},guard,tracked,()=>assert.fail('Continuation forbidden')));
      assert.equal(constructed,1);try{guard.check();assert.fail('Must refuse');}catch(failure){assertNoPrivate({message:failure.message,code:failure.code});assert.equal(failure.code,'08006');}
    }
  }
});

test('native deadline and cancellation checks prevent new clients and reject completed stale work',async()=>{
  let permitted=false,born=0;
  const guard=nativeClientFailureGuard(()=>{},()=>assert.ok(permitted,'Work budget or cancellation'));
  class Native extends EventEmitter{constructor(){super();born++;}async connect(){}async end(){}}
  await assert.rejects(withOwnedNativeClient(Native,{},guard,new Set(),()=>true),/Work budget/);assert.equal(born,0);
  permitted=true;await assert.rejects(guard.run(async()=>{permitted=false;return 'must not admit';}),/Work budget/);
});

test('actual installed pg idle emitter error reaches guarded finally without stderr or private payload',async()=>{
  const module=new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url).href;
  const program=`import {Client} from 'pg';import {nativeClientFailureGuard} from ${JSON.stringify(module)};
    const guard=nativeClientFailureGuard(),client=guard.observe(new Client());let caught=false,cleaned=false;
    try{await guard.run(()=>new Promise(resolve=>setImmediate(()=>{client.emit('error',Object.assign(new Error(${JSON.stringify(privateSentinels.join('\n'))}),{code:'08006'}));resolve();})));}
    catch{caught=true;}finally{cleaned=true;}
    process.stdout.write(JSON.stringify({caught,cleaned,listeners:client.listenerCount('error')}));`;
  const child=spawn(process.execPath,['--input-type=module','-e',program],{cwd:resolve(new URL('..',import.meta.url).pathname),stdio:['ignore','pipe','pipe']});
  const chunks=[[],[]];child.stdout.on('data',x=>chunks[0].push(x));child.stderr.on('data',x=>chunks[1].push(x));
  const code=await new Promise((yes,no)=>{child.once('error',no);child.once('close',yes);});
  assert.equal(code,0);const out=Buffer.concat(chunks[0]).toString(),err=Buffer.concat(chunks[1]).toString();
  assert.deepEqual(JSON.parse(out),{caught:true,cleaned:true,listeners:1});assert.equal(err,'');assertNoPrivate(out+err);
});

test('host native sessions end before long archive/Docker work and every reopened session reproves identity',async()=>{
  const source=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
  const start=source.indexOf('    const withDatabase=work=>'),end=source.indexOf('    typed.sort(',start);
  const credentialStart=source.indexOf("    mark('READ_CREDENTIAL_BASELINE');"),credentialEnd=source.indexOf("    durable(resolve(custody,'STORAGE_ROLE_CREDENTIAL_NONSECRET_INVARIANCE.json')",credentialStart);
  assert.ok(start>0&&end>start&&credentialStart>end&&credentialEnd>credentialStart);
  const factory=new Function('ports',`const {Client,databaseUrl,nativeGuard,nativeClients,withOwnedNativeClient,a,originalRows,archive,api,mark,stable,insist,STORAGE_CREDENTIAL_NONSECRET_SQL,run,bootstrap,pgid}=ports;
    return (async()=>{${source.slice(start,end)}
      await ports.longWork('ARCHIVE_OBJECTS');${source.slice(credentialStart,credentialEnd)}
      await ports.longWork('IMAGE_PULLS');await withDatabase(requireSameIdentity);
      return {id,typed};})();`);
  for(const drift of [false,true]){
    let active=0,connections=0,ends=0,identityChecks=0,credentialReads=0,clock=0;const phases=[];
    const id={database_name:'UNIT_ONLY',database_oid:'5',database_owner:'postgres',session_user:'postgres',current_user:'postgres'};
    class Native extends EventEmitter{
      async connect(){active++;connections++;this.at=clock;}
      async query(sql,args){assert.equal(clock-this.at<30000,true,'No proxy idle timeout during bounded native reads');
        if(sql.startsWith('select current_database()')){identityChecks++;return {rowCount:1,rows:[{...id,...(drift&&connections===2?{database_oid:'6'}:{})}]};}
        if(sql===STORAGE_CREDENTIAL_NONSECRET_SQL){credentialReads++;return {rows:[{snapshot:{role:{login:true},unchanged:true}}]};}
        return {rows:[{row:JSON.parse(args[0])}]};
      }
      async end(){ends++;active--;}
    }
    const run=async()=>{assert.equal(active,0);clock+=60000;};
    const invoke=()=>factory({Client:Native,withOwnedNativeClient,pgid:'UNIT',databaseUrl:'INERT',nativeGuard:nativeClientFailureGuard(),nativeClients:new Set(),a:{expected_database_owner:'postgres',expected_session_user:'postgres'},
      originalRows:async()=>{assert.equal(active,0);clock+=120000;return [{id:1,name:'fixture'}];},archive:{},api:{},mark:p=>phases.push(p),stable,insist:(v,m)=>assert.ok(v,m),
      STORAGE_CREDENTIAL_NONSECRET_SQL,run,bootstrap:'postgres',longWork:async()=>{assert.equal(active,0);clock+=240000;}});
    if(drift)await assert.rejects(invoke(),/Fresh native target identity changed/);else assert.equal((await invoke()).id.database_oid,'5');
    assert.equal(active,0);assert.equal(ends,connections);assert.equal(identityChecks,connections);assert.equal(credentialReads,drift?0:2);
    assert.equal(connections,drift?2:4);
  }
  const host=source.slice(source.indexOf('async function host(){'));
  assert.equal((host.match(/new Client\(/g)||[]).length,0,'All host clients use tracked scoped ownership');
  assert.ok(host.indexOf("mark('VERIFY_CURRENT_TARGET');await withDatabase(requireSameIdentity)")<host.indexOf("mark('BIND_PROVIDER_ENVELOPE')"));
  const gate=source.slice(source.indexOf('async function containerGate(){'),source.indexOf('async function host(){'));
  assert.match(gate,/await withOwnedNativeClient\(Client/);assert.match(gate,/nativeGuard.check\(\);phase='official_entrypoint_start'/);
  assert.match(host,/if\(!hostCleaning\)\{stop\(\);relayInspectionController.abort\(\)/);
  assert.match(host,/const value=await runOwned\(argv,options\)/);
});

test('post-startup stage journal preserves closed failure and cleanup progress outside custody',()=>{
  const tmp=mkdtempSync(resolve(tmpdir(),'host-stage-journal-'));
  try{
    const recorder=ownedHostStartupRecorder(tmp);recorder.record('HOST_STARTUP_READY',hostMemoryAvailability('MemAvailable: 4194304 kB\n',4*1024**3));
    const error=Object.assign(new Error(privateSentinels.join('\n')),{code:'08006',stack:privateSentinels.join('\n')});
    recorder.stage('PIN_PROVIDER_IMAGES','ENTER');recorder.stage('PIN_PROVIDER_IMAGES','NATIVE_CLIENT_ERROR',error);
    recorder.stage('CLEANUP_PROVIDER','ENTER');recorder.stage('EXPORT_FINAL_EVIDENCE','REFUSED',{code:'ENOSPC',path:privateSentinels[0]});
    const base=resolve(tmp,'official-local-storage-provider-evidence'),directory=resolve(base,readdirSync(base)[0]),files=readdirSync(directory).sort();
    assert.equal(files.length,5);
    for(const file of files){assert.equal(lstatSync(resolve(directory,file)).mode&0o777,0o600);assertNoPrivate(readFileSync(resolve(directory,file),'utf8'));}
    const failed=JSON.parse(readFileSync(resolve(directory,'HOST_STAGE_002.json'),'utf8'));assert.equal(failed.phase,'PIN_PROVIDER_IMAGES');assert.equal(failed.event,'NATIVE_CLIENT_ERROR');assert.equal(failed.sql_state,'08006');
    const exportFailure=JSON.parse(readFileSync(resolve(directory,'HOST_STAGE_004.json'),'utf8'));assert.equal(exportFailure.code,'ENOSPC');
    for(let i=4;i<128;i++)recorder.stage('CLEANUP_PROVIDER','ENTER');assert.throws(()=>recorder.stage('CLEANUP_PROVIDER','ENTER'),/bound/);
    let reads=0;const bad=new Proxy({},{getOwnPropertyDescriptor(){reads++;throw Error(privateSentinels[0]);}});
    assertNoPrivate(hostStageDiagnostic(privateSentinels[0],privateSentinels[0],bad));assert.equal(reads,0);
  }finally{rmSync(tmp,{recursive:true,force:true});}
});


test('host native failure cancels owned work but never interrupts cleanup subprocesses',()=>{
  const source=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
  const host=source.indexOf('async function host(){'),start=source.indexOf('  const nativeGuard=nativeClientFailureGuard(',host),end=source.indexOf('  const mark=',start);
  assert.ok(start>host&&end>start);
  const factory=new Function('ports',`const {nativeClientFailureGuard,hostCleaning,report,stop,relayInspectionController,relaySockets,insist}=ports;
    let failure=null,stopping=false;const deadline=Date.now()+10000;${source.slice(start,end)}return {nativeGuard,failure:()=>failure};`);
  for(const hostCleaning of [false,true]){
    let stops=0,aborts=0,destroys=0,reports=0;
    const {nativeGuard,failure}=factory({nativeClientFailureGuard,hostCleaning,report:()=>reports++,stop:()=>stops++,
      relayInspectionController:{abort:()=>aborts++},relaySockets:new Set([{destroy:()=>destroys++}]),insist:(v,m)=>assert.ok(v,m)});
    const emitter=nativeGuard.observe(new EventEmitter());emitter.emit('error',Object.assign(new Error(privateSentinels[0]),{code:'08006'}));
    assert.equal(stops,hostCleaning?0:1);assert.equal(aborts,hostCleaning?0:1);assert.equal(destroys,hostCleaning?0:1);assert.equal(reports,1);
    assert.ok(failure());assert.throws(()=>nativeGuard.check());assertNoPrivate({message:failure().message,code:failure().code});
  }
});


test('exact restore diagnostic records survive both privacy layers while arbitrary private stderr does not',()=>{
  const payload=privateSentinels.join('\n');
  const records=[privateRestoreStageDiagnostic('MATERIALIZE_ARCHIVE','ENTER'),
    privateRestoreStageDiagnostic('CONNECT_NATIVE_CLIENT','ENTER'),
    privateRestoreStageDiagnostic('ACQUIRE_RESTORE_SESSION_LOCK','REFUSED',Object.assign(new Error(payload),{code:'57014',query:payload,stack:payload})),
    privateRestoreStageDiagnostic('stage_fresh_private_database','REFUSED',{code:'IMMUTABLE_PRIVATE_DATA_COMMIT_NOT_ADMITTED',sql_state:'42501',source_phase:'FINAL_CURRENTNESS',detail:payload})];
  const raw=Buffer.from(payload+'\n'+records.map(JSON.stringify).join('\n')+'\n'+JSON.stringify({restore_phase:'connect',error:payload})+'\n');
  const ordinary=privateRestoreStreamDiagnostic(raw);assert.equal(Object.hasOwn(ordinary,'restore_diagnostics'),false);
  const first=privateRestoreStreamDiagnostic(raw,true);assert.deepEqual(first.restore_diagnostics,records);assertNoPrivate(first);
  const second=privateEvidenceReceipt('018.stderr',Buffer.from(JSON.stringify(first)));assert.deepEqual(second.restore_diagnostics,records);assertNoPrivate(second);
  assert.equal(Object.hasOwn(privateEvidenceReceipt('018.stdout',Buffer.from(JSON.stringify(first))),'restore_diagnostics'),false);
  const invalids=[{...records[0],message:payload},{...records[0],phase:payload},{...records[0],event:payload},
    {...records[0],sql_state:'JOHN1'},{...records[0],node_code:payload},{...records[0],code:payload},
    {...records[0],source_phase:payload},{...records[0],private_payload_exported:true},{...records[0],schema:'other'},
    {...records[0],code:{secret:payload}},{...records[0],code:['57014']}];
  for(const invalid of invalids){assert.equal(projectPrivateRestoreDiagnostic(invalid),null);assert.deepEqual(readPrivateRestoreDiagnostics(Buffer.from(JSON.stringify(invalid)+'\n')),[]);
    const tampered={...first,restore_diagnostics:[invalid]};const result=privateEvidenceReceipt('018.stderr',Buffer.from(JSON.stringify(tampered)));assert.equal(Object.hasOwn(result,'restore_diagnostics'),false);assertNoPrivate(result);}
  let traps=0;const hostile=new Proxy({},{getOwnPropertyDescriptor(){traps++;throw Error(payload);},ownKeys(){traps++;throw Error(payload);}});
  assert.equal(projectPrivateRestoreDiagnostic(hostile),null);
  const accessor=Object.defineProperty({...records[0]},'code',{get(){traps++;throw Error(payload);},enumerable:true});assert.equal(projectPrivateRestoreDiagnostic(accessor),null);
  const nested={...records[0],code:{toJSON(){traps++;throw Error(payload);}}};assert.equal(projectPrivateRestoreDiagnostic(nested),null);assert.equal(traps,0);
  assert.deepEqual(readPrivateRestoreDiagnostics(Buffer.from(Array(129).fill(JSON.stringify(records[0])).join('\n'))),[]);
  assert.deepEqual(readPrivateRestoreDiagnostics(Buffer.alloc(1024*1024+1)),[]);
  assert.deepEqual(readPrivateRestoreDiagnostics(Buffer.from(' '.repeat(2049)+JSON.stringify(records[0]))),[]);
  const duplicate=JSON.stringify(records[0]).replace('"phase":"MATERIALIZE_ARCHIVE"','"phase":"PRIVATE_RESTORE_FAILURE","phase":"MATERIALIZE_ARCHIVE"');
  assert.deepEqual(readPrivateRestoreDiagnostics(Buffer.from(duplicate)),[]);
});

test('restore diagnostic parser is restricted to the exact private stderr invocation',()=>{
  const argv=['taskset','-c','0',process.execPath,'--max-old-space-size=384',new URL('./production-restore.mjs',import.meta.url).pathname];
  assert.equal(exactPrivateRestoreInvocation(argv),true);
  for(const change of [a=>a[0]='docker',a=>a[1]='-a',a=>a[2]='0,1',a=>a[3]='/other/node',a=>a[4]='--max-old-space-size=256',a=>a[5]+='.other',a=>a.push('extra')]){
    const copy=[...argv];change(copy);assert.equal(exactPrivateRestoreInvocation(copy),false);
  }
  let traps=0;assert.equal(exactPrivateRestoreInvocation(new Proxy(argv,{get(){traps++;throw Error('trap');}})),false);
  const accessor=[...argv];Object.defineProperty(accessor,'0',{get(){traps++;throw Error('trap');}});assert.equal(exactPrivateRestoreInvocation(accessor),false);assert.equal(traps,0);
  const source=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
  assert.match(source,/privacy.privateData===true && exactPrivateRestoreInvocation\(argv\) && !cleanup && env.RESTORE_PRIVATE_DIAGNOSTICS==='bounded-v1'/);
  assert.match(source,/privateRestoreStreamDiagnostic\(raw,privateRestoreDiagnostics&&i===1\)/);
  assert.match(source,/privateRestoreDiagnostics:privacy.privateData/);
  assert.match(source,/privacy.privateData\?\{RESTORE_PRIVATE_DIAGNOSTICS:'bounded-v1'\}/);
});

test('production early private setup refuses with a marked phase and no raw exception',async()=>{
  const child=spawn(process.execPath,[new URL('./production-restore.mjs',import.meta.url).pathname],{
    cwd:resolve(new URL('..',import.meta.url).pathname),env:{PATH:process.env.PATH,RESTORE_PRIVATE_DIAGNOSTICS:'bounded-v1',REHEARSAL_SCOPE:'backup_only',
      OFFICIAL_LOCAL_STORAGE_PROVIDER:'true',RESTORE_DATABASE_ONLY:'true',RESTORE_ARCHIVE_VERIFY_KEY:'short'},stdio:['ignore','pipe','pipe']});
  const chunks=[[],[]];child.stdout.on('data',x=>chunks[0].push(x));child.stderr.on('data',x=>chunks[1].push(x));
  const code=await new Promise((yes,no)=>{child.once('error',no);child.once('close',yes);});assert.equal(code,1);
  assert.equal(Buffer.concat(chunks[0]).length,0);const raw=Buffer.concat(chunks[1]),records=readPrivateRestoreDiagnostics(raw);
  assert.deepEqual(records.map(x=>[x.phase,x.event]),[['LOAD_CONFIGURATION','ENTER'],['LOAD_CONFIGURATION','REFUSED']]);
  assert.equal(raw.toString(),records.map(JSON.stringify).join('\n')+'\n');assertNoPrivate(raw.toString());
});

test('actual connect and session-lock boundaries retain distinct safe failure phases',async()=>{
  const source=readFileSync(new URL('./production-restore.mjs',import.meta.url),'utf8');
  const start=source.indexOf("  privateRestorePhase('CONNECT_NATIVE_CLIENT');"),end=source.indexOf('try {\n  requireRestoreIntentFresh();\n  if (freshPrivateDatabase)',start);
  assert.ok(start>0&&end>start);
  const factory=new Function('ports',`const {db,privateRestorePhase,databaseOnly,assertProductionDatabaseIdentity}=ports;let restoreSessionLockHeld=false;return async()=>{${source.slice(start,end)}return restoreSessionLockHeld;};`);
  for(const failConnect of [true,false]){
    let queries=0,phase;const error=Object.assign(new Error(privateSentinels.join('\n')),{code:failConnect?'ECONNREFUSED':'57014'});
    let identityReads=0;
    const db={connect:async()=>{if(failConnect)throw error;},query:async sql=>{assert.match(sql,/^select pg_advisory_lock/);queries++;throw error;}};
    const run=factory({db,databaseOnly:false,assertProductionDatabaseIdentity:async(client,options)=>{
      assert.equal(client,db);assert.deepEqual(options,{migrationAuthority:true});identityReads++;
    },privateRestorePhase:x=>{phase=x;}});
    await assert.rejects(run(),e=>e===error);assert.equal(identityReads,failConnect?0:1);assert.equal(queries,failConnect?0:1);
    const diagnostic=privateRestoreStageDiagnostic(phase,'REFUSED',error),first=privateRestoreStreamDiagnostic(Buffer.from(JSON.stringify(diagnostic)+'\n'),true);
    const delivered=privateEvidenceReceipt('018.stderr',Buffer.from(JSON.stringify(first))).restore_diagnostics[0];
    assert.equal(delivered.phase,failConnect?'CONNECT_NATIVE_CLIENT':'ACQUIRE_RESTORE_SESSION_LOCK');assertNoPrivate(delivered);
    assert.equal(failConnect?delivered.node_code:delivered.sql_state,failConnect?'ECONNREFUSED':'57014');
  }
  assert.ok(source.indexOf("privateRestorePhase('MATERIALIZE_ARCHIVE')")<source.indexOf('const verifiedArchive = materializeVerifiedArchive'));
  for(const phase of ['VALIDATE_ARCHIVE_INVENTORY','PREPARE_ORIGINAL_SOURCE','VALIDATE_TARGET_SCOPE','CAPTURE_ORIGINAL_INTENT','VALIDATE_ORIGINAL_INTENT','CAPTURE_LOCAL_PROVIDER','VERIFY_LOCAL_PROVIDER_OWNER'])
    assert.ok(source.includes("privateRestorePhase('"+phase+"')"));
  assert.match(source,/try\{await runRestoreLifecycle\(\);\}/);
  assert.match(source,/if\(privateDiagnosticsRequested\)process.exitCode=1;else throw error/);
});


test('shipping private runner persists closed restore stderr only and rejects diagnostic opt-in for other children',async()=>{
  const source=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
  const start=source.indexOf('function runner('),end=source.indexOf('export function redactProviderLogs(',start);
  const factory=new Function('ports',`const {insist,Date,stopping,memoryFloor,resolve,durable,hash,stable,spawn,liveGroups,ticks,CAP,pause,existsSync,Buffer,writeFileSync,privateRestoreStreamDiagnostic,redactProviderLogs,exactPrivateRestoreInvocation}=ports;
    ${source.slice(start,end)}return runner;`);
  const root=mkdtempSync(resolve(tmpdir(),'restore-diagnostic-transport-'));
  let births=0;
  try{
    const diagnostic=privateRestoreStageDiagnostic('ACQUIRE_RESTORE_SESSION_LOCK','REFUSED',{code:'57014'});
    const payload=privateSentinels.join('\n')+'\n'+JSON.stringify(diagnostic)+'\n';
    const program=`process.stdout.write(${JSON.stringify(payload)});process.stderr.write(${JSON.stringify(payload)});process.exitCode=17;`;
    const runner=factory({insist:(v,m)=>assert.ok(v,m),Date,stopping:false,memoryFloor:()=>{},resolve,
      durable:(path,value)=>{const fd=openSync(path,'wx',0o600);try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd);}finally{closeSync(fd);}},
      hash:value=>createHash('sha256').update(value).digest('hex'),stable,
      spawn:(cmd,args,options)=>{births++;assert.equal(cmd,'taskset');return spawn(process.execPath,['-e',program],options);},
      liveGroups:new Set(),ticks:pid=>readFileSync('/proc/'+pid+'/stat','utf8').split(') ')[1].split(' ')[19],CAP:1048576,
      pause:ms=>new Promise(r=>setTimeout(r,ms)),existsSync,Buffer,writeFileSync,privateRestoreStreamDiagnostic,
      redactProviderLogs:()=>assert.fail('No generic redaction'),exactPrivateRestoreInvocation});
    const privacy={privateData:true},run=runner(root,()=>Date.now()+10000,{deadline:null},privacy);
    const argv=['taskset','-c','0',process.execPath,'--max-old-space-size=384',new URL('./production-restore.mjs',import.meta.url).pathname];
    const options={env:{RESTORE_PRIVATE_DIAGNOSTICS:'bounded-v1'},privateRestoreDiagnostics:true};
    await assert.rejects(run(argv,options));assert.equal(births,1);
    const stderr=readFileSync(resolve(root,'001.stderr')),stdout=JSON.parse(readFileSync(resolve(root,'001.stdout'),'utf8'));
    assert.deepEqual(JSON.parse(stderr).restore_diagnostics,[diagnostic]);assert.equal(Object.hasOwn(stdout,'restore_diagnostics'),false);
    assert.deepEqual(privateEvidenceReceipt('001.stderr',stderr).restore_diagnostics,[diagnostic]);
    for(const file of readdirSync(root))assertNoPrivate(readFileSync(resolve(root,file),'utf8'));
    await assert.rejects(run(['docker','logs','owned'],options));await assert.rejects(run(argv,{...options,cleanup:true}));
    await assert.rejects(run(argv,{...options,env:{}}));privacy.privateData=false;await assert.rejects(run(argv,options));assert.equal(births,1);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('fresh factory failure metadata survives both projections without private error fields',async()=>{
 const {recordImmutableFreshFailure,readImmutableFreshFailure,immutableFreshDiagnosticFields}=await import('./immutable-private-stage-diagnostic.mjs');
 const payload=privateSentinels.join('\n');
 for(let ordinal=1;ordinal<=13;ordinal++){
  const error=Object.freeze(Object.assign(new Error('Exact original messenger function/ACL/trigger predecessor differs'),{code:'55000',detail:payload,query:payload,stack:payload}));
  recordImmutableFreshFailure(error,{initializer_stage:'INSTALL_PINNED_STATEMENT',initializer_operation:'EXECUTE_QUERY',source_statement:String(ordinal).padStart(2,'0'),unexpected:payload});
  recordImmutableFreshFailure(error,{fresh_stage:'INITIALIZE_SOURCE'});
  const record=privateRestoreStageDiagnostic('stage_fresh_private_database','REFUSED',error);
  const first=privateRestoreStreamDiagnostic(Buffer.from(JSON.stringify(record)+'\n'),true);
  const result=privateEvidenceReceipt('018.stderr',Buffer.from(JSON.stringify(first))).restore_diagnostics[0];
  assert.deepEqual(result,record);assert.equal(result.source_statement,String(ordinal).padStart(2,'0'));assert.equal(result.fresh_stage,'INITIALIZE_SOURCE');
  assert.equal(result.fresh_refusal,'MESSENGER_PREDECESSOR_DIFFERS');assert.equal(result.sql_state,'55000');assertNoPrivate(result);
  for(const field of ['fresh_stage','initializer_stage','initializer_operation','source_statement','fresh_refusal']){
   assert.equal(projectPrivateRestoreDiagnostic({...record,[field]:payload}),null);
  }
 }
 let traps=0;const proxy=new Proxy({},{get(){traps++;throw Error(payload);},getOwnPropertyDescriptor(){traps++;throw Error(payload);},ownKeys(){traps++;throw Error(payload);}});
 recordImmutableFreshFailure(proxy,proxy);assert.deepEqual(readImmutableFreshFailure(proxy),{});assert.deepEqual(immutableFreshDiagnosticFields(proxy),{});
 const accessor={};for(const key of ['message','code','fresh_stage','initializer_stage','initializer_operation','source_statement','fresh_refusal'])Object.defineProperty(accessor,key,{get(){traps++;throw Error(payload);}});
 recordImmutableFreshFailure(accessor,accessor);assert.deepEqual(readImmutableFreshFailure(accessor),{});assert.deepEqual(immutableFreshDiagnosticFields(accessor),{});assert.equal(traps,0);
 for(const message of [payload,'Exact original messenger function/ACL/trigger predecessor differs '+payload])
  assert.deepEqual(readImmutableFreshFailure(Object.assign(new Error(message),{code:'55000'})),{});
 assert.deepEqual(readImmutableFreshFailure(Object.assign(new Error('Exact original messenger function/ACL/trigger predecessor differs'),{code:'XX001'})),{});
 assert.deepEqual(immutableFreshDiagnosticFields({initializer_stage:'RESTORE_METADATA',source_statement:'04'}),{initializer_stage:'RESTORE_METADATA'});
});

test('standalone worker carries its exact read-only helper and refuses missing or changed dependency before import',async()=>{
 const dir=mkdtempSync(resolve(tmpdir(),'owned-worker-import-'));
 const invoke=()=>new Promise((yes,no)=>{
  const child=spawn(process.execPath,['--input-type=module','-e',`await import(${JSON.stringify(new URL('file://'+resolve(dir,'worker.mjs')).href)});`],{env:{PATH:process.env.PATH},stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='';child.stdout.on('data',b=>{stdout+=b;});child.stderr.on('data',b=>{stderr+=b;});child.once('error',no);child.once('close',code=>yes({code,stdout,stderr}));
 });
 try{
  const bound=stageOwnedStorageWorker(dir),helper=resolve(dir,'immutable-private-stage-diagnostic.mjs'),worker=resolve(dir,'worker.mjs');
  assert.deepEqual(Object.keys(bound).sort(),['diagnostic_helper_bytes','diagnostic_helper_sha256','worker_sha256']);
  assert.equal(lstatSync(helper).mode&0o777,0o400);assert.equal(lstatSync(worker).mode&0o777,0o400);
  assert.equal(createHash('sha256').update(readFileSync(helper)).digest('hex'),bound.diagnostic_helper_sha256);
  assert.equal(readFileSync(helper).length,bound.diagnostic_helper_bytes);assert.equal(createHash('sha256').update(readFileSync(worker)).digest('hex'),bound.worker_sha256);
  assert.equal(verifyOwnedDiagnosticBinding(bound),true);
  for(const bad of [{},{...bound,diagnostic_helper_sha256:'0'.repeat(64)},{...bound,diagnostic_helper_bytes:0}])assert.throws(()=>verifyOwnedDiagnosticBinding(bad));
  const receipt=privateEvidenceReceipt('WORKER_INPUT_REDACTED.json',Buffer.from(JSON.stringify({...bound,payload:privateSentinels.join('\n')})));
  assert.equal(receipt.diagnostic_helper_sha256,bound.diagnostic_helper_sha256);assert.equal(receipt.diagnostic_helper_bytes,bound.diagnostic_helper_bytes);assertNoPrivate(receipt);
  const good=await invoke();assert.equal(good.code,0);assert.equal(good.stdout,'');assert.equal(good.stderr,'');
  renameSync(helper,helper+'.held');const missing=await invoke();assert.notEqual(missing.code,0);assert.equal(missing.stdout,'');renameSync(helper+'.held',helper);
  chmodSync(helper,0o600);writeFileSync(helper,"process.stdout.write('UNTRUSTED_HELPER_EXECUTED');\n");chmodSync(helper,0o400);
  const changed=await invoke();assert.notEqual(changed.code,0);assert.equal(changed.stdout,'');assert.ok(changed.stderr.includes('Fixed diagnostic helper differs.'));assert.ok(!changed.stderr.includes('UNTRUSTED_HELPER_EXECUTED'));
  assert.throws(()=>stageOwnedStorageWorker(dir));
 }finally{rmSync(dir,{recursive:true,force:true});}
});


test('owned PostgreSQL relay permits quiet native work up to the existing child deadline and records timeout metadata only',()=>{
 const source=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
 assert.ok(source.includes('const privateRestoreWorkTimeoutMs=1900000;'));
 assert.ok(source.includes('socket.setTimeout(restoreTimeoutMs)'));
 assert.ok(source.includes("timeout:restoreTimeoutMs,diagnosticOperation:'RESTORE_PRIVATE_DATA_AND_STORAGE'"));
 assert.doesNotMatch(source,/socket\.setTimeout\(30000\)/);
 assert.ok(source.includes('relay_transport:{socket_timeout_count:relaySocketTimeouts,socket_timeout_ms:restoreTimeoutMs}'));
 const start=source.indexOf("socket.on('timeout',"),end=source.indexOf("socket.on('error',",start);
 const handlers=new Map(),factory=new Function('ports',`const {socket,Math}=ports;let relaySocketTimeouts=0;${source.slice(start,end)}return ()=>relaySocketTimeouts;`);
 let destroys=0;const count=factory({socket:{on:(name,callback)=>handlers.set(name,callback),destroy:()=>destroys++},Math});
 for(let i=0;i<80;i++)handlers.get('timeout')();
 assert.equal(count(),64);assert.equal(destroys,80);
 assert.ok(source.includes('await closeOwnedRelay(relay,sockets,Date.now()+15000)'));
});


test('private PostgreSQL process observation distinguishes backend death and cgroup OOM without exporting logs',()=>{
 const raw='PRIVATE FIXTURE Ada; INSERT SECRET';
 const observed=privatePostgresProcessDiagnostic({Running:true,OOMKilled:false,ExitCode:0,Error:raw},'low 0\nhigh 0\nmax 41\noom 2\noom_kill 1\noom_group_kill 0\n','2026-11-20 UTC LOG:  server process (PID 318) was terminated by signal 9: Killed\n'+raw);
 assert.deepEqual(observed,{running:true,oom_killed:false,exit_code:0,cgroup_oom:'2',cgroup_oom_kill:'1',backend_sigkill_observed:true,backend_sigsegv_observed:false,metadata_only:true,private_payload_exported:false});assertNoPrivate(observed);assert.ok(!JSON.stringify(observed).includes(raw));
 assert.equal(privatePostgresProcessDiagnostic({},raw,raw).cgroup_oom_kill,null);
 assert.equal(privatePostgresProcessDiagnostic({},'oom_kill SECRET\n','row: SIGKILL PRIVATE').backend_sigkill_observed,false);
 let reads=0;const hostile={};Object.defineProperty(hostile,'Running',{get(){reads++;throw Error(raw);}});
 assert.equal(privatePostgresProcessDiagnostic(hostile,'','').running,null);assert.equal(reads,0);
 const proxy=new Proxy({},{getOwnPropertyDescriptor(){throw Error(raw);}});assert.equal(privatePostgresProcessDiagnostic(proxy,'','').running,null);
 const source=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
 assert.ok(source.indexOf('finalPostgresProcess=privatePostgresProcessDiagnostic')<source.indexOf("await docker(['rm','-f',cid]"));
 assert.ok(source.includes("['exec',cid,'cat','/sys/fs/cgroup/memory.events']"));
});


test('the current original-owner PostgreSQL fixture has 6GiB restore memory and a 4GiB private data volume',()=>{
 const fixture=(memory,tmpfs=2)=>({Id:'a'.repeat(64),Name:'/unit_owned',Config:{Image:PG_IMAGE},HostConfig:{Memory:memory*1024**3,MemorySwap:memory*1024**3,NanoCpus:1e9,PidsLimit:256,Tmpfs:{'/var/lib/postgresql/data':'rw,size='+tmpfs+'g'}}});
 for(const [profile,expected,tmpfs] of [['native-text-v4-fresh-supabase-admin',2,2],['immutable-private-fresh-postgres',6,4]]){
  assert.equal(assertPinnedPgResources(fixture(expected,tmpfs),'a'.repeat(64),'unit_owned',profile),true);
  for(const memory of [1,2,3,4,6].filter(value=>value!==expected))assert.throws(()=>assertPinnedPgResources(fixture(memory,tmpfs),'a'.repeat(64),'unit_owned',profile));
  for(const mutate of [v=>v.HostConfig.MemorySwap=3*1024**3,v=>v.HostConfig.NanoCpus=2e9,v=>v.HostConfig.PidsLimit=512,v=>v.HostConfig.Tmpfs['/var/lib/postgresql/data']='rw,size=3g',v=>v.Id='b'.repeat(64),v=>v.Config.Image='unpinned']){const v=fixture(expected,tmpfs);mutate(v);assert.throws(()=>assertPinnedPgResources(v,'a'.repeat(64),'unit_owned',profile));}
 }
 assert.equal(assertPinnedPgResources(fixture(1,1),'a'.repeat(64),'unit_owned','immutable-private-fresh-supabase-admin'),true);
 assert.throws(()=>assertPinnedPgResources(fixture(2),'a'.repeat(64),'unit_owned','immutable-private-fresh-supabase-admin'));
 assert.throws(()=>assertPinnedPgResources(fixture(2),'a'.repeat(64),'unit_owned','caller-selected'));
 const runner=readFileSync(new URL('./run-private-backup-only-rehearsal.mjs',import.meta.url),'utf8');
 assert.equal(pinnedPgMemory('immutable-private-fresh-postgres'),'4g');
 assert.ok(runner.includes("const pgMemory=pinnedPgMemory(ownerProfile.id==='immutable-private-current-postgres'?'immutable-private-fresh-postgres':'immutable-private-fresh-supabase-admin')"));
 assert.ok(runner.includes("'--memory',pgMemory,'--memory-swap',pgMemory,'--cpus','1','--pids-limit','256',...pgDataMount"));
 assert.ok(runner.includes(":['--tmpfs',scratchPaths[0]+':rw,size='+pgMemory]"));
 assert.ok(runner.indexOf('ownerProfile=readVerifiedImmutableBootstrapOwnerProfile')<runner.indexOf('const pgMemory='));
});


test('actual rehearsal host binds the same closed PostgreSQL memory allowance it verifies',async()=>{
 const source=readFileSync(new URL('./run-official-local-storage-rehearsal.mjs',import.meta.url),'utf8');
 const helperStart=source.indexOf('function requirePinnedPgRestoreMemory('),helperEnd=source.indexOf('const hostStartupPhases=',helperStart);
 assert.ok(helperStart>0&&helperEnd>helperStart);
 const start=source.indexOf("    mark('BOUND_OWNED_POSTGRES');"),end=source.indexOf('    const pgPorts=',start);assert.ok(start>0&&end>start);
 const runBlock=new Function('ports',`const {mark,pinnedPgRestoreMemory,a,memoryFloor,run,pgid,pgName,inspectFormat,assertPinnedPgResources,s,diskScratchArchiveDigest}=ports;${source.slice(helperStart,helperEnd)}return(async()=>{${source.slice(start,end)}})();`);
 for(const [profile,expectedHostGiB] of [['native-text-v4-fresh-supabase-admin',4],['immutable-private-fresh-supabase-admin',0],['immutable-private-fresh-postgres',8]]){
  const expected=pinnedPgRestoreMemory(profile),cid='a'.repeat(64),name='unit_owned',commands=[],floors=[];
  const fixture={Id:cid,Name:'/'+name,Config:{Image:PG_IMAGE},HostConfig:{Memory:parseInt(expected)*1024**3,MemorySwap:parseInt(expected)*1024**3,NanoCpus:1e9,PidsLimit:256,Tmpfs:{'/var/lib/postgresql/data':'rw,size='+pinnedPgMemory(profile)}}};
  const ports={mark:x=>assert.equal(x,'BOUND_OWNED_POSTGRES'),pinnedPgRestoreMemory,a:{source_profile:profile},s:{archive_digest:'legacy'},diskScratchArchiveDigest:'current429',memoryFloor:x=>floors.push(x),run:async args=>{commands.push(args);return args[1]==='inspect'?JSON.stringify(fixture):'';},pgid:cid,pgName:name,inspectFormat:'UNIT',assertPinnedPgResources};
  await runBlock(ports);assert.deepEqual(commands[0],['docker','update','--memory',expected,'--memory-swap',expected,'--cpus','1','--pids-limit','256',cid]);assert.deepEqual(floors,expectedHostGiB?[expectedHostGiB*1024**3]:[]);
  fixture.HostConfig.Memory=3*1024**3;await assert.rejects(runBlock(ports));
 }
 assert.throws(()=>pinnedPgMemory('caller-selected'));
 assert.throws(()=>pinnedPgRestoreMemory('caller-selected'));
});

test('bounded substage checkpoints survive both privacy layers without changing source execution or admitting work',async()=>{
 const {removeCurrent429Qualification}=await import('./private-context-cost-source-proof.mjs');
 const {recordImmutableFreshProgress}=await import('./immutable-private-stage-diagnostic.mjs?bounded_progress_unit_20261120');
 const keys=['RESTORE_PRIVATE_DIAGNOSTICS','REHEARSAL_SCOPE','OFFICIAL_LOCAL_STORAGE_PROVIDER','RESTORE_DATABASE_ONLY'];
 const wanted=['bounded-v1','backup_only','true','true'],saved=keys.map(k=>process.env[k]),originalError=console.error,lines=[];
 try{
  console.error=line=>lines.push(line);
  for(let omit=0;omit<keys.length;omit++){
   keys.forEach((k,i)=>process.env[k]=wanted[i]);delete process.env[keys[omit]];
   recordImmutableFreshProgress({fresh_stage:'INITIALIZE_SOURCE'});assert.equal(lines.length,0);
  }
  keys.forEach((k,i)=>process.env[k]=wanted[i]);
  const payload=privateSentinels.join('\n');let traps=0;
  const proxy=new Proxy({},{getOwnPropertyDescriptor(){traps++;throw Error(payload);},ownKeys(){traps++;throw Error(payload);}});
  recordImmutableFreshProgress(proxy);assert.equal(traps,0);assert.equal(lines.length,0);
  for(let i=0;i<80;i++)recordImmutableFreshProgress({initializer_stage:'INSTALL_PINNED_STATEMENT',initializer_operation:'READ_PINNED_STATEMENT',source_statement:String(i%13+1).padStart(2,'0'),unexpected:payload});
  assert.equal(lines.length,64);
  const refusal=privateRestoreStageDiagnostic('stage_fresh_private_database','REFUSED',{code:'PRIVATE_ORIGINAL_DATA_IMPORT_UNSUPPORTED'},{fresh_stage:'IMPORT_ORIGINAL_DATA'});
  const raw=Buffer.from(lines.join('\n')+'\n'+JSON.stringify(refusal)+'\n'+payload);
  const first=privateRestoreStreamDiagnostic(raw,true),second=privateEvidenceReceipt('018.stderr',Buffer.from(JSON.stringify(first)));
  assert.equal(second.restore_diagnostics.length,65);assert.deepEqual(second.restore_diagnostics.at(-1),refusal);assertNoPrivate(first);assertNoPrivate(second);
  const failure=await import('./immutable-private-stage-diagnostic.mjs?bounded_progress_write_failure_unit_20261120');
  console.error=()=>{throw Error(payload);};assert.doesNotThrow(()=>failure.recordImmutableFreshProgress({fresh_stage:'INITIALIZE_SOURCE'}));
 }finally{console.error=originalError;keys.forEach((k,i)=>{if(saved[i]===undefined)delete process.env[k];else process.env[k]=saved[i];});}
 const hash=v=>createHash('sha256').update(v).digest('hex');
 for(const [path,pin]of [['immutable-private-source-initializer.mjs','43d7d9af01713b72979b466d503be333ba4b6665e5e4f2340b602b22b5475d79'],['immutable-private-data-import.mjs','3bb989f9b40ab83ef16330f6f79bb36355db5118810ed201cd797b5ee3590558']]){
  let source=readFileSync(new URL('./'+path,import.meta.url),'utf8');
  if(path==='immutable-private-data-import.mjs')source=removeCurrentBoundedOrdinaryConsumerSource(source);
  else source=removeCurrent429Qualification('scripts/'+path,source);
  assert.ok(source.includes('recordImmutableFreshProgress({'));
  source=source.replace(/^[ \t]*recordImmutableFreshProgress\(\{[^;\n]+\}\);\n/gm,'').replace('recordImmutableFreshFailure,recordImmutableFreshProgress','recordImmutableFreshFailure');
  assert.equal(hash(source),pin,'every validation, SQL, refusal, cleanup and deadline byte survives: '+path);
 }
 const helper=removeOrdinaryProgressObservations('immutable-private-stage-diagnostic.mjs',readFileSync(new URL('./immutable-private-stage-diagnostic.mjs',import.meta.url),'utf8'));
 assert.equal(hash(helper.slice(0,helper.indexOf('\n// Bounded observational checkpoints'))),'bffc1c516cbd8e22fc3527f01a509251ecaeb0b4372977546c1466852730bc8f');
});

test('only the exact 55000 authority reconciliation refusal labels survive both private stderr projections',()=>{
  const phase='reconcile_committed_fresh_original_authority',code='IMMUTABLE_FRESH_AUTHORITY_OUTCOME_UNKNOWN';
  const source=readFileSync(new URL('./immutable-private-data-import.mjs',import.meta.url),'utf8');
  const block=source.split('export async function reconcileCommittedImmutableFreshAuthority(options){')[1]
    .split('const refusals=[')[1].split('];')[0];
  const labels=[...block.matchAll(/'([^']+)'/g)].map(m=>m[1]);
  assert.equal(labels.length,26);
  assert.equal(createHash('sha256').update(JSON.stringify(labels)).digest('hex'),
    'd93ae4078610cf1cda5f212cddfa942f7e909e71dd866843a416a7f53debb275');
  const payload=privateSentinels.join('\n');
  const error={code,sql_state:'55000',message:payload,stack:payload,detail:payload,query:payload};
  const records=labels.map(authority_refusal=>{
    const record=privateRestoreStageDiagnostic(phase,'REFUSED',{...error,authority_refusal});
    assert.deepEqual(record,{schema:'custodial.private-restore-stage.v1',phase,event:'REFUSED',
      private_payload_exported:false,code,sql_state:'55000',authority_refusal});
    return record;
  });
  const raw=Buffer.from([payload,...records.map(record=>JSON.stringify(record)),''].join('\n'));
  const first=privateRestoreStreamDiagnostic(raw,true);
  assert.deepEqual(first.restore_diagnostics,records);
  const delivered=privateEvidenceReceipt('017.stderr',Buffer.from(JSON.stringify(first)));
  assert.deepEqual(delivered.restore_diagnostics,records);
  assertNoPrivate(first);assertNoPrivate(delivered);
  for(const invalid of [{phase:'read_committed_fresh_original_authority'}, {phase:'restore_storage'},
    {event:'ENTER'}, {code:'IMMUTABLE_FRESH_AUTHORITY_COMMIT_OUTCOME_UNKNOWN'}, {code:'55000'},
    {sql_state:'42501'}, {sql_state:55000}, {sql_state:undefined}, {authority_refusal:payload},
    {authority_refusal:labels[0]+' '}, {authority_refusal:labels[0]+'\n'}, {authority_refusal:[labels[0]]}]){
    const tampered={...records[0],...invalid};
    assert.equal(projectPrivateRestoreDiagnostic(tampered),null);
    const projected=privateRestoreStageDiagnostic(tampered.phase,tampered.event,tampered);
    assert.equal(Object.hasOwn(projected,'authority_refusal'),false);
    const second=privateEvidenceReceipt('017.stderr',Buffer.from(JSON.stringify({...first,restore_diagnostics:[tampered]})));
    assert.equal(Object.hasOwn(second,'restore_diagnostics'),false);
  }
  assert.equal(Object.hasOwn(privateRestoreStageDiagnostic(phase,'REFUSED',{...error,message:labels[0]}),'authority_refusal'),false);
  let traps=0;
  const accessor=Object.defineProperty({...error},'authority_refusal',{get(){traps++;throw Error(payload);},enumerable:true});
  const hostile=new Proxy({...error,authority_refusal:labels[0]},{getOwnPropertyDescriptor(){traps++;throw Error(payload);}});
  for(const value of [accessor,hostile])assert.equal(Object.hasOwn(privateRestoreStageDiagnostic(phase,'REFUSED',value),'authority_refusal'),false);
  assert.equal(traps,0);
});

// No private timestamps are embedded in these committed cases. The full hash is
// from the authenticated archive. The loader hash is from the immutable OCI image.
test('the hosted Storage image requires both reviewed inventories, profile and terminal migration',async()=>{
  const {assertHostedStorage82Evidence,officialStorageForArchive,validatePinnedOfficialImage,validatePinnedOfficialMirror,
    diskScratchArchiveDigest,IMAGE}=await import('./run-official-local-storage-rehearsal.mjs');
  const valid={profile:'immutable-private-fresh-postgres',count:82,
    fullHash:'ba5cb04224f3031affe55996654623c682adde187a3e7b2610cdcd00126bee11',
    loaderHash:'4b10cf7e709c51b93e6a55e414e1f827069049715ce7dbef2bd601b2627f1c51',lastName:'s3-multipart-uploads-parts-index'};
  const pinned='docker.io/supabase/storage-api@sha256:6db2bcb401c919e612b99204ef9984707a0a943ef62f56c2d93693e455fab8bb';
  assert.deepEqual(assertHostedStorage82Evidence(valid),{image:pinned,freezeAt:valid.lastName});
  for(const change of [{count:81},{count:83},{loaderHash:valid.fullHash},{fullHash:valid.loaderHash},{lastName:'object-versioning-core'},
    {profile:'immutable-private-fresh-supabase-admin'},{profile:'native-text-v4-fresh-supabase-admin'}])
    assert.throws(()=>assertHostedStorage82Evidence({...valid,...change}));
  const metadata={id:'sha256:'+'d'.repeat(64),repo_digests:[pinned.slice('docker.io/'.length)],user:''};
  for(const verify of [validatePinnedOfficialMirror,validatePinnedOfficialImage]){
    assert.equal(verify(metadata,pinned),metadata.id);
    assert.throws(()=>verify(metadata));assert.throws(()=>verify({...metadata,user:'other'},pinned));
    assert.throws(()=>verify({...metadata,repo_digests:[IMAGE]},pinned));assert.throws(()=>verify(metadata,'supabase/storage-api:latest'));
  }
  const legacyRows=[{id:0,name:'previously-accepted-private-migration',hash:'a'.repeat(40)}];
  assert.deepEqual(officialStorageForArchive('c'.repeat(64),valid.profile,legacyRows),{image:IMAGE,freezeAt:legacyRows[0].name});
  assert.throws(()=>officialStorageForArchive(diskScratchArchiveDigest,valid.profile,legacyRows));
  assert.throws(()=>officialStorageForArchive('c'.repeat(64),'native-text-v4-fresh-supabase-admin',legacyRows));
});
