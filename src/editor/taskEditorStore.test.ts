import { describe, expect, it, vi } from "vitest";
import { TaskEditorStore } from "./taskEditorStore";

const suggestionSettings = { enabled: true, minimum_prefix_length: 2 };
const spellSettings = { enabled: true, language: "en_US" };

describe("TaskEditorStore", () => {
  it("notifies only the active row when editor settings change", () => {
    const store = new TaskEditorStore();
    const firstListener = vi.fn();
    const secondListener = vi.fn();
    store.subscribe("first", firstListener);
    store.subscribe("second", secondListener);

    store.activate("first", 4);
    store.updateSettings(suggestionSettings, spellSettings, 1);

    expect(firstListener).toHaveBeenCalledTimes(2);
    expect(secondListener).not.toHaveBeenCalled();
    expect(store.getSnapshot("first", "text")).toMatchObject({
      active: true,
      cursorOffset: 4,
      suggestionIndexVersion: 1,
    });
  });

  it("retains committed row text until the parent task list catches up", () => {
    const store = new TaskEditorStore();
    store.activate("first", null);
    store.blur("first", "saved draft", "stale text");

    expect(store.getSnapshot("first", "stale text")).toMatchObject({
      active: false,
      text: "saved draft",
    });
    expect(store.getSnapshot("first", "saved draft").text).toBe("saved draft");
    expect(store.getSnapshot("first", "server refresh").text).toBe("server refresh");
  });

  it("drops row state when its task is removed", () => {
    const store = new TaskEditorStore();
    store.activate("first", 2);
    store.blur("first", "draft", "original");
    store.prune(new Set(["second"]));

    expect(store.getSnapshot("first", "original")).toMatchObject({
      active: false,
      cursorOffset: null,
      text: "original",
    });
  });
});
