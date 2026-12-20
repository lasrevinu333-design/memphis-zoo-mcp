import {prepareRegularStaffingData} from './regular-week-staffing.js';
import {prepareApprovedManualPeriodWorkerData} from './approved-manual-period-worker.js';
import { createHash } from "node:crypto";
import { types as nativeTypes } from "node:util";
import { compileStaticWeeklySchedule } from "./static-weekly-schedule-compiler.js";
import { prepareApprovedPendingStaffingWeekProjection } from "./static-weekly-recurring-staffing-adaptation.js";
import {captureApprovedPendingStaffingWorkerInput,captureApprovedPendingStaffingWorkerResult,
  captureApprovedPendingStaffingUnresolved} from './static-weekly-staffing-preview.js';
import { createStaticWeeklyDraftRpcInput } from "./static-weekly-schedule-database-adapter.js";
import { createStaticWeeklyProjectionWithLunchRpcInput, createStaticWeeklyLunchPreviewDocument } from "./static-weekly-lunch-publication.js";
import { createOpeningCoverageReport, sanitizeOpeningCoverageDiagnostic } from './static-weekly-opening-coverage-report.js';
import { installStaticWeeklySha256HexAccelerator } from "./static-weekly-schedule-model.js";
import {
  getStaticWeeklySolverReadiness,
  initializeStaticWeeklySolver,
  installStaticWeeklySolverRuntimeForIsolatedCompiler,
} from "./static-weekly-schedule-solver.js";
import { initializeStaticWeeklySolverEngine } from "./static-weekly-schedule-solver-worker.js";
import { STATIC_WEEKLY_FUSED_COMPILER_RESOURCE_LIMITS } from "./static-weekly-schedule-runtime-policy.js";

installStaticWeeklySha256HexAccelerator((text) => createHash("sha256").update(text, "utf8").digest("hex"), {
  schema:'memphis-zoo.sha256-incremental-native.v1',isProxy:nativeTypes.isProxy,
  create() { const hash=createHash('sha256');let finished=false;return {
    writeUtf8(text) { if(finished)throw new Error('sha256_sink_finished');hash.update(text,'utf8'); },
    finishHex() { if(finished)throw new Error('sha256_sink_finished');finished=true;return hash.digest('hex'); },
  }; },
});

function serializedError(error) {
  return {
    code: String(error?.code || "static_weekly_compiler_worker_failed"),
    message: String(error?.message || "The isolated static weekly compiler failed."),
    ...(sanitizeOpeningCoverageDiagnostic(error?.openingCoverageDiagnostic)
      ? {openingCoverageDiagnostic:sanitizeOpeningCoverageDiagnostic(error.openingCoverageDiagnostic)} : {}),
  };
}

function send(message) {
  if (typeof process.send !== "function") throw new Error("The static weekly compiler requires a private IPC parent.");
  process.send(message);
}

function prepareResult(result, preparation, source) {
  if (!preparation) return result;
  if (result?.status !== "FEASIBLE" || result?.publicationAuthority !== "ACCEPTABLE" || result?.verifier?.ok !== true) {
    const error = new Error("Canonical source did not produce a publishable verified schedule.");
    error.code = "static_weekly_control_plane_compiler_rejected";
    throw error;
  }
  if (preparation.kind === "draft") {
    const prepared = createStaticWeeklyDraftRpcInput({
      result,
      expectedRevision: preparation.expectedRevision,
      actor: preparation.actor,
    });
    return {...prepared,openingCoverageReport:createOpeningCoverageReport({source,assignments:result.weeklyAssignments,
      lunch:createStaticWeeklyLunchPreviewDocument(result),context:{publicationId:source.version?.publicationId||source.versions?.[0]?.publicationId||null,
        authorityRevision:preparation.expectedRevision}})};
  }
  if (preparation.kind === "projection") {
    const prepared = createStaticWeeklyProjectionWithLunchRpcInput({
      result,
      publicationId: preparation.publicationId,
      expectedRevision: preparation.expectedRevision,
      actor: preparation.actor,
    });
    return {...prepared,openingCoverageReport:createOpeningCoverageReport({source,assignments:result.weeklyAssignments,
      lunch:prepared.lunchDocument,context:{publicationId:preparation.publicationId,authorityRevision:preparation.expectedRevision}})};
  }
  const error = new Error("The isolated compiler preparation kind is invalid.");
  error.code = "static_weekly_compiler_preparation_invalid";
  throw error;
}

let solverEngine;
const preparationProfile=process.env.MEMPHIS_STATIC_WEEKLY_PREPARATION_PROFILE||'compiler';
try {
  if (process.env.MEMPHIS_STATIC_WEEKLY_COMPILER_WORKER !== "1") throw new Error("The complete compiler requires its isolated compiler-worker role.");
  if(!['compiler','fixed-pending'].includes(preparationProfile))throw new Error('The isolated preparation profile is invalid.');
  if(preparationProfile==='fixed-pending'){
    send({type:'ready',evidence:{compiler:'fixed approved pending preparation',preparation:'approved-pending-staffing',
      solverInvoked:false,isolation:'one node child-process group',nestedSolverProcess:false}});
  }else{
  solverEngine = await initializeStaticWeeklySolverEngine({
    maxOldGenerationSizeMb: STATIC_WEEKLY_FUSED_COMPILER_RESOURCE_LIMITS.maxOldGenerationSizeMb,
    maxSemiSpaceSizeMb: STATIC_WEEKLY_FUSED_COMPILER_RESOURCE_LIMITS.maxSemiSpaceSizeMb,
    maxWasmMemoryPages: (STATIC_WEEKLY_FUSED_COMPILER_RESOURCE_LIMITS.maxWasmMemoryMb * 1024 * 1024) / 65_536,
  });
  installStaticWeeklySolverRuntimeForIsolatedCompiler({
    get identity() { return solverEngine.identity; },
    resourceLimits: STATIC_WEEKLY_FUSED_COMPILER_RESOURCE_LIMITS,
    solve: (lp, options) => solverEngine.solve(lp, options),
  });
  await initializeStaticWeeklySolver();
  send({
    type: "ready",
    evidence: {
      compiler: "complete canonical compiler",
      isolation: "one node child-process group",
      processTopology: "HTTP parent -> one child process containing fused compiler plus pinned HiGHS",
      nestedSolverProcess: false,
      solver: getStaticWeeklySolverReadiness(),
    },
  });
  }
} catch (error) {
  send({ type: "init_error", error: serializedError(error) });
}

let active = false;
process.on("disconnect", () => process.exit(0));
process.on("message", async (message) => {
  if (!message || !new Set(["compile", "approved-pending-staffing", "approved-manual-period", "regular-week-staffing"]).has(message.type)) return;
  if (active) {
    send({ type: "result", id: message.id, error: { code: "static_weekly_compiler_worker_busy", message: "The isolated compiler accepts one serialized request at a time." } });
    return;
  }
  active = true;
  let fixedInput=null;
  try {
    if(message.type==='approved-manual-period'||message.type==='regular-week-staffing'){
      if(preparationProfile!=='compiler'||!Number.isSafeInteger(message.id)||message.id<1
        ||Object.keys(message).sort().join(',')!=='id,input,preparation,remainingMilliseconds,type'
        ||message.preparation?.kind!==message.type||Object.keys(message.preparation).join(',')!=='kind'
        ||!Number.isSafeInteger(message.remainingMilliseconds)||message.remainingMilliseconds<1||message.remainingMilliseconds>60_000)
        throw new Error('Invalid manual period preparation IPC data.');
      const deadline=performance.now()+message.remainingMilliseconds;
      const prepare=message.type==='regular-week-staffing'?prepareRegularStaffingData:prepareApprovedManualPeriodWorkerData;
      const result=await prepare(message.input,deadline);
      if(performance.now()>=deadline)throw new Error('The original manual preparation deadline elapsed.');
      send({type:'result',id:message.id,result});
    } else if(message.type==='approved-pending-staffing'){
      if(preparationProfile!=='fixed-pending'||!Number.isSafeInteger(message.id)||message.id<1
        ||Object.keys(message).sort().join(',')!=='id,input,preparation,remainingMilliseconds,type'
        ||message.preparation?.kind!=='approved-pending-staffing'||Object.keys(message.preparation).join(',')!=='kind'
        ||!Number.isSafeInteger(message.remainingMilliseconds)||message.remainingMilliseconds<1||message.remainingMilliseconds>60_000)
        throw new Error('Invalid fixed preparation IPC data.');
      const deadline=performance.now()+message.remainingMilliseconds;
      fixedInput=captureApprovedPendingStaffingWorkerInput(message.input);
      const result=prepareApprovedPendingStaffingWeekProjection({...fixedInput,deadline});
      if(performance.now()>=deadline)throw new Error('The fixed preparation deadline elapsed.');
      send({type:'result',id:message.id,result:captureApprovedPendingStaffingWorkerResult(result,fixedInput)});
    } else if(preparationProfile!=='compiler'){
      throw new Error('An ordinary compiler request cannot enter the fixed non-solver worker.');
    } else if (message.type === "compile") {
      const result = await compileStaticWeeklySchedule(message.input);
      send({ type: "result", id: message.id, result: prepareResult(result, message.preparation, message.input) });
    }
  } catch (error) {
    if(message.type==='approved-manual-period'||message.type==='regular-week-staffing'){
      const failure=serializedError(error);
      send({type:'result',id:message.id,error:{code:/^[A-Za-z0-9_]{1,100}$/.test(failure.code)?failure.code:'approved_manual_period_preparation_failed',
        message:failure.message.slice(0,512)}});
    } else if(message.type==='approved-pending-staffing'){
      let failure={code:'staffing_approved_pending_preparation_failed',message:'The fixed pending preparation is unavailable.'};
      if(fixedInput&&error&&typeof error==='object'&&!nativeTypes.isProxy(error)
        &&Object.getOwnPropertyDescriptor(error,'code')?.value==='static_template_dated_coverage_unresolved'){
        try{
          const unresolved=captureApprovedPendingStaffingUnresolved(Object.getOwnPropertyDescriptor(error,'unresolved')?.value,fixedInput);
          failure={code:'static_template_dated_coverage_unresolved',message:'The fixed pending coverage is unresolved.',unresolved};
        }catch{ /* malformed diagnostics never cross the original IPC boundary */ }
      }
      if(fixedInput&&error&&typeof error==='object'&&!nativeTypes.isProxy(error)
        &&Object.getOwnPropertyDescriptor(error,'code')?.value==='static_template_missing_approved_pattern'){
        // A missing catalog pattern is a dependency, not solver infeasibility
        // or permission to invent a replacement. Never expose raw worker DATA.
        failure={code:'static_template_missing_approved_pattern',message:'No release-admitted approved pattern matches the current staffing. The original request is preserved; nothing was accepted.'};
      }
      send({type:'result',id:message.id,error:failure});
    }else send({ type: "result", id: message.id, error: serializedError(error) });
  } finally {
    active = false;
  }
});
