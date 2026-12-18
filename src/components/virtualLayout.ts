export interface VirtualLayout {
  offsets: number[];
  heights: number[];
  totalHeight: number;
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
  let measuredTotal = 0;
  for (const height of measured.values()) measuredTotal += height;
  const estimate = measured.size ? measuredTotal / measured.size : fallbackHeight;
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
