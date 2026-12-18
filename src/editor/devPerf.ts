// Dev-only performance instrumentation. Every exported function starts with a
// BUILD_ENABLED guard: in a production build without VITE_DEV_PERF=1 the guard is
// a compile-time `false`, so the minifier strips the bodies and nothing runs.
import { frameStats, latencyStats, type FrameStats, type LatencyStats } from "../dev/perf/stats";

const BUILD_ENABLED = import.meta.env.DEV || import.meta.env.VITE_DEV_PERF === "1";

interface Span {
  label: string;
  start: number;
  end: number;
}

interface Capture {
  label: string;
  paused: boolean;
  startedAt: number;
  frames: number[];
  lastFrame: number | null;
  rafHandle: number;
  ipc: Record<string, number>;
  ipcMs: Record<string, number[]>;
  transactions: number;
  decorationBuilds: Record<string, number>;
  commits: Record<string, number>;
  interactions: Record<string, number[]>;
  longTasks: Array<{ durationMs: number; labels: string[] }>;
  slowSpans: Array<{ label: string; durationMs: number }>;
  events: Array<{
    name: string;
    durationMs: number;
    inputDelayMs: number;
    processingMs: number;
    presentationDelayMs: number;
  }>;
}

export interface CaptureReport {
  label: string;
  wallMs: number;
  frames: FrameStats;
  interactions: Record<string, LatencyStats>;
  ipc: Record<string, number>;
  ipcTotal: number;
  /** Round-trip time per IPC command (invoke to promise settlement). */
  ipcMs: Record<string, LatencyStats>;
  transactions: number;
  decorationBuilds: Record<string, number>;
  commits: Record<string, number>;
  commitTotal: number;
  longTasks: { count: number; maxMs: number; labels: string[] };
  slowSpans: Array<{ label: string; durationMs: number }>;
  events: Capture["events"];
}

export interface DevPerfApi {
  begin: (label: string) => void;
  end: () => CaptureReport | null;
  measureNextPaint: (label: string, startedAt?: number) => Promise<number>;
  /** Excludes harness-only steps (e.g. scrolling a row into view) from the capture. */
  pause: () => void;
  resume: () => void;
  environment: () => Record<string, unknown>;
}

declare global {
  interface Window {
    __DEV_PERF__?: DevPerfApi;
  }
}

const spans: Span[] = [];
const ipcResponses: Span[] = [];
let capture: Capture | null = null;
let initialized = false;

const devPerfEnabled =
  BUILD_ENABLED &&
  typeof window !== "undefined" &&
  (import.meta.env.VITE_DEV_PERF === "1" ||
    new URLSearchParams(window.location.search).get("devPerf") === "1");

export function isDevPerfEnabled() {
  return BUILD_ENABLED && devPerfEnabled;
}

export function initializeDevPerf() {
  if (!BUILD_ENABLED || !devPerfEnabled || initialized) return;
  initialized = true;
  window.addEventListener("keydown", onRealKeyDown, true);
  window.addEventListener("pointerdown", onRealPointerDown, true);
  observePerformanceEntries();
  window.__DEV_PERF__ = {
    begin: beginCapture,
    end: endCapture,
    measureNextPaint,
    pause: () => {
      if (capture) capture.paused = true;
    },
    resume: () => {
      if (capture) capture.paused = false;
    },
    environment,
  };
  console.info("[DEV_PERF] enabled; entry types:", PerformanceObserver.supportedEntryTypes);
}

/** Records a labeled span of synchronous work used to attribute long tasks. */
export function recordSpan(label: string, start: number, end = performance.now()) {
  if (!BUILD_ENABLED || !devPerfEnabled) return;
  spans.push({ label, start, end });
  if (spans.length > 400) spans.splice(0, spans.length - 400);
  const durationMs = end - start;
  if (capture && durationMs > 16) {
    capture.slowSpans.push({ label, durationMs: Number(durationMs.toFixed(2)) });
  }
}

export function recordIpcInvocation(command: string) {
  if (!BUILD_ENABLED || !devPerfEnabled || command === "dev_perf_report") return;
  if (capture && !capture.paused) increment(capture.ipc, command);
}

export function recordIpcResponse(command: string, startedAt: number) {
  if (!BUILD_ENABLED || !devPerfEnabled || command === "dev_perf_report") return;
  const now = performance.now();
  if (capture && !capture.paused) (capture.ipcMs[command] ??= []).push(now - startedAt);
  ipcResponses.push({ label: `ipc-callback:${command}`, start: now, end: now });
  if (ipcResponses.length > 200) ipcResponses.splice(0, ipcResponses.length - 200);
}

export function recordProseMirrorTransaction() {
  if (!BUILD_ENABLED || !devPerfEnabled) return;
  if (capture && !capture.paused) capture.transactions += 1;
}

export function recordDecorationBuild(plugin: string) {
  if (!BUILD_ENABLED || !devPerfEnabled) return;
  if (capture && !capture.paused) increment(capture.decorationBuilds, plugin);
}

export function recordReactCommit(
  id: string,
  _phase: "mount" | "update" | "nested-update",
  actualDuration: number,
  _baseDuration?: number,
  _startTime?: number,
  commitTime?: number,
) {
  if (!BUILD_ENABLED || !devPerfEnabled) return;
  if (capture && !capture.paused) increment(capture.commits, id);
  const end = commitTime ?? performance.now();
  recordSpan(`react:${id}`, end - actualDuration, end);
}

export function recordTypingSync(feature: string, durationMs: number) {
  if (!BUILD_ENABLED || !devPerfEnabled) return;
  const end = performance.now();
  recordSpan(feature, end - durationMs, end);
}

/**
 * Resolves with the time from `startedAt` to just after the next frame is
 * presented: a rAF callback runs before paint, and a message posted from it is
 * delivered after that frame's rendering update. This is the standard
 * key-to-paint proxy when presentation timestamps are unavailable.
 */
export function measureNextPaint(label: string, startedAt = performance.now()): Promise<number> {
  if (!BUILD_ENABLED || !devPerfEnabled) return Promise.resolve(0);
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        const latency = performance.now() - startedAt;
        if (capture) (capture.interactions[label] ??= []).push(latency);
        resolve(latency);
      };
      channel.port2.postMessage(null);
    });
  });
}

function onRealKeyDown(event: KeyboardEvent) {
  // Only trusted (physical/XTest) input is measured here; the harness measures
  // its own programmatic actions explicitly.
  if (!event.isTrusted || !capture) return;
  const target = event.target instanceof Element ? event.target : null;
  const inEditor = Boolean(target?.closest('[contenteditable="true"]'));
  let label: string | null = null;
  if (event.ctrlKey && event.key.toLowerCase() === "k") label = "key:ctrl-k";
  else if (event.key === "Tab" && inEditor) label = "key:tab";
  else if (inEditor && Array.from(event.key).length === 1 && !event.ctrlKey && !event.metaKey) {
    label = "key:type";
  } else if (event.key === "Escape") label = "key:escape";
  if (label) void measureNextPaint(label, event.timeStamp);
}

function onRealPointerDown(event: PointerEvent) {
  if (!event.isTrusted || !capture) return;
  const target = event.target instanceof Element ? event.target.closest("button") : null;
  const name = target?.getAttribute("aria-label")?.split(";")[0] ?? target?.className ?? null;
  if (name) void measureNextPaint(`pointer:${name}`, event.timeStamp);
}

function beginCapture(label: string) {
  if (capture) window.cancelAnimationFrame(capture.rafHandle);
  const next: Capture = {
    label,
    paused: false,
    startedAt: performance.now(),
    frames: [],
    lastFrame: null,
    rafHandle: 0,
    ipc: {},
    ipcMs: {},
    transactions: 0,
    decorationBuilds: {},
    commits: {},
    interactions: {},
    longTasks: [],
    slowSpans: [],
    events: [],
  };
  const frame = (timestamp: number) => {
    if (capture !== next) return;
    if (next.paused) next.lastFrame = null;
    else {
      if (next.lastFrame !== null) next.frames.push(timestamp - next.lastFrame);
      next.lastFrame = timestamp;
    }
    next.rafHandle = window.requestAnimationFrame(frame);
  };
  next.rafHandle = window.requestAnimationFrame(frame);
  capture = next;
}

function endCapture(): CaptureReport | null {
  const current = capture;
  if (!current) return null;
  capture = null;
  window.cancelAnimationFrame(current.rafHandle);
  const sum = (values: Record<string, number>) =>
    Object.values(values).reduce((total, value) => total + value, 0);
  return {
    label: current.label,
    wallMs: Number((performance.now() - current.startedAt).toFixed(1)),
    frames: frameStats(current.frames),
    interactions: Object.fromEntries(
      Object.entries(current.interactions).map(([label, values]) => [label, latencyStats(values)]),
    ),
    ipc: current.ipc,
    ipcTotal: sum(current.ipc),
    ipcMs: Object.fromEntries(
      Object.entries(current.ipcMs).map(([command, values]) => [command, latencyStats(values)]),
    ),
    transactions: current.transactions,
    decorationBuilds: current.decorationBuilds,
    commits: current.commits,
    commitTotal: sum(current.commits),
    longTasks: {
      count: current.longTasks.length,
      maxMs: Math.max(0, ...current.longTasks.map((task) => task.durationMs)),
      labels: [...new Set(current.longTasks.flatMap((task) => task.labels))],
    },
    slowSpans: current.slowSpans,
    events: current.events,
  };
}

function attribute(start: number, end: number) {
  const overlapping = [...spans, ...ipcResponses]
    .filter((span) => span.end >= start - 1 && span.start <= end + 1)
    .sort((left, right) => right.end - right.start - (left.end - left.start));
  const labels = [...new Set(overlapping.map((span) => span.label))].slice(0, 4);
  return labels.length > 0 ? labels : ["unattributed (layout/style/paint or GC)"];
}

function observePerformanceEntries() {
  const supported = PerformanceObserver.supportedEntryTypes;
  if (supported.includes("longtask")) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!capture || entry.startTime < capture.startedAt) continue;
        capture.longTasks.push({
          durationMs: Number(entry.duration.toFixed(1)),
          labels: attribute(entry.startTime, entry.startTime + entry.duration),
        });
      }
    }).observe({ type: "longtask", buffered: false });
  }
  if (supported.includes("event")) {
    new PerformanceObserver((list) => {
      for (const raw of list.getEntries()) {
        const entry = raw as PerformanceEventTiming;
        if (!capture || entry.startTime < capture.startedAt) continue;
        capture.events.push({
          name: entry.name,
          durationMs: entry.duration,
          inputDelayMs: Number((entry.processingStart - entry.startTime).toFixed(1)),
          processingMs: Number((entry.processingEnd - entry.processingStart).toFixed(1)),
          presentationDelayMs: Number(
            (entry.startTime + entry.duration - entry.processingEnd).toFixed(1),
          ),
        });
      }
    }).observe({
      type: "event",
      buffered: false,
      durationThreshold: 16,
    } as PerformanceObserverInit);
  }
}

function environment() {
  return {
    userAgent: navigator.userAgent,
    devicePixelRatio: window.devicePixelRatio,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    entryTypes: PerformanceObserver.supportedEntryTypes,
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    hasFocus: document.hasFocus(),
  };
}

function increment(target: Record<string, number>, key: string) {
  target[key] = (target[key] ?? 0) + 1;
}
