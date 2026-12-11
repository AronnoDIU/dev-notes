import { describe, expect, it } from "vitest";
import { shortcutConflicts, shortcutRegistry } from "./registry";

describe("shortcut registry", () => {
  it("has no duplicate key combinations within a context", () => {
    expect(shortcutConflicts()).toEqual([]);
  });

  it("keeps editor and overlay Escape handlers in separate contexts", () => {
    const escapeShortcuts = shortcutRegistry.filter((shortcut) => shortcut.combo === "Esc");
    expect(escapeShortcuts.map((shortcut) => shortcut.context)).toEqual(["overlay", "suggestion"]);
  });
});
