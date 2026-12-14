import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { recordIpcInvocation, recordIpcResponse } from "../editor/devPerf";

const SINGLE_FLIGHT_COMMANDS = new Set([
  "list_profiles",
  "list_notes",
  "list_tasks",
  "list_all_view_notes",
  "list_all_view_tasks",
  "get_suggestion_index_snapshot",
  "get_suggestion_settings",
  "get_spell_settings",
  "get_all_view_filters",
  "get_profile_pending_high_counts",
  "get_window_state",
  "get_monitors",
  "spell_check_words",
]);
const READ_CACHE_TTL_MS = 50;
const NON_MUTATING_COMMANDS = new Set(["dev_perf_report"]);
const pendingInvocations = new Map<string, Promise<unknown>>();
const completedReads = new Map<string, { value: unknown; expiresAt: number }>();
let mutationVersion = 0;

export function invoke<T>(command: string, args?: object): Promise<T> {
  if (!SINGLE_FLIGHT_COMMANDS.has(command)) {
    if (!NON_MUTATING_COMMANDS.has(command)) {
      mutationVersion += 1;
      completedReads.clear();
      pendingInvocations.clear();
    }
    return invokeNative<T>(command, args);
  }

  const now = Date.now();
  for (const [cachedKey, entry] of completedReads) {
    if (entry.expiresAt <= now) completedReads.delete(cachedKey);
  }
  const key = `${command}:${JSON.stringify(args ?? {})}`;
  const existing = pendingInvocations.get(key);
  if (existing) return existing as Promise<T>;
  const cached = completedReads.get(key);
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.value as T);
  completedReads.delete(key);

  const requestMutationVersion = mutationVersion;
  const request = invokeNative<T>(command, args);
  const tracked = request.then(
    (value) => {
      if (pendingInvocations.get(key) === tracked) pendingInvocations.delete(key);
      if (mutationVersion === requestMutationVersion) {
        completedReads.set(key, { value, expiresAt: Date.now() + READ_CACHE_TTL_MS });
        if (completedReads.size > 100) {
          const oldestKey = completedReads.keys().next().value;
          if (oldestKey) completedReads.delete(oldestKey);
        }
      }
      return value;
    },
    (reason: unknown) => {
      if (pendingInvocations.get(key) === tracked) pendingInvocations.delete(key);
      throw reason;
    },
  );
  pendingInvocations.set(key, tracked);
  return tracked;
}

function invokeNative<T>(command: string, args?: object): Promise<T> {
  recordIpcInvocation(command);
  const startedAt = performance.now();
  return tauriInvoke<T>(command, args as Record<string, unknown> | undefined).then(
    (value) => {
      recordIpcResponse(command, performance.now() - startedAt, startedAt);
      return value;
    },
    (reason: unknown) => {
      recordIpcResponse(command, performance.now() - startedAt, startedAt);
      throw reason;
    },
  );
}
