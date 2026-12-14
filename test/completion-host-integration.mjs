// Execute the actual installed turn() method against deterministic responses.
// No network calls, shell commands or persisted conversations are involved.
import fs from "node:fs";
import assert from "node:assert/strict";
import { installCompletionGuard, INCOMPLETE_RESPONSE_CODE } from "../lib/completion-guard.js";

const file = process.argv[2];
assert.ok(file, "pass the installed dsh-agent-loop/lib/index.js path");
const source = fs.readFileSync(file, "utf8");
const start = source.indexOf("\tasync turn() {");
const end = source.indexOf("\tasync step(decision) {", start);
assert.ok(start >= 0 && end > start);
class LlmError extends Error {}
class ToolActivationError extends Error {}
const ActualTurn = new Function("ToolCallRecovery", "LlmError", "ToolActivationError", "abortedCancelCause", "errorChain",
  `return class { ${source.slice(start, end)} };`)(class { observe() {} results() { return []; } }, LlmError, ToolActivationError,
  signal => signal.aborted ? { kind: "user" } : undefined, error => String(error));

async function scenario(outputs) {
  const listeners = new Map();
  const ctx = { on: (name, fn) => { const bucket = listeners.get(name) || new Set();bucket.add(fn);listeners.set(name, bucket);return () => bucket.delete(fn); } };
  const emit = (name, ...args) => { for (const fn of listeners.get(name) || []) fn(...args); };
  const guard = installCompletionGuard(ctx);
  const events = [];
  const session = { append(type, data) { const event = { type, data, seq: events.length };events.push(event);emit("session/event", session, event);return event; } };
  const inbox = { nextStep: [], nextTurn: [], get hasPending() { return !!(this.nextStep.length || this.nextTurn.length); }, splice(_target, ...args) { this.nextStep.splice(...args); } };
  const agent = new ActualTurn();let requests = 0, toolCalls = 0, disposals = 0;
  Object.assign(agent, { id: "fixture", ctx, session, inbox, phase: { kind: "running", turn: 0, step: 0, abort: new AbortController() },
    dispatch: { serial: async (name, payload) => { for (const fn of listeners.get(name) || []) await fn({ agent, ...payload }); } },
    throwError(error) { throw error; },
    preStep: async () => ({ kind: "enter", messages: inbox.nextStep.splice(0), toolSet: { dispose() { disposals++; } } }),
    step: async () => {
      const output = outputs[requests++];assert.ok(output, "unexpected extra request");
      const content = output === "empty" ? [{ type: "reasoning", text: "fixture" }] : output === "tool" ? [{ type: "tool-call", name: "fixture" }] : [{ type: "text", text: output }];
      session.append("assistant/message", { turn: 1, step: requests, message: { content }, stream: [{ type: "chunk", chunk: { type: "finish", reason: { kind: output === "tool" ? "tool-calls" : "stop" } } }] });
      if (output === "tool") { toolCalls++;session.append("tool/result", { turn: 1 });return null; }
      return { kind: "completed" };
    },
  });
  inbox.nextStep.push({ content: [{ type: "text", text: "fixture request" }] });
  let error;try { await agent.turn(); } catch (e) { error = e; }
  guard.dispose();
  return { error, requests, toolCalls, disposals, reason: events.findLast(e => e.type === "turn/end")?.data.reason };
}

let result = await scenario(["empty", "tool", "真实结果"]);
assert.equal(result.error, undefined);assert.equal(result.requests, 3);assert.equal(result.toolCalls, 1);assert.equal(result.reason.kind, "completed");
console.log("PASS empty completion continues within the same real host turn, executes the tool once, then returns text");
result = await scenario(["开始执行。", "真实结果"]);
assert.equal(result.error, undefined);assert.equal(result.requests, 2);assert.equal(result.reason.kind, "completed");
console.log("PASS promise-only completion is recovered without an idle followup race");
result = await scenario(["empty", "empty", "empty"]);
assert.equal(result.error?.code, INCOMPLETE_RESPONSE_CODE);assert.equal(result.requests, 3);assert.equal(result.reason.kind, "error");
console.log("PASS repeated empty completion ends as an observable error, not success or an infinite loop");
result = await scenario(["tool", "真实结果"]);
assert.equal(result.error, undefined);assert.equal(result.requests, 2);assert.equal(result.toolCalls, 1);
console.log("PASS normal tool execution is not replayed");
