import assert from "node:assert/strict";
import { test } from "node:test";
import { CWD_ONLY_SUFFIX, rewritePromptAssembly } from "../lib/identity.js";

const rewrite = (assembly) => rewritePromptAssembly(assembly, "", { capabilityProtocol: false });

test("new hosts clear legacy cwd suffix and retain the live directory context", () => {
  const assembly = {
    sections: [{ name: "deployment:persona-suffix", text: CWD_ONLY_SUFFIX }],
    contexts: [{ name: "working-directory:current", text: 'Current working directory: "/tmp/session".', interpolate: false }],
    variables: { provider: "deepseek-official", model: "deepseek-flash" },
    tools: [],
  };
  const result = rewrite(assembly);
  assert.equal(result.sections.find((s) => s.name === "deployment:persona-suffix").text, "");
  assert.deepEqual(result.contexts, assembly.contexts);
  assert.deepEqual(result.variables, assembly.variables);
  assert.equal(assembly.sections[0].text, CWD_ONLY_SUFFIX);
});

test("new hosts do not gain an unregistered cwd reference", () => {
  const result = rewrite({ sections: [], variables: { model: "deepseek-flash" } });
  assert.equal(result.sections.some((s) => s.name === "deployment:persona-suffix"), false);
});

test("legacy hosts retain a registered cwd suffix", () => {
  const result = rewrite({ sections: [], variables: { cwd: "/tmp/legacy" } });
  assert.equal(result.sections.find((s) => s.name === "deployment:persona-suffix").text, CWD_ONLY_SUFFIX);
});

test("undefined cwd does not produce an unrenderable suffix", () => {
  const result = rewrite({ sections: [{ name: "persona-suffix", text: CWD_ONLY_SUFFIX }], variables: { cwd: undefined } });
  assert.equal(result.sections.find((s) => s.name === "persona-suffix").text, "");
});

test("custom persona suffixes remain intact", () => {
  const text = "Use concise answers for this project.";
  const result = rewrite({ sections: [{ name: "deployment:persona-suffix", text }], variables: { model: "deepseek-flash" } });
  assert.equal(result.sections.find((s) => s.name === "deployment:persona-suffix").text, text);
});
