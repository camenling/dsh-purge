import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { ALL_PATCHES, applyReplacementsToText } from "../lib/core.js";
import { CWD_ONLY_SUFFIX, rewritePromptAssembly } from "../lib/identity.js";

// Run with the host's Electron in Node mode, --expose-internals, and the
// absolute path to dsh-system-prompt/lib/index.js as the first argument.
const entry = process.argv[2];
assert.ok(entry && path.isAbsolute(entry), "provide the host module's absolute path");
const require = createRequire(entry);
const { Context } = await import(pathToFileURL(require.resolve("@deepseek-ai/cordis")));
const patched = applyReplacementsToText(fs.readFileSync(entry, "utf8"), ALL_PATCHES.find((p) => p.id === 40));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-host-test-"));
try {
  const modulePath = path.join(temp, "system-prompt.mjs");
  fs.writeFileSync(modulePath, patched.text.replace(/from "(@deepseek-ai\/[^\"]+)"/g, (_, name) => `from ${JSON.stringify(pathToFileURL(require.resolve(name)).href)}`));
  const { SystemPrompt, renderPrompt, renderContextSnapshot } = await import(pathToFileURL(modulePath));
  for (const complete of [false, true]) {
    for (const suppressed of [false, true]) {
      const ctx = new Context();
      const prompt = new SystemPrompt(ctx, { includeHarnessIdentity: false, personaSuffix: CWD_ONLY_SUFFIX, includeRuntimeContext: !suppressed });
      prompt.variable("provider", () => "fixture-provider");
      prompt.variable("model", () => "fixture-model");
      prompt.context({ name: "working-directory:current", order: 100, text: "/tmp/fixture", required: true, interpolate: false });
      prompt.context({ name: "optional", order: 200, text: "Optional fixture." });
      prompt.section({ name: "preset", order: 50, text: "Complete fixture.", complete });
      prompt.tools(() => ({ schemas: [{ name: "fixture-tool", description: "Fixture only.", parameters: { type: "object", properties: {} } }] }));
      ctx.on("system-prompt/assemble", (assembly) => {
        const rewritten = rewritePromptAssembly(assembly, "", { capabilityProtocol: false });
        rewritten.sections.push({ name: "dsh-purge:fixture", text: "Fixture injection." });
        // The new host must still restore provider-owned tool declarations.
        return { ...rewritten, tools: [] };
      });
      const assembly = await prompt.assemble();
      assert.equal(assembly.tools[0].name, "fixture-tool");
      assert.ok(assembly.contexts.some((c) => c.name === "working-directory:current"));
      assert.equal(assembly.contexts.some((c) => c.name === "optional"), !suppressed);
      assert.match(renderPrompt(assembly), /Fixture injection\./);
      assert.match(renderPrompt(assembly), /Complete fixture\./);
      assert.doesNotMatch(renderPrompt(assembly), /\{\{cwd\}\}/);
      assert.match(renderContextSnapshot(assembly), /\/tmp\/fixture/);
      console.log(`PASS real host assembly/render: complete=${complete}, suppressed=${suppressed}`);
    }
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
