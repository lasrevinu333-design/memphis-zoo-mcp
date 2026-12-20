// Offline protocol checks can inject a recording executor. There is no live child entry point.
import { assertClosedRecurringOperationInput, assertClosedRecurringOperationReceipt } from "./static-weekly-recurring-operation-envelope.js";
import { recurringOperationSourceManifest } from "./static-weekly-recurring-operation-source.js";

const HEX = /^[a-f0-9]{64}$/;
const NONCE = /^[a-f0-9]{48}$/;

function privateError(code) { return Object.assign(new Error(code), { code }); }

export function createRecurringOperationChildProtocol({
  sourceManifest = recurringOperationSourceManifest,
  execute,
  send,
  close,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  if (typeof execute !== "function") throw new TypeError("An explicit protocol test executor is required.");
  if (typeof send !== "function" || typeof close !== "function") throw new TypeError("Private child IPC and close callbacks are required.");
  let state = "new";
  let nonce = null;
  let sourceDigest = null;
  let timer = null;
  let controller = null;
  const finish = async (message) => {
    if (state === "closed") return;
    state = "closed";
    clearTimer(timer);
    try { if (message) await send(message); } finally { await close(); }
  };
  return async function receive(message) {
    if (state === "closed") return;
    if (message?.type === "cancel-before-work" && state !== "running") {
      await finish(null);
      return;
    }
    if (state === "new") {
      if (message?.type !== "init" || !NONCE.test(message.nonce || "") || !HEX.test(message.sourceDigest || "")) {
        await finish(null); return;
      }
      nonce = message.nonce;
      sourceDigest = message.sourceDigest;
      let current;
      try { current = sourceManifest(); } catch { await finish(null); return; }
      if (current?.digest !== sourceDigest) { await finish(null); return; }
      state = "ready";
      await send({ type: "ready", nonce, sourceDigest });
      return;
    }
    if (state !== "ready" || message?.type !== "run" || message.nonce !== nonce
      || message.sourceDigest !== sourceDigest || !Number.isSafeInteger(message.remainingMilliseconds)
      || message.remainingMilliseconds < 1 || message.remainingMilliseconds > 60_000) {
      await finish(null); return;
    }
    let input;
    try { input = assertClosedRecurringOperationInput(message.input); }
    catch { await finish(null); return; }
    try { if (sourceManifest()?.digest !== sourceDigest) { await finish(null); return; } }
    catch { await finish(null); return; }
    state = "running";
    controller = new AbortController();
    const childDeadlineAt = performance.now() + message.remainingMilliseconds;
    timer = setTimer(() => controller.abort(privateError("static_weekly_operation_deadline")), message.remainingMilliseconds);
    timer?.unref?.();
    let response;
    try {
      const receipt = await execute(input, { signal: controller.signal, remainingMilliseconds: message.remainingMilliseconds });
      if (sourceManifest()?.digest !== sourceDigest) throw privateError("static_weekly_operation_source_changed");
      const closedReceipt = assertClosedRecurringOperationReceipt(receipt, input);
      if (controller.signal.aborted || performance.now() >= childDeadlineAt) throw privateError("static_weekly_operation_deadline");
      response = { type: "result", nonce, sourceDigest, status: "ok",
        receipt: closedReceipt };
    } catch (error) {
      const failureCode = typeof error?.code === "string" && /^static_weekly_[a-z0-9_]{1,100}$/.test(error.code)
        ? error.code : null;
      response = { type: "result", nonce, sourceDigest,
        status: controller.signal.aborted || error?.code === "static_weekly_recurring_confirmation_outcome_unknown"
          || error?.code === "static_weekly_operation_outcome_unknown"
          || error?.code === "static_weekly_operation_deadline" ? "unknown" : "failed",
        ...(failureCode ? { failureCode } : {}) };
    }
    await finish(response);
  };
}
