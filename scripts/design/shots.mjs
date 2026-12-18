// Design review screenshots: drives the Chrome mock (VITE_MOCK_TAURI) through
// the main screens in light and dark, at 340 px panel width, and writes PNGs.
// Usage: node scripts/design/shots.mjs [outDir] [--scale 2]
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const outDir = args.find((arg) => !arg.startsWith("--")) ?? join(tmpdir(), "dev-notes-shots");
const scale = Number(args[args.indexOf("--scale") + 1] ?? 1) || 1;
mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function urlReady(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

let vite = null;
if (!(await urlReady("http://localhost:1420/"))) {
  vite = spawn("npx", ["vite", "--port", "1420", "--strictPort"], {
    env: {
      ...process.env,
      VITE_MOCK_TAURI: "1",
      CHOKIDAR_USEPOLLING: "1",
      CHOKIDAR_INTERVAL: "2000",
    },
    stdio: "ignore",
    detached: true,
  });
  for (let i = 0; i < 60 && !(await urlReady("http://localhost:1420/")); i += 1) await sleep(500);
}
const port = 9334;
const chrome = spawn(
  "google-chrome",
  [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${join(tmpdir(), `dev-notes-shots-profile-${Date.now()}`)}`,
    "--headless=new",
    "--no-first-run",
    "--hide-scrollbars",
    "about:blank",
  ],
  { stdio: "ignore", detached: true },
);

try {
  let target;
  for (let i = 0; i < 50 && !target; i += 1) {
    try {
      target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(
        (t) => t.type === "page",
      );
    } catch {
      /* starting */
    }
    if (!target) await sleep(200);
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done) => (socket.onopen = done));
  let id = 0;
  const pending = new Map();
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.id && pending.has(data.id)) (pending.get(data.id)(data), pending.delete(data.id));
  };
  const send = (method, params = {}) =>
    new Promise((done) => {
      const messageId = ++id;
      pending.set(messageId, done);
      socket.send(JSON.stringify({ id: messageId, method, params }));
    });
  const evaluate = async (expression) =>
    (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result
      ?.result?.value;
  const shot = async (name) => {
    await sleep(450);
    const { result } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, `${name}.png`), Buffer.from(result.data, "base64"));
    console.log(join(outDir, `${name}.png`));
  };
  const click = (selector) =>
    evaluate(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); el?.click(); return !!el; })()`,
    );

  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 340,
    height: 820,
    deviceScaleFactor: scale,
    mobile: false,
  });
  for (const theme of ["light", "dark"]) {
    await send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: theme }],
    });
    await send("Page.navigate", { url: "http://localhost:1420/?demo=1" });
    await sleep(1500);
    await shot(`${theme}-1-home`);
    await click(".profile-tab-list .profile-tab:nth-child(2)");
    await sleep(300);
    await shot(`${theme}-1b-work`);
    await click(".note-select");
    await shot(`${theme}-2-note`);
    await click('button[aria-label="Panel width"]');
    await shot(`${theme}-3-width-menu`);
    await click('button[aria-label="Panel width"]');
    await evaluate(
      `window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }))`,
    );
    await sleep(200);
    await evaluate(`(() => { const input = document.querySelector(".phase2-overlay input"); if (!input) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "deploy"); input.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await shot(`${theme}-4-search`);
    await evaluate(
      `window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
    );
    await click('button[aria-label="Open settings"]');
    await shot(`${theme}-5-settings`);
  }
  socket.close();
} finally {
  try {
    process.kill(-chrome.pid);
  } catch {
    /* gone */
  }
  if (vite)
    try {
      process.kill(-vite.pid);
    } catch {
      /* gone */
    }
}
