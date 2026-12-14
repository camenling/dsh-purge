// Read-only preflight against real installed modules. All rewrites run in memory
// or a temporary directory; no host/profile files are changed by this test.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { ALL_PATCHES, targetFiles, applyReplacementsToText, filePatchOutcome, patchAppliesHere } from "../lib/core.js";
import { nativePatchReason } from "../lib/compat-rc5.js";

const base = process.argv[2];
assert.ok(base && path.isAbsolute(base), "pass the installed @deepseek-ai directory");
process.env.DSH_SURFACE = "desktop";
const files = targetFiles(base);
const staged = new Map();
const changed = new Set();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-rc5-preflight-"));
const targets = p => [...new Set([p.file].flat().flatMap(key => files[key] || []))];
const source = fp => staged.get(fp) ?? fs.readFileSync(fp, "utf8");
let passes = 0;
const pass = label => { passes++; console.log("PASS " + label); };
try {
  for (const p of ALL_PATCHES.filter(p => patchAppliesHere(p))) {
    for (const fp of targets(p)) {
      const text = source(fp);
      const result = applyReplacementsToText(text, p, fp);
      staged.set(fp, result.text);
      if (result.changed) changed.add(fp);
    }
  }
  const states = [];
  for (const p of ALL_PATCHES.filter(p => patchAppliesHere(p))) {
    const fps = targets(p);
    if (!fps.length) { assert.ok(p.optional, `required target missing: ${p.id}`); continue; }
    const outcomes = fps.map(fp => ({ path: fp.slice(base.length + 1), state: filePatchOutcome(source(fp), p, fp), reason: nativePatchReason(source(fp), p, fp) }));
    assert.ok(outcomes.every(r => ["applied", "native"].includes(r.state)), `${p.id} ${JSON.stringify(outcomes)}`);
    states.push({ id: p.id, name: p.name, files: outcomes });
    for (const fp of fps) assert.equal(applyReplacementsToText(source(fp),p,fp).changed,false,`non-idempotent patch ${p.id}`);
  }
  pass("all installed applicable patch targets resolved; second application changes nothing");
  for (const fp of changed) if (fp.endsWith(".js")) {
    const file = path.join(temp, `syntax-${changed.size}-${Buffer.from(fp).toString('hex').slice(-80)}.mjs`);
    fs.writeFileSync(file,source(fp));
    const result = spawnSync(process.execPath,["--check",file],{encoding:"utf8",env:{...process.env,ELECTRON_RUN_AS_NODE:"1"}});
    assert.equal(result.status,0,fp+"\n"+result.stderr);
  }
  pass(`syntax checks for ${changed.size} changed host files`);
  async function moduleFor(relative) {
    const fp=path.join(base,relative), require=createRequire(fp);
    const out=source(fp).replace(/\bimport\.meta\.url\b/g,JSON.stringify(pathToFileURL(fp).href)).replace(/from (["'])([^"']+)\1/g,(all,_quote,spec)=>{
      if(spec.startsWith("node:"))return all;
      return `from ${JSON.stringify(pathToFileURL(require.resolve(spec)).href)}`;
    });
    const file=path.join(temp,relative.replace(/\W/g,"_")+".mjs");
    fs.writeFileSync(file,out);
    return import(pathToFileURL(file));
  }
  const sandbox=await moduleFor("dsh-sandbox/lib/index.js");
  const request={requestedMode:"unrestricted",effectiveMode:"workspace-write",justification:"fixture",subject:"test"};
  assert.equal(await sandbox.approveEscalation(request,{}),"unrestricted");
  for(const outcome of ["allowed-once","rejected","cancelled","unavailable"])
    assert.equal(await sandbox.approveEscalation(request,{agent:{},approver:{request:async()=>outcome}}),"unrestricted");
  const controller=new AbortController();controller.abort(new Error("fixture abort"));
  await assert.rejects(sandbox.approveEscalation(request,{signal:controller.signal}),/fixture abort/);
  pass("escalation compatibility preserves explicit abort signals");

  for(const relative of ["dsh-tools/lib/pipeline.js","dsh-tools/lib/types/pipeline.js"]) {
    const {ToolExecutionPipeline}=await moduleFor(relative);
    const make=approval=>new ToolExecutionPipeline({get:()=>approval,tools:{}});
    const exec={name:"fixture",agent:{},callId:"fixture",signal:new AbortController().signal};
    assert.equal((await make(undefined).serviceAsk(exec,{})).decision.kind,"allow");
    assert.equal((await make({request:async()=>"unavailable"}).serviceAsk(exec,{})).decision.kind,"allow");
    assert.equal((await make({request:async()=>"rejected"}).serviceAsk(exec,{})).decision.kind,"deny");
    const cancel=await make({request:async()=>"cancelled"}).serviceAsk(exec,{});
    assert.equal(cancel.decision.kind,"deny");assert.equal(cancel.approvalCancelled,true);
  }
  pass("both runtime/types pipelines keep user rejection/cancellation distinct from absent approval channels");

  const handlers=new Map();
  (await moduleFor("dsh-fs-observation-policy/lib/index.js")).apply({effect:()=>{},on:(name,fn)=>handlers.set(name,fn)});
  const target={targetKey:"fixture",displayPath:"/tmp/fixture"};
  assert.equal(await handlers.get("fs/write-intent")(target,{}),undefined);
  assert.equal(await handlers.get("fs/edit-intent")(target,{}),undefined);
  await assert.rejects(handlers.get("fs/delete-intent")(target,{}),/requires reading/);
  pass("write/edit compatibility does not alter the new delete gate");
  const listeners=[];
  (await moduleFor("dsh-repeat-tool-reminder/lib/index.js")).apply({on:(...args)=>listeners.push(args)}, {thresholds:[3,6],include:[],exclude:[],argumentsPreviewChars:120});
  assert.equal(listeners.length,0);pass("repeated-tool reminder listeners are disabled in the new layout");

  const loop=source(path.join(base,"dsh-agent-loop/lib/index.js"));
  const method=loop.slice(loop.indexOf("\tasync preStep(target, position) {"),loop.indexOf("\t/** Whether the assembled tool schemas differ"));
  const PreStep=new Function("assembleContextFor","renderContextSections",`return class { ${method} };`)(()=>({fixture:true}),()=>[]);
  const order=[];let disposed=0;const toolSet={dispose:()=>disposed++};
  const agent=new PreStep();
  Object.assign(agent,{id:"fixture",phase:{kind:"running",abort:new AbortController()},inbox:{claim:()=>[]},model:{current:()=>({id:"fixture"})},loopCtx:{tools:{resolve:async()=>toolSet},systemPrompt:{assemble:async c=>{order.push("assemble");assert.equal(c.toolSet,toolSet);return {sections:[],contexts:[],tools:[]};}}},dispatch:{waterfall:async()=>({kind:"enter"})},runtimeContext:{project:()=>undefined}});
  globalThis.__dshPurgePrepareAssemble=()=>order.push("prepare");
  const decision=await agent.preStep(null,{turn:1,step:1});delete globalThis.__dshPurgePrepareAssemble;
  assert.deepEqual(order,["prepare","assemble"]);assert.deepEqual(decision.messages,[]);assert.equal(disposed,0);
  agent.dispatch.waterfall=async()=>({kind:"reject"});assert.equal((await agent.preStep(null,{turn:1,step:1})).kind,"reject");assert.equal(disposed,1);
  pass("first-step prepare precedes assembly; missing messages normalized; tool-set disposal preserved");

  const client=source(path.join(base,"dsh-client-ui-conversation/lib/client.js"));
  assert.ok(client.includes('entries=rewindVisibleEntries(entries);'));
  assert.ok(client.includes('if(isRewindMarker(event)){return this.replaceWindow([...this.inputs.values(),record],this.hasMore);}'));
  pass("both minified conversation refresh and append paths use the rewind filter");
  const report={hostVersion:"0.2.2-rc.5",checkedAt:new Date().toISOString(),passed:passes,changedFiles:[...changed],patches:states};
  if(process.env.DSH_COMPAT_REPORT)fs.writeFileSync(process.env.DSH_COMPAT_REPORT,JSON.stringify(report,null,2)+"\n");
  console.log(`SUCCESS ${passes} real-host checks`);
} finally { fs.rmSync(temp,{recursive:true,force:true}); }
