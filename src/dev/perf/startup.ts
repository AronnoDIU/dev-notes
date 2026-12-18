// Dev-only startup timing: first content paint and first interactive frame,
// reported as epoch milliseconds so scripts/perf/run.mjs can subtract the Rust
// process start time printed by main.rs.
import { invoke } from "../../store/tauri";

function afterNextPaint() {
  return new Promise<number>((resolve) => {
    window.requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve(performance.now());
      channel.port2.postMessage(null);
    });
  });
}

function whenPresent(selector: string) {
  return new Promise<void>((resolve) => {
    if (document.querySelector(selector)) return resolve();
    const observer = new MutationObserver(() => {
      if (!document.querySelector(selector)) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
}

export async function reportStartup() {
  const epoch = (time: number) => Math.round(performance.timeOrigin + time);
  await whenPresent("#root > *");
  const contentInDom = performance.now();
  const firstPaint = await afterNextPaint();
  await whenPresent(".profile-tab, .task-row, .welcome-state");
  const interactive = await afterNextPaint();
  const navigation = performance.getEntriesByType("navigation")[0] as
    PerformanceNavigationTiming | undefined;
  const report = {
    event: "startup",
    timeOriginEpochMs: epoch(0),
    domContentLoadedMs: Math.round(navigation?.domContentLoadedEventEnd ?? 0),
    contentInDomMs: Math.round(contentInDom),
    firstPaintMs: Math.round(firstPaint),
    interactiveMs: Math.round(interactive),
    firstPaintEpochMs: epoch(firstPaint),
    interactiveEpochMs: epoch(interactive),
    jsHeapMb:
      "memory" in performance
        ? Math.round(
            (performance as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1e6,
          )
        : null,
  };
  console.info("[DEV_PERF] startup", report);
  await invoke("dev_perf_report", { report: JSON.stringify(report) }).catch(() => undefined);
}
