import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const readJson = (file) => JSON.parse(readFileSync(new URL(file, root), "utf8"));

test("npm package contains the runnable agent and dashboard", () => {
  const manifest = readJson("package.json");
  const agent = readJson("services/local-agent/package.json");
  assert.equal(manifest.private, undefined);
  assert.equal(manifest.version, agent.version);
  assert.deepEqual(manifest.dependencies, agent.dependencies);

  const entry = manifest.bin.smartproxy;
  assert.match(readFileSync(new URL(entry, root), "utf8"), /^#!\/usr\/bin\/env node\r?\n/);

  const npm = process.env.npm_execpath;
  assert.ok(npm, "Run this test with npm run test:package");
  const result = JSON.parse(execFileSync(process.execPath, [npm, "pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: root,
    encoding: "utf8",
  }));
  const pack = Array.isArray(result) ? result[0] : result[manifest.name];
  const files = pack.files.map(({ path }) => path);
  for (const required of [entry, "services/local-agent/package.json", "apps/dashboard/dist/index.html"]) {
    assert.ok(files.includes(required), `Package is missing ${required}`);
  }
  assert.ok(files.some((file) => /^apps\/dashboard\/dist\/assets\/.+\.js$/.test(file)));
  assert.ok(files.every((file) =>
    ["LICENSE", "README.md", "package.json", "services/local-agent/package.json"].includes(file) ||
    file.startsWith("services/local-agent/dist/") ||
    file.startsWith("apps/dashboard/dist/")
  ), "Package contains unexpected files");
});
