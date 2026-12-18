import type {
  AllViewFilters,
  AllViewNote,
  Note,
  Profile,
  SpellSettings,
  SuggestionIndexSnapshot,
  SuggestionSettings,
  Task,
  Priority,
} from "../store/types";
import type { WindowState } from "../store/window";

const now = Math.floor(Date.now() / 1000);
const profile: Profile = {
  id: "mock-profile",
  name: "Personal",
  icon: "P",
  color: "#7968f5",
  position: 0,
  is_default: true,
  updated_at: now,
  deleted_at: null,
};
const note: Note = {
  id: "mock-note",
  profile_id: profile.id,
  title: "Performance fixture (500 tasks)",
  created_at: now,
  updated_at: now,
  deleted_at: null,
};
const tasks: Task[] = Array.from({ length: 500 }, (_, index) => ({
  id: `mock-task-${index + 1}`,
  note_id: note.id,
  text: `Task ${index + 1} review design notes and check the developer workflow`,
  done: false,
  done_at: null,
  priority: 0,
  position: index,
  updated_at: now - index,
  deleted_at: null,
}));
const suggestionSettings: SuggestionSettings = { enabled: true, minimum_prefix_length: 2 };
const suggestionDismissals: Record<string, number> = {};
const spellSettings: SpellSettings = { enabled: true, language: "en_US" };
const allViewFilters: AllViewFilters = {
  priority: "any",
  status: "pending",
  profile_ids: [],
  sort: "priority",
};
const windowState: WindowState = {
  width: 460,
  height: 900,
  y: 32,
  layout_mode: "floating",
  window_level: "always_on_top",
  monitor: "mock-monitor",
  hidden: false,
  handle_y: null,
  autostart: false,
};

export async function invoke<T>(command: string, args: Record<string, unknown> = {}) {
  const value = await handleInvoke(command, structuredClone(args));
  return structuredClone(value) as T;
}

async function handleInvoke(command: string, args: Record<string, unknown>): Promise<unknown> {
  switch (command) {
    case "list_profiles":
      return [profile];
    case "list_notes":
      return [note];
    case "list_tasks":
    case "list_all_view_tasks":
      return tasks;
    case "list_all_view_notes":
      return [
        { note, profileName: profile.name, profileColor: profile.color } satisfies AllViewNote,
      ];
    case "get_all_view_filters":
      return allViewFilters;
    case "save_all_view_filters":
      return args.filters;
    case "get_suggestion_settings":
      return suggestionSettings;
    case "get_suggestion_index_snapshot":
      return buildSuggestionIndexSnapshot();
    case "dev_perf_report":
      console.info("[DEV_PERF] frontend report", args.report);
      return undefined;
    case "save_suggestion_settings":
      Object.assign(suggestionSettings, args.settings);
      return suggestionSettings;
    case "get_spell_settings":
      return spellSettings;
    case "save_spell_settings":
      Object.assign(spellSettings, args.settings);
      return spellSettings;
    case "get_profile_pending_high_counts":
      return { [profile.id]: 0 };
    case "get_window_state":
      return windowState;
    case "get_monitors":
      return [{ id: "mock-monitor", label: "Mock display", primary: true }];
    case "suggest_completion": {
      const requestId = Number(args.requestId);
      const prefix = String(args.prefix ?? "").toLowerCase();
      const previousWord = String(args.previousWord ?? "").toLowerCase();
      const candidates = ["developer", "development", "design", "document", "workflow"];
      const suggestion = prefix
        ? candidates.find((candidate) => candidate.startsWith(prefix))
        : previousWord === "review"
          ? "design"
          : undefined;
      return { request_id: requestId, suggestion: suggestion ?? null };
    }
    case "spell_check_words": {
      const words = args.words as string[];
      return Object.fromEntries(words.map((word) => [word, word.toLowerCase() !== "mispelled"]));
    }
    case "spell_suggestions":
      return ["misspelled", "spelled"];
    case "add_to_dictionary":
    case "rebuild_suggestion_index":
    case "hide_panel":
    case "show_panel":
    case "finish_hide_panel":
    case "set_window_title":
      return undefined;
    case "dismiss_suggestion": {
      const word = String(args.word ?? "").toLowerCase();
      suggestionDismissals[word] = (suggestionDismissals[word] ?? 0) + 1;
      return undefined;
    }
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
    case "save_window_state":
      return Object.assign(windowState, args.state);
    case "update_task": {
      const task = tasks.find((item) => item.id === args.taskId);
      if (!task) throw new Error(`Unknown mock task: ${String(args.taskId)}`);
      Object.assign(task, args, { priority: Number(args.priority) as Priority });
      return task;
    }
    case "search_tasks":
      return { requestId: args.requestId, results: [] };
    default:
      throw new Error(`Unimplemented mock Tauri command: ${command}`);
  }
}

function buildSuggestionIndexSnapshot(): SuggestionIndexSnapshot {
  const terms = new Map<string, { frequency: number; updated_at: number; developer: boolean }>();
  const bigrams = new Map<
    string,
    { previous_word: string; word: string; frequency: number; updated_at: number }
  >();
  const documents: Array<[string, number]> = [
    [note.title, note.updated_at],
    ...tasks.map((task): [string, number] => [task.text, task.updated_at]),
  ];

  for (const [text, updatedAt] of documents) {
    const words = tokenizeMockText(text);
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index];
      const stats = terms.get(word) ?? { frequency: 0, updated_at: 0, developer: false };
      terms.set(word, {
        ...stats,
        frequency: stats.frequency + 1,
        updated_at: Math.max(stats.updated_at, updatedAt),
      });
      if (index > 0) {
        const previousWord = words[index - 1];
        const key = `${previousWord}\u0000${word}`;
        const bigram = bigrams.get(key) ?? {
          previous_word: previousWord,
          word,
          frequency: 0,
          updated_at: 0,
        };
        bigrams.set(key, {
          ...bigram,
          frequency: bigram.frequency + 1,
          updated_at: Math.max(bigram.updated_at, updatedAt),
        });
      }
    }
  }

  for (const word of ["deploy", "developer", "development", "react", "tauri", "typescript"]) {
    const stats = terms.get(word);
    terms.set(
      word,
      stats ? { ...stats, developer: true } : { frequency: 0, updated_at: 0, developer: true },
    );
  }

  return {
    terms: [...terms]
      .map(([word, stats]) => ({ word, ...stats }))
      .sort((left, right) => left.word.localeCompare(right.word)),
    bigrams: [...bigrams.values()].sort(
      (left, right) =>
        left.previous_word.localeCompare(right.previous_word) ||
        left.word.localeCompare(right.word),
    ),
    dismissals: { ...suggestionDismissals },
  };
}

function tokenizeMockText(text: string) {
  const words: string[] = [];
  let current = "";
  for (const character of text) {
    if (/[\p{L}\p{N}]/u.test(character)) current += character.toLowerCase();
    else if (current) {
      words.push(current);
      current = "";
    }
  }
  if (current) words.push(current);
  return words;
}
