#!/usr/bin/env node
// Fails (exit 1) when the production bundle grows past the gzipped budgets in
// scripts/perf/budgets.json. Run after `npm run build`. No dependencies.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const budgets = JSON.parse(readFileSync(join(root, "scripts/perf/budgets.json"), "utf8")).bundle;
const assets = join(root, "dist/assets");

const sizes = {};
let total = 0;
for (const file of readdirSync(assets)) {
  if (file.endsWith(".map")) {
    console.error(`sourcemap shipped in the bundle: ${file}`);
    process.exit(1);
  }
  const kb = gzipSync(readFileSync(join(assets, file)), { level: 9 }).length / 1024;
  total += kb;
  // main-CNcdcok-.js -> main.js (Vite appends an 8-character content hash)
  const key = file.replace(/-[\w-]{8}(\.\w+)$/u, "$1");
  sizes[key] = (sizes[key] ?? 0) + kb;
}
sizes.total = total;

const failures = [];
for (const [key, kb] of Object.entries(sizes)) {
  const limit = budgets[key];
  const mark = limit === undefined ? "" : kb > limit ? "  OVER" : "";
  console.log(
    `${key.padEnd(12)} ${kb.toFixed(2).padStart(8)} KB gz${limit ? ` / ${limit}` : ""}${mark}`,
  );
  if (limit !== undefined && kb > limit) failures.push(`${key} ${kb.toFixed(2)} KB > ${limit} KB`);
}
if (failures.length) {
  console.error(`\nBUNDLE BUDGET EXCEEDED:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("\nbundle within budget");
