// Dev-only in-memory stand-in for the Rust backend, aliased over
// @tauri-apps/api/core when VITE_MOCK_TAURI=1 (see vite.config.ts). It implements
// the same commands with the same argument names so the full UI, and the perf
// harness's IPC-based fixture seeding, run unchanged in plain Chrome.
import type {
  AllViewFilters,
  Note,
  Priority,
  Profile,
  SearchHit,
  SpellSettings,
  SuggestionIndexSnapshot,
  SuggestionSettings,
  Task,
} from "../store/types";
import type { WindowState } from "../store/window";
import { emitMockWindowEvent } from "./mockTauriWindow";

type Args = Record<string, unknown>;

const nowSeconds = () => Math.floor(Date.now() / 1000);
let idCounter = 0;
const nextId = (prefix: string) => `${prefix}-${(++idCounter).toString(36)}`;

const profiles: Profile[] = [
  {
    id: "mock-profile",
    name: "Personal",
    icon: "P",
    color: "#7968f5",
    position: 0,
    is_default: true,
    updated_at: nowSeconds(),
    deleted_at: null,
  },
];
const notes: Note[] = [];
const tasks: Task[] = [];
const dictionary = new Set<string>();
const dismissals: Record<string, number> = {};
const suggestionSettings: SuggestionSettings = { enabled: true, minimum_prefix_length: 2 };
const spellSettings: SpellSettings = { enabled: true, language: "en_US" };
let allViewFilters: AllViewFilters = {
  priority: "any",
  status: "pending",
  profile_ids: [],
  sort: "priority",
};
const windowState: WindowState = {
  width: 340,
  height: 900,
  y: 32,
  layout_mode: "floating",
  window_level: "always_on_top",
  monitor: "mock-monitor",
  hidden: false,
  handle_y: null,
  autostart: false,
};
const MISSPELLINGS = new Set(["mispelled", "teh", "recieve", "adress", "definately", "wierd"]);

// `?demo=1`: realistic content for design review and manual testing.
if (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("demo")) {
  const at = (daysAgo: number, hour: number, minute: number) => {
    const date = new Date();
    date.setDate(date.getDate() - daysAgo);
    date.setHours(hour, minute, 0, 0);
    return Math.floor(date.getTime() / 1000);
  };
  const title = (seconds: number) =>
    new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(seconds * 1000),
    );
  profiles.push({
    id: "mock-work",
    name: "Work",
    icon: "W",
    color: "#0e9384",
    position: 1,
    is_default: false,
    updated_at: nowSeconds(),
    deleted_at: null,
  });
  const demo: Array<[string, number, Array<[string, Priority, boolean]>]> = [
    [
      "mock-work",
      0,
      [
        ["Fix flaky retry test in sync_queue before the release branch", 3, false],
        ["Review Ana's migration PR, check the rollback path", 3, false],
        ["Bump tokio to 1.44 and rerun the benches", 2, false],
        ["Write release notes for 0.9", 2, false],
        ["Ask infra about the staging cert expiry", 1, false],
        ["Tidy up the README install section", 0, false],
        ["Profile the cold start on the Ubuntu box", 0, false],
        ["Rename DockMode to LayoutMode everywhere", 0, true],
        ["Close stale issues older than 90 days", 0, true],
      ],
    ],
    [
      "mock-work",
      1,
      [
        ["Draft the ADR for moving search to FTS5", 2, false],
        ["Pair with Sam on the flaky e2e suite", 1, true],
      ],
    ],
    [
      "mock-profile",
      0,
      [
        ["Renew passport, the form is in Downloads", 3, false],
        ["Book dentist for next week", 1, false],
        ["Order a new keyboard cable", 0, false],
      ],
    ],
  ];
  demo.forEach(([profileId, daysAgo, items], noteIndex) => {
    const created = at(daysAgo, 9 + noteIndex, 40 - noteIndex * 7);
    const noteId = nextId("note");
    notes.push({
      id: noteId,
      profile_id: profileId,
      title: title(created),
      created_at: created,
      updated_at: created + 3600,
      deleted_at: null,
    });
    items.forEach(([text, priority, done], position) => {
      tasks.push({
        id: nextId("task"),
        note_id: noteId,
        text,
        done,
        done_at: done ? created + 1800 : null,
        priority,
        position,
        updated_at: created + 600,
        deleted_at: null,
      });
    });
  });
}

export async function invoke<T>(command: string, args: Args = {}): Promise<T> {
  // Real IPC is asynchronous and serializes both ways; emulate both so timing
  // behaviour (microtask vs macrotask ordering) matches the webview.
  await new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });
  return structuredClone(handle(command, structuredClone(args))) as T;
}

const activeNotes = () => notes.filter((note) => note.deleted_at === null);
const activeTasks = () => tasks.filter((task) => task.deleted_at === null);
const profileOf = (noteId: string) => notes.find((note) => note.id === noteId)?.profile_id;

function requireTask(taskId: unknown) {
  const task = tasks.find((item) => item.id === taskId && item.deleted_at === null);
  if (!task) throw new Error(`task was not found`);
  return task;
}

function requireNote(noteId: unknown) {
  const note = notes.find((item) => item.id === noteId && item.deleted_at === null);
  if (!note) throw new Error(`note was not found`);
  return note;
}

function matchesFilters(task: Task, filters: AllViewFilters) {
  const priorityValue = { none: 0, low: 1, medium: 2, high: 3 } as const;
  if (filters.status === "pending" && task.done) return false;
  if (filters.status === "done" && !task.done) return false;
  if (filters.priority !== "any" && task.priority !== priorityValue[filters.priority]) return false;
  const profileId = profileOf(task.note_id) ?? "";
  return filters.profile_ids.length === 0 || filters.profile_ids.includes(profileId);
}

function handle(command: string, args: Args): unknown {
  switch (command) {
    case "list_profiles":
      return profiles.filter((profile) => profile.deleted_at === null);
    case "create_profile": {
      const profile: Profile = {
        id: nextId("profile"),
        name: String(args.name),
        icon: String(args.icon),
        color: String(args.color),
        position: Number(args.position),
        is_default: false,
        updated_at: nowSeconds(),
        deleted_at: null,
      };
      profiles.push(profile);
      return profile;
    }
    case "list_notes":
      return activeNotes()
        .filter((note) => args.profileId == null || note.profile_id === args.profileId)
        .sort((left, right) => right.updated_at - left.updated_at);
    case "create_note": {
      const note: Note = {
        id: nextId("note"),
        profile_id: String(args.profileId),
        title: String(args.title),
        created_at: nowSeconds(),
        updated_at: nowSeconds(),
        deleted_at: null,
      };
      notes.push(note);
      return note;
    }
    case "update_note": {
      const note = requireNote(args.noteId);
      Object.assign(note, { title: String(args.title), updated_at: nowSeconds() });
      return note;
    }
    case "move_note": {
      const note = requireNote(args.noteId);
      Object.assign(note, { profile_id: String(args.profileId), updated_at: nowSeconds() });
      return note;
    }
    case "delete_note": {
      const note = requireNote(args.noteId);
      note.deleted_at = nowSeconds();
      for (const task of tasks) if (task.note_id === note.id) task.deleted_at = nowSeconds();
      return undefined;
    }
    case "list_tasks":
      return activeTasks().filter((task) => task.note_id === args.noteId);
    case "create_task": {
      requireNote(args.noteId);
      const task: Task = {
        id: nextId("task"),
        note_id: String(args.noteId),
        text: String(args.text ?? ""),
        done: false,
        done_at: null,
        priority: Number(args.priority ?? 0) as Priority,
        position: Number(args.position ?? 0),
        updated_at: nowSeconds(),
        deleted_at: null,
      };
      tasks.push(task);
      return task;
    }
    case "insert_task": {
      requireNote(args.noteId);
      const anchor = args.afterTaskId ? requireTask(args.afterTaskId) : null;
      const priority = (anchor?.priority ?? Number(args.priority ?? 0)) as Priority;
      const noteTasks = activeTasks().filter((task) => task.note_id === args.noteId);
      const position = anchor
        ? anchor.position + 1
        : Math.max(-1, ...noteTasks.map((task) => task.position)) + 1;
      const shifted = anchor
        ? noteTasks
            .filter((task) => task.priority === priority && !task.done && task.position >= position)
            .map((task) => {
              task.position += 1;
              task.updated_at = nowSeconds();
              return { id: task.id, position: task.position, updated_at: task.updated_at };
            })
        : [];
      const task = handle("create_task", { ...args, priority, position }) as Task;
      return { task, shifted };
    }
    case "update_task": {
      const task = requireTask(args.taskId);
      const done = Boolean(args.done);
      Object.assign(task, {
        text: String(args.text),
        done,
        done_at: done ? (task.done_at ?? nowSeconds()) : null,
        priority: Number(args.priority) as Priority,
        position: Number(args.position),
        updated_at: nowSeconds(),
      });
      return task;
    }
    case "delete_task":
      requireTask(args.taskId).deleted_at = nowSeconds();
      return undefined;
    case "list_all_view_notes": {
      const filters = args.filters as AllViewFilters;
      const noteIds = new Set(
        activeTasks()
          .filter((task) => matchesFilters(task, filters))
          .map((task) => task.note_id),
      );
      return activeNotes()
        .filter((note) => noteIds.has(note.id))
        .map((note) => {
          const profile = profiles.find((item) => item.id === note.profile_id);
          return { note, profileName: profile?.name ?? "", profileColor: profile?.color ?? "" };
        });
    }
    case "list_all_view_tasks": {
      const filters = args.filters as AllViewFilters;
      return activeTasks().filter(
        (task) => task.note_id === args.noteId && matchesFilters(task, filters),
      );
    }
    case "get_all_view_filters":
      return allViewFilters;
    case "save_all_view_filters":
      allViewFilters = args.filters as AllViewFilters;
      return allViewFilters;
    case "get_profile_pending_high_counts": {
      const counts: Record<string, number> = {};
      for (const task of activeTasks()) {
        if (task.done || task.priority !== 3) continue;
        const profileId = profileOf(task.note_id);
        if (profileId) counts[profileId] = (counts[profileId] ?? 0) + 1;
      }
      return counts;
    }
    case "search_tasks":
      return { requestId: args.requestId, results: search(String(args.query ?? "")) };
    case "get_suggestion_settings":
      return suggestionSettings;
    case "save_suggestion_settings":
      return Object.assign(suggestionSettings, args.settings);
    case "get_suggestion_index_snapshot":
      return buildSuggestionIndexSnapshot();
    case "rebuild_suggestion_index":
      return undefined;
    case "dismiss_suggestion": {
      const word = String(args.word ?? "").toLowerCase();
      dismissals[word] = (dismissals[word] ?? 0) + 1;
      return undefined;
    }
    case "get_spell_settings":
      return spellSettings;
    case "save_spell_settings":
      return Object.assign(spellSettings, args.settings);
    case "spell_check_words":
      return Object.fromEntries(
        (args.words as string[]).map((word) => {
          const lower = word.toLowerCase();
          return [word, dictionary.has(lower) || !MISSPELLINGS.has(lower)];
        }),
      );
    case "spell_suggestions":
      return ["misspelled", "spelled"];
    case "add_to_dictionary":
      dictionary.add(String(args.word).toLowerCase());
      return undefined;
    case "get_window_state":
      return windowState;
    case "get_monitors":
      return [{ id: "mock-monitor", label: "Mock display", primary: true }];
    case "save_window_state":
      return Object.assign(windowState, args.windowState ?? args.state);
    case "set_layout_mode":
      windowState.layout_mode = args.layoutMode as WindowState["layout_mode"];
      return windowState;
    case "set_window_level":
      windowState.window_level = args.windowLevel as WindowState["window_level"];
      return windowState;
    case "set_width_preset":
      windowState.width = { S: 260, M: 340, L: 460 }[String(args.preset) as "S" | "M" | "L"];
      return windowState;
    case "set_monitor":
      windowState.monitor = String(args.monitorId);
      return windowState;
    case "set_autostart_enabled":
      windowState.autostart = Boolean(args.enabled);
      return windowState;
    case "hide_panel":
      windowState.hidden = true;
      emitMockWindowEvent("panel-slide-out");
      return undefined;
    case "show_panel":
      windowState.hidden = false;
      emitMockWindowEvent("panel-slide-in");
      return undefined;
    case "finish_hide_panel":
    case "set_window_title":
    case "panel_ready":
      return undefined;
    case "dev_perf_report":
      console.info("[DEV_PERF] report", args.report);
      return undefined;
    default:
      throw new Error(`Unimplemented mock Tauri command: ${command}`);
  }
}

function search(query: string): SearchHit[] {
  const terms = query.toLowerCase().split(/\s+/u).filter(Boolean);
  if (terms.length === 0) return [];
  const results: SearchHit[] = [];
  for (const task of tasks) {
    if (task.deleted_at !== null) continue;
    const lower = task.text.toLowerCase();
    if (!terms.every((term) => lower.includes(term))) continue;
    const note = notes.find((item) => item.id === task.note_id);
    const profile = profiles.find((item) => item.id === note?.profile_id);
    if (!note || !profile) continue;
    results.push({
      taskId: task.id,
      noteId: note.id,
      noteTitle: note.title,
      taskText: task.text,
      done: task.done,
      priority: task.priority,
      position: task.position,
      updatedAt: task.updated_at,
      profileId: profile.id,
      profileName: profile.name,
      profileColor: profile.color,
      snippet: task.text,
    });
    if (results.length >= 50) break;
  }
  return results;
}

function buildSuggestionIndexSnapshot(): SuggestionIndexSnapshot {
  const terms = new Map<string, { frequency: number; updated_at: number; developer: boolean }>();
  const bigrams = new Map<
    string,
    { previous_word: string; word: string; frequency: number; updated_at: number }
  >();
  const documents: Array<[string, number]> = [
    ...activeNotes().map((note): [string, number] => [note.title, note.updated_at]),
    ...activeTasks().map((task): [string, number] => [task.text, task.updated_at]),
  ];
  for (const [text, updatedAt] of documents) {
    const words = text.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
    words.forEach((word, index) => {
      const stats = terms.get(word) ?? { frequency: 0, updated_at: 0, developer: false };
      stats.frequency += 1;
      stats.updated_at = Math.max(stats.updated_at, updatedAt);
      terms.set(word, stats);
      if (index === 0) return;
      const key = `${words[index - 1]}\u0000${word}`;
      const bigram = bigrams.get(key) ?? {
        previous_word: words[index - 1],
        word,
        frequency: 0,
        updated_at: 0,
      };
      bigram.frequency += 1;
      bigram.updated_at = Math.max(bigram.updated_at, updatedAt);
      bigrams.set(key, bigram);
    });
  }
  for (const word of ["deploy", "developer", "development", "react", "tauri", "typescript"]) {
    const stats = terms.get(word) ?? { frequency: 0, updated_at: 0, developer: true };
    terms.set(word, { ...stats, developer: true });
  }
  return {
    terms: [...terms].map(([word, stats]) => ({ word, ...stats })),
    bigrams: [...bigrams.values()],
    dismissals: { ...dismissals },
  };
}
