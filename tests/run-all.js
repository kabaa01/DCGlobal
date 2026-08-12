// tests/run-all.js — runs every *.test.js in this folder and reports
// a combined pass/fail summary. Usage: node tests/run-all.js
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const dir = path.dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith(".test.js")).sort();

console.log(`Running ${files.length} test file(s): ${files.join(", ")}\n`);

let anyFailed = false;
for (const file of files) {
  const before = process.exitCode;
  process.exitCode = 0;
  await import(path.join(dir, file));
  if (process.exitCode && process.exitCode !== 0) anyFailed = true;
  console.log("");
}
process.exitCode = anyFailed ? 1 : 0;
console.log(anyFailed ? "❌ SOME TEST FILES HAD FAILURES" : "✅ ALL TEST FILES PASSED");
