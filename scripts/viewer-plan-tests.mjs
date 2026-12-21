import {test} from 'node:test';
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

test('week link checks change only the recovery proposal and its two Viewer references',()=>{
  const earlierManager=JSON.parse(prior.bytes);
  const earlierViewer=JSON.parse(bytes);
  const earlierAllocation=JSON.parse(read('release/viewer-prospective-version.json'));
  assert.equal(earlierManager.recovery.consumer.successor,'eac5dcebb063ce58ceffa9f576fe8e29eeb16e865f1c5e20c3711562ac5a2cbd');
  earlierManager.recovery.consumer.successor='3470e261ada91532b7fce4cad2d9e0b513f9de161bd1b6fe3dae9792e920f2d0';
  const predecessor=sha(JSON.stringify(earlierManager)+'\n');
  assert.equal(predecessor,'9f864b1b7780563c04bdcdeaea3804a7089adddf9ed10f59b9aea8e146ec4705');
  earlierAllocation.predecessorSha256=predecessor;
  earlierViewer.predecessorSha256=predecessor;
  earlierViewer.allocationSha256=sha(JSON.stringify(earlierAllocation,null,2)+'\n');
  assert.equal(earlierViewer.allocationSha256,'12254ef9be1e5fba3783ea33a9a94846280272793b6695292ea6b0bbd3d9bb89');
  assert.equal(sha(JSON.stringify(earlierViewer)+'\n'),'4c205ef99fd0d1265e19c3b60562a72b959bb4aeb5c87f9cd4b01f203a127a81');
});

test('Viewer follows the reviewed Manager target and includes only the forward function',()=>{
  assert.equal(sha(prior.bytes),'d09ce222863d24d74db49c889eafd41bd6c2fdada338414fed4a31fd93e6b7f7');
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
    async rollback(){log.push('rollback');rows.splice(before.length);if(fault==='lost')throw Error('rollback unknown');},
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
