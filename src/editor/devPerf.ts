interface TypingBurst {
  characters: number;
  startedAt: number;
  lastInputAt: number;
  transactions: number;
  decorationBuilds: Record<string, number>;
  decorationRanges: Record<string, number>;
  invocations: Record<string, number>;
  ipcEvents: Array<{ command: string; afterLastInputMs: number }>;
  commits: Record<string, number>;
  measureFrames: boolean;
  framePacing: Array<Record<string, unknown>>;
  frameStopTimer: number;
  flushTimer: number;
}

interface FrameSample {
  label: string;
  deltas: number[];
  lastFrame: number | null;
  startedAt: number;
  handle: number;
}

interface PerfTotals {
  transactions: number;
  decorationBuilds: Record<string, number>;
  decorationRanges: Record<string, number>;
  invocations: Record<string, number>;
  commits: Record<string, number>;
  longTasks: Array<Record<string, unknown>>;
  eventEntries: Array<Record<string, unknown>>;
  slowOperations: Array<Record<string, unknown>>;
  typingBursts: Array<Record<string, unknown>>;
  frameSamples: Array<Record<string, unknown>>;
}

export interface DevPerfApi {
  start: (label: string) => void;
  stop: () => Record<string, unknown> | null;
  reset: () => void;
  report: () => Record<string, unknown>;
  dump: () => string;
  sample: (label: string, durationMs?: number) => void;
  recordSyntheticInput: (characters: number) => void;
}

declare global {
  interface Window {
    __DEV_PERF__?: DevPerfApi;
  }
}

const totals: PerfTotals = {
  transactions: 0,
  decorationBuilds: {},
  decorationRanges: {},
  invocations: {},
  commits: {},
  longTasks: [],
  eventEntries: [],
  slowOperations: [],
  typingBursts: [],
  frameSamples: [],
};
let typingBurst: TypingBurst | null = null;
let frameSample: FrameSample | null = null;
let initialized = false;
let measurementsStartedAt = 0;
let pendingKeydownAt: number | null = null;
let eventTimingProcessingMsAvailable: boolean | null = null;
const eventContexts: Array<{
  name: string;
  startTime: number;
  target: string;
  taskId: string | null;
}> = [];
const devPerfEnabled =
  (import.meta.env.DEV || import.meta.env.VITE_DEV_PERF === "1") &&
  typeof window !== "undefined" &&
  (import.meta.env.VITE_DEV_PERF === "1" ||
    new URLSearchParams(window.location.search).get("devPerf") === "1");

export function isDevPerfEnabled() {
  return devPerfEnabled;
}

export function initializeDevPerf() {
  if (!isDevPerfEnabled() || initialized) return;
  initialized = true;
  window.addEventListener("beforeinput", onBeforeInput, true);
  window.addEventListener("keydown", onEditorKeyDown, true);
  window.addEventListener("keydown", onDumpPerf, true);
  for (const eventName of ["click", "change", "keydown", "keyup"]) {
    window.addEventListener(eventName, recordEventProcessing, true);
  }
  observePerformanceEntries();
  window.__DEV_PERF__ = {
    start: startFrameSample,
    stop: stopFrameSample,
    reset: resetPerf,
    report: reportPerf,
    dump: dumpPerf,
    sample: sampleFrameWindow,
    recordSyntheticInput: recordSyntheticTypingInput,
  };
  console.info("[DEV_PERF] instrumentation enabled; use window.__DEV_PERF__ to sample");
  console.info("[DEV_PERF] observer entry types", PerformanceObserver.supportedEntryTypes);
}

export function recordIpcInvocation(command: string) {
  if (!isDevPerfEnabled() || command === "dev_perf_report") return;
  const now = performance.now();
  increment(totals.invocations, command);
  if (typingBurst) {
    increment(typingBurst.invocations, command);
    typingBurst.ipcEvents.push({
      command,
      afterLastInputMs: Number((now - typingBurst.lastInputAt).toFixed(1)),
    });
  }
}

export function recordIpcResponse(command: string, durationMs: number, startedAt: number) {
  if (
    !isDevPerfEnabled() ||
    command === "dev_perf_report" ||
    durationMs <= 16 ||
    startedAt < measurementsStartedAt
  ) {
    return;
  }
  recordSlowOperation(`IPC callback: ${command}`, durationMs);
}

export function recordProseMirrorTransaction() {
  if (!isDevPerfEnabled()) return;
  totals.transactions += 1;
  if (typingBurst) typingBurst.transactions += 1;
}

function recordSyntheticTypingInput(characters: number) {
  if (!isDevPerfEnabled() || !Number.isFinite(characters) || characters <= 0) return;
  recordTypingInput(Math.floor(characters), performance.now());
}

export function recordDecorationBuild(plugin: string, count: number) {
  if (!isDevPerfEnabled()) return;
  increment(totals.decorationBuilds, plugin);
  add(totals.decorationRanges, plugin, count);
  if (typingBurst) increment(typingBurst.decorationBuilds, plugin);
  if (typingBurst) add(typingBurst.decorationRanges, plugin, count);
}

export function recordReactCommit(
  id: string,
  _phase: "mount" | "update" | "nested-update",
  actualDuration: number,
) {
  if (!isDevPerfEnabled()) return;
  increment(totals.commits, id);
  if (typingBurst) increment(typingBurst.commits, id);
  if (actualDuration > 16) {
    recordSlowOperation(`React Profiler: ${id}`, actualDuration);
  }
}

export function recordTypingSync(feature: string, durationMs: number) {
  if (!isDevPerfEnabled()) return;
  if (durationMs > 16) recordSlowOperation(feature, durationMs);
}

function onEditorKeyDown(event: KeyboardEvent) {
  const target = event.target;
  if (!(target instanceof Element) || !target.closest('[contenteditable="true"]')) return;
  if (
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    Array.from(event.key).length !== 1
  ) {
    pendingKeydownAt = null;
    return;
  }
  const now = performance.now();
  pendingKeydownAt = now;
  recordTypingInput(1, now);
}

function onBeforeInput(event: InputEvent) {
  if (!event.inputType.startsWith("insert") || !event.data) return;
  const target = event.target;
  if (!(target instanceof Element) || !target.closest('[contenteditable="true"]')) return;
  rememberEventContext(event);

  const now = performance.now();
  const hasKeydown = pendingKeydownAt !== null && now - pendingKeydownAt < 100;
  pendingKeydownAt = null;
  recordTypingInput(hasKeydown ? 0 : Array.from(event.data).length, now);
}

function recordTypingInput(characters: number, now: number) {
  if (typingBurst && now - typingBurst.lastInputAt < 1000) {
    typingBurst.characters += characters;
    typingBurst.lastInputAt = now;
    window.clearTimeout(typingBurst.flushTimer);
    if (typingBurst.measureFrames && frameSample === null) startFrameSample("typing continuation");
  } else {
    if (typingBurst) finishTypingBurst(typingBurst);
    const measureFrames = frameSample === null;
    if (measureFrames) startFrameSample("typing burst");
    typingBurst = {
      characters,
      startedAt: now,
      lastInputAt: now,
      transactions: 0,
      decorationBuilds: {},
      decorationRanges: {},
      invocations: {},
      ipcEvents: [],
      commits: {},
      measureFrames,
      framePacing: [],
      frameStopTimer: 0,
      flushTimer: 0,
    };
  }
  const burst = typingBurst;
  window.clearTimeout(burst.frameStopTimer);
  if (burst.measureFrames) {
    burst.frameStopTimer = window.setTimeout(() => {
      if (typingBurst !== burst || frameSample === null) return;
      const sample = stopFrameSample();
      if (sample) burst.framePacing.push(sample);
    }, 400);
  }
  burst.flushTimer = window.setTimeout(() => finishTypingBurst(burst), 1000);
}

function finishTypingBurst(burst: TypingBurst) {
  if (typingBurst !== burst) return;
  typingBurst = null;
  window.clearTimeout(burst.frameStopTimer);
  if (burst.measureFrames && frameSample !== null) {
    const sample = stopFrameSample();
    if (sample) burst.framePacing.push(sample);
  }
  const result = {
    characters: burst.characters,
    durationMs: Number((burst.lastInputAt - burst.startedAt).toFixed(1)),
    transactionCount: burst.transactions,
    decorationBuildCounts: { ...burst.decorationBuilds },
    decorationRangeCounts: { ...burst.decorationRanges },
    invocationCounts: { ...burst.invocations },
    ipcEvents: [...burst.ipcEvents],
    reactCommitCounts: { ...burst.commits },
    transactions: perCharacter(burst.transactions, burst.characters),
    decorationBuilds: perCharacterMap(burst.decorationBuilds, burst.characters),
    decorationRanges: perCharacterMap(burst.decorationRanges, burst.characters),
    invocations: perCharacterMap(burst.invocations, burst.characters),
    reactCommits: perCharacterMap(burst.commits, burst.characters),
    framePacing: [...burst.framePacing],
  };
  totals.typingBursts.push(result);
  if (totals.typingBursts.length > 10) totals.typingBursts.shift();
  console.info("[DEV_PERF] typing.burst", result);
  window.__DEV_PERF__?.dump();
}

function observePerformanceEntries() {
  if (!("PerformanceObserver" in window)) return;
  const supported = PerformanceObserver.supportedEntryTypes;
  if (supported.includes("longtask")) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.startTime < measurementsStartedAt) continue;
        const attribution = (entry as PerformanceEntry & { attribution?: unknown[] }).attribution;
        const task = {
          durationMs: Number(entry.duration.toFixed(2)),
          startTime: Number(entry.startTime.toFixed(2)),
          attribution,
          nearbyOperations: nearbySlowOperations(entry.startTime, entry.startTime + entry.duration),
        };
        totals.longTasks.push(task);
        console.warn("[DEV_PERF] longtask", task);
      }
    }).observe({ type: "longtask", buffered: true });
  }
  if (supported.includes("event")) {
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.startTime < measurementsStartedAt || entry.duration <= 16) continue;
          const eventEntry = entry as PerformanceEntry & {
            interactionId?: number;
            processingStart?: number;
            processingEnd?: number;
            target?: Element | null;
          };
          const target = eventEntry.target instanceof Element ? eventEntry.target : null;
          const taskRow = target?.closest<HTMLElement>("[data-task-id]");
          const eventContext = [...eventContexts]
            .reverse()
            .find(
              (context) =>
                context.name === entry.name && Math.abs(context.startTime - entry.startTime) < 10,
            );
          const processingMs =
            eventEntry.processingStart === undefined || eventEntry.processingEnd === undefined
              ? null
              : eventEntry.processingEnd - eventEntry.processingStart;
          if (processingMs === null) eventTimingProcessingMsAvailable = false;
          else {
            eventTimingProcessingMsAvailable = true;
            if (processingMs <= 16) continue;
          }
          const item = {
            name: entry.name,
            durationMs: Number(entry.duration.toFixed(2)),
            processingMs: processingMs === null ? null : Number(processingMs.toFixed(2)),
            interactionId: eventEntry.interactionId,
            target:
              target?.getAttribute("aria-label") ?? target?.tagName ?? eventContext?.target ?? null,
            taskId: taskRow?.dataset.taskId ?? eventContext?.taskId ?? null,
            stack: null,
            nearbyOperations: nearbySlowOperations(
              entry.startTime,
              entry.startTime + entry.duration,
            ),
          };
          totals.eventEntries.push(item);
          console.warn("[DEV_PERF] event", item);
        }
      }).observe({
        type: "event",
        buffered: true,
        durationThreshold: 16,
      } as PerformanceObserverInit & { durationThreshold: number });
    } catch (error) {
      console.info("[DEV_PERF] event timing unavailable", String(error));
    }
  }
}

function recordSlowOperation(label: string, durationMs: number) {
  const item = {
    label,
    durationMs: Number(durationMs.toFixed(2)),
    stack: new Error().stack?.split("\n").slice(2, 6),
    timestamp: performance.now(),
  };
  totals.slowOperations.push(item);
  console.warn("[DEV_PERF] slow-operation", item);
}

function recordEventProcessing(event: Event) {
  const startedAt = performance.now();
  const { label } = rememberEventContext(event);
  queueMicrotask(() => {
    const durationMs = performance.now() - startedAt;
    if (startedAt >= measurementsStartedAt && durationMs > 16) {
      recordSlowOperation(`Event ${event.type} @ ${label}`, durationMs);
    }
  });
}

function rememberEventContext(event: Event) {
  const target = event.target instanceof Element ? event.target : null;
  const taskId = target?.closest<HTMLElement>("[data-task-id]")?.dataset.taskId ?? null;
  const label =
    target?.getAttribute("aria-label") ??
    (taskId ? `task row ${taskId}` : (target?.tagName.toLowerCase() ?? "unknown target"));
  eventContexts.push({ name: event.type, startTime: event.timeStamp, target: label, taskId });
  if (eventContexts.length > 200) eventContexts.shift();
  return { label, taskId };
}

function onDumpPerf(event: KeyboardEvent) {
  if (event.ctrlKey && event.shiftKey && event.code === "F11") {
    event.preventDefault();
    window.__DEV_PERF__?.reset();
    return;
  }
  if (event.ctrlKey && event.shiftKey && event.code === "F10") {
    event.preventDefault();
    window.__DEV_PERF_APP__?.runSettingsBenchmark();
    return;
  }
  const altExport = event.altKey && event.shiftKey && event.code === "KeyP";
  const functionKeyExport = event.ctrlKey && event.shiftKey && event.code === "F12";
  if (!altExport && !functionKeyExport) return;
  event.preventDefault();
  window.__DEV_PERF__?.dump();
}

function dumpPerf() {
  const report = reportPerf();
  const compact = {
    observerEntryTypes: PerformanceObserver.supportedEntryTypes,
    eventTimingProcessingMsAvailable,
    page: {
      visibilityState: document.visibilityState,
      hasFocus: document.hasFocus(),
      width: window.innerWidth,
      height: window.innerHeight,
      mountedTaskRows: document.querySelectorAll(".task-row").length,
      mountedEditors: document.querySelectorAll(".ProseMirror").length,
    },
    frames: report.frameSamples,
    typingBursts: report.typingBursts,
    counts: {
      transactions: report.transactions,
      decorationBuilds: report.decorationBuilds,
      decorationRanges: report.decorationRanges,
      invocations: report.invocations,
      commits: report.reactCommits,
    },
    longTasks: report.longTasks,
    slowOperations: report.slowOperations,
    eventEntries: report.eventEntries,
  };
  const serialized = JSON.stringify(compact);
  console.info("[DEV_PERF] exported report", compact);
  return serialized;
}

function nearbySlowOperations(start: number, end: number) {
  return totals.slowOperations.filter((item) => {
    const time = item.timestamp as number;
    return time >= start - 4 && time <= end;
  });
}

function startFrameSample(label: string) {
  stopFrameSample();
  const sample: FrameSample = {
    label,
    deltas: [],
    lastFrame: null,
    startedAt: performance.now(),
    handle: 0,
  };
  frameSample = sample;
  const frame = (timestamp: number) => {
    if (frameSample !== sample) return;
    if (sample.lastFrame !== null) sample.deltas.push(timestamp - sample.lastFrame);
    sample.lastFrame = timestamp;
    sample.handle = window.requestAnimationFrame(frame);
  };
  sample.handle = window.requestAnimationFrame(frame);
}

function sampleFrameWindow(label: string, durationMs = 600) {
  startFrameSample(label);
  const sample = frameSample;
  window.setTimeout(() => {
    if (frameSample !== sample) return;
    stopFrameSample();
    window.__DEV_PERF__?.dump();
  }, durationMs);
}

function stopFrameSample() {
  if (!frameSample) return null;
  const sample = frameSample;
  frameSample = null;
  window.cancelAnimationFrame(sample.handle);
  const sorted = [...sample.deltas].sort((left, right) => left - right);
  const normalized = sorted.map((delta) => Number(delta.toFixed(2)));
  const result = {
    label: sample.label,
    durationMs: Number((performance.now() - sample.startedAt).toFixed(1)),
    frames: sorted.length,
    p50Ms: Number(percentile(normalized, 0.5).toFixed(2)),
    p95Ms: Number(percentile(normalized, 0.95).toFixed(2)),
    maxMs: normalized[normalized.length - 1] ?? 0,
    over16_7ms: normalized.filter((delta) => delta > 16.7).length,
    over33ms: normalized.filter((delta) => delta > 33).length,
  };
  console.info("[DEV_PERF] frames", result);
  totals.frameSamples.push(result);
  if (totals.frameSamples.length > 20) totals.frameSamples.shift();
  return result;
}

function reportPerf() {
  return {
    observerEntryTypes: PerformanceObserver.supportedEntryTypes,
    eventTimingProcessingMsAvailable,
    transactions: totals.transactions,
    decorationBuilds: { ...totals.decorationBuilds },
    decorationRanges: { ...totals.decorationRanges },
    invocations: { ...totals.invocations },
    reactCommits: { ...totals.commits },
    longTasks: [...totals.longTasks],
    eventEntries: [...totals.eventEntries],
    slowOperations: [...totals.slowOperations],
    typingBursts: [...totals.typingBursts],
    frameSamples: [...totals.frameSamples],
    typingBurst: typingBurst
      ? {
          characters: typingBurst.characters,
          transactionCount: typingBurst.transactions,
          decorationBuildCounts: { ...typingBurst.decorationBuilds },
          decorationRangeCounts: { ...typingBurst.decorationRanges },
          invocationCounts: { ...typingBurst.invocations },
          ipcEvents: [...typingBurst.ipcEvents],
          reactCommitCounts: { ...typingBurst.commits },
          transactions: perCharacter(typingBurst.transactions, typingBurst.characters),
          decorationBuilds: perCharacterMap(typingBurst.decorationBuilds, typingBurst.characters),
          decorationRanges: perCharacterMap(typingBurst.decorationRanges, typingBurst.characters),
          invocations: perCharacterMap(typingBurst.invocations, typingBurst.characters),
          reactCommits: perCharacterMap(typingBurst.commits, typingBurst.characters),
        }
      : null,
  };
}

function resetPerf() {
  measurementsStartedAt = performance.now();
  pendingKeydownAt = null;
  const activeBurst = typingBurst as TypingBurst | null;
  if (activeBurst) {
    window.clearTimeout(activeBurst.flushTimer);
    window.clearTimeout(activeBurst.frameStopTimer);
  }
  typingBurst = null;
  if (frameSample) {
    window.cancelAnimationFrame(frameSample.handle);
    frameSample = null;
  }
  totals.transactions = 0;
  totals.decorationBuilds = {};
  totals.decorationRanges = {};
  totals.invocations = {};
  totals.commits = {};
  totals.longTasks = [];
  totals.eventEntries = [];
  totals.slowOperations = [];
  totals.typingBursts = [];
  totals.frameSamples = [];
}

function increment(target: Record<string, number>, key: string) {
  target[key] = (target[key] ?? 0) + 1;
}

function add(target: Record<string, number>, key: string, value: number) {
  target[key] = (target[key] ?? 0) + value;
}

function perCharacter(value: number, characters: number) {
  return Number((value / Math.max(1, characters)).toFixed(2));
}

function perCharacterMap(values: Record<string, number>, characters: number) {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, perCharacter(value, characters)]),
  );
}

function percentile(values: number[], fraction: number) {
  if (values.length === 0) return 0;
  return Number(
    values[Math.min(values.length - 1, Math.ceil(values.length * fraction) - 1)].toFixed(2),
  );
}
