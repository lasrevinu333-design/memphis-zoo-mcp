import {captureRegularStaffingInput,captureRegularStaffingResult} from './regular-week-staffing.js';
import {captureApprovedManualPeriodWorkerInput,captureApprovedManualPeriodWorkerResult} from './approved-manual-period-worker.js';
/*
 * The canonical compiler performs substantial deterministic JavaScript work
 * around the already-isolated HiGHS child process. Running that work on the
 * HTTP thread can starve health checks even though the compiler is healthy.
 *
 * The complete compiler and pinned HiGHS engine therefore run together in one
 * serialized child-process group. Group ownership lets the HTTP process reap
 * the complete compute boundary atomically after a timeout, crash, or shutdown
 * without paying for a redundant nested V8 runtime.
 */
import { fork } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { REQUEST_DEADLINE_MILLISECONDS } from "./static-weekly-schedule-program.js";
import { STATIC_WEEKLY_FUSED_COMPILER_RESOURCE_LIMITS } from "./static-weekly-schedule-runtime-policy.js";
import {sanitizeOpeningCoverageDiagnostic} from './static-weekly-opening-coverage-report.js';
import {captureApprovedPendingStaffingWorkerInput,captureApprovedPendingStaffingWorkerResult,
  captureApprovedPendingStaffingUnresolved} from './static-weekly-staffing-preview.js';

export const STATIC_WEEKLY_COMPILER_RUNTIME_LIMITS = Object.freeze({
  initializationMilliseconds: 30_000,
  // The complete queued/initializing/executing request shares the owner's
  // absolute one-minute operation cap. Initialization gets no fresh allowance.
  requestMilliseconds: Math.min(REQUEST_DEADLINE_MILLISECONDS, 60_000),
  maxOutstandingRequests: 8,
  // The production service is a 512 MiB Render Starter instance. The original
  // Earlier three-process envelopes either exceeded the Starter instance or
  // forced the compiler below its deterministic production-packet lower bound.
  // Fusing compiler and HiGHS removes one V8/IPC process and permits the
  // previously proven 128 MiB compiler heap while retaining a conservative
  // hard-cap margin under the approved 512 MiB service.
  ...STATIC_WEEKLY_FUSED_COMPILER_RESOURCE_LIMITS,
});

function runtimeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function abortError(signal) {
  const error = runtimeError("static_weekly_compiler_request_aborted", "The isolated compiler request was aborted before its result could be used.");
  if (signal?.reason instanceof Error) error.cause = signal.reason;
  return error;
}

function workerFailure(message, fallbackCode = "static_weekly_compiler_worker_failed") {
  const error=runtimeError(message?.code || fallbackCode, message?.message || "The isolated static weekly compiler failed.");
  const diagnostic=sanitizeOpeningCoverageDiagnostic(message?.openingCoverageDiagnostic);
  if(diagnostic)error.openingCoverageDiagnostic=diagnostic;
  return error;
}

function productionWorkerUrl() {
  return new URL("./static-weekly-schedule-compiler-worker.js", import.meta.url);
}

function monotonicNowMilliseconds() {
  return typeof performance?.now === "function" ? performance.now() : Number(process.hrtime.bigint() / 1_000_000n);
}

function refWorkerProcess(candidate) { candidate?.ref?.(); candidate?.channel?.ref?.(); }
function unrefWorkerProcess(candidate) { candidate?.channel?.unref?.(); candidate?.unref?.(); }

function compilerExecArgv(resourceLimits) {
  return [
    `--max-old-space-size=${resourceLimits.maxOldGenerationSizeMb}`,
    `--max-semi-space-size=${resourceLimits.maxSemiSpaceSizeMb}`,
    `--wasm-max-mem-pages=${(resourceLimits.maxWasmMemoryMb * 1024 * 1024) / 65_536}`,
    `--stack-size=${resourceLimits.stackSizeKb}`,
  ];
}

const COMPILER_CLEANUP_RESERVE_MS = 2_000;

function liveProcessGroupMembers(groupId) {
  try { process.kill(-groupId, 0); }
  catch (error) { if (error?.code === "ESRCH") return 0; throw error; }
  // A leader's exit event alone says nothing about a nested solver. Linux may
  // also retain a dead zombie in the group briefly; count only live members.
  let live = 0;
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    let stat;
    try { stat = readFileSync(`/proc/${name}/stat`, "utf8"); }
    catch (error) { if (error?.code === "ENOENT" || error?.code === "ESRCH") continue; throw error; }
    const tail = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    if (Number(tail[2]) === groupId && tail[0] !== "Z" && tail[0] !== "X") live++;
  }
  return live;
}

function processIdentity(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const tail = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return { state: tail[0], groupId: Number(tail[2]), startTicks: tail[19] };
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ESRCH") return null;
    throw error;
  }
}

const MAX_DIAGNOSTIC_STDERR_BYTES = 8 * 1024;
function appendDiagnosticStderr(current, chunk) {
  const combined = Buffer.concat([Buffer.from(current || "", "utf8"), Buffer.from(chunk)]);
  return combined.subarray(Math.max(0, combined.length - MAX_DIAGNOSTIC_STDERR_BYTES)).toString("utf8");
}

function terminateProcessGroup(candidate, cleanupDeadline = monotonicNowMilliseconds() + COMPILER_CLEANUP_RESERVE_MS) {
  if (!candidate) return Promise.resolve();
  const pid = Number(candidate.pid);
  if (!Number.isSafeInteger(pid) || pid <= 1) return Promise.reject(runtimeError("static_weekly_compiler_worker_identity_invalid", "The isolated compiler process identity was invalid."));
  refWorkerProcess(candidate);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unrefWorkerProcess(candidate);
      if (error) reject(error); else resolve();
    };
    let timer;
    const verify = () => {
      try {
        if (liveProcessGroupMembers(pid) === 0) return finish();
        if (monotonicNowMilliseconds() >= cleanupDeadline) return finish(runtimeError(
          "static_weekly_compiler_reap_unproven", "The exact compiler process group did not terminate before the operation deadline."));
        timer = setTimeout(verify, 10);
      } catch { finish(runtimeError("static_weekly_compiler_reap_unproven", "The exact compiler process group could not be verified absent.")); }
    };
    try {
      // The compiler is a detached group leader, so one exact kill owns the
      // complete fused compiler/solver boundary and any unexpected descendant.
      process.kill(-pid, "SIGKILL");
    } catch {
      try { candidate.kill("SIGKILL"); } catch { /* absence still must be verified */ }
    }
    verify();
  });
}

function terminateInheritedWorker(candidate, startTicks, cleanupDeadline = monotonicNowMilliseconds() + COMPILER_CLEANUP_RESERVE_MS) {
  if (!candidate) return Promise.resolve();
  const pid = Number(candidate.pid);
  if (!Number.isSafeInteger(pid) || pid <= 1 || typeof startTicks !== "string") return Promise.reject(runtimeError(
    "static_weekly_compiler_worker_identity_invalid", "The inherited compiler process identity was invalid."));
  refWorkerProcess(candidate);
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const finish = (error = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unrefWorkerProcess(candidate);
      if (error) reject(error); else resolve();
    };
    const verify = () => {
      try {
        const identity = processIdentity(pid);
        if (!identity || identity.state === "Z" || identity.state === "X") return finish();
        if (identity.startTicks !== startTicks) return finish(runtimeError(
          "static_weekly_compiler_reap_unproven", "The inherited compiler PID was reused before absence could be proved."));
        if (monotonicNowMilliseconds() >= cleanupDeadline) return finish(runtimeError(
          "static_weekly_compiler_reap_unproven", "The inherited compiler did not terminate before the operation deadline."));
        timer = setTimeout(verify, 10);
      } catch { finish(runtimeError("static_weekly_compiler_reap_unproven", "The inherited compiler could not be verified absent.")); }
    };
    try {
      const identity = processIdentity(pid);
      if (identity && identity.startTicks !== startTicks) return finish(runtimeError(
        "static_weekly_compiler_reap_unproven", "The inherited compiler PID identity changed before cleanup."));
      if (identity && identity.state !== "Z" && identity.state !== "X") process.kill(pid, "SIGKILL");
    } catch { /* absence still has to be proved */ }
    verify();
  });
}

export function createStaticWeeklyCompilerRuntime({
  workerUrl = productionWorkerUrl(),
  initializationMilliseconds = STATIC_WEEKLY_COMPILER_RUNTIME_LIMITS.initializationMilliseconds,
  requestMilliseconds = STATIC_WEEKLY_COMPILER_RUNTIME_LIMITS.requestMilliseconds,
  maxOutstandingRequests = STATIC_WEEKLY_COMPILER_RUNTIME_LIMITS.maxOutstandingRequests,
  exposeProcessIdentityForTest = false,
  workerDetached = true,
  resourceLimits = {
    maxOldGenerationSizeMb: STATIC_WEEKLY_COMPILER_RUNTIME_LIMITS.maxOldGenerationSizeMb,
    maxSemiSpaceSizeMb: STATIC_WEEKLY_COMPILER_RUNTIME_LIMITS.maxSemiSpaceSizeMb,
    maxWasmMemoryMb: STATIC_WEEKLY_COMPILER_RUNTIME_LIMITS.maxWasmMemoryMb,
    stackSizeKb: STATIC_WEEKLY_COMPILER_RUNTIME_LIMITS.stackSizeKb,
  },
} = {}) {
  if (!Number.isSafeInteger(initializationMilliseconds) || initializationMilliseconds < 1) throw new Error("Compiler process initialization timeout must be a positive integer.");
  if (!Number.isSafeInteger(requestMilliseconds) || requestMilliseconds < 1) throw new Error("Compiler process request timeout must be a positive integer.");
  if (requestMilliseconds > 60_000) throw new Error("Compiler process request timeout cannot exceed the one-minute operation cap.");
  if (!Number.isSafeInteger(maxOutstandingRequests) || maxOutstandingRequests < 1) throw new Error("Compiler process outstanding-request limit must be a positive integer.");
  for (const [name, value] of Object.entries(resourceLimits)) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`Compiler process ${name} must be a positive integer.`);
  }
  if (typeof exposeProcessIdentityForTest !== "boolean") throw new Error("Compiler process identity exposure must be a boolean test option.");
  if (typeof workerDetached !== "boolean") throw new Error("Compiler process detached mode must be a boolean option.");
  if (!workerDetached && processIdentity(process.pid)?.groupId !== process.pid) throw new Error(
    "An inherited compiler requires an operation-owned process-group leader.");

  let state = "uninitialized";
  let worker = null;
  let generation = 0;
  let initialization = null;
  let pending = null;
  let sequence = 0;
  const waiting = new Set();
  let running = null;
  let lastError = null;
  let workerEvidence = null;
  let workerProfile = null;
  let closed = false;
  let shutdownPromise = null;
  let teardownCandidate = null;
  const inheritedWorkerStarts = new WeakMap();
  let teardown = Promise.resolve();

  function readiness() {
    return {
      state,
      available: state === "ready" && Boolean(worker && workerEvidence) && !closed,
      runtime: workerProfile === 'fixed-pending' ? 'node child-process group / fixed approved pending preparation (no solver)' : "node child-process group / complete canonical compiler",
      serialized: true,
      maxOutstandingRequests,
      resourceLimits,
      worker: workerEvidence,
      error: lastError ? String(lastError.message || lastError) : null,
    };
  }

  function clearPending(record, settle, value) {
    if (!record || record.settled) return;
    record.settled = true;
    if (record.timer) clearTimeout(record.timer);
    record.signal?.removeEventListener?.("abort", record.onAbort);
    if (pending === record) pending = null;
    unrefWorkerProcess(record.candidate);
    settle(value);
  }

  function detach(candidate) {
    candidate?.removeAllListeners?.("message");
    candidate?.removeAllListeners?.("error");
    candidate?.removeAllListeners?.("exit");
    candidate?.removeAllListeners?.("close");
  }

  function discard(candidate, cause, cleanupDeadline = null) {
    if (!candidate) return Promise.resolve();
    if (teardownCandidate === candidate) return teardown;
    if (worker === candidate) worker = null;
    workerProfile = null;
    workerEvidence = null;
    state = closed ? "closed" : "unavailable";
    lastError = cause;
    detach(candidate);
    teardownCandidate = candidate;
    teardown = (workerDetached
      ? terminateProcessGroup(candidate, cleanupDeadline ?? monotonicNowMilliseconds() + COMPILER_CLEANUP_RESERVE_MS)
      : terminateInheritedWorker(candidate, inheritedWorkerStarts.get(candidate), cleanupDeadline ?? monotonicNowMilliseconds() + COMPILER_CLEANUP_RESERVE_MS)).finally(() => {
      if (teardownCandidate === candidate) teardownCandidate = null;
    });
    return teardown;
  }

  function failActive(candidate, cause) {
    if (initialization?.candidate === candidate && !initialization.settled) {
      const active = initialization;
      active.settled = true;
      clearTimeout(active.timer);
      initialization = null;
      active.reject(cause);
    }
    const activePending = pending?.candidate === candidate ? pending : null;
    if (activePending) clearPending(activePending, () => {}, cause);
    const cleanup = discard(candidate, cause, activePending?.cleanupDeadline);
    if (activePending) void cleanup.then(() => activePending.reject(cause), activePending.reject);
    else void cleanup.catch(() => {});
  }

  async function start(signal = null, deadline = null, profile = 'compiler') {
    await teardown;
    if (signal?.aborted) throw abortError(signal);
    if (deadline != null && deadline <= monotonicNowMilliseconds()) throw runtimeError("static_weekly_compiler_queue_timeout", "The isolated compiler request expired before initialization.");
    if (closed) throw runtimeError("static_weekly_compiler_closed", "The isolated compiler is closed.");
    if (state === "ready" && worker && workerEvidence && workerProfile === profile) return readiness();
    if (initialization) {
      await initialization.promise;
      return start(signal, deadline, profile);
    }
    // One owned group and one queue, never a parallel fixed-worker pool. A
    // profile change drains the exact previous group under this same deadline.
    if (worker) {
      await discard(worker, runtimeError('static_weekly_compiler_profile_changed', 'The isolated preparation profile changed.'), deadline);
      return start(signal, deadline, profile);
    }

    state = "initializing";
    lastError = null;
    workerEvidence = null;
    const candidateGeneration = ++generation;
    const candidate = fork(fileURLToPath(workerUrl), [], {
      detached: workerDetached,
      execArgv: compilerExecArgv(resourceLimits),
      env: { ...process.env, MEMPHIS_STATIC_WEEKLY_COMPILER_WORKER: "1", MEMPHIS_STATIC_WEEKLY_PREPARATION_PROFILE: profile },
      serialization: "advanced",
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    if (!workerDetached) {
      const identity = processIdentity(candidate.pid);
      if (!identity || identity.groupId !== process.pid || typeof identity.startTicks !== "string") {
        try { candidate.kill("SIGKILL"); } catch { /* parent operation group retains final custody */ }
        throw runtimeError("static_weekly_compiler_worker_identity_invalid", "The inherited compiler did not join the operation-owned process group.");
      }
      inheritedWorkerStarts.set(candidate, identity.startTicks);
    }
    let diagnosticStderr = "";
    candidate.stderr?.on("data", (chunk) => { diagnosticStderr = appendDiagnosticStderr(diagnosticStderr, chunk); });
    refWorkerProcess(candidate);
    let resolveInitialization; let rejectInitialization;
    const record = {
      candidate,
      generation: candidateGeneration,
      settled: false,
      timer: null,
      promise: new Promise((resolve, reject) => { resolveInitialization = resolve; rejectInitialization = reject; }),
      resolve: resolveInitialization,
      reject: rejectInitialization,
    };
    initialization = record;
    worker = candidate;
    workerProfile = profile;
    record.timer = setTimeout(() => {
      failActive(candidate, runtimeError("static_weekly_compiler_worker_timeout", "The isolated compiler did not become ready before its initialization deadline."));
    }, initializationMilliseconds);
    record.timer.unref?.();

    candidate.on("message", (message) => {
      if (!message || typeof message !== "object" || candidateGeneration !== generation) return;
      if (message.type === "ready" && initialization === record && !record.settled) {
        if (profile === 'fixed-pending' && (message.evidence?.preparation !== 'approved-pending-staffing'
          || message.evidence?.solverInvoked !== false || message.evidence?.compiler !== 'fixed approved pending preparation')) {
          failActive(candidate, runtimeError('staffing_approved_pending_protocol_invalid', 'The fixed preparation worker profile differs.'));
          return;
        }
        record.settled = true;
        clearTimeout(record.timer);
        initialization = null;
        state = "ready";
        workerEvidence = {
          ...(message.evidence || { compiler: "canonical" }),
          ...(exposeProcessIdentityForTest ? { processId: candidate.pid } : {}),
        };
        unrefWorkerProcess(candidate);
        record.resolve(readiness());
        return;
      }
      if (message.type === "init_error" && initialization === record && !record.settled) {
        failActive(candidate, workerFailure(message.error, "static_weekly_compiler_worker_unavailable"));
        return;
      }
      if (message.type !== "result" || !pending || pending.candidate !== candidate || pending.id !== message.id) return;
      const active = pending;
      if (active.requestType === 'approved-pending-staffing') {
        if (monotonicNowMilliseconds() >= active.workDeadline) {
          failActive(candidate, runtimeError('static_weekly_compiler_worker_timeout', 'The fixed preparation exceeded its original deadline.'));
          return;
        }
        try {
          if (Object.keys(message).sort().join(',') !== (message.error ? 'error,id,type' : 'id,result,type'))
            throw runtimeError('staffing_approved_pending_protocol_invalid', 'The fixed preparation response is not closed.');
          if (message.error) {
            if (Object.keys(message.error).sort().join(',') !== (message.error.code === 'static_template_dated_coverage_unresolved'
              ? 'code,message,unresolved' : 'code,message')
              || !['static_template_dated_coverage_unresolved','static_template_missing_approved_pattern','staffing_approved_pending_preparation_failed'].includes(message.error.code)
              || typeof message.error.message !== 'string')
              throw runtimeError('staffing_approved_pending_protocol_invalid', 'The fixed preparation error is not closed.');
            const error = runtimeError('staffing_approved_pending_preparation_failed', 'The fixed pending preparation is unavailable.');
            if (message.error.code === 'static_template_missing_approved_pattern') {
              error.code = 'static_template_missing_approved_pattern';
              error.message = 'No release-admitted approved pattern matches the current staffing. The original request is preserved; nothing was accepted.';
            }
            if (message.error.code === 'static_template_dated_coverage_unresolved') {
              const unresolved = captureApprovedPendingStaffingUnresolved(message.error.unresolved, active.input);
              error.code = 'static_template_dated_coverage_unresolved';
              Object.defineProperty(error, 'unresolved', {value:unresolved});
            }
            clearPending(active, active.reject, error);
          } else clearPending(active, active.resolve, captureApprovedPendingStaffingWorkerResult(message.result, active.input));
        } catch {
          failActive(candidate, runtimeError('staffing_approved_pending_protocol_invalid', 'The fixed preparation response differs from its original request.'));
        }
        return;
      }
      if(active.requestType==='approved-manual-period'||active.requestType==='regular-week-staffing'){
        if(monotonicNowMilliseconds()>=active.workDeadline){
          failActive(candidate,runtimeError('static_weekly_compiler_worker_timeout','The manual period exceeded its original deadline.'));return;
        }
        try{
          if(Object.keys(message).sort().join(',')!==(message.error?'error,id,type':'id,result,type'))throw Error('manual_response_not_closed');
          if(message.error){
            if(Object.keys(message.error).sort().join(',')!=='code,message'||typeof message.error.code!=='string'
              ||!/^[A-Za-z0-9_]{1,100}$/.test(message.error.code)||typeof message.error.message!=='string'||message.error.message.length>512)
              throw Error('manual_error_not_closed');
            clearPending(active,active.reject,workerFailure(message.error));
          }else{
            const verify=active.requestType==='regular-week-staffing'?captureRegularStaffingResult:captureApprovedManualPeriodWorkerResult;
            clearPending(active,active.resolve,verify(message.result,active.input));
          }
        }catch{failActive(candidate,runtimeError('approved_manual_period_protocol_invalid','The manual response differs from its original request.'));}
        return;
      }
      if (message.error) clearPending(active, active.reject, workerFailure(message.error));
      else clearPending(active, active.resolve, message.result);
    });
    candidate.on("error", (error) => failActive(candidate, runtimeError("static_weekly_compiler_worker_crashed", error?.message || "The isolated compiler process crashed.")));
    // `exit` can precede delivery of the final bytes from a piped stderr
    // stream. `close` is emitted only after the process has exited and its
    // stdio streams have closed, so the bounded diagnostic tail is complete
    // before it is attached to the failed operation.
    candidate.on("close", (code, signal) => {
      if (candidateGeneration !== generation || worker !== candidate) return;
      const cause = runtimeError(
        "static_weekly_compiler_worker_exited",
        `The isolated compiler process exited unexpectedly (${signal || code || "unknown"}).`,
      );
      cause.diagnostic = Object.freeze({ exitCode: code ?? null, signal: signal || null, stderrTail: diagnosticStderr });
      failActive(candidate, cause);
    });
    return record.promise;
  }

  async function send(input, preparation, deadline, workDeadline, requestType = "compile", signal = null) {
    if (signal?.aborted) throw abortError(signal);
    if (workDeadline <= monotonicNowMilliseconds()) throw runtimeError("static_weekly_compiler_queue_timeout", "The isolated compiler request expired before its cleanup reserve.");
    let initialTimer = null, rejectAbort;
    const aborted = new Promise((_, reject) => { rejectAbort = reject; });
    const onAbortDuringStart = () => {
      const cause = abortError(signal);
      if (initialization?.candidate) failActive(initialization.candidate, cause);
      rejectAbort(cause);
    };
    signal?.addEventListener?.("abort", onAbortDuringStart, { once: true });
    try {
      const remaining = Math.max(1, Math.floor(workDeadline - monotonicNowMilliseconds()));
      const expired = new Promise((_, reject) => {
        initialTimer = setTimeout(() => {
          const cause = runtimeError("static_weekly_compiler_queue_timeout", "The isolated compiler request expired during initialization.");
          if (initialization?.candidate) failActive(initialization.candidate, cause);
          reject(cause);
        }, remaining);
        initialTimer.unref?.();
      });
      await Promise.race([start(signal, workDeadline, requestType === 'approved-pending-staffing' ? 'fixed-pending' : 'compiler'), aborted, expired]);
    } catch (error) {
      try { await teardown; }
      catch (cleanupError) { throw cleanupError; }
      throw error;
    } finally {
      if (initialTimer) clearTimeout(initialTimer);
      signal?.removeEventListener?.("abort", onAbortDuringStart);
    }
    if (signal?.aborted) {
      if (worker) await discard(worker, abortError(signal));
      throw abortError(signal);
    }
    const remainingMilliseconds = Math.floor(workDeadline - monotonicNowMilliseconds());
    if (remainingMilliseconds <= 0) throw runtimeError("static_weekly_compiler_queue_timeout", "The isolated compiler request expired while waiting for its serialized execution slot.");
    const candidate = worker;
    if (!candidate || state !== "ready") throw runtimeError("static_weekly_compiler_worker_unavailable", "The isolated compiler process is unavailable.");
    refWorkerProcess(candidate);
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const record = { id, candidate, settled: false, timer: null, resolve, reject, signal, onAbort: null, cleanupDeadline: deadline,
        requestType, input, workDeadline };
      pending = record;
      record.onAbort = () => {
        if (record.settled) return;
        const cause = abortError(signal);
        // A running solve is not just ignored: reap its exact detached
        // compiler/solver group before reporting cooperative cancellation.
        clearPending(record, () => {}, cause);
        void discard(candidate, cause, deadline).then(() => reject(cause), reject);
      };
      signal?.addEventListener?.("abort", record.onAbort, { once: true });
      if (signal?.aborted) { record.onAbort(); return; }
      record.timer = setTimeout(() => {
        const cause = runtimeError("static_weekly_compiler_worker_timeout", "The isolated compiler exceeded the complete request deadline.");
        clearPending(record, () => {}, cause);
        void discard(candidate, cause, deadline).then(() => reject(cause), reject);
      }, remainingMilliseconds);
      record.timer.unref?.();
      try {
        candidate.send({ type: requestType, id, input, preparation,
          ...(['approved-pending-staffing','approved-manual-period','regular-week-staffing'].includes(requestType) ? {remainingMilliseconds: Math.max(1,Math.floor(workDeadline-monotonicNowMilliseconds()))} : {}) }, (error) => {
          if (!error || record.settled) return;
          const cause = runtimeError("static_weekly_compiler_worker_unavailable", error.message || "The compiler request could not be sent to its process.");
          clearPending(record, () => {}, cause);
          void discard(candidate, cause, deadline).then(() => reject(cause), reject);
        });
      } catch (error) {
        const cause = runtimeError("static_weekly_compiler_worker_unavailable", error?.message || "The compiler request could not be sent to its process.");
        clearPending(record, () => {}, cause);
        void discard(candidate, cause, deadline).then(() => reject(cause), reject);
      }
    });
  }

  function startNextRequest() {
    if (running || closed || !waiting.size) return;
    const request = waiting.values().next().value;
    waiting.delete(request);
    running = request;
    request.stopWaiting();
    function finish(settle, result) {
      running = null;
      settle(result);
      startNextRequest();
    }
    request.run().then(value => finish(request.resolve, value), error => finish(request.reject, error));
  }

  function enqueue(input = {}, preparation = null, options = {}, requestType = "compile") {
    if (closed) return Promise.reject(runtimeError("static_weekly_compiler_closed", "The isolated compiler is closed."));
    if (waiting.size + Number(running !== null) >= maxOutstandingRequests) return Promise.reject(runtimeError("static_weekly_compiler_busy", "The isolated compiler already has its maximum bounded request queue."));
    const fixed = ['approved-pending-staffing','approved-manual-period','regular-week-staffing'].includes(requestType);
    const absoluteDeadline = fixed ? options?.deadlineAtMilliseconds : null;
    const requestedDeadline = fixed ? Math.floor(absoluteDeadline-monotonicNowMilliseconds()) : options?.deadlineMilliseconds == null ? requestMilliseconds : Number(options.deadlineMilliseconds);
    if (!Number.isSafeInteger(requestedDeadline) || requestedDeadline < 1 || requestedDeadline > requestMilliseconds) {
      return Promise.reject(runtimeError("static_weekly_compiler_request_deadline_invalid", "The isolated compiler request deadline is invalid."));
    }
    const signal = options?.signal ?? null;
    if (signal && (typeof signal.addEventListener !== "function" || typeof signal.removeEventListener !== "function" || typeof signal.aborted !== "boolean")) {
      return Promise.reject(runtimeError("static_weekly_compiler_abort_signal_invalid", "The isolated compiler abort signal is invalid."));
    }
    if (signal?.aborted) return Promise.reject(abortError(signal));
    const deadline = fixed ? absoluteDeadline : monotonicNowMilliseconds() + requestedDeadline;
    const cleanupReserve = Math.min(COMPILER_CLEANUP_RESERVE_MS, Math.max(1, Math.floor(requestedDeadline / 10)));
    const workDeadline = deadline - cleanupReserve;
    const { promise, resolve, reject } = Promise.withResolvers();
    let timer;
    const onAbort = () => request.cancel(abortError(signal));
    const request = {
      promise, resolve, reject,
      run: () => send(input, preparation, deadline, workDeadline, requestType, signal),
      stopWaiting() {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      },
      cancel(cause) {
        if (!waiting.delete(request)) return;
        request.stopWaiting();
        reject(cause);
      },
    };
    waiting.add(request);
    if (running) {
      signal?.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => request.cancel(runtimeError("static_weekly_compiler_queue_timeout",
        "The isolated compiler request expired while waiting for its serialized execution slot.")),
        Math.max(0, Math.ceil(workDeadline - monotonicNowMilliseconds())));
      timer.unref?.();
    }
    startNextRequest();
    return promise;
  }

  function compile(input = {}, options = {}) {
    return enqueue(input, null, options);
  }

  function compileAndPrepare(input = {}, preparation = {}, options = {}) {
    if(preparation?.kind==='regular-week-staffing'){
      try{
        if(Object.keys(preparation).join(',')!=='kind'||!Number.isFinite(options?.deadlineAtMilliseconds))
          throw runtimeError('static_weekly_compiler_request_deadline_invalid','The original staffing deadline is required.');
        return enqueue(captureRegularStaffingInput(input),Object.freeze({kind:'regular-week-staffing'}),options,'regular-week-staffing');
      }catch(error){return Promise.reject(error);}
    }
    if(preparation?.kind==='approved-manual-period'){
      try{
        if(Object.keys(preparation).join(',')!=='kind'||typeof options?.deadlineAtMilliseconds!=='number'||!Number.isFinite(options.deadlineAtMilliseconds))
          throw runtimeError('static_weekly_compiler_request_deadline_invalid','The original manual preparation deadline is required.');
        const captured=captureApprovedManualPeriodWorkerInput(input);
        return enqueue(captured,Object.freeze({kind:'approved-manual-period'}),options,'approved-manual-period');
      }catch(error){return Promise.reject(error);}
    }
    if (preparation?.kind === 'approved-pending-staffing') {
      try {
        if (Object.keys(preparation).join(',') !== 'kind'
          || typeof options?.deadlineAtMilliseconds !== 'number' || !Number.isFinite(options.deadlineAtMilliseconds))
          throw runtimeError('static_weekly_compiler_request_deadline_invalid', 'The original fixed preparation deadline is required.');
        const captured = captureApprovedPendingStaffingWorkerInput(input);
        return enqueue(captured, Object.freeze({kind:'approved-pending-staffing'}), options, 'approved-pending-staffing');
      } catch (error) { return Promise.reject(error); }
    }
    const kind = String(preparation?.kind || "");
    if (!new Set(["draft", "projection"]).has(kind)) {
      return Promise.reject(runtimeError("static_weekly_compiler_preparation_invalid", "The isolated compiler preparation kind is invalid."));
    }
    return enqueue(input, preparation, options);
  }

  function initialize(signal = null, deadline = null) {
    // Readiness initialization is not an out-of-band profile switch while a
    // fixed request owns the child. Preserve the existing serialized custody.
    const admitted = [...waiting];
    if (running) admitted.push(running);
    return admitted.length ? Promise.allSettled(admitted.map(request => request.promise)).then(() => {
      if (signal?.aborted) throw abortError(signal);
      if (closed) throw runtimeError('static_weekly_compiler_closed', 'The isolated compiler is closed.');
      return readiness();
    }) : start(signal, deadline);
  }

  function shutdown() {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      closed = true;
      state = "closed";
      const cause = runtimeError("static_weekly_compiler_closed", "The isolated compiler was closed by the production runtime.");
      for (const request of waiting) request.cancel(cause);
      const activeRequest = running?.promise;
      const candidate = worker;
      let activeInitialization = null;
      if (initialization?.candidate === candidate && !initialization.settled) {
        activeInitialization = initialization;
        activeInitialization.settled = true;
        clearTimeout(activeInitialization.timer);
        initialization = null;
      }
      const activePending = pending?.candidate === candidate ? pending : null;
      if (activePending) clearPending(activePending, () => {}, cause);
      let cleanupError = null;
      try { await discard(candidate, cause); }
      catch (error) { cleanupError = error; }
      activeInitialization?.reject(cleanupError || cause);
      activePending?.reject(cleanupError || cause);
      if (activeRequest) await activeRequest.catch(() => {});
      if (cleanupError) throw cleanupError;
      state = "closed";
    })();
    return shutdownPromise;
  }

  return { compile, compileAndPrepare,
    initialize, getReadiness: readiness, shutdown, terminateForTest: shutdown };
}

const productionRuntime = createStaticWeeklyCompilerRuntime();

export const compileStaticWeeklyScheduleIsolated = productionRuntime.compile;
export const compileAndPrepareStaticWeeklyScheduleIsolated = productionRuntime.compileAndPrepare;
export const prepareApprovedPendingStaffingWeekIsolated = (input, options) => productionRuntime.compileAndPrepare(input, {kind:'approved-pending-staffing'}, options);
export const initializeStaticWeeklyCompiler = productionRuntime.initialize;
export const getStaticWeeklyCompilerReadiness = productionRuntime.getReadiness;
export const shutdownStaticWeeklyCompiler = productionRuntime.shutdown;
export const terminateStaticWeeklyCompilerForTest = productionRuntime.terminateForTest;

export const prepareRegularStaffingIsolated=(input,options)=>productionRuntime.compileAndPrepare(input,{kind:'regular-week-staffing'},options);
export const prepareApprovedManualPeriodIsolated=(input,options)=>productionRuntime.compileAndPrepare(input,{kind:'approved-manual-period'},options);
