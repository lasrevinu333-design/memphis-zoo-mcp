// Offline review only. No connection, activation, migration output or commit.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,lstatSync,openSync,readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {ledgerMetadataDigest,sourceBindingsDigest} from './backup-ledger-binding-v2.mjs';
import {projectRegularWeekTarget} from './regular-week-plan.mjs';
import {splitSchemaStatements} from './isolated-event-owner-schema.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const allocation='80267bc3c696862ed4fed10e36a9d17e5d0e641e1c926757f38497882d7a2515';
const url=path=>new URL('../'+path,import.meta.url);
const unitName='viewer_cleaning_counts';
const sourceList=['viewer-cleaning-counts-inverse.review.sql','viewer-cleaning-counts.review.sql'];

function read(file,expected){
  const fd=openSync(url(file),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const info=fstatSync(fd);
    assert.ok(info.isFile()&&info.nlink===1&&info.size>0&&info.size<64*1024,'Invalid Viewer review file');
    const bytes=readFileSync(fd);
    assert.equal(bytes.length,info.size);
    assert.equal(sha(bytes),expected,'Viewer review input changed: '+file);
    const source=bytes.toString('utf8');
    assert.equal(sha(source),expected);
    return source;
  }finally{closeSync(fd);}
}
function members(dir){
  assert.ok(lstatSync(url(dir)).isDirectory(),'Expected checkout directory');
  return readdirSync(url(dir));
}
function reviewedSql(entry){
  const sql=read(entry.source,entry.sha256);
  const {statements,psqlGuards}=splitSchemaStatements(sql);
  assert.equal(psqlGuards,0);
  const tokens=statements.map(s=>s.tokens.map(t=>t.value));
  assert.equal(tokens.length,5);
  assert.deepEqual(tokens[0],['begin',';']);
  assert.deepEqual(tokens[1],['set','local','lock_timeout','=','3s',';']);
  assert.deepEqual(tokens[2],['set','local','statement_timeout','=','15s',';']);
  assert.equal(tokens[3].length,3);
  assert.equal(tokens[3][0],'do');
  assert.equal(tokens[3][2],';');
  assert.deepEqual(tokens[4],['commit',';']);
  const body=sql.slice(statements[0].end,statements[4].tokens[0].start);
  const parsed=splitSchemaStatements(body);
  assert.equal(parsed.psqlGuards,0);
  assert.deepEqual(parsed.statements.map(s=>s.tokens.map(t=>t.value)),tokens.slice(1,4));
  return {sql,body,bodySha256:sha(body),statementCount:parsed.statements.length};
}

// The inverse is verified as a recovery input only. Its SQL never enters the
// pending list, the projected ledger, or a source binding for an installed file.
export function prepareViewerPlan(){
  assert.equal(arguments.length,0);
  const meta=JSON.parse(read('release/viewer-prospective-version.json',allocation));
  assert.equal(meta.schema,'custodial.viewer.prospective-version.v1');
  assert.equal(meta.scope,'separate_ordered_candidate_only');
  assert.equal(meta.executionAuthorized,false);
  assert.deepEqual(members('proposals').filter(n=>/^viewer[-_]/i.test(n)).sort(),sourceList,
    'Unexpected Viewer proposal family');
  const {createdUtc,version,forward,recoveryOnly}=meta;
  assert.deepEqual([recoveryOnly.source,forward.source],sourceList.map(n=>'proposals/'+n));
  const content=reviewedSql(forward);
  reviewedSql(recoveryOnly);
  assert.equal(createdUtc,new Date(createdUtc).toISOString());
  assert.equal(version,createdUtc.replace(/\D/g,'').slice(0,14));
  const {bytes,rows,bindings}=projectRegularWeekTarget();
  assert.equal(sha(bytes),meta.predecessorSha256,'The reviewed Manager plan changed');
  const prior=JSON.parse(bytes);
  assert.equal(prior.executionAuthorized,false);
  assert.equal(prior.production_mutation_authorized,false);
  assert.equal(prior.pending.length,20);
  assert.equal(rows.length,482);
  assert.equal(prior.expected_target_ledger_count,rows.length);
  assert.equal(prior.expected_target_ledger_head,rows.at(-1).version);
  assert.equal(prior.expected_target_ledger_sha256,ledgerMetadataDigest(rows));
  assert.equal(prior.expected_target_bindings_sha256,sourceBindingsDigest(bindings));
  assert.ok(version>rows.at(-1).version);
  assert.ok(!rows.some(r=>r.version===version||r.name===unitName));
  for(const path of ['supabase/migrations','release/installed-source','release/pending-reviewed-sql']){
    for(const name of members(path)){
      const base=name.toLowerCase();
      assert.ok(!base.startsWith(version+'_')&&!/^\d{14}_viewer[-_]cleaning[-_]counts(?:[._-]|$)/.test(base),
        'Viewer version or name already reserved');
    }
  }
  const file=version+'_'+unitName+'.sql';
  const settings={lock_timeout:'3s',statement_timeout:'15s'};
  const restore=Object.keys(settings).map(key=>({key,sql:"select pg_catalog.set_config('"+key+"', $1, true)"}));
  const pending=[{step:1,version,createdUtc,file,...forward,...content,settings,restore}];
  rows.push({version,name:unitName,statement_sha256:[forward.sha256]});
  bindings.push({ledger_version:version,ledger_name:unitName,statement_index:0,
    source_location:'retained_installed',source_file:file,sql_sha256:forward.sha256});
  const plan={schema:'custodial.viewer.prospective-plan.v1',status:'PROPOSED_ONLY',
    executionAuthorized:false,production_mutation_authorized:false,
    predecessorSha256:meta.predecessorSha256,allocationSha256:allocation,
    source_ledger_count:prior.expected_target_ledger_count,source_ledger_head:prior.expected_target_ledger_head,
    source_ledger_sha256:prior.expected_target_ledger_sha256,source_bindings_sha256:prior.expected_target_bindings_sha256,
    expected_target_ledger_count:rows.length,expected_target_ledger_head:version,
    expected_target_ledger_sha256:ledgerMetadataDigest(rows),expected_target_bindings_sha256:sourceBindingsDigest(bindings),
    recovery:{...recoveryOnly,selected:false,recoveryQualified:false},transaction:prior.transaction,pending};
  return Buffer.from(JSON.stringify(plan)+'\n');
}
export function readViewerPlan(bytes){
  assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<64*1024,'Invalid Viewer plan');
  const expected=prepareViewerPlan();
  assert.ok(expected.equals(bytes),'Viewer plan mismatch');
  return JSON.parse(expected);
}
export function compareViewerLedger(bytes,rows,bindings){
  assert.ok(Array.isArray(rows)&&[482,483].includes(rows.length)&&Array.isArray(bindings),'Unexpected Viewer ledger');
  const plan=readViewerPlan(bytes);
  const prefix=rows.length===plan.source_ledger_count?'source':'expected_target';
  assert.equal(ledgerMetadataDigest(rows),plan[prefix+'_ledger_sha256'],'Viewer ledger mismatch');
  assert.equal(sourceBindingsDigest(bindings),plan[prefix+'_bindings_sha256'],'Viewer source mismatch');
  return {match:prefix==='source'?'MANAGER_METADATA':'TARGET_METADATA',executionAuthorized:false};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  assert.equal(process.argv.length,2,'Review takes no arguments');
  const bytes=prepareViewerPlan();
  const {pending,transaction,...summary}=JSON.parse(bytes);
  console.log(JSON.stringify({...summary,planSha256:sha(bytes),steps:pending.map(({source,version,sha256,statementCount})=>
    ({source,version,sha256,statementCount}))},null,2));
}
