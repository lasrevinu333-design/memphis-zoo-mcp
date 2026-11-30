import assert from 'node:assert/strict';
import fs from 'node:fs';import {join,resolve} from 'node:path';import {tmpdir} from 'node:os';import {createHash} from 'node:crypto';
import {fullCandidateMigrationCommand} from './run-release-migration-full-candidate.mjs';
import {targetCaptureCommand} from './run-release-migration-target-capture.mjs';
import {readTargetCaptureSourceClosure,assertTargetCaptureBoundary,assertOwnedTargetMetadata,targetCaptureState,assertTargetCapturePendingPlan,writeTargetCapture} from './release-migration-target-capture.mjs';
import {materializeVerifiedArchive,readVerifiedMigrationTargetCaptureSource} from './disaster-recovery-archive.mjs';
import {archiveSignatureBinding,signBinding,stableJsonFile,stableJsonFileSha256} from './disaster-recovery-crypto.mjs';
import {bindBackupSchemaExtension} from './backup-release-schema-binding.mjs';
import {historical304ForwardBytes,withCurrentMigrationSourceFixture} from './fixtures/current-migration-source-fixtures.mjs';
import {validateOriginal235PreservationPlan} from './isolated-release-data-preservation.mjs';
import {assertReleaseWorkflowSource} from './release-migration-workflow-preflight.mjs';
import {readMigrationReplayPlan} from './migration-replay-order.mjs';
import {bindExistingPostgresForwardSources} from './production-forward-source.mjs';
import {fingerprintSchemaCatalog} from './schema-fingerprint-catalog.mjs';
const root=resolve(new URL('..',import.meta.url).pathname),sha=x=>createHash('sha256').update(x).digest('hex');
let checks=0;const run=(name,fn)=>{fn();checks++;};
const boundary=()=>({rehearsal:true,apply:true,databaseUrl:'postgresql://postgres:UNIT@127.0.0.1:9999/mz_schema_rebuild_UNIT'});
run('explicit isolated postgres target accepted',()=>assertTargetCaptureBoundary(boundary()));
for(const [key,value]of [['rehearsal',false],['apply',false],['databaseUrl','postgres://postgres:UNIT@db.example.invalid/mz_schema_rebuild_UNIT'],['databaseUrl','postgres://postgres:UNIT@127.0.0.1/postgres'],['databaseUrl','postgres://supabase_admin:UNIT@127.0.0.1/mz_schema_rebuild_UNIT'],['databaseUrl','https://postgres:UNIT@127.0.0.1/mz_schema_rebuild_UNIT'],['testFingerprint','f'.repeat(64)],['testCounts','{}'],['failAfterOrder','1']])run('boundary refuses '+key+':'+value,()=>assert.throws(()=>assertTargetCaptureBoundary({...boundary(),[key]:value})));
const target=()=>({databaseUrl:'postgresql://postgres:UNIT@127.0.0.1:9999/mz_schema_rebuild_123',runId:'123',container:'mz_schema_rebuild_123',image:{id:'sha256:'+'c'.repeat(64),digests:['supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed']},metadata:{id:'a'.repeat(64),image:'sha256:'+'c'.repeat(64),image_reference:'supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed',running:true,privileged:false,ports:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'9999'}]},mounts:[]}});
run('exact newly owned pinned loopback container metadata joins target',()=>assertOwnedTargetMetadata(target()));
run('actual39621758899 ephemeral request blank is not the allocated mapping',()=>{const x=target(),requested={'5432/tcp':[{HostIp:'127.0.0.1',HostPort:''}]};assert.throws(()=>assertOwnedTargetMetadata({...x,metadata:{...x.metadata,ports:requested}}));x.databaseUrl='postgresql://postgres:UNIT@127.0.0.1:32768/mz_schema_rebuild_123';x.metadata.ports={'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'32768'}]};assertOwnedTargetMetadata(x);});
for(const [name,ports]of [['blank port',{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:''}]}],['missing port',{}],['additional mapping',{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'9999'},{HostIp:'127.0.0.1',HostPort:'8888'}]}],['extra port',{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'9999'}],'5433/tcp':[{HostIp:'127.0.0.1',HostPort:'9998'}]}],['wildcard bind',{'5432/tcp':[{HostIp:'0.0.0.0',HostPort:'9999'}]}],['wrong allocated port',{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'32768'}]}]])run('actual allocated target refuses '+name,()=>{const x=target();x.metadata.ports=ports;assert.throws(()=>assertOwnedTargetMetadata(x));});

for(const [name,change]of [['wrong run',x=>x.runId='124'],['stopped',x=>x.metadata.running=false],['wrong image',x=>x.metadata.image='sha256:'+'b'.repeat(64)],['mutable tag',x=>x.metadata.image_reference='supabase/postgres:latest'],['missing repository pin',x=>x.image.digests=[]],['public port',x=>x.metadata.ports['5432/tcp'][0].HostIp='0.0.0.0'],['wrong port',x=>x.metadata.ports['5432/tcp'][0].HostPort='8888'],['old volume',x=>x.metadata.mounts.push({Type:'volume'})],['privileged',x=>x.metadata.privileged=true]])run('owned target refuses '+name,()=>{const x=target();change(x);assert.throws(()=>assertOwnedTargetMetadata(x));});
const declaredState=JSON.parse(fs.readFileSync(join(root,'release/production-migration-state.json')));
const inspectionPlan=readTargetCaptureSourceClosure(root);
run('exact inspection source qualifies for isolated capture with the signed predecessor retained',()=>{
 assert.equal(inspectionPlan.canonical_source_count,330);
 assert.equal(inspectionPlan.inspection_append.append.length,19);
 assert.equal(inspectionPlan.inspection_append.production_execution_authorized,false);
 assert.equal(inspectionPlan.runtime_admission,false);
 assertTargetCapturePendingPlan(inspectionPlan.pending,declaredState.pending_migrations,inspectionPlan);
 validateOriginal235PreservationPlan(root,inspectionPlan.pending);
});
run('changed inspection SQL, a copied closure, and the earlier release capture cannot admit this candidate',()=>{
 const changed=structuredClone(inspectionPlan.pending);changed.at(-1).sha256='f'.repeat(64);
 assert.throws(()=>assertTargetCapturePendingPlan(changed,declaredState.pending_migrations,inspectionPlan));
 assert.throws(()=>assertTargetCapturePendingPlan(inspectionPlan.pending,declaredState.pending_migrations,structuredClone(inspectionPlan)));
 assert.throws(()=>assertReleaseWorkflowSource(root),/capture covers 311 migrations; the candidate contains 330/);
});
await withCurrentMigrationSourceFixture(root,311,async fixtureRoot=>{
const actualPlan=bindExistingPostgresForwardSources(fixtureRoot,readMigrationReplayPlan(fixtureRoot).files.slice(134).map((file,i)=>({order:i+1,file,phase:file.slice(15,-4),source_migration_version:file.slice(0,14),sha256:sha(fs.readFileSync(join(fixtureRoot,'supabase/migrations',file)))})));
const closure=readTargetCaptureSourceClosure(fixtureRoot);
run('exact current311 plan accepts the preserved actual declaration',()=>{assert.equal(closure.canonical_source_count,311);assert.equal(closure.pending.length,177);assert.equal(closure.runtime_admission,false);assert.deepEqual(assertTargetCapturePendingPlan(actualPlan,declaredState.pending_migrations,closure),actualPlan);});
run('a cloned closure cannot authorize the plan',()=>assert.throws(()=>assertTargetCapturePendingPlan(actualPlan,declaredState.pending_migrations,structuredClone(closure))));
run('current311 refuses a changed unqualified manifest and keeps source files untouched',()=>{
 const temp=fs.mkdtempSync(join(tmpdir(),'custodial-current311-source-test-'));
 try{
  fs.mkdirSync(join(temp,'supabase/canonical'),{recursive:true});
  fs.symlinkSync(join(fixtureRoot,'supabase/migrations'),join(temp,'supabase/migrations'),'dir');
  fs.symlinkSync(join(fixtureRoot,'release'),join(temp,'release'),'dir');
  const manifest=JSON.parse(fs.readFileSync(join(fixtureRoot,'supabase/canonical/migration-replay-order.json')));
  manifest.reason+=' UNQUALIFIED_CHANGED_SOURCE';
  fs.writeFileSync(join(temp,'supabase/canonical/migration-replay-order.json'),JSON.stringify(manifest,null,2)+'\n');
  assert.throws(()=>readTargetCaptureSourceClosure(temp));
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
run('historical160 exact prefix remains supported without rewriting original plan',()=>assert.deepEqual(assertTargetCapturePendingPlan(actualPlan,actualPlan.slice(0,160),closure),actualPlan));
for(const n of [0,159,161,162,171,176])run('capture plan rejects unsupported declared count '+n,()=>assert.throws(()=>assertTargetCapturePendingPlan(actualPlan,Array.from({length:n},(_,i)=>actualPlan[i]||actualPlan[0]),closure)));
run('current163 prefix drift refuses',()=>{const d=structuredClone(actualPlan);d[0].sha256='f'.repeat(64);assert.throws(()=>assertTargetCapturePendingPlan(actualPlan,d,closure));});
run('current163 tail drift refuses',()=>{const d=structuredClone(actualPlan);d[162].sha256='f'.repeat(64);assert.throws(()=>assertTargetCapturePendingPlan(actualPlan,d,closure));});
run('tail cannot be jointly redefined by plan and state',()=>{const d=structuredClone(actualPlan);d[161].sha256='f'.repeat(64);assert.throws(()=>assertTargetCapturePendingPlan(d,d,closure));});
run('full-hour164 source retains exact163 predecessor',()=>{
 const predecessor=actualPlan.slice(0,164);assert.equal(predecessor.length,164);
 assert.deepEqual(assertTargetCapturePendingPlan(predecessor,predecessor),predecessor);
 assert.deepEqual(assertTargetCapturePendingPlan(predecessor,predecessor.slice(0,163)),predecessor);
 assert.deepEqual(assertTargetCapturePendingPlan(actualPlan.slice(0,163),actualPlan.slice(0,160)),actualPlan.slice(0,163));
});
run('named-coverer165 retains complete164 prefix and exact source tail',()=>{
 const predecessor=actualPlan.slice(0,165);assert.equal(predecessor.length,165);assert.deepEqual(assertTargetCapturePendingPlan(predecessor,predecessor),predecessor);
 assert.deepEqual(assertTargetCapturePendingPlan(predecessor,predecessor.slice(0,164)),predecessor);
});
run('compact166 retains complete165 prefix and exact source tail',()=>{
 const predecessor=actualPlan.slice(0,166);assert.equal(predecessor.length,166);assert.deepEqual(assertTargetCapturePendingPlan(predecessor,predecessor),predecessor);
 assert.deepEqual(assertTargetCapturePendingPlan(predecessor,predecessor.slice(0,165)),predecessor);
});
for(const mutate of [p=>p.at(-1).sha256='f'.repeat(64),p=>p.at(-1).order=167,
 p=>p.at(-1).file='20990101000000_foreign.sql',p=>p.at(-1).forward_source={file:'foreign'},
 p=>p[0].sha256='f'.repeat(64),p=>p.push({...p.at(-1),order:165})])
 run('full-hour successor rejects changed tail, history or extra member',()=>{const p=structuredClone(actualPlan);mutate(p);assert.throws(()=>assertTargetCapturePendingPlan(p,p,closure));});
run('current163 reordering refuses',()=>{const d=structuredClone(actualPlan);[d[0],d[1]]=[d[1],d[0]];assert.throws(()=>assertTargetCapturePendingPlan(actualPlan,d,closure));});
run('captured release state preserves original160 metadata and protected policy',()=>{const h=declaredState.historical_294_160_target_preparation;const prefix=structuredClone(declaredState.pending_migrations.slice(0,160));
 const item=prefix[118];
 assert.equal(item.order,119);
 const original=historical304ForwardBytes(item.forward_source.file,fs.readFileSync(join(fixtureRoot,item.forward_source.file)));
 item.sha256=item.forward_source.sha256=sha(original);
 assert.deepEqual(prefix,h.pending_migrations);assert.equal(declaredState.target.pending_migration_count,declaredState.pending_migrations.length);assert.equal(declaredState.target.production_ledger_count,235+declaredState.pending_migrations.length);assert.equal(declaredState.target.normal_source_capture.rollback_evidence.rollback_verified,true);assert.equal(declaredState.target.normal_source_capture.candidate_migration_admission,false);assert.equal(declaredState.target.normal_source_capture.runtime_admission,false);assert.equal(declaredState.historical_Source05_current_prose.state,'HISTORY_ONLY_SOURCE05_TEXT_NOT_CURRENT_AUTHORIZATION');});
});
const work=fs.mkdtempSync(join(tmpdir(),'UNIT-target-source-capture-')),key='UNIT-target-capture-archive-signing-key-20261021',keyId='UNIT-target-capture';let serial=0;const snapshots=[];
const runnerTemp=join(work,'runner');fs.mkdirSync(join(runnerTemp,'production-backup'),{recursive:true});
const hint={project_ref:'rqquvtjdmugpigbndmne',source_identity:{migration_ledger_sha256:'e'.repeat(64),backup_tool_commit:'a'.repeat(40),backup_tool_tree:'b'.repeat(40)}};
fs.writeFileSync(join(runnerTemp,'production-backup','backup-summary.json'),JSON.stringify(hint));
const invocation=()=>({backendRoot:root,backupDir:join(runnerTemp,'production-backup'),container:'mz_schema_rebuild_123',port:'54321',
 env:{GITHUB_ACTIONS:'true',GITHUB_RUN_ID:'123',GITHUB_SHA:'a'.repeat(40),RUNNER_TEMP:runnerTemp},git:args=>{assert.deepEqual(args,['rev-parse','HEAD^{tree}']);return 'b'.repeat(40);}});
run('actual maintained command binds unchanged child guards and exact target hints',()=>{const actual=targetCaptureCommand(invocation());assert.equal(actual.file,join(root,'scripts/apply-release-migration-plan.mjs'));for(const key of ['RELEASE_MIGRATION_APPLY','RELEASE_MIGRATION_TARGET_CAPTURE','RELEASE_MIGRATION_REHEARSAL'])assert.equal(actual.env[key],'true');assert.equal(actual.env.RELEASE_MIGRATION_CANDIDATE_COMMIT,'a'.repeat(40));assert.equal(actual.env.RELEASE_MIGRATION_CANDIDATE_TREE,'b'.repeat(40));assert.equal(actual.env.RELEASE_MIGRATION_SOURCE_LEDGER_SHA256,'e'.repeat(64));assert.equal(actual.env.RELEASE_MIGRATION_CONFIRM_PROJECT_REF,hint.project_ref);assert.equal(actual.env.SUPABASE_PROJECT_REF,hint.project_ref);assert.equal(actual.env.SCHEMA_FINGERPRINT_DOCKER_CONTAINER,'mz_schema_rebuild_123');assert.equal(actual.env.SUPABASE_DB_URL,'postgresql://postgres:postgres@127.0.0.1:54321/mz_schema_rebuild_123');assert.equal(actual.env.RESTORE_SOURCE_DIR,join(runnerTemp,'production-backup'));assert.equal(actual.env.RELEASE_MIGRATION_TARGET_CAPTURE_OUTPUT,join(runnerTemp,'production-migration-target-capture.json'));});
for(const [name,change]of [['wrong run',x=>x.env.GITHUB_RUN_ID='124'],['old target',x=>x.container='mz_schema_rebuild_old'],['nonGHA',x=>x.env.GITHUB_ACTIONS='false'],['wrong backup',x=>x.backupDir=work],['invalid port',x=>x.port='65536'],['nonexact candidate',x=>x.env.GITHUB_SHA='main']])run('maintained command rejects '+name,()=>{const x=invocation();change(x);assert.throws(()=>targetCaptureCommand(x));});
run('actual full candidate producer enters normal consumer with existing postgres actor',()=>{const command=fullCandidateMigrationCommand(invocation());assert.equal(command.env.RELEASE_MIGRATION_REHEARSAL,'true');assert.equal(command.env.RELEASE_MIGRATION_TARGET_CAPTURE,'false');assert.equal(Object.hasOwn(command.env,'RELEASE_MIGRATION_TARGET_CAPTURE_OUTPUT'),false);assert.equal(command.env.RELEASE_MIGRATION_SOURCE_LEDGER_SHA256,'e'.repeat(64));assert.equal(command.env.SUPABASE_DB_URL,'postgresql://postgres:postgres@127.0.0.1:54321/mz_schema_rebuild_123');assert.equal(command.file,join(root,'scripts/apply-release-migration-plan.mjs'));});
for(const field of ['backup_tool_commit','backup_tool_tree'])run('full candidate refuses ancestral '+field,()=>{const changed=structuredClone(hint);changed.source_identity[field]='c'.repeat(40);const p=join(runnerTemp,'production-backup/backup-summary.json');fs.writeFileSync(p,JSON.stringify(changed));assert.throws(()=>fullCandidateMigrationCommand(invocation()));fs.writeFileSync(p,JSON.stringify(hint));});
function archive(){
 const dir=join(work,'archive-'+serial++);fs.mkdirSync(join(dir,'inventory'),{recursive:true,mode:0o700});
 const json=x=>JSON.stringify(x)+'\n',members={
  'inventory/source-schema-binding.json':json({schema:'UNIT-metadata'}),
  'inventory/source-catalog.json':json({functions:[]}),
  'inventory/migration-ledger.json':json([{version:'20261021111917',name:'UNIT',statements:['select 1']}]),
  'inventory/application-schema.sql':'-- UNIT unchanged schema\n',
 };
 const identity={backup_tool_commit:'a'.repeat(40),backup_tool_tree:'b'.repeat(40),source_schema_binding_sha256:sha(members['inventory/source-schema-binding.json']),source_catalog_sha256:sha(members['inventory/source-catalog.json']),migration_ledger_sha256:sha(members['inventory/migration-ledger.json'])};
 const summary={ok:true,format:'memphis-zoo-disaster-recovery.v4',consistent_database_snapshot:true,project_ref:'rqquvtjdmugpigbndmne',source_identity:identity};members['backup-summary.json']=json(summary);
 for(const [name,bytes]of Object.entries(members))fs.writeFileSync(join(dir,name),bytes);
 const sums=Object.entries(members).map(([name,bytes])=>sha(bytes)+'  '+name).join('\n')+'\n';fs.writeFileSync(join(dir,'SHA256SUMS'),sums);const digest=sha(sums);
 fs.writeFileSync(join(dir,'archive-signature.json'),json({format:'memphis-zoo-disaster-recovery-signature.v1',algorithm:'hmac-sha256',key_id:keyId,archive_digest:digest,signature:signBinding(archiveSignatureBinding({archiveDigest:digest,projectRef:summary.project_ref,sourceIdentity:identity,archiveFormat:summary.format}),key)}));
 const verified=materializeVerifiedArchive({sourceDir:dir,archiveVerifyKey:key,archiveVerifyKeyId:keyId});snapshots.push(verified);return verified;
}
try{
 run('genuine materializer returns fixed signed metadata only',()=>{const a=archive(),out=readVerifiedMigrationTargetCaptureSource(a);assert.equal(out.ledger[0].name,'UNIT');assert.equal(out.sourceBinding.project_ref,'rqquvtjdmugpigbndmne');assert.equal(Object.hasOwn(out,'target'),false);});
 run('detached archive object cannot mint signed source metadata',()=>assert.throws(()=>readVerifiedMigrationTargetCaptureSource({directory:work})));
 run('cloned public archive loses original lifetime',()=>assert.throws(()=>readVerifiedMigrationTargetCaptureSource({...archive()})));
 for(const name of ['source-schema-binding.json','source-catalog.json','migration-ledger.json']){
  run('same bytes rewritten original member rejected '+name,()=>{const a=archive(),p=join(a.directory,'inventory',name),bytes=fs.readFileSync(p);fs.unlinkSync(p);fs.writeFileSync(p,bytes);assert.throws(()=>readVerifiedMigrationTargetCaptureSource(a));});
  run('changed bytes rejected '+name,()=>{const a=archive();fs.chmodSync(join(a.directory,'inventory',name),0o600);fs.appendFileSync(join(a.directory,'inventory',name),' ');assert.throws(()=>readVerifiedMigrationTargetCaptureSource(a));});
 }
 run('closed lifetime refuses metadata',()=>{const a=archive();a.cleanup();assert.throws(()=>readVerifiedMigrationTargetCaptureSource(a));});
 run('capture receipt refuses admission-shaped data',()=>assert.throws(()=>writeTargetCapture(join(work,'bad.json'),{scope:'full_candidate',committed:true,rollback_verified:true})));
 run('private capture output is exclusive and rollback-only',()=>{const p=join(work,'capture.json'),value={scope:'target_preparation',committed:false,rollback_verified:true};writeTargetCapture(p,value);assert.deepEqual(JSON.parse(fs.readFileSync(p)),value);assert.equal(fs.statSync(p).mode&0o777,0o600);assert.throws(()=>writeTargetCapture(p,value));});
 const apply=fs.readFileSync(join(root,'scripts/apply-release-migration-plan.mjs'),'utf8'),workflow=fs.readFileSync(join(root,'.github/workflows/production-backup-migration-rehearsal.yml'),'utf8');
 run('capture branch rolls back and reads back before writing evidence',()=>{const start=apply.indexOf('if (targetCapture) {\n    // Target DATA'),end=apply.indexOf('  } else {\n  const targetLedgerSha256 =',start),branch=apply.slice(start,end);assert.ok(start>0&&end>start);assert.ok(!branch.includes('query("commit")') && !branch.includes('submitOriginalMigrationCommit('));assert.ok(branch.indexOf("await db.query('rollback')")<branch.indexOf('writeTargetCapture('));assert.ok(branch.includes('stableJson(rolledLedger.rows)===stableJson(beforeLedger.rows)'));assert.ok(branch.includes('candidate_migration_admission:false'));});
 run('shipping inspect reads allocated NetworkSettings mapping, not HostConfig request',()=>{const source=fs.readFileSync(join(root,'scripts/release-migration-target-capture.mjs'),'utf8');assert.ok(source.includes('"ports":{{json .NetworkSettings.Ports}}'));assert.ok(!source.includes('"ports":{{json .HostConfig.PortBindings}}'));});
 run('captured raw private owners and ACLs come from actual target metadata',()=>{assert.ok(apply.includes("p.proowner::regrole::text owner_name,md5(p.prosrc) body_md5"));assert.ok(apply.includes("actual_private_routine_metadata:readerOwners"));assert.ok(apply.includes("actual_recovery_inventory_guard:recoveryGuard"));assert.ok(apply.includes("actual_private_schema_owners:privateSchemaOwners"));assert.ok(apply.includes("actor_profile:captureContext.actor_profile"));assert.ok(apply.indexOf('const readerOwners=')<apply.indexOf("await db.query('rollback')",apply.indexOf('const readerOwners=')));});
 run('source and actual owner cron scope admit before applying any migration',()=>{assert.ok(apply.indexOf("profile.cron_active!=='off'")<apply.indexOf('await db.query(migration.body)'));assert.ok(apply.indexOf('Locked source migration ledger digest')<apply.indexOf('await db.query(migration.body)'));});
 run('both owning routes preserve restore actor and bind only normal migration to postgres',()=>{const local=fs.readFileSync(join(root,'scripts/run-production-backup-migration-rehearsal.sh'),'utf8');assert.ok(workflow.includes('node scripts/run-release-migration-full-candidate.mjs "$backup_dir" "$container" "$port"'));assert.match(workflow,/SUPABASE_DB_URL="\$local_db_url"[\s\S]*node scripts\/restore-isolated-event-owner-schema\.mjs/);assert.ok(local.includes('local_db_url="postgresql://supabase_admin:postgres@127.0.0.1:'));assert.ok(local.includes('SUPABASE_DB_URL="postgresql://postgres:postgres@127.0.0.1:${mapped_port}/${database}"'));const invoker=fs.readFileSync(join(root,'scripts/run-release-migration-full-candidate.mjs'),'utf8');assert.ok(!/alter\s+role|alter\s+.*owner|\bgrant\s+/i.test(invoker));});
 // GitHub limits each run command to21000 characters; the separate Build52 production-apply margin is unchanged.
 // https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idstepsrun
 run('all rehearsal workflow run commands respect the documented21000-character platform limit',()=>{const lines=workflow.split(/\r?\n/),runs=[];for(let i=0;i<lines.length;i++){const m=lines[i].match(/^( {8}run:| {6}- run:)\s*(.*)$/);if(!m)continue;const indent=m[1].startsWith('      -')?6:8;if(!/^[>|][+-]?$/.test(m[2].trim())){runs.push(m[2]);continue;}const body=[];let j=i+1;for(;j<lines.length;j++){const line=lines[j];if(line.trim()&&line.match(/^ */)[0].length<=indent)break;body.push(line);}runs.push(body.join('\n').replace(/^ {10}/gm,''));i=j-1;}assert.deepEqual(runs.slice(3),[
   'bash scripts/run-retained-inspection-target.sh preflight',
   'bash scripts/run-retained-inspection-target.sh capture',
 ]);assert.equal(runs.length,5);assert.ok(runs.every(x=>x.length<=21000));});
 run('backup-only returns before diagnostic HOLD78 and reviewed rollback exits before runtime',()=>{
  const backup=workflow.indexOf('if test "$REHEARSAL_SCOPE" = backup_only; then'),capture=workflow.indexOf('if test "$REHEARSAL_SCOPE" = target_capture; then'),reviewed=workflow.indexOf('if test "$REHEARSAL_SCOPE" = reviewed_target_capture; then');
  assert.ok(backup>0&&capture>backup&&reviewed>capture);
  const block=start=>workflow.slice(start,workflow.indexOf('\n          fi',start));
  const backupBlock=block(backup),captureBlock=block(capture),reviewedBlock=block(reviewed);
  assert.ok(backupBlock.includes('if test "$OFFICIAL_LOCAL_STORAGE_PROVIDER" != true; then node scripts/production-backup-rehearsal-scope.mjs restore-result'));
  assert.ok(backupBlock.includes('exit 0'));
  assert.ok(captureBlock.includes('node scripts/export-isolated-pre-reconcile-metadata.mjs'));
  assert.ok(captureBlock.includes('exit 78'));assert.ok(!captureBlock.includes('restore:reconciliation:apply'));assert.ok(!captureBlock.includes('run-release-migration-target-capture.mjs'));
  const admitted=reviewedBlock.indexOf('node scripts/export-isolated-pre-reconcile-metadata.mjs --reviewed-target-capture'),reconcile=reviewedBlock.indexOf('npm run --silent restore:reconciliation:apply'),leases=reviewedBlock.indexOf('node scripts/verify-isolated-source-lease-state.mjs'),migration=reviewedBlock.indexOf('node scripts/run-release-migration-target-capture.mjs "$backup_dir" "$container" "$port"'),exit=reviewedBlock.indexOf('exit 0');
  assert.ok(admitted>=0&&reconcile>admitted&&leases>reconcile&&migration>leases&&exit>migration);
  assert.ok(workflow.indexOf('backend_secret_digest=',reviewed)>reviewed+reviewedBlock.length);
  assert.ok(workflow.includes("if: inputs.rehearsal_scope == 'full_candidate'"));assert.ok(workflow.includes('-c cron.launch_active_jobs=off'));
 });
 const metadataArg=process.argv.indexOf('--observed-metadata');
 if(metadataArg>=0){
  // Independently captured catalog/ledger DATA, not a signature, restore,
  // SQL qualification, target catalog or production application permission.
  const observed=JSON.parse(fs.readFileSync(process.argv[metadataArg+1])),declaration=JSON.parse(fs.readFileSync(join(root,'release/target-capture-source/declaration.json'))),ledger=observed.migration_ledger;
  const binding=bindBackupSchemaExtension({projectRef:declaration.project_ref,releaseIdentity:declaration.deployed_release,migrationLedger:ledger,catalog:observed.catalog,declaration,readSource:name=>fs.readFileSync(join(root,name===declaration.extensions.at(-1).source_file?'release/target-capture-source/'+name:'supabase/migrations/'+name))});
  const summary={format:'memphis-zoo-disaster-recovery.v4',database_row_count:1,project_ref:declaration.project_ref,source_identity:{release:declaration.deployed_release,migration_head:ledger.at(-1).version,migration_ledger_count:ledger.length,migration_ledger_sha256:stableJsonFileSha256(ledger)}};
  const source={sourceBinding:{summary},binding,catalog:observed.catalog,ledger},state=JSON.parse(fs.readFileSync(join(root,'release/production-migration-state.json')));
  run('actual captured235 DATA produces exact164 plan without global state rewrite',()=>{const p=targetCaptureState({backendRoot:root,state,source});assert.equal(p.pending_migrations.length,164);assert.equal(p.target.production_ledger_count,399);assert.equal(p.target.canonical_source_schema_fingerprint,undefined);const forward=p.pending_migrations.filter(x=>x.forward_source);assert.equal(forward.length,27);assert.deepEqual(forward.map(x=>x.order),[54,57,87,92,100,101,103,104,105,106,107,108,109,110,111,112,113,119,120,123,127,131,142,152,153,154,155]);assert.equal(p.observed_production.catalog_privilege_fingerprint,'0096e7c488aca86f1d38b061561696b2d4ac409036f063ffc9f196625b9ee9c2');assert.equal(state.pending_migrations.length,163);});
  for(const [name,change]of [['extra ledger',s=>s.ledger.push({version:'20990101010101',name:'extra',statements:['select 1']})],['changed installed SQL',s=>s.ledger.at(-1).statements[0]+=' '],['unknown privilege',s=>s.catalog.routine_grants.push({...s.catalog.routine_grants[0],grantee:'anon'})],['wrong project',s=>s.sourceBinding.summary.project_ref='a'.repeat(20)],['empty source rows',s=>s.sourceBinding.summary.database_row_count=0]])run('capture-state rejects '+name,()=>{const changed=structuredClone(source);change(changed);assert.throws(()=>targetCaptureState({backendRoot:root,state,source:changed}));});
 }
 console.log(JSON.stringify({status:'PASS_SOURCE_AND_SIGNED_UNIT_METADATA_ONLY',checks,actual_SQL:false,genuine_archive_restore:false,target_fingerprint_captured:false,production:false}));
}finally{for(const a of snapshots)a.cleanup();fs.rmSync(work,{recursive:true,force:true});}
