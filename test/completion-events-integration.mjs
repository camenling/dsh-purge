// Real Cordis + SessionStore delivery and message validation, without persistence.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { installCompletionGuard } from "../lib/completion-guard.js";
const require = createRequire(process.argv[2]);
const host = name => import(pathToFileURL(require.resolve(name)));
const { Context } = await host("@deepseek-ai/cordis");
const { SessionStore } = await host("@deepseek-ai/dsh-session");
const { createAssistantMessage, createUserMessage } = await host("@deepseek-ai/dsh-llm");
const ctx = new Context();
const store = new SessionStore(ctx);
const guard = installCompletionGuard(ctx);
const session = store.create("completion-events-fixture");
const pending = [];
const agent = { session, inbox: { nextStep: pending, hasPending: false, splice(_target, ...args) { pending.splice(...args); } } };
session.append("turn/start", { turn: 1 });
session.append("user/message", createUserMessage({ content: [{ type: "text", text: "请执行诊断" }], source: { kind: "user" } }), { surfaceOp: "append" });
session.append("assistant/message", { turn: 1, step: 1,
  message: createAssistantMessage({ content: [{ type: "reasoning", text: "fixture" }], source: { provider: "fixture", model: "fixture" } }),
  stream: [{ type: "chunk", time: Date.now(), chunk: { type: "finish", reason: { kind: "stop" } } }],
}, { surfaceOp: "append" });
await ctx.serial("agent/turn-stopping", { agent, turn: 1, signal: new AbortController().signal });
assert.equal(pending.length, 1, "real session publication must reach the guard");
session.append("user/message", pending.shift(), { surfaceOp: "append" });
assert.equal(guard.snapshot().recoveries, 1);
guard.dispose();
console.log("PASS real Cordis session/event and turn-stopping delivery enqueue a schema-valid recovery message");
