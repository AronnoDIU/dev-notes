export type Priority = 0 | 1 | 2 | 3;

export interface Profile {
  id: string;
  name: string;
  icon: string;
  color: string;
  position: number;
  is_default: boolean;
  updated_at: number;
  deleted_at: number | null;
}

export interface Note {
  id: string;
  profile_id: string;
  title: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface Task {
  id: string;
  note_id: string;
  text: string;
  done: boolean;
  done_at: number | null;
  priority: Priority;
  position: number;
  updated_at: number;
  deleted_at: number | null;
}

export interface SuggestionSettings {
  enabled: boolean;
  minimum_prefix_length: number;
}

export interface SpellSettings {
  enabled: boolean;
  language: string;
}

export interface SuggestionResponse {
  request_id: number;
  suggestion: string | null;
}

export interface SuggestionTermSnapshot {
  word: string;
  frequency: number;
  updated_at: number;
  developer: boolean;
}

export interface SuggestionBigramSnapshot {
  previous_word: string;
  word: string;
  frequency: number;
  updated_at: number;
}

export interface SuggestionIndexSnapshot {
  terms: SuggestionTermSnapshot[];
  bigrams: SuggestionBigramSnapshot[];
  dismissals: Record<string, number>;
}

export interface SearchHit {
  taskId: string | null;
  noteId: string;
  noteTitle: string;
  taskText: string;
  done: boolean;
  priority: Priority;
  position: number;
  updatedAt: number;
  profileId: string;
  profileName: string;
  profileColor: string;
  snippet: string;
}

export interface SearchResponse {
  requestId: number;
  results: SearchHit[];
}

export interface AllViewFilters {
  priority: "any" | "high" | "medium" | "low" | "none";
  status: "pending" | "done" | "all";
  profile_ids: string[];
  sort: "priority" | "updated";
}

export interface AllViewNote {
  note: Note;
  profileName: string;
  profileColor: string;
}
