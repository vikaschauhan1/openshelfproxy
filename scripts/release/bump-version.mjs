#!/usr/bin/env node
// Usage: node scripts/release/bump-version.mjs <x.y.z> [--dry-run]
// Sets "version" in the root package.json and every workspace package.json, then refreshes package-lock.json.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const [version, ...flags] = process.argv.slice(2);
const dry = flags.includes("--dry-run");
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("Usage: bump-version.mjs <x.y.z[-prerelease]> [--dry-run]");
  process.exit(64);
}

const files = [path.join(root, "package.json")];
for (const group of ["services", "apps"]) {
  const dir = path.join(root, group);
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir)) {
    const f = path.join(dir, name, "package.json");
    if (existsSync(f)) files.push(f);
  }
}

for (const f of files) {
  const json = JSON.parse(readFileSync(f, "utf8"));
  const from = json.version;
  json.version = version;
  if (!dry) writeFileSync(f, `${JSON.stringify(json, null, 2)}\n`);
  console.log(`${path.relative(root, f)}: ${from} -> ${version}${dry ? " (dry run)" : ""}`);
}
if (!dry) {
  execFileSync("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
}
