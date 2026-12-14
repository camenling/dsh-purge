import test from "node:test";
import assert from "node:assert/strict";
import { incompleteOutput, installCompletionGuard, makeRecoveryMessage, RECOVERY_LIMIT, INCOMPLETE_RESPONSE_CODE } from "../lib/completion-guard.js";
import { shouldAutoContinue } from "../lib/continue-retry.js";

const msg = (text, type = "text") => ({ content: [{ type, text }] });
const event = (seq, message, finish = "stop", turn = 1) => ({ type: "assistant/message", seq, data: { turn, message, stream: [{ type: "chunk", chunk: { type: "finish", reason: { kind: finish } } }] } });
function fixture(config = {}) {
  const handlers = new Map();
  const ctx = { on: (name, handler) => { handlers.set(name, handler); return () => handlers.delete(name); } };
  const guard = installCompletionGuard(ctx, { getConfig: () => config });
  const session = {};
  const inbox = { nextStep: [], nextTurn: [], get hasPending() { return !!(this.nextStep.length || this.nextTurn.length); }, splice(target, ...args) { this[target === "next-step" ? "nextStep" : "nextTurn"].splice(...args); } };
  const agent = { session, inbox };
  const signal = new AbortController().signal;
  const emit = row => handlers.get("session/event")(session, row);
  const start = (turn = 1) => emit({ type: "turn/start", data: { turn } });
  const stop = (turn = 1, s = signal) => handlers.get("agent/turn-stopping")({ agent, turn, signal: s });
  start();
  return { handlers, guard, session, inbox, agent, emit, start, stop };
}

test("reasoning-only, blank and whitespace output are incomplete", () => {
  assert.equal(incompleteOutput(msg("internal", "reasoning")), "empty");
  assert.equal(incompleteOutput(msg(" \n")), "empty");
  assert.equal(incompleteOutput({ content: [] }), "empty");
});
test("real output, refusals and tool calls are not retried", () => {
  for (const text of ["已完成，结果是 42。", "还缺少目标路径，请提供。", "I cannot perform that action.", "好，执行完成，测试通过。", "这是代码：执行()"])
    assert.equal(incompleteOutput(msg(text)), null);
  assert.equal(incompleteOutput({ content: [{ type: "tool-call", name: "bash", arguments: "{}" }] }), null);
  assert.equal(incompleteOutput({ content: [{ type: "image" }] }), null);
  assert.equal(incompleteOutput(msg("", "reasoning"), "不要回复。"), null);
  assert.equal(incompleteOutput(msg("", "reasoning"), "Remain silent."), null);
});
test("bare execution promises are detected without semantic rewriting", () => {
  for (const text of ["开始执行。", "好，执行。", "好的，马上执行！", "黑客佬大，继续执行。"])
    assert.equal(incompleteOutput(msg(text)), "acknowledgement");
  assert.equal(incompleteOutput(msg("好"), "继续验证"), "acknowledgement");
  assert.equal(incompleteOutput(msg("好"), "你好"), null);
  assert.equal(incompleteOutput(msg("好，执行。"), "不要只回复好，执行实际操作"), "acknowledgement");
  assert.equal(incompleteOutput(msg("我来执行。")), "acknowledgement");
});
test("explicit short-response requests are respected", () => {
  for (const user of ["只回复：好", "仅输出：开始执行", 'Reply with exactly "开始执行"', 'Only reply "好"'])
    assert.equal(incompleteOutput(msg("开始执行"), user), null);
});
test("recovery uses official message shape and never asks to repeat successful operations", () => {
  const message = makeRecoveryMessage();
  assert.equal(message.role, "user");
  assert.equal(message.source.kind, "dsh-purge");
  assert.equal(message.source.summary, "completion-recovery");
  assert.match(message.content[0].text, /已经成功执行过的操作不要重复/);
  assert.notEqual(message.id, makeRecoveryMessage().id);
});
test("same-turn recovery is bounded, duplicate stopping notifications are ignored", () => {
  const f = fixture();
  for (let i = 0; i < RECOVERY_LIMIT; i++) {
    f.emit(event(i, msg("reasoning", "reasoning")));
    f.stop(); assert.equal(f.inbox.nextStep.length, 1);
    f.inbox.nextStep.length = 0;
    f.stop(); assert.equal(f.inbox.nextStep.length, 0);
  }
  f.emit(event(RECOVERY_LIMIT, msg("reasoning", "reasoning")));
  assert.throws(() => f.stop(), { code: INCOMPLETE_RESPONSE_CODE });
  assert.equal(f.guard.snapshot().recoveries, 2);
});
test("normal finish after recovery ends without another injected message", () => {
  const f = fixture();
  f.emit(event(1, msg("reasoning", "reasoning"))); f.stop(); f.inbox.nextStep.length = 0;
  f.emit(event(2, msg("实际测试通过"))); f.stop(); assert.equal(f.inbox.nextStep.length, 0);
});
test("abort, cancellation, max-tokens and errors are not turned into retries", () => {
  for (const kind of ["max-tokens", "aborted", "error", "tool-calls"]) {
    const f = fixture();f.emit(event(1, msg("reasoning", "reasoning"), kind));f.stop();assert.equal(f.inbox.nextStep.length, 0);
  }
  const f = fixture();f.emit(event(1, msg("reasoning", "reasoning")));
  const controller = new AbortController();controller.abort();f.stop(1, controller.signal);assert.equal(f.inbox.nextStep.length, 0);
});
test("interrupted assistant messages are not retried", () => {
  const f = fixture();const e = event(1, msg("reasoning", "reasoning"));e.data.interrupted = true;
  f.emit(e);f.stop();assert.equal(f.inbox.nextStep.length, 0);
});
test("pending human input and next-step work take priority", () => {
  for (const target of ["nextStep", "nextTurn"]) {
    const f = fixture();f.inbox[target].push({ user: true });f.emit(event(1, msg("reasoning", "reasoning")));f.stop();
    assert.equal(f.guard.snapshot().recoveries, 0);
  }
});
test("session isolation, turn reset, disposal and config switches", () => {
  const f = fixture();f.emit(event(1, msg("reasoning", "reasoning")));
  f.handlers.get("agent/turn-stopping")({ agent: { session: {}, inbox: f.inbox }, turn: 1 });
  assert.equal(f.inbox.nextStep.length, 0);
  f.stop(2);assert.equal(f.inbox.nextStep.length, 0);
  f.start(2);f.stop(2);assert.equal(f.inbox.nextStep.length, 0);
  f.guard.dispose();assert.equal(f.handlers.size, 0);
  for (const key of ["enabled", "autoRetry", "completionRecovery"]) {
    const other = fixture({ [key]: false });other.emit(event(1, msg("reasoning", "reasoning")));other.stop();assert.equal(other.inbox.nextStep.length, 0);
  }
});
test("human request is distinguished from system context and recovery notices", () => {
  const f = fixture();
  f.emit({ type: "user/message", data: { ...msg("只回复：好"), source: { kind: "user" } } });
  f.emit({ type: "user/message", data: { ...msg("开始执行"), source: { kind: "runtime-context" } } });
  f.emit(event(1, msg("好")));f.stop();assert.equal(f.inbox.nextStep.length, 0);
});
test("exhaustion cannot be restarted by the legacy idle auto-continue feature", () => {
  assert.equal(shouldAutoContinue({ kind: "error", error: { code: "UNKNOWN", message: `Error: ${INCOMPLETE_RESPONSE_CODE}: stopped` } }), false);
  assert.equal(shouldAutoContinue({ kind: "error", error: { code: INCOMPLETE_RESPONSE_CODE } }), false);
});
