#!/usr/bin/env node
// Renders harness JSON results (from run.mjs --json) as a Markdown table.
//   node scripts/perf/table.mjs results-a.json [results-b.json ...]
import { readFileSync } from "node:fs";

const fmt = (stats) => (stats ? `${stats.p50Ms}/${stats.p95Ms}/${stats.maxMs}` : "–");
console.log(
  "| Runtime | Scenario | Frame p50/p95/p99/max ms | >16.7/>33/>50 | Key-to-paint p50/p95/max ms | IPC | React commits |",
);
console.log("|---|---|---|---|---|---|---|");
for (const file of process.argv.slice(2)) {
  const result = JSON.parse(readFileSync(file, "utf8"));
  for (const row of result.results ?? []) {
    const f = row.frames;
    const latency = Object.entries(row.interactions)
      .map(([label, stats]) => `${label} ${fmt(stats)}`)
      .join("; ");
    const ipc = row.perCharacter ? `${row.ipcTotal} (${row.perCharacter.ipc}/char)` : row.ipcTotal;
    const commits = row.perCharacter
      ? `${row.commitTotal} (${row.perCharacter.reactCommits}/char)`
      : row.commitTotal;
    console.log(
      `| ${result.runtime} | ${row.scenario} | ${f.p50Ms}/${f.p95Ms}/${f.p99Ms}/${f.maxMs} | ${f.over16_7ms}/${f.over33ms}/${f.over50ms} | ${latency || "–"} | ${ipc} | ${commits} |`,
    );
  }
}
