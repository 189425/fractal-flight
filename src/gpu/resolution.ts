import { clamp } from '../camera/math';

export const MIN_SCALE = 0.2;

/** Share of a display frame the image pass may use; the rest covers the probe, upscale and compositor. */
const BUDGET_SHARE = 0.75;

/**
 * Longest frame allowed when auto resolution is off. The system resets the GPU
 * after about two seconds, so a chosen resolution is approached in steps, each
 * one checked against the cost of the last.
 */
const LONGEST_MS = 125;
const CLIMB = 1.4;

/** Scale to try when nothing is known about the cost yet. */
const CAUTIOUS = 0.4;

/**
 * Picks the internal resolution for moving frames. Cost is proportional to the
 * pixel count, so one measurement predicts the scale that would hit the budget.
 */
export class ResolutionController {
  private scale = CAUTIOUS;
  /** Highest scale known to be safe, for when auto resolution is off. */
  private ceiling = CAUTIOUS;

  /** Scale for the next frame. Quantized, so tiny corrections don't make the image crawl. */
  current(auto: boolean, max: number): number {
    const limit = clamp(max, MIN_SCALE, 1);
    return auto ? clamp(Math.round(this.scale * 64) / 64, MIN_SCALE, limit) : Math.min(limit, this.ceiling);
  }

  /** Feed back the measured GPU time of a frame and the scale it was rendered at. */
  report(gpuMs: number, renderedScale: number, targetFps: number, max: number): void {
    if (!(gpuMs > 0) || !Number.isFinite(gpuMs)) return;
    this.ceiling = clamp(renderedScale * Math.min(Math.sqrt(LONGEST_MS / gpuMs), CLIMB), MIN_SCALE, 1);
    const budget = (1000 / targetFps) * BUDGET_SHARE;
    const load = gpuMs / budget;
    const ideal = renderedScale / Math.sqrt(load);
    if (load > 1.6) {
      this.scale = Math.min(this.scale, ideal);
    } else if (load > 1.08) {
      this.scale += (Math.min(this.scale, ideal) - this.scale) * 0.35;
    } else if (load < 0.88) {
      this.scale += (Math.max(this.scale, ideal) - this.scale) * 0.06;
    }
    this.scale = clamp(this.scale, MIN_SCALE, clamp(max, MIN_SCALE, 1));
  }

  /** The next frames have an unknown cost (new fractal, new device): start low and climb. */
  caution(): void {
    this.scale = Math.min(this.scale, CAUTIOUS);
    this.ceiling = Math.min(this.ceiling, CAUTIOUS);
  }
}
