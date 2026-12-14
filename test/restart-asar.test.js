import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

function fixtureArchive() {
  const json = Buffer.from(JSON.stringify({ files: { "fixture.txt": { size: 2, offset: "0" } } }));
  const padded = Math.ceil(json.length / 4) * 4;
  const header = Buffer.alloc(8 + padded);
  header.writeUInt32LE(4 + padded, 0);
  header.writeUInt32LE(json.length, 4);
  json.copy(header, 8);
  const size = Buffer.alloc(8);
  size.writeUInt32LE(4, 0);
  size.writeUInt32LE(header.length, 4);
  return Buffer.concat([size, header, Buffer.from("OK")]);
}

const helper = fileURLToPath(new URL("../lib/restart-desktop.js", import.meta.url));
for (const [label, executable] of [["Node", process.execPath], ["Electron", process.env.DSH_TEST_ELECTRON]]) {
  test(`${label} restart helper moves the physical ASAR without killing or launching apps`, { skip: !executable }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-restart-test-"));
    try {
      const archive = path.join(dir, "app.asar");
      const bytes = fixtureArchive();
      fs.writeFileSync(archive, bytes);
      const run = spawnSync(executable, [helper], {
        encoding: "utf8", timeout: 15000,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", TEMP: dir, TMPDIR: dir, DSH_PURGE_RESTART: JSON.stringify({ asar: archive, pid: 0, killApp: false, respawn: false, execPath: "" }) },
      });
      assert.equal(run.status, 0, run.stderr || run.error?.message);
      assert.equal(fs.existsSync(archive), false, "archive must really be moved, not mistaken for an absent file");
      assert.deepEqual(fs.readFileSync(`${archive}.bak`), bytes);
      assert.match(fs.readFileSync(path.join(dir, "dsh-purge-restart-desktop.log"), "utf8"), /asar moved to/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
