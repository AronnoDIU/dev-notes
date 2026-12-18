import { describe, expect, it } from "vitest";
import {
  buildVirtualLayout,
  findRowIndex,
  flipOffsets,
  anchorCorrection,
  pickAnchor,
} from "./virtualLayout";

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

describe("scroll anchoring", () => {
  // A virtual list as rendered: a top spacer at the layout offset of the
  // first rendered row, then rendered rows in normal flow at real heights.
  const real = (index: number) => (index % 3 === 0 ? 56 : 36);
  function render(ids: string[], measured: Map<string, number>, start: number, scrollTop: number) {
    const layout = buildVirtualLayout(ids, measured, 36);
    let top = layout.offsets[start] - scrollTop;
    return ids.slice(start, start + 20).map((id, offset) => {
      const height = real(start + offset);
      const row = { id, top, height };
      top += height;
      return row;
    });
  }

  it("keeps the visible row still while rows are measured and the estimate moves", () => {
    const ids = Array.from({ length: 300 }, (_, index) => `t${index}`);
    const measured = new Map<string, number>();
    let scrollTop = buildVirtualLayout(ids, measured, 36).offsets[150] + 10;
    const before = pickAnchor(render(ids, measured, 140, scrollTop), 0)!;
    // Rows 140-159 render and get measured: the average estimate moves for
    // every unmeasured row above, so the top spacer changes height.
    for (let index = 140; index < 160; index += 1) measured.set(ids[index], real(index));
    const unanchored = render(ids, measured, 140, scrollTop);
    expect(anchorCorrection(before, unanchored)).not.toBe(0);
    scrollTop += anchorCorrection(before, unanchored);
    const after = render(ids, measured, 140, scrollTop).find((row) => row.id === before.id)!;
    expect(after.top).toBeCloseTo(before.top, 5);
  });

  it("picks the first row still in view and ignores a missing anchor", () => {
    const rows = [
      { id: "a", top: -40, height: 36 },
      { id: "b", top: -4, height: 36 },
      { id: "c", top: 32, height: 36 },
    ];
    expect(pickAnchor(rows, 0)?.id).toBe("b");
    expect(anchorCorrection({ id: "gone", top: 0 }, rows)).toBe(0);
    expect(anchorCorrection(null, rows)).toBe(0);
  });
});

describe("flipOffsets", () => {
  const viewport = { top: 0, bottom: 360 };

  it("returns the inverse offset for rows that moved on screen", () => {
    const previous = new Map([
      ["a", 0],
      ["b", 36],
    ]);
    const rows = [
      { id: "b", top: 0, height: 36 },
      { id: "a", top: 36, height: 36 },
    ];
    expect(flipOffsets(previous, rows, viewport)).toEqual([
      { id: "b", dy: 36 },
      { id: "a", dy: -36 },
    ]);
  });

  it("skips unmoved, new and fully off-screen rows", () => {
    const previous = new Map([
      ["same", 0],
      ["far", 1000],
    ]);
    const rows = [
      { id: "same", top: 0, height: 36 },
      { id: "new", top: 36, height: 36 },
      { id: "far", top: 1036, height: 36 },
    ];
    expect(flipOffsets(previous, rows, viewport)).toEqual([]);
  });

  it("animates a row that moves from off screen into view", () => {
    const previous = new Map([["done", 2000]]);
    expect(flipOffsets(previous, [{ id: "done", top: 100, height: 36 }], viewport)).toEqual([
      { id: "done", dy: 1900 },
    ]);
  });
});
