import {requireReaderInput} from './fixtures/reader-inputs.mjs';
import {reviewedFixedWeekPredecessor,restoreUnifiedBackupWorkflow,beforeRecoveryFoundationRoute,recoveryFoundationSha,beforeFoundationTemp,foundationTempSha} from './fixtures/unified-backup-ci-source-successor.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {retainedFoundationWorkflow,priorFoundationWorkflowSha,splitFoundationWorkflow,restoreSplitFoundationWorkflow} from './foundation-ci-split-layout.mjs';
const name='foundation-security-gate.yml';
const live=readFileSync(new URL('../.github/workflows/'+name,import.meta.url),'utf8');
const packageBytes=readFileSync(new URL('../package.json',import.meta.url));
const layout=reviewedFixedWeekPredecessor(live,name,packageBytes);
const digest=value=>createHash('sha256').update(value).digest('hex');
assert.equal(digest(layout),foundationTempSha);
const prior=retainedFoundationWorkflow(),actual=restoreUnifiedBackupWorkflow(layout,name);
assert.equal(restoreUnifiedBackupWorkflow(live,name),actual);
test('reject old live inputs, crossed packages and unrelated edits before any historical projection',()=>{
 const oldPackage=requireReaderInput('package.json',packageBytes).toString().replaceAll('schedule-fixed-week-route','restroom-rebalance-route');
 assert.ok(layout.includes(digest(oldPackage)+'  package.json'));
 for(const [source,pkg] of [[layout,packageBytes],[live,oldPackage],[layout,oldPackage],
    [live,packageBytes.toString().replace('schedule-fixed-week-route','schedule-Fixed-week-route')],
    [live.replace('needs: validate','needs: disabled'),packageBytes],
    [live.replace('export TMPDIR=','export TMPXXX='),packageBytes],
    [live.replace(digest(packageBytes),'0'.repeat(64)),packageBytes]]){
   assert.throws(()=>reviewedFixedWeekPredecessor(source,name,pkg),/Exact current fixed-week/);
 }
 assert.throws(()=>reviewedFixedWeekPredecessor(live,'custodial-production-repair.yml',packageBytes));
});
function jobs(source){
 const body=source.slice(source.indexOf('jobs:\n')+'jobs:\n'.length),heads=[...body.matchAll(/^  ([a-z_]+):\n/gm)];
 return Object.fromEntries(heads.map((m,i)=>[m[1],body.slice(m.index,heads[i+1]?.index??body.length)]));
}
function script(source,label){
 const header='      - name: '+label+'\n        run: |\n',at=source.indexOf(header);assert.ok(at>=0);
 const start=at+header.length,end=source.indexOf('\n      - ',start);return source.slice(start,end<0?source.length:end)+'\n';
}
test('live Foundation gives only the remaining SQL suite 90 minutes, preserving every other byte',()=>{
 const source=live.toString(), sections=jobs(source);
 assert.deepEqual(Object.keys(sections),['validate','remaining_contracts']);
 const section=sections.remaining_contracts;
 assert.match(sections.validate,/^    timeout-minutes: 60$/m);
 assert.match(section,/^    timeout-minutes: 90$/m);
 assert.equal(section.match(/^    timeout-minutes:/gm).length,1);
 const previous=source.replace(/^    timeout-minutes: 90$/m,'    timeout-minutes: 60');
 assert.equal(digest(previous),'fa4564549fcbef9bab9c414b0d6f19638de80835fcf47ab0403c8fa94b5b69e8');
 for(const change of ['60','89','91','120']){
  const altered=source.replace('timeout-minutes: 90','timeout-minutes: '+change);
  assert.throws(()=>reviewedFixedWeekPredecessor(altered,name,packageBytes),/Exact current fixed-week/);
 }
});
const calls=source=>source.split('\n').map(x=>x.trim()).filter(x=>/^(?:npm run|node |python3 |TMPDIR=)/.test(x));
test('complete exact previous workflow is recoverable from the reviewed two-job layout',()=>{
 assert.equal(createHash('sha256').update(prior).digest('hex'),priorFoundationWorkflowSha);
 assert.equal(splitFoundationWorkflow(prior),actual);assert.equal(restoreSplitFoundationWorkflow(actual,'foundation-security-gate.yml'),prior);
 for(const changed of [prior+'\n',prior.replace('timeout-minutes: 60','timeout-minutes: 120')])assert.throws(()=>splitFoundationWorkflow(changed));
});
test('both historical jobs preserve the original runner route,60-minute budget and read-only repository permissions',()=>{
 const old=jobs(prior),next=jobs(actual);assert.deepEqual(Object.keys(next),['validate','remaining_contracts']);
 const routing=old.validate.split('\n').find(l=>l.startsWith('    runs-on:'));
 for(const block of Object.values(next)){assert.ok(block.split('\n').includes(routing));assert.match(block,/^    timeout-minutes: 60$/m);}
 assert.match(next.remaining_contracts,/^    needs: validate$/m);assert.match(actual,/^permissions:\n  contents: read\n/m);
 assert.doesNotMatch(actual,/id-token: write|contents: write|workflow_dispatch/);
});
test('every original test invocation appears once in the same execution order across the phase boundary',()=>{
 const next=jobs(actual),old=script(prior,'Authentication and integration contracts');
 const first=script(next.validate,'Authentication and integration contracts'),rest=script(next.remaining_contracts,'Retained scheduler SQL and release closure contracts');
 assert.deepEqual([...calls(first),...calls(rest)],calls(old));
 const start=old.indexOf('          # This starts only disposable worker-owned PostgreSQL containers and\n');assert.ok(start>0);
 assert.equal(first,old.slice(0,start));
 assert.ok(rest.endsWith(old.slice(start)));
 assert.equal((rest.match(/run-sealed-legacy-scheduler-database-tests.mjs/g)||[]).length,2);
 assert.equal((rest.match(/run-retained-release-provenance-tests.mjs/g)||[]).length,1);
});
test('remaining phase keeps the secondary-disk refusal and receives a distinct owned namespace',()=>{
 const next=jobs(actual),first=script(next.validate,'Authentication and integration contracts'),rest=script(next.remaining_contracts,'Retained scheduler SQL and release closure contracts');
 for(const body of [first,rest]){
  assert.ok(body.includes('test ! -e "$ci_sql_parent"'));assert.ok(body.includes('Foundation database qualification requires an existing secondary disk.'));
  assert.ok(body.includes('sudo install -d -m 0700 -o "$(id -u)" -g "$(id -g)" "$ci_sql_parent"'));
 }
 assert.match(rest,/ci_sql_parent="\/mnt\/custodial-sql-\$\{GITHUB_RUN_ID\}-\$\{GITHUB_RUN_ATTEMPT\}-remaining"/);
 assert.ok(!first.includes('GITHUB_RUN_ATTEMPT}-remaining'));
});
test('both jobs retain the exact dependency and selected-image provisioning steps',()=>{
 const next=jobs(actual),provision=prior.slice(prior.indexOf('      - name: Provision exact selected fresh PostgreSQL image\n'),prior.indexOf('      - name: Authentication and integration contracts\n'));
 for(const block of Object.values(next)){
  assert.ok(block.includes(provision));assert.ok(block.includes('node-version: \'22.23.4\''));
  assert.ok(block.includes('run: npm ci --ignore-scripts'));assert.ok(block.includes('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1'));
  assert.ok(block.includes('run: node scripts/foundation-ci-split-layout-tests.mjs'));
 }
 assert.match(next.remaining_contracts,/name: ci-fresh-only-failure-evidence-\$\{\{ github.run_id \}\}-remaining/);
});
test('changed job dependencies, missing checks or altered budgets cannot masquerade as the reviewed source view',()=>{
 for(const changed of [actual.replace('needs: validate','needs: missing'),actual.replace('remaining_contracts:\n    needs: validate','remaining_contracts:\n    needs: validate\n    if: false'),
  actual.replace('          npm run --silent test:isolated-restore-lease-shim\n',''),actual.replace('timeout-minutes: 60','timeout-minutes: 120')]){
  assert.notEqual(changed,actual);assert.equal(restoreSplitFoundationWorkflow(changed,'foundation-security-gate.yml'),changed);
 }
 assert.equal(restoreSplitFoundationWorkflow(actual,'unrelated.yml'),actual);
});

test('recovery branch checks run only on the approved push path and require a second disk in each job',()=>{
 const text=beforeFoundationTemp(layout,name);
 assert.equal(createHash('sha256').update(text).digest('hex'),recoveryFoundationSha);
 const earlier=beforeRecoveryFoundationRoute(text,name);
 assert.notEqual(earlier,text);
 const next=jobs(text),base=jobs(earlier);
 assert.deepEqual(Object.keys(next),['validate','remaining_contracts']);
 for(const [key,block] of Object.entries(next)){
   const lines=block.split('\n').filter(x=>x.startsWith('    runs-on: '));
   assert.equal(lines.length,1);
   assert.ok(lines[0].includes("github.event_name == 'push' && github.actor == 'lasrevinu333-design'"));
   assert.ok(lines[0].includes("github.repository == 'lasrevinu333-design/memphis-zoo-mcp' && github.repository_id == '1211694350' && github.actor_id == '274282025' && github.triggering_actor == github.actor && github.run_attempt == '1' && github.ref == 'refs/heads/codex/custodial-429-rehearsal-preparation'"));
   assert.match(lines[0],/&& 'custodial-foundation-isolated' \|\| 'ubuntu-24\.04'/);
   assert.equal(block.replace(lines[0],base[key].split('\n').find(x=>x.startsWith('    runs-on: '))),base[key]);
   assert.match(block,/Foundation database qualification requires an existing secondary disk/);
 }
 assert.equal(beforeRecoveryFoundationRoute(text,'other.yml'),text);
 for(const part of ['github.repository_id','github.triggering_actor','github.actor_id','needs: validate','timeout-minutes: 60','github.run_attempt','contents: read','ubuntu-24.04']){
   const altered=text.replace(part,'changed');
   assert.notEqual(altered,text);
   assert.equal(beforeRecoveryFoundationRoute(altered,name),altered);
 }
});

test('both CI phases place implicit source fixtures under the checked private secondary volume',()=>{
 const text=layout;
 assert.equal(createHash('sha256').update(text).digest('hex'),foundationTempSha);
 const old=beforeFoundationTemp(text,name);
 assert.equal(createHash('sha256').update(old).digest('hex'),recoveryFoundationSha);
 assert.equal(beforeRecoveryFoundationRoute(text,name),beforeRecoveryFoundationRoute(old,name));
 const priorJobs=jobs(old);
 for(const [key,block] of Object.entries(jobs(text))){
   const lines=block.split('\n');
   const start=lines.findIndex(s=>s.includes('sudo install -d -m 0700'));
   const step=lines.indexOf('          export TMPDIR="$ci_sql_parent"');
   assert.ok(start>0 && step===start+4);
   assert.equal(lines.filter(s=>s.includes('export TMPDIR=')).length,1);
   assert.ok(lines[step-2].includes('realpath -e "$ci_sql_parent"'));
   assert.ok(lines[step-1].includes('$(stat -c %d /mnt):$(id -u):700'));
   assert.ok(block.indexOf('existing secondary disk')<block.indexOf('sudo install'));
   assert.ok(block.indexOf('export TMPDIR=')<block.indexOf(key==='validate'?'npm run --silent test:ci-workflows':'TMPDIR="$ci_sql_parent" node'));
   lines.splice(start+1,4);
   assert.equal(lines.join('\n'),priorJobs[key]);
 }
 for(const value of ['export TMPDIR=','realpath -e','$(id -u):700','test ! -e "$ci_sql_parent"','needs: validate']){
   const mutated=text.replace(value,'changed');
   assert.notEqual(mutated,text);
   assert.equal(beforeFoundationTemp(mutated,name),mutated);
   assert.equal(beforeRecoveryFoundationRoute(mutated,name),mutated);
 }
 assert.equal(beforeFoundationTemp(text,'other.yml'),text);
});

test('recorder readiness and cleanup regression runs in a separate process', async () => {
  const {spawnSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  const script=fileURLToPath(new URL('./recorder-startup-tests.mjs',import.meta.url));
  // This child reports its own TAP counts. An outer node --test runs
  // with a private binary reporter that the standalone child cannot use.
  const env={...process.env};
  delete env.NODE_TEST_CONTEXT;
  const result=spawnSync(process.execPath,[script],{env,encoding:'utf8',timeout:15000});
  assert.ifError(result.error);
  assert.equal(result.status,0,result.stderr+result.stdout);
  assert.match(result.stdout,/^# pass 2$/m);
});

// Keep the historical Scheduler wall-clock limit intact. Its client uses
// CPUs 0 and 2 while the isolated PostgreSQL workload runs alongside it.
// The host launcher separately checks its own quota and physical placement.
test('the temporary Foundation runner has the reviewed four-core layout',async()=>{
 const {checkLayout}=await import('./foundation-guest-capacity.mjs');
 const valid={online:'0-3',allowed:'0-3',parallelism:4,siblings:['0','1','2','3']};
 assert.doesNotThrow(()=>checkLayout(valid));
 for(const change of [{online:'0-1'},{allowed:'0,2'},{parallelism:2},
   {siblings:['0,1','0,1','2,3','2,3']},{siblings:['0','1','3','2']},{siblings:['0','1','2']}])
  assert.throws(()=>checkLayout({...valid,...change}));
});

if(process.env.GITHUB_ACTIONS==='true'&&process.env.GITHUB_EVENT_NAME==='push'
 &&process.env.GITHUB_REPOSITORY==='lasrevinu333-design/memphis-zoo-mcp'
 &&process.env.GITHUB_REF==='refs/heads/codex/custodial-429-rehearsal-preparation'){
 test('observe the original guest before the expensive integration suites',async()=>{
  assert.equal(process.env.RUNNER_ENVIRONMENT,'self-hosted');
  assert.ok(['validate','remaining_contracts'].includes(process.env.GITHUB_JOB));
  assert.equal(process.env.RUNNER_NAME,'custodial-438-'+process.env.GITHUB_JOB+'-'+process.env.GITHUB_RUN_ID);
  const {measureCapacity}=await import('./foundation-guest-capacity.mjs');
  console.log(JSON.stringify(await measureCapacity()));
 });
}

// A SQL sequence number may stay unchanged across many scheduling calls.
// This diagnostic is independent of the fixture's verdict and never reads
// inputs or results from the operation journal.
test('the archived scheduling failure report identifies the last unambiguous step without opening records',async()=>{
 const {lastSchedulingMarker}=await import('./canonical304-last-operation.mjs');
 const {mkdtempSync,writeFileSync,mkdirSync,symlinkSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const root=mkdtempSync(join(tmpdir(),'canonical304-markers-'));
 const out=join(root,'journal');
 const marker=(n,kind)=>join(out,'SCHEDULING_OPERATION_'+n+'_'+kind+'.json');
 const add=(n,kind)=>writeFileSync(marker(n,kind),'private-not-json',{mode:0o000,flag:'wx'});
 try{
  assert.equal(lastSchedulingMarker(out),null);
  mkdirSync(out);
  assert.equal(lastSchedulingMarker(out),null);
  add(9,'BEFORE');add(9,'ERROR');add(10,'BEFORE');
  add('012','BEFORE');add('1000','BEFORE');add(99,'UNREVIEWED');
  symlinkSync(marker(9,'ERROR'),marker(98,'ERROR'));
  mkdirSync(marker(97,'BEFORE'));
  assert.deepEqual(lastSchedulingMarker(out),{operation:10,marker:'BEFORE'});
  add(10,'RETURNED');
  assert.deepEqual(lastSchedulingMarker(out),{operation:10,marker:'RETURNED'});
  add(11,'ERROR');assert.equal(lastSchedulingMarker(out),null);
  add(11,'BEFORE');
  assert.deepEqual(lastSchedulingMarker(out),{operation:11,marker:'ERROR'});
  add(11,'RETURNED');assert.equal(lastSchedulingMarker(out),null);
  symlinkSync(out,join(root,'alias'));
  add(12,'BEFORE');assert.equal(lastSchedulingMarker(join(root,'alias')),null);
  assert.deepEqual(lastSchedulingMarker(out),{operation:12,marker:'BEFORE'});
 }finally{rmSync(root,{recursive:true});}
});

test('an isolated SQL job needs an uninterrupted guest maintenance window',async()=>{
 const {checkMaintenanceWindow}=await import('./foundation-guest-capacity.mjs');
 const now=Date.UTC(2026,11,27,18,29),limit=7200_000;
 const service={Job:'',ActiveState:'active',SubState:'running',InvocationID:'d'.repeat(32)};
 const maintenance={Job:'',ActiveState:'inactive',SubState:'dead',Result:'success'};
 const timer={Job:'',ActiveState:'active',SubState:'waiting',Persistent:'yes',RandomizedDelayUSec:'0',
  NextElapseUSecRealtime:'Mon 2026-12-28 06:00:00 UTC'};
 const good={docker:service,containerd:{...service,InvocationID:'c'.repeat(32)},
  refresh:maintenance,upgrade:maintenance,refreshTimer:timer,upgradeTimer:timer};
 const original=checkMaintenanceWindow(good,now);
 assert.match(original,/^[a-f0-9]{64}$/);
 assert.equal(checkMaintenanceWindow(structuredClone(good),now+5),original);
 const change=(role,fields)=>({...good,[role]:{...good[role],...fields}});
 for(const role of Object.keys(good)){
  for(const Job of ['1146','894','0',undefined])assert.throws(()=>checkMaintenanceWindow(change(role,{Job}),now));
 }
 for(const role of ['refresh','upgrade']){
  for(const patch of [{ActiveState:'active'},{SubState:'running'},{Result:'exit-code'}])
   assert.throws(()=>checkMaintenanceWindow(change(role,patch),now));
  for(const patch of [{ActiveState:'inactive'},{SubState:'elapsed'},{Persistent:'no'},{RandomizedDelayUSec:'1h'},
    {NextElapseUSecRealtime:undefined},{NextElapseUSecRealtime:'n/a'},
    {NextElapseUSecRealtime:'Sun 2026-12-27 18:46:16 UTC'},
    {NextElapseUSecRealtime:'Mon 2026-12-28 06:00:00 CST'}])
   assert.throws(()=>checkMaintenanceWindow(change(role+'Timer',patch),now));
 }
 assert.throws(()=>checkMaintenanceWindow(good,Date.UTC(2026,11,28,6)-limit));
 assert.equal(checkMaintenanceWindow(good,Date.UTC(2026,11,28,6)-limit-1),original);
 assert.throws(()=>checkMaintenanceWindow(good,Date.UTC(2026,11,28,6)-5_400_000));
 assert.throws(()=>checkMaintenanceWindow(good,NaN));
 for(const role of ['docker','containerd']){
  for(const patch of [{ActiveState:'reloading'},{SubState:'auto-restart'},{InvocationID:''},{InvocationID:'0'.repeat(32)}])
   assert.throws(()=>checkMaintenanceWindow(change(role,patch),now));
  assert.notEqual(checkMaintenanceWindow(change(role,{InvocationID:'1'.repeat(32)}),now),original);
 }
 assert.throws(()=>checkMaintenanceWindow(change('docker',{InvocationID:good.containerd.InvocationID}),now));
});
