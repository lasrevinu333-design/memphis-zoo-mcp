import './immutable-streamed-row-readback-tests.mjs';
import {removeCurrentFinishCodec} from './immutable-current-live-data-source.mjs';
import {deriveOriginalAuthEnumDescriptors} from './immutable-original-enum-source.mjs';
import {catalogRefusal,ordinaryCatalogWorkload} from './current429-ordinary-catalog-diagnostic.mjs';
import {inspectVerifiedImmutableOrdinaryCatalog} from './immutable-private-data-import.mjs';
import {current429ApplicationSchemaSha256,hasSignedRealtimeSchema,verifyRealtimeTypeDeclarations} from './immutable-current429-realtime-types.mjs';
import {splitSchemaStatements} from './isolated-event-owner-schema.mjs';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runInNewContext} from 'node:vm';
import {types,isDeepStrictEqual} from 'node:util';
import {EventEmitter} from 'node:events';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {prepareOriginalMigrationReceipt} from './original-release-migration-commit.mjs';
import assert from 'node:assert/strict';

import {assertCurrent429ForwardMetadata,current429,readCurrent429Plan,readVerifiedCurrent429ForwardQualificationSource} from './current429-forward-qualification-source.mjs';
import {assertCurrent429CatalogDelta} from './current429-forward-readback.mjs';
import {inspectionStages,measureInspectionReplayManifest,verifyInspectionRollbackCapture} from './manager-inspection-rollback-readback.mjs';
import {readInspectionRollbackPlan,readInspectionReleasePlan} from './current429-forward-qualification-source.mjs';
import {checkInsightsCatalogDelta} from './inspection-release-readback.mjs';
import {verifyCurrent429Result} from './verify-current429-rehearsal.mjs';
import {parseRehearsalScratchCapacity} from './run-private-backup-only-rehearsal.mjs';
import {privateScratchVolumeName,assertPrivateScratchMount,privateRestoreStageDiagnostic,projectPrivateRestoreDiagnostic,privateEvidenceReceipt} from './run-official-local-storage-rehearsal.mjs';
import {restoreCurrent429ProofBudgets,summarizeCurrentWeekCoverage} from './current428-rollback-target.mjs';
import {createKeyedRowReadback,trackKeyedWireLines} from './immutable-keyed-row-readback.mjs';

test('catalog workload reports three exact source counts without granting restore admission',()=>{
  const row=(schema_name,table_name,row_count)=>({schema_name,table_name,row_count,data_file:'private file',payload:'private row'});
  const rows=[row('custodial_leadership_private','request_contexts','0'),
    row('public','daily_schedule_assignments','10'),row('public','msg_message_audit','11'),
    row('public','msg_receipts','12'),row('public','msg_messages','13'),
    row('auth','other','9007199254740993'),row('storage','bucket','1')];
  const measured=ordinaryCatalogWorkload(rows,6);
  assert.deepEqual(measured,{ordinary_source_rows:'9007199254741039',request_context_rows:'0',four_guarded_table_rows:'46'});
  assert.equal(Object.isFrozen(measured),true);
  const withContext=[{...rows[0],row_count:'1931072'},...rows.slice(1)];
  assert.deepEqual(ordinaryCatalogWorkload(withContext,6),{...measured,ordinary_source_rows:'9007199256672111',request_context_rows:'1931072'});
  assert.throws(()=>ordinaryCatalogWorkload(rows,7));
  assert.throws(()=>ordinaryCatalogWorkload(rows.slice(1),5));
  assert.throws(()=>ordinaryCatalogWorkload(rows.filter((_,i)=>i!==2),5));
  assert.throws(()=>ordinaryCatalogWorkload([...rows,rows[0]],7));
  for (const row_count of ['01','9223372036854775808','1\n','1.0','-1',null,0,undefined]) {
    assert.throws(()=>ordinaryCatalogWorkload([{...rows[0],row_count},...rows.slice(1)],6));
  }
  let inspected=false;
  const getter={...rows[0],get row_count(){inspected=true;return '0';}};
  assert.throws(()=>ordinaryCatalogWorkload([getter,...rows.slice(1)],6));
  assert.throws(()=>ordinaryCatalogWorkload(new Proxy(rows,{get(){inspected=true;}}),6));
  assert.equal(inspected,false);
});

test('ordinary catalog diagnostic exposes only fixed metadata and needs a native connection',async()=>{
  const failure=await inspectVerifiedImmutableOrdinaryCatalog({db:{},verifiedArchive:{}}).then(()=>assert.fail('Unexpected success'),error=>error);
  assert.deepEqual(catalogRefusal(failure),{check:'NATIVE_SOURCE'});
  const safe={code:'ORDINARY_CATALOG_ADMISSION_REFUSED',check:'CATALOG_TABLE_SHAPES',catalog_issue:'PRIMARY_KEY',relation_sha256:'a'.repeat(64)};
  assert.deepEqual(catalogRefusal({...safe,sql_state:'secret',query:'private'}),{check:safe.check,catalog_issue:safe.catalog_issue,relation_sha256:safe.relation_sha256});
  assert.equal(catalogRefusal({...safe,check:'private'}),null);
  assert.deepEqual(catalogRefusal({...safe,relation_sha256:'a'.repeat(64)+'\n'}),{check:safe.check,catalog_issue:safe.catalog_issue});
  const bounds={check:'ORIGINAL_MEMBER_BOUNDS',code:safe.code};
  const entry={relation:'b'.repeat(64),issue:'WIRE_BOUND'};
  assert.deepEqual(catalogRefusal({...bounds,member_bounds:[{...entry,payload:'private'}]}),
    {check:bounds.check,member_bounds:[entry]});
  assert.deepEqual(catalogRefusal({...bounds,member_bounds:[{get issue(){throw Error('private');}}]}),{check:bounds.check});
  assert.equal(catalogRefusal(new Proxy({}, {get(){throw Error('private');}})),null);
  assert.equal(catalogRefusal({get code(){throw Error('private');}}),null);
});

test('only the fresh December 7 Chicago dump is current and both earlier signed schemas remain readable', () => {
  const december = 'b293878781943e6f93b7b6fb5a985e487a7ed860007f5e53fe41bc146edae015';
  const december6 = 'be768a41fb0e9cf3f0ed2fb43e7b1140230d8229dab17f1cb58c0180cdaa2660';
  const november = '892604621863b4c54baa6c35ab4cf2ff3255c46f7731c80f005d2f32a7750ecd';
  assert.equal(current429ApplicationSchemaSha256, december);
  assert.equal(hasSignedRealtimeSchema(december), true);
  assert.equal(hasSignedRealtimeSchema(december6), true);
  assert.equal(hasSignedRealtimeSchema(november), true);
  for (const other of [null, undefined, december+'\n', december.slice(0,-1), december.toUpperCase(), '0'.repeat(64)])
    assert.equal(hasSignedRealtimeSchema(other), false);
});

test('Realtime types in the full dump are independently checked and confer no Auth type authority', () => {
  const definitions = [
    "action AS ENUM ('INSERT','UPDATE','DELETE','TRUNCATE','ERROR')",
    "equality_op AS ENUM ('eq','neq','lt','lte','gt','gte','in','like','ilike','is','match','imatch','isdistinct')",
    'user_defined_filter AS (column_name text, op realtime.equality_op, value text, negate boolean)',
    'wal_column AS (name text, type_name text, type_oid oid, value jsonb, is_pkey boolean, is_selectable boolean)',
    'wal_rls AS (wal jsonb, is_rls_enabled boolean, subscription_ids uuid[], errors text[])',
  ];
  const header = 'CREATE SCHEMA realtime; ALTER SCHEMA realtime OWNER TO supabase_admin;';
  const dump = [header, ...definitions.map(shape =>
    'CREATE TYPE realtime.' + shape + '; ALTER TYPE realtime.' + shape.split(' ')[0] + ' OWNER TO supabase_realtime_admin;'
  )].join('\n');
  const check = sql => verifyRealtimeTypeDeclarations(splitSchemaStatements(sql).statements);
  assert.equal(check(dump).size, 12);
  assert.equal(check('DROP TYPE IF EXISTS realtime.action;\n' + dump).size, 12);
  for (const invalid of [
    dump.replace("'TRUNCATE'", "'OTHER'"), dump.replace('type_oid oid', 'type_oid text'),
    dump.replace('negate boolean', 'negate boolean, extra text'), dump.replace('errors text[]', 'errors text'),
    dump.replace('OWNER TO supabase_realtime_admin', 'OWNER TO postgres'),
    dump.replace('ALTER TYPE realtime.action OWNER TO supabase_realtime_admin;', ''),
    dump + ' CREATE TYPE realtime.extra AS ENUM (\'a\');', dump + ' DROP TYPE realtime.action;',
    dump + ' ALTER TYPE realtime.action OWNER TO supabase_realtime_admin;',
    dump.replace(header, '') + header, dump + ' ALTER TYPE realtime.action ADD VALUE \'SAMPLE\';',
  ]) assert.throws(() => check(invalid));
  assert.throws(() => deriveOriginalAuthEnumDescriptors(dump), {code:'IMMUTABLE_ORIGINAL_ENUM_SOURCE_UNSUPPORTED'});
});

test('keyed verification combines small reads without skipping UTF-8, line endings or EOF', async () => {
  const {createRestoreRowLineBatchDecoder} = await import('./disaster-recovery-archive.mjs');
  const {Readable} = await import('node:stream');
  const {pipeline} = await import('node:stream/promises');
  async function decode(chunks) {
    const batches = [];
    await pipeline(Readable.from(chunks), createRestoreRowLineBatchDecoder({keyedReadback:true}), async stream => {
      for await (const lines of stream) {
        assert.ok(Object.isFrozen(lines));
        batches.push(lines);
      }
    });
    return batches;
  }
  const chunks = Array.from(Buffer.from('a\r\nb\n🦒\rc'), byte => Buffer.from([byte]));
  assert.deepEqual(await decode(chunks), [['a','b','🦒','c']]);
  const small = Buffer.from('x'.repeat(65535)+'\n');
  const large = await decode(Array(17).fill(small));
  assert.deepEqual(large.map(batch=>batch.length), [8,8,1]);
  assert.ok(large.flat().every(line=>line==='x'.repeat(65535)));
  await assert.rejects(decode([small,Buffer.from([0xe2,0x82])]),/Truncated UTF-8/);
  await assert.rejects(decode([small,Buffer.from([0xff])]),/Malformed UTF-8/);
});

test('the fast comparison requires a full canonical match and falls back on any disagreement', async () => {
  const table = {schema_name:'public',table_name:'items',data_encoding:'postgres-text-columns-line.v2',
    columns:[{name:'id',data_type:'integer'},{name:'note',data_type:'text'}],primary_key:['id'],row_count:'16'};
  const counts = {original_rows:'16',source_in_range:true,current_rows:'16',missing_rows:'0',extra_rows:'0'};
  async function inspect(shape, canonical) {
    const methods=[];
    const reader=createKeyedRowReadback(shape,async (sql,params)=>{
      if(!params)return [{current_rows:'16'}];
      assert.match(sql,/except all/);
      if(sql.includes('as canonical')){
        methods.push('canonical');
        assert.deepEqual(params[1],['id','note']);
        return [{...counts,canonical:true,...canonical}];
      }
      methods.push('codec');
      return [counts];
    });
    for(let id=0;id<16;id++)reader.add(JSON.stringify({id:String(id),note:null}));
    assert.deepEqual(await reader.finish(),{current_rows:'16',missing_rows:'0',extra_rows:'0'});
    return methods;
  }
  assert.deepEqual(await inspect(table,{}),['canonical']);
  for(const change of [{canonical:false},{source_in_range:false},{missing_rows:'1'},{extra_rows:'1'}])
    assert.deepEqual(await inspect(table,change),['canonical','codec']);
  assert.deepEqual(await inspect({...table,columns:[table.columns[0],{name:'note',data_type:'jsonb'}]},{}),['codec']);
});

test('large readback retains independent byte, row, range and whole-target checks', async () => {
  const table = {schema_name:'public',table_name:'rows',columns:[{name:'group'},{name:'id'}],primary_key:['group','id'],row_count:'2049'};
  const batches = [];
  const reader = createKeyedRowReadback(table, async (sql,args) => {
    if (!args) return [{current_rows:'2050'}];
    assert.match(sql,/except all/);
    assert.match(sql,/row\(t\."group",t\."id"\)/);
    batches.push({length:args[0].length,previous:args[1]});
    const n=String(args[0].length);
    return [{original_rows:n,source_in_range:true,current_rows:n,missing_rows:'0',extra_rows:'0'}];
  });
  for (let i=0;i<2049;i++) { const io=reader.add(String(i)); if(io) await io; }
  assert.deepEqual(await reader.finish(),{current_rows:'2050',missing_rows:'0',extra_rows:'1'});
  assert.deepEqual(batches,[{length:2048,previous:undefined},{length:1,previous:'2047'}]);
  const rejected=createKeyedRowReadback({...table,row_count:'1'},async()=>[{source_in_range:false}]);
  rejected.add('row');
  await assert.rejects(rejected.finish(),/ranges overlap/);
  const bound=trackKeyedWireLines(),half=Buffer.alloc(8*1024*1024,65);
  assert.equal(bound(half),true);assert.equal(bound(half),true);assert.equal(bound(Buffer.from('x')),false);
  const valid=trackKeyedWireLines();
  for(let i=0;i<3;i++){assert.equal(valid(half),true);assert.equal(valid(Buffer.from('\n')),true);}
});

test('the exported post-commit refusal retains verifier steps without retaining exception data', () => {
  const phase = 'read_committed_fresh_original_data';
  const error = Object.assign(new Error('private'), {
    code: 'IMMUTABLE_FRESH_POST_DATABASE_READ_UNAVAILABLE',
    read_phase: 'INITIAL_CONTEXT',
    reader_check_phase: 'SOURCE_EPOCH',
  });
  Object.defineProperty(error, 'storage_check_phase', {get() { throw new Error('accessor was called'); }});
  const record = privateRestoreStageDiagnostic(phase, 'REFUSED', error);
  const stream = {classification: 'PRIVATE_SUBPROCESS_STREAM_WITHHELD', private_payload_exported: false, restore_diagnostics: [record]};
  assert.deepEqual(privateEvidenceReceipt('017.stderr', Buffer.from(JSON.stringify(stream))).restore_diagnostics, [record]);
  assert.equal(record.read_phase, 'INITIAL_CONTEXT');
  assert.equal(record.reader_check_phase, 'SOURCE_EPOCH');
  assert.equal(record.storage_check_phase, undefined);
  assert.equal(record.message, undefined);
  assert.equal(projectPrivateRestoreDiagnostic({...record, read_phase: 'private text'}), null);
  assert.equal(projectPrivateRestoreDiagnostic({...record, phase: 'commit_fresh_private_database'}), null);
  assert.equal(projectPrivateRestoreDiagnostic({...record, event: 'ENTER'}), null);
  assert.equal(projectPrivateRestoreDiagnostic({...record, code: 'IMMUTABLE_PRIVATE_DATA_COMMIT_OUTCOME_UNKNOWN'}), null);
});
import {commitPreparedCurrent429,beginCurrent429ApplyTransaction,releaseCurrent429ApplicationLocks,verifySignedCurrent429Receipt} from './apply-current429-forward-plan.mjs';
import {stableJson,signBinding,releaseMigrationRehearsalAttestationBinding} from './disaster-recovery-crypto.mjs';
import {compileCurrent429RecurringReceiptSource,readVerifiedCurrent429RecurringReceiptSource,hasCurrent429ReceiptSource,recurringReceiptIdentity} from './immutable-current429-recurring-receipt-source.mjs';
import {loadImmutableCurrentPostgresSource} from './immutable-private-postgres-source.mjs';

test('exact source plan binds four migrations to baseline 429',()=>{
  const plan=readCurrent429Plan();
  assert.equal(plan.plan_sha256,'e4c75bc238aaf08c64ac6205bfd2c7910d99e59608b532a1e98e698e0e76ecde');
  assert.equal(plan.expected_target_ledger_count,433);
  assert.equal(plan.pending.length,4);
  assert.ok(plan.pending.every(item=>item.version>current429.sourceHead&&!/^\s*begin;/i.test(item.body)));
  assert.throws(()=>readVerifiedCurrent429ForwardQualificationSource({...current429}));
});

test('Insights catalog extension preserves unrelated definitions',()=>{
  const context={schema_name:'custodial_leadership_private',function_name:'manager_inspection_context_v1'};
  const original={functions:[{schema_name:'public',function_name:'existing',definition:'original'},
    {...context,definition:'old context'}],routine_grants:[{...context,row_hash:'initial grant'}],tables:[]};
  const next=structuredClone(original);
  next.tables.push({schema_name:'custodial_leadership_private',table_name:'insights_archive_previews'});
  checkInsightsCatalogDelta(original,next);
  next.functions[1].definition='effective place name';
  checkInsightsCatalogDelta(original,next);
  const lostContext=structuredClone(next);lostContext.functions.pop();
  assert.throws(()=>checkInsightsCatalogDelta(original,lostContext));
  const changedGrant=structuredClone(next);changedGrant.routine_grants[0].row_hash='unexpected grant';
  assert.throws(()=>checkInsightsCatalogDelta(original,changedGrant));
  next.functions[0].definition='changed';
  assert.throws(()=>checkInsightsCatalogDelta(original,next));
});

test('the published week backup alone is selected for forward changes',()=>{
  assert.equal(current429.runId,'47982306332');
  assert.equal(current429.ciphertextBytes,38588288);
  assert.equal(current429.artifactId,'16132563680');
  assert.equal(current429.archiveDigest,'b9af0fe84aea83d1e9143198ee4f0ed00f8c58a338121297ca013fd74ea9191f');
  assert.equal(current429.ciphertextSha256,'fec2f0a353584fd4d1a2125620aa2d743f968e10e7e23b18421aa2ee73a0032d');
  const shell=readFileSync(new URL('./prepare-backup-rehearsal-context.sh',import.meta.url),'utf8');
  assert.ok(shell.includes(`test "$BACKUP_RUN_ID" = '${current429.runId}'`));
  assert.ok(shell.includes(`test "$backup_artifact_id" = '${current429.artifactId}'`));
  assert.ok(shell.includes(`= '${current429.ciphertextBytes}'`));
  assert.ok(shell.includes(current429.ciphertextSha256));
  assert.ok(hasCurrent429ReceiptSource(current429.archiveDigest));
  const december6='fa2f8f53d8535e13c9be82d101a433cc44aaa4e9dcc0c3b49c0ed108fdc7a4ce';
  assert.ok(hasCurrent429ReceiptSource(december6));
  assert.throws(()=>assertCurrent429ForwardMetadata({sourceBinding:{archive_digest:december6}}),{code:'ERR_ASSERTION'});
  const november30='14d1aed54b83374d44f9c1a7de758625e0dcb6637be1d3142af04fccbdef7e62';
  assert.ok(hasCurrent429ReceiptSource(november30));
  assert.throws(()=>assertCurrent429ForwardMetadata({sourceBinding:{archive_digest:november30}}),{code:'ERR_ASSERTION'});
  const historical='f305655a56e2538b41a21293f76750c752ec063196cac452ad11d9fe9865c489';
  assert.ok(hasCurrent429ReceiptSource(historical));
  assert.equal(hasCurrent429ReceiptSource('0'.repeat(64)),false);
  assert.throws(()=>assertCurrent429ForwardMetadata({sourceBinding:{archive_digest:historical}}),{code:'ERR_ASSERTION'});
});

test('the Inspections dispatch runs only on the bound VM and never selects production apply',()=>{
  const workflow=readFileSync(new URL('../.github/workflows/production-backup-migration-rehearsal.yml',import.meta.url),'utf8');
  const job=name=>workflow.split('\n  '+name+':\n')[1]?.split(/\n  \w+:\n/)[0];
  const condition=name=>job(name).match(/    if: >-\n\s*\$\{\{ ([\s\S]*?) \}\}/)[1];
  const rehearsal=condition('rehearse'), apply=condition('apply_current429');
  const github={actor:'lasrevinu333-design',triggering_actor:'lasrevinu333-design',
    repository:'lasrevinu333-design/memphis-zoo-mcp',ref:'refs/heads/codex/custodial-429-rehearsal-preparation',run_attempt:'1',sha:'a'.repeat(40)};
  const inputs={signed_rehearsal_run_id:'',reviewed_disposition_sha256:'',use_secondary_drive_vm:true,rehearsal_scope:'inspection_rollback',backup_run_id:current429.runId,
    current429_candidate_commit:github.sha,official_local_storage_provider:true,private_current429_forward_capture:true,
    deploy_current429_if_verified:false,private_current428_forward_capture:false,private_context_cost_diagnostic_only:false};
  const check=(expr,overrides={},context={})=>runInNewContext(expr,{inputs:{...inputs,...overrides},github:{...github,...context},
    needs:{rehearse:{result:'success'},sign_current429_vm:{result:'success'}},cancelled:()=>false},{timeout:250});
  assert.equal(check(rehearsal),true);
  for(const overrides of [{use_secondary_drive_vm:false},{backup_run_id:'other'},{backup_run_id:'45645963579'},{current429_candidate_commit:'other'},
    {official_local_storage_provider:false},{private_current429_forward_capture:false},{private_current428_forward_capture:true},
    {deploy_current429_if_verified:true},{private_context_cost_diagnostic_only:true}])assert.equal(check(rehearsal,overrides),false);
  for(const context of [{repository:'other'},{actor:'other'},{triggering_actor:'other'},{ref:'refs/heads/main'},{run_attempt:'2'}])
    assert.equal(check(rehearsal,{},context),false);
  assert.equal(check(apply),false);
  assert.equal(check(apply,{deploy_current429_if_verified:true}),false);
  const integrated={rehearsal_scope:'inspection_release',deploy_current429_if_verified:false};
  assert.equal(check(rehearsal,integrated),true);
  assert.equal(check(apply,integrated),false);
  const stale={...integrated,deploy_current429_if_verified:true};
  // Old combined inputs must fail visibly before checkout, download or scratch.
  const block=job('rehearse').split('    steps:\n')[1];
  const guard=block.match(/^      - name: Reject mixed rehearsal and promotion inputs\n        if: ([^\n]+)\n        run: \|\n((?:          [^\n]+\n)+)      - name: Record monotonic setup start before checkout/);
  assert.ok(guard);
  const error=spawnSync('bash',['-ec',guard[2]],{encoding:'utf8',env:{}});
  assert.equal(error.status,1);
  assert.match(error.stdout,/^::error::.*No restore started\./);
  const unconditional=[...block.matchAll(/^        if: (always\(\)[^\n]*)$/gm)].map(m=>m[1].replace('always()','true'));
  assert.equal(unconditional.length,2);
  for(const invalid of [stale,{...integrated,current429_candidate_commit:"other"},{...integrated,backup_run_id:"bad"},{...integrated,use_secondary_drive_vm:false},{...integrated,reviewed_disposition_sha256:'x'},{...integrated,signed_rehearsal_run_id:'123'},
      {...stale,signed_rehearsal_run_id:'123',reviewed_disposition_sha256:'x'}]) {
    assert.equal(check(rehearsal,invalid),true);
    assert.equal(check(guard[1],invalid),true);
    assert.equal(check(apply,invalid),false);
    for(const expr of unconditional)assert.equal(check(expr,invalid),false);
  }
  for(const valid of [integrated,{}, {rehearsal_scope:'backup_only',deploy_current429_if_verified:true}]){
    assert.equal(check(guard[1],valid),false);
    for(const expr of unconditional)assert.equal(check(expr,valid),true);
  }
  for(const ctx of [{actor:'other'},{run_attempt:'2'},{ref:'refs/heads/main'}])
    assert.equal(check(rehearsal,stale,ctx),false);
  assert.equal(check(apply,stale),false);
  const promotion={...stale,signed_rehearsal_run_id:'60000000001'};
  const separate=(overrides={},context={})=>runInNewContext(apply,{inputs:{...inputs,...promotion,...overrides},
    github:{...github,...context},needs:{rehearse:{result:'skipped'},sign_current429_vm:{result:'skipped'}},cancelled:()=>false},{timeout:250});
  assert.equal(check(rehearsal,promotion),false);assert.equal(check(apply,promotion),false);
  assert.equal(separate(),true);
  for(const override of [{signed_rehearsal_run_id:''},{deploy_current429_if_verified:false},{current429_candidate_commit:'x'},
    {reviewed_disposition_sha256:'x'},{official_local_storage_provider:false},{use_secondary_drive_vm:false},
    {backup_run_id:'x'},{private_current428_forward_capture:true},{private_context_cost_diagnostic_only:true}])assert.equal(separate(override),false);
  for(const change of [{actor:'x'},{ref:'refs/heads/main'},{run_attempt:'2'},{repository:'x'},{triggering_actor:'x'}])assert.equal(separate({},change),false);
  assert.equal(check(apply,{...integrated,deploy_current429_if_verified:false}),false);
  assert.equal(check(rehearsal,{...integrated,use_secondary_drive_vm:false}),true);
  const diagnostic={rehearsal_scope:'inspection_readback_diagnostic',deploy_current429_if_verified:false};
  const sign=job('sign_current429_vm').match(/    if: ([^\n]+)/)[1];
  assert.equal(check(rehearsal,diagnostic),true);
  assert.equal(check(rehearsal,{...diagnostic,deploy_current429_if_verified:true}),false);
  assert.equal(check(rehearsal,{...diagnostic,use_secondary_drive_vm:false}),false);
  assert.equal(check(sign,diagnostic),false);
  assert.equal(check(sign,integrated),true);assert.equal(check(sign,promotion),false);
  assert.equal(check(apply,diagnostic),false);
  const four={rehearsal_scope:'backup_only',deploy_current429_if_verified:true};
  assert.equal(check(rehearsal,four),true);
  assert.equal(check(apply,four),true);
  const env=(block,name)=>block.match(new RegExp('^ +'+name+': \\$\\{\\{ (.*?) \\}\\}$','m'))[1];
  for(const stage of ['rehearse','sign_current429_vm']){
    assert.equal(check(env(job(stage),'INSPECTION_ROLLBACK_CAPTURE')),true);
    assert.equal(check(env(job(stage),'INSPECTION_ROLLBACK_CAPTURE'),four),false);
  }
  assert.equal(check(env(job('rehearse'),'REHEARSAL_SCOPE')),'backup_only');
  assert.equal(check(env(job('rehearse'),'REHEARSAL_SCOPE'),{rehearsal_scope:'full_candidate'}),'full_candidate');
});

test('backup lookup requires exactly one unexpired artifact across all GitHub CLI pages', () => {
  const shell = readFileSync(new URL('./prepare-backup-rehearsal-context.sh', import.meta.url), 'utf8');
  const lookup = shell.match(/^backup_artifact_id=.*?'\)"$/ms);
  assert.ok(lookup, 'exercise the actual shell assignment');
  const name = 'memphis-zoo-disaster-recovery-45645963579';
  const live = {name, expired: false, id: 15039085011};
  const expired = {...live, expired: true};
  const other = {...live, name: 'backup-readback-receipt'};
  const fakeCli = `gh() {
    [[ "$#" = 3 && "$1" = api && "$2" = --paginate &&
       "$3" = "repos/$GITHUB_REPOSITORY/actions/runs/$BACKUP_RUN_ID/artifacts?per_page=100" ]] || return 4
    cat
    return "$cli_status"
  }`;
  const select = (pages, cliStatus = 0) => spawnSync('bash', ['-eu', '-o', 'pipefail', '-c', [
    fakeCli, 'art_name="$1"', 'cli_status="$2"', lookup[0], 'printf "%s" "$backup_artifact_id"'
  ].join('\n'), 'lookup', name, String(cliStatus)], {
    input: pages.map(artifacts => JSON.stringify({artifacts})).join('\n'),
    env: {...process.env, BACKUP_RUN_ID: '45645963579', GITHUB_REPOSITORY: 'lasrevinu333-design/memphis-zoo-mcp'},
    encoding: 'utf8'
  });
  for (const pages of [[[other], [expired, live]], [[live], [other]]]) {
    const result = select(pages);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, String(live.id));
  }
  for (const pages of [[], [[other], [expired]], [[live], [live]], [[{...live, id: '123'}]]]) {
    assert.notEqual(select(pages).status, 0);
  }
  assert.notEqual(select([[live]], 1).status, 0, 'incomplete pagination must fail');
});

test('selected week backup admission checks the signed v2 migration head field',()=>{
  const declaration=JSON.parse(readFileSync(new URL('../release/production-backup-source-extension-v2.ledger429.active.json',import.meta.url),'utf8'));
  const metadata={
    sourceBinding:{archive_digest:current429.archiveDigest,project_ref:declaration.project_ref,source_identity:{
      backup_tool_commit:current429.producerCommit,backup_tool_tree:current429.producerTree,
      application_schema_sha256:current429ApplicationSchemaSha256,
      migration_ledger_sha256:current429.sourceLedgerSha256,
    }},
    binding:{captured_migration_head:declaration.observed_ledger_head,captured_ledger_count:declaration.observed_ledger_count,
      ledger_sha256:declaration.ledger_sha256,catalog_fingerprint:declaration.observed_catalog_fingerprint},
  };
  assert.doesNotThrow(()=>assertCurrent429ForwardMetadata(metadata));
  for (const application_schema_sha256 of [undefined, 'be768a41fb0e9cf3f0ed2fb43e7b1140230d8229dab17f1cb58c0180cdaa2660', '892604621863b4c54baa6c35ab4cf2ff3255c46f7731c80f005d2f32a7750ecd'])
    assert.throws(()=>assertCurrent429ForwardMetadata({...metadata,sourceBinding:{...metadata.sourceBinding,
      source_identity:{...metadata.sourceBinding.source_identity,application_schema_sha256}}}));
  assert.throws(()=>assertCurrent429ForwardMetadata({...metadata,binding:{...metadata.binding,
    captured_migration_head:'20261115162648',captured_ledger_head:current429.sourceHead}}));
});

test('the 429 restore supports exactly the signed recurring receipt callback without changing its normal body',()=>{
  const original=loadImmutableCurrentPostgresSource();
  const extended=compileCurrent429RecurringReceiptSource();
  const originalProgram=JSON.parse(readFileSync(new URL('../proposals/immutable-private-current-postgres-program.json',import.meta.url)));
  const priorProgram=removeCurrentFinishCodec(originalProgram);
  const guards='$current_original_guard_cohort$',profiles='$current_original_guard_profiles$';
  const previous=priorProgram.statements[0].sql.split(guards);
  const current=extended.statements[0].sql.split(guards);
  assert.equal(previous.length,3);
  assert.equal(current.length,3);
  const priorGuard=[previous[0],current[1],previous[2]].join(guards);
  assert.equal(createHash('sha256').update(priorGuard).digest('hex'),'1cc900f72db4733af64ac51c9d0a83dbed04b5625d3575e37155ac3d80904806');
  extended.assertCurrent();
  assert.throws(()=>readVerifiedCurrent429RecurringReceiptSource({archive_digest:current429.archiveDigest}));
  assert.deepEqual(extended.recipes.slice(0,-1),original.recipes);
  assert.deepEqual(extended.statements.slice(1,-2),original.statements.slice(1,-2));
  const oldMatcher='bab0bb8bce6dc748814e3cdff40df3a90d27adc5ee37f0350bd9486cab58dafa';
  const newMatcher='867fb19dfa5f70976b0521c73c75bf21ad3f5fca660779b0d4a3976ce26533e6';
  const push=extended.statements.at(-2);
  assert.equal(push.sourcePath,'proposals/immutable-original-manager-push-restore.sql');
  assert.equal(push.sql.split(newMatcher).length,2);
  assert.equal(push.sql.replace(newMatcher,oldMatcher),original.statements.at(-2).sql);
  const recipe=extended.recipes.at(-1);
  assert.equal(recipe.identity,recurringReceiptIdentity);
  assert.equal(recipe.beforeHash,'d2e502ffaa6767d8bd0f51e64e1998f2fecfa078a4c55538ec6b2fdb2f4708e2');
  assert.equal(recipe.after.replace(/ -- Historical receipt DATA[^]*? THEN RETURN NEW; END IF;\n/,''),recipe.before);
  assert.match(recipe.after,/current_user=session_user AND current_user='postgres'/);
  assert.match(recipe.after,/immutable_import_matches_deferred_original_record\(TG_RELID,NEW\) IS TRUE/);
  const rows=(statement,tag)=>JSON.parse(statement.sql.split(tag)[1]);
  const admission=rows(extended.statements[0],guards);
  const installation=rows(extended.statements.at(-1),profiles);
  assert.deepEqual(admission.slice(0,-1),rows(original.statements[0],guards));
  assert.deepEqual(installation.slice(0,-1),rows(original.statements.at(-1),profiles));
  const {identity,definition_sha256,registry_identity,security_definer,...trigger}=admission.at(-1);
  assert.deepEqual([identity,definition_sha256,registry_identity,security_definer],[recipe.identity,recipe.afterHash,null,true]);
  assert.deepEqual([trigger.schema,trigger.table,trigger.name,trigger.type,trigger.enabled,trigger.constraint,trigger.deferrable,trigger.initially_deferred],
    ['custodial_coverall','recurring_materialization_receipts','manual_recurring_delivery_after_receipt',5,'O',true,true,true]);
  assert.deepEqual(installation.at(-1).triggers,[trigger]);
  assert.match(extended.statements.at(-1).sql,/p_table_oid NOT IN\([^\n]+,'custodial_coverall\.recurring_materialization_receipts'::regclass\)/);
  const finish=extended.statements[0].sql.split('CREATE FUNCTION custodial_dr.finish_immutable_private_import()')[1].split('END $fn$;')[0];
  const constraints='public.manual_initial_delivery_complete,public.manual_native_delivery_after_lunch,custodial_coverall.manual_recurring_delivery_after_receipt';
  const finished=finish.indexOf("SET phase='FINISHED'"),drain=finish.indexOf('SET CONSTRAINTS '+constraints+' IMMEDIATE;');
  assert.ok(finished>=0&&finished<drain);
  assert.deepEqual(finish.match(/SET CONSTRAINTS [^;]+;/g),['SET CONSTRAINTS '+constraints+' IMMEDIATE;','SET CONSTRAINTS '+constraints+' DEFERRED;']);
  const matcher=extended.statements.at(-1).sql.split('CREATE FUNCTION custodial_dr.immutable_import_matches_deferred_original_record(')[1].split('END $deferred_original$;')[0];
  assert.equal(matcher.match(/PERFORM custodial_dr\.immutable_import_owner_fence\(\)/g)?.length,2);
  assert.equal(matcher.match(/AND c\.backend_pid=pg_backend_pid\(\) AND c\.transaction_id=txid_current\(\) FOR UPDATE/g)?.length,2);
  assert.match(matcher,/FROM ONLY custodial_coverall\.recurring_materialization_receipts r\s+WHERE r\.operation_id=\(key->>'operation_id'\)::uuid/);
  assert.match(matcher,/checked IS DISTINCT FROM ctx THEN RAISE EXCEPTION/);
});

test('an uncertain original restore COMMIT carries only the native SQLSTATE and remains consumed',async()=>{
  const source=readFileSync(new URL('./immutable-private-data-import.mjs',import.meta.url),'utf8');
  const body=source.split('export async function commitVerifiedImmutableFreshData(options){')[1].split('\n}\n')[0];
  assert.ok(body.includes("await Reflect.apply(query,db,['COMMIT'])"));
  const fail=()=>{throw Error('refused');};
  const accessor=Object.defineProperty({},'code',{get:()=>assert.fail('read a getter')});
  const proxy=new Proxy({},{getOwnPropertyDescriptor:()=>assert.fail('inspected a proxy')});
  for(const [cause,expected] of [[{code:'23503',detail:'private'},'23503'],[{code:'55000'},'55000'],
    [{code:'P0001\n'},undefined],[{code:'ECONNRESET'},undefined],[accessor,undefined],[proxy,undefined]]){
    let commits=0;
    class Client{async query(sql){assert.equal(sql,'COMMIT');commits++;throw cause;}}
    const db=new Client(),verifiedArchive={},original={sourceBinding:{}},state={verifiedArchive,original,phase:'STAGED',
      request:{restoreId:'fixture'},imported:{}};
    const dependencies={Client,types,query:Client.prototype.query,isDeepStrictEqual,fail,closed:x=>x,
      freshStaged:new WeakMap([[db,state]]),sameFreshNativePort:()=>{},sameSource:()=>{},
      readVerifiedImmutableFreshRestoreIntent:()=>original,recordVerifiedImmutableFreshDatabaseEvidence:async()=>{},
      readVerifiedImmutableFreshCommitRecord:async()=>state.imported,witnessKeys:[]};
    const commit=new Function(...Object.keys(dependencies),'return async function(options){'+body+'\n}')(...Object.values(dependencies));
    await assert.rejects(()=>commit({db,verifiedArchive}),error=>{
      assert.equal(error.code,'IMMUTABLE_PRIVATE_DATA_COMMIT_OUTCOME_UNKNOWN');
      assert.equal(error.retry_safe,false);assert.equal(error.commit_attempted,true);
      assert.equal(error.sql_state,expected);assert.equal(Object.hasOwn(error,'cause'),false);
      assert.equal(Object.hasOwn(error,'detail'),false);return true;
    });
    await assert.rejects(()=>commit({db,verifiedArchive}),/refused/);assert.equal(commits,1);
  }
});

test('only the four exact routine additions and their intended grants may survive in the target',()=>{
  const names=['custodial_feedback_create_current_employee','custodial_assign_employee_device_at_epoch',
    'static_weekly_initial_fill_slots','msg_set_memphis_thread_context_for_turn'];
  const source={functions:[{schema_name:'public',function_name:'existing'}],routine_grants:[],tables:[]};
  const target={...source,functions:[...source.functions,...names.map(function_name=>({
    schema_name:'public',function_name,owner_name:'migration_owner',definition:'SECURITY DEFINER',identity_arguments:'fixture',
  }))],routine_grants:names.map(function_name=>({
    schema_name:'public',function_name,grantor:'migration_owner',identity_arguments:'fixture',
    privilege_type:'EXECUTE',is_grantable:false,grantee:function_name===names[2]?'static_weekly_control_plane':'service_role',
  }))};
  assert.doesNotThrow(()=>assertCurrent429CatalogDelta(source,target));
  for (const mutate of [
    target=>target.tables.push({changed:true}),
    target=>target.functions.shift(),
    target=>target.routine_grants[0].grantee='PUBLIC',
    target=>target.routine_grants[1].is_grantable=true,
  ]){
    const changed=structuredClone(target);
    mutate(changed);
    assert.throws(()=>assertCurrent429CatalogDelta(source,changed));
  }
});

test('scratch capacity is bounded to owned PostgreSQL paths and exact local mount',()=>{
  const data='Filesystem 1024-blocks Used Available Capacity Mounted on\n';
  const row='/dev/fake 20000000 4000000 16000000 20% /fixture\n';
  const paths=data+row.repeat(3);
  const result=parseRehearsalScratchCapacity(paths,paths,'ext2/ext3\next2/ext3\noverlayfs');
  assert.deepEqual(Object.keys(result),['pgdata','wal','process_tmp']);
  assert.equal(result.pgdata.free_bytes,16_000_000*1024);
  assert.equal(result.pgdata.free_inodes,16_000_000);
  assert.throws(()=>parseRehearsalScratchCapacity(data+row,paths,'ext2/ext3\next2/ext3\noverlayfs'));
  const owner='a'.repeat(32),name='mz_schema_rebuild_1234',destination='/var/lib/postgresql/data';
  const volume=privateScratchVolumeName(name,owner);
  const inspect={Config:{Labels:{'custodial.private-backup-rehearsal':owner}},HostConfig:{Tmpfs:{}},
    Mounts:[{Type:'volume',Name:volume,Driver:'local',Destination:destination,RW:true}]};
  assert.equal(assertPrivateScratchMount(inspect,name,owner),true);
  inspect.Mounts[0].Name+='wrong';
  assert.throws(()=>assertPrivateScratchMount(inspect,name,owner));
});

test('apply obtains all session locks before transaction snapshot',async()=>{
  const commands=[];
  const tables=await beginCurrent429ApplyTransaction(async(sql,args)=>commands.push([sql,args]),async()=>{
    commands.push(['enumerate outside transaction']);
    return ['public.fixture'];
  });
  assert.deepEqual(tables,['public.fixture']);
  assert.equal(commands.at(-2)[0],'enumerate outside transaction');
  assert.deepEqual(commands.slice(2,5).map(([sql,args])=>[sql,args[0]]),[
    ['select pg_advisory_lock(hashtextextended($1,0))','memphis-zoo-release-migration-plan'],
    ['select pg_advisory_lock(hashtextextended($1,0))','memphis-zoo-application-mutation-admission'],
    ['select pg_advisory_lock(hashtextextended($1,0))','memphis-zoo-application-mutation-fence'],
  ]);
  assert.equal(commands.at(-1)[0],'begin isolation level serializable');
});

function fixtureWeek() {
  return Array.from({length:7},(_,index)=>({today:'2026-11-25',service_date:'2026-11-'+(23+index),
    governed:true,projection_status:'current',roster_employees:2,current_employees:2,normal_assignments:3,
    assignment_differences:0,employees_missing_assignments:0,lunch_coverage_current:true,employee_days_sha256:'e'.repeat(64),reader_execute:true,
    coverage_version:2,capacity_rows:0,invalid_capacity_rows:0,explicit_off_day:false}));
}

test('explicit proof timeouts are restored and only the two application locks are released after commit',async()=>{
  const commands=[];
  await restoreCurrent429ProofBudgets(async(sql)=>commands.push(sql));
  await releaseCurrent429ApplicationLocks(async(sql,args)=>{
    commands.push([sql,args[0]]);
    return {rows:[{unlocked:true}]};
  });
  assert.deepEqual(commands,[
    "set local lock_timeout='5s'","set local statement_timeout='180s'",
    ['select pg_advisory_unlock(hashtextextended($1,0)) unlocked','memphis-zoo-application-mutation-fence'],
    ['select pg_advisory_unlock(hashtextextended($1,0)) unlocked','memphis-zoo-application-mutation-admission'],
  ]);
  await assert.rejects(releaseCurrent429ApplicationLocks(async()=>({rows:[{unlocked:false}]})),/Exact production mutation lock release required/);
});

test('current employee coverage accepts verified CoverAll and explicit off days, and rejects uncertain evidence',()=>{
  const week=fixtureWeek();
  week[2].capacity_rows=1;
  Object.assign(week[3],{normal_assignments:0,explicit_off_day:true});
  const summarize=()=>summarizeCurrentWeekCoverage(week,{requireVersion2:true});
  assert.equal(summarize().working_coverage,true);
  assert.deepEqual(summarize().explicit_off_days,['2026-11-26']);
  week[2].invalid_capacity_rows=1;
  assert.deepEqual(summarize().dates_missing_coverage,['2026-11-25']);
  week[2].invalid_capacity_rows=0;
  week[3].explicit_off_day=false;
  assert.deepEqual(summarize().dates_missing_coverage,['2026-11-26']);
  Object.assign(week[3],{explicit_off_day:true,roster_employees:0,current_employees:0});
  assert.throws(summarize);
});

test('the recorded migration statements reconstruct the exact Inspections app manifest', () => {
  const release = new URL('../release/', import.meta.url);
  const retained = JSON.parse(readFileSync(new URL('production-backup-source-extension-v2.ledger429.active.json', release)));
  const installed = retained.ledger.slice(-17).map(({version, name, statement_sha256}) => {
    const sql = readFileSync(new URL('installed-source/' + version + '_' + name + '.sql', release), 'utf8');
    assert.deepEqual(statement_sha256, [createHash('sha256').update(sql).digest('hex')]);
    return {version, name, statements: [sql]};
  });
  const inspections = readInspectionRollbackPlan().pending.map(({version, file, sql}) => ({
    version, name: file.slice(15, -4), statements: [sql],
  }));
  assert.deepEqual(measureInspectionReplayManifest(installed, inspections), {
    source_replay_manifest_sha256: inspectionStages.applicationManifest, source_authority_migration_count: 330,
  });
  assert.throws(() => measureInspectionReplayManifest(installed.slice(1), inspections));
  assert.throws(() => measureInspectionReplayManifest([...installed].reverse(), inspections));
  assert.throws(() => measureInspectionReplayManifest(installed, [...inspections].reverse()));
  for (const row of installed) {
    const changed = {...row, statements: [row.statements[0] + '\n']};
    assert.throws(() => measureInspectionReplayManifest(installed.map(v => v === row ? changed : v), inspections));
  }
  const renamed = {...installed[3], name: 'different_migration'};
  assert.throws(() => measureInspectionReplayManifest(installed.with(3, renamed), inspections));
  const separate = readCurrent429Plan().pending.at(-1);
  assert.throws(() => measureInspectionReplayManifest(installed, [
    {version: separate.version, name: separate.file.slice(15, -4), statements: [separate.sql]}, inspections[1],
  ]));
});

test('signing requires the successful scoped result, checked catalog and verified rollback',()=>{
  const plan=readCurrent429Plan(),candidate='a'.repeat(40),tree='b'.repeat(40),runId='246';
  const week=fixtureWeek();
  const capacity={filesystem_type:'ext2/ext3',free_bytes:14*1024**3,free_inodes:80*1024};
  const phase={pgdata:capacity,wal:capacity};
  const scratch={layout:'owned_local_volume',volume_removed:true,samples:2,minimum_bytes:12*1024**3,
    minimum_inodes:64*1024,admission:phase,final:phase,minimum:phase};
  const result={scratch,source_commit:candidate,source_tree:tree,qualification_run_id:runId,backup_run_id:current429.runId,
    archive_digest:current429.archiveDigest,ok:true,disposable_database_restore_outcome:'RESULT_RETURNED',
    provider_verified:true,isolated_reconciliation_observed:true,cleanup_checked:true,production_restore_performed:false,
    completed_at:'2026-11-25T20:30:00Z',current429_target_capture:{
      scope:'isolated_current429_rollback_target',archive_digest:current429.archiveDigest,candidate_commit:candidate,
      candidate_tree:tree,plan_sha256:plan.plan_sha256,rollback_verified:true,production_written:false,
      target:{checked_routine_and_grant_delta:true,recovery_inventory_exact:true,event_guards_preserved:true,event_guard_sha256:'f'.repeat(64),
        ledger_count:433,ledger_head:plan.expected_target_ledger_head,ledger_sha256:'c'.repeat(64),
        catalog:{fingerprint:'d'.repeat(64)},current_chicago_week:week,current_chicago_week_coverage:summarizeCurrentWeekCoverage(week)},
    }};
  const verify=result=>verifyCurrent429Result({receipt:JSON.stringify(result),candidate,tree,runId});
  assert.deepEqual(verify(result),result);
  const completePlan=readInspectionReleasePlan();
  assert.equal(completePlan.pending.length,8);assert.equal(completePlan.expected_target_ledger_count,437);
  const complete=structuredClone(result), application=complete.current429_target_capture;
  application.plan_sha256=completePlan.plan_sha256;
  Object.assign(application.target,{ledger_count:437,ledger_head:completePlan.expected_target_ledger_head,
    inspection_release_objects_verified:true,inspection_inventory_verified:true,original_rows_preserved:true});
  const verifyIntegrated=value=>verifyCurrent429Result({receipt:JSON.stringify(value),candidate,tree,runId,integrated:true});
  assert.deepEqual(verifyIntegrated(complete),complete);
  assert.throws(()=>verifyIntegrated(result));
  assert.throws(()=>verify(complete));
  for(const k of ['inspection_release_objects_verified','inspection_inventory_verified','original_rows_preserved']){
    const stale=structuredClone(complete);delete stale.current429_target_capture.target[k];assert.throws(()=>verifyIntegrated(stale));
  }
  const receipt=JSON.stringify(result);
  const digest=value=>createHash('sha256').update(value).digest('hex');
  const key=Buffer.alloc(32,0x11),keyId='test1',attempt='1';
  const repository='lasrevinu333-design/memphis-zoo-mcp';
  const workflowRef=repository+'/.github/workflows/production-backup-migration-rehearsal.yml@refs/heads/test';
  const attestation={repository,workflow_ref:workflowRef,workflow_sha:candidate,run_id:runId,run_attempt:attempt,
    backup_run_id:current429.runId,receipt_sha256:digest(receipt),result_sha256:digest(stableJson(result)),
    result_completed_at:result.completed_at,attested_at:'2026-11-25T20:30:01Z'};
  const envelope={format:'memphis-zoo-release-migration-rehearsal-attestation.v1',algorithm:'hmac-sha256',
    key_id:keyId,attestation,signature:signBinding(releaseMigrationRehearsalAttestationBinding(attestation),key)};
  const input={receipt,envelope,key,keyId,candidate,tree,runId,attempt,workflowRef,now:Date.parse('2026-11-25T20:31:00Z')};
  assert.deepEqual(verifySignedCurrent429Receipt(input),result.current429_target_capture.target);
  const integrated=structuredClone(result);
  const capture=integrated.current429_target_capture;
  const counts={extensions:8,types:0,sequences:0,tables:323,columns:3407,constraints:2153,indexes:1002,
    functions:1145,views:33,triggers:672,policies:52,owned_scheduler_roles:3,owned_scheduler_role_memberships:3,
    privilege_bearing_roles:4,role_memberships:25,table_grants:1848,column_grants:43,sequence_grants:0,
    routine_grants:707,type_grants:0,schema_grants:19,default_privileges:12,cron_jobs:10,
    recovery_schema_owners:1,private_schema_owners:3};
  Object.assign(capture.target,{ledger_sha256:inspectionStages.sourceLedger,catalog:{fingerprint:inspectionStages.sourceCatalog,counts}});
  const pair=readInspectionRollbackPlan();
  assert.equal(pair.pending.length,2);
  assert.equal(pair.expected_target_ledger_count,435);
  assert.equal(plan.pending.length,4);
  assert.ok(pair.pending.every(migration=>!plan.pending.some(m=>m.version===migration.version)));
  capture.inspection_successor={scope:'isolated_manager_inspections_rollback',plan_sha256:pair.plan_sha256,
    source_replay_manifest_sha256:inspectionStages.applicationManifest,source_authority_migration_count:330,
    source_catalog_fingerprint:inspectionStages.sourceCatalog,source_ledger_sha256:inspectionStages.sourceLedger,
    ledger_count:435,ledger_head:pair.expected_target_ledger_head,ledger_sha256:inspectionStages.targetLedger,
    catalog:{fingerprint:inspectionStages.targetCatalog,counts:{...counts,tables:325,columns:3435,constraints:2169,indexes:1008,
      functions:1157,triggers:674,table_grants:1864,routine_grants:719}},
    inspection_rows:0,feedback_receipts:0,registry_and_guards_verified:true,original_rows_preserved:true,
    working_schedule_verified:true,rollback_to_source_verified:true};
  const integratedReceipt=JSON.stringify(integrated);
  verifyCurrent429Result({receipt:integratedReceipt,candidate,tree,runId,inspectSuccessor:true});
  const root=fileURLToPath(new URL('..',import.meta.url));
  const [checkout,checkoutTree]=execFileSync('git',['rev-parse','HEAD','HEAD^{tree}'],{
    cwd:root,encoding:'utf8',
  }).trim().split('\n');
  const directory=mkdtempSync(join(tmpdir(),'custodial-receipt-checkout-'));
  try {
    const receiptFile=join(directory,'receipt.json');
    for (const sample of [result,integrated]) {
      const row=structuredClone(sample);
      row.source_commit=row.current429_target_capture.candidate_commit=checkout;
      const runVerifier=()=>spawnSync(process.execPath,[join(root,'scripts','verify-current429-rehearsal.mjs')],{
        cwd:directory,encoding:'utf8',env:{...process.env,GITHUB_SHA:checkout,GITHUB_RUN_ID:runId,
          INSPECTION_ROLLBACK_CAPTURE:String(sample===integrated),RELEASE_MIGRATION_REHEARSAL_RECEIPT:receiptFile},
      });
      writeFileSync(receiptFile,JSON.stringify(row));
      const mismatch=runVerifier();
      assert.equal(mismatch.status,1,mismatch.stderr);
      assert.match(mismatch.stderr,/The VM receipt must match the candidate Git tree/);
      row.source_tree=row.current429_target_capture.candidate_tree=checkoutTree;
      writeFileSync(receiptFile,JSON.stringify(row));
      const matched=runVerifier();
      assert.equal(matched.status,0,matched.stderr);
    }
  } finally { rmSync(directory,{recursive:true,force:true}); }
  assert.throws(()=>verifyCurrent429Result({receipt,candidate,tree,runId,inspectSuccessor:true}),/requested scope/);
  assert.throws(()=>verifySignedCurrent429Receipt({...input,receipt:integratedReceipt}),/requested scope/);
  for(const change of [
    c=>c.target.ledger_sha256='0'.repeat(64),
    c=>c.inspection_successor.plan_sha256=plan.plan_sha256,
    c=>{delete c.inspection_successor.source_replay_manifest_sha256;},
    c=>c.inspection_successor.source_replay_manifest_sha256='84ac9ee339abf929a2d50c411b0c69b4cb05699f71fa13ee9ddb17606cd5dabe',
    c=>c.inspection_successor.source_authority_migration_count=311,
    c=>c.inspection_successor.source_catalog_fingerprint=inspectionStages.targetCatalog,
    c=>c.inspection_successor.ledger_sha256=c.target.ledger_sha256,
    c=>c.inspection_successor.ledger_count=433,
    c=>c.inspection_successor.catalog.counts.routine_grants--,
    c=>{delete c.target.catalog.counts.views;delete c.inspection_successor.catalog.counts.views;},
    c=>{c.target.catalog.counts.views++;c.inspection_successor.catalog.counts.views++;},
    c=>c.inspection_successor.feedback_receipts=1,
    c=>c.inspection_successor.working_schedule_verified=false,
    c=>c.inspection_successor.rollback_to_source_verified=false,
  ]){
    const wrong=structuredClone(capture);
    change(wrong);
    assert.throws(()=>verifyInspectionRollbackCapture(wrong));
  }
  assert.throws(()=>verifySignedCurrent429Receipt({...input,attempt:'2'}));
  assert.throws(()=>verifySignedCurrent429Receipt({...input,receipt:receipt+'\n'}));
  assert.throws(()=>verifySignedCurrent429Receipt({...input,key:Buffer.alloc(32,0x22)}));

  for (const mutate of [
    result=>result.source_commit='e'.repeat(40),
    result=>result.backup_run_id='1',
    result=>result.cleanup_checked=false,
    result=>result.scratch.volume_removed=false,
    result=>result.scratch.final.pgdata.filesystem_type='tmpfs',
    result=>{
      const target=result.current429_target_capture.target;
      for(const day of target.current_chicago_week)delete day.coverage_version;
      target.current_chicago_week_coverage=summarizeCurrentWeekCoverage(target.current_chicago_week);
    },
    result=>{
      const target=result.current429_target_capture.target;
      target.current_chicago_week[3].projection_status='unavailable';
      target.current_chicago_week_coverage=summarizeCurrentWeekCoverage(target.current_chicago_week);
    },
    result=>result.current429_target_capture.rollback_verified=false,
    result=>result.current429_target_capture.target.event_guards_preserved=false,
    result=>result.current429_target_capture.target.ledger_count=432,
    result=>result.current429_target_capture.target.catalog.fingerprint=current429.sourceCatalog,
  ]){
    const changed=structuredClone(result);
    mutate(changed);
    assert.throws(()=>verify(changed));
  }
});

test('lost 429 COMMIT acknowledges only an independent read of its original transaction', async t=>{
 const attempt={schema:'custodial.current429-original-migration-commit.v1',postgres_transaction_id:'490',retry_safe:false};
 const directory=mkdtempSync(join(tmpdir(),'custodial-429-commit-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 prepareOriginalMigrationReceipt(attempt,directory);
 const db=new EventEmitter(),submissions=[];
 db.query=sql=>{submissions.push(sql);queueMicrotask(()=>db.emit('error',new Error('lost receipt')));return new Promise(()=>{});};
 db.end=async()=>{};
 let verified=false;
 const observer={connect:async()=>{},end:async()=>{},query:async(sql,params)=>{
   assert.ok(verified);assert.match(sql,/pg_xact_status/);assert.deepEqual(params,['490']);
   return {rowCount:1,rows:[{status:'committed'}]};
 }};
 const result=await commitPreparedCurrent429({db,attempt,directory,createObserver:()=>observer,
   assertIdentity:async(client,options)=>{assert.equal(client,observer);assert.equal(options.migrationAuthority,true);verified=true;}});
 assert.deepEqual(submissions,['commit']);
 assert.deepEqual(result,{acknowledged:false,readback:'COMMITTED'});
 const saved=JSON.parse(readFileSync(join(directory,'current429-production-migration-commit-unknown.json')));
 assert.equal(saved.original_transaction_readback,'COMMITTED');assert.equal(saved.retry_safe,false);
});

test('an acknowledged 429 COMMIT does not open an observer',async()=>{
 const db={query:async(sql)=>{assert.equal(sql,'commit');return {command:'COMMIT'};}};
 assert.deepEqual(await commitPreparedCurrent429({db,createObserver:()=>assert.fail('unexpected observer')}),{acknowledged:true,readback:null});
});

import {compileReinstatedCompletionAuthority} from './immutable-current429-check-evidence.mjs';
import {restoreCheckEvidence as checkedCompletionEvidence} from './restore-unvalidated-checks.mjs';
test('the disposable 429 authority requires the exact reinstated legacy check at snapshot and historical readback',()=>{
  const before=compileCurrent429RecurringReceiptSource().statements[9];
  const after=compileReinstatedCompletionAuthority(before);
  const check={schema_name:'public',table_name:'completion_responses',constraint_name:'completion_responses_client_completion_id_uuid',
    definition:"CHECK (client_completion_id IS NULL OR client_completion_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'::text) NOT VALID",constraint_comment:null};
  const proof=checkedCompletionEvidence([check]);
  assert.equal(after.sourceSha256,'60410f9839ecb201fda0e59be4f13164d96cd926a8e568e77db786ea30d0b981');
  assert.equal(createHash('sha256').update(after.sql).digest('hex'),after.sourceSha256);
  assert.equal(after.sql.split(proof.sha256).length,2);
  assert.equal(after.sql.split(JSON.stringify(proof.constraints)).length,2);
  assert.equal(after.sql.split("current_setting('cron.launch_active_jobs',true)='off'").length,4);
  assert.equal(after.sql.split('pg_catalog.obj_description(verified_catalog.oid,').length,3);
  assert.ok(after.sql.includes("(recorded_source-'recovery_inventory') IS DISTINCT FROM fresh_source"));
  assert.ok(after.sql.includes('manifest.database_evidence IS DISTINCT FROM expected_database'));
  assert.ok(after.sql.includes('event.evidence_json IS DISTINCT FROM expected_event'));
  assert.ok(Object.isFrozen(after));
  for(const bad of [after,{...before,sql:before.sql+' '},{...before,sourcePath:'different'},{...before,sourceSha256:after.sourceSha256}])
    assert.throws(()=>compileReinstatedCompletionAuthority(bad));
});
