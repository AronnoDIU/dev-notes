import { describe, expect, it } from "vitest";
import { buildVirtualLayout, findRowIndex } from "./virtualLayout";

describe("buildVirtualLayout", () => {
  it("uses measured heights and stacks offsets", () => {
    const layout = buildVirtualLayout(
      ["a", "b", "c"],
      new Map([
        ["a", 36],
        ["b", 56],
        ["c", 36],
      ]),
      36,
    );
    expect(layout.offsets).toEqual([0, 36, 92]);
    expect(layout.totalHeight).toBe(128);
  });

  it("estimates unmeasured rows from the average measured height", () => {
    // Two-line rows (56 px) are typical here; a 36 px guess would leave the
    // list ~1/3 too short, so "scroll to bottom" would land short.
    const layout = buildVirtualLayout(
      ["a", "b", "c", "d"],
      new Map([
        ["a", 56],
        ["b", 56],
      ]),
      36,
    );
    expect(layout.heights).toEqual([56, 56, 56, 56]);
  });

  it("falls back to the default before anything is measured", () => {
    expect(buildVirtualLayout(["a", "b"], new Map(), 36).heights).toEqual([36, 36]);
  });
});

describe("findRowIndex", () => {
  const layout = buildVirtualLayout(
    ["a", "b", "c"],
    new Map([
      ["a", 36],
      ["b", 56],
      ["c", 36],
    ]),
    36,
  );
  it("finds the row containing an offset", () => {
    expect(findRowIndex(layout, 0)).toBe(0);
    expect(findRowIndex(layout, 35)).toBe(0);
    expect(findRowIndex(layout, 36)).toBe(1);
    expect(findRowIndex(layout, 100)).toBe(2);
  });
  it("clamps past the end", () => {
    expect(findRowIndex(layout, 10_000)).toBe(2);
  });
});
