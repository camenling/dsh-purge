import assert from "node:assert/strict";
import { test } from "node:test";
import { isRewindMarker, rewindVisibleEntries } from "../lib/rewind-client-compat.js";
import { nativePatchReason } from "../lib/compat-rc5.js";
import { groupPatchesForDisplay, tallyDisplayPatches } from "../lib/core.js";
const entry = (seq, type, extra = {}) => ({ event: { seq, type, ...extra } });
const marker = (seq, start, end, sources = []) => entry(seq, "user/message", { data: { id: `rewind-${seq}` }, surfaceOp: { op: "replace", startSeq: start, endSeq: end }, sourceEventSeqs: sources });
const history = [entry(0, "system/message"), entry(1, "turn/start"), entry(2, "user/message"), entry(3, "assistant/message"), entry(4, "turn/end"), entry(5, "turn/start"), entry(6, "user/message"), entry(7, "tool/result"), entry(8, "assistant/message"), entry(9, "turn/end")];

test("rewind removes only the cut turn, preserves prior turns and system", () => {
  const input = [...history, marker(10, 6, 8), entry(11, "user/message")];
  const before = structuredClone(input);
  assert.deepEqual(rewindVisibleEntries(input).map(x => x.event.seq), [0, 1, 2, 3, 4, 11]);
  assert.deepEqual(input, before);
});
test("multiple rewinds preserve later messages and accept compressed ranges", () => {
  const input = [...history, marker(10, 6, 8, [[6,8]]), marker(11, 2, 3, [2,3]), entry(12, "user/message")];
  assert.deepEqual(rewindVisibleEntries(input).map(x => x.event.seq), [0,12]);
});
test("partial windows and huge ranges do not allocate a set for every seq", () => {
  assert.deepEqual(rewindVisibleEntries([history[0], marker(10, 0, Number.MAX_SAFE_INTEGER)]).map(x=>x.event.seq), [0]);
  assert.equal(isRewindMarker(entry(2,'user/message').event), false);
});
test("serialized client helpers remain standalone", () => {
  const run = new Function(`${isRewindMarker.toString()}\n${rewindVisibleEntries.toString()}\nreturn rewindVisibleEntries;`)();
  assert.deepEqual(run([...history,marker(10,6,8)]), history.slice(0,5));
});
test("native-equivalence checks never accept empty, unknown, or old forbidden code", () => {
  for (const id of [53,80,82]) {
    assert.equal(nativePatchReason('',{id},''),'');
    assert.equal(nativePatchReason('unknown new implementation',{id},''),'');
  }
  const web='runtimeCtx.shellEnv.register({ const appRootUrl = () => Do not start a replacement server';
  assert.equal(nativePatchReason(web,{id:53},'/dsh-web-app/lib/index.js'),'');
});
test("native state is displayed and counted separately from applied/skipped", () => {
  const rows=groupPatchesForDisplay([{id:53,layer:'test'}],{53:'native'},'desktop');
  assert.equal(rows[0].status,'native');
  const counts=tallyDisplayPatches(rows);
  assert.equal(counts.native,1); assert.equal(counts.applied,0); assert.equal(counts.skipped,0);
});
