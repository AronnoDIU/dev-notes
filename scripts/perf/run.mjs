#!/usr/bin/env node
// Performance harness runner (dev-only). No dependencies: drives Chrome through
// the DevTools protocol with Node's built-in WebSocket, and Tauri through the
// app's own [DEV_PERF] stderr relay.
//
//   node scripts/perf/run.mjs chrome [--headed] [--scenarios S1,S5]
//   node scripts/perf/run.mjs tauri-dev
//   node scripts/perf/run.mjs tauri-release [--build] [--env WEBKIT_DISABLE_DMABUF_RENDERER=1]
//   node scripts/perf/run.mjs startup [--runs 5] [--env ...]
//   node scripts/perf/run.mjs check <results.json>   (budgets only, no run)
//
// Common flags: --verbose echoes the app's output; --json <file> writes raw results; --check fails (exit 1) when a
// budget in scripts/perf/budgets.json is exceeded.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const mode = args[0] ?? "chrome";
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const extraEnv = Object.fromEntries(
  args.flatMap((value, index) => (args[index - 1] === "--env" ? [value.split("=", 2)] : [])),
);
const scratch = option("scratch", join(tmpdir(), "dev-notes-perf"));
mkdirSync(scratch, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const releaseBinary = join(root, "src-tauri/target/release/dev-notes");

// ------------------------------------------------------------------ helpers

// Children run in their own process group (detached) so a stop kills the whole
// tree; track them so an interrupted harness (Ctrl+C, `timeout`) doesn't leave
// a Vite server holding port 1420 for the next run to measure by mistake.
const liveChildren = new Set();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    for (const child of liveChildren) stopProcess(child);
    process.exit(128 + (signal === "SIGINT" ? 2 : signal === "SIGTERM" ? 15 : 1));
  });
}
process.on("exit", () => {
  for (const child of liveChildren) stopProcess(child);
});

function startProcess(command, commandArgs, env = {}, options = {}) {
  const child = spawn(command, commandArgs, {
    cwd: root,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
  child.output = "";
  const append = (chunk) => {
    child.output += chunk.toString();
    if (flag("verbose")) process.stderr.write(chunk);
  };
  child.stdout.on("data", append);
  child.stderr.on("data", append);
  liveChildren.add(child);
  child.on("exit", () => liveChildren.delete(child));
  return child;
}

function stopProcess(child) {
  if (!child) return;
  liveChildren.delete(child);
  if (child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    /* already gone */
  }
}

async function waitForOutput(child, pattern, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = child.output.match(pattern);
    if (match) return match;
    if (child.exitCode !== null) throw new Error(`process exited:\n${child.output.slice(-3000)}`);
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${pattern}:\n${child.output.slice(-3000)}`);
}

function reports(output, event) {
  return [...output.matchAll(/\[DEV_PERF\] frontend_report=(.*)$/gmu)]
    .map((match) => {
      try {
        return JSON.parse(match[1]);
      } catch {
        return null;
      }
    })
    .filter((report) => report && report.event === event);
}

/**
 * Starts the harness's own Vite on 1420 (the port the debug binary loads).
 * Never reuses a server that is already there: it may serve another checkout
 * or stale modules, and the run would silently measure that code instead.
 */
async function startOwnVite(env) {
  if (await urlReady("http://localhost:1420/")) {
    throw new Error(
      "port 1420 is already serving (a leftover Vite or `npm run tauri dev`?). " +
        "Stop it first: the harness must measure the code it starts itself. " +
        "Find it with: ss -ltnp | grep 1420",
    );
  }
  const vite = startProcess("npx", ["vite", "--port", "1420", "--strictPort"], env);
  await waitForOutput(vite, /Local:|ready in/u, 30000);
  return vite;
}

async function urlReady(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

/** Resident/proportional memory for a process tree, from /proc (Linux). */
function memoryTree(rootPid) {
  const children = new Map();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/u.test(entry)) continue;
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      if (!children.has(ppid)) children.set(ppid, []);
      children.get(ppid).push(Number(entry));
    } catch {
      /* raced with exit */
    }
  }
  const result = [];
  const visit = (pid) => {
    try {
      const name = readFileSync(`/proc/${pid}/comm`, "utf8").trim();
      const rollup = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
      const field = (key) => Number(rollup.match(new RegExp(`^${key}:\\s+(\\d+)`, "mu"))?.[1] ?? 0);
      // utime + stime (fields 14 and 15), in clock ticks (100 Hz on Linux).
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      result.push({
        pid,
        name,
        cpuSeconds: +((Number(fields[11]) + Number(fields[12])) / 100).toFixed(2),
        rssMb: +(field("Rss") / 1024).toFixed(1),
        pssMb: +(field("Pss") / 1024).toFixed(1),
      });
    } catch {
      /* not readable */
    }
    for (const child of children.get(pid) ?? []) visit(child);
  };
  visit(rootPid);
  return result;
}

// ------------------------------------------------------------------ Chrome via CDP

async function cdpSession(port) {
  const deadline = Date.now() + 15000;
  let target;
  while (!target && Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = list.find((item) => item.type === "page");
    } catch {
      /* not up yet */
    }
    if (!target) await sleep(200);
  }
  if (!target) throw new Error("Chrome DevTools target not found");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = fail;
  });
  let id = 0;
  const pending = new Map();
  const consoleLines = [];
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.id && pending.has(data.id)) {
      pending.get(data.id)(data);
      pending.delete(data.id);
    } else if (data.method === "Runtime.consoleAPICalled") {
      const text = data.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ");
      consoleLines.push(`${data.params.type}: ${text}`);
    } else if (data.method === "Runtime.exceptionThrown") {
      consoleLines.push(`exception: ${data.params.exceptionDetails.exception?.description}`);
    }
  };
  const send = (method, params = {}) =>
    new Promise((done) => {
      const messageId = ++id;
      pending.set(messageId, done);
      socket.send(JSON.stringify({ id: messageId, method, params }));
    });
  await send("Runtime.enable");
  const evaluate = async (expression) => {
    const response = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    return response.result?.result?.value;
  };
  return { send, evaluate, consoleLines, close: () => socket.close() };
}

async function runChrome() {
  const vite = await startOwnVite({
    VITE_MOCK_TAURI: "1",
    // The harness needs no live reload; polling avoids exhausting inotify instances.
    CHOKIDAR_USEPOLLING: "1",
    CHOKIDAR_INTERVAL: "2000",
  });
  const port = 9333;
  const scenarios = option("scenarios", "");
  const url = `http://localhost:1420/?devPerf=1&harness=${scenarios}`;
  const profileDir = join(scratch, `chrome-profile-${Date.now()}`);
  const chromeArgs = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--window-size=340,900",
    "--enable-precise-memory-info",
    flag("headed") ? `--app=${url}` : "--headless=new",
  ];
  if (!flag("headed")) chromeArgs.push(url);
  const chrome = startProcess("google-chrome", chromeArgs);
  try {
    const session = await cdpSession(port);
    const deadline = Date.now() + 10 * 60 * 1000;
    let result = null;
    while (!result && Date.now() < deadline) {
      await sleep(1000);
      result = await session.evaluate("window.__PERF_RESULT__ ?? null");
    }
    const startup = session.consoleLines.find((line) => line.includes("[DEV_PERF] startup"));
    session.close();
    if (!result)
      throw new Error(`harness did not finish\n${session.consoleLines.slice(-40).join("\n")}`);
    result.runtime = flag("headed") ? "chrome-headed (mock)" : "chrome-headless (mock)";
    result.consoleErrors = session.consoleLines.filter((line) => /^(error|exception)/u.test(line));
    if (startup) result.startupConsole = startup;
    return result;
  } finally {
    stopProcess(chrome);
    stopProcess(vite);
  }
}

// ------------------------------------------------------------------ Tauri

function tauriEnv(dataDir) {
  return {
    VITE_DEV_PERF: "1",
    XDG_DATA_HOME: dataDir, // isolate the perf fixture from the real database.
    DEV_NOTES_PERF_VISIBLE: "1",
    CHOKIDAR_USEPOLLING: "1", // inotify instances are scarce on this machine.
    CHOKIDAR_INTERVAL: "2000",
    ...extraEnv,
  };
}

async function runTauri(kind) {
  const dataDir = join(scratch, `tauri-data-${kind}`);
  mkdirSync(dataDir, { recursive: true });
  const env = { ...tauriEnv(dataDir), VITE_DEV_PERF_RUN: "harness" };
  const scenarios = option("scenarios");
  if (scenarios) env.VITE_DEV_PERF_SCENARIOS = scenarios;
  if (kind === "release" && (flag("build") || !existsSync(releaseBinary))) buildRelease(env);
  // Dev: run Vite and the debug binary directly (what `tauri dev` does) because
  // the Tauri CLI's file watcher cannot start when inotify instances run out.
  const vite = kind === "dev" ? await startOwnVite(env) : null;
  const child =
    kind === "dev"
      ? startProcess("cargo", ["run", "--quiet"], env, { cwd: join(root, "src-tauri") })
      : startProcess(releaseBinary, [], env);
  try {
    await waitForOutput(child, /"event":"harness-result"/u, 15 * 60 * 1000);
    const [result] = reports(child.output, "harness-result");
    const [startup] = reports(child.output, "startup");
    result.runtime = `tauri-${kind}${Object.keys(extraEnv).length ? ` ${JSON.stringify(extraEnv)}` : ""}`;
    result.startup = startup ?? null;
    result.memory = memoryTree(child.pid);
    return result;
  } finally {
    stopProcess(child);
    stopProcess(vite);
    await sleep(500);
  }
}

function buildRelease(env) {
  // Equivalent of `tauri build --no-bundle`, run directly because the Tauri CLI
  // cannot start its file watcher when inotify instances are exhausted.
  console.error("building release (VITE_DEV_PERF=1, no bundle)…");
  const run = (command, commandArgs, cwd) => {
    const result = spawnSync(command, commandArgs, {
      cwd,
      env: { ...process.env, ...env },
      stdio: "inherit",
    });
    if (result.status !== 0) throw new Error(`${command} ${commandArgs.join(" ")} failed`);
  };
  run("npm", ["run", "build"], root);
  run(
    "cargo",
    ["build", "--release", "--features", "tauri/custom-protocol"],
    join(root, "src-tauri"),
  );
}

async function runStartup() {
  const runs = Number(option("runs", "5"));
  if (flag("build") || !existsSync(releaseBinary)) buildRelease({ VITE_DEV_PERF: "1" });
  const samples = [];
  for (let run = 0; run < runs; run += 1) {
    // Run 0 uses a fresh data directory (first launch: migrations, dictionary
    // load, empty WebKit cache). Later runs reuse it (warm).
    const dataDir = join(scratch, run === 0 ? `startup-${Date.now()}` : "startup-warm");
    mkdirSync(dataDir, { recursive: true });
    const child = startProcess(releaseBinary, [], tauriEnv(dataDir));
    try {
      await waitForOutput(child, /"event":"startup"/u, 30000);
      const start = Number(child.output.match(/process_start_epoch_ms=(\d+)/u)?.[1]);
      const [report] = reports(child.output, "startup");
      await sleep(4000);
      const memory = memoryTree(child.pid);
      samples.push({
        run,
        kind: run === 0 ? "fresh-data" : "warm",
        processToFirstPaintMs: report.firstPaintEpochMs - start,
        processToInteractiveMs: report.interactiveEpochMs - start,
        processToWebviewOriginMs: report.timeOriginEpochMs - start,
        // Window visible before its first painted frame: the startup "flash".
        visibleUnpaintedMs: (() => {
          const shown = Number(child.output.match(/panel_shown_epoch_ms=(\d+)/u)?.[1]);
          return shown ? report.firstPaintEpochMs - shown : null;
        })(),
        webview: {
          contentInDomMs: report.contentInDomMs,
          firstPaintMs: report.firstPaintMs,
          mainThreadBusiestGapBeforeFirstPaintMs: report.mainThreadBusiestGapBeforeFirstPaintMs,
          timerTicksBeforeFirstPaint: report.timerTicksBeforeFirstPaint,
          firstLayoutMs: report.firstLayoutMs,
        },
        memory,
      });
    } finally {
      stopProcess(child);
      await sleep(800);
    }
  }
  return { runtime: `tauri-release startup ${JSON.stringify(extraEnv)}`, startupSamples: samples };
}

// ------------------------------------------------------------------ output

function pad(value, width) {
  const text = String(value ?? "");
  return text.length >= width ? text.slice(0, width) : text + " ".repeat(width - text.length);
}

function printResult(result) {
  console.log(`\n=== ${result.runtime} ===`);
  if (result.environment) console.log(`env: ${JSON.stringify(result.environment)}`);
  if (result.startupSamples) {
    for (const sample of result.startupSamples) {
      const total = sample.memory.reduce((sum, item) => sum + item.pssMb, 0).toFixed(1);
      console.log(
        `run ${sample.run} (${sample.kind}): first paint ${sample.processToFirstPaintMs} ms, interactive ${sample.processToInteractiveMs} ms, visible-unpainted ${sample.visibleUnpaintedMs} ms, webview ${JSON.stringify(sample.webview ?? {})}, PSS total ${total} MB ` +
          sample.memory.map((item) => `${item.name}=${item.pssMb}`).join(" "),
      );
    }
    return;
  }
  const header = [
    "scenario",
    "fr",
    "p50",
    "p95",
    "p99",
    "max",
    ">16.7",
    ">33",
    ">50",
    "drop",
    "LT",
    "k2p p50/p95/max",
    "ipc",
    "tx",
    "commits",
  ];
  const widths = [34, 5, 6, 6, 6, 6, 6, 5, 5, 5, 4, 24, 5, 5, 8];
  console.log(header.map((item, index) => pad(item, widths[index])).join(" "));
  for (const row of result.results) {
    const interactions = Object.entries(row.interactions)
      .map(([label, stats]) => `${label}:${stats.p50Ms}/${stats.p95Ms}/${stats.maxMs}`)
      .join(" ");
    const cells = [
      row.scenario,
      row.frames.frames,
      row.frames.p50Ms,
      row.frames.p95Ms,
      row.frames.p99Ms,
      row.frames.maxMs,
      row.frames.over16_7ms,
      row.frames.over33ms,
      row.frames.over50ms,
      row.frames.droppedFrames,
      row.longTasks.count,
      "",
      row.ipcTotal,
      row.transactions,
      row.commitTotal,
    ];
    console.log(cells.map((item, index) => pad(item, widths[index])).join(" "));
    console.log(`    latency ${interactions}`);
    if (row.perCharacter) console.log(`    per char ${JSON.stringify(row.perCharacter)}`);
    if (Object.keys(row.ipc).length) console.log(`    ipc ${JSON.stringify(row.ipc)}`);
    if (row.ipcMs && Object.keys(row.ipcMs).length) {
      const timing = Object.entries(row.ipcMs).map(
        ([command, stats]) => `${command}:${stats.p50Ms}/${stats.p95Ms}/${stats.maxMs}`,
      );
      console.log(`    ipc ms p50/p95/max ${timing.join(" ")}`);
    }
    if (Object.keys(row.commits).length) console.log(`    commits ${JSON.stringify(row.commits)}`);
    if (row.longTasks.count)
      console.log(
        `    long tasks max ${row.longTasks.maxMs} ms: ${row.longTasks.labels.join(" | ")}`,
      );
    if (row.slowSpans.length)
      console.log(`    slow spans ${JSON.stringify(row.slowSpans.slice(0, 6))}`);
    if (row.notes) console.log(`    notes ${row.notes.join("; ")}`);
  }
  if (result.errors?.length) console.log(`errors: ${result.errors.join(" | ")}`);
  if (result.consoleErrors?.length)
    console.log(`console errors: ${result.consoleErrors.slice(0, 5).join(" | ")}`);
  if (result.memory)
    console.log(
      `memory: ${result.memory.map((item) => `${item.name}=${item.pssMb}MB`).join(" ")}; ` +
        `cpu: ${result.memory.map((item) => `${item.name}=${item.cpuSeconds}s`).join(" ")}`,
    );
  if (result.startup) console.log(`startup: ${JSON.stringify(result.startup)}`);
}

function checkBudgets(result) {
  const budgets = JSON.parse(readFileSync(join(root, "scripts/perf/budgets.json"), "utf8"));
  const failures = [];
  for (const row of result.results ?? []) {
    const rule = budgets.scenarios.find((item) => row.scenario.startsWith(item.prefix));
    if (!rule) continue;
    const check = (name, actual, limit) => {
      if (limit !== undefined && actual > limit)
        failures.push(`${row.scenario}: ${name} ${actual} > ${limit}`);
    };
    check("frame p95 ms", row.frames.p95Ms, rule.frameP95Ms);
    // Slides report the motion separately from the window map around it.
    check("dropped frames", (row.motion ?? row.frames).droppedFrames, rule.maxDroppedFrames);
    check("long tasks", row.longTasks.count, rule.maxLongTasks);
    for (const stats of Object.values(row.interactions))
      check("key-to-paint p95 ms", stats.p95Ms, rule.keyToPaintP95Ms);
    if (row.perCharacter) {
      check("IPC per char", row.perCharacter.ipc, rule.maxIpcPerChar);
      check("React commits per char", row.perCharacter.reactCommits, rule.maxCommitsPerChar);
    }
  }
  for (const error of result.errors ?? []) failures.push(`harness error: ${error}`);
  return failures;
}

// ------------------------------------------------------------------ main

const runners = {
  chrome: runChrome,
  "tauri-dev": () => runTauri("dev"),
  "tauri-release": () => runTauri("release"),
  startup: runStartup,
  check: async () => {
    const file = args[1];
    if (!file || !existsSync(file)) throw new Error("usage: run.mjs check <results.json>");
    args.push("--check");
    return JSON.parse(readFileSync(file, "utf8"));
  },
};
if (!runners[mode]) {
  console.error(`unknown mode ${mode}; use one of ${Object.keys(runners).join(", ")}`);
  process.exit(2);
}
try {
  const result = await runners[mode]();
  printResult(result);
  const jsonPath = option("json");
  if (jsonPath) writeFileSync(jsonPath, JSON.stringify(result, null, 2));
  if (flag("check")) {
    const failures = checkBudgets(result);
    if (failures.length) {
      console.error(`\nBUDGET FAILURES (${failures.length}):\n  ${failures.join("\n  ")}`);
      process.exit(1);
    }
    console.log("\nall budgets met");
  }
} catch (error) {
  console.error(String(error?.stack ?? error));
  process.exit(1);
}
