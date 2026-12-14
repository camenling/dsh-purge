import { randomUUID } from "node:crypto";

export const INCOMPLETE_RESPONSE_CODE = "DSH_INCOMPLETE_RESPONSE";
export const RECOVERY_LIMIT = 2;
export const RECOVERY_TEXT = "上一条响应在没有交付正文的情况下结束了。请继续完成当前用户请求，不要只回复‘好’或‘开始执行’。需要工具时调用真实工具；已经成功执行过的操作不要重复。若任务已完成，请给出实际结果；若缺少必要信息或操作受阻，请明确说明。不要将内部推理作为交付结果。";

const textOf = message => (Array.isArray(message?.content) ? message.content : [])
  .filter(block => block?.type === "text")
  .map(block => typeof block.text === "string" ? block.text : "").join("\n");

/** Conservative: never infer task success, and never replay a tool call. */
export function incompleteOutput(message, userText = "") {
  const blocks = Array.isArray(message?.content) ? message.content : [];
  if (blocks.some(block => block && !["text", "reasoning"].includes(block.type))) return null;
  const text = textOf(message).trim();
  if (!text) {
    if (/(?:无需|不要|不用|不必|请勿)(?:再)?(?:回复|回答|响应)(?:[。！.!\n]|$)|(?:do not respond|don't reply|remain silent|no reply)(?:[.!\n]|$)/i.test(userText.trim())) return null;
    return "empty";
  }
  // Short, explicitly requested exact/quoted replies are valid output.
  const replyRequest = userText.replace(/(?:不要|别|请勿|不应|不准)(?:再)?(?:只|仅)[^，,。.;；\n]*/g, "");
  if (/(?:只|仅|原样|照抄|逐字|重复|复述).{0,10}(?:回|说|答|输出|打印)|(?:reply|respond|say|output|print|repeat).{0,25}(?:only|exact|verbatim)|(?:only|exactly).{0,20}(?:reply|respond|say|output)/i.test(replyRequest)) return null;
  const compact = text.replace(/^(?:黑客佬大|老板)[，,：:\s]*/, "")
    .replace(/[\s，,。.!！:：;；…]/g, "");
  if (compact.length > 24) return null;
  if (/^(?:好|好的|收到|明白|可以|行)?(?:我(?:会|来)?)?(?:现在|正在|马上|立即|这就|接下来)?(?:开始|继续)?执行(?:中)?$/.test(compact)) return "acknowledgement";
  if (/^(?:好|好的|收到|明白|可以|行)$/.test(compact)
      && /(?:执行|继续|运行|验证|测试|修复|安装|重装)/.test(userText)) return "acknowledgement";
  return null;
}

export function finishKind(event) {
  const stream = Array.isArray(event?.data?.stream) ? event.data.stream : [];
  for (let i = stream.length - 1; i >= 0; i--) {
    if (stream[i]?.type === "chunk" && stream[i].chunk?.type === "finish") return stream[i].chunk.reason?.kind;
  }
  return undefined;
}

export function makeRecoveryMessage() {
  return {
    id: `dsh-purge-completion-${randomUUID()}`,
    role: "user",
    content: [{ type: "text", text: RECOVERY_TEXT }],
    source: { kind: "dsh-purge", form: "notice", summary: "completion-recovery" },
  };
}

/** Same-turn recovery through the official stopping seam; no idle timers. */
export function installCompletionGuard(ctx, { getConfig = () => ({}) } = {}) {
  let turns = new WeakMap();
  const disposers = [];
  const stats = { recoveries: 0, exhausted: 0 };
  const listen = (name, handler) => disposers.push(ctx.on(name, handler, { global: true }));
  listen("session/event", (session, event) => {
    if (event.type === "turn/start") {
      turns.set(session, { turn: event.data.turn, retries: 0, last: null, handledSeq: null, userText: "" });
      return;
    }
    const state = turns.get(session);
    if (!state) return;
    if (event.type === "turn/end") { turns.delete(session); return; }
    if (event.type === "user/message" && event.data?.source?.kind === "user") state.userText = textOf(event.data);
    if (event.type === "assistant/message" && event.data?.turn === state.turn) state.last = event;
  });
  listen("agent/turn-stopping", ({ agent, turn, signal }) => {
    const cfg = getConfig();
    if (cfg.enabled === false || cfg.autoRetry === false || cfg.completionRecovery === false || signal?.aborted) return;
    const state = turns.get(agent?.session);
    if (!state || state.turn !== turn || !state.last || state.last.interrupted || state.last.data?.interrupted) return;
    if (state.handledSeq === state.last.seq || finishKind(state.last) !== "stop") return;
    const issue = incompleteOutput(state.last.data.message, state.userText);
    if (!issue) return;
    const inbox = agent?.inbox;
    if (!inbox || typeof inbox.splice !== "function" || !Array.isArray(inbox.nextStep)) return;
    // User input takes priority. Do not enqueue followups after a stop/cancel,
    // or race another plugin's pending next-step/next-turn input.
    const pending = typeof inbox.hasPending === "function" ? inbox.hasPending() : inbox.hasPending;
    if (pending || inbox.nextStep.length || inbox.nextTurn?.length) return;
    signal?.throwIfAborted();
    if (state.retries >= RECOVERY_LIMIT) {
      stats.exhausted++;
      const error = new Error(`${INCOMPLETE_RESPONSE_CODE}: 本轮已自动续跑 ${RECOVERY_LIMIT} 次，最新响应仍只有推理或执行确认；已停止续跑，未将任务标记为完成。已有工具操作不会撤销。`);
      error.code = INCOMPLETE_RESPONSE_CODE;
      throw error;
    }
    inbox.splice("next-step", inbox.nextStep.length, 0, [makeRecoveryMessage()]);
    state.retries++;
    state.handledSeq = state.last.seq;
    stats.recoveries++;
  });
  return {
    snapshot: () => ({ ...stats, maxRetries: RECOVERY_LIMIT }),
    dispose() {
      for (const dispose of disposers.splice(0)) if (typeof dispose === "function") dispose();
      turns = new WeakMap();
    },
  };
}
