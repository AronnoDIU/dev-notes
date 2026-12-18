// Dev-only: runs the harness after the app has mounted and relays the result to
// the Rust process (stdout) and to window.__PERF_RESULT__ (Chrome via CDP).
import { invoke } from "../../store/tauri";
import { runHarness, type HarnessOptions } from "./harness";

export async function autorun() {
  const params = new URLSearchParams(window.location.search);
  const scenarios = (params.get("harness") || import.meta.env.VITE_DEV_PERF_SCENARIOS || "")
    .split(",")
    .map((item: string) => item.trim())
    .filter(Boolean);
  const options: HarnessOptions = scenarios.length > 0 ? { scenarios } : {};
  window.__PERF_HARNESS__ = { run: runHarness };
  await new Promise((resolve) => window.setTimeout(resolve, 1500)); // settle after startup.
  const result = await runHarness(options);
  console.info("[PERF_HARNESS] done", result);
  await invoke("dev_perf_report", {
    report: JSON.stringify({ event: "harness-result", ...result }),
  }).catch(() => undefined);
}
