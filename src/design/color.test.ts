import { describe, expect, it } from "vitest";
import { onAccentColor } from "./color";

describe("onAccentColor", () => {
  it("puts white on dark or saturated accents", () => {
    expect(onAccentColor("#7968f5")).toBe("#ffffff");
    expect(onAccentColor("#4f46e5")).toBe("#ffffff");
    expect(onAccentColor("#000")).toBe("#ffffff");
  });
  it("puts dark text on light accents", () => {
    expect(onAccentColor("#f5d547")).toBe("#1a1e22");
    expect(onAccentColor("#a7f3d0")).toBe("#1a1e22");
    expect(onAccentColor("#fff")).toBe("#1a1e22");
  });
  it("falls back to white for values that are not hex colors", () => {
    expect(onAccentColor("tomato")).toBe("#ffffff");
  });
});
