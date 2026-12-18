export interface VirtualLayout {
  offsets: number[];
  heights: number[];
  totalHeight: number;
}

/** Height assumed for rows not measured yet: the average measured row. */
export function estimateRowHeight(measured: ReadonlyMap<string, number>, fallbackHeight: number) {
  if (!measured.size) return fallbackHeight;
  let total = 0;
  for (const height of measured.values()) total += height;
  return total / measured.size;
}

/**
 * Row offsets for the virtualized task list. Unmeasured rows are estimated
 * from the average measured row (wrapped tasks make rows taller than one
 * line), falling back to `fallbackHeight` before any row has been measured.
 */
export function buildVirtualLayout(
  ids: readonly string[],
  measured: ReadonlyMap<string, number>,
  fallbackHeight: number,
): VirtualLayout {
  const estimate = estimateRowHeight(measured, fallbackHeight);
  const offsets: number[] = [];
  const heights: number[] = [];
  let totalHeight = 0;
  for (const id of ids) {
    const height = measured.get(id) ?? estimate;
    offsets.push(totalHeight);
    heights.push(height);
    totalHeight += height;
  }
  return { offsets, heights, totalHeight };
}

/** Index of the row containing `offset` (clamped to the last row). */
export function findRowIndex(layout: VirtualLayout, offset: number) {
  let low = 0;
  let high = layout.offsets.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (layout.offsets[middle] + layout.heights[middle] <= offset) low = middle + 1;
    else high = middle;
  }
  return Math.min(low, Math.max(0, layout.offsets.length - 1));
}

export interface RowBox {
  id: string;
  top: number;
  height: number;
}

/**
 * FLIP offsets after a reorder: for each row that moved and is on screen
 * before or after the move, the translateY that puts it back where it was.
 * Overscan rows are skipped; animating them costs a compositing layer each.
 */
export function flipOffsets(
  previousTops: ReadonlyMap<string, number>,
  rows: readonly RowBox[],
  viewport?: { top: number; bottom: number },
) {
  const visible = (edge: number, height: number) =>
    !viewport || (edge + height > viewport.top && edge < viewport.bottom);
  const offsets: { id: string; dy: number }[] = [];
  for (const row of rows) {
    const previousTop = previousTops.get(row.id);
    if (previousTop === undefined || previousTop === row.top) continue;
    if (!visible(row.top, row.height) && !visible(previousTop, row.height)) continue;
    offsets.push({ id: row.id, dy: previousTop - row.top });
  }
  return offsets;
}

/** The first row still visible at `viewportTop`: what the reader is looking at. */
export function pickAnchor(rows: readonly RowBox[], viewportTop: number) {
  return rows.find((row) => row.top + row.height > viewportTop);
}

/**
 * How far to scroll so `anchor` is back where it was. Row heights above it
 * change as rows get measured and the estimate for unmeasured rows moves;
 * this keeps what is on screen still. 0 if the anchor is no longer rendered.
 */
export function anchorCorrection(
  anchor: { id: string; top: number } | null,
  rows: readonly RowBox[],
) {
  if (!anchor) return 0;
  const row = rows.find((candidate) => candidate.id === anchor.id);
  return row ? row.top - anchor.top : 0;
}
