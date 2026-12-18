import { describe, expect, it } from "vitest";
import { estimateRefreshMs, frameStats, latencyStats, percentile } from "./stats";

describe("percentile", () => {
  it("uses nearest rank and handles empty input", () => {
    expect(percentile([], 0.95)).toBe(0);
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2);
    expect(percentile([1, 2, 3, 4], 0.99)).toBe(4);
  });
});

describe("frameStats", () => {
  it("snaps a 75 Hz cadence and counts missed vsyncs", () => {
    const refresh = 1000 / 75;
    const deltas = [...Array.from({ length: 98 }, () => refresh), refresh * 2, refresh * 4];
    const stats = frameStats(deltas);
    expect(stats.refreshMs).toBeCloseTo(13.33, 1);
    expect(stats.droppedFrames).toBe(1 + 3);
    expect(stats.over16_7ms).toBe(2);
    expect(stats.over50ms).toBe(1);
    expect(stats.p50Ms).toBeCloseTo(13.33, 1);
  });

  it("does not count ordinary jitter as dropped frames", () => {
    const deltas = Array.from({ length: 60 }, (_, index) => (index % 2 ? 15.9 : 17.4));
    expect(frameStats(deltas).droppedFrames).toBe(0);
    expect(estimateRefreshMs([...deltas].sort((a, b) => a - b))).toBeCloseTo(16.67, 1);
  });
});

describe("latencyStats", () => {
  it("summarizes interaction latencies", () => {
    expect(latencyStats([30, 10, 20])).toEqual({ count: 3, p50Ms: 20, p95Ms: 30, maxMs: 30 });
  });
});
