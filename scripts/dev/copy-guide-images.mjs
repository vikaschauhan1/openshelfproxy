// Copies the user-guide screenshots into the dashboard's public folder so the in-app guide can show them.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const from = path.join(root, "docs", "images");
const to = path.join(root, "apps", "dashboard", "public", "images");
if (existsSync(from)) {
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
}
