import {checkFollowOnPackage} from './fixtures/release-selection-cases.mjs';
import {test} from 'node:test';
import {checkRollbackCases,fixtureState,checkRecordCases} from './fixtures/release-rollback-cases.mjs';
import {reviewReleaseBoundaries} from './release-boundaries.mjs';
import {checkLedgerCases} from './fixtures/release-ledger-cases.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {ledgerMetadataDigest,sourceBindingsDigest} from './backup-ledger-binding-v2.mjs';
import {bindRegularWeekTransaction,bindViewerTransaction} from './scheduler-post438-transaction.mjs';
import {projectRegularWeekTarget} from './regular-week-plan.mjs';
import {prepareViewerPlan,readViewerPlan,compareViewerLedger} from './viewer-plan.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const prior=projectRegularWeekTarget();
const before=prior.rows;
const bytes=prepareViewerPlan(),plan=readViewerPlan(bytes);
const bound=await bindViewerTransaction(bytes);
const [u]=plan.pending;
const sql=read('proposals/viewer-cleaning-counts.review.sql');
const inverse=read('proposals/viewer-cleaning-counts-inverse.review.sql');
const row={version:u.version,name:'viewer_cleaning_counts',statement_sha256:[sha(sql)]};
const after=[...before,row];
const targetBindings=[...prior.bindings,{ledger_version:row.version,ledger_name:row.name,statement_index:0,
  source_location:'retained_installed',source_file:u.version+'_viewer_cleaning_counts.sql',sql_sha256:sha(sql)}];

test('week history checks preserve the six earlier Manager and Viewer plans',()=>{
  const manager=JSON.parse(prior.bytes),viewer=JSON.parse(bytes);
  const allocation=JSON.parse(read('release/viewer-prospective-version.json'));
  const history=JSON.parse(read('scripts/fixtures/regular-week-before-observations.json'));
  assert.equal(manager.recovery.consumer.successor,'4191a21dfebe51cbe490e4e2c1a6d785aab57f970b3eb1e8e7432af8835e7736');
  // Reconstruct the historical bytes in this test only. An obsolete
  // predecessor must never be accepted by the current release reader.
  function restoreDate(unit,old){
    unit.file=old.version+unit.file.slice(14);
    Object.assign(unit,old);
  }
  verifyPrevious('012106034baa5ec1149885d4e5909e8390e7a15a341e25baf79e70bb0e070a2a',
    'd105576b8377484953157dfdae1a709ddeeb020805f77af312b13eddead6b317',
    '22a5c194382bf5f09ee53b2b59d187b2f094a24c0b44f5d1ea69ea2f0db4edad',
    'a38b2e79bf61b79d1f791790ff27cc3602530b08d85c70da32af9d8bdf309078');
  const change=manager.pending[11];
  assert.equal(change.source,'proposals/regular-week-absence-accept.review.sql');
  const current='56a156611b46508adb9f7d8b0edd83afd72dc75f6b9515dc1da3b97b9d494bc6';
  const earlier='75d87fb8b2215665e81355effd0876b9cedf2ac5595028ccc48ea09d76f12391';
  for(const [key,digest] of [['sql','sha256'],['body','bodySha256']]){
    assert.equal(change[key].split(current).length,2);
    change[key]=change[key].replace(current,earlier);
    change[digest]=sha(change[key]);
    assert.equal(change[digest],history.original[digest]);
  }
  const cover=manager.pending[12];
  assert.equal(cover.source,'proposals/regular-week-coverall.review.sql');
  for(const [key,digest] of [['sql','sha256'],['body','bodySha256']]){
    const start=cover[key].indexOf(" ('public.static_weekly_prepare_coverall_choice(");
    const end=cover[key].indexOf(" ('public.static_weekly_read_regular_week_absence_basis(",start);
    assert.ok(start>0&&end>start);
    cover[key]=(cover[key].slice(0,start)+cover[key].slice(end)).replace(
      "'dayBasis',day_basis,\n    'regularWeekStart',prior.week_start,'originalCommand'",
      "'dayBasis',day_basis,'originalCommand'");
    cover[digest]=sha(cover[key]);
    assert.equal(cover[digest],history.originalCoverAll[digest]);
  }
  manager.preservation.inputs[12].sha256=cover.sha256;
  Object.assign(manager,history.manager);
  manager.preservation.inputs[11].sha256=change.sha256;
  manager.recovery.inventorySha256=history.inventory;
  history.dates.forEach((date,i)=>restoreDate(manager.pending[i+11],date));
  Object.assign(allocation,history.viewerDate);
  restoreDate(viewer.pending[0],history.viewerDate);
  Object.assign(viewer,history.viewer);
  for(const key of ['ledger_head','ledger_sha256','bindings_sha256'])
    viewer['source_'+key]=manager['expected_target_'+key];
  function verifyPrevious(consumer,predecessor,allocationHash,viewerHash){
    manager.recovery.consumer.successor=consumer;
    assert.equal(sha(JSON.stringify(manager)+'\n'),predecessor);
    allocation.predecessorSha256=predecessor;
    viewer.predecessorSha256=predecessor;
    viewer.allocationSha256=sha(JSON.stringify(allocation,null,2)+'\n');
    assert.equal(viewer.allocationSha256,allocationHash);
    assert.equal(sha(JSON.stringify(viewer)+'\n'),viewerHash);
  }
  verifyPrevious('012106034baa5ec1149885d4e5909e8390e7a15a341e25baf79e70bb0e070a2a',
    '0f8e05fa1b078bbae0199ac845759027802f3e934981839253e27acf1d5daac0',
    '16c48573f17813df0f4fb64c4f52b1f978126088d184cddb7a2744c48ec4f59a',
    '6a2946630c6d73d4a71bc39377e9182229920dec665de96e1157368a48706d19');
  verifyPrevious('2245f8188e0176f16ecf79ee2138c0a70380f29bb99b08f3961e2bd2dce1fc80',
    '31d59332984dda219442f1b24479efa2aebcb851f79a40b2bda5a97a2ec5c6bd',
    '80267bc3c696862ed4fed10e36a9d17e5d0e641e1c926757f38497882d7a2515',
    'caa2b073366a0e83e393fd2464cb055a1eb77cdc9e7d165fe82efa7380062610');
  verifyPrevious('9cf4a0c07794a1af15ecd0b6c5e947db546fa200a353bafa0a4df1f419e36c76',
    'b54234c8b210b258a23da0d5609b483ba0f1fd68fcff557c90661167c7c5454a',
    '89976bad097ff3940a9c6708edfd0ef3c3004def735fe10381b4203e8c1a171e',
    '95694fcf03e4b85e1496370c3604761f07e6dd7d314d8728614c2d3cc59e9d1e');
  verifyPrevious('eac5dcebb063ce58ceffa9f576fe8e29eeb16e865f1c5e20c3711562ac5a2cbd',
    'd09ce222863d24d74db49c889eafd41bd6c2fdada338414fed4a31fd93e6b7f7',
    'a004fd10638487543190b17acf23f095dd835eff0525f7aabe2b76c46ec70dce',
    'b45a3f2c8c0178797a6f68b7957bdb0725e9f16c7e8c18102d7924f0612d6842');
  verifyPrevious('3470e261ada91532b7fce4cad2d9e0b513f9de161bd1b6fe3dae9792e920f2d0',
    '9f864b1b7780563c04bdcdeaea3804a7089adddf9ed10f59b9aea8e146ec4705',
    '12254ef9be1e5fba3783ea33a9a94846280272793b6695292ea6b0bbd3d9bb89',
    '4c205ef99fd0d1265e19c3b60562a72b959bb4aeb5c87f9cd4b01f203a127a81');
});

test('Viewer follows the reviewed Manager target and includes only the forward function',()=>{
  assert.equal(sha(prior.bytes),'79ecab44fba2f689b664481448182272bbb39150013b914b6dc187b4194ae02b');
  assert.equal(plan.predecessorSha256,sha(prior.bytes));
  assert.equal(before.length,482);assert.equal(after.length,483);
  assert.equal(plan.source_ledger_sha256,ledgerMetadataDigest(before));
  assert.equal(plan.source_bindings_sha256,sourceBindingsDigest(prior.bindings));
  assert.equal(plan.expected_target_ledger_sha256,ledgerMetadataDigest(after));
  assert.equal(plan.expected_target_bindings_sha256,sourceBindingsDigest(targetBindings));
  assert.equal(plan.pending.length,1);
  assert.equal(plan.production_mutation_authorized,false);
  assert.equal(plan.executionAuthorized,false);
  assert.equal(plan.recovery.selected,false);
  assert.equal(plan.recovery.recoveryQualified,false);
  assert.equal(sha(inverse),plan.recovery.sha256);
  assert.equal(bytes.includes(Buffer.from(JSON.stringify(inverse))),false);
  assert.equal(u.sql,sql);assert.equal(u.sha256,sha(sql));assert.equal(u.statementCount,3);
  assert.equal(u.body,sql.slice(sql.indexOf('begin;')+6,sql.lastIndexOf('commit;')));
  assert.equal(u.bodySha256,sha(u.body));
  assert.equal(u.version,plan.expected_target_ledger_head);
  assert.equal(u.file,targetBindings.at(-1).source_file);
  assert.ok(u.version>before.at(-1).version);
  assert.deepEqual(u.restore.map(x=>x.key),['lock_timeout','statement_timeout']);
  assert.deepEqual(plan.transaction,JSON.parse(prior.bytes).transaction);
  const definition=source=>source.split('$ddl$')[1];
  const catalog=JSON.parse(read('supabase/canonical/schema-fingerprint-input.json'));
  const originals=catalog.functions.filter(f=>f.schema_name==='public'&&f.function_name==='public_viewer_dashboard_snapshot');
  assert.equal(originals.length,1);assert.equal(definition(inverse),originals[0].definition);
  for(const [a,b] of [[sql,inverse],[inverse,sql]]){
    assert.ok(a.includes("pg_get_functiondef(target),'UTF8')),'hex')<>'"+sha(definition(b))+"'"));
    assert.ok(a.includes("convert_to(candidate,'UTF8')),'hex')<>'"+sha(definition(a))+"'"));
  }
});

test('conflating stages, substituting recovery or skipping a check fails before a transaction',async()=>{
  await assert.rejects(bindRegularWeekTransaction(bytes),/plan mismatch/);
  await assert.rejects(bindViewerTransaction(prior.bytes),/Invalid Viewer plan|plan mismatch/);
  for(const change of [p=>p.pending.pop(),p=>p.pending[0].sql=inverse,p=>p.pending[0].body+=' ',
    p=>p.recovery.selected=true,p=>p.production_mutation_authorized=true,p=>p.pending[0].restore.pop()]){
    const copy=structuredClone(plan);change(copy);
    assert.throws(()=>readViewerPlan(Buffer.from(JSON.stringify(copy)+'\n')),/Viewer plan mismatch/);
  }
});

test('a lost response can only match complete ordered histories with their exact source bindings',()=>{
  assert.deepEqual(compareViewerLedger(bytes,before,prior.bindings),{match:'MANAGER_METADATA',executionAuthorized:false});
  assert.deepEqual(compareViewerLedger(bytes,after,targetBindings),{match:'TARGET_METADATA',executionAuthorized:false});
  assert.throws(()=>compareViewerLedger(bytes,before.slice(0,-1),prior.bindings),/Unexpected Viewer ledger/);
  assert.throws(()=>compareViewerLedger(bytes,after.toReversed(),targetBindings),/ledger mismatch/);
  assert.throws(()=>compareViewerLedger(bytes,after,prior.bindings),/source mismatch/);
  assert.throws(()=>compareViewerLedger(bytes,after,targetBindings.with(-1,{...targetBindings.at(-1),sql_sha256:sha(inverse)})),/source mismatch/);
});

const initial={lock_timeout:'5s',statement_timeout:'180s',search_path:'"prior,scope", public'};
function fixture(fault){
  const rows=before.slice(),settings={...initial},log=[];
  const owner={
    async acquireSessionLock(key){log.push(key);return true;},
    async releaseSessionLock(key){log.push('release '+key);return true;},
    async beginSerializable(){log.push('begin');},
    async context(){return {backend:99,transaction:'113',currentRole:'postgres',sessionRole:'postgres',isolation:'serializable'};},
    async ledger(){return fault==='early'?rows.slice(0,462):rows;},
    async checkDeferredConstraints(){return true;},
    async scheduleRecords(){return fixtureState(rows.length);},
    async settings(stmt){assert.equal(stmt,plan.transaction.captureSettings);return {...settings};},
    async body(text){
      log.push('body');assert.equal(text,u.body);
      Object.assign(settings,u.settings);return fault==='short'?2:3;
    },
    async restore(command,value){
      const key=u.restore.find(r=>r.sql===command).key;
      settings[key]=value;return value;
    },
    async append(entry){
      assert.deepEqual(settings,initial);
      assert.deepEqual(entry,{version:row.version,name:row.name,statements:[sql]});
      log.push('append');
      rows.push(fault==='wrong'?{...row,statement_sha256:[sha(u.body)]}:row);
      return 1;
    },
    async rollbackSession(id){
      assert.equal(id,'113');
      return {backend:99,currentRole:'postgres',sessionRole:'postgres',outcome:'ROLLED_BACK'};
    },
    async rollback(){log.push('rollback');rows.splice(before.length);Object.assign(settings,initial);if(fault==='lost')throw Error('rollback unknown');},
    async discard(){log.push('discard');}
  };
  return {owner,log,rows};
}
test('check all three statements, restore settings, record full source once and always roll back',async()=>{
  const f=fixture(),result=await bound.checkIsolated(f.owner);
  assert.equal(result.units,1);assert.equal(result.restored,2);
  assert.equal(result.result,'ROLLED_BACK');assert.equal(result.executionAuthorized,false);
  assert.equal(result.targetMetadata,plan.expected_target_ledger_sha256);
  const locks=['memphis-zoo-release-migration-plan','memphis-zoo-application-mutation-admission',
    'memphis-zoo-application-mutation-fence','memphis-static-weekly-authority'];
  assert.deepEqual(f.log,[...locks,'begin','body','append','rollback',...locks.toReversed().map(k=>'release '+k)]);
  assert.deepEqual(f.rows,before);
});
test('a skipped Manager plan, short apply, wrong ledger or lost rollback cannot qualify',async()=>{
  for(const [fault,reason] of [['early',/Unexpected migration count/],['short',/Incomplete .* unit/],
    ['wrong',/Unexpected migration metadata/],['lost',/rollback unknown/]]){
    const f=fixture(fault);
    await assert.rejects(bound.checkIsolated(f.owner),reason);
    assert.equal(f.log.includes('body'),fault!=='early');
    assert.equal(f.log.includes('append'),['wrong','lost'].includes(fault));
    assert.ok(f.log.includes('rollback'));
    assert.equal(f.log.includes('discard'),fault==='lost');
  }
});

const earlier=prior.bindings,later=targetBindings;
checkLedgerCases('Viewer',compareViewerLedger,{bytes,before,after,earlier,later});

test('offline review links the pinned foundation and all 45 later proposals without selecting them',()=>{
  assert.throws(()=>reviewReleaseBoundaries({execute:true}),/no inputs/);
  const review=reviewReleaseBoundaries();
  assert.equal(review.scope,'OFFLINE_PROJECTIONS');
  assert.equal(review.backupRun,'49631473940');
  assert.equal(review.executionAuthorized,false);
  assert.equal(review.recoveryQualified,false);
  assert.equal(review.foundationEndsAt,438);
  assert.equal(review.proposedAfterFoundation,45);
  assert.deepEqual(review.stages.map(s=>[s.stage,s.entries,s.sources]),[
    ['Backup declaration',437,207],['Foundation',438,208],['Scheduler',462,232],
    ['Manager',482,252],['Viewer',483,253]
  ]);
  for(const stage of review.stages){
    assert.equal(stage.ledgerSha256,ledgerMetadataDigest(after.slice(0,stage.entries)));
    assert.equal(stage.bindingsSha256,sourceBindingsDigest(targetBindings.slice(0,stage.sources)));
  }
  assert.equal(review.stages[2].planSha256,JSON.parse(prior.bytes).predecessorSha256);
  assert.equal(review.stages[3].planSha256,sha(prior.bytes));
  assert.equal(review.stages[4].planSha256,sha(bytes));
  assert.doesNotMatch(JSON.stringify(review),/"(?:sql|source_file|project_ref|body|pending)"\s*:/);
});

checkRollbackCases('Viewer',bound,fixture);

checkFollowOnPackage();

checkRecordCases('Viewer',bound,fixture);
