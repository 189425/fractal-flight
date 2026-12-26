import type { FractalMap } from './maps';
import type { Orbit } from './orbit';

/**
 * Tells the shader where to start. Around the camera the first iterations do
 * nothing but stretch and turn, and the camera's orbit already knows by how
 * much, so a sample skips them all at once. How many depends on its distance
 * from the camera: there is one entry, a jump, for every doubling of it. That
 * keeps the work per sample the same at any depth.
 *
 * Now and then a fold cuts through the view long before the shape gets
 * detailed. Such an iteration is done on its own, and another jump follows it.
 * On a plane of symmetry the same fold cuts through again and again, so
 * iterations like that also come in runs.
 * Maps that are curved instead of folded have no such stops: their jumps include
 * the curvature, and lead as far as that is accurate.
 */

/** Distances are measured in units of the camera's own distance to the surface; the first band starts at 2^FIRST_BAND. */
export const FIRST_BAND = -3;
/** log2 of the furthest distance drawn, in the same units. */
export const LAST_BAND = 46;
const BANDS = LAST_BAND - FIRST_BAND + 1;
const MOST_RUNS = 16;
/** Iterations done on their own in all runs together. As NEAR_CAP in shaders/distance.wgsl. */
const MOST_STOPS = 192;
/** Offsets in a run all use the scale of its first iteration. This many octaves fit in an f32, squared as well. */
const RUN_OCTAVES = 30;
/** Below 2^this, the distances to the folds must come with the jump, already scaled. */
const RUN_FLOOR = -90;
/** How many octaves before its time an offset may be added to the point itself; 13 bits of it are left then. */
const EARLY = 5;

/** Floats per jump and per level, as declared in shaders/distance.wgsl. */
export const JUMP_FLOATS = 68;
export const LEVEL_FLOATS = 12;

/**
 * Color comes from the iterations that shaped what is in view. Readings from
 * iterations more than TRAP_AGE octaves coarser than the smallest detail lose
 * weight, TRAP_FADE per octave, or a deep view would be all one color.
 */
export const TRAP_AGE = 12;
export const TRAP_FADE = 0.04;

/** Curvature from further back than this many iterations has faded to nothing. */
const BEND_MEMORY = 16;
/** The six products of two coordinates, as pairs of columns. */
const PAIRS = [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]] as const;

const TINY = 1e-37;
const HUGE = 1e37;
const fit = (x: number): number => (Math.abs(x) < TINY ? 0 : Math.min(Math.max(x, -HUGE), HUGE));

/** Consecutive iterations that are done one by one, from `first` to `last`. */
interface Run {
  readonly first: number;
  last: number;
}

export class JumpTable {
  /** One jump per band first, then the ones that follow a separate iteration. */
  readonly jumps = new Float32Array(JUMP_FLOATS * BANDS * (MOST_RUNS + 1));
  private readonly jumpWords = new Uint32Array(this.jumps.buffer);
  private readonly jumpExponents = new Int32Array(this.jumps.buffer);
  levels = new Float32Array(LEVEL_FLOATS * 128);
  jumpCount = 0;
  levelCount = 0;

  /** Floats in use at the start of each array. */
  get jumpsUsed(): number {
    return this.jumpCount * JUMP_FLOATS;
  }

  get levelsUsed(): number {
    return this.levelCount * LEVEL_FLOATS;
  }

  /** How many iterations samples in a band have to do one by one before they are where the point itself can take over. */
  stops(band: number): number {
    let sum = 0;
    for (let slot = band - FIRST_BAND; ; ) {
      const next = this.jumpWords[slot * JUMP_FLOATS + 37]!;
      if (next === 0) return sum;
      sum += 1 + this.jumpWords[slot * JUMP_FLOATS + 39]!;
      slot = next;
    }
  }

  private readonly inverse = new Float64Array(12);
  /** Second-order part of each point's offset, as six columns of four, in units of 4^logScale. */
  private bends = new Float64Array(0);
  private readonly point = new Float64Array(4);
  private readonly margins = new Float64Array(8);
  private readonly columns = new Float64Array(12);
  private readonly probe = new Float64Array(4);
  /** Lowest trap readings of all iterations before each point, less what their age will add back. */
  private traps = new Float64Array(0);

  /** `unit` is the log2 of the distance that bands are measured in. */
  build(orbit: Orbit, map: FractalMap, unit: number): void {
    this.writeLevels(orbit);
    this.collectTraps(orbit);
    const { last, logScale, logReach } = orbit;

    // For each iteration, the band from which its point is no longer far larger than the offset.
    let landing = last;
    const large = new Float64Array(last + 1);
    let least = Infinity;
    for (let n = 0; n <= last; n++) {
      const size = Math.hypot(orbit.z[n * 4]!, orbit.z[n * 4 + 1]!, orbit.z[n * 4 + 2]!, orbit.z[n * 4 + 3]!);
      const band = Math.log2(Math.max(map.plain * size, 1e-300)) - logScale[n]! - orbit.norm(n, map.conformal);
      least = Math.min(least, band);
      large[n] = least;
    }

    /** The first iteration in a band that an offset can go through as the point itself. */
    const land = (from: number): number => {
      while (landing > 0 && large[landing - 1]! <= from) landing--;
      return landing;
    };
    this.jumpCount = BANDS;
    if (map.conformal) {
      for (let i = 0; i < BANDS; i++) {
        const from = unit + FIRST_BAND + i;
        this.writeRuns(orbit, map, i, land(from), large, from);
      }
      return;
    }
    const goals = Array.from({ length: BANDS }, (_, i) => {
      const from = unit + FIRST_BAND + i;
      const end = land(from);
      // From the first bend that is too much for a jump, it goes one iteration at a time.
      let n = 0;
      while (n < end && logReach[n]! > from + 1) n++;
      return n;
    });
    this.bendAlong(orbit, map, Math.min(...goals), Math.max(...goals));
    goals.forEach((to, i) => this.writeJump(orbit, map, i, to, null, unit + FIRST_BAND + i));
  }

  /** Writes the jumps of one band: to each run of iterations whose folds cut through it, and past the last one. */
  private writeRuns(orbit: Orbit, map: FractalMap, band: number, landing: number, large: Float64Array, from: number): void {
    const { logReach, logScale } = orbit;
    const stops: number[] = [];
    let end = landing;
    for (let n = 0; n < landing; n++) {
      if (logReach[n]! > from + 1) continue;
      if (stops.length === MOST_STOPS) {
        end = n;
        break;
      }
      stops.push(n);
    }
    // Iterating the point itself costs less than a stop, so land before the last folds if precision allows.
    while (stops.length > 0) {
      const stop = stops[stops.length - 1]!;
      if (stop < end - 3 || large[stop]! > from + EARLY) break;
      end = stop;
      stops.pop();
    }

    const runs: Run[] = [];
    for (const n of stops) {
      const run = runs[runs.length - 1];
      if (run && n === run.last + 1 && logScale[run.first]! + from > RUN_FLOOR && logScale[n]! - logScale[run.first]! < RUN_OCTAVES) {
        run.last = n;
      } else if (runs.length === MOST_RUNS) {
        end = n;
        break;
      } else {
        runs.push({ first: n, last: n });
      }
    }

    let slot = band;
    let done: Run | null = null;
    for (const run of runs) {
      const next = this.jumpCount++;
      this.writeJump(orbit, map, slot, run.first, done, from, next, run.last - run.first);
      slot = next;
      done = run;
    }
    this.writeJump(orbit, map, slot, end, done, from);
  }

  /** Works out the second-order part of the offsets for points `first` to `last`. */
  private bendAlong(orbit: Orbit, map: FractalMap, first: number, last: number): void {
    const { point, margins, columns, probe } = this;
    if (this.bends.length < (last + 1) * 24) this.bends = new Float64Array((last + 32) * 48);
    const { bends } = this;
    const start = Math.max(0, first - BEND_MEMORY);
    bends.fill(0, start * 24, start * 24 + 24);
    const straight = new Float64Array(12);
    for (let n = start; n < last; n++) {
      point.set(orbit.z.subarray(n * 4, n * 4 + 4));
      columns.set(orbit.derivative.subarray(n * 12, n * 12 + 12));
      bends.copyWithin((n + 1) * 24, n * 24, n * 24 + 24);
      const half = bends.subarray((n + 1) * 24, (n + 1) * 24 + 12);
      const mixed = bends.subarray((n + 1) * 24 + 12, (n + 2) * 24);
      for (const step of map.steps) {
        step.derive(point, margins, 0, half);
        step.derive(point, margins, 0, mixed);
        if (step.bend) {
          PAIRS.forEach(([a, b], pair) => {
            for (let i = 0; i < 4; i++) probe[i] = columns[a * 4 + i]! + (a === b ? 0 : columns[b * 4 + i]!);
            step.bend!(point, probe);
            for (let i = 0; i < 4; i++) {
              if (a === b) straight[a * 4 + i] = probe[i]!;
              else probe[i]! -= straight[a * 4 + i]! + straight[b * 4 + i]!;
              bends[(n + 1) * 24 + pair * 4 + i]! += probe[i]!;
            }
          });
        }
        step.derive(point, margins, 0, columns);
        step.run(point, margins, 0);
      }
      const factor = 4 ** (orbit.logScale[n]! - orbit.logScale[n + 1]!);
      for (let i = 0; i < 24; i++) bends[(n + 1) * 24 + i]! *= factor;
    }
  }

  private writeLevels(orbit: Orbit): void {
    const count = orbit.last + 1;
    if (count * LEVEL_FLOATS > this.levels.length) this.levels = new Float32Array(count * LEVEL_FLOATS * 2);
    this.levelCount = count;
    for (let n = 0; n < count; n++) {
      const at = n * LEVEL_FLOATS;
      for (let i = 0; i < 4; i++) this.levels[at + i] = orbit.z[n * 4 + i]!;
      for (let i = 0; i < 8; i++) this.levels[at + 4 + i] = n < orbit.last ? fit(orbit.margins[n * 8 + i]!) : 0;
    }
  }

  private collectTraps(orbit: Orbit): void {
    const { last, trap, logGrowth } = orbit;
    if (this.traps.length < (last + 1) * 4) this.traps = new Float64Array((last + 64) * 8);
    this.traps.fill(1e10, 0, 4);
    for (let n = 0; n < last; n++) {
      for (let i = 0; i < 4; i++) {
        this.traps[(n + 1) * 4 + i] = Math.min(this.traps[n * 4 + i]!, trap[n * 4 + i]! - TRAP_FADE * logGrowth[n]!);
      }
    }
  }

  /**
   * The offset q, in units of 2^from, becomes an offset from point `to` of the
   * orbit, in units of 2^scale. After a run of separate iterations, the jump
   * starts from their result instead.
   *
   * If it isn't the last one, `next` is the jump that follows it, after the
   * iteration it leads to and `more` right behind that.
   */
  private writeJump(
    orbit: Orbit,
    map: FractalMap,
    slot: number,
    to: number,
    after: Run | null,
    from: number,
    next = 0,
    more = 0,
  ): void {
    const { jumps, jumpWords } = this;
    const at = slot * JUMP_FLOATS;
    const scale = orbit.logScale[to]! + from;
    const J = orbit.derivative;
    jumps.fill(0, at, at + JUMP_FLOATS);

    if (!after) {
      for (let i = 0; i < 12; i++) jumps[at + i] = J[to * 12 + i]!;
      if (!map.conformal) for (let i = 0; i < 24; i++) jumps[at + 44 + i] = fit(this.bends[to * 24 + i]! * 2 ** scale);
      jumps[at + 32] = 0;
      jumps[at + 33] = fit(2 ** (orbit.logGrowth[to]! - orbit.logScale[to]!));
    } else {
      // stretch(to) * inverse(stretch(start)): a turn times a factor, so its transpose inverts it.
      const start = after.last + 1;
      const H = orbit.stretch;
      const { inverse } = this;
      let square = 0;
      for (let i = 0; i < 4; i++) square += H[start * 12 + i]! ** 2;
      for (let c = 0; c < 3; c++) for (let i = 0; i < 3; i++) inverse[c * 4 + i] = H[start * 12 + i * 4 + c]! / square;
      const before = orbit.logScale[after.first]! + from;
      const factor = 2 ** (orbit.logStretch[to]! - orbit.logStretch[start]! + before - scale);
      for (let c = 0; c < 3; c++) {
        for (let i = 0; i < 3; i++) {
          let sum = 0;
          for (let k = 0; k < 3; k++) sum += H[to * 12 + k * 4 + i]! * inverse[c * 4 + k]!;
          jumps[at + 12 + c * 4 + i] = fit(sum * factor);
        }
      }
      if (map.follow !== 0) {
        // What the "+ position" of the skipped iterations adds.
        const back = 2 ** (orbit.logScale[start]! - orbit.logScale[to]! + orbit.logStretch[to]! - orbit.logStretch[start]!);
        for (let c = 0; c < 3; c++) {
          for (let i = 0; i < 3; i++) {
            let sum = 0;
            for (let k = 0; k < 3; k++) {
              let turned = 0;
              for (let j = 0; j < 3; j++) turned += inverse[j * 4 + k]! * J[start * 12 + c * 4 + j]!;
              sum += H[to * 12 + k * 4 + i]! * turned;
            }
            jumps[at + c * 4 + i] = fit(J[to * 12 + c * 4 + i]! - sum * back);
          }
        }
      }
      const product = orbit.logProduct[to]! - orbit.logProduct[start]!;
      jumps[at + 32] = fit(2 ** (product + before - scale));
      const seeds = 1 - 2 ** (product + orbit.logGrowth[start]! - orbit.logGrowth[to]!);
      jumps[at + 33] = fit(Math.max(seeds, 0) * 2 ** (orbit.logGrowth[to]! - orbit.logScale[to]!));
    }

    if (to < orbit.last) {
      const shrink = 2 ** -scale;
      for (let i = 0; i < 8; i++) jumps[at + 24 + i] = fit(orbit.margins[to * 8 + i]! * shrink);
    }
    jumps[at + 34] = fit(2 ** scale);
    jumps[at + 35] = fit(2 ** -orbit.logScale[to]!);
    jumpWords[at + 36] = to;
    jumpWords[at + 37] = next;
    this.jumpExponents[at + 38] = Math.max(scale, -1e9);
    jumpWords[at + 39] = more;
    for (let i = 0; i < 4; i++) jumps[at + 40 + i] = this.traps[to * 4 + i]! - TRAP_FADE * (from + TRAP_AGE);
  }
}
