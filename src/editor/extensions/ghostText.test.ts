import { describe, expect, it } from "vitest";
import { completionContextFromText, getGhostKeyAction } from "./ghostText";

describe("ghost-text behavior", () => {
  it("only accepts Tab when a suggestion is visible", () => {
    expect(getGhostKeyAction("Tab", true, false)).toBe("accept");
    expect(getGhostKeyAction("Tab", false, false)).toBeNull();
  });

  it("dismisses with Escape only while visible", () => {
    expect(getGhostKeyAction("Escape", true, false)).toBe("dismiss");
    expect(getGhostKeyAction("Escape", false, false)).toBeNull();
  });

  it("does not intercept keys during IME composition", () => {
    expect(getGhostKeyAction("Tab", true, true)).toBeNull();
    expect(getGhostKeyAction("Escape", true, true)).toBeNull();
  });

  it("requires a minimum prefix and distinguishes next-word prediction", () => {
    expect(completionContextFromText("de", "", 2)).toEqual({
      prefix: "de",
      previousWord: null,
      insertionPrefix: "",
    });
    expect(completionContextFromText("d", "", 2)).toBeNull();
    expect(completionContextFromText("deploy ", "", 2)).toEqual({
      prefix: "",
      previousWord: "deploy",
      insertionPrefix: " ",
    });
    expect(completionContextFromText("de", "v", 2)).toBeNull();
  });
});
