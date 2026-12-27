// Offline inspection only. The 437 -> 438 plan remains a separate operation.
// Do not feed the raw follow-on files to a single transaction or run them in sequence.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstatSync,readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {validateBackupLedgerDeclarationV2} from './backup-ledger-binding-v2.mjs';
import {readCurrent437TetonPlan,witnessedPins} from './current437-teton-forward-source.mjs';
import {splitSchemaStatements} from './isolated-event-owner-schema.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
// Review 152, evidence/step-map.tsv, SHA256 65a6aa02b888ee017b62b565cc5d71f48321d1918c30bb40d2005a4c6567461a.
// Order is significant. Each tuple gives the path, exact raw digest and outer transaction flag.
const approved = [
  ["proposals/accepted-seven-on-call-lunch.review.sql","270fa04431655b69005513774d04063a02df28e16fd402eea08b57447fd35a9b",true],
  ["supabase/migrations/20261215193500_manual_manager_reminder_read.sql","4d929dd3a696fd3262aaa9e734f1e83b0dbda8d7b1a7a68206ae975721dfbb1c",false],
  ["supabase/migrations/20261216043848_approved_manual_dated_staffing.sql","eb9cb7da66050a7dd5299f3464d4967c8ebd9853f84bc63c38566b093feaaef8",true],
  ["supabase/migrations/20261216052624_compose_pending_dated_staffing.sql","cfe90d221d3304fc3d9f93a2ef247be3a018aad007b968e89d58ffec09c185a4",true],
  ["proposals/prepared-preview-reader.review.sql","b1124d4bbb5865e1e28e99819b6bab1ded43cd7f5a618636309af98afc978596",true],
  ["proposals/employee-absence-reader.review.sql","ba796db44754cb7bc74aa5cbaa3c9a533fe61ee4be14d80be1c3e2f25d1a51c7",true],
  ["proposals/native-dated-lunch.review.sql","af1fca430e639578252032f63a8e04c6a19e8598b9f450a5a4d9a01f0ef8f1df",true],
  ["proposals/manual-original-outcome.review.sql","5723581864c687d3135e4814de306eccc5424755a378e8ef3e589075d6516850",true],
  ["proposals/retained-herpetarium-lunch.review.sql","d23ffd777c09f13af961327fd9b3631e8b7985348c1efc7c62082de4364de4b6",true],
  ["proposals/dated-lunch-notification-single-read.review.sql","a42537b7c19a668b3c6d08c5797a57646fd573a27e918a1e64a91a2c8872b5b9",true],
  ["proposals/dated-lunch-proof-continuity.review.sql","244be633cf3f913fd72f7042fc32a5530882627261a09e34a29ebc282cac0ae7",true],
  ["proposals/retained-lunch-origin-comparisons.review.sql","b0c82e0cf7ec1f81da4214d5ff0492888af2e11456808437d4a7b87737a711f1",true],
  ["proposals/dated-lunch-validation-plan.review.sql","24c7d9013475970bdd86092d585048ea0849033817bb9bcdd8aec7fa1cc140eb",true],
  ["proposals/dated-lunch-midpoint.review.sql","98dbcaf9a097565bdfd231b47317306a7533c11a4f98e29d9373159c92ff873c",true],
  ["proposals/dated-herpetarium-relief.review.sql","457aed0c2536a56b76c0859852ea3976b5f327c3efa9a18cf2dac22feb0064da",true],
  ["supabase/migrations/20261216173500_manual_reminders_dated_teton_handoff.sql","37c221173b26304f91489b5278fa357caf0f026f59e52dd8456208b5743f52cf",false],
  ["supabase/migrations/20261216175500_manual_reminder_service_date.sql","e2a67393246c5ed2d2f828281683e892772fbfc41c24466f80bceb03d4fda13d",false],
  ["proposals/guard-third-absence-coverall.sql","e24080f85aeb8e1455b5ba965336129fa1c92b45d03133aa739a3cad51e38733",true],
  ["proposals/accepted-absence-alerts.sql","ae16a4473ee05159f7bb4b7bafffd6780d0df2aad3882173ba7176ffc6eebd98",true],
  ["proposals/retire-schedule-0945.sql","80df263734a8de9250654e5b6c0e6f08220ee45c2d796b1fd0a46beecb324760",true],
  ["proposals/dated-lunch-retain-approved-hour.review.sql","c25d57217d173d654a0c37e49e976f410de7584f21f9a156430947ddb792d9f9",true],
  ["proposals/absence-alert-standing-baseline.review.sql","ee3dbc83b48fb62081a456f2f23fb90e78e954996a8a9666253385da4d902b83",true],
  ["proposals/prior-accepted-route.review.sql","7d89a2663047196251376c806f9c0aa0e6d6739a399e2a399c8444b39b551bbb",true],
  ["proposals/native-manual-current-roster.review.sql","b4b8e98532776787c2a7b06db077584ea26c0e32c1f21e63db95d52928d1191e",true],
];
const read = file => {
  const path = new URL('../'+file,import.meta.url);
  const st = lstatSync(path);
  const limit=file.startsWith('release/installed-source/')?16*1024*1024:2_000_000;
  assert.ok(st.isFile() && st.nlink===1 && st.size>0 && st.size<=limit,file);
  return readFileSync(path);
};
const kind = s => {
  const t=s.tokens[0];
  assert.ok(t.kind==='identifier' && !t.quoted,'Unexpected top-level statement');
  return t.value;
};
const commands = sql => {
  const {statements,psqlGuards}=splitSchemaStatements(sql);
  assert.equal(psqlGuards,0,'Unexpected psql directive');
  assert.ok(statements.length,'Empty step');
  return statements;
};

// This analyzes reviewed bytes only. It is not a general SQL rewriter.
// Never remove a COMMIT inside a table declaration, comment, string or function.
export function inspectStep(bytes,wrapped) {
  const sql=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  assert.ok(Buffer.from(sql).equals(bytes),'Source byte mismatch');
  const all=commands(sql);
  if(wrapped){
    assert.ok(all.length>2 && kind(all[0])==='begin' && kind(all.at(-1))==='commit','Wrong outer transaction');
    assert.ok([all[0],all.at(-1)].every(s=>s.tokens.length===2),'Nonstandard transaction boundary');
  }
  const body=wrapped?all.slice(1,-1):all;
  const start=wrapped?all[0].end:0,end=wrapped?all.at(-1).tokens[0].start:sql.length;
  const inside=sql.slice(start,end);
  const parts=commands(inside);
  assert.equal(parts.length,body.length,'Statement count changed');
  const settings=[],locks=[],temporary=[];
  for(const [i,s] of parts.entries()){
    const t=s.tokens,verb=kind(s);
    const fragment=inside.slice(t[0].start,s.end);
    assert.equal(fragment,sql.slice(body[i].tokens[0].start,body[i].end),'Statement changed');
    assert.ok(['select','lock','create','alter','revoke','set','do'].includes(verb),'Unexpected top-level command '+verb);
    if(verb==='set'){
      assert.equal(t[1].value,'local','Session setting outside the reviewed scope');
      const key=t[2].value;
      assert.ok(['lock_timeout','statement_timeout','search_path'].includes(key),'Unrecognized local setting');
      settings.push({name:key,statement:i+1,value:t.slice(4,-1).map(v=>v.value).join('')});
    }
    if(verb==='lock'){
      assert.deepEqual(t.map(k=>k.value),['lock','table','public','.','custodial_release_authority_restore_inventory',
        'in','access','exclusive','mode',';'],'Unexpected inventory lock');
      locks.push({statement:i+1,kind:'table'});
    }
    if(verb==='select'&&t.some(k=>k.value.startsWith('pg_advisory'))){
      assert.equal(t[5]?.kind,'literal','Expected a literal advisory key');
      assert.deepEqual(t.map(k=>k.value),['select','pg_advisory_xact_lock','(','hashtextextended','(',
        'memphis-static-weekly-authority',',','0',')',')',';'],'Unexpected advisory lock');
      locks.push({statement:i+1,kind:'transaction advisory'});
    }
    if(verb==='create'&&['temp','temporary'].includes(t[1].value)){
      assert.equal(t[2].value,'table');
      assert.ok(t.some((u,n)=>u.value==='on'&&t[n+1]?.value==='commit'&&t[n+2]?.value==='drop'),'Temporary table lifetime differs');
      temporary.push(t[3].value);
    }
  }
  return {statementCount:parts.length,bodySha256:sha(inside),settings,locks,temporary};
}

function reviewInputs(readFile,lifetime) {
  const plan=readCurrent437TetonPlan();
  assert.equal(plan.expected_target_ledger_count,438);
  assert.equal(plan.expected_target_ledger_head,'20261214131300');
  assert.equal(plan.plan_sha256,'9ba55eb48f4b05100977cc78f5ddc0cd682d6103e63ead9df6b180cac4b246a6');
  assert.equal(plan.pending.length,1);
  const orderedSourceSha256=sha(JSON.stringify(approved));
  assert.equal(orderedSourceSha256,'e617d327f1e9f73e3507b3e274f0757482eafbea9e047ab4be40d5159020fcda',
    'Follow-on source order differs from the reviewed sequence');
  const steps=approved.map(([file,hash,wrapped],n)=>{
    const bytes=readFile(file);
    assert.equal(sha(bytes),hash,'Reviewed bytes required at step '+(n+1)+' '+file);
    const checked=inspectStep(bytes,wrapped);
    if(lifetime){
      const text=bytes.toString('utf8').toLowerCase();
      for(const name of lifetime)assert.ok(!text.includes(name),'Temporary name reused across steps');
      for(const name of checked.temporary){
        assert.ok(!lifetime.has(name),'Duplicate temporary name');
        lifetime.add(name);
      }
    }
    return {step:n+1,file,sha256:hash,wrapped,...checked};
  });
  const distinct=new Set(steps.map(v=>v.file));
  assert.equal(steps.length,24);
  assert.equal(distinct.size,24);
  assert.equal(steps.filter(s=>s.wrapped).length,21);
  const span=new Map(),inherited=[];
  for(const s of steps){
    const keys=new Set(s.settings.map(x=>x.name));
    for(const [key,prior] of span)if(!keys.has(key))inherited.push({step:s.step,setting:key,fromStep:prior});
    for(const key of keys)span.set(key,s.step);
  }
  const missing=steps.filter(s=>!plan.pending.some(item=>item.sha256===s.sha256)).map(s=>s.step);
  return {
    foundation:{plan:plan.plan_sha256,source:plan.pending[0].file,target:plan.expected_target_ledger_head},
    orderedSourceSha256,steps,
    excludedFromFoundation:missing,settingsInheritedIfFlattened:inherited,
    // Identifying the source cannot authorize an apply or certify rollback.
    sourceCoverage:missing.length?'FOUNDATION_ONLY':'ALL_INPUTS_SELECTED',sqlExecuted:false
  };
}
export function reviewSchedulerSources(readFile=read) {
  return reviewInputs(readFile);
}

function releaseNames(folder) {
  const root=new URL('../release/',import.meta.url);
  const dir=new URL(folder+'/',root);
  assert.ok(lstatSync(root).isDirectory()&&lstatSync(dir).isDirectory(),'Expected a regular release directory');
  return readdirSync(dir,{withFileTypes:true}).map(entry=>{
    assert.ok(entry.isFile(),'Expected a regular release file in '+folder);
    return entry.name;
  });
}

// The 437 record has eight final changes. Six originals remain in the review
// folder and two in the inspections folder. They are historical comparisons
// only. The sole next reviewed file is the separately selected foundation.
function checkReleaseCopies(bindings,pins,readInput,listReleaseNames) {
  const earlier=bindings.slice(-8);
  assert.equal(sha(JSON.stringify(earlier.map(b=>[b.source_file,b.ledger_version,b.sql_sha256]))),
    pins.predecessor_plan_sha256,'Earlier release order changed');
  const inspections=new Set(['20261129170000','20261129170100']);
  const pending=earlier.filter(b=>!inspections.has(b.ledger_version));
  const rollback=earlier.filter(b=>inspections.has(b.ledger_version));
  assert.equal(rollback.length,2);
  const [foundation]=readCurrent437TetonPlan().pending;
  const expected=[
    ['installed-source',bindings.map(b=>b.source_file)],
    ['pending-reviewed-sql',[...pending.map(b=>b.source_file),foundation.file]],
    ['inspections-rollback-sql',rollback.map(b=>b.source_file)],
  ];
  for(const [folder,files] of expected){
    // Only installed-source also contains non-SQL historical review evidence.
    const names=listReleaseNames(folder).filter(name=>folder!=='installed-source'||
      !/^[a-zA-Z0-9_-]+(?:\.json|\.mjs\.source)$/.test(name));
    assert.deepEqual(names.sort(),files.sort(),'Unexpected release SQL inventory in '+folder);
  }
  for(const row of earlier){
    const folder=inspections.has(row.ledger_version)?'inspections-rollback-sql':'pending-reviewed-sql';
    const copy=readInput('release/'+folder+'/'+row.source_file);
    assert.equal(sha(copy),row.sql_sha256,'Earlier review copy differs for '+row.ledger_version);
  }
}

// Check the actual installed-source contract. The older fresh-install replay
// manifest is not the predecessor of the forward upgrade.
function checkPredecessor(readInput,listReleaseNames) {
  const pins=witnessedPins();
  const d=JSON.parse(readInput('release/production-backup-source-extension-v2.ledger437.active.json'));
  validateBackupLedgerDeclarationV2(d);
  assert.equal(d.activation_status,'active');
  assert.equal(d.observed_ledger_count,437);
  assert.equal(d.observed_ledger_head,'20261130160100');
  assert.equal(d.ledger_sha256,pins.ledger_tuple_sha256);
  assert.equal(d.source_bindings_sha256,pins.source_bindings_sha256);
  assert.equal(d.observed_catalog_fingerprint,pins.catalog_fingerprint);
  assert.equal(d.project_ref,pins.project_ref);
  assert.deepEqual(d.deployed_release,pins.deployed_release);
  checkReleaseCopies(d.source_bindings,pins,readInput,listReleaseNames);
  const covered=new Set();
  for(const source of d.source_bindings){
    const bytes=readInput('release/installed-source/'+source.source_file);
    assert.equal(sha(bytes),source.sql_sha256,'Retained source mismatch for '+source.ledger_version);
    covered.add(source.ledger_version);
  }
  return {head:d.observed_ledger_head,count:d.observed_ledger_count,ledgerSha256:d.ledger_sha256,
    bindingSha256:d.source_bindings_sha256,retainedFiles:d.source_bindings.length,
    retainedVersions:covered.size,historyOnly:d.ledger.length-covered.size};
}

function migrationNames() {
  const directory = new URL('../supabase/migrations', import.meta.url);
  assert.ok(lstatSync(directory).isDirectory(), 'Expected the migration directory');
  return readdirSync(directory, {withFileTypes:true}).map(entry => {
    assert.ok(entry.isFile(), 'Expected a regular migration file: '+entry.name);
    return entry.name;
  });
}
function checkNumberedInputs(predecessor,review,names) {
  const files=[...names].sort();
  for(const n of files)assert.match(n,/^\d{14}_[a-zA-Z0-9_]+\.sql$/,'Invalid migration name');
  const versions=files.map(n=>n.slice(0,14));
  assert.equal(new Set(versions).size,versions.length,'Duplicate migration version');
  // The 319 local historical filenames are not evidence of 437 installations.
  // Freeze their identities separately to catch additions dated before the head.
  const historical=files.filter(n=>n.slice(0,14)<=predecessor.head);
  assert.equal(sha(JSON.stringify(historical)),'def864f867275b580cd877fc16de43a853aee12b5fa51efffc9c4ccadbb4c94b',
    'Historical migration filenames changed');
  const expected=[review.foundation.source,...review.steps.filter(s=>s.file.startsWith('supabase/migrations/'))
    .map(s=>s.file.slice('supabase/migrations/'.length))];
  assert.deepEqual(files.filter(n=>n.slice(0,14)>predecessor.head),expected,
    'Unexpected numbered inputs after the recorded 437 predecessor');
}

// Data only. Each unit references the unaltered source and its exact inner
// bytes. No intermediate commit or savepoint can release the outer resources.
// Restore the values at entry, never guesses about the caller's defaults.
export function reviewSchedulerSequence({readInput=read,listNames=migrationNames,listReleaseNames=releaseNames}={}) {
  const predecessor=checkPredecessor(readInput,listReleaseNames);
  const lifetime=new Set();
  const review=reviewInputs(readInput,lifetime);
  const tableSteps=review.steps.filter(s=>s.locks.some(l=>l.kind==='table')).map(s=>s.step);
  const authoritySteps=review.steps.filter(s=>s.locks.some(l=>l.kind==='transaction advisory')).map(s=>s.step);
  assert.deepEqual(tableSteps,[1]);
  assert.deepEqual(authoritySteps,[16,17,19,20,22]);
  checkNumberedInputs(predecessor,review,listNames());
  const sequence=review.steps.map(s=>{
    const numbered=s.file.match(/^supabase\/migrations\/(\d{14})_/);
    const save=[...new Set(s.settings.map(v=>v.name))];
    return {step:s.step,source:s.file,rawSha256:s.sha256,version:numbered?.[1]??null,
      saveLocal:save,bodySha256:s.bodySha256,statementCount:s.statementCount,
      restoreLocal:[...save].reverse()};
  });
  const unresolved=sequence.filter(s=>s.version===null).map(s=>s.step);
  const boundary={predecessor,foundation:review.foundation,orderedSourceSha256:review.orderedSourceSha256,
    // The authority must already be held on entry, before the first table lock.
    requiredPriorAuthority:'memphis-static-weekly-authority',tableSteps,authoritySteps,
    sequence,temporaryUntilTransactionEnd:[...lifetime]};
  return {...boundary,sequenceSha256:sha(JSON.stringify(boundary)),unversionedSteps:unresolved,
    sourceCoverage:review.sourceCoverage,sqlExecuted:false,executionAuthorized:false};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  assert.ok(process.argv.length===2 || (process.argv.length===3 && process.argv[2]==='--sequence'),
    'Expected no option or --sequence');
  const result=process.argv[2]==='--sequence'?reviewSchedulerSequence():reviewSchedulerSources();
  console.log(JSON.stringify(result,null,2));
  if(result.sourceCoverage!=='ALL_INPUTS_SELECTED' || result.executionAuthorized===false)process.exitCode=2;
}
