export interface Spread {
  readonly mean: number;
  readonly median: number;
  /** 19 of 20 are below this. */
  readonly p95: number;
  readonly max: number;
}

export function quantile(values: readonly number[], share: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * share;
  const low = sorted[Math.floor(at)]!;
  return low + (sorted[Math.ceil(at)]! - low) * (at % 1);
}

export const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, x) => sum + x, 0) / values.length;

export const geometricMean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : Math.exp(mean(values.map((x) => Math.log(x))));

export const spread = (values: readonly number[]): Spread => ({
  mean: mean(values),
  median: quantile(values, 0.5),
  p95: quantile(values, 0.95),
  max: values.length === 0 ? 0 : Math.max(...values),
});

export interface FrameSample {
  /** Milliseconds since the frame before. */
  readonly gapMs: number;
  /** Time the page's own code took. */
  readonly cpuMs: number;
  /** The latest GPU time known. */
  readonly gpuMs: number;
  /** Internal resolution relative to the canvas. */
  readonly scale: number;
}

export interface Smoothness {
  readonly fps: number;
  /** Frame rate over the slowest hundredth of all frames. */
  readonly low1Fps: number;
  /** Share of frames that stayed on screen for longer than they should have. */
  readonly late: number;
}

/** How evenly frames came, given how long each one should last. */
export function smoothness(gaps: readonly number[], frameMs: number): Smoothness {
  if (gaps.length === 0) return { fps: 0, low1Fps: 0, late: 0 };
  const slowest = [...gaps].sort((a, b) => b - a).slice(0, Math.ceil(gaps.length / 100));
  return {
    fps: 1000 / mean(gaps),
    low1Fps: 1000 / mean(slowest),
    late: gaps.filter((ms) => ms > 1.5 * frameMs).length / gaps.length,
  };
}
