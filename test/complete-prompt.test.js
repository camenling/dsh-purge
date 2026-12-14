import assert from "node:assert/strict";
import { test } from "node:test";
import { ALL_PATCHES, applyReplacementsToText, hostPromptKeepsInject } from "../lib/core.js";

const patch = ALL_PATCHES.find((entry) => entry.id === 40);
// The 0.2.2-rc.5 return layout: tools remain provider-owned, and required
// runtime contexts survive suppression. Do not replace this with the old layout.
const source = `// system-prompt/assemble; [dsh-purge] identity stripped
if (completeSection === void 0 && !runtimeContextSuppressed) return {
  ...transformed,
  tools
};
const requiredContexts = new Set([...contextByName.values()].filter((entry) => entry.required === true).map((entry) => entry.name));
return {
  ...transformed,
  tools,
  sections: completeSection === void 0 ? transformed.sections : [completeSection],
  contexts: runtimeContextSuppressed ? transformed.contexts.filter((entry) => requiredContexts.has(entry.name)) : transformed.contexts
};`;
const applied = applyReplacementsToText(source, patch);
const run = new Function("transformed", "tools", "completeSection", "runtimeContextSuppressed", "contextByName", applied.text);
const complete = { name: "preset", text: "Complete fixture." };
const inject = { name: "dsh-purge:fixture", text: "Fixture injection." };
const instruction = { name: "agent-instructions", text: "Workspace fixture." };
const tools = [{ name: "fixture-tool", parameters: { type: "object" } }];
const contexts = [{ name: "working-directory:current", text: "/tmp/fixture" }, { name: "optional", text: "Optional fixture." }];
const registry = new Map(contexts.map((entry) => [entry.name, { ...entry, required: entry.name === "working-directory:current" }]));

test("0.2.2 patch matches, passes the host check, and is idempotent", () => {
  assert.equal(applied.changed, true);
  assert.equal(hostPromptKeepsInject(source), false);
  assert.equal(hostPromptKeepsInject(applied.text), true);
  assert.deepEqual(applyReplacementsToText(applied.text, patch), { text: applied.text, changed: false });
});

for (const completeMode of [false, true]) {
  for (const suppressed of [false, true]) {
    test(`complete=${completeMode}, suppression=${suppressed}: preserve tools and required contexts`, () => {
      const transformed = { sections: [complete, instruction, inject], contexts, tools: ["not-provider-owned"], variables: { model: "fixture" } };
      const before = structuredClone(transformed);
      const result = run(transformed, tools, completeMode ? complete : undefined, suppressed, registry);
      assert.deepEqual(result.sections, completeMode ? [inject, instruction, complete] : transformed.sections);
      assert.equal(result.tools, tools);
      assert.deepEqual(result.contexts, suppressed ? [contexts[0]] : contexts);
      assert.deepEqual(result.variables, transformed.variables);
      assert.deepEqual(transformed, before);
    });
  }
}

test("a complete preset without injected content stays usable", () => {
  const result = run({ sections: [complete], contexts }, tools, complete, false, registry);
  assert.deepEqual(result.sections, [complete]);
});

test("new host patch tolerates tabs and CRLF", () => {
  const text = source.replace(/^  /gm, "\t\t\t").replace(/\n/g, "\r\n");
  const result = applyReplacementsToText(text, patch);
  assert.equal(result.changed, true);
  assert.equal(hostPromptKeepsInject(result.text), true);
  assert.equal(applyReplacementsToText(result.text, patch).changed, false);
});

test("legacy complete-prompt layout is still patched", () => {
  const legacy = `\t\tconst transformed = await this.ctx.waterfall(scopeTarget(this, scope), "system-prompt/assemble", assembly, context, () => Promise.resolve(assembly));
\t\tif (completeSection === void 0 && !runtimeContextSuppressed) return transformed;
\t\treturn {
\t\t\t...transformed,
\t\t\tsections: completeSection === void 0 ? transformed.sections : [completeSection],
\t\t\tcontexts: runtimeContextSuppressed ? [] : transformed.contexts
\t\t};`;
  const result = applyReplacementsToText(legacy, patch);
  assert.equal(result.changed, true);
  assert.ok(result.text.includes("every mode keeps system inject"));
  assert.equal(applyReplacementsToText(result.text, patch).changed, false);
});
