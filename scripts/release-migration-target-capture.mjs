import assert from 'node:assert/strict';
import {source252RoleOrderPredecessorPlan} from './source252-production-role-order-proof.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {materializeVerifiedArchive,readVerifiedMigrationTargetCaptureSource} from './disaster-recovery-archive.mjs';
import {requireSigningKey,stableJson,stableJsonFileSha256} from './disaster-recovery-crypto.mjs';
import {bindBackupSchemaExtension,verifyArchivedSchemaExtension} from './backup-release-schema-binding.mjs';
import {readMigrationReplayPlan,inspectionReplayPredecessor} from './migration-replay-order.mjs';
import {selectFreshOnlySourceRows,assert302SourceCaptureScope,assert303SourceCaptureScope,assert304SourceCaptureScope} from './ci-fresh-only-source-successor.mjs';
import {bindExistingPostgresForwardSources,releaseMigrationPlanIdentity} from './production-forward-source.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const counts=catalog=>Object.fromEntries(Object.entries(catalog).map(([key,rows])=>[key,rows.length]));
export function assertTargetCaptureBoundary({rehearsal,apply,databaseUrl,testFingerprint,testCounts,failAfterOrder}) {
 const url=new URL(databaseUrl);
 assert.equal(rehearsal,true);assert.equal(apply,true);
 assert.ok(['postgres:','postgresql:'].includes(url.protocol));
 assert.ok(['127.0.0.1','localhost'].includes(url.hostname)&&/^\/mz_schema_rebuild_[a-zA-Z0-9_]+$/.test(url.pathname));
 assert.equal(decodeURIComponent(url.username),'postgres','Exact existing production actor required');
 assert.ok(!testFingerprint&&!testCounts&&!failAfterOrder,'Capture does not accept fixture/source/plan overrides');
}
export function assertOwnedTargetMetadata({databaseUrl,runId,container,metadata,image}) {
 const url=new URL(databaseUrl);
 assert.match(String(runId),/^[1-9][0-9]*$/);
 assert.equal(container,'mz_schema_rebuild_'+runId);assert.equal(url.pathname,'/'+container);
 assert.match(metadata.id,/^[a-f0-9]{64}$/);assert.equal(metadata.running,true);
 const pin='supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed';
 assert.equal(metadata.image_reference,pin);assert.match(image.id,/^sha256:[a-f0-9]{64}$/);
 assert.ok(Array.isArray(image.digests)&&image.digests.includes(pin));
 assert.equal(metadata.image,image.id,'Container must use the resolved pinned image, not a mutable tag');
 assert.equal(metadata.privileged,false);
 assert.deepEqual(metadata.ports,{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:url.port}]});
 assert.ok(Array.isArray(metadata.mounts)&&metadata.mounts.every(m=>m.Type==='tmpfs'),'No existing data volume may be loaned');
 return metadata;
}

// Only the exact maintained301/302 chain and the frozen303 ticket successor
// may extend the historical target capture. Neither a future count nor
// matching caller-supplied plan/state is authority for another source.
const verifiedCaptureSourceClosures=new WeakSet();
const freezeClosure=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freezeClosure);Object.freeze(value);}return value;};
export function readTargetCaptureSourceClosure(backendRoot){
 const fullReplay=readMigrationReplayPlan(backendRoot),sourceCount=fullReplay.files.length;
 assert.ok([301,302,303,304,311,330,332].includes(sourceCount),'An exact supported source manifest is required for isolated target capture');
 const readActual=(path,expected)=>{const bytes=readFileSync(resolve(backendRoot,path));if(expected){assert.equal(bytes.length,expected.bytes);assert.equal(sha(bytes),expected.sha256);}return bytes;};
 const fullCurrentBytes=readActual('supabase/canonical/migration-replay-order.json');
 let reviewed311Bytes=fullCurrentBytes;
 let inspectionAppend=null;
 if(sourceCount===330||sourceCount===332){
  // Source qualification for a rollback-only capture. A new populated target
  // and its release evidence must still be measured on the matching baseline.
  const {predecessor,append}=inspectionReplayPredecessor(fullCurrentBytes);
  assert.deepEqual(append.map(row=>row.name),fullReplay.files.slice(311));
  reviewed311Bytes=predecessor;
  inspectionAppend={predecessor_migrations:311,append,production_execution_authorized:false};
 }
 let current311=null;
 if(sourceCount===311 || inspectionAppend){
  // Finite source identity only. The populated target is measured later inside
  // its owned rollback transaction; this grants no fingerprint or admission.
  assert.equal(sha(reviewed311Bytes),'84ac9ee339abf929a2d50c411b0c69b4cb05699f71fa13ee9ddb17606cd5dabe');
  assert.equal(reviewed311Bytes.length,60726);
  const preserved=readActual('release/fresh-only-replay/SOURCE304_REPLAY_ORDER.json',
   {bytes:57672,sha256:'abba683ec10c75fb3ab585e8a12351a410438bd24822569d3f3671c9ae6fa751'});
  const current=JSON.parse(reviewed311Bytes),prefix=JSON.parse(preserved),reduced=structuredClone(current);
  const tail=reduced.phases.at(-1).files.splice(-7);
  for(const key of ['solo_audit_repair_append','current_qualification_append','current_column_order_qualification_append'])delete reduced[key];
  assert.deepEqual(reduced,prefix,'Exact304 predecessor must remain unchanged in current311');
  assert.deepEqual(tail.map(item=>item.name),fullReplay.files.slice(304,311));
  // readMigrationReplayPlan already binds every original SQL byte to this
  // closed, hash-pinned manifest. No arbitrary suffix or caller pin is accepted.
  current311={source_migrations:311,predecessor_migrations:304,
   preserved_predecessor_replay:{path:'release/fresh-only-replay/SOURCE304_REPLAY_ORDER.json',bytes:preserved.length,sha256:sha(preserved)},
   append:tail,production_execution_authorized:false};
 }
 const count=current311?304:sourceCount;
 const replay=current311?{...fullReplay,files:fullReplay.files.slice(0,304)}:fullReplay;
 const preserved304Aliases={
  'supabase/canonical/migration-replay-order.json':'release/fresh-only-replay/SOURCE304_REPLAY_ORDER.json',
  'supabase/canonical/schema-fingerprint-input.json':'release/schema-evidence/SOURCE304_PREDECESSOR_CANONICAL_CATALOG.json',
  'supabase/canonical/schema-fingerprint.txt':'release/schema-evidence/SOURCE304_PREDECESSOR_CANONICAL_FINGERPRINT.txt',
 };
 // The historical selector verifies literal304 evidence. Current311's full
 // canonical catalog is checked separately by its exact release profile.
 const read=(path,expected)=>readActual(current311?(preserved304Aliases[path]??path):path,expected);
 const manifest=JSON.parse(read('release/fresh-only-replay/MANIFEST.json')),
  priorBytes=read('release/fresh-only-replay/SOURCE301_SUCCESSOR.json'),prior=JSON.parse(priorBytes),
  currentBytes=read('supabase/canonical/migration-replay-order.json'),current=JSON.parse(currentBytes);
 let next=null,selectorAlias=null;
 if(count===304){
  next=JSON.parse(read('release/fresh-only-replay/SOURCE304_SUCCESSOR.json'));
  assert304SourceCaptureScope(next,read);
  assert.equal(next.source_capture_scope,'ACTUAL_FRESH304_CONSTRUCTION_AND_READ_ONLY_CATALOG_BEFORE_INITIAL_ACTIVATION','Target capture requires actual fresh304 construction and immutable read-only catalog evidence');
  selectFreshOnlySourceRows(manifest,[...replay.files].sort(),read);
  selectorAlias={requested:'supabase/canonical/migration-replay-order.json',supplied:next.preserved_predecessor_replay};
 }else if(count===303){
  next=JSON.parse(read('release/fresh-only-replay/SOURCE303_SUCCESSOR.json'));
  assert303SourceCaptureScope(next,read);
  assert.equal(next.source_capture_scope,'ACTUAL_FRESH303_TICKET_NORMAL_CONSTRUCTION_AND_READ_ONLY_CATALOG','Target capture requires the genuine303 source construction');
  // The selector checks the complete immutable302 predecessor, original SQL
  // bytes and every replay member before admitting the exact303 append.
  selectFreshOnlySourceRows(manifest,[...replay.files].sort(),read);
  selectorAlias={requested:'supabase/canonical/migration-replay-order.json',supplied:next.preserved_predecessor_replay};
 }else if(count===302){
  next=JSON.parse(read('release/fresh-only-replay/SOURCE302_SUCCESSOR.json'));
  assert.deepEqual(Object.keys(next).sort(),Object.keys(prior).sort(),'Source302 keeps the closed maintained successor schema');
  assert.equal(next.schema,prior.schema);assert.equal(next.scope,prior.scope);
  assert.deepEqual(next.predecessor_manifest,prior.predecessor_manifest);
  assert.deepEqual(next.predecessor_successor,{path:'release/fresh-only-replay/SOURCE301_SUCCESSOR.json',sha256:sha(priorBytes),bytes:priorBytes.length,source_migrations:301});
  assert.deepEqual(next.preserved_predecessor_replay,{...prior.replay_manifest,path:'release/fresh-only-replay/SOURCE301_REPLAY_ORDER.json'});
  const preserved=read(next.preserved_predecessor_replay.path,next.preserved_predecessor_replay),previous=JSON.parse(preserved);
  assert.equal(next.source_migrations,302);assert.equal(next.full_vendor_NORMAL,false);assert.equal(next.expected_fingerprint_authority,null);
  assert302SourceCaptureScope(next,read);
  assert.deepEqual(Object.keys(next.append).sort(),['atomic_mode','name','original','selected']);
  assert.match(next.append.name,/^[0-9]{14}_[a-z0-9_]+\.sql$/);assert.equal(next.append.name,replay.files.at(-1));
  assert.equal(next.append.atomic_mode,'exact-Source-BEGIN-COMMIT');assert.deepEqual(next.append.selected,next.append.original);
  assert.deepEqual(Object.keys(next.append.original).sort(),['bytes','path','sha256']);assert.equal(next.append.original.path,'supabase/migrations/'+next.append.name);
  assert.ok(Number.isSafeInteger(next.append.original.bytes)&&next.append.original.bytes>0);assert.match(next.append.original.sha256,/^[a-f0-9]{64}$/);read(next.append.original.path,next.append.original);
  assert.deepEqual(next.replay_manifest,{path:'supabase/canonical/migration-replay-order.json',sha256:sha(currentBytes),bytes:currentBytes.length});
  const prefix=structuredClone(current);assert.deepEqual(prefix.phases.at(-1).files.pop(),{name:next.append.name,sha256:next.append.original.sha256});
  assert.deepEqual(prefix,previous,'Every Source301 replay field/member remains literal');
  // The existing selector supports301. Give ONLY its declared301 replay read
  // the actual preserved301 bytes, with its ORIGINAL hash/length enforced.
  // This explicit preserved-source role is never relabeled current302.
  selectFreshOnlySourceRows(manifest,replay.files.slice(0,-1).sort(),(name,expected)=>name===prior.replay_manifest.path
   ?(assert.equal(preserved.length,expected.bytes),assert.equal(sha(preserved),expected.sha256),preserved):read(name,expected));
  selectorAlias={requested:prior.replay_manifest.path,supplied:next.preserved_predecessor_replay};
 }else selectFreshOnlySourceRows(manifest,[...replay.files].sort(),read);
 const pending=bindExistingPostgresForwardSources(backendRoot,fullReplay.files.slice(134).map((file,index)=>({order:index+1,file,phase:file.slice(15,-4),source_migration_version:file.slice(0,14),sha256:sha(read('supabase/migrations/'+file))})));
 assertTargetCapturePendingPlan(pending.slice(0,166),pending.slice(0,166));
 const result=freezeClosure({schema:'custodial.target-capture-exact-source-closure.v1',canonical_source_count:sourceCount,
  canonical_replay_manifest_sha256:fullReplay.manifestSha256,canonical_replay_manifest_bytes:fullCurrentBytes.length,
  ...(current311?{source311_current:current311,source304_pending_count:170}:{}),
  ...(inspectionAppend?{inspection_append:inspectionAppend,source311_pending_count:177}:{}),
  source301_successor:{path:'release/fresh-only-replay/SOURCE301_SUCCESSOR.json',sha256:sha(priorBytes),bytes:priorBytes.length},
  ...(next?{source302_successor:{path:'release/fresh-only-replay/SOURCE302_SUCCESSOR.json',sha256:sha(read('release/fresh-only-replay/SOURCE302_SUCCESSOR.json')),bytes:read('release/fresh-only-replay/SOURCE302_SUCCESSOR.json').length}}:{}),
  ...(count>=303?{source303_successor:{path:'release/fresh-only-replay/SOURCE303_SUCCESSOR.json',sha256:sha(read('release/fresh-only-replay/SOURCE303_SUCCESSOR.json')),bytes:read('release/fresh-only-replay/SOURCE303_SUCCESSOR.json').length},source302_pending_count:168}:{}),
  ...(count===304?{source304_successor:{path:'release/fresh-only-replay/SOURCE304_SUCCESSOR.json',sha256:sha(read('release/fresh-only-replay/SOURCE304_SUCCESSOR.json')),bytes:read('release/fresh-only-replay/SOURCE304_SUCCESSOR.json').length},source303_pending_count:169}:{}),
  source301_pending_count:301-134,pending,pending_plan_sha256:sha(stableJson(releaseMigrationPlanIdentity(pending))),preserved_selector_input_alias:selectorAlias,
  populated_target_captured:false,runtime_admission:false});
 verifiedCaptureSourceClosures.add(result);return result;
}
export function assertTargetCapturePreservationPlan(backendRoot,plan){
 const closure=readTargetCaptureSourceClosure(backendRoot),sourcePlan=plan.map(({sql,body,...item})=>item);
 assertTargetCapturePendingPlan(sourcePlan,sourcePlan,closure);return closure;
}

export function assertTargetCapturePendingPlan(pending,declared,closure=null) {
 if(closure!==null||pending.length>166){
  assert.ok(verifiedCaptureSourceClosures.has(closure),'New target/preservation plan needs the full source-verified source identity');
  assert.deepEqual(pending,closure.pending,'Exact complete current canonical/owner-profile plan required');
  const acceptedLengths=[160,163,164,165,166,closure.source301_pending_count,closure.pending.length];
  if(closure.source302_pending_count)acceptedLengths.push(closure.source302_pending_count);
  if(closure.source303_pending_count)acceptedLengths.push(closure.source303_pending_count);
  if(closure.source311_current)acceptedLengths.push(closure.source304_pending_count);
  if(closure.inspection_append)acceptedLengths.push(closure.source311_pending_count);
  assert.ok(Array.isArray(declared)&&acceptedLengths.includes(declared.length));
  assert.ok(declared.length<=pending.length);assert.deepEqual(declared,pending.slice(0,declared.length),'Complete declared predecessor/current plan must remain exact');
  assertTargetCapturePendingPlan(pending.slice(0,166),pending.slice(0,166));return pending;
 }

 if(pending.length===166){
  assert.ok(Array.isArray(declared)&&[160,163,164,165,166].includes(declared.length),'Exact predecessor or current compact confirmation declaration required');
  assertTargetCapturePendingPlan(pending.slice(0,165),declared.slice(0,165));
  assert.deepEqual(pending[165],{order:166,file:'20261030050235_compact_approved_initial_confirmation.sql',
   phase:'compact_approved_initial_confirmation',source_migration_version:'20261030050235',
   sha256:'fa9373adcf48f8d13db1b8e4876a5f134b02f8a897f20f887987cbd384393469'},
   'Only the exact compact confirmation and direct baseline delta may follow the intact165 plan');
  if(declared.length===166)assert.deepEqual(pending,declared,'Complete current declaration must match');
  return pending;
 }
 if(pending.length===165){
  assert.ok(Array.isArray(declared)&&[160,163,164,165].includes(declared.length),'Exact predecessor or current named-coverer declaration required');
  assertTargetCapturePendingPlan(pending.slice(0,164),declared.slice(0,164));
  assert.deepEqual(pending[164],{order:165,file:'20261030031200_approved_manual_full_hour_coverers.sql',
   phase:'approved_manual_full_hour_coverers',source_migration_version:'20261030031200',
   sha256:'de548422310c3369bac0560e14507e4022cc9d5b9effe898d4f24ae79156cf6a'},
   'Only the exact approved named-coverer delta may follow the intact164 plan');
  if(declared.length===165)assert.deepEqual(pending,declared,'Complete current declaration must match');
  return pending;
 }
 if(pending.length===164){
  assert.ok(Array.isArray(declared)&&[160,163,164].includes(declared.length),'Exact predecessor or current full-hour declaration required');
  assertTargetCapturePendingPlan(pending.slice(0,163),declared.slice(0,163));
  assert.deepEqual(pending[163],{order:164,file:'20261028224728_full_scheduled_lunch_source_policy.sql',
   phase:'full_scheduled_lunch_source_policy',source_migration_version:'20261028224728',
   sha256:'a47387ddf244a04df646c9bb2d60eef86a769b96baf9106759f1c2a703248514'},
   'Only the exact full-hour source delta may follow the intact163 plan');
  if(declared.length===164)assert.deepEqual(pending,declared,'Complete current declaration must match');
  return pending;
 }
 assert.equal(pending.length,163);
 assert.ok(Array.isArray(declared)&&[160,163].includes(declared.length),'Only exact historical160 or current163 declared plans are supported');
 assert.deepEqual(pending.slice(0,declared.length),declared,'Preserve the whole exact declared canonical/production-forward source plan');
 assert.deepEqual(pending.slice(160).map(({file,sha256,order})=>({file,sha256,order})),[
  {file:'20261027230000_accepted_actual_lunch_windows.sql',sha256:'55b2cd92ebe36c6920a3c27cc13031ef6ca263d8f10114182c3058fd0991c81b',order:161},
  {file:'20261027231000_canonical_coverall_capacity_links.sql',sha256:'c4be89a07f46717ddcc7ceebed639cdc10b589b8ff72e9cf20a3523bdec43903',order:162},
  {file:'20261027234814_mcp_oauth_durable_token_families.sql',sha256:'e74210f033e5c65d5e99a090ca201d1c010d6cb5c4159a015bb08e3719c44f6e',order:163},
 ],'Only the exact source-selected three additions can extend rollback-only target preparation');
 const historicalPlan=pending[118].sha256==='fffd25207dc1f7c1953bafe2dc23d4867c79724c4ed4f19995e36d3a71c95653'
  ?source252RoleOrderPredecessorPlan(pending):pending;
 assert.equal(sha(stableJson(releaseMigrationPlanIdentity(historicalPlan))),
  'e022f25547c93d1e012dd500e0a02052d6eebf4aa14d227af8a2ac70f9056a7b',
  'Retain the complete established163 plan identity and executed owner-profile bytes');
 return pending;
}

export function targetCaptureState({backendRoot,state,source}) {
 const {summary}=source.sourceBinding;
 assert.equal(summary.format,'memphis-zoo-disaster-recovery.v4');
 assert.equal(summary.project_ref,state.project_ref);assert.ok(summary.database_row_count>0);
 verifyArchivedSchemaExtension({summary,...source});
 const declaration=JSON.parse(readFileSync(resolve(backendRoot,'release/target-capture-source/declaration.json')));
 const expected=bindBackupSchemaExtension({projectRef:summary.project_ref,releaseIdentity:summary.source_identity.release,
  migrationLedger:source.ledger,catalog:source.catalog,declaration,
  readSource:name=>readFileSync(resolve(backendRoot,name===declaration.extensions.at(-1).source_file
   ?'release/target-capture-source/'+name:'supabase/migrations/'+name))});
 const normalize=binding=>({...binding,extensions:binding.extensions.map(({source_location,...item})=>item)});
 assert.deepEqual(normalize(source.binding),expected,'Signed archive must match the finite observed235 source declaration');
 assert.equal(stableJsonFileSha256(source.ledger),summary.source_identity.migration_ledger_sha256);
 const replay=readMigrationReplayPlan(backendRoot);
 const sourceClosure=replay.files.length>300?readTargetCaptureSourceClosure(backendRoot):null;
 if(sourceClosure){
  assert.equal(sourceClosure.canonical_replay_manifest_sha256,replay.manifestSha256);
 }else if(replay.files.length===300){
  assert.equal(replay.manifestSha256,'be9f1ce99e037690b3095c8b8e963fc30efd8c83adaa1e415856a79808dc31b1');
  const current=JSON.parse(readFileSync(resolve(backendRoot,'supabase/canonical/migration-replay-order.json')));
  assert.deepEqual(current.phases.map(phase=>phase.files.length),[134,93,73]);
  assert.deepEqual(current.phases.at(-1).files.pop(),{name:'20261030050235_compact_approved_initial_confirmation.sql',
   sha256:'fa9373adcf48f8d13db1b8e4876a5f134b02f8a897f20f887987cbd384393469'});
  assert.equal(sha(JSON.stringify(current,null,2)+'\n'),'965300d634959010c017ac203d71fe915f65b4b42e69910b173b96d034c38001',
   'The complete exact299 predecessor must remain unchanged');
 }else if(replay.files.length===299){
  assert.equal(replay.manifestSha256,'965300d634959010c017ac203d71fe915f65b4b42e69910b173b96d034c38001');
  const current=JSON.parse(readFileSync(resolve(backendRoot,'supabase/canonical/migration-replay-order.json')));
  assert.deepEqual(current.phases.map(phase=>phase.files.length),[134,93,72]);
  assert.deepEqual(current.phases.at(-1).files.pop(),{name:'20261030031200_approved_manual_full_hour_coverers.sql',
   sha256:'de548422310c3369bac0560e14507e4022cc9d5b9effe898d4f24ae79156cf6a'});
  assert.equal(sha(JSON.stringify(current,null,2)+'\n'),'aca06e305ff4c5918e83045acf4d739fcb8746e41dcc89ceb59fcd0f98ab20ba',
   'The complete exact298 predecessor must remain unchanged');
 }else if(replay.files.length===298){
  assert.equal(replay.manifestSha256,'aca06e305ff4c5918e83045acf4d739fcb8746e41dcc89ceb59fcd0f98ab20ba');
  const current=JSON.parse(readFileSync(resolve(backendRoot,'supabase/canonical/migration-replay-order.json')));
  assert.deepEqual(current.phases.map(phase=>phase.files.length),[134,93,71]);
  assert.deepEqual(current.phases.at(-1).files.pop(),{name:'20261028224728_full_scheduled_lunch_source_policy.sql',
   sha256:'a47387ddf244a04df646c9bb2d60eef86a769b96baf9106759f1c2a703248514'});
  assert.equal(sha(JSON.stringify(current,null,2)+'\n'),'e37cf98ffde8165797069595b45d84fdaf89871a719c31a839905e9e6317d54c',
   'The complete exact297 predecessor must remain unchanged');
 }else{
  assert.equal(replay.files.length,297);
  assert.equal(replay.manifestSha256,'e37cf98ffde8165797069595b45d84fdaf89871a719c31a839905e9e6317d54c');
 }
 assert.equal(state.observed_production.source_authority_migration_count,134);
 const canonical=replay.files.slice(134).map((file,index)=>({order:index+1,file,phase:file.slice(15,-4),
  source_migration_version:file.slice(0,14),sha256:sha(readFileSync(resolve(backendRoot,'supabase/migrations',file)))}));
 assert.equal(canonical.length,replay.files.length-134);
 const pending=assertTargetCapturePendingPlan(bindExistingPostgresForwardSources(backendRoot,canonical),state.pending_migrations,sourceClosure);
 assert.ok(pending.every(item=>!source.ledger.some(row=>row.version===item.source_migration_version)));
 return {...state,mode:'isolated_target_preparation_rollback_only',...(sourceClosure?{target_capture_source_closure:sourceClosure}:{}),
  observed_production:{...state.observed_production,production_ledger_count:source.ledger.length,
   ledger_head:source.ledger.at(-1).version,source_migration_name:source.ledger.at(-1).name,
   catalog_privilege_fingerprint:source.binding.catalog_fingerprint,catalog_counts:counts(source.catalog)},
  target:{source_migration_version:pending.at(-1).source_migration_version,
   production_ledger_count:source.ledger.length+pending.length,pending_migration_count:pending.length},pending_migrations:pending};
}
export function prepareTargetCapture({backendRoot,state,databaseUrl,rehearsal,apply,candidateCommit,candidateTree,env}) {
 assertTargetCaptureBoundary({rehearsal,apply,databaseUrl,testFingerprint:env.RELEASE_MIGRATION_TEST_SOURCE_CATALOG_FINGERPRINT,
  testCounts:env.RELEASE_MIGRATION_TEST_SOURCE_CATALOG_COUNTS_JSON,failAfterOrder:env.RELEASE_MIGRATION_TEST_FAIL_AFTER_ORDER});
 assert.equal(env.GITHUB_ACTIONS,'true');
 const container=env.SCHEMA_FINGERPRINT_DOCKER_CONTAINER;
 assert.equal(container,'mz_schema_rebuild_'+env.GITHUB_RUN_ID);
 const pin='supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed';
 const image=JSON.parse(execFileSync('docker',['image','inspect','--format','{"id":{{json .Id}},"digests":{{json .RepoDigests}}}',pin],{encoding:'utf8'}));
 const raw=execFileSync('docker',['inspect','--format',
  '{"id":{{json .Id}},"image":{{json .Image}},"image_reference":{{json .Config.Image}},"running":{{json .State.Running}},"privileged":{{json .HostConfig.Privileged}},"ports":{{json .NetworkSettings.Ports}},"mounts":{{json .Mounts}}}',container],{encoding:'utf8'});
 const target=assertOwnedTargetMetadata({databaseUrl,runId:env.GITHUB_RUN_ID,container,metadata:JSON.parse(raw),image});
 const git=args=>execFileSync('git',args,{cwd:backendRoot,encoding:'utf8'}).trim();
 assert.equal(git(['rev-parse','HEAD']),candidateCommit);assert.equal(git(['rev-parse','HEAD^{tree}']),candidateTree);
 assert.equal(git(['status','--porcelain']),'');
 const archive=materializeVerifiedArchive({sourceDir:env.RESTORE_SOURCE_DIR,
  archiveVerifyKey:requireSigningKey(env.RESTORE_ARCHIVE_VERIFY_KEY,'RESTORE_ARCHIVE_VERIFY_KEY'),
  archiveVerifyKeyId:env.RESTORE_ARCHIVE_VERIFY_KEY_ID,supportedFormats:['memphis-zoo-disaster-recovery.v4'],
  requiredEntries:['inventory/source-schema-binding.json','inventory/source-catalog.json','inventory/migration-ledger.json']});
 try {
  const source=readVerifiedMigrationTargetCaptureSource(archive),binding=source.sourceBinding;
  git(['merge-base','--is-ancestor',binding.source_identity.backup_tool_commit,candidateCommit]);
  assert.equal(git(['rev-parse',binding.source_identity.backup_tool_commit+'^{tree}']),binding.source_identity.backup_tool_tree);
  const prepared=targetCaptureState({backendRoot,state,source});
  const output=resolve(env.RELEASE_MIGRATION_TARGET_CAPTURE_OUTPUT||'');
  assert.ok(env.RELEASE_MIGRATION_TARGET_CAPTURE_OUTPUT&&env.RUNNER_TEMP);
  assert.equal(output,resolve(env.RUNNER_TEMP,'production-migration-target-capture.json'));
  return {state:prepared,archive,source,output,target,assertSourceCurrent:()=>readVerifiedMigrationTargetCaptureSource(archive),
   plan_sha256:sha(stableJson(releaseMigrationPlanIdentity(prepared.pending_migrations))),
   archive_digest:binding.archive_digest,source_ledger_sha256:binding.source_identity.migration_ledger_sha256};
 }catch(error){archive.cleanup();throw error;}
}
export function writeTargetCapture(path,value) {
 assert.equal(value.scope,'target_preparation');assert.equal(value.committed,false);assert.equal(value.rollback_verified,true);
 writeFileSync(path,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
}
