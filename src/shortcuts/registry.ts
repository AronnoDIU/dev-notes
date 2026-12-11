export type ShortcutContext = "global" | "editor" | "suggestion" | "overlay";

export interface ShortcutDefinition {
  action: string;
  combo: string;
  key: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  context: ShortcutContext;
  description: string;
}

export const shortcutRegistry: ShortcutDefinition[] = [
  {
    action: "openSearch",
    combo: "Ctrl+K",
    key: "k",
    ctrl: true,
    context: "global",
    description: "Search tasks and notes",
  },
  {
    action: "newNote",
    combo: "Ctrl+N",
    key: "n",
    ctrl: true,
    context: "global",
    description: "Create a note",
  },
  {
    action: "openSettings",
    combo: "Ctrl+,",
    key: ",",
    ctrl: true,
    context: "global",
    description: "Open settings",
  },
  {
    action: "openHelp",
    combo: "Ctrl+/",
    key: "/",
    ctrl: true,
    context: "global",
    description: "Show keyboard shortcuts",
  },
  {
    action: "openHelp",
    combo: "?",
    key: "?",
    shift: true,
    context: "global",
    description: "Show keyboard shortcuts when not typing",
  },
  {
    action: "closeOverlay",
    combo: "Esc",
    key: "escape",
    context: "overlay",
    description: "Close the active overlay",
  },
  {
    action: "newTask",
    combo: "Enter",
    key: "enter",
    context: "editor",
    description: "Create a task below the current task",
  },
  {
    action: "newTask",
    combo: "Ctrl+Enter",
    key: "enter",
    ctrl: true,
    context: "editor",
    description: "Create a task below the current task",
  },
  {
    action: "toggleDone",
    combo: "Ctrl+Shift+D",
    key: "d",
    ctrl: true,
    shift: true,
    context: "editor",
    description: "Toggle the current task’s done state",
  },
  {
    action: "spellContextMenu",
    combo: "Ctrl+.",
    key: ".",
    ctrl: true,
    context: "editor",
    description: "Open spelling suggestions for a flagged word",
  },
  {
    action: "moveTaskUp",
    combo: "Alt+↑",
    key: "arrowup",
    alt: true,
    context: "editor",
    description: "Move the task up within its priority group",
  },
  {
    action: "moveTaskDown",
    combo: "Alt+↓",
    key: "arrowdown",
    alt: true,
    context: "editor",
    description: "Move the task down within its priority group",
  },
  ...([1, 2, 3] as const).map((priority) => ({
    action: `setPriority${priority}`,
    combo: `Ctrl+${priority}`,
    key: String(priority),
    ctrl: true,
    context: "editor" as const,
    description: `Set priority ${priority}`,
  })),
  ...Array.from({ length: 9 }, (_, index) => ({
    action: `switchProfile${index + 1}`,
    combo: `Ctrl+Alt+${index + 1}`,
    key: String(index + 1),
    ctrl: true,
    alt: true,
    context: "global" as const,
    description: `Switch to profile ${index + 1}`,
  })),
  {
    action: "acceptSuggestion",
    combo: "Tab",
    key: "tab",
    context: "suggestion",
    description: "Accept visible ghost text",
  },
  {
    action: "dismissSuggestion",
    combo: "Esc",
    key: "escape",
    context: "suggestion",
    description: "Dismiss visible ghost text",
  },
];

export function shortcutAction(event: KeyboardEvent, context: ShortcutContext): string | null {
  const definition = shortcutRegistry.find(
    (shortcut) =>
      shortcut.context === context &&
      shortcut.key === event.key.toLowerCase() &&
      Boolean(shortcut.ctrl) === event.ctrlKey &&
      Boolean(shortcut.alt) === event.altKey &&
      Boolean(shortcut.shift) === event.shiftKey &&
      !event.metaKey,
  );
  return definition?.action ?? null;
}

export function shortcutConflicts(
  registry: ShortcutDefinition[] = shortcutRegistry,
): Array<{ context: ShortcutContext; combo: string }> {
  const seen = new Set<string>();
  const conflicts = new Set<string>();
  for (const shortcut of registry) {
    const key = `${shortcut.context}:${shortcut.combo}`;
    if (seen.has(key)) conflicts.add(key);
    seen.add(key);
  }
  return [...conflicts].map((conflict) => {
    const separator = conflict.indexOf(":");
    return {
      context: conflict.slice(0, separator) as ShortcutContext,
      combo: conflict.slice(separator + 1),
    };
  });
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest("input, textarea, select, [contenteditable='true'], [role='textbox']"),
  );
}
