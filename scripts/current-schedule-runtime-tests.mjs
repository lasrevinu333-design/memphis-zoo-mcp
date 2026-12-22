import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';
import {createDatedTransitionManagerRouter} from '../src/static-weekly-dated-transition-manager-router.js';
const read=name=>readFileSync(new URL('../src/'+name+'.js',import.meta.url),'utf8');
// A historical launch packet must never be constructed by a live schedule module.
const roster=await import('../src/approved-manual-roster-transition.js');
const coverAll=await import('../src/approved-manual-coverall-workflow.js');
assert.deepEqual([Object.hasOwn(roster,'prepareApprovedManualActivationPackage'),
 Object.hasOwn(coverAll,'prepareApprovedManualCoverAllActivation')],[false,false],
 'Historical launch packet builders belong only in test fixtures');
for(const runtime of ['approved-manual-roster-transition','approved-manual-coverall-workflow']){
 assert.doesNotMatch(read(runtime),/manual-approved-20261030|staffingCount\s*:\s*8\b|scripts\/fixtures/);
}
for(const action of ['projectApprovedManualRosterSnapshot','prepareApprovedManualRosterTransition','prepareApprovedManualCapacityTransition'])
 assert.equal(typeof roster[action],'function',action);
for(const action of ['prepareApprovedManualCoverAllChoice','approvedManualCoverAllWorkerInput','prepareApprovedManualCoverAllInitialOnCurrentTransaction'])
 assert.equal(typeof coverAll[action],'function',action);
// A stale bootstrap option must never restore an alternate schedule.
const stale=createStaticWeeklyControlPlane({
 database:{connect(){assert.fail('Unexpected schedule lookup');}},
 recurringCandidatePreparer(){assert.fail('Unexpected alternate candidate');},
});
try{
 for(const key of ['previewRecurringStaffing','confirmRecurringStaffing']){
  assert.equal(key in stale,false,'Retired action restored by an obsolete option: '+key);
 }
 for(const key of ['getRecurringConfirmationStatus','getCurrentRecurringDelivery']){
  assert.equal(typeof stale[key],'function');
 }
 const service=read('static-weekly-control-plane');
 assert.doesNotMatch(service,/recurringCandidatePreparer|recurringCorrectionSourceBinding|fullNineSourceId|APPROVED_FULL_NINE|static_weekly_v20_read_recurring_preview_basis|static-weekly-recurring-preview/);
}finally{await stale.close();}
const cp=createStaticWeeklyControlPlane({database:{connect(){throw Error('No SQL should be required');}}});
try{
 const noop=()=>{};
 const router=createDatedTransitionManagerRouter({controller:{},requireManagerWrite:noop,namedManager:noop,respond:()=>noop});
 const actions=router.stack.filter(l=>l.route).map(l=>l.route.path).sort();
 assert.deepEqual(actions,['/operations/:key','/rollback'],'Only status and authorized recovery remain for historical work');
 for(const key of ['previewRecurringStaffing','confirmRecurringStaffing'])assert.equal(typeof cp[key],'undefined',key);
 for(const key of ['previewApprovedStaticPattern','confirmApprovedStaticPattern','getApprovedStaticConfirmationStatus','getApprovedInitialConfirmationStatus','getRecurringConfirmationStatus'])assert.equal(typeof cp[key],'function',key);
 const worker=read('static-weekly-schedule-compiler-worker');
 assert.doesNotMatch(worker,/custodial-six-person|fullNineTemplate|historicalRecurringTemplate|recurring-admission-candidate|adaptRegisteredRecurringSource/);
 assert.match(worker,/prepareApprovedManualPeriodWorkerData/);
 assert.match(worker,/prepareApprovedPendingStaffingWeekProjection/);
 const manager=read('static-weekly-control-plane-runtime');
 assert.doesNotMatch(manager,/createRecurringOperationRunner|full_nine_source_id|createConfiguredOctoberDatedController/);
 assert.match(manager,/getApprovedStaticConfirmationStatus/);
 console.log('PASS active fixed week, retained receipts, recovery only, no alternate template worker');
}finally{await cp.close();}

// Exercise a real failure response at the worker boundary. A missing helper
// here would leave a manager waiting on a crashed or silent child.
const {fork}=await import('node:child_process');
const child=fork(new URL('../src/static-weekly-schedule-compiler-worker.js',import.meta.url),[],{
 env:{...process.env,MEMPHIS_STATIC_WEEKLY_COMPILER_WORKER:'1',MEMPHIS_STATIC_WEEKLY_PREPARATION_PROFILE:'fixed-pending'},
 execArgv:[],stdio:['ignore','ignore','inherit','ipc']});
try{
 const message=await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('No invalid manual request response')),6000);
  child.once('error',reject);
  child.once('exit',()=>{clearTimeout(timer);reject(Error('Worker exited before returning its failure'));});
  child.on('message',m=>{
   if(m.type==='ready')child.send({type:'approved-manual-period',id:1});
   if(m.type==='result'){clearTimeout(timer);resolve(m);}
  });
 });
 assert.equal(message.id,1);
 assert.match(message.error.message,/Invalid manual period preparation IPC data/);
 console.log('PASS isolated worker returned the expected error');
}finally{child.kill();}

const retired=await import('../src/static-weekly-recurring-operation-child.js');
const {createRecurringOperationRunner}=await import('../src/static-weekly-recurring-operation-runner.js');
assert.equal('executeRecurringOperationInChild' in retired,false);
assert.throws(()=>retired.createRecurringOperationChildProtocol({send(){},close(){}}),/executor/);
assert.throws(()=>createRecurringOperationRunner(),/retired/);
assert.doesNotMatch(read('static-weekly-recurring-operation-child'),/process\.on|control-plane|compiler-runtime|full_nine_source_id/);
assert.doesNotMatch(read('static-weekly-recurring-operation-runner'),/fork\(|node:child_process/);
console.log('PASS no child can reopen the retired scheduling path');

// All hiring uses the regular-week editor. Old test inputs belong in fixtures.
const listed=path=>readdirSync(new URL(path,import.meta.url));
assert.deepEqual(listed('../config/schedules/').filter(name=>name.endsWith('.json')),[],
 'A standalone alternate plan cannot be an active schedule');
assert.deepEqual(listed('../config/').filter(name=>/^custodial-(eight-person-static-|staffing-activation-|recurring-schedule-|full-nine-family-owners-|six-person-static-|six-person-handout-|friday-herpetarium-accepted-exception-20260930)/.test(name)),[],
 'An obsolete roster or historical test input is still in the live configuration');
assert.ok(!listed('../src/').includes('static-weekly-recurring-preview.js'),
 'Historical preview belongs only in test fixtures');
assert.deepEqual(listed('./').filter(name=>/^(derive-six-person-static|extract-weighted-static|static-weekly-target-plan-validation)/.test(name)),[],
 'A retired roster generator or loader is still installed');
assert.deepEqual(listed('./fixtures/').filter(name=>/^current-eight-/.test(name)),[]);
const retiredInput=/custodial-eight-(?:employee|person-static)-|current-eight-schedule-source|loadCurrentEightEmployeeTarget/;
for(const file of ['../package.json','./fixtures/historical-adaptation-compiler.mjs',
 './static-weekly-target-plan-tests.mjs','./static-weekly-planned-closing-tests.mjs']){
 assert.doesNotMatch(readFileSync(new URL(file,import.meta.url),'utf8'),retiredInput,file);
}
console.log('PASS no retired roster generators or alternate target inputs');
const lunchTest=readFileSync(new URL('./static-weekly-full-hour-lunch-tests.mjs',import.meta.url),'utf8');
assert.doesNotMatch(lunchTest,/approved-manual-(?:week|native-template)-tests/,
 'The ordinary lunch check must run without historical rosters');
assert.match(lunchTest,/prepareCurrentWeekPreview/);
