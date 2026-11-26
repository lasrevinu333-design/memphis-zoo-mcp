#!/usr/bin/env node
// Contract checks for the separated scheduler mutation process. These do not
// need a database: the v3 database suite proves the stored procedures, while
// this test proves the ordinary process cannot quietly become an authority
// caller or signer again.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createStaticWeeklyControlPlane, STATIC_WEEKLY_DATABASE_OPERATION_STATEMENT_TIMEOUT_MS } from "../src/static-weekly-control-plane.js";
import { createStaticWeeklyProjectionWithLunchRpcInput } from '../src/static-weekly-lunch-publication.js';
import { createVacancyManagerPreview } from '../src/static-weekly-vacancy-preview.js';
import { createStaticWeeklyDraftRpcInput } from "../src/static-weekly-schedule-database-adapter.js";
import { compileStaticWeeklySchedule, postgresJsonbContentDigest } from "../src/static-weekly-schedule-compiler.js";
import {createOpeningCoverageReport} from '../src/static-weekly-opening-coverage-report.js';
import {loadOpeningCoverageFixture} from './static-weekly-opening-coverage-report-tests.mjs';
import {installStaticWeeklySha256HexAccelerator,contentDigest} from '../src/static-weekly-schedule-model.js';
import {RECURRING_WEEK_COMMITMENT_SCHEMA,RECURRING_PHASE_SCOPE,RECURRING_MORNING_SCOPE} from '../src/static-weekly-recurring-week-commitment.js';
import {COMPONENT_WEIGHT_LEDGER_DIGEST} from '../src/schedule-component-weight-authority.js';
installStaticWeeklySha256HexAccelerator(x=>createHash('sha256').update(x).digest('hex'));

// Selected owning member: recording SQL clients and normal completed compiler
// captures only (MAIN captures or explicitly synthetic complete producer output). It never runs a solver, server, database or authentication
// provider. Actual staged-row/RPC/role qualification remains MAIN-owned.
export async function runReviewedVacancyPreparationControlPlaneTests({first,second,preview,before,baselineInput}) {
  const copy=v=>structuredClone(v), hash=v=>createHash('sha256').update(v,'utf8').digest('hex');
  assert.deepEqual(first.input,second.input);assert.deepEqual(first.preparation,second.preparation);
  const manager={manager_id:preview.managerId,manager_display_name:preview.managerName,auth_mode:'trusted_device',
    credential_id:'11000000-0000-4000-8000-000000000001',device_id:'recording-vacancy-owner',access_level:'full_access',read_only:false};
  const request={manager,sourceId:before.body.source_id,slotId:preview.slotId,employeeId:before.body.employee_id,
    effectiveStart:before.body.effective_start,reason:before.body.reason,expectedRevision:before.body.expected_revision,
    idempotencyKey:before.body.idempotency_key};
  const asSource=input=>({compiler_input:{timezone:input.timezone||'America/Chicago',slots:copy(input.slots),
    proximity:copy(input.proximity),version:copy(input.versions[0])},exceptions:copy(input.exceptions)});
  const originalAuth=[manager.manager_id,manager.credential_id,manager.device_id,manager.access_level,request.idempotencyKey];
  const projectionId='77000000-0000-4000-8000-000000000001', checks=[];
  function fixture(options={}) {
    let state={revision:request.expectedRevision,mutated:false,stage:null,projection:null},transactionState,savepoint;
    let compileCount=0,releaseCount=0,stageCount=0,mutationCount=0,consumes=0;
    let prepareEntered,prepareResolve;
    const entered=new Promise(resolve=>{prepareEntered=resolve;});
    const waiting=options.deferred?new Promise(resolve=>{prepareResolve=resolve;}):null;
    const log=[],controls={...options};
    const descriptor=(packet,replayed=true)=>{const decoded=JSON.parse(packet),dto=JSON.parse(decoded.previewUtf8);
      return {found:true,state:'UNSUBMITTED',current:true,replayed,preview_digest:dto.previewDigest,
        worker_candidate_digest:dto.workerCandidateDigest,generation:0,staged_at:'2026-10-12T06:25:00.000001+00:00',
        packet_utf8:packet,payload_sha256:hash(packet)};};
    const database={async connect(){return {async query(sql,values=[]) {
      log.push({sql,values:copy(values)});
      const result=value=>({rows:[{result:value}]});
      if(sql==='begin'){transactionState=copy(state);return {rows:[]};}
      if(sql==='commit'){
        if(controls.commitFailure)throw Object.assign(new Error('recording commit connection loss'),{code:'ECONNRESET'});
        transactionState=null;
        if(controls.commitReplyLost)throw Object.assign(new Error('recording committed transaction reply loss'),{code:'ECONNRESET'});
        return {rows:[]};
      }
      if(sql==='rollback'){if(transactionState)state=copy(transactionState);transactionState=null;return {rows:[]};}
      if(sql==='savepoint vacancy_reviewed_preparation'){savepoint=copy(state);return {rows:[]};}
      if(sql==='rollback to savepoint vacancy_reviewed_preparation'){state=copy(savepoint);return {rows:[]};}
      if(sql==='release savepoint vacancy_reviewed_preparation'){savepoint=null;return {rows:[]};}
      if(sql.includes('custodial_action_actor_v1'))return result({manager_id:controls.actorChanged?'foreign-manager':manager.manager_id,
        credential_id:manager.credential_id,device_id:manager.device_id,owner:true});
      if(sql.includes('static_weekly_v3_read_manager_snapshot'))return result({authority_revision:state.revision+(controls.revisionChanged?1:0),
        current_service_date:preview.effectiveStart,current_publication:controls.unpublished?null:{publication_id:preview.publicationId},
        projection_status:state.projection?'current':'missing',latest_projection:state.projection});
      if(sql.includes('static_weekly_v3_read_authority_source')){
        const raw=copy(values.length===1?before.details.registered_compiler_input:before.details.compiler_input);
        if(controls.sourceChanged)raw.version.id='66000000-0000-4000-8000-000000000099';
        return result({source_id:preview.sourceId,compiler_input:raw});
      }
      if(sql.includes('static_weekly_v3_read_publication_source')){
        const input=copy(state.mutated?first.input:baselineInput);
        if(state.mutated&&controls.postChanged)input.timezone='Etc/UTC';
        return result(asSource(input));
      }
      if(sql.includes('static_weekly_read_vacancy_reviewed_preparation')){
        assert.deepEqual(values.slice(0,4),originalAuth.slice(0,4),'private read binds original manager/credential/device/access');
        if(values[4]!==originalAuth[4])return result({found:false});
        if(controls.readDenied)throw Object.assign(new Error('recording current SQL actor denied'),{code:'42501'});
        if(controls.missing)return result({found:false});
        if(!state.stage)return result({found:false});
        const row=copy(state.stage);row.replayed=true;
        if(controls.stale)row.current=false;
        if(controls.foreignPacket){const packet=JSON.parse(row.packet_utf8);packet.reason='Different original reason';
          row.packet_utf8=JSON.stringify(packet);row.payload_sha256=hash(row.packet_utf8);}
        return result(row);
      }
      if(sql.includes('static_weekly_stage_vacancy_reviewed_preparation')){
        assert.deepEqual(values.slice(0,5),originalAuth);stageCount++;
        assert.equal(state.revision,request.expectedRevision,'hypothetical revision rolled back BEFORE stage');
        assert.equal(state.mutated,false);assert.equal(state.projection,null);
        if(controls.stageFailure)throw Object.assign(new Error('recording stage collision'),{code:'23505'});
        if(state.stage)assert.equal(state.stage.packet_utf8,values[5]);
        else state.stage=descriptor(values[5],false);
        return result(copy(state.stage));
      }
      if(sql.includes('static_weekly_v8_vacate_roster_slot')){
        assert.deepEqual(values,[request.sourceId,request.slotId,request.employeeId,request.effectiveStart,request.reason,
          request.expectedRevision,manager.manager_id,request.idempotencyKey]);
        mutationCount++;state.mutated=true;state.revision=request.expectedRevision+1;
        return result({revision:state.revision,data:{completion_mode:'projection_required',original_publication_id:preview.publicationId}});
      }
      if(sql.includes('static_weekly_v3_materialize_projection')){
        assert.deepEqual(values,[first.projection.publicationId,first.projection.serviceDate,first.projection.exceptionSetDigest,
          first.projection.compilerVersion,first.projection.objective,first.projection.metrics,first.projection.replayDigest,
          first.projection.envelope,first.projection.expectedRevision,manager.manager_id,first.projection.idempotencyKey],
          'materialization receives EXACT complete original candidate, including changed-between-runs raw receipts');
        state.revision=request.expectedRevision+2;state.projection={projection_id:projectionId};
        return result({revision:state.revision,data:{projection_id:projectionId}});
      }
      if(sql.includes('static_weekly_v8_materialize_lunch_document')){
        if(controls.lunchFailure)throw Object.assign(new Error('recording lunch persistence failure'),{code:'P0001'});
        assert.deepEqual(values,[projectionId,first.projection.lunchDocument,manager.manager_id]);
        return result({ok:true,persistence_status:'PERSISTED',projection_id:projectionId,
          document_identity:first.projection.lunchDocument.document_identity});
      }
      if(sql.includes('static_weekly_consume_vacancy_reviewed_preparation')){
        assert.deepEqual(values.slice(0,5),originalAuth);assert.equal(values[5],preview.previewDigest);
        assert.deepEqual(JSON.parse(values[6]),first.input);assert.ok(state.projection);
        if(controls.consumeFailure)throw Object.assign(new Error('recording exact original receipt unavailable'),{code:'23514'});
        consumes++;state.stage.state='CONSUMED';return result(copy(state.stage));
      }
      if(sql.includes('static_weekly_v21_reconcile_dependency_changes')){
        if(controls.reconcileFailure)throw Object.assign(new Error('recording dependency reconciliation failure'),{code:'P0001'});
        return result({authorityRevision:state.revision,processedChangeCount:0,invalidations:[],blockedPublications:[],affectedPhonesUpdated:false});
      }
      if(sql.startsWith('set local ')||sql==='select 1'||sql.includes('custodial_begin_application_mutation')
        ||sql.includes('pg_advisory_xact_lock'))return {rows:[]};
      throw new Error('unexpected recording SQL: '+sql);
    },release(){releaseCount++;},async end(){},on(){},removeListener(){}};}};
    const makePlane=()=>createStaticWeeklyControlPlane({database,compiler:async()=>{throw new Error('no solver in owning capture member');},
      compilerPreparer:async(input,preparation)=>{
        compileCount++;assert.deepEqual(input,first.input);assert.deepEqual(preparation,first.preparation);
        prepareEntered();if(waiting)await waiting;
        return copy(compileCount===1?first.projection:second.projection);
      },shutdownCompiler:async()=>{}});
    const run=(plane,method,args={},controller=new AbortController())=>plane.runManagerOperation({manager,
      signal:controller.signal,deadlineAt:performance.now()+55000},()=>plane[method]({...request,...args}));
    return {controls,makePlane,run,log,entered,settle:()=>prepareResolve?.(),state:()=>copy(state),
      counts:()=>({compileCount,releaseCount,stageCount,mutationCount,consumes})};
  }
  async function seed(f){const p=f.makePlane();const retained=await f.run(p,'previewVacancyRosterSlot');
    assert.deepEqual(retained,{...preview,preview_retained:true,published:false});
    assert.equal(f.state().revision,request.expectedRevision);assert.equal(f.state().mutated,false);
    assert.equal(f.state().stage.state,'UNSUBMITTED');return {p,retained};}
  const positive=fixture(),{p}=await seed(positive),originalPacket=positive.state().stage.packet_utf8;
  const statements=positive.log.map(row=>row.sql);
  assert.ok(statements.findIndex(s=>s.includes('pg_advisory_xact_lock'))<statements.indexOf('savepoint vacancy_reviewed_preparation'));
  assert.ok(statements.indexOf('rollback to savepoint vacancy_reviewed_preparation')<statements.findIndex(s=>s.includes('static_weekly_stage_vacancy_reviewed_preparation')));
  assert.equal(statements.at(-1),'commit');checks.push('preview rolls back hypothetical vacancy, then commits only exact private UNSUBMITTED preparation');
  await positive.run(p,'previewVacancyRosterSlot');assert.equal(positive.counts().compileCount,1);
  assert.equal(positive.state().stage.packet_utf8,originalPacket);checks.push('same-body preview resume reuses first full bytes without second compile');
  await p.close();const restarted=positive.makePlane();
  await positive.run(restarted,'previewVacancyRosterSlot');assert.equal(positive.counts().compileCount,1);
  checks.push('recreated control plane fixed-reads durable original, without process-local cache');
  const accepted=await positive.run(restarted,'vacateRosterSlot',{previewDigest:preview.previewDigest});
  assert.equal(accepted.revision,request.expectedRevision+2);assert.equal(positive.counts().compileCount,1);
  assert.equal(positive.state().stage.packet_utf8,originalPacket);assert.equal(positive.state().stage.state,'CONSUMED');
  assert.deepEqual(accepted.data.vacancy_preview,preview);
  const confirmSql=positive.log.map(row=>row.sql);
  assert.ok(confirmSql.findIndex(s=>s.includes('static_weekly_v8_materialize_lunch_document'))<confirmSql.findIndex(s=>s.includes('static_weekly_consume_vacancy_reviewed_preparation')));
  checks.push('one confirm reuses complete first projection/lunch, consumes after materialization, and never performs second solve');
  const mutations=positive.counts().mutationCount;
  await assert.rejects(positive.run(restarted,'vacateRosterSlot',{previewDigest:preview.previewDigest}),{code:'static_weekly_vacancy_preview_currentness_changed'});
  assert.equal(positive.counts().mutationCount,mutations);await restarted.close();checks.push('duplicate confirmation does not replay original writer or compile');
  for(const [name,controls,code] of [
    ['wrong reviewed hash',{},'static_weekly_vacancy_preview_changed'],
    ['missing original preparation',{missing:true},'static_weekly_vacancy_reviewed_preparation_unavailable'],
    ['different original key',{differentKey:true},'static_weekly_vacancy_reviewed_preparation_unavailable'],
    ['changed current revision',{revisionChanged:true},'static_weekly_vacancy_preview_currentness_changed'],
    ['stale original preparation',{stale:true},'static_weekly_vacancy_reviewed_preparation_unavailable'],
    ['foreign original packet',{foreignPacket:true},'static_weekly_vacancy_reviewed_preparation_changed'],
    ['changed current registered source',{sourceChanged:true},'static_weekly_vacancy_reviewed_preparation_changed'],
    ['changed actual post-vacancy source',{postChanged:true},'static_weekly_vacancy_preview_changed'],
    ['denied current private reader',{readDenied:true},'42501'],
    ['changed current actor',{actorChanged:true},'42501'],
    ['missing accepted receipt during consume',{consumeFailure:true},'23514'],
    ['failed lunch persistence',{lunchFailure:true},'P0001'],
    ['failed dependency reconciliation',{reconcileFailure:true},'P0001'],
    ['pre-commit connection failure',{commitFailure:true},'static_weekly_control_plane_database_unavailable'],
  ]){
    const f=fixture(),seeded=await seed(f),packet=f.state().stage.packet_utf8;
    Object.assign(f.controls,controls);
    await assert.rejects(f.run(seeded.p,'vacateRosterSlot',{previewDigest:name==='wrong reviewed hash'?'f'.repeat(64):preview.previewDigest,
      ...(controls.differentKey?{idempotencyKey:'different-original-key'}:{})}),{code},name);
    assert.equal(f.counts().compileCount,1);assert.equal(f.state().revision,request.expectedRevision);
    assert.equal(f.state().stage.packet_utf8,packet);assert.equal(f.state().stage.state,'UNSUBMITTED');
    assert.equal(f.state().projection,null);await seeded.p.close();checks.push(name+' refuses without replacement candidate or committed prefix');
  }
  const unpublished=fixture({unpublished:true}),unpublishedPlane=unpublished.makePlane();
  await assert.rejects(unpublished.run(unpublishedPlane,'previewVacancyRosterSlot'),{code:'static_weekly_control_plane_current_publication_required'});
  assert.equal(unpublished.counts().compileCount,0);assert.equal(unpublished.counts().mutationCount,0);
  assert.equal(unpublished.counts().stageCount,0);assert.equal(unpublished.state().revision,request.expectedRevision);
  await unpublishedPlane.close();checks.push('unpublished vacancy refuses before prepare, writer or staged candidate');
  const lostReply=fixture(),lostSeed=await seed(lostReply);lostReply.controls.commitReplyLost=true;
  await assert.rejects(lostReply.run(lostSeed.p,'vacateRosterSlot',{previewDigest:preview.previewDigest}),
    {code:'static_weekly_control_plane_database_unavailable'});
  assert.equal(lostReply.counts().compileCount,1);assert.equal(lostReply.counts().consumes,1);
  assert.equal(lostReply.state().stage.state,'CONSUMED');assert.equal(lostReply.state().revision,request.expectedRevision+2);
  assert.ok(lostReply.state().projection);await lostSeed.p.close();
  checks.push('lost commit reply stays unknown to caller even when recording fixture committed; no automatic compile or writer retry');
  const failedStage=fixture({stageFailure:true}),failedPlane=failedStage.makePlane();
  await assert.rejects(failedStage.run(failedPlane,'previewVacancyRosterSlot'),{code:'23505'});
  assert.equal(failedStage.state().stage,null);assert.equal(failedStage.state().revision,request.expectedRevision);
  await failedPlane.close();checks.push('stage collision rolls back private preview and hypothetical roster completely');
  const interrupted=fixture({deferred:true}),interruptedPlane=interrupted.makePlane(),controller=new AbortController();
  const active=interrupted.run(interruptedPlane,'previewVacancyRosterSlot',{},controller);
  const failed=assert.rejects(active,{code:'static_weekly_recurring_operation_aborted'});
  await interrupted.entered;controller.abort();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(interrupted.counts().releaseCount,0);assert.equal(interrupted.counts().stageCount,0);
  interrupted.settle();await failed;assert.equal(interrupted.counts().releaseCount,1);
  assert.equal(interrupted.state().stage,null);assert.equal(interrupted.state().revision,request.expectedRevision);
  await interruptedPlane.close();checks.push('abort retains transaction/client until original prepare settles, then rolls back with no retained or accepted prefix');
  return {classification:'RECORDING_CLIENT_SOURCE_ONLY_COMPLETED_CAPTURE_INPUTS',checks,
    originalPreviewDigest:preview.previewDigest,actualSecondPreparationIdentity:second.projection.envelope.database_projection_identity,
    SQL:false,HTTP:false,solver:false};
}

if (!new URL(import.meta.url).searchParams.has('reviewedVacancyMember')) {
const openingActual=loadOpeningCoverageFixture().baseline;

const root = resolve(new URL("..", import.meta.url).pathname);
const controlPlaneSource = readFileSync(resolve(root, "src/static-weekly-control-plane.js"), "utf8");
const runtimeSource = readFileSync(resolve(root, "src/static-weekly-control-plane-runtime.js"), "utf8");
const ordinaryApiSource = readFileSync(resolve(root, "src/index.js"), "utf8");

assert.doesNotMatch(controlPlaneSource, /STATIC_WEEKLY_AUTHORITY_ATTESTATION_SECRET|createHmac\s*\(/, "the control plane must never hold an application HMAC secret");
assert.match(controlPlaneSource, /set local role static_weekly_control_plane/, "all database authority calls must enter the constrained control-plane role");
assert.equal(STATIC_WEEKLY_DATABASE_OPERATION_STATEMENT_TIMEOUT_MS, 60_000, "one SQL statement cannot exceed the owner's absolute minute; recurring requests further shrink each statement to the remaining time");
assert.doesNotMatch(controlPlaneSource, /static_weekly_v2_/, "the control plane may invoke only the v3 authority boundary");
assert.match(controlPlaneSource, /static_weekly_v3_read_authority_source/, "first-publication drafts must load a release-registered source of record server-side");
assert.match(controlPlaneSource, /source\.source_id/, "draft creation must bind the immutable server-side source identity to PostgreSQL");
assert.match(controlPlaneSource, /compileAndPrepareStaticWeeklyScheduleIsolated/, "production must isolate both compilation and database-adapter preparation so the transaction owner can keep its database lease alive");
assert.match(runtimeSource, /requireManagerWrite, namedManager/, "owner-only scheduler mutations retain the full owner gate");
assert.match(runtimeSource, /\/static-weekly\/manager-snapshot[^\n]+requireManagerRead, namedReadManager/, "the scheduler snapshot must use the same current named-manager association gate as mutations");
assert.match(runtimeSource, /\/static-weekly\/drafts\/initial/, "the separately deployed control plane must expose a deployable first-draft path without accepting source facts");
assert.match(runtimeSource, /\/static-weekly\/drafts\/:versionId\/refresh[^\n]+requireManagerWrite, namedManager/, "a roster change before first publication must refresh the same draft through the trusted named-manager boundary");
assert.match(runtimeSource, /\/static-weekly\/employees\/departed/, "the control plane must expose one bounded departure transaction");
assert.match(runtimeSource, /\/static-weekly\/employees\/replacements/, "the control plane must expose one bounded fresh-start replacement transaction");
assert.match(runtimeSource, /\/static-weekly\/rebuild-current-projection/, "the control plane must expose the named rebuild-only recovery command");
assert.match(runtimeSource, /\/static-weekly\/day-changes\/batch[^\n]+requireManagerAbsence, namedSchedulerManager/, "the bounded daily batch route must require a trusted named manager writer");
assert.match(controlPlaneSource, /async applyDayChanges\(/, "the control plane must own the daily batch transaction rather than split it across HTTP requests");
assert.match(controlPlaneSource, /pg_advisory_xact_lock\(pg_catalog\.hashtextextended\(\$1,0\)\)/, "the outer batch must acquire the database transaction lock before starting the receipt-gate statement snapshot");
assert.match(controlPlaneSource, /dayChangeOperationIdempotencyKey/, "daily batch child mutations must use deterministic idempotency keys");
assert.match(controlPlaneSource, /projectionIdempotencyKey/, "atomic projection subcommands must derive their own idempotency key");
assert.doesNotMatch(runtimeSource, /\/static-weekly\/incumbencies/, "the arbitrary person/date incumbency writer must not be routable");
assert.doesNotMatch(controlPlaneSource, /replaceIncumbency|static_weekly_v3_replace_incumbency/, "the legacy incumbency client must be removed, not hidden");
assert.doesNotMatch(ordinaryApiSource, /static_weekly_v3_|static-weekly-control-plane/, "the ordinary API must not expose scheduler authority mutations");
assert.match(ordinaryApiSource, /\/scheduler-runtime-config/, "the ordinary API must expose the separately configured scheduler service origin to the static frontend");
assert.match(ordinaryApiSource, /STATIC_WEEKLY_CONTROL_PLANE_PUBLIC_URL/, "the scheduler service origin must come from deployment configuration");
assert.throws(() => createStaticWeeklyControlPlane({ database: { connect() {} }, operationStatementMilliseconds: 29_999 }), /statement_deadline_invalid/, "the production statement budget cannot be weakened below the proven legacy failure boundary");
assert.throws(() => createStaticWeeklyControlPlane({ database: { connect() {} }, operationStatementMilliseconds: 180_001 }), /statement_deadline_invalid/, "the production statement budget remains bounded below the outer request deadline");

const solverIdentity = { package: "highs@1.15.2" };
const manager = { manager_id: "10000000-0000-4000-8000-000000000001", manager_display_name: "Named Manager", auth_mode: "trusted_device", trusted_device: true, read_only: false,access_level:"full_access",credential_id:"11000000-0000-4000-8000-000000000001",device_id:"synthetic-control-owner",permissions:{schema:"custodial.manager-permissions.v1",read:true,owner:true,manage_absences:true,manage_coverall:true,regenerate_routes:true} };
const authoritySourceId = "50000000-0000-4000-8000-000000000001";
const publicationId = "70000000-0000-4000-8000-000000000001";
const versionId = "60000000-0000-4000-8000-000000000001";
const contractorSlot = "20000000-0000-4000-8000-000000000099";
const childKey = (parent, index) => `day-change-${createHash("sha256").update(`${parent}:${index}`).digest("hex")}`;
const projectionKey = (parent) => `projection-${createHash("sha256").update(parent).digest("hex")}`;

function compilerInput() {
  const availability = {
    slotId: "slot-a", dayOfWeek: 1, status: "working", shift: { start: "07:00", end: "16:00" }, lunch: { start: "12:00", end: "13:00" },
    productiveCapacityProvenance: "control-plane-test-shift", maxServiceEffortMinutes: 300,
    maxServiceEffortProvenance: "control-plane-test-capacity", qualifications: ["general"],
    qualificationProvenance: "control-plane-test-qualification", restrictions: [],
    restrictionProvenance: "control-plane-test-restriction", acceptedRouteAnchorLocationId: "location-a",
    acceptedRouteProvenance: "control-plane-test-route",
  };
  return {
    serviceDate: "2026-10-05", timezone: "America/Chicago", exceptions: [], proximity: [],
    slots: [{ id: "slot-a", label: "Slot A", incumbencies: [{ personId: "person-a", displayName: "Worker A", effectiveStart: "2020-01-01", effectiveEnd: null }] }],
    versions: [{ id: "version-a", publicationId: "publication-a", status: "published", effectiveStart: "2026-10-05", effectiveEnd: null, objective: { requireVerifiedProximity: true }, slotAvailability: [availability], assignments: [{ workId: "work-a", dayOfWeek: 1, locationId: "location-a", window: { start: "08:00", end: "09:00" }, ownerSlotId: "slot-a", serviceEffortMinutes: 20, serviceEffortProvenance: "control-plane-test-effort", priority: 1, priorityProvenance: "control-plane-test-priority", requiredQualifications: ["general"], qualificationProvenance: "control-plane-test-work-qualification", restrictions: [], restrictionProvenance: "control-plane-test-work-restriction" }] }],
  };
}

const acceptedProjection = await compileStaticWeeklySchedule(compilerInput());
assert.equal(acceptedProjection.status, "FEASIBLE", "the control-plane transaction test needs one independently accepted projection");
assert.equal(acceptedProjection.verifier.ok, true);

function createAuthorityDatabase({ revision: initialRevision = 0, failReconciliation = false, failMutationAt = null, failHeartbeatAt = null, heartbeatDelayMs = 0, failLunch = false, lunchReadOverride = null, completedVacancy = null, priorVacancy = null, priorRoster = null, completedRoster = null, published = true, generationValues = [0], previewSourceTransform = value => value } = {}) {
  const queries = [];
  const materializations = new Map();
  const projectionSnapshots = new Map();
  const mutations = new Map();
  let revision = initialRevision;
  let projection = null;
  let lunchDocumentIdentity = null;
  let transactionState = null;
  let commits = 0;
  let mutationAttempts = 0;
  let heartbeatAttempts = 0;
  let generationReads = 0;
  const source = {
    source_id: authoritySourceId,
    compiler_input: {
      slots: [{ id: contractorSlot, contractorCapacity: true, contractorAvailability: [{ dayOfWeek: 2, shift: { start: "07:00", end: "16:00" }, productiveCapacityProvenance: "approved contractor shift", maxServiceEffortMinutes: 300, maxServiceEffortProvenance: "approved contractor limit", qualifications: ["general"], qualificationProvenance: "approved contractor role", restrictions: [], restrictionProvenance: "approved contractor restrictions", acceptedRouteAnchorLocationId: "40000000-0000-4000-8000-000000000099", acceptedRouteProvenance: "approved contractor staging" }] }],
      version: { slotAvailability: [] }, proximity: [],
    },
    exceptions: [],
    publication_id: publicationId,
    version_id: versionId,
  };
  const client = {
    async query(statement, values = []) {
      queries.push({ statement, values });
      if (statement === "select 1") {
        heartbeatAttempts += 1;
        if (heartbeatDelayMs > 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, heartbeatDelayMs));
        if (heartbeatAttempts === failHeartbeatAt) throw new Error("transaction keepalive failed");
        return { rows: [{ "?column?": 1 }] };
      }
      if (statement === "begin") {
        transactionState = { revision, projection, materializations: new Map(materializations), projectionSnapshots: new Map(projectionSnapshots), mutations: new Map(mutations) };
        return { rows: [] };
      }
      if (statement.includes("static_weekly_v21_reconcile_dependency_changes")) {
        if (failReconciliation) throw new Error('synthetic dependency reconciliation failure');
        return {rows:[{result:{
        authorityRevision: revision, processedChangeCount: 0, invalidations: [], blockedPublications: [], affectedPhonesUpdated: false,
        }}]};
      }
      if (statement === "commit") { commits += 1; transactionState = null; return { rows: [] }; }
      if (statement === "rollback") {
        revision = transactionState.revision;
        projection = transactionState.projection;
        materializations.clear(); for (const [key, value] of transactionState.materializations) materializations.set(key, value);
        projectionSnapshots.clear(); for (const [key, value] of transactionState.projectionSnapshots) projectionSnapshots.set(key, value);
        mutations.clear(); for (const [key, value] of transactionState.mutations) mutations.set(key, value);
        transactionState = null;
        return { rows: [] };
      }
      if (statement.includes("static_weekly_v3_authority_health")) return { rows: [{ result: { ready: true, active_key_count: 1, key_ids: [{ key_id: "static-weekly-authority-hmac-v3", state: "active" }] } }] };
      if (statement.includes("static_weekly_v4_day_changes_health")) return { rows: [{ result: { ready: true, receipt_model: "deterministic_child_projection_chain.v1" } }] };
      if (statement.includes("static_weekly_initial_fill_slots")) return { rows: [{ result: [] }] };
      if (statement.includes("static_weekly_v4_begin_day_changes")) {
        const operations = JSON.parse(values[4]);
        const parent = values[7];
        const children = operations.map((_, index) => mutations.get(childKey(parent, index)));
        const materialized = materializations.get(projectionKey(parent));
        if (!materialized && children.every((item) => item == null)) return { rows: [{ result: { replayed: false } }] };
        if (!materialized || children.some((item) => item == null)) throw Object.assign(new Error("idempotency key is bound to a different complete day-change batch"), { code: "23505" });
        return { rows: [{ result: { replayed: true, response: { ...materialized, operation: "apply_day_changes", data: { ...materialized.data, current_projection: projectionSnapshots.get(projectionKey(parent)), mutations: children.map((item) => item.data) } } } }] };
      }
      if (statement.includes("static_weekly_v3_read_authority_source")) return { rows: [{ result: source }] };
      if (statement.includes("static_weekly_v15_read_recurring_generation")) return { rows: [{ result: generationValues[Math.min(generationReads++, generationValues.length - 1)] }] };
      if (statement.includes("static_weekly_sch022_preview_witness")) return { rows: [{ result: "9".repeat(64) }] };
      if (statement.includes("static_weekly_v20_read_recurring_preview_basis")) return { rows: [{ result: previewSourceTransform({...source,authority_revision:revision}) }] };
      if (statement.includes("static_weekly_v3_read_publication_source")) return { rows: [{ result: source }] };
      if (statement.includes("static_weekly_v3_read_manager_snapshot")) return { rows: [{ result: { schema: "memphis-zoo.static-weekly-manager-snapshot.v1", week_start: values[0], authority_revision: revision, current_publication: published ? { publication_id: publicationId, version_id: versionId } : null, projection_status: projection ? "current" : "missing", latest_projection: projection } }] };
      if (statement.includes("static_weekly_v3_publish_draft")) { revision = values[2] + 1; return { rows: [{ result: { revision, data: { publication_id: publicationId, version_id: versionId, effective_start: "2026-10-05" } } }] }; }
      if (statement.includes("static_weekly_v3_create_draft")) { revision = values[5] + 1; return { rows: [{ result: { revision, data: { version_id: versionId, draft_revision: 1, effective_start: values[0] } } }] }; }
      if (statement.includes("static_weekly_v3_update_draft")) { revision = values[5] + 1; return { rows: [{ result: { revision, data: { version_id: values[0], draft_revision: values[4] + 1 } } }] }; }
      if (statement.includes("static_weekly_v3_apply_exception")) {
        const key = values[10];
        if (mutations.has(key)) return { rows: [{ result: mutations.get(key) }] };
        if (values[8] !== revision) throw Object.assign(new Error("authority revision conflict"), { code: "static_weekly_control_plane_revision_conflict" });
        mutationAttempts += 1;
        if (failMutationAt === mutationAttempts) throw Object.assign(new Error("infeasible day change"), { code: "static_weekly_control_plane_compiler_rejected" });
        revision += 1;
        const result = { revision, data: { exception_id: `exception-${revision}` } };
        mutations.set(key, result);
        return { rows: [{ result }] };
      }
      if (statement.includes("static_weekly_v4_mark_employee_departed")) { revision = values[2] + 1; return { rows: [{ result: { revision, data: { slot_id: values[0] } } }] }; }
      if (statement.includes("static_weekly_v4_replace_employee")) { revision = values[3] + 1; return { rows: [{ result: { revision, data: { new_employee_name: values[1] } } }] }; }
      if (statement.includes("static_weekly_v8_restore_existing_employee") || statement.includes("static_weekly_v9_fill_vacant_roster_slot")) {
        if (priorRoster || mutations.has(values[7])) return {rows:[{result:priorRoster || mutations.get(values[7])}]};
        assert.equal(values[5],revision,'roster writer sees lock-held expected revision');
        revision = values[5] + 1;
        const result = { revision, data: { source_id: values[0], slot_id: values[1], effective_start: values[3], phone_assignment: null,
          ...(statement.includes('restore_existing') ? {employee_id:values[2],history_preserved:true} : {new_employee_name:values[2]}),
          completion_mode:published?'projection_required':'mutation_only',original_publication_id:published?publicationId:null } };
        mutations.set(values[7],result);return {rows:[{result}]};
      }
      if (statement.includes("static_weekly_v9_read_completed_roster_change")) {
        const original=priorRoster || mutations.get(values[1]);
        return {rows:[{result:completedRoster || (original?.data?.completion_mode==='mutation_only'?original:null)}]};
      }
      if (statement.includes("static_weekly_v8_vacate_roster_slot")) {
        if (priorVacancy || mutations.has(values[7])) return { rows: [{ result: priorVacancy || mutations.get(values[7]) }] };
        revision = values[5] + 1;
        const result = { revision, data: { source_id: values[0], slot_id: values[1], former_employee_id: values[2], effective_start: values[3], replacement_employee_id: null, completion_mode: published ? "projection_required" : "mutation_only", original_publication_id: published ? publicationId : null } };
        mutations.set(values[7], result); return { rows: [{ result }] };
      }
      if (statement.includes("static_weekly_v8_read_completed_vacancy")) {
        const original = priorVacancy || mutations.get(values[1]);
        return { rows: [{ result: completedVacancy || (original?.data?.completion_mode === "mutation_only" ? original : null) }] };
      }
      if (statement.includes("static_weekly_v7_create_vacant_roster_slot")) { revision = values[2] + 1; return { rows: [{ result: { revision, data: { slot_id: values[0], slot_label: values[1], vacant: true } } }] }; }
      if (statement.includes("static_weekly_v8_materialize_lunch_document")) {
        if (failLunch) throw new Error("lunch persistence failed");
        lunchDocumentIdentity = values[1].document_identity;
        return {rows:[{result:{ok:true,persistence_status:"PERSISTED",projection_id:values[0],
          document_identity:values[1].document_identity}}]};
      }
      if (statement.includes("static_weekly_v8_read_lunch_document")) {
        return {rows:[{result:lunchReadOverride || {persistence_status:"PERSISTED",
          projection_id:projection?.projection_id,document_identity:lunchDocumentIdentity}}]};
      }
      if (statement.includes("static_weekly_v3_materialize_projection")) {
        const key = values[10];
        if (materializations.has(key)) return { rows: [{ result: materializations.get(key) }] };
        if (values[8] !== revision) throw Object.assign(new Error("authority revision conflict"), { code: "static_weekly_control_plane_revision_conflict" });
        revision += 1;
        projection = { projection_id: `projection-${revision}`, publication_id: values[0], week_start: values[1], assignments: [{ work_id: "work-a" }] };
        const result = { operation: "materialize_projection", revision, data: { projection_id: projection.projection_id, publication_id: values[0], week_start: values[1] } };
        materializations.set(key, result);
        projectionSnapshots.set(key, projection);
        return { rows: [{ result }] };
      }
      return { rows: [] };
    },
    release() {},
  };
  return { database: { async connect() { return client; } }, queries, revision: () => revision, commits: () => commits, mutationAttempts: () => mutationAttempts, heartbeatAttempts: () => heartbeatAttempts };
}

function controlPlaneFor(authority, compiler = async () => acceptedProjection, options = {}) {
  return createStaticWeeklyControlPlane({
    database: authority.database,
    compiler,
    initializeSolver: async () => solverIdentity,
    getSolverReadiness: () => ({ state: "ready", available: true, identity: solverIdentity }),
    ...options,
  });
}

let admittedConnections = 0;
let maximumAdmittedConnections = 0;
let startedSnapshotReads = 0;
let releaseSnapshotReads;
const snapshotReadGate = new Promise((resolve) => { releaseSnapshotReads = resolve; });
const healthReserveDatabase = {
  async connect() {
    admittedConnections += 1;
    maximumAdmittedConnections = Math.max(maximumAdmittedConnections, admittedConnections);
    let released = false;
    return {
      async query(statement, values = []) {
        if (statement.includes("static_weekly_v3_authority_health")) return { rows: [{ result: { ready: true } }] };
        if (statement.includes("static_weekly_v4_day_changes_health")) return { rows: [{ result: { ready: true } }] };
        if (statement.includes("static_weekly_initial_fill_slots")) return { rows: [{ result: [] }] };
        if (statement.includes("static_weekly_v3_read_manager_snapshot")) {
          startedSnapshotReads += 1;
          await snapshotReadGate;
          return { rows: [{ result: { week_start: values[0], authority_revision: 0 } }] };
        }
        return { rows: [] };
      },
      release() {
        if (released) return;
        released = true;
        admittedConnections -= 1;
      },
    };
  },
};
const healthReserveControlPlane = createStaticWeeklyControlPlane({
  database: healthReserveDatabase,
  compiler: async () => acceptedProjection,
  initializeSolver: async () => solverIdentity,
  getSolverReadiness: () => ({ state: "ready", available: true, identity: solverIdentity }),
});
const blockedSnapshots = Array.from({ length: 4 }, (_, index) => healthReserveControlPlane.getManagerSnapshot({
  manager,
  weekStart: "2026-10-05",
  idempotencyKey: `health-reserve-${index}`,
}));
for (let attempt = 0; attempt < 1_000 && startedSnapshotReads < 3; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 1));
assert.equal(startedSnapshotReads, 3, "ordinary operations admit at most three concurrent database transactions");
const healthDuringContention = await Promise.race([
  healthReserveControlPlane.health(),
  new Promise((_, reject) => setTimeout(() => reject(new Error("reserved health transaction timed out")), 1_000)),
]);
assert.equal(healthDuringContention.ready, true, "liveness retains a database connection while ordinary operations are queued");
assert.equal(startedSnapshotReads, 3, "the fourth ordinary operation waits outside the database pool");
assert.equal(maximumAdmittedConnections, 4, "three ordinary operations plus one health check use the four-connection pool");
releaseSnapshotReads();
await Promise.all(blockedSnapshots);
assert.equal(startedSnapshotReads, 4, "the queued operation enters only after an admitted transaction releases its connection");

let healthConnections = 0;
let maximumHealthConnections = 0;
let healthPoolWaiters = 0;
const boundedHealthQueries = [];
let releaseHeldHealth;
let heldHealthStarted;
const heldHealthGate = new Promise((resolve) => { releaseHeldHealth = resolve; });
const heldHealthStartedGate = new Promise((resolve) => { heldHealthStarted = resolve; });
const boundedHealthDatabase = {
  async connect() {
    healthConnections += 1;
    maximumHealthConnections = Math.max(maximumHealthConnections, healthConnections);
    if (healthConnections > 4) healthPoolWaiters += 1;
    let released = false;
    return {
      async query(statement) {
        boundedHealthQueries.push(statement);
        if (statement.includes("static_weekly_v3_authority_health")) {
          heldHealthStarted();
          await heldHealthGate;
          return { rows: [{ result: { ready: true } }] };
        }
        if (statement.includes("static_weekly_v4_day_changes_health")) return { rows: [{ result: { ready: true } }] };
        if (statement.includes("static_weekly_initial_fill_slots")) return { rows: [{ result: [] }] };
        return { rows: [] };
      },
      release() {
        if (released) return;
        released = true;
        healthConnections -= 1;
      },
    };
  },
  async end() {},
};
const boundedHealthControlPlane = createStaticWeeklyControlPlane({
  database: boundedHealthDatabase,
  compiler: async () => acceptedProjection,
  initializeSolver: async () => solverIdentity,
  getSolverReadiness: () => ({ state: "ready", available: true, identity: solverIdentity }),
});
const concurrentHealthChecks = Array.from({ length: 21 }, () => boundedHealthControlPlane.health());
await heldHealthStartedGate;
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(maximumHealthConnections, 1, "concurrent health probes coalesce onto one reserved database transaction");
assert.equal(healthPoolWaiters, 0, "concurrent health probes cannot create a database-pool FIFO");
assert.equal(boundedHealthQueries.includes("set local statement_timeout = '5000ms'"), true, "the admitted health transaction has its own bounded database deadline");
let boundedHealthCloseSettled = false;
const boundedHealthClose = boundedHealthControlPlane.close().then(() => { boundedHealthCloseSettled = true; });
await new Promise((resolve) => setTimeout(resolve, 10));
assert.equal(boundedHealthCloseSettled, false, "shutdown tracks the one admitted health transaction before closing the pool");
await assert.rejects(() => boundedHealthControlPlane.health(), /closing/i, "shutdown rejects new health admission");
releaseHeldHealth();
await Promise.all(concurrentHealthChecks);
await boundedHealthClose;
assert.equal(healthConnections, 0, "the tracked health transaction releases its connection before shutdown completes");

const keepaliveAuthority = createAuthorityDatabase();
const keepaliveControlPlane = controlPlaneFor(keepaliveAuthority, async () => {
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 30));
  return acceptedProjection;
}, { transactionKeepaliveMs: 5 });
const slowInitialDraft = await keepaliveControlPlane.createInitialDraft({
  manager,
  sourceId: authoritySourceId,
  effectiveStart: "2026-10-05",
  expectedRevision: 0,
  idempotencyKey: "slow-initial-draft",
});
assert.equal(slowInitialDraft.revision, 1, "a bounded slow compiler still creates one initial draft");
assert.equal(keepaliveAuthority.heartbeatAttempts() >= 2, true, "a bounded slow compiler keeps its atomic database transaction active");
const keepaliveSourceIndex = keepaliveAuthority.queries.findIndex((entry) => entry.statement.includes("static_weekly_v3_read_authority_source"));
assert.deepEqual(
  keepaliveAuthority.queries[keepaliveSourceIndex].values,
  [authoritySourceId, "2026-10-05"],
  "first-draft source reads must hydrate the registered vacancy-capable template for the exact effective week",
);
const keepaliveWriteIndex = keepaliveAuthority.queries.findIndex((entry) => entry.statement.includes("static_weekly_v3_create_draft"));
const keepaliveIndexes = keepaliveAuthority.queries.map((entry, index) => entry.statement === "select 1" ? index : -1).filter((index) => index >= 0);
assert.equal(keepaliveIndexes.every((index) => index > keepaliveSourceIndex && index < keepaliveWriteIndex), true, "only the bounded solver interval receives read-only transaction keepalives");
assert.equal(keepaliveAuthority.commits(), 1, "a slow initial draft still commits exactly once");

const preparedKeepaliveAuthority = createAuthorityDatabase();
let preparedCompilerCalls = 0;
let rawCompilerCalls = 0;
const preparedKeepaliveControlPlane = controlPlaneFor(preparedKeepaliveAuthority, async () => {
  rawCompilerCalls += 1;
  return acceptedProjection;
}, {
  compilerPreparer: async (_input, preparation) => {
    preparedCompilerCalls += 1;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 30));
    return createStaticWeeklyDraftRpcInput({
      result: acceptedProjection,
      expectedRevision: preparation.expectedRevision,
      actor: preparation.actor,
    });
  },
  transactionKeepaliveMs: 5,
});
const preparedSlowInitialDraft = await preparedKeepaliveControlPlane.createInitialDraft({
  manager,
  sourceId: authoritySourceId,
  effectiveStart: "2026-10-05",
  expectedRevision: 0,
  idempotencyKey: "slow-prepared-initial-draft",
});
assert.equal(preparedSlowInitialDraft.revision, 1, "a bounded slow isolated adapter creates one initial draft");
assert.equal(preparedCompilerCalls, 1, "the production-shaped initial draft performs compiler and adapter preparation in one isolated request");
assert.equal(rawCompilerCalls, 0, "the production-shaped initial draft cannot fall back to event-loop-blocking local adapter preparation");
assert.equal(preparedKeepaliveAuthority.heartbeatAttempts() >= 2, true, "the transaction keepalive continues through isolated database-adapter preparation");
assert.equal(preparedKeepaliveAuthority.commits(), 1, "the prepared initial draft commits exactly once");

const refreshAuthority = createAuthorityDatabase({ revision: 11 });
let refreshCompilerInput = null;
const refreshControlPlane = controlPlaneFor(refreshAuthority, async (input) => {
  refreshCompilerInput = structuredClone(input);
  return acceptedProjection;
});
const refreshedDraft = await refreshControlPlane.refreshInitialDraft({
  manager,
  draftVersionId: versionId,
  sourceId: authoritySourceId,
  effectiveStart: "2026-10-05",
  expectedDraftRevision: 1,
  expectedRevision: 11,
  idempotencyKey: "refresh-filled-vacancy-draft",
});
assert.equal(refreshedDraft.revision, 12, "a filled position refresh advances the same draft exactly once");
assert.equal(refreshedDraft.data.draft_revision, 2);
const refreshSourceRead = refreshAuthority.queries.find((entry) => entry.statement.includes("static_weekly_v3_read_authority_source"));
assert.deepEqual(refreshSourceRead.values, [authoritySourceId, "2026-10-05"], "draft refresh hydrates the exact effective roster before recompilation");
assert.equal(refreshCompilerInput.versions[0].id, versionId, "draft refresh recompiles with the existing database version identity");
const refreshWrite = refreshAuthority.queries.find((entry) => entry.statement.includes("static_weekly_v3_update_draft"));
assert.deepEqual(refreshWrite.values.slice(0, 1), [versionId], "draft refresh updates the existing version instead of creating a competing draft");
assert.equal(refreshAuthority.commits(), 1, "draft refresh commits as one bounded transaction");

const failedKeepaliveAuthority = createAuthorityDatabase({ failHeartbeatAt: 1 });
const failedKeepaliveControlPlane = controlPlaneFor(failedKeepaliveAuthority, async () => {
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
  return acceptedProjection;
}, { transactionKeepaliveMs: 5 });
await assert.rejects(() => failedKeepaliveControlPlane.createInitialDraft({
  manager,
  sourceId: authoritySourceId,
  effectiveStart: "2026-10-05",
  expectedRevision: 0,
  idempotencyKey: "failed-initial-draft-keepalive",
}), /transaction keepalive failed/);
assert.equal(failedKeepaliveAuthority.commits(), 0, "a failed transaction keepalive cannot commit a draft");
assert.equal(failedKeepaliveAuthority.revision(), 0, "a failed transaction keepalive leaves authority unchanged");
assert.equal(failedKeepaliveAuthority.queries.at(-1).statement, "rollback", "a failed transaction keepalive rolls back the same transaction");

const lateFailedKeepaliveAuthority = createAuthorityDatabase({ failHeartbeatAt: 1, heartbeatDelayMs: 20 });
const lateFailedKeepaliveControlPlane = controlPlaneFor(lateFailedKeepaliveAuthority, async () => {
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 8));
  return acceptedProjection;
}, { transactionKeepaliveMs: 5 });
await assert.rejects(() => lateFailedKeepaliveControlPlane.createInitialDraft({
  manager,
  sourceId: authoritySourceId,
  effectiveStart: "2026-10-05",
  expectedRevision: 0,
  idempotencyKey: "late-failed-initial-draft-keepalive",
}), /transaction keepalive failed/);
assert.equal(lateFailedKeepaliveAuthority.commits(), 0, "a heartbeat that fails after compilation cannot commit a draft");
assert.equal(lateFailedKeepaliveAuthority.revision(), 0, "a late keepalive failure leaves authority unchanged");
assert.equal(lateFailedKeepaliveAuthority.queries.at(-1).statement, "rollback", "a late keepalive failure rolls back the same transaction");

const interruptedClient = new EventEmitter();
const interruptedQueries = [];
let interruptedReleaseError = null;
const interruptedConnectionError = new Error("Connection terminated unexpectedly");
interruptedClient.query = async (statement) => {
  interruptedQueries.push(statement);
  const registeredInput = compilerInput();
  return { rows: statement.includes("static_weekly_v3_read_authority_source")
    ? [{ result: { source_id: authoritySourceId, compiler_input: { timezone: registeredInput.timezone, slots: registeredInput.slots, proximity: registeredInput.proximity, version: registeredInput.versions[0] }, exceptions: [] } }]
    : [] };
};
interruptedClient.release = (error) => { interruptedReleaseError = error || null; };
const interruptedControlPlane = createStaticWeeklyControlPlane({
  database: { async connect() { return interruptedClient; } },
  compiler: async () => {
    assert.equal(interruptedClient.listenerCount("error") > 0, true, "a checked-out authority client owns an asynchronous connection-error boundary");
    interruptedClient.emit("error", interruptedConnectionError);
    return acceptedProjection;
  },
  initializeSolver: async () => solverIdentity,
  getSolverReadiness: () => ({ state: "ready", available: true, identity: solverIdentity }),
});
await assert.rejects(() => interruptedControlPlane.createInitialDraft({
  manager,
  sourceId: authoritySourceId,
  effectiveStart: "2026-10-05",
  expectedRevision: 0,
  idempotencyKey: "interrupted-initial-draft",
}), (error) => error?.code === "static_weekly_control_plane_database_unavailable" && /The outcome is unknown; check the exact operation status before retrying\./.test(error.message));
assert.equal(interruptedQueries.includes("commit"), false, "an interrupted authority connection cannot commit");
assert.equal(interruptedQueries.at(-1), "rollback", "an interrupted authority transaction attempts rollback before failing closed");
assert.equal(interruptedReleaseError, interruptedConnectionError, "the broken authority client is destroyed instead of returned to the pool");
assert.equal(interruptedClient.listenerCount("error"), 0, "the checked-out client listener is removed at the release boundary");

let rejectedQueryReleaseError = null;
const rejectedQueryError = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
const rejectedQueryClient = {
  async query(statement) {
    if (statement === "begin") throw rejectedQueryError;
    throw rejectedQueryError;
  },
  release(error) { rejectedQueryReleaseError = error || null; },
};
const rejectedQueryControlPlane = createStaticWeeklyControlPlane({
  database: { async connect() { return rejectedQueryClient; } },
  compiler: async () => acceptedProjection,
  initializeSolver: async () => solverIdentity,
  getSolverReadiness: () => ({ state: "ready", available: true, identity: solverIdentity }),
});
await assert.rejects(() => rejectedQueryControlPlane.getManagerSnapshot({ manager, weekStart: "2026-10-05" }),
  (error) => error?.code === "static_weekly_control_plane_database_unavailable");
assert.equal(rejectedQueryReleaseError, rejectedQueryError, "a rejected connection query also destroys the broken client when no separate error event was emitted");

const rejectedConnectError = Object.assign(new Error("timeout exceeded when trying to connect"), { code: "ETIMEDOUT" });
const rejectedConnectControlPlane = createStaticWeeklyControlPlane({
  database: { async connect() { throw rejectedConnectError; } },
  compiler: async () => acceptedProjection,
  initializeSolver: async () => solverIdentity,
  getSolverReadiness: () => ({ state: "ready", available: true, identity: solverIdentity }),
});
await assert.rejects(() => rejectedConnectControlPlane.getManagerSnapshot({ manager, weekStart: "2026-10-05" }),
  (error) => error?.code === "static_weekly_control_plane_database_unavailable" && error?.cause === rejectedConnectError,
  "connection admission failure is normalized before it reaches the HTTP authority boundary");

const authority = createAuthorityDatabase();
const controlPlane = controlPlaneFor(authority);

const applied = await controlPlane.applyException({
  manager,
  exceptionType: "pto",
  serviceDate: "2026-10-06",
  baseVersionId: "60000000-0000-4000-8000-000000000001",
  publicationId: "70000000-0000-4000-8000-000000000001",
  reason: "approved PTO",
  payload: { slotId: "20000000-0000-4000-8000-000000000001" },
  expectedRevision: 0,
  idempotencyKey: "control-plane-pto",
  projectionWeekStart: "2026-10-05",
});
assert.equal(applied.revision, 2, "a successful staffing mutation returns the final projection revision");
assert.equal(applied.data.current_projection.projection_id, "projection-2", "a successful staffing mutation returns the current projection");
assert.deepEqual(authority.queries.map(entry=>entry.statement),["begin", "set local role static_weekly_control_plane", "set local statement_timeout = '60000ms'", "select public.custodial_begin_application_mutation()", "select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1,0))", "select public.custodial_authorize_absence_operations_v1($1,$2,$3,$4,$5,$6,$7) as result", "select public.static_weekly_v4_begin_day_changes($1,$2,$3,$4,$5,$6,$7,$8) as result", "select public.static_weekly_v3_read_publication_source($1,$2) as result", "select public.static_weekly_v3_apply_exception($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as result", "select public.static_weekly_v3_read_publication_source($1,$2) as result", "select public.static_weekly_v3_materialize_projection($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as result", "select public.static_weekly_v8_materialize_lunch_document($1,$2,$3) as result", "select public.static_weekly_v3_read_manager_snapshot($1) as result", "select public.custodial_authorize_absence_operations_v1($1,$2,$3,$4,$5,$6,$7) as result", "select public.static_weekly_v21_reconcile_dependency_changes($1) as result", "commit"],"one original generation fence, authority lock, current delegated checks before and after, complete-action receipt, mutation, lunch and projection share one transaction");
assert.equal(authority.queries.find(q=>q.statement.includes("static_weekly_v3_apply_exception")).values[9], manager.manager_id, "the trusted manager ID is the only actor value passed to PostgreSQL");
assert.equal(authority.queries.find(q=>q.statement.includes("static_weekly_v3_apply_exception")).values.includes(manager.manager_display_name), false, "PostgreSQL must derive the actor name from its manager registry");
assert.match(authority.queries.find(q=>q.statement.includes("static_weekly_v3_materialize_projection")).values[10], /^projection-[0-9a-f]{64}$/, "the projection subcommand uses a derived idempotency key");

const contractor = await controlPlane.applyContractorCapacity({
  manager, serviceDate: "2026-10-06", baseVersionId: versionId, publicationId, slotId: contractorSlot,
  shift: { start: "15:00", end: "24:00" }, lunch: { start: "18:00", end: "19:00" }, reason: "Approved CoverAll help", expectedRevision: applied.revision,
  idempotencyKey: "contractor-capacity-test", projectionWeekStart: "2026-10-05",
});
assert.equal(contractor.revision, 5, "explicit capacity and actual lunch share one atomic batch and final projection");
const materializeCalls = authority.queries.filter((entry) => entry.statement.includes("static_weekly_v3_materialize_projection"));
assert.deepEqual(materializeCalls.map((entry) => entry.values[8]), [1, 4], "multi-call daily changes materialize only after BOTH contractor facts");
assert.deepEqual(authority.queries.find((entry) => entry.statement.includes("static_weekly_v3_apply_exception") && entry.values[0] === "cover_all").values[7].availability.shift, { start: "15:00", end: "24:00" }, "the server preserves an exact midnight-ended employee shift for contractor coverage");

const departed = await controlPlane.markEmployeeDeparted({ manager, slotId: "20000000-0000-4000-8000-000000000001", reason: "Employment turnover", expectedRevision: contractor.revision, idempotencyKey: "departed-employee", projectionWeekStart: "2026-10-05" });
assert.equal(departed.revision, 7, "departure materializes before its transaction commits");
const replacedEmployee = await controlPlane.replaceEmployee({ manager, slotId: "20000000-0000-4000-8000-000000000001", newEmployeeName: "Fresh Employee", reason: "Employment turnover", expectedRevision: departed.revision, idempotencyKey: "replace-employee", projectionWeekStart: "2026-10-05" });
assert.equal(replacedEmployee.revision, 9, "replacement materializes before its transaction commits");
const published = await controlPlane.publishDraft({ manager, draftVersionId: versionId, expectedDraftRevision: 1, expectedRevision: replacedEmployee.revision, idempotencyKey: "publish-week", projectionWeekStart: "2026-10-05" });
assert.equal(published.revision, 11, "publication materializes before its transaction commits");
const reversed = await controlPlane.applyException({ manager, exceptionType: "reverse", serviceDate: "2026-10-06", baseVersionId: versionId, publicationId, reason: "remove day change", payload: { reversesExceptionId: "exception-1" }, reversesExceptionId: "exception-1", expectedRevision: published.revision, idempotencyKey: "reverse-day-change", projectionWeekStart: "2026-10-05" });
assert.equal(reversed.revision, 13, "exception reversals materialize before their transaction commits");

await assert.rejects(() => controlPlane.applyException({
  manager: { ...manager, auth_mode: "operations_first" },
  exceptionType: "pto", serviceDate: "2026-10-06", baseVersionId: "a", publicationId: "b", reason: "no", payload: {}, expectedRevision: 0, idempotencyKey: "rejected", projectionWeekStart: "2026-10-05",
}), /named manager/i);
assert.equal(authority.commits(), 6, "all successful mutations commit exactly once");

const health = await controlPlane.health();
assert.equal(health.ready, true);
assert.equal(health.authority_ready, true);
assert.equal(health.solver.available, true);
assert.equal(JSON.stringify(health).includes("secret"), false, "health responses must expose key state, never key material");

const failedAuthority = createAuthorityDatabase();
const failedControlPlane = controlPlaneFor(failedAuthority, async () => ({ status: "REVIEW", publicationAuthority: "REVIEW", verifier: { ok: false } }));
await assert.rejects(() => failedControlPlane.publishDraft({ manager, draftVersionId: versionId, expectedDraftRevision: 1, expectedRevision: 0, idempotencyKey: "compile-failure", projectionWeekStart: "2026-10-05" }), /publishable verified schedule/i);
assert.equal(failedAuthority.commits(), 0, "a compile failure prevents the staffing/publication mutation transaction from committing");
assert.equal(failedAuthority.revision(), 0, "a compile failure rolls the mutation authority revision back");
assert.equal(failedAuthority.queries.some((entry) => entry.statement.includes("static_weekly_v3_materialize_projection")), false, "a failed compile never reaches projection materialization");
assert.equal(failedAuthority.queries.at(-1).statement, "rollback", "a failed compile rolls back the same database transaction");

const dayChangesAuthority = createAuthorityDatabase();
let dayChangesCompilerCalls = 0;
const dayChangesControlPlane = controlPlaneFor(dayChangesAuthority, async () => { dayChangesCompilerCalls += 1; return acceptedProjection; });
const dayChangesRequest = {
  manager,
  serviceDate: "2026-10-06",
  projectionWeekStart: "2026-10-05",
  publicationId,
  baseVersionId: versionId,
  versionId,
  expectedRevision: 0,
  idempotencyKey: "day-changes-atomic-replay",
  operations: [
    { operation: "exception", exceptionType: "pto", reason: "approved call-out", payload: { slotId: "20000000-0000-4000-8000-000000000001" } },
    { operation: "exception", exceptionType: "daily_absence", reason: "second approved call-out", payload: { slotId: "20000000-0000-4000-8000-000000000002" } },
    { operation: "cover_all", slotId: contractorSlot, shift: { start: "08:00", end: "17:00" }, reason: "approved CoverAll help" },
  ],
};
const dayChanges = await dayChangesControlPlane.applyDayChanges(dayChangesRequest);
assert.equal(dayChanges.operation, "apply_day_changes");
assert.equal(dayChanges.revision, 4, "one daily batch advances two absences, one CoverAll call, and one final projection");
assert.equal(dayChanges.data.mutations.length, 3, "the batch returns every applied daily mutation");
assert.equal(dayChanges.data.current_projection.projection_id, "projection-4");
assert.equal(dayChangesCompilerCalls, 1, "the complete daily operation set compiles exactly once");
const dayChangesLockIndex = dayChangesAuthority.queries.findIndex((entry) => entry.statement.includes("pg_advisory_xact_lock"));
const dayChangesGateIndex = dayChangesAuthority.queries.findIndex((entry) => entry.statement.includes("static_weekly_v4_begin_day_changes"));
assert.equal(dayChangesLockIndex > 1 && dayChangesLockIndex < dayChangesGateIndex, true, "the batch acquires its transaction lock in a completed statement before the receipt gate takes a snapshot");
assert.equal(dayChangesAuthority.queries.filter((entry) => entry.statement.includes("static_weekly_v4_begin_day_changes")).length, 1, "a batch reaches the database-authoritative recognition gate before source reads");
assert.equal(dayChangesAuthority.queries.filter((entry) => entry.statement.includes("static_weekly_v3_materialize_projection")).length, 1, "the complete daily operation set materializes exactly once");
const dayChangeCommands = dayChangesAuthority.queries.filter((entry) => entry.statement.includes("static_weekly_v3_apply_exception"));
assert.deepEqual(dayChangeCommands.map((entry) => entry.values[8]), [0, 1, 2], "batch child mutations advance from one shared expected revision");
assert.equal(dayChangeCommands.every((entry) => entry.values[4] === versionId && entry.values[5] === publicationId), true, "every batch child mutation is bound to the requested published version");
assert.match(dayChangeCommands[0].values[10], /^day-change-[0-9a-f]{64}$/, "batch child mutations receive deterministic derived idempotency keys");
const dayChangesReplay = await dayChangesControlPlane.applyDayChanges(dayChangesRequest);
assert.deepEqual(dayChangesReplay, dayChanges, "replaying an accepted daily batch returns the same result");
assert.equal(dayChangesAuthority.mutationAttempts(), 3, "replaying a daily batch does not apply any child mutation again");
assert.equal(dayChangesAuthority.revision(), 4, "replaying a daily batch does not advance authority revision");
const replayQueries = dayChangesAuthority.queries.slice(dayChangesAuthority.queries.findLastIndex((entry) => entry.statement === "begin"));
assert.deepEqual(replayQueries.map((entry) => entry.statement), ["begin", "set local role static_weekly_control_plane", "set local statement_timeout = '60000ms'", "select public.custodial_begin_application_mutation()", "select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1,0))", "select public.custodial_authorize_absence_operations_v1($1,$2,$3,$4,$5,$6,$7) as result", "select public.static_weekly_v4_begin_day_changes($1,$2,$3,$4,$5,$6,$7,$8) as result", "select public.static_weekly_v21_reconcile_dependency_changes($1) as result", "commit"], "accepted whole-action replay is generation-fenced and authority-locked; its immutable receipt is preserved and current future validity is checked before commit");

const invalidDayChangesAuthority = createAuthorityDatabase();
await assert.rejects(() => controlPlaneFor(invalidDayChangesAuthority).applyDayChanges({
  ...dayChangesRequest,
  operations: [{ operation: "cover_all", slotId: "unregistered-contractor", reason: "invalid CoverAll request" }],
}), /not registered contractor capacity/i);
assert.equal(invalidDayChangesAuthority.commits(), 0, "an invalid operation anywhere in a daily batch commits nothing");
assert.equal(invalidDayChangesAuthority.mutationAttempts(), 0, "every daily operation is validated before the first batch mutation");
assert.equal(invalidDayChangesAuthority.revision(), 0);

const failedDayChangesAuthority = createAuthorityDatabase({ failMutationAt: 2 });
await assert.rejects(() => controlPlaneFor(failedDayChangesAuthority).applyDayChanges(dayChangesRequest), /infeasible day change/i);
assert.equal(failedDayChangesAuthority.commits(), 0, "a later daily mutation failure rolls back the accepted prefix");
assert.equal(failedDayChangesAuthority.revision(), 0, "a later daily mutation failure leaves no partial authority revision");
assert.equal(failedDayChangesAuthority.queries.some((entry) => entry.statement.includes("static_weekly_v3_materialize_projection")), false, "a failed daily batch never materializes a prefix");

const concurrentDayChangesAuthority = createAuthorityDatabase({ revision: 1 });
await assert.rejects(() => controlPlaneFor(concurrentDayChangesAuthority).applyDayChanges(dayChangesRequest), /revision conflict/i);
assert.equal(concurrentDayChangesAuthority.commits(), 0, "a stale expected revision commits no daily mutation");
assert.equal(concurrentDayChangesAuthority.revision(), 1, "a stale expected revision preserves the concurrent authority state");

const versionMismatchAuthority = createAuthorityDatabase();
await assert.rejects(() => controlPlaneFor(versionMismatchAuthority).applyDayChanges({ ...dayChangesRequest, versionId: "60000000-0000-4000-8000-000000000099" }), /one published schedule version/i);
assert.equal(versionMismatchAuthority.commits(), 0, "a mismatched version is rejected before any daily mutation commits");
assert.equal(versionMismatchAuthority.mutationAttempts(), 0);

const recoveryAuthority = createAuthorityDatabase({ revision: 12 });
const recoveryControlPlane = controlPlaneFor(recoveryAuthority);
const rebuilt = await recoveryControlPlane.rebuildCurrentProjection({ manager, weekStart: "2026-10-05", expectedRevision: 12, idempotencyKey: "rebuild-stale-projection" });
const rebuiltRetry = await recoveryControlPlane.rebuildCurrentProjection({ manager, weekStart: "2026-10-05", expectedRevision: 12, idempotencyKey: "rebuild-stale-projection" });
assert.equal(rebuilt.revision, 13, "rebuild-only recovery returns its final projection authority revision");
assert.deepEqual(rebuiltRetry, rebuilt, "rebuild-only recovery retries idempotently with no staffing replay");
assert.equal(recoveryAuthority.queries.some((entry) => /static_weekly_v3_apply_exception|static_weekly_v4_mark_employee_departed|static_weekly_v4_replace_employee/.test(entry.statement)), false, "rebuild-only recovery does not replay turnover or exceptions");

const snapshotAuthority = createAuthorityDatabase({ revision: 7 });
const snapshotControlPlane = controlPlaneFor(snapshotAuthority);
const snapshot = await snapshotControlPlane.getManagerSnapshot({ manager, weekStart: "2026-10-05" });
assert.equal(snapshot.authority_revision, 7);
assert.deepEqual(snapshotAuthority.queries.map((entry) => entry.statement), ["begin", "set local role static_weekly_control_plane", "set local statement_timeout = '60000ms'", "select public.custodial_begin_application_mutation()", "select public.static_weekly_v3_read_manager_snapshot($1) as result", "select public.static_weekly_v3_read_publication_source($1,$2) as result", "commit"], "Current snapshot validates its actual publication source in the same bounded transaction");
assert.deepEqual(snapshotAuthority.queries.find(entry=>entry.statement.includes("static_weekly_v3_read_publication_source")).values,[publicationId,"2026-10-05"],"Publication lookup is bound to the exact snapshot identity and requested frame");
const datedSnapshot = await snapshotControlPlane.getManagerSnapshot({ manager, weekStart: "2026-10-06" });
assert.equal(datedSnapshot.week_start, "2026-10-06", "read-only manager snapshots accept the requested service date for fixed manual publication frames");
assert.equal(snapshotAuthority.revision(), 7);
assert.equal(snapshotAuthority.mutationAttempts(), 0, "a dated snapshot never changes the approved schedule");
const nonMondayProjectionAuthority = createAuthorityDatabase({ revision: 7 });
await assert.rejects(() => controlPlaneFor(nonMondayProjectionAuthority).materializeProjection({
  manager, publicationId, serviceDate: "2026-10-06", expectedRevision: 7, idempotencyKey: "reject-non-monday-generic-projection",
}), /Monday-aligned/i, "generic projection mutations still reject non-Monday week identity after reading their authoritative source type");
assert.equal(nonMondayProjectionAuthority.commits(), 0);
assert.equal(nonMondayProjectionAuthority.mutationAttempts(), 0);
assert.equal(nonMondayProjectionAuthority.queries.some(entry => entry.statement.includes("static_weekly_v3_materialize_projection")), false);

const previewAuthority = createAuthorityDatabase({ revision: 7 });
let previewBasis = null;
const { RECURRING_DECISION_SCHEMA, RECURRING_IMPLEMENTATION_DIGEST } = await import('../src/static-weekly-recurring-preview.js');
// The injected candidate is a transaction-boundary mock, not a solver proof.
// Mirror only the sibling shape that CP must bind; the separate owning test
// exercises construction from fresh seven-day terminal evidence.
const syntheticSiblingFor=candidate=>{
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
};
const syntheticMorningSiblingFor=candidate=>{
 const late=candidate.weekCommitment;
 const facts={sourceBasisDigest:'a'.repeat(64),originalSourceDigest:candidate.publishedSourceDigest,
  candidateSourceDigest:late.sourceDigest,targetEffectiveDate:candidate.effectiveDate,
  targetCalendarReceiptDigest:'b'.repeat(64),
  days:Array.from({length:7},(_,dayOfWeek)=>({dayOfWeek,contractDigest:'c'.repeat(64),metrics:{coverage:[0]},
   selection:[{workId:`synthetic-morning-${dayOfWeek}`,slotId:'synthetic'}],
   terminalOptima:Array.from({length:6},(_,index)=>({name:`synthetic-${index}`,
    modelDigest:'d'.repeat(64),lpDigest:'e'.repeat(64),primitiveObjective:0,originalObjective:0}))}))};
 const body={schema:'custodial.recurring-morning-combined-commitment.v1',scope:RECURRING_MORNING_SCOPE,
  status:'PROVEN_CANDIDATE_ONLY',sourceId:candidate.sourceId,publicationId:candidate.publicationId,
  authorityRevision:candidate.authorityRevision,effectiveWeek:candidate.effectiveDate,
  publishedSourceDigest:candidate.publishedSourceDigest,managerSnapshotDigest:candidate.managerSnapshotDigest,
  readbackPatternDigest:candidate.readbackPatternDigest,originalMorningSourceDigest:facts.originalSourceDigest,
  morningSourceBasisDigest:facts.sourceBasisDigest,originalMorningSourceSqlDigest:candidate.publishedSourceDigest,
  targetCalendarReceiptDigest:facts.targetCalendarReceiptDigest,targetEffectiveDate:candidate.effectiveDate,
  originalCalendarHeaderDigest:'f'.repeat(64),targetCalendarHeaderDigest:'f'.repeat(64),originalDatedOverlayCount:0,
  datedOverlaysRetainedInOriginalOnly:true,recurringRowsAnchorsAvailabilityAndHistoryPreserved:true,
  morningFacts:facts,morningFactsDigest:contentDigest(facts),morningCandidateSourceDigest:late.sourceDigest,
  phaseSourceBasisDigest:late.sourceBasisDigest,lateCommitmentDigest:late.digest,
  finalSourceDigest:late.finalSourceDigest,finalSourceSqlDigest:candidate.candidateSourceDigest,
  finalCanonicalWitnessDigest:late.canonicalHard.witnessDigest,sharedMorningAdmissionBudgetMs:30000,
  originalAnchorsPreserved:true,originalLateReferencePreserved:true,sourceRequiredPlannedMorningOptimum:true,
  openingReadinessProven:false,physicalMinuteFeasibilityClaim:false,acceptedStaticChanged:false,
  datedPriorityChange:false,admitted:false,published:false};
 return {...body,digest:contentDigest(body)};
};
const recurringMockCandidate = (basis) => {
  const decision = { schema: RECURRING_DECISION_SCHEMA, implementationDigest: RECURRING_IMPLEMENTATION_DIGEST,
    effectiveDate: basis.effectiveDate, compilerVersion: 'synthetic-recurring-compiler',
    candidateSourceDigest: postgresJsonbContentDigest(openingActual.source),
    recurringAvailabilityDigest: postgresJsonbContentDigest(openingActual.source.version.slotAvailability),
    geographyDigest: postgresJsonbContentDigest(openingActual.source.proximity),
    assignments: structuredClone(openingActual.result.assignments),
    gaps: { open: structuredClone(openingActual.result.assignments.filter(r=>openingActual.result.open.includes(r.planWorkId))), review: [] },
    fixedLunch: { loans: structuredClone(openingActual.result.lunch.loans), responsibilities: structuredClone(openingActual.result.lunch.responsibilities),
      notificationIntents: structuredClone(openingActual.result.lunch.notification_intents) },
    shiftEnd: null, metrics: structuredClone(openingActual.result.metrics), changes: [] };
  const candidate={ status: "CANDIDATE_ONLY", compilerStatus: "FEASIBLE",
  weekOptimizationScope:RECURRING_PHASE_SCOPE,staffedPositions:7,sourcePatternKind:'UNSPLIT',
  publicationAuthority: "ACCEPTABLE", verifierOk: true, reviewWorkCount: 0,
  sourceId: basis.publishedSource.source_id, publicationId: basis.publishedSource.publication_id,
  authorityRevision: basis.expectedRevision,
  publishedSourceDigest: postgresJsonbContentDigest(basis.publishedSource.compiler_input),
  managerSnapshotDigest: postgresJsonbContentDigest(basis.managerSnapshot),
  fullNineSourceDigest: basis.fullNineSource
    ? postgresJsonbContentDigest(basis.fullNineSource.compiler_input) : null,
  candidateSourceDigest: decision.candidateSourceDigest, readbackPatternDigest: "c".repeat(64),
  phaseSourceBasisDigest: "4".repeat(64),
  modelBasisDigest: "d".repeat(64), assignmentWitnessDigest: "e".repeat(64),
  finalWitnessDigest: "f".repeat(64), weeklyAssignmentsDigest: postgresJsonbContentDigest(decision.assignments),
  metricsDigest: postgresJsonbContentDigest(decision.metrics), lunchFactsDigest: postgresJsonbContentDigest(decision.fixedLunch),
  openWorkDigest: postgresJsonbContentDigest(decision.gaps.open), shiftEndDerivationDigest: postgresJsonbContentDigest(decision.shiftEnd),
  effectiveDate: basis.effectiveDate, compilerVersion: decision.compilerVersion,
  decision, decisionDigest: postgresJsonbContentDigest(decision),
  lunchLoanCount: decision.fixedLunch.loans.length, openWorkCount: decision.gaps.open.length, patternFingerprint: "b".repeat(64),
  changes: [], registrationRequired: true, managerConfirmationRequired: true };
  candidate.weekCommitment=syntheticSiblingFor(candidate);
  candidate.morningOptimizationScope=RECURRING_MORNING_SCOPE;
  candidate.morningSourceBasisDigest='a'.repeat(64);
  candidate.morningCommitment=syntheticMorningSiblingFor(candidate);
  candidate.openingCoverageReport=createOpeningCoverageReport({source:openingActual.source,assignments:decision.assignments,
    lunch:openingActual.result.lunch,context:{publicationId:candidate.publicationId,authorityRevision:candidate.authorityRevision},
    decisionDigest:candidate.decisionDigest});return candidate;
};
const previewControlPlane = controlPlaneFor(previewAuthority, async () => acceptedProjection, {
  recurringCandidatePreparer: async (basis) => {
    previewBasis = basis;
    return recurringMockCandidate(basis);
  },
});
const recurringPreview = await previewControlPlane.previewRecurringStaffing({ manager,
  effectiveStart: "2026-10-05", expectedRevision: 7 });
assert.equal(recurringPreview.status, "CANDIDATE_ONLY");
assert.equal(recurringPreview.source, "AUTHENTICATED_MANAGER_READBACK");
assert.equal(recurringPreview.published, false);
assert.equal(recurringPreview.recurringGeneration, 0);
assert.equal(recurringPreview.morningOptimizationScope,RECURRING_MORNING_SCOPE,
  'synthetic preview includes the current mandatory morning-chain scope');
assert.equal(recurringPreview.morningCommitment.lateCommitmentDigest,recurringPreview.weekCommitment.digest,
  'the synthetic morning-chain sibling binds the complete late sibling');
assert.match(recurringPreview.previewDigest, /^[a-f0-9]{64}$/);
assert.equal(previewBasis.publishedSource.publication_id, publicationId);
assert.equal(previewBasis.managerSnapshot.authority_revision, 7);
assert.equal(previewAuthority.queries.filter((entry) => entry.statement.includes("static_weekly_v3_read_manager_snapshot")).length, 2,
  "preview rechecks the authority revision after the isolated solve");
assert.equal(previewAuthority.commits(), 2, "preview performs only two completed read transactions");
assert.equal(previewAuthority.mutationAttempts(), 0);
for(const mutate of [candidate=>delete candidate.weekCommitment,
 candidate=>delete candidate.morningCommitment,
 candidate=>{candidate.morningCommitment.finalSourceSqlDigest='0'.repeat(64);
  const {digest,...body}=candidate.morningCommitment;candidate.morningCommitment.digest=contentDigest(body);},
 candidate=>{candidate.weekCommitment.days[0].descriptorDigest='0'.repeat(64);},
 candidate=>{candidate.weekCommitment.sourceId='70000000-0000-4000-8000-000000000999';
  const {digest,...body}=candidate.weekCommitment;candidate.weekCommitment.digest=contentDigest(body);}]){
 const denied=controlPlaneFor(createAuthorityDatabase({revision:7}),async()=>acceptedProjection,
  {recurringCandidatePreparer:async basis=>{const candidate=recurringMockCandidate(basis);mutate(candidate);return candidate;}});
 await assert.rejects(()=>denied.previewRecurringStaffing({manager,effectiveStart:'2026-10-05',expectedRevision:7}),
  /complete manager decision/,'missing or forged semantic sibling cannot preview');
 await denied.close();
}
const repairPatternId='70000000-0000-4000-8000-000000000882';
const repairContext={schema:'static-weekly.recurring-repair-basis.v1',state:'REPLACING_INVALID_FUTURE',
 effectivePublicationId:publicationId,patternPublicationId:repairPatternId,patternSourceId:authoritySourceId,
 patternSourceDigest:'d'.repeat(64),effectiveStart:'2026-10-05',authorityRevision:7,
 invalidations:[{invalidationId:'80000000-0000-4000-8000-000000000882',authorityRevision:7,
 effectiveStart:'2026-10-05',effectiveEnd:null,reasonCode:'ROSTER_DEPENDENCY_CHANGED'}],
 managerConfirmationRequired:true,published:false};
const repairTransform=value=>({...value,publication_id:repairPatternId,repair_context:repairContext,
 repair_context_digest:postgresJsonbContentDigest(repairContext)});
const repairCandidate=basis=>{const c={...recurringMockCandidate(basis),publicationId,patternPublicationId:repairPatternId,
 repairContext:structuredClone(basis.publishedSource.repair_context),repairContextDigest:basis.publishedSource.repair_context_digest};
 c.weekCommitment=syntheticSiblingFor(c);
 c.morningCommitment=syntheticMorningSiblingFor(c);
 c.openingCoverageReport=createOpeningCoverageReport({source:openingActual.source,assignments:c.decision.assignments,
  lunch:openingActual.result.lunch,context:{publicationId,authorityRevision:c.authorityRevision},decisionDigest:c.decisionDigest});return c;};
const repairDatabase=createAuthorityDatabase({revision:7,previewSourceTransform:repairTransform});
const repairPlane=controlPlaneFor(repairDatabase,async()=>acceptedProjection,{recurringCandidatePreparer:async basis=>repairCandidate(basis)});
const repairedPreview=await repairPlane.previewRecurringStaffing({manager,effectiveStart:'2026-10-05',expectedRevision:7});
assert.equal(repairedPreview.publicationId,publicationId,'repair CAS binds invalidated effective winner');
assert.equal(repairedPreview.patternPublicationId,repairPatternId,'repair keeps old pattern provenance distinct');
assert.deepEqual(repairedPreview.repairContext,repairContext);
assert.equal(repairedPreview.published,false);assert.equal(repairedPreview.affectedPhonesUpdated,false);
assert.equal(repairDatabase.mutationAttempts(),0);
assert.ok(!repairDatabase.queries.some(row=>row.statement.includes('static_weekly_v3_read_publication_source')),
 'repair uses explicit authenticated basis, never an ordinary fallback to old publication');
await repairPlane.close();
for(const mutate of [candidate=>delete candidate.repairContext,
 candidate=>{candidate.repairContext.patternSourceDigest='e'.repeat(64);candidate.repairContextDigest=postgresJsonbContentDigest(candidate.repairContext);},
 candidate=>candidate.publicationId=repairPatternId]){
 const hostile=controlPlaneFor(createAuthorityDatabase({revision:7,previewSourceTransform:repairTransform}),
  async()=>acceptedProjection,{recurringCandidatePreparer:async basis=>{const c=repairCandidate(basis);mutate(c);return c;}});
 await assert.rejects(()=>hostile.previewRecurringStaffing({manager,effectiveStart:'2026-10-05',expectedRevision:7}),
  /complete manager decision|exact source and revision/);
 await hostile.close();
}
const forgedPreviewAuthority = createAuthorityDatabase({ revision: 7 });
const forgedPreviewControlPlane = controlPlaneFor(forgedPreviewAuthority,
  async () => acceptedProjection, { recurringCandidatePreparer: async (basis) => ({
    ...recurringMockCandidate(basis), publishedSourceDigest: "0".repeat(64),
  }) });
await assert.rejects(() => forgedPreviewControlPlane.previewRecurringStaffing({ manager,
  effectiveStart: "2026-10-05", expectedRevision: 7 }),
  /exact authority inputs and verified decision/,
  "matching source IDs cannot substitute for the exact immutable source bytes");
const missingLunchControlPlane = controlPlaneFor(createAuthorityDatabase({ revision: 7 }),
  async () => acceptedProjection, { recurringCandidatePreparer: async (basis) => ({
    ...recurringMockCandidate(basis), lunchFactsDigest: null,
  }) });
await assert.rejects(() => missingLunchControlPlane.previewRecurringStaffing({ manager,
  effectiveStart: "2026-10-05", expectedRevision: 7 }),
  /exact authority inputs and verified decision/,
  "a preview without verified lunch coverage cannot reach manager confirmation");
const missingDecisionControlPlane = controlPlaneFor(createAuthorityDatabase({ revision: 7 }),
  async () => acceptedProjection, { recurringCandidatePreparer: async (basis) => ({
    ...recurringMockCandidate(basis), decision: null,
  }) });
await assert.rejects(() => missingDecisionControlPlane.previewRecurringStaffing({ manager,
  effectiveStart: "2026-10-05", expectedRevision: 7 }), /complete manager decision/,
  "opaque hashes without the complete display payload are not a confirmable preview");
const alteredDecisionControlPlane = controlPlaneFor(createAuthorityDatabase({ revision: 7 }),
  async () => acceptedProjection, { recurringCandidatePreparer: async (basis) => {
    const candidate = recurringMockCandidate(basis);
    candidate.decision.fixedLunch.loans[0].id = 'different-lunch';
    candidate.decisionDigest = postgresJsonbContentDigest(candidate.decision);
    return candidate;
  } });
await assert.rejects(() => alteredDecisionControlPlane.previewRecurringStaffing({ manager,
  effectiveStart: "2026-10-05", expectedRevision: 7 }), /complete manager decision/,
  "a recomputed display digest cannot substitute a different verified lunch result");
await assert.rejects(() => previewControlPlane.previewRecurringStaffing({ manager,
  effectiveStart: "2026-10-05", expectedRevision: 6 }), /roster changed before preview/);
await assert.rejects(() => previewControlPlane.previewRecurringStaffing({ manager,
  effectiveStart: "2026-10-05", expectedRevision: 7,
  fullNineSourceId: "33333333-3333-4333-8333-333333333333" }),
  /exact approved registered source/, "a browser cannot select an unrelated nine-position source");
const previewRaceAuthority = createAuthorityDatabase({ revision: 9 });
let previewRaceControlPlane;
previewRaceControlPlane = controlPlaneFor(previewRaceAuthority, async () => acceptedProjection, {
  recurringCandidatePreparer: async (basis) => {
    await previewRaceControlPlane.createVacantRosterSlot({ manager,
      slotId: "20000000-0000-4000-8000-000000000098", slotLabel: "Synthetic concurrent vacancy",
      expectedRevision: 9, idempotencyKey: "concurrent-preview-vacancy" });
    return recurringMockCandidate(basis);
  },
});
await assert.rejects(() => previewRaceControlPlane.previewRecurringStaffing({ manager,
  effectiveStart: "2026-10-05", expectedRevision: 9 }), /roster changed during preview/,
"a concurrent accepted roster change invalidates the completed isolated preview");

const generationRaceControlPlane = controlPlaneFor(createAuthorityDatabase({ revision: 7, generationValues: [4, 5] }),
  async () => acceptedProjection, { recurringCandidatePreparer: async (basis) => recurringMockCandidate(basis) });
await assert.rejects(() => generationRaceControlPlane.previewRecurringStaffing({ manager,
  effectiveStart: "2026-10-05", expectedRevision: 7 }), /roster changed during preview/,
  "semantic employee change invalidates preview even without a global revision change");
for (const value of [null, undefined, false, '', -1, 1.5, '9007199254740992']) {
  const unavailable = controlPlaneFor(createAuthorityDatabase({ revision: 7, generationValues: [value] }),
    async () => acceptedProjection, { recurringCandidatePreparer: async () => assert.fail('missing generation must fail before compilation') });
  await assert.rejects(() => unavailable.previewRecurringStaffing({ manager,
    effectiveStart: "2026-10-05", expectedRevision: 7 }), /generation is unavailable/);
  await unavailable.close();
}
await generationRaceControlPlane.close();

const restoreAuthority = createAuthorityDatabase();
const restoreControlPlane = controlPlaneFor(restoreAuthority);
const restoredExisting = await restoreControlPlane.restoreExistingEmployee({ manager, sourceId: "50000000-0000-4000-8000-000000000093", slotId: "5d2d2a0e-230f-5b03-9867-2e4c2826871f", employeeId: "4f501293-2973-46ba-bf83-34d440d60407", effectiveStart: "2026-10-05", reason: "Owner-approved restoration of existing employee identity", expectedRevision: 0, idempotencyKey: "restore-existing-gregory" });
assert.equal(restoredExisting.revision, 2);
assert.equal(restoredExisting.data.employee_id, "4f501293-2973-46ba-bf83-34d440d60407");
assert.equal(restoredExisting.data.history_preserved, true);
assert.equal(restoredExisting.data.phone_assignment, null);
assert.ok(restoreAuthority.queries.some(entry=>entry.statement.includes('static_weekly_v8_materialize_lunch_document')),
 "existing-employee restoration completes projection and lunch without inventing identity or phone assignment");
assert.equal(restoreAuthority.queries.at(-1).statement,'commit');

// The vacancy API now requires a durable reviewed preparation, not a direct
// writer replay or a mutation-only unpublished success. Keep the real guard.
const missingPreviewAuthority=createAuthorityDatabase(),missingPreviewPlane=controlPlaneFor(missingPreviewAuthority);
await assert.rejects(missingPreviewPlane.vacateRosterSlot({manager,sourceId:authoritySourceId,
  slotId:'20000000-0000-4000-8000-000000000099',employeeId:'40000000-0000-4000-8000-000000000093',
  effectiveStart:'2026-10-05',reason:'Synthetic vacancy',expectedRevision:0,idempotencyKey:'missing-reviewed-preview'}),
  {code:'static_weekly_vacancy_reviewed_preview_required'});
assert.equal(missingPreviewAuthority.queries.length,0,'missing reviewed hash refuses before any SQL');
await missingPreviewPlane.close();
// Explicitly synthetic complete fixtures use the same normal compiler,
// projection/lunch adapter and strict pure preview producer. No SQL/MAIN or
// live roster qualification is claimed by this recording-client member.
const reviewedSlots=['20000000-0000-4000-8000-000000000011','20000000-0000-4000-8000-000000000012'];
const reviewedPeople=['40000000-0000-4000-8000-000000000011','40000000-0000-4000-8000-000000000012'];
const replacements={'slot-a':reviewedSlots[0],'person-a':reviewedPeople[0],
  'location-a':'30000000-0000-4000-8000-000000000011','work-a':'80000000-0000-4000-8000-000000000011',
  'version-a':versionId,'publication-a':publicationId};
let reviewedBaseline=JSON.parse(JSON.stringify(compilerInput(),(_key,value)=>typeof value==='string'&&Object.hasOwn(replacements,value)?replacements[value]:value));
reviewedBaseline.slots.push({...structuredClone(reviewedBaseline.slots[0]),id:reviewedSlots[1],label:'Synthetic retained worker',
  incumbencies:[{personId:reviewedPeople[1],displayName:'Synthetic retained worker',effectiveStart:'2020-01-01',effectiveEnd:null}]});
reviewedBaseline.versions[0].slotAvailability.push({...structuredClone(reviewedBaseline.versions[0].slotAvailability[0]),slotId:reviewedSlots[1]});
reviewedBaseline.versions[0].assignments[0].ownerSlotId=reviewedSlots[1];
reviewedBaseline.versions[0].vacancyCapableSlotIds=[reviewedSlots[0]];
reviewedBaseline.versions[0].vacantSlotIds=[];
const reviewedPost=structuredClone(reviewedBaseline);reviewedPost.slots[0].incumbencies=[];
reviewedPost.versions[0].vacantSlotIds=[reviewedSlots[0]];
reviewedPost.versions[0].slotAvailability.find(entry=>entry.slotId===reviewedSlots[0]).status='vacant_unfilled';
const reviewedRequest={source_id:authoritySourceId,slot_id:reviewedSlots[0],employee_id:reviewedPeople[0],
  effective_start:'2026-10-05',reason:'Synthetic reviewed vacancy',expected_revision:0,idempotency_key:'reviewed-vacancy-source-only'};
const reviewedResult=await compileStaticWeeklySchedule(reviewedPost);
assert.equal(reviewedResult.status,'FEASIBLE');assert.equal(reviewedResult.verifier.ok,true);
const reviewedActor={managerId:manager.manager_id,managerName:manager.manager_display_name,idempotencyKey:projectionKey(reviewedRequest.idempotency_key)};
const reviewedPreparation={kind:'projection',publicationId,expectedRevision:1,actor:reviewedActor};
const reviewedProjection=()=>createStaticWeeklyProjectionWithLunchRpcInput({result:reviewedResult,publicationId,expectedRevision:1,actor:reviewedActor});
const reviewedFirst={input:reviewedPost,preparation:reviewedPreparation,projection:reviewedProjection()},
  reviewedSecond={input:reviewedPost,preparation:reviewedPreparation,projection:reviewedProjection()};
const reviewedSource=input=>({timezone:input.timezone,slots:structuredClone(input.slots),proximity:structuredClone(input.proximity),version:structuredClone(input.versions[0])});
const reviewedBefore={body:reviewedRequest,details:{registered_compiler_input:reviewedSource(reviewedBaseline),compiler_input:reviewedSource(reviewedBaseline)}};
const reviewedPreview=createVacancyManagerPreview({managerId:manager.manager_id,sourceId:authoritySourceId,
  slotId:reviewedRequest.slot_id,employeeId:reviewedRequest.employee_id,effectiveStart:reviewedRequest.effective_start,
  weekStart:'2026-10-05',expectedRevision:0,idempotencyKey:reviewedRequest.idempotency_key,
  reasonDigest:createHash('sha256').update(reviewedRequest.reason,'utf8').digest('hex'),
  registeredSourceDigest:postgresJsonbContentDigest(reviewedBefore.details.registered_compiler_input),
  currentSourceDigest:postgresJsonbContentDigest(reviewedBefore.details.compiler_input),publicationId,projection:reviewedFirst.projection});
const reviewedProof=await runReviewedVacancyPreparationControlPlaneTests({first:reviewedFirst,second:reviewedSecond,
  preview:reviewedPreview,before:reviewedBefore,baselineInput:reviewedBaseline});
assert.ok(reviewedProof.checks.length>=22,'current reviewed vacancy keeps positive, replay, rollback, denial and cleanup cases');
console.log(JSON.stringify({scope:'SYNTHETIC_COMPLETE_NORMAL_PRODUCER_RECORDING_CLIENT_VACANCY',checks:reviewedProof.checks.length,SQL:false,MAIN_database_claim:false}));

const vacancyAuthority = createAuthorityDatabase();
const vacancyControlPlane = controlPlaneFor(vacancyAuthority);
const vacantSlot = await vacancyControlPlane.createVacantRosterSlot({ manager, slotId: "20000000-0000-4000-8000-000000000099", slotLabel: "Employee 1 schedule position", expectedRevision: 0, idempotencyKey: "create-vacant-position" });
assert.equal(vacantSlot.revision, 1);
assert.equal(vacantSlot.data.vacant, true);
const filledSlot = await vacancyControlPlane.fillVacantRosterSlot({ manager, sourceId:authoritySourceId, slotId: vacantSlot.data.slot_id, newEmployeeName: "New Custodian", effectiveStart: "2026-10-05", reason: "Approved hire", expectedRevision: vacantSlot.revision, idempotencyKey: "fill-vacant-position" });
assert.equal(filledSlot.revision, 3);
assert.equal(filledSlot.data.new_employee_name, "New Custodian");
assert.ok(vacancyAuthority.queries.some(entry=>entry.statement.includes('static_weekly_v9_fill_vacant_roster_slot')&&entry.values[0]===authoritySourceId),
 'fill binds the exact source and no longer invokes the mutation-only predecessor');
assert.ok(vacancyAuthority.queries.some(entry=>entry.statement.includes('static_weekly_v8_materialize_lunch_document')),
 'fill persists its matching lunch companion before commit');
assert.equal(vacancyAuthority.queries.at(-1).statement,'commit');

for(const method of ['fillVacantRosterSlot','restoreExistingEmployee']){
 const isFill=method==='fillVacantRosterSlot';
 const request={manager,sourceId:authoritySourceId,slotId:'20000000-0000-4000-8000-000000000099',
  newEmployeeName:'Synthetic hire',employeeId:'40000000-0000-4000-8000-000000000093',effectiveStart:'2026-10-05',
  reason:'Synthetic test only',expectedRevision:0,idempotencyKey:'atomic-'+method};
 const db=createAuthorityDatabase(),plane=controlPlaneFor(db),success=await plane[method](request);
 assert.equal(success.revision,2);assert.equal(success.data.mutation.completion_mode,'projection_required');
 assert.ok(db.queries.findIndex(e=>e.statement.includes('pg_advisory_xact_lock'))<db.queries.findIndex(e=>e.statement.includes(isFill?'v9_fill':'v8_restore')));
 const failed=createAuthorityDatabase({failLunch:true});
 await assert.rejects(()=>controlPlaneFor(failed)[method](request),/lunch persistence failed/);
 assert.equal(failed.revision(),0,'downstream failure rolls back '+method);assert.equal(failed.commits(),0);
 const compiledFailure=createAuthorityDatabase();
 await assert.rejects(()=>controlPlaneFor(compiledFailure,async()=>{throw new Error('synthetic compiler failed');})[method](request),/synthetic compiler failed/);
 assert.equal(compiledFailure.revision(),0);assert.equal(compiledFailure.commits(),0);
 const noPublication=createAuthorityDatabase({published:false});
 const unpub=await controlPlaneFor(noPublication)[method](request);
 assert.equal(unpub.revision,1);assert.equal(unpub.data.completion_mode,'mutation_only');
 assert.ok(!noPublication.queries.some(e=>e.statement.includes('materialize_projection')));
 const retry=createAuthorityDatabase({revision:9,priorRoster:{revision:1,data:success.data.mutation},completedRoster:success});
 assert.deepEqual(await controlPlaneFor(retry)[method](request),success,'exact historical completion '+method);
 assert.ok(!retry.queries.some(e=>e.statement.includes('read_publication_source')||e.statement.includes('materialize_projection')));
 const missing=createAuthorityDatabase({revision:9,priorRoster:{revision:1,data:success.data.mutation}});
 await assert.rejects(()=>controlPlaneFor(missing)[method](request),/original staffing completion is missing/i);
 assert.equal(missing.commits(),0);
 await assert.rejects(()=>plane[method]({...request,sourceId:''}),/source_required/);
}

const splitCallerAuthority = createAuthorityDatabase();
const splitCallerControlPlane = controlPlaneFor(splitCallerAuthority);
const atomicPublication = await splitCallerControlPlane.publishDraft({ manager, draftVersionId: versionId, expectedDraftRevision: 1, expectedRevision: 0, idempotencyKey: "legacy-split-publish" });
assert.equal(atomicPublication.data.version_id, versionId, "atomic publication preserves the prior mutation response fields");
const materializationCount = splitCallerAuthority.queries.filter((entry) => entry.statement.includes("static_weekly_v3_materialize_projection")).length;
const splitCallerResult = await splitCallerControlPlane.materializeProjection({ manager, publicationId, serviceDate: "2026-10-05", expectedRevision: 1, idempotencyKey: "legacy-split-materialize" });
assert.equal(splitCallerResult.revision, atomicPublication.revision, "an old split caller receives the atomic publication's current projection revision");
assert.equal(splitCallerResult.data.no_op, true, "an old split materialization request becomes a read-only no-op");
assert.equal(splitCallerAuthority.queries.filter((entry) => entry.statement.includes("static_weekly_v3_materialize_projection")).length, materializationCount, "the split-call compatibility path never duplicates projection authority");
for (const lunchReadOverride of [
  {persistence_status:"MISSING"},
  {persistence_status:"UNAVAILABLE"},
  {persistence_status:"PERSISTED",projection_id:"another-projection",document_identity:"a".repeat(64)},
  {persistence_status:"PERSISTED",projection_id:"projection-2",document_identity:""},
]) {
  const incomplete = createAuthorityDatabase({lunchReadOverride});
  const incompleteControlPlane = controlPlaneFor(incomplete);
  await incompleteControlPlane.publishDraft({manager,draftVersionId:versionId,
    expectedDraftRevision:1,expectedRevision:0,idempotencyKey:"incomplete-lunch-publish"});
  const committedBefore = incomplete.commits();
  await assert.rejects(() => incompleteControlPlane.materializeProjection({manager,publicationId,
    serviceDate:"2026-10-05",expectedRevision:1,idempotencyKey:"incomplete-lunch-no-op"}),
    error => error.code === "static_weekly_lunch_publication_missing",
    "a current base projection cannot imply a complete lunch companion");
  assert.equal(incomplete.commits(),committedBefore,"an incomplete companion cannot commit a successful no-op");
  assert.equal(incomplete.queries.at(-1).statement,"rollback");
}
const failedLunchAuthority=createAuthorityDatabase({failLunch:true});
await assert.rejects(()=>controlPlaneFor(failedLunchAuthority).publishDraft({manager,draftVersionId:versionId,
 expectedDraftRevision:1,expectedRevision:0,idempotencyKey:"failed-lunch-write",projectionWeekStart:"2026-10-05"}),/lunch persistence failed/);
assert.equal(failedLunchAuthority.commits(),0,"lunch failure must prevent publication commit");
assert.equal(failedLunchAuthority.revision(),0,"lunch failure must roll back base publication and projection");
assert.equal(failedLunchAuthority.queries.at(-1).statement,"rollback");
console.log("static weekly control-plane separation tests: PASS");
}
