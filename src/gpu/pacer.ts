/** Refreshes to judge the display by. */
const MEMORY = 24;
/** Shorter gaps are two callbacks for one refresh. */
const SHORTEST_MS = 2.5;
/** Longer ones say nothing about the display. */
const LONGEST_MS = 100;

/** The gap that keeps coming up, leaving out the ones made longer by missed refreshes. */
function usual(gaps: readonly number[]): number {
  const low = [...gaps].sort((a, b) => a - b)[gaps.length >> 2]!;
  const alike = gaps.filter((g) => g > 0.8 * low && g < 1.2 * low);
  return alike.reduce((sum, g) => sum + g, 0) / alike.length;
}

/**
 * Draws on every refresh of the display, or on every second or third if it is
 * that much faster than the target. Frames then last equally long, and the time
 * between them goes into a sharper picture.
 */
export class Pacer {
  /** Milliseconds from one refresh to the next. */
  refresh = 1000 / 60;
  private gaps: number[] = [];
  /** The same, while nothing was drawn. */
  private quiet: number[] = [];
  private last = -Infinity;
  private waited = 0;

  /** To be called on every refresh. Returns whether it is time for another frame. */
  due(now: number, targetFps: number): boolean {
    const gap = now - this.last;
    this.last = now;
    if (gap > SHORTEST_MS && gap < LONGEST_MS) this.learn(gap, this.waited > this.every(targetFps) + 1);
    this.waited++;
    return this.waited >= this.every(targetFps);
  }

  /** To be called when a frame was drawn. */
  drawn(): void {
    this.waited = 0;
  }

  /** Milliseconds that each frame is on screen. */
  frameMs(targetFps: number): number {
    return this.refresh * this.every(targetFps);
  }

  /** Refreshes per frame: as many as still reach the target, give or take a display that isn't quite exact. */
  private every(targetFps: number): number {
    return Math.max(1, Math.floor(1000 / this.refresh / targetFps + 0.1));
  }

  /**
   * No gap is shorter than a refresh, so short ones always count. Long ones only
   * do while nothing is drawn, or a busy graphics card would pass for a slow display.
   */
  private learn(gap: number, idle: boolean): void {
    this.gaps = [...this.gaps, gap].slice(-MEMORY);
    this.quiet = idle ? [...this.quiet, gap].slice(-MEMORY) : [];
    if (this.gaps.length === MEMORY && usual(this.gaps) < 0.9 * this.refresh) this.refresh = usual(this.gaps);
    if (this.quiet.length === MEMORY) this.refresh = usual(this.quiet);
  }
}
