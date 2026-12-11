interface TimingSample {
  values: number[];
}

const samples = new Map<string, TimingSample>();
const BATCH_SIZE = 50;

export function recordTypingSync(feature: string, durationMs: number) {
  if (!import.meta.env.DEV) return;
  let sample = samples.get(feature);
  if (!sample) {
    sample = { values: [] };
    samples.set(feature, sample);
  }
  sample.values.push(durationMs);
  if (sample.values.length < BATCH_SIZE) return;
  const sorted = [...sample.values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  console.debug("[DEV_PERF] typing.sync", {
    feature,
    samples: sorted.length,
    medianMs: Number(((sorted[middle - 1] + sorted[middle]) / 2).toFixed(3)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
  });
  sample.values = [];
}
