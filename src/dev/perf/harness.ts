import { getCurrentWindow } from "@tauri-apps/api/window";
// Dev-only scripted performance harness. It seeds a fixture through the normal
// IPC commands (mock backend in Chrome, real SQLite in Tauri), then drives the
// real DOM through scenarios S1-S9 and reports frame pacing, interaction
// latency, long tasks, IPC and React commit counts. S10 (startup) is measured by
// scripts/perf/run.mjs from outside the page.
import type { Editor } from "@tiptap/core";
import { invoke } from "../../store/tauri";
import type { Note, Profile, Task } from "../../store/types";
import type { CaptureReport } from "../../editor/devPerf";
import { frameStats, type FrameStats } from "./stats";

export const FIXTURE_SIZES = [10, 200, 1000] as const;
const fixtureTitle = (size: number) => `Perf · ${size} tasks`;
const SEARCH_CORPUS_TITLE = "Perf · search corpus";
const WORK_PROFILE = "Perf work";

const WORDS = (
  "review deploy design document workflow release integration tests refactor parser " +
  "migrate database schema update dependency audit sidebar animation editor checklist " +
  "profile settings search index spellcheck suggestion benchmark measure latency frame " +
  "budget cache worker thread render layout paint compositor webview window handle panel"
).split(" ");

export interface HarnessOptions {
  sizes?: number[];
  searchCorpus?: number;
  scenarios?: string[];
}

export interface ScenarioResult extends CaptureReport {
  scenario: string;
  perCharacter?: Record<string, number>;
  /** Frames of the animation alone, without the window map around it (S7). */
  motion?: FrameStats;
  notes?: string[];
}

export interface HarnessResult {
  environment: Record<string, unknown>;
  seedMs: number;
  results: ScenarioResult[];
  errors: string[];
}

declare global {
  interface Window {
    __PERF_HARNESS__?: { run: (options?: HarnessOptions) => Promise<HarnessResult> };
    __PERF_RESULT__?: HarnessResult;
  }
}

const isTauri = () => "__TAURI_INTERNALS__" in window;
const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
const nextFrame = () => new Promise((resolve) => window.requestAnimationFrame(resolve));

async function waitFor<T>(probe: () => T | null | undefined | false, timeoutMs = 8000) {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (performance.now() > deadline)
      throw new Error(`timed out: ${probe.toString().slice(0, 120)}`);
    await nextFrame();
  }
}

const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document) =>
  root.querySelector<T & Element>(selector) as T | null;
const $$ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll<T & Element>(selector)) as T[];
const perf = () => {
  const api = window.__DEV_PERF__;
  if (!api) throw new Error("DEV_PERF is not enabled");
  return api;
};

function sentence(seed: number) {
  const length = 5 + (seed % 7);
  return Array.from({ length }, (_, index) => WORDS[(seed * 7 + index * 13) % WORDS.length])
    .join(" ")
    .replace(/^./u, (first) => first.toUpperCase());
}

async function seedNote(profileId: string, title: string, size: number, existing: Note[]) {
  const found = existing.find((note) => note.title === title);
  const note = found ?? (await invoke<Note>("create_note", { profileId, title }));
  const current = await invoke<Task[]>("list_tasks", { noteId: note.id });
  for (let start = current.length; start < size; start += 250) {
    const batch = Math.min(250, size - start);
    await Promise.all(
      Array.from({ length: batch }, (_, offset) => {
        const index = start + offset;
        return invoke<Task>("create_task", {
          noteId: note.id,
          text: sentence(index),
          position: index,
          // ~5% high, ~10% medium, ~15% low; the rest unprioritized.
          priority: index % 20 === 3 ? 3 : index % 10 === 5 ? 2 : index % 7 === 1 ? 1 : 0,
        });
      }),
    );
  }
  return note;
}

let seeded: ReturnType<typeof seedFixtureOnce> | null = null;

/** Idempotently seeds fixtures through IPC. Runs before React mounts. */
export function seedFixture(options: HarnessOptions = {}) {
  seeded ??= seedFixtureOnce(options);
  return seeded;
}

async function seedFixtureOnce(options: HarnessOptions) {
  const started = performance.now();
  const sizes = options.sizes ?? [...FIXTURE_SIZES];
  let profiles = await invoke<Profile[]>("list_profiles");
  const personal = profiles.find((profile) => profile.is_default) ?? profiles[0];
  let work = profiles.find((profile) => profile.name === WORK_PROFILE);
  if (!work) {
    work = await invoke<Profile>("create_profile", {
      name: WORK_PROFILE,
      icon: "W",
      color: "#358e80",
      position: profiles.length,
    });
    profiles = [...profiles, work];
  }
  const personalNotes = await invoke<Note[]>("list_notes", { profileId: personal.id });
  for (const size of sizes) await seedNote(personal.id, fixtureTitle(size), size, personalNotes);
  const workNotes = await invoke<Note[]>("list_notes", { profileId: work.id });
  await seedNote(work.id, "Perf · work notes", 40, workNotes);
  await seedNote(work.id, SEARCH_CORPUS_TITLE, options.searchCorpus ?? 10_000, workNotes);
  // Clean typing/toggle residue from earlier runs so every run starts identical.
  for (const size of sizes) {
    const note = (await invoke<Note[]>("list_notes", { profileId: personal.id })).find(
      (item) => item.title === fixtureTitle(size),
    );
    if (!note) continue;
    const tasks = await invoke<Task[]>("list_tasks", { noteId: note.id });
    await Promise.all(
      tasks
        .filter((task) => task.done || task.text !== sentence(task.position))
        .map((task) =>
          invoke("update_task", {
            taskId: task.id,
            text: sentence(task.position),
            done: false,
            priority: task.priority,
            position: task.position,
          }),
        ),
    );
  }
  return { personal, work, seedMs: Math.round(performance.now() - started) };
}

// ---------------------------------------------------------------- DOM driving

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function setSelectValue(select: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function key(target: EventTarget, keyName: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key: keyName, bubbles: true, cancelable: true, ...init }),
  );
}

async function showSidebar() {
  const back = $<HTMLButtonElement>('button[aria-label="Show notes"]');
  if ($(".sidebar")) return;
  back?.click();
  await waitFor(() => $(".sidebar"));
}

async function selectProfile(name: string) {
  await showSidebar();
  const tab = await waitFor(() =>
    $$<HTMLButtonElement>(".profile-tab").find((button) => button.textContent?.includes(name)),
  );
  tab.click();
  await waitFor(() => tab.classList.contains("is-active"));
}

async function openNote(profileName: string, title: string) {
  await selectProfile(profileName);
  const button = await waitFor(() =>
    $$<HTMLButtonElement>(".note-select").find((item) => item.textContent?.includes(title)),
  );
  button.click();
  await waitFor(() => !$(".sidebar") && $$(".task-row").length > 0);
  const workspace = $<HTMLElement>(".workspace");
  if (workspace) workspace.scrollTop = 0;
  await sleep(300);
}

async function activateFirstTask(): Promise<Editor> {
  const preview = await waitFor(() => $<HTMLElement>(".task-row .task-text-preview"));
  preview.click();
  const { editor } = await waitFor(() => window.__DEV_PERF_EDITOR__);
  editor.commands.focus("end");
  await sleep(200);
  return editor;
}

function typeCharacter(editor: Editor, character: string) {
  // Mirrors ProseMirror's text input path: handleTextInput props (input rules)
  // first, then a plain insertText transaction.
  const view = editor.view;
  const { from, to } = view.state.selection;
  const handled = view.someProp("handleTextInput", (handler) =>
    handler(view, from, to, character, () => view.state.tr.insertText(character, from, to)),
  );
  if (!handled) view.dispatch(view.state.tr.insertText(character, from, to));
}

async function measure(label: string, action: () => void | Promise<void>) {
  const startedAt = performance.now();
  await action();
  return perf().measureNextPaint(label, startedAt);
}

function finish(scenario: string, extra: Partial<ScenarioResult> = {}): ScenarioResult {
  const report = perf().end();
  if (!report) throw new Error(`no capture for ${scenario}`);
  return { ...report, scenario, ...extra };
}

// ---------------------------------------------------------------- scenarios

const TYPING_TEXT =
  "Review the deployment checklist and fix teh flaky integration tests before release. " +
  "Measure frame budget and render latency in the webview, then update the design document. ";

async function s1Typing(size: number, personal: string): Promise<ScenarioResult> {
  await openNote(personal, fixtureTitle(size));
  const editor = await activateFirstTask();
  editor.commands.setContent("Draft ");
  editor.commands.focus("end");
  await sleep(900);
  const text = TYPING_TEXT.repeat(2).slice(0, 200);
  perf().begin(`S1 typing ${size}`);
  const paints: Array<Promise<number>> = [];
  let tabAccepts = 0;
  for (const character of text) {
    const startedAt = performance.now();
    typeCharacter(editor, character);
    paints.push(perf().measureNextPaint("type", startedAt));
    await sleep(30); // ~33 characters per second: fast typing.
  }
  // Tab-accept: type a prefix with a known completion, accept the ghost text.
  for (const prefix of [" dep", " wor", " des"]) {
    for (const character of prefix) typeCharacter(editor, character);
    await nextFrame();
    if (editor.view.dom.querySelector(".ghost-text")) {
      tabAccepts += 1;
      paints.push(measure("tab-accept", () => key(editor.view.dom, "Tab")));
    }
    await sleep(60);
  }
  await Promise.all(paints);
  await sleep(1200); // let debounced spellcheck (250 ms) and save (350 + 400 ms) land.
  const result = finish(`S1 typing (${size} tasks)`);
  const chars = text.length;
  const per = (value: number) => Number((value / chars).toFixed(3));
  result.perCharacter = {
    ipc: per(result.ipcTotal),
    transactions: per(result.transactions),
    reactCommits: per(result.commitTotal),
    decorationBuilds: per(
      Object.values(result.decorationBuilds).reduce((sum, value) => sum + value, 0),
    ),
  };
  result.notes = [`tab-accepts=${tabAccepts}`];
  editor.commands.blur();
  await sleep(300);
  return result;
}

async function s2Checkbox(personal: string): Promise<ScenarioResult> {
  await openNote(personal, fixtureTitle(200));
  perf().begin("S2 checkbox");
  for (let index = 0; index < 5; index += 1) {
    const checkbox = await waitFor(
      () => $$<HTMLButtonElement>(".task-row:not(.is-done) .task-checkbox")[2],
    );
    await measure("checkbox", () => checkbox.click());
    await sleep(450);
  }
  // Restore: scroll to the done tasks at the bottom and reopen them.
  const workspace = $<HTMLElement>(".workspace");
  if (workspace) workspace.scrollTop = workspace.scrollHeight;
  await sleep(400);
  for (let index = 0; index < 5; index += 1) {
    const checkbox = await waitFor(() => $<HTMLButtonElement>(".task-row.is-done .task-checkbox"));
    await measure("checkbox", () => checkbox.click());
    await sleep(450);
  }
  return finish("S2 checkbox toggle (200 tasks)");
}

/** Scrolls the virtualized list until the row for `taskId` is rendered. */
async function revealTask(taskId: string) {
  const selector = `.task-row[data-task-id="${CSS.escape(taskId)}"]`;
  const workspace = await waitFor(() => $<HTMLElement>(".workspace"));
  workspace.scrollTop = 0;
  await nextFrame();
  await nextFrame();
  while (!$(selector) && workspace.scrollTop + workspace.clientHeight < workspace.scrollHeight) {
    workspace.scrollTop += workspace.clientHeight / 2;
    await nextFrame();
    await nextFrame();
  }
  const row = await waitFor(() => $<HTMLElement>(selector));
  row.scrollIntoView({ block: "center" });
  await sleep(150);
  return row;
}

async function s3Priority(personal: string): Promise<ScenarioResult> {
  await openNote(personal, fixtureTitle(200));
  const tasks = await invoke<Task[]>("list_tasks", {
    noteId: (await invoke<Note[]>("list_notes", { profileId: null })).find(
      (note) => note.title === fixtureTitle(200),
    )?.id,
  });
  // A mid-list unprioritized task: each click (none -> low -> medium -> high ->
  // none) re-sorts it to a different group, exercising the reorder path.
  const target = tasks
    .filter((task) => task.priority === 0)
    .sort((a, b) => a.position - b.position)[40];
  perf().begin("S3 priority");
  for (let step = 0; step < 4; step += 1) {
    perf().pause();
    const row = await revealTask(target.id);
    perf().resume();
    const chip = $<HTMLButtonElement>(".priority-chip", row);
    await measure("priority", () => chip?.click());
    await sleep(450);
  }
  return finish("S3 priority change (200 tasks)");
}

async function s4Profiles(personal: string, work: string): Promise<ScenarioResult> {
  await showSidebar();
  await selectProfile(personal);
  await sleep(300);
  perf().begin("S4 profiles");
  for (let cycle = 0; cycle < 3; cycle += 1) {
    for (const name of [work, personal]) {
      const tab = $$<HTMLButtonElement>(".profile-tab").find((button) =>
        button.textContent?.includes(name),
      );
      if (!tab) throw new Error(`missing profile tab ${name}`);
      await measure("profile-switch", () => tab.click());
      await waitFor(() => $(".note-select"));
      await sleep(250);
    }
  }
  const all = await waitFor(() => $<HTMLButtonElement>(".profile-tab.all-tab"));
  await measure("all-view-open", () => all.click());
  await waitFor(() => $(".all-view-filters"));
  await sleep(400);
  const selects = $$<HTMLSelectElement>(".all-view-filters select");
  for (const select of selects) {
    const original = select.value;
    const alternative = Array.from(select.options).find((option) => option.value !== original);
    if (!alternative) continue;
    await measure("filter-change", () => setSelectValue(select, alternative.value));
    await sleep(400);
    await measure("filter-change", () => setSelectValue(select, original));
    await sleep(400);
  }
  const result = finish("S4 profile switch + All view");
  await selectProfile(personal);
  return result;
}

async function s5Search(personal: string): Promise<ScenarioResult> {
  await openNote(personal, fixtureTitle(10));
  perf().begin("S5 search");
  const notes: string[] = [];
  for (let round = 0; round < 3; round += 1) {
    await measure("ctrl-k-open", () => key(window, "k", { ctrlKey: true }));
    const input = await waitFor(() => $<HTMLInputElement>(".search-overlay input"));
    // "All profiles" scope so the 10k-task corpus is searched.
    $$<HTMLButtonElement>(".search-scope button")[1]?.click();
    await sleep(120);
    let value = "";
    let lastKeystroke = 0;
    // Two adjacent corpus words: matches hundreds of the 10k seeded tasks.
    const query = sentence(123).toLowerCase().split(" ").slice(0, 2).join(" ");
    for (const character of query) {
      value += character;
      lastKeystroke = performance.now();
      setInputValue(input, value);
      await sleep(70);
    }
    await waitFor(() => $(".search-result"), 4000);
    const resultsMs = performance.now() - lastKeystroke;
    notes.push(`round ${round}: results ${resultsMs.toFixed(0)} ms after last keystroke`);
    await perf().measureNextPaint("search-results", lastKeystroke);
    await sleep(200);
    await measure("overlay-close", () => key(input, "Escape"));
    await waitFor(() => !$(".search-overlay"));
    await sleep(250);
  }
  return finish("S5 Ctrl+K search (10k corpus)", { notes });
}

/** Splits an interaction into commit, frame wait, style+layout and paint. */
async function phaseBreakdown(selector: string, action: () => void) {
  const started = performance.now();
  let committed = 0;
  const observer = new MutationObserver(() => {
    if (!committed && $(selector)) committed = performance.now();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  action();
  await waitFor(() => committed);
  observer.disconnect();
  const { frameStart, layoutDone } = await new Promise<{ frameStart: number; layoutDone: number }>(
    (resolve) =>
      window.requestAnimationFrame(() => {
        const frameStart = performance.now();
        document.body.getBoundingClientRect(); // forces pending style + layout now.
        resolve({ frameStart, layoutDone: performance.now() });
      }),
  );
  const painted = await new Promise<number>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve(performance.now());
    channel.port2.postMessage(null);
  });
  const f = (value: number) => value.toFixed(1);
  return `commit ${f(committed - started)} ms, frame wait ${f(frameStart - committed)}, style+layout ${f(layoutDone - frameStart)}, paint+rest ${f(painted - layoutDone)}, total ${f(painted - started)}`;
}

/** Worst rAF delta while `action` runs and for `windowMs` after it. */
async function worstFrameDuring(action: () => Promise<unknown>, windowMs: number) {
  let worst = 0;
  let last = 0;
  let running = true;
  const tick = (now: number) => {
    if (last) worst = Math.max(worst, now - last);
    last = now;
    if (running) window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);
  await action();
  await sleep(windowMs);
  running = false;
  return Math.round(worst);
}

async function s6Settings(): Promise<ScenarioResult> {
  perf().begin("S6 settings");
  const breakdown: string[] = [];
  const worstByControl = new Map<string, number>();
  const track = async (name: string, action: () => Promise<unknown>, windowMs: number) => {
    const worst = await worstFrameDuring(action, windowMs);
    worstByControl.set(name, Math.max(worstByControl.get(name) ?? 0, worst));
  };
  for (let round = 0; round < 2; round += 1) {
    const open = await waitFor(() => $<HTMLButtonElement>('button[aria-label="Open settings"]'));
    if (round === 0)
      breakdown.push(`first open: ${await phaseBreakdown(".settings-screen", () => open.click())}`);
    else await measure("settings-open", () => open.click());
    const screen = await waitFor(() => $(".settings-screen"));
    await sleep(300);
    for (const checkbox of $$<HTMLInputElement>('input[type="checkbox"]', screen)) {
      if (checkbox.closest(".autostart-option")) continue; // writes a desktop entry.
      const name = checkbox.closest("label")?.textContent?.trim().slice(0, 28) ?? "checkbox";
      await track(name, () => measure("settings-change", () => checkbox.click()), 250);
      await track(name, () => measure("settings-change", () => checkbox.click()), 250);
    }
    for (const select of $$<HTMLSelectElement>("select", screen)) {
      const label = select.closest("label")?.textContent?.toLowerCase() ?? "";
      if (label.includes("monitor") || label.includes("display")) continue;
      const original = select.value;
      const alternative = Array.from(select.options).find((option) => option.value !== original);
      if (!alternative) continue;
      const name = `select: ${label.trim().slice(0, 22)}`;
      await track(
        name,
        () => measure("settings-change", () => setSelectValue(select, alternative.value)),
        350,
      );
      await track(
        name,
        () => measure("settings-change", () => setSelectValue(select, original)),
        350,
      );
    }
    const back = $<HTMLButtonElement>('button[aria-label="Back to notes"]', screen);
    await measure("settings-close", () => back?.click());
    await sleep(300);
  }
  breakdown.push(
    `worst frame per control: ${Array.from(worstByControl, ([name, ms]) => `${name}=${ms}ms`).join("; ")}`,
  );
  return finish("S6 settings open/change/close", { notes: breakdown });
}

async function s7HideShow(): Promise<ScenarioResult[]> {
  const shell = await waitFor(() => $<HTMLElement>(".app-shell"));
  perf().begin("S7 slide out");
  const transitionDone = new Promise<void>((resolve) => {
    const done = () => resolve();
    shell.addEventListener("transitionend", done, { once: true });
    window.setTimeout(done, 700);
  });
  await invoke("hide_panel");
  await transitionDone;
  const out = finish("S7 hide (slide out)");
  await sleep(500);
  const motion = recordTransitionFrames(shell);
  const clickedAt = performance.now();
  perf().begin("S7 slide in");
  const tauri = isTauri();
  const shown = new Promise<boolean>((resolve) => {
    if (!tauri) return resolve(true);
    void getCurrentWindow()
      .listen("panel-slide-in", () => resolve(true))
      .then((unlisten) => window.setTimeout(() => (unlisten(), resolve(false)), 2000));
  });
  // In Tauri, click the real handle page; the mock has no handle window.
  await invoke(tauri ? "dev_perf_click_handle" : "show_panel");
  if (!(await shown)) throw new Error("Clicking the handle did not show the panel");
  await sleep(600);
  const moved = await motion;
  const into = finish(tauri ? "S7 show via handle (slide in)" : "S7 show (slide in)", {
    motion: moved.stats,
    notes: [
      `motion starts ${(moved.startedAt - clickedAt).toFixed(0)} ms after click`,
      `motion only: ${moved.stats.frames} frames, p95 ${moved.stats.p95Ms} ms, max ${moved.stats.maxMs} ms, dropped ${moved.stats.droppedFrames}`,
    ],
  });
  return [out, into];
}

/** rAF deltas from the element's next transitionrun to its transitionend. */
function recordTransitionFrames(element: HTMLElement) {
  return new Promise<{ startedAt: number; stats: ReturnType<typeof frameStats> }>((resolve) => {
    const deltas: number[] = [];
    let last = 0;
    let running = false;
    let startedAt = 0;
    const tick = (now: number) => {
      if (!running) return;
      if (last) deltas.push(now - last);
      last = now;
      window.requestAnimationFrame(tick);
    };
    const own = (event: TransitionEvent) =>
      event.target === element && event.propertyName === "transform";
    const onRun = (event: TransitionEvent) => {
      if (!own(event)) return;
      element.removeEventListener("transitionrun", onRun);
      running = true;
      startedAt = performance.now();
      window.requestAnimationFrame(tick);
    };
    const onEnd = (event: TransitionEvent) => {
      if (!own(event) || !running) return;
      element.removeEventListener("transitionend", onEnd);
      running = false;
      resolve({ startedAt, stats: frameStats(deltas) });
    };
    element.addEventListener("transitionrun", onRun);
    element.addEventListener("transitionend", onEnd);
  });
}

async function s8Resize(): Promise<ScenarioResult> {
  const root = document.getElementById("root");
  const tauri = isTauri();
  perf().begin("S8 resize");
  const startedAt = performance.now();
  while (performance.now() - startedAt < 3000) {
    const phase = (performance.now() - startedAt) / 1000;
    const width = Math.round(380 + 80 * Math.sin(phase * Math.PI * 2));
    if (tauri) void invoke("dev_perf_resize", { width, height: 800 });
    else if (root) root.style.width = `${width}px`;
    await nextFrame();
  }
  if (root) root.style.width = "";
  await sleep(1000); // window-state persistence debounce lands inside the capture.
  return finish(tauri ? "S8 resize (GTK set_size per frame)" : "S8 resize (container width)");
}

async function s9Scroll(personal: string): Promise<ScenarioResult> {
  await openNote(personal, fixtureTitle(1000));
  const workspace = await waitFor(() => $<HTMLElement>(".workspace"));
  const drift = await scrollAnchorDrift(workspace);
  perf().begin("S9 scroll");
  const startedAt = performance.now();
  while (performance.now() - startedAt < 2500) {
    workspace.scrollTop += 48;
    await nextFrame();
  }
  while (workspace.scrollTop > 0 && performance.now() - startedAt < 4000) {
    workspace.scrollTop -= 96;
    await nextFrame();
  }
  return finish("S9 scroll (1000 tasks)", {
    notes: [`jump to unmeasured rows: first visible row moved ${drift.toFixed(1)} px`],
  });
}

/**
 * Jumps into unmeasured rows, then reports how far the first visible row moves
 * while those rows are measured and the layout catches up (should be ~0).
 */
async function scrollAnchorDrift(workspace: HTMLElement) {
  workspace.scrollTop = workspace.scrollHeight / 2;
  for (let frame = 0; frame < 2; frame += 1) await nextFrame();
  const firstVisible = () => {
    const top = workspace.getBoundingClientRect().top;
    const row = $$<HTMLElement>(".task-row").find(
      (item) => item.getBoundingClientRect().bottom > top,
    );
    return row ? { id: row.dataset.taskId, top: row.getBoundingClientRect().top } : null;
  };
  const before = firstVisible();
  for (let frame = 0; frame < 12; frame += 1) await nextFrame();
  const row = before && $<HTMLElement>(`.task-row[data-task-id="${before.id}"]`);
  const moved = row && before ? Math.abs(row.getBoundingClientRect().top - before.top) : Infinity;
  workspace.scrollTop = 0;
  await nextFrame();
  if (moved > 2) throw new Error(`S9: scroll anchor moved ${moved.toFixed(1)} px`);
  return moved;
}

async function s11EnterNewTask(personal: string): Promise<ScenarioResult> {
  await openNote(personal, fixtureTitle(1000));
  const editor = await activateFirstTask();
  const created: string[] = [];
  perf().begin("S11 enter");
  for (let index = 0; index < 5; index += 1) {
    const before = new Set($$<HTMLElement>(".task-row").map((row) => row.dataset.taskId));
    const current = window.__DEV_PERF_EDITOR__?.editor ?? editor;
    const startedAt = performance.now();
    key(current.view.dom, "Enter");
    // Done when a new row exists and its editor has focus.
    const row = await waitFor(() => {
      const focused = document.activeElement?.closest<HTMLElement>(".task-row");
      return focused && !before.has(focused.dataset.taskId) ? focused : null;
    });
    await perf().measureNextPaint("enter-new-task", startedAt);
    created.push(row.dataset.taskId ?? "");
    await sleep(300);
  }
  const result = finish("S11 Enter inserts task (1000 tasks)");
  for (const taskId of created) await invoke("delete_task", { taskId });
  await showSidebar();
  return result;
}

/** Micro-benchmark: cost of building a TipTap editor vs swapping its content. */
async function e1EditorCosts(): Promise<ScenarioResult> {
  const [{ Editor }, { taskSchemaExtensions }, { GhostText }, { Spellcheck }, { EditorState }] =
    await Promise.all([
      import("@tiptap/core"),
      import("../../editor/taskSchema"),
      import("../../editor/extensions/ghostText"),
      import("../../editor/extensions/spellcheck"),
      import("@tiptap/pm/state"),
    ]);
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-9999px;top:0;width:300px";
  document.body.append(host);
  const extensions = () => [...taskSchemaExtensions, GhostText, Spellcheck];
  perf().begin("E1 editor costs");
  const create: number[] = [];
  const destroy: number[] = [];
  for (let index = 0; index < 20; index += 1) {
    const element = document.createElement("div");
    host.append(element);
    let started = performance.now();
    const editor = new Editor({ element, extensions: extensions(), content: sentence(index) });
    editor.view.dom.getBoundingClientRect(); // include style/layout of the new DOM.
    create.push(performance.now() - started);
    started = performance.now();
    editor.destroy();
    destroy.push(performance.now() - started);
    element.remove();
    await nextFrame();
  }
  const live = new Editor({ element: host, extensions: extensions(), content: "" });
  const swap: number[] = [];
  for (let index = 0; index < 20; index += 1) {
    const started = performance.now();
    const doc = live.schema.nodeFromJSON({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: sentence(index) }] }],
    });
    live.view.updateState(EditorState.create({ doc, plugins: live.state.plugins }));
    live.view.dom.getBoundingClientRect();
    swap.push(performance.now() - started);
    await nextFrame();
  }
  live.destroy();
  host.remove();
  const average = (values: number[]) =>
    (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2);
  return finish("E1 editor create vs state swap", {
    notes: [
      `create+layout avg ${average(create)} ms (max ${Math.max(...create).toFixed(1)})`,
      `destroy avg ${average(destroy)} ms`,
      `state swap+layout avg ${average(swap)} ms (max ${Math.max(...swap).toFixed(1)})`,
    ],
  });
}

export async function runHarness(options: HarnessOptions = {}): Promise<HarnessResult> {
  const errors: string[] = [];
  const results: ScenarioResult[] = [];
  const { personal, work, seedMs } = await seedFixture(options);
  await waitFor(() => $(".profile-tab"), 15000);
  const sizes = options.sizes ?? [...FIXTURE_SIZES];
  const wanted = (id: string) => !options.scenarios || options.scenarios.includes(id);
  const steps: Array<[string, () => Promise<ScenarioResult | ScenarioResult[]>]> = [
    ...sizes.map((size): [string, () => Promise<ScenarioResult>] => [
      "S1",
      () => s1Typing(size, personal.name),
    ]),
    ["S2", () => s2Checkbox(personal.name)],
    ["S3", () => s3Priority(personal.name)],
    ["S4", () => s4Profiles(personal.name, work.name)],
    ["S5", () => s5Search(personal.name)],
    ["S6", () => s6Settings()],
    ["S7", () => s7HideShow()],
    ["S8", () => s8Resize()],
    ["S9", () => s9Scroll(personal.name)],
    ["S11", () => s11EnterNewTask(personal.name)],
    ["E1", () => e1EditorCosts()],
  ];
  for (const [id, step] of steps) {
    if (!wanted(id)) continue;
    try {
      const result = await step();
      results.push(...(Array.isArray(result) ? result : [result]));
    } catch (error) {
      perf().end();
      const overlay = $(".search-overlay, .settings-screen, .phase2-overlay");
      const snapshot = (overlay ?? $(".app-shell"))?.textContent
        ?.replace(/\s+/gu, " ")
        .slice(0, 300);
      errors.push(`${id}: ${String(error)} | DOM: ${snapshot ?? "none"}`);
      console.error("[PERF_HARNESS]", id, error);
    }
    await sleep(300);
  }
  const output = { environment: perf().environment(), seedMs, results, errors };
  window.__PERF_RESULT__ = output;
  return output;
}
