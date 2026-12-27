/** One piece of work towards the anti-aliased still image. */
export interface Strip {
  readonly y: number;
  readonly height: number;
  readonly jitter: readonly [number, number];
  /** Blend weight for a running average that soon forgets the moving image it started from. */
  readonly weight: number;
  /** The very first piece: the image has to be started. */
  readonly first: boolean;
}

export const MAX_SAMPLES = 64;

/**
 * Samples per screen pixel to gather in the moving image once the view rests. That
 * sharpens all of it from the first frame on, while the still image shows nothing
 * until its first sample is complete.
 */
const REFINED = 1.5;
/** Frames to spend on that. Short pauses don't start the still image. */
const FEWEST_FRAMES = 8;
const MOST_FRAMES = 40;

/** GPU time to spend per frame on the still image, so the UI and the next move stay responsive. */
const STRIP_BUDGET_MS = 10;

const MIN_ROWS = 8;

/** The image is priced in this many horizontal bands; sky and surface differ a lot. */
const BANDS = 64;

/** Still frames trace finer shadows than the moving frames that the first guess comes from. */
const STILL_COST = 1.6;

function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    f /= base;
    r += f * (i % base);
  }
  return r;
}

/** Sub-pixel offset for a sample; the first one is the pixel center. */
export function jitterFor(sample: number): readonly [number, number] {
  if (sample === 0) return [0, 0];
  return [halton(sample, 2) - 0.5, halton(sample, 3) - 0.5];
}

/**
 * Schedules the still image: full resolution, one jittered sample after another.
 * A sample may cost far more than a frame, so it is drawn in horizontal strips.
 */
export class Accumulator {
  private frames = 0;
  private refined = 0;
  private row = 0;
  private done = 0;
  /** Measured milliseconds per row in each band; 0 where nothing was measured yet. */
  private readonly measured = new Float32Array(BANDS);
  /** Milliseconds per row to assume elsewhere. */
  private guess = 0.05;
  private initialGuess = 0.05;

  /** Complete samples so far. The image is showable from the first one. */
  get samples(): number {
    return this.done;
  }

  get finished(): boolean {
    return this.done >= MAX_SAMPLES;
  }

  /** Call whenever the camera, a parameter or the canvas changes. */
  reset(): void {
    this.frames = 0;
    this.refined = 0;
    this.row = 0;
    this.done = 0;
    this.measured.fill(0);
    this.guess = this.initialGuess;
  }

  /**
   * Counts the frames that go on refining the moving image at this scale, from 1.
   * Returns 0 when it is time for the still image.
   */
  refine(scale: number): number {
    const enough = this.frames >= FEWEST_FRAMES && this.refined >= REFINED;
    if (enough || this.frames >= MOST_FRAMES) return 0;
    this.refined += scale * scale;
    return ++this.frames;
  }

  /** The next strip to draw in about `budget` milliseconds, or null once finished. */
  next(canvasHeight: number, budget = STRIP_BUDGET_MS): Strip | null {
    if (this.finished) return null;
    this.frames = MOST_FRAMES; // refining is over once this image has started
    const strip: Strip = {
      y: this.row,
      height: this.affordableRows(this.row, canvasHeight, budget),
      jitter: jitterFor(this.done),
      weight: 2 / (this.done + 3),
      first: this.done === 0 && this.row === 0,
    };
    this.row += strip.height;
    if (this.row >= canvasHeight) {
      this.row = 0;
      this.done += 1;
    }
    return strip;
  }

  private affordableRows(from: number, canvasHeight: number, budget: number): number {
    let row = from;
    let left = budget;
    while (row < canvasHeight) {
      const band = Math.floor((row / canvasHeight) * BANDS);
      const perRow = this.measured[band] || this.guess;
      const bandEnd = Math.min(Math.ceil(((band + 1) / BANDS) * canvasHeight), canvasHeight);
      const rows = Math.min(bandEnd - row, Math.floor(left / perRow));
      if (rows <= 0) break;
      row += rows;
      left -= rows * perRow;
    }
    return Math.min(Math.max(row - from, MIN_ROWS), canvasHeight - from);
  }

  /** Records what a strip cost, for the same rows in later samples and as a guess for new ones. */
  report(gpuMs: number, strip: Strip, canvasHeight: number): void {
    if (!(gpuMs > 0)) return;
    const perRow = gpuMs / strip.height;
    const first = Math.floor((strip.y / canvasHeight) * BANDS);
    const last = Math.floor(((strip.y + strip.height - 1) / canvasHeight) * BANDS);
    this.measured.fill(perRow, first, last + 1);
    // The next rows may well be dearer than these.
    this.guess = Math.max(perRow * 1.4, this.initialGuess * 0.5);
  }

  /** First guess for the next still image, from the cost of a moving frame. */
  estimate(msPerPixel: number, canvasWidth: number): void {
    if (msPerPixel > 0) this.initialGuess = msPerPixel * canvasWidth * STILL_COST;
  }
}
