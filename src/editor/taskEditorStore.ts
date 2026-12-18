import type { SpellSettings, SuggestionSettings } from "../store/types";

const INACTIVE_SUGGESTION_SETTINGS: SuggestionSettings = {
  enabled: false,
  minimum_prefix_length: 2,
};
const INACTIVE_SPELL_SETTINGS: SpellSettings = { enabled: false, language: "en_US" };

interface TaskEditorSnapshot {
  active: boolean;
  cursorOffset: number | null;
  suggestionIndexVersion: number;
  suggestionSettings: SuggestionSettings;
  spellSettings: SpellSettings;
  text: string;
}

export class TaskEditorStore {
  private readonly subscribers = new Map<string, Set<() => void>>();
  private readonly snapshots = new Map<string, TaskEditorSnapshot>();
  private readonly textOverrides = new Map<string, { text: string; baseText: string }>();
  private activeTaskId: string | null = null;
  private cursorOffset: number | null = null;
  private suggestionIndexVersion = 0;
  private suggestionSettings = INACTIVE_SUGGESTION_SETTINGS;
  private spellSettings = INACTIVE_SPELL_SETTINGS;

  getSnapshot = (taskId: string, fallbackText: string) => {
    const textOverride = this.textOverrides.get(taskId);
    const text =
      textOverride && textOverride.baseText === fallbackText ? textOverride.text : fallbackText;
    const active = this.activeTaskId === taskId;
    const snapshot = this.snapshots.get(taskId);
    if (
      snapshot &&
      snapshot.text === text &&
      snapshot.active === active &&
      snapshot.cursorOffset === (active ? this.cursorOffset : null) &&
      snapshot.suggestionIndexVersion === (active ? this.suggestionIndexVersion : 0) &&
      snapshot.suggestionSettings ===
        (active ? this.suggestionSettings : INACTIVE_SUGGESTION_SETTINGS) &&
      snapshot.spellSettings === (active ? this.spellSettings : INACTIVE_SPELL_SETTINGS)
    ) {
      return snapshot;
    }
    const nextSnapshot: TaskEditorSnapshot = {
      active,
      cursorOffset: active ? this.cursorOffset : null,
      suggestionIndexVersion: active ? this.suggestionIndexVersion : 0,
      suggestionSettings: active ? this.suggestionSettings : INACTIVE_SUGGESTION_SETTINGS,
      spellSettings: active ? this.spellSettings : INACTIVE_SPELL_SETTINGS,
      text,
    };
    this.snapshots.set(taskId, nextSnapshot);
    return nextSnapshot;
  };

  /** The task whose editor is live, if any. */
  get activeId() {
    return this.activeTaskId;
  }

  subscribe = (taskId: string, listener: () => void) => {
    const listeners = this.subscribers.get(taskId) ?? new Set<() => void>();
    listeners.add(listener);
    this.subscribers.set(taskId, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.subscribers.delete(taskId);
    };
  };

  activate(taskId: string, cursorOffset: number | null) {
    const previousTaskId = this.activeTaskId;
    if (previousTaskId === taskId && this.cursorOffset === cursorOffset) return;
    this.activeTaskId = taskId;
    this.cursorOffset = cursorOffset;
    if (previousTaskId) this.invalidate(previousTaskId);
    this.invalidate(taskId);
  }

  focus(taskId: string) {
    if (this.activeTaskId !== taskId) this.activate(taskId, null);
  }

  blur(taskId: string, text: string, baseText: string) {
    const textChanged = this.textOverrides.get(taskId)?.text !== text;
    this.textOverrides.set(taskId, { text, baseText });
    if (this.activeTaskId !== taskId) {
      if (textChanged) this.invalidate(taskId);
      return;
    }
    this.activeTaskId = null;
    this.cursorOffset = null;
    this.invalidate(taskId);
  }

  prune(taskIds: Set<string>) {
    if (this.activeTaskId && !taskIds.has(this.activeTaskId)) {
      const previousTaskId = this.activeTaskId;
      this.activeTaskId = null;
      this.cursorOffset = null;
      this.invalidate(previousTaskId);
    }
    for (const taskId of this.textOverrides.keys()) {
      if (!taskIds.has(taskId)) this.textOverrides.delete(taskId);
    }
    for (const taskId of this.snapshots.keys()) {
      if (!taskIds.has(taskId)) this.snapshots.delete(taskId);
    }
  }

  updateSettings(
    suggestionSettings: SuggestionSettings,
    spellSettings: SpellSettings,
    suggestionIndexVersion: number,
  ) {
    const changed =
      this.suggestionSettings.enabled !== suggestionSettings.enabled ||
      this.suggestionSettings.minimum_prefix_length !== suggestionSettings.minimum_prefix_length ||
      this.spellSettings.enabled !== spellSettings.enabled ||
      this.spellSettings.language !== spellSettings.language ||
      this.suggestionIndexVersion !== suggestionIndexVersion;
    if (!changed) return;
    this.suggestionSettings = suggestionSettings;
    this.spellSettings = spellSettings;
    this.suggestionIndexVersion = suggestionIndexVersion;
    if (this.activeTaskId) this.invalidate(this.activeTaskId);
  }

  private invalidate(taskId: string) {
    this.snapshots.delete(taskId);
    this.notify(taskId);
  }

  private notify(taskId: string) {
    this.subscribers.get(taskId)?.forEach((listener) => listener());
  }
}
