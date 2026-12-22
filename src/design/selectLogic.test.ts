import { describe, expect, it } from "vitest";
import { MENU_GAP, nextOptionIndex, placeMenu } from "./selectLogic";

const trigger = (left: number, top: number, width: number, height = 36) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
});

describe("placeMenu", () => {
  const viewport = { width: 460, height: 1000 };

  it("opens below the trigger, right-aligned, at least as wide as it", () => {
    const placement = placeMenu(trigger(300, 100, 130), { width: 100, height: 80 }, viewport);
    expect(placement).toMatchObject({ top: 136 + MENU_GAP, origin: "top", minWidth: 130 });
    expect(placement.left).toBe(430 - 130);
  });

  it("opens above when there is no room below", () => {
    const placement = placeMenu(trigger(300, 940, 130), { width: 130, height: 120 }, viewport);
    expect(placement.origin).toBe("bottom");
    expect(placement.top).toBe(940 - MENU_GAP - 120);
  });

  it("stays inside a narrow window", () => {
    const narrow = { width: 260, height: 1000 };
    const placement = placeMenu(trigger(16, 100, 228), { width: 300, height: 80 }, narrow);
    expect(placement.left).toBe(MENU_GAP);
    expect(placement.maxWidth).toBe(260 - MENU_GAP * 2);
  });
});

describe("nextOptionIndex", () => {
  const labels = ["Full height", "Floating"];

  it("moves with arrows, wrapping, and jumps with Home and End", () => {
    expect(nextOptionIndex("ArrowDown", 1, labels)).toBe(0);
    expect(nextOptionIndex("ArrowUp", 0, labels)).toBe(1);
    expect(nextOptionIndex("Home", 1, labels)).toBe(0);
    expect(nextOptionIndex("End", 0, labels)).toBe(1);
  });

  it("jumps to the next option starting with a typed letter", () => {
    const levels = ["Any priority", "High", "Medium", "Low", "None"];
    expect(nextOptionIndex("l", 0, levels)).toBe(3);
    expect(nextOptionIndex("F", 0, labels)).toBe(1);
    expect(nextOptionIndex("F", 1, labels)).toBe(0);
  });

  it("ignores keys that do not move focus", () => {
    expect(nextOptionIndex("x", 0, labels)).toBeNull();
    expect(nextOptionIndex(" ", 0, labels)).toBeNull();
    expect(nextOptionIndex("Enter", 0, labels)).toBeNull();
  });
});
