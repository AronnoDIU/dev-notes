// Pure statistics helpers for the dev-only performance harness. Kept free of DOM
// access so they can be unit tested and shared by the CLI runner.

export interface FrameStats {
  frames: number;
  durationMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  over16_7ms: number;
  over33ms: number;
  over50ms: number;
  /** Frames missed relative to the measured refresh interval (sum of extra vsyncs). */
  droppedFrames: number;
  refreshMs: number;
}

export interface LatencyStats {
  count: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

const round = (value: number) => Number(value.toFixed(2));

/** Nearest-rank percentile over an ascending-sorted array. */
export function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1));
  return sorted[rank];
}

/**
 * Estimates the display refresh interval as the median of frame deltas, snapped
 * to common rates so one janky sample set cannot skew the dropped-frame count.
 */
export function estimateRefreshMs(sorted: readonly number[]): number {
  const median = percentile(sorted, 0.5);
  if (median <= 0) return 1000 / 60;
  const common = [1000 / 240, 1000 / 165, 1000 / 144, 1000 / 120, 1000 / 75, 1000 / 60];
  const closest = common.reduce((best, candidate) =>
    Math.abs(candidate - median) < Math.abs(best - median) ? candidate : best,
  );
  // Snap only when the median is within 8% of a common refresh interval.
  return Math.abs(closest - median) / closest < 0.08 ? closest : median;
}

export function frameStats(deltas: readonly number[], refreshMs?: number): FrameStats {
  const sorted = [...deltas].sort((left, right) => left - right);
  const refresh = refreshMs ?? estimateRefreshMs(sorted);
  let dropped = 0;
  for (const delta of sorted) {
    // A delta of ~2 refresh intervals means one missed vsync. Allow 50% slack.
    const intervals = Math.round(delta / refresh);
    if (intervals > 1 && delta > refresh * 1.5) dropped += intervals - 1;
  }
  return {
    frames: sorted.length,
    durationMs: round(deltas.reduce((sum, delta) => sum + delta, 0)),
    p50Ms: round(percentile(sorted, 0.5)),
    p95Ms: round(percentile(sorted, 0.95)),
    p99Ms: round(percentile(sorted, 0.99)),
    maxMs: round(sorted[sorted.length - 1] ?? 0),
    over16_7ms: sorted.filter((delta) => delta > 16.7).length,
    over33ms: sorted.filter((delta) => delta > 33).length,
    over50ms: sorted.filter((delta) => delta > 50).length,
    droppedFrames: dropped,
    refreshMs: round(refresh),
  };
}

export function latencyStats(values: readonly number[]): LatencyStats {
  const sorted = [...values].sort((left, right) => left - right);
  return {
    count: sorted.length,
    p50Ms: round(percentile(sorted, 0.5)),
    p95Ms: round(percentile(sorted, 0.95)),
    maxMs: round(sorted[sorted.length - 1] ?? 0),
  };
}
