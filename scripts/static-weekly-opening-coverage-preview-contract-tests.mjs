import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {loadOpeningCoverageFixture} from './static-weekly-opening-coverage-report-tests.mjs';
import {createRecurringManagerDecision,assertRecurringAdmissionCandidate} from './fixtures/historical-recurring-preview.mjs';
import {createOpeningCoverageReport,OPENING_COVERAGE_ERROR} from '../src/static-weekly-opening-coverage-report.js';
import {createStaticWeeklyControlPlane} from '../src/static-weekly-control-plane.js';
import {createStaticWeeklyControlPlaneRuntime} from '../src/static-weekly-control-plane-runtime.js';
import {MANAGER_OPERATION_MILLISECONDS} from '../src/static-weekly-manager-operation.js';
import {createOpsManagerSession} from '../src/auth/shared-access-auth.js';
import {postgresJsonbContentDigest as digest} from '../src/static-weekly-schedule-compiler.js';
import {installStaticWeeklySha256HexAccelerator,contentDigest} from '../src/static-weekly-schedule-model.js';
import {assertRecurringWeekCommitment,RECURRING_WEEK_COMMITMENT_SCHEMA,RECURRING_PHASE_SCOPE,RECURRING_MORNING_SCOPE} from './fixtures/schedule-history/static-weekly-recurring-week-commitment.js';
import {COMPONENT_WEIGHT_LEDGER_DIGEST} from '../src/schedule-component-weight-authority.js';
import {RECURRING_IMPLEMENTATION_DIGEST} from './fixtures/historical-recurring-preview.mjs';
installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));
const id=n=>`91000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const fixture=loadOpeningCoverageFixture().baseline,source=fixture.source,week=source.serviceDate;
const pub=id(2),manager={manager_id:id(1),display_name:'Synthetic opening report manager',active:true,roles:['OPS_MANAGER'],is_system_principal:false,system_key:'eric_custodial_manager'};
const actor={...manager,manager_display_name:manager.display_name,auth_mode:'trusted_device'};
const revision=7;let diagnosticMode=false,writes=0;
const snapshot=()=>({authority_revision:revision,current_publication:{publication_id:pub},projection_status:'current'});
const published=()=>({publication_id:pub,source_id:id(3),authority_revision:revision,compiler_input:source});
// Explicitly synthetic CP fixture: actual seven-day proof construction is
// covered by the isolated worker, not claimed by this HTTP/report test.
function syntheticSiblingFor(candidate){
 const body={schema:RECURRING_WEEK_COMMITMENT_SCHEMA,status:'PROVEN_CANDIDATE_ONLY',
  scope:'EXACT_SELECTED_POST0945_NORMAL_WEEK_MORNING_FROM_BOUND_INPUT_FIXED',
  sourceId:candidate.sourceId,publicationId:candidate.publicationId,
  authorityRevision:candidate.authorityRevision,effectiveWeek:candidate.effectiveDate,
  publishedSourceDigest:candidate.publishedSourceDigest,
  managerSnapshotDigest:candidate.managerSnapshotDigest,
  readbackPatternDigest:candidate.readbackPatternDigest,
  fullNineSourceDigest:candidate.fullNineSourceDigest,
  sourceDigest:'1'.repeat(64),sourceBasisDigest:candidate.phaseSourceBasisDigest,
  sourceSqlDigest:'2'.repeat(64),configDigest:'3'.repeat(64),
  finalPatternDigest:candidate.patternFingerprint,
  fullOwnersDigest:'4'.repeat(64),componentLedgerDigest:COMPONENT_WEIGHT_LEDGER_DIGEST,
  implementationDigest:RECURRING_IMPLEMENTATION_DIGEST,
  finalSourceDigest:'5'.repeat(64),finalSourceSqlDigest:candidate.candidateSourceDigest,
  days:Array.from({length:7},(_,dayOfWeek)=>({dayOfWeek,
   descriptorDigest:'6'.repeat(64),originalLowerBoundDescriptorDigest:'7'.repeat(64),
   originalSolverSourceDigest:'9'.repeat(64),freshCanonicalSourceBasisDigest:'a'.repeat(64),
   unchangedRelaxationDayFactsDigest:'b'.repeat(64),unchangedRelaxationDescriptorDigest:'c'.repeat(64),
   minimumDoubledSpread:1,preferenceCost:4,stableIdentity:[0],selectedOwnership:[{workId:'synthetic',slotId:'synthetic'}],
   terminalOptima:['raw_spread','inherited_preference','inherited_identity_0'].map((name,index)=>({name,
    modelDigest:'d'.repeat(64),lpDigest:'e'.repeat(64),objectiveValue:index===0?1:index===1?4:0})),
   finalCanonicalWitnessDigest:'8'.repeat(64)})),
  canonicalHard:{modelBasisDigest:'d'.repeat(64),hardConstraintDigest:'e'.repeat(64),
   hardConstraintCount:1,witnessDigest:'8'.repeat(64)},
  completeCompiler:{compilerVersion:candidate.compilerVersion,canonicalInputDigest:'f'.repeat(64),modelBasisDigest:candidate.modelBasisDigest,
   finalWitnessDigest:candidate.finalWitnessDigest,assignmentDigest:candidate.assignmentWitnessDigest,
   weeklyAssignmentsDigest:candidate.weeklyAssignmentsDigest},
  normalMorningOptimumClaim:false,datedPriorityChange:false,physicalMinuteFeasibilityClaim:false,
  admitted:false,published:false};
 return {...body,digest:contentDigest(body)};
}
// Synthetic sibling SHAPE only, matching the current mandatory CP fixture.
// This report/HTTP test never claims a fresh morning solve or publication.
function syntheticMorningFor(candidate,basis){
 const late=candidate.weekCommitment;
 const morningFacts={sourceBasisDigest:'a'.repeat(64),originalSourceDigest:contentDigest(basis.publishedSource.compiler_input),
  candidateSourceDigest:late.sourceDigest,targetEffectiveDate:week,targetCalendarReceiptDigest:'b'.repeat(64),
  days:Array.from({length:7},(_,dayOfWeek)=>({dayOfWeek,contractDigest:'c'.repeat(64),metrics:{coverage:[0]},
   selection:[{workId:`synthetic-morning-${dayOfWeek}`,slotId:'synthetic'}],
   terminalOptima:Array.from({length:6},(_,i)=>({name:`synthetic-${i}`,modelDigest:'d'.repeat(64),
    lpDigest:'e'.repeat(64),primitiveObjective:0,originalObjective:0}))}))};
 const body={schema:'custodial.recurring-morning-combined-commitment.v1',scope:RECURRING_MORNING_SCOPE,
  status:'PROVEN_CANDIDATE_ONLY',sourceId:candidate.sourceId,publicationId:candidate.publicationId,
  authorityRevision:candidate.authorityRevision,effectiveWeek:week,
  publishedSourceDigest:candidate.publishedSourceDigest,managerSnapshotDigest:candidate.managerSnapshotDigest,
  readbackPatternDigest:candidate.readbackPatternDigest,originalMorningSourceDigest:morningFacts.originalSourceDigest,
  morningSourceBasisDigest:morningFacts.sourceBasisDigest,originalMorningSourceSqlDigest:candidate.publishedSourceDigest,
  targetCalendarReceiptDigest:morningFacts.targetCalendarReceiptDigest,targetEffectiveDate:week,
  originalCalendarHeaderDigest:'f'.repeat(64),targetCalendarHeaderDigest:'f'.repeat(64),originalDatedOverlayCount:0,
  datedOverlaysRetainedInOriginalOnly:true,recurringRowsAnchorsAvailabilityAndHistoryPreserved:true,
  morningFacts,morningFactsDigest:contentDigest(morningFacts),morningCandidateSourceDigest:late.sourceDigest,
  phaseSourceBasisDigest:late.sourceBasisDigest,lateCommitmentDigest:late.digest,
  finalSourceDigest:late.finalSourceDigest,finalSourceSqlDigest:late.finalSourceSqlDigest,
  finalCanonicalWitnessDigest:late.canonicalHard.witnessDigest,sharedMorningAdmissionBudgetMs:30000,
  originalAnchorsPreserved:true,originalLateReferencePreserved:true,sourceRequiredPlannedMorningOptimum:true,
  openingReadinessProven:false,physicalMinuteFeasibilityClaim:false,acceptedStaticChanged:false,
  datedPriorityChange:false,admitted:false,published:false};
 return {scope:RECURRING_MORNING_SCOPE,sourceBasisDigest:morningFacts.sourceBasisDigest,
  commitment:{...body,digest:contentDigest(body)}};
}
function candidate(basis){
 const assignments=structuredClone(fixture.result.assignments),compiled={status:fixture.result.status,
  publicationAuthority:fixture.result.publicationAuthority,verifier:{ok:fixture.result.verifierOk},
  weeklyAssignments:assignments,openWork:assignments.filter(x=>fixture.result.open.includes(x.planWorkId)),reviewWork:[],
  compilerVersion:fixture.result.compilerVersion,timezone:fixture.result.timezone,metrics:fixture.result.metrics,canonicalAuthority:{}};
 const decision=createRecurringManagerDecision({candidateInput:source,compiled,lunch:fixture.result.lunch,changes:[]}),decisionDigest=digest(decision);
 const c={status:'CANDIDATE_ONLY',compilerStatus:'FEASIBLE',publicationAuthority:'ACCEPTABLE',verifierOk:true,
  weekOptimizationScope:RECURRING_PHASE_SCOPE,staffedPositions:7,sourcePatternKind:'UNSPLIT',
  sourceId:id(3),publicationId:pub,authorityRevision:basis.expectedRevision,effectiveDate:week,compilerVersion:compiled.compilerVersion,
  candidateSourceDigest:digest(source),publishedSourceDigest:digest(basis.publishedSource.compiler_input),managerSnapshotDigest:digest(basis.managerSnapshot),
  fullNineSourceDigest:null,readbackPatternDigest:'a'.repeat(64),patternFingerprint:'b'.repeat(64),
  phaseSourceBasisDigest:'4'.repeat(64),
  modelBasisDigest:'b'.repeat(64),assignmentWitnessDigest:'c'.repeat(64),finalWitnessDigest:'d'.repeat(64),
  weeklyAssignmentsDigest:digest(assignments),metricsDigest:digest(decision.metrics),lunchFactsDigest:digest(decision.fixedLunch),
  openWorkDigest:digest(decision.gaps.open),shiftEndDerivationDigest:digest(null),lunchLoanCount:decision.fixedLunch.loans.length,
  openWorkCount:decision.gaps.open.length,reviewWorkCount:0,assignmentCount:source.version.assignments.length,
  registrationRequired:true,managerConfirmationRequired:true,changes:[],decision,decisionDigest};
 c.weekCommitment=syntheticSiblingFor(c);
 const morning=syntheticMorningFor(c,basis);
 c.morningOptimizationScope=morning.scope;
 c.morningSourceBasisDigest=morning.sourceBasisDigest;
 c.morningCommitment=morning.commitment;
 c.openingCoverageReport=createOpeningCoverageReport({source,assignments,lunch:fixture.result.lunch,
  context:{publicationId:pub,authorityRevision:basis.expectedRevision},decisionDigest});return c;
}
// Validate retained approval evidence directly. A historical test document
// must never enable a retired preview or confirmation on the running service.
let checks=0;const check=(a,b)=>{assert.deepEqual(a,b);checks++;};
const basis={publishedSource:published(),managerSnapshot:snapshot(),expectedRevision:revision};
const preview=candidate(basis);
const verify=(c,rev=revision)=>{
 assertRecurringAdmissionCandidate({schema:'static-weekly.recurring-admission-candidate.v1',candidate:c,canonicalSource:source});
 return assertRecurringWeekCommitment(c,{source:published(),snapshot:snapshot(),patternAuthority:{publicationId:pub}},rev);
};
check(verify(preview),true);
check(preview.openingCoverageReport.assignmentDigest,digest(preview.decision.assignments));
for(const mutate of [
 c=>{const report=c.openingCoverageReport;report.rows[0].knownComponentWeight++;
  const {reportDigest,...body}=report;report.reportDigest=digest(body);},
 c=>{delete c.openingCoverageReport;},
 c=>{delete c.weekCommitment;},
 c=>{delete c.morningCommitment;},
 c=>{c.morningCommitment.finalSourceDigest='0'.repeat(64);
  const {digest:old,...body}=c.morningCommitment;c.morningCommitment.digest=contentDigest(body);},
 c=>{c.weekCommitment.days[0].descriptorDigest='0'.repeat(64);},
 c=>{c.weekCommitment.sourceId=id(77);
  const {digest:old,...body}=c.weekCommitment;c.weekCommitment.digest=contentDigest(body);},
 c=>{c.decision.fixedLunch.loans[0].id='changed';c.decisionDigest=digest(c.decision);},
 c=>{c.decision.assignments[0].personId=id(77);c.decisionDigest=digest(c.decision);},
 c=>{c.decision=null;}, c=>{c.lunchFactsDigest=null;}, c=>{c.candidateSourceDigest='4'.repeat(64);},
]){
 const copy=structuredClone(preview);mutate(copy);
 assert.throws(()=>verify(copy));checks++;
}
assert.throws(()=>verify(preview,revision+1));checks++;
const detached=structuredClone(preview);
delete detached.openingCoverageReport;
assert.throws(()=>assertRecurringAdmissionCandidate({schema:'static-weekly.recurring-admission-candidate.v1',
 candidate:detached,canonicalSource:source,openingCoverageReport:preview.openingCoverageReport}),
 e=>e.code===OPENING_COVERAGE_ERROR);checks++;
const database={async connect(){return {async query(sql,args=[]){
 const result=value=>({rows:[{result:value}]});
 if(sql.includes('static_weekly_v3_read_manager_snapshot'))return result(snapshot());
 if(sql.includes('static_weekly_read_approved_template_confirmation'))return result(null);
 if(sql.includes('static_weekly_read_approved_template_basis'))return result(null);
 if(sql.includes('static_weekly_materialize_approved_template')){writes++;assert.fail('Unexpected publication');}
 return {rows:[]};
},release(){}};},async end(){}};
const plane=createStaticWeeklyControlPlane({database,shutdownCompiler:async()=>{}});
const input={manager:actor,serviceDate:week,expectedRevision:revision};
const request={...input,idempotencyKey:id(5),previewDigest:'a'.repeat(64)};
for(const [operation,args] of [['previewApprovedStaticPattern',input],['confirmApprovedStaticPattern',request]]){
 for(const principal of [{...actor,read_only:true},{...actor,auth_mode:'admin_api_key'}]){
  await assert.rejects(plane[operation]({...args,manager:principal}),{code:'static_weekly_named_manager_required'});checks++;
 }
 await assert.rejects(plane[operation]({...args,expectedRevision:revision-1}),{code:'static_template_revision_changed'});checks++;
 await assert.rejects(plane[operation](args),{code:'static_template_trusted_basis_invalid'});checks++;
 check(writes,0);
}
const env={NODE_ENV:'test',SUPABASE_URL:'https://opening-test.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic-test-only',
 OPS_MANAGER_SESSION_SECRET:'synthetic-opening-session-secret-0123456789'};
let revoked=false;
const store={async find(){return revoked?null:{credential_id:'opening-credential',device_id:'opening-device',max_access_level:'full_access',
  created_at:new Date(Date.now()-1000).toISOString(),expires_at:new Date(Date.now()+60000).toISOString(),manager_id:manager.manager_id,manager};}};
const session=createOpsManagerSession({credentialId:'opening-credential',deviceId:'opening-device',manager,authMode:'trusted_device',accessLevel:'full_access',maximumAccessLevel:'full_access',env});
// SYNTHETIC_CURRENT_METHOD_DOUBLE: normal current router/auth/argument transport,
// using the independently verified report to check HTTP transport.
// This does not qualify the real approved-pattern producer or its response DTO.
let currentMethodCalls=0,currentConfirmCalls=0,httpExpected=null,httpStarted=0;
const writesBeforeHttp=writes;
const syntheticCurrentMethodDouble={...plane,
 async previewApprovedStaticPattern(args){
  currentMethodCalls++;
  assert.deepEqual(Object.keys(args).sort(),['deadlineAt','expectedRevision','manager','serviceDate','signal','templateId']);
  assert.equal(args.manager.manager_id,manager.manager_id);
  assert.equal(args.manager.manager_display_name,manager.display_name);
  assert.equal(args.manager.auth_mode,'trusted_device');
  assert.equal(args.manager.trusted_device,true);
  assert.equal(args.manager.read_only,false);
  assert.equal(args.manager.permissions.read,true);assert.equal(args.manager.permissions.owner,true);
  assert.equal(args.manager.manager_system_key,manager.system_key);
  assert.equal(args.manager.credential_id,'opening-credential');
  assert.equal(args.manager.device_id,'opening-device');
  assert.equal(args.serviceDate,httpExpected.effective_start);
  assert.equal(args.expectedRevision,httpExpected.expected_revision);
  assert.equal(args.templateId,httpExpected.template_id??null);
  assert.ok(args.signal instanceof AbortSignal);assert.equal(args.signal.aborted,false);
  assert.ok(Number.isFinite(args.deadlineAt)&&args.deadlineAt>httpStarted&&args.deadlineAt<=performance.now()+MANAGER_OPERATION_MILLISECONDS);
  if(diagnosticMode){
   const rows=structuredClone(preview.decision.assignments);rows[0].personId=id(999);
   createOpeningCoverageReport({source,assignments:rows,lunch:fixture.result.lunch});
  }
  return {openingCoverageReport:preview.openingCoverageReport,solverInvoked:false,published:false};
 },
 async confirmApprovedStaticPattern(){currentConfirmCalls++;throw Error('Synthetic preview must never confirm');}
};
const runtime=createStaticWeeklyControlPlaneRuntime({env,database:{},datedTransitionController:null,
 controlPlane:syntheticCurrentMethodDouble,trustedDeviceStore:store,
 supabase:{async rpc(name){
  if(name==='custodial_release_application_mutation_lease'||name==='custodial_heartbeat_application_mutation_lease')return{data:true,error:null};
  assert.equal(name,'custodial_begin_application_mutation_lease');
  return {data:{mutations_paused:false,state:'READY',authority_generation:0,restore_id:null},error:null};}}});
const server=createServer(runtime.app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url=`http://127.0.0.1:${server.address().port}/static-weekly/recurring-adaptation/preview`;
async function http(body,authorized=true){httpExpected=structuredClone(body);httpStarted=performance.now();const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(authorized?{Authorization:`Bearer ${session.token}`}:{})},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
// Current route and argument checks with a synthetic response.
try{
 const body={effective_start:week,expected_revision:7};check((await http(body,false)).status,401);check(currentMethodCalls,0);
 const ok=await http(body);check(ok.status,200);check(ok.body.data.openingCoverageReport.reportDigest,preview.openingCoverageReport.reportDigest);
 const templated=await http({...body,template_id:id(88)});check(templated.status,200);
 check(templated.body.data.openingCoverageReport.reportDigest,preview.openingCoverageReport.reportDigest);
 const callsBeforeSchemaNegatives=currentMethodCalls;
 for(const key of ['compiler_input','source','candidate','openingCoverageReport','manager_id'])check((await http({...body,[key]:{forged:true}})).status,422);
 check(currentMethodCalls,callsBeforeSchemaNegatives);
 diagnosticMode=true;const rejected=await http(body);check(rejected.status,422);check(rejected.body.code,OPENING_COVERAGE_ERROR);
 check(rejected.body.openingCoverageDiagnostic.nonAdmissible,true);check(rejected.body.openingCoverageDiagnostic.findings[0].code,'owner_identity_mismatch');
 check(Object.hasOwn(rejected.body,'data'),false);diagnosticMode=false;
 const callsBeforeRevocation=currentMethodCalls;revoked=true;check((await http(body)).status,401);
 check(currentMethodCalls,callsBeforeRevocation);check(currentMethodCalls,3);check(currentConfirmCalls,0);check(writes,writesBeforeHttp);
}finally{await new Promise(resolve=>server.close(resolve));await plane.close();}
console.log(JSON.stringify({status:'PASS',checks,scope:'Isolated evidence checks, current preview and confirmation refusals, HTTP report and diagnostic transport with a synthetic response'}));
