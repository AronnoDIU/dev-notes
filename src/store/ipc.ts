import { invoke } from "./tauri";
import type {
  AllViewFilters,
  AllViewNote,
  Note,
  Priority,
  Profile,
  SearchResponse,
  SuggestionIndexSnapshot,
  SpellSettings,
  SuggestionSettings,
  Task,
} from "./types";

export const listProfiles = () => invoke<Profile[]>("list_profiles");
/** Tells the backend the first frame is rendered, so it can show the panel. */
export const panelReady = () => invoke<void>("panel_ready");

export const createProfile = (input: Pick<Profile, "name" | "icon" | "color" | "position">) =>
  invoke<Profile>("create_profile", input);

export const updateProfile = (profile: Profile) =>
  invoke<Profile>("update_profile", {
    profileId: profile.id,
    name: profile.name,
    icon: profile.icon,
    color: profile.color,
    position: profile.position,
  });

export const deleteProfile = (profileId: string) => invoke<void>("delete_profile", { profileId });

export const listNotes = (profileId: string | null) => invoke<Note[]>("list_notes", { profileId });

export const createNote = (profileId: string, title: string) =>
  invoke<Note>("create_note", { profileId, title });

export const updateNote = (noteId: string, title: string) =>
  invoke<Note>("update_note", { noteId, title });

export const moveNote = (noteId: string, profileId: string) =>
  invoke<Note>("move_note", { noteId, profileId });

export const deleteNote = (noteId: string) => invoke<void>("delete_note", { noteId });

export const listTasks = (noteId: string) => invoke<Task[]>("list_tasks", { noteId });

export const createTask = (noteId: string, text: string, position: number, priority = 0) =>
  invoke<Task>("create_task", { noteId, text, position, priority });

export interface InsertedTask {
  task: Task;
  shifted: Array<{ id: string; position: number; updated_at: number }>;
}

/** Creates a task below `afterTaskId` (or at the end) and shifts peers in one transaction. */
export const insertTask = (
  noteId: string,
  text: string,
  afterTaskId: string | null,
  priority: Priority = 0,
) => invoke<InsertedTask>("insert_task", { noteId, text, afterTaskId, priority });

export const updateTask = (task: Task) =>
  invoke<Task>("update_task", {
    taskId: task.id,
    text: task.text,
    done: task.done,
    priority: task.priority satisfies Priority,
    position: task.position,
  });

export const deleteTask = (taskId: string) => invoke<void>("delete_task", { taskId });

export const dismissSuggestion = (word: string) => invoke<void>("dismiss_suggestion", { word });

export const rebuildSuggestionIndex = () => invoke<void>("rebuild_suggestion_index");

export const getSuggestionIndexSnapshot = () =>
  invoke<SuggestionIndexSnapshot>("get_suggestion_index_snapshot");

export const getSuggestionSettings = () => invoke<SuggestionSettings>("get_suggestion_settings");

export const saveSuggestionSettings = (settings: SuggestionSettings) =>
  invoke<SuggestionSettings>("save_suggestion_settings", { settings });

export const spellCheckWords = (words: string[]) =>
  invoke<Record<string, boolean>>("spell_check_words", { words });

export const spellSuggestions = (word: string) => invoke<string[]>("spell_suggestions", { word });

export const addToDictionary = (word: string) => invoke<void>("add_to_dictionary", { word });

export const getSpellSettings = () => invoke<SpellSettings>("get_spell_settings");

export const saveSpellSettings = (settings: SpellSettings) =>
  invoke<SpellSettings>("save_spell_settings", { settings });

export const searchTasks = (query: string, profileId: string | null, requestId: number) =>
  invoke<SearchResponse>("search_tasks", { query, profileId, requestId });

export const listAllViewNotes = (filters: AllViewFilters) =>
  invoke<AllViewNote[]>("list_all_view_notes", { filters });

export const listAllViewTasks = (noteId: string, filters: AllViewFilters) =>
  invoke<Task[]>("list_all_view_tasks", { noteId, filters });

export const getAllViewFilters = () => invoke<AllViewFilters>("get_all_view_filters");

export const saveAllViewFilters = (filters: AllViewFilters) =>
  invoke<AllViewFilters>("save_all_view_filters", { filters });

export const getProfilePendingHighCounts = () =>
  invoke<Record<string, number>>("get_profile_pending_high_counts");

export const reportDevPerf = (report: string) => invoke<void>("dev_perf_report", { report });

export const setWindowTitle = (title: string) => invoke<void>("set_window_title", { title });
