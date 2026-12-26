import type { Vec3 } from '../camera/math';
import type { FractalMap } from './maps';

/** An offset this many bits below an iteration's margins changes none of its numbers. */
const UNMOVED_BITS = 56;

/**
 * The path of one point, usually the camera, through the iterations, with
 * everything the shader needs to work out nearby points as offsets from it.
 *
 * Lengths in the fractal's own space can be far below what a double can hold,
 * so they are kept as base-2 logarithms.
 */
export class Orbit {
  /** Index of the last stored point. Iteration n goes from point n to n + 1. */
  last = 0;
  escaped = false;
  /** Base-2 logarithm of the distance to the surface. -Infinity when inside. */
  logDistance = 0;
  /** Direction away from the surface, or zero when there is none. */
  normal: Vec3 = [0, 0, 0];
  /** Where the orbit starts, rounded to double precision. */
  position: Vec3 = [0, 0, 0];

  // Per point: 4 numbers, `margins`, 12, 12, 1, 1, 1, 1, 1 and 4.
  z = new Float64Array(0);
  /** Signed distances to the folds of the iteration that starts here. */
  margins = new Float64Array(0);
  /** Derivative by the starting point, as columns, divided by 2^logScale. */
  derivative = new Float64Array(0);
  logScale = new Float64Array(0);
  /** The same without the "+ position" of each iteration, which stays a pure stretch and turn. */
  stretch = new Float64Array(0);
  logStretch = new Float64Array(0);
  /** log2 of the growth of lengths used by the distance estimate, and of its product over the iterations. */
  logGrowth = new Float64Array(0);
  logProduct = new Float64Array(0);
  /** log2 of the radius around the start within which the iteration from here is linear. */
  logReach = new Float64Array(0);
  /** The same with every fold counted, and the least of all iterations up to here. */
  logFree = new Float64Array(0);
  /** Trap reading of the iteration from here. */
  trap = new Float64Array(0);
  /** Fold planes in the fractal's space: normal and log2 distance. Only for mirrored maps. */
  planes = new Float64Array(0);

  private capacity = 0;
  private readonly here = new Float64Array(4);
  private readonly reference = new Float64Array(4);
  private readonly offset = new Float64Array(4);
  private readonly slope = new Float64Array(4);
  private readonly spare = new Float64Array(16);

  private grow(points: number): void {
    if (points <= this.capacity) return;
    this.capacity = Math.max(64, points * 2);
    const resized = (old: Float64Array<ArrayBuffer>, stride: number): Float64Array<ArrayBuffer> => {
      const next = new Float64Array(this.capacity * stride);
      next.set(old);
      return next;
    };
    this.z = resized(this.z, 4);
    this.margins = resized(this.margins, 8);
    this.derivative = resized(this.derivative, 12);
    this.logScale = resized(this.logScale, 1);
    this.stretch = resized(this.stretch, 12);
    this.logStretch = resized(this.logStretch, 1);
    this.logGrowth = resized(this.logGrowth, 1);
    this.logProduct = resized(this.logProduct, 1);
    this.logReach = resized(this.logReach, 1);
    this.logFree = resized(this.logFree, 1);
    this.trap = resized(this.trap, 4);
    this.planes = resized(this.planes, 32);
  }

  /** Follows a point given in plain coordinates. */
  trace(map: FractalMap, position: Vec3, deepest: number): void {
    this.follow(map, position, null, [0, 0, 0], 0, deepest);
  }

  /**
   * Follows the point at `base` plus offset * 2^exponent. The offset may be
   * far too small to show up in the coordinates. `deepest` is the log2 distance
   * below which the point counts as touching the surface.
   */
  traceNear(map: FractalMap, base: Orbit, offset: Vec3, exponent: number, deepest: number): void {
    const unit = 2 ** exponent;
    const p = base.position;
    this.follow(
      map,
      [p[0] + offset[0] * unit, p[1] + offset[1] * unit, p[2] + offset[2] * unit],
      base,
      offset,
      exponent,
      deepest,
    );
  }

  private follow(
    map: FractalMap,
    position: Vec3,
    base: Orbit | null,
    offset: Vec3,
    exponent: number,
    deepest: number,
  ): void {
    this.position = position;
    this.grow(64);
    const { here, reference, offset: d, spare } = this;
    const { steps, axes, constant, follow, trapAfter, trapCenter } = map;
    const most = Math.min(map.cap, 400 + 8 * Math.max(0, -deepest));
    const unit = 2 ** exponent;
    let n = 0;

    // Starting point and derivative.
    for (let i = 0; i < 4; i++) {
      const axis = axes[i]!;
      here[i] = axis < 0 ? map.fourth : position[axis as 0 | 1 | 2];
      for (let c = 0; c < 3; c++) this.derivative[c * 4 + i] = this.stretch[c * 4 + i] = Number(axis === c);
      d[i] = axis < 0 ? 0 : offset[axis as 0 | 1 | 2] * unit;
    }
    this.logScale[0] = this.logStretch[0] = this.logGrowth[0] = this.logProduct[0] = 0;

    // An offset too small to register in a double leaves the first iterations exactly as they were.
    const size = Math.log2(Math.max(Math.hypot(...offset), 1e-300)) + exponent;
    if (base) {
      while (n < base.last && base.logFree[n]! - size > UNMOVED_BITS) n++;
    }
    if (base && n > 0) {
      this.grow(n + 2);
      this.copy(base, n + 1);
      const factor = 2 ** (base.logScale[n]! + exponent);
      for (let i = 0; i < 4; i++) {
        const J = base.derivative;
        const at = n * 12 + i;
        d[i] = (J[at]! * offset[0] + J[at + 4]! * offset[1] + J[at + 8]! * offset[2]) * factor;
        here[i] = base.z[n * 4 + i]! + d[i]!;
      }
    }

    let near = base !== null;
    this.escaped = false;
    for (; ; n++) {
      this.grow(n + 2);
      this.z.set(here, n * 4);
      const r2 = here[0]! ** 2 + here[1]! ** 2 + here[2]! ** 2 + here[3]! ** 2;
      if (r2 > map.bail2) {
        this.escaped = true;
        break;
      }
      if (n >= most || this.logGrowth[n]! > -deepest) break;

      if (near && base) {
        for (let i = 0; i < 4; i++) reference[i] = base.z[n * 4 + i]!;
        const gone = d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2 + d[3]! ** 2;
        // Once the offset is a good part of the point itself, plain arithmetic is as good.
        if (n >= base.last || gone > 1e-6 * r2) near = false;
      }

      this.derivative.copyWithin((n + 1) * 12, n * 12, n * 12 + 12);
      this.stretch.copyWithin((n + 1) * 12, n * 12, n * 12 + 12);
      const J = this.derivative.subarray((n + 1) * 12, (n + 2) * 12);
      const H = this.stretch.subarray((n + 1) * 12, (n + 2) * 12);
      const separate = map.conformal && follow !== 0;

      let growth = 1;
      let reach = map.plain * Math.sqrt(r2);
      let free = reach;
      let at = n * 8;
      for (let k = 0; k < steps.length; k++) {
        if (k === trapAfter) this.readTrap(n, trapCenter);
        const step = steps[k]!;
        if (near && base) step.shift(reference, d, base.margins, at, this.margins, at);
        else {
          spare.set(here);
          step.run(spare, this.margins, at);
        }
        const straight = step.reach(here, this.margins, at) / growth;
        free = Math.min(free, straight);
        if (map.mirrored && step.margins === 1) this.recordPlane(n, at - n * 8, step as unknown as { normal: Vec3 }, J);
        else reach = Math.min(reach, straight);
        step.derive(here, this.margins, at, J);
        if (separate) step.derive(here, this.margins, at, H);
        growth *= step.growth(here, this.margins, at);
        if (near) {
          step.run(reference, spare, 4);
          for (let i = 0; i < 4; i++) here[i] = reference[i]! + d[i]!;
        } else {
          for (let i = 0; i < 4; i++) here[i] = spare[i]!;
        }
        at += step.margins;
      }

      const scale = this.logScale[n]! + this.norm(n, map.conformal);
      this.logReach[n] = Math.log2(reach) - scale;
      this.logFree[n] = Math.min(Math.log2(free) - scale, n > 0 ? this.logFree[n - 1]! : Infinity);

      if (follow !== 0 || constant[0] !== 0 || constant[1] !== 0 || constant[2] !== 0) {
        const small = 2 ** -this.logScale[n]!;
        for (let i = 0; i < 3; i++) {
          const axis = axes[i] as 0 | 1 | 2;
          here[i]! += constant[i as 0 | 1 | 2] + follow * position[axis];
          d[i]! += follow * offset[axis] * unit;
          J[axis * 4 + i]! += follow * small;
        }
      }
      if (near && base) for (let i = 0; i < 4; i++) here[i] = base.z[(n + 1) * 4 + i]! + d[i]!;
      if (trapAfter === steps.length) this.readTrap(n, trapCenter);

      const stretch = Math.log2(Math.max(growth, 1e-300));
      this.logProduct[n + 1] = this.logProduct[n]! + stretch;
      this.logScale[n + 1] = this.logScale[n]! + normalizeColumns(J);
      // Multiplying up the growth of each iteration drifts from the truth for maps that
      // stretch unevenly, and would let the camera and the rays run into the surface.
      this.logGrowth[n + 1] = map.conformal
        ? this.logGrowth[n]! + Math.log2(Math.max(growth + follow * 2 ** -this.logGrowth[n]!, 1e-300))
        : this.logScale[n + 1]! + this.norm(n + 1, false);
      if (separate) this.logStretch[n + 1] = this.logStretch[n]! + normalizeColumns(H);
      else {
        H.set(J);
        this.logStretch[n + 1] = this.logScale[n + 1]!;
      }
    }
    this.last = n;
    this.measure(map);
    if (map.mirrored) this.dropRepeats(map);
  }

  private copy(base: Orbit, points: number): void {
    const take = (to: Float64Array, from: Float64Array, stride: number): void =>
      to.set(from.subarray(0, points * stride));
    take(this.z, base.z, 4);
    take(this.margins, base.margins, 8);
    take(this.derivative, base.derivative, 12);
    take(this.logScale, base.logScale, 1);
    take(this.stretch, base.stretch, 12);
    take(this.logStretch, base.logStretch, 1);
    take(this.logGrowth, base.logGrowth, 1);
    take(this.logProduct, base.logProduct, 1);
    take(this.logReach, base.logReach, 1);
    take(this.logFree, base.logFree, 1);
    take(this.trap, base.trap, 4);
    take(this.planes, base.planes, 32);
  }

  private readTrap(n: number, center: Vec3): void {
    const { here, trap } = this;
    for (let i = 0; i < 3; i++) trap[n * 4 + i] = Math.abs(here[i]! - center[i as 0 | 1 | 2]);
    trap[n * 4 + 3] = here[0]! ** 2 + here[1]! ** 2 + here[2]! ** 2 + here[3]! ** 2;
  }

  /** log2 of the most the normalized derivative at point n can stretch a vector. */
  norm(n: number, conformal: boolean): number {
    const J = this.derivative;
    const at = n * 12;
    const dot = (a: number, b: number): number =>
      J[at + a]! * J[at + b]! + J[at + a + 1]! * J[at + b + 1]! + J[at + a + 2]! * J[at + b + 2]! + J[at + a + 3]! * J[at + b + 3]!;
    const [xx, yy, zz] = [dot(0, 0), dot(4, 4), dot(8, 8)];
    const mean = (xx + yy + zz) / 3;
    if (conformal) return 0.5 * Math.log2(Math.max(mean, 1e-300));
    // The largest eigenvalue of the symmetric matrix of dot products, in closed form.
    const [xy, xz, yz] = [dot(0, 4), dot(0, 8), dot(4, 8)];
    const [a, b, c] = [xx - mean, yy - mean, zz - mean];
    const p = Math.sqrt((a * a + b * b + c * c + 2 * (xy * xy + xz * xz + yz * yz)) / 6);
    const det = a * (b * c - yz * yz) - xy * (xy * c - yz * xz) + xz * (xy * yz - b * xz);
    const turn = p > 0 ? Math.acos(Math.min(Math.max(det / (2 * p ** 3), -1), 1)) / 3 : 0;
    return 0.5 * Math.log2(Math.max(mean + 2 * p * Math.cos(turn), 1e-300));
  }

  /** Stores a fold plane as the starting point sees it. */
  private recordPlane(n: number, index: number, mirror: { normal: Vec3 }, J: Float64Array): void {
    const [x, y, z] = mirror.normal;
    const a = J[0]! * x + J[1]! * y + J[2]! * z;
    const b = J[4]! * x + J[5]! * y + J[6]! * z;
    const c = J[8]! * x + J[9]! * y + J[10]! * z;
    const len = Math.hypot(a, b, c);
    const at = n * 32 + index * 4;
    this.planes[at] = a / len;
    this.planes[at + 1] = b / len;
    this.planes[at + 2] = c / len;
    const margin = Math.abs(this.margins[n * 8 + index]!);
    this.planes[at + 3] = Math.log2(Math.max(margin, 1e-300)) - this.logScale[n]! - Math.log2(len);
  }

  /**
   * Self-similar shapes fold along the same plane again at every scale. Folding
   * once is enough, so an iteration only counts as bent by planes that the next
   * one doesn't repeat.
   */
  private dropRepeats(map: FractalMap): void {
    const { planes, last } = this;
    for (let n = 0; n < last; n++) {
      // Below this, rounding hides where the plane really is; the repeat knows better.
      const blur = -46 - this.logScale[n]!;
      for (let i = 0; i < map.margins; i++) {
        const a = n * 32 + i * 4;
        const distance = planes[a + 3]!;
        let repeated = false;
        for (let k = 0; k < map.margins && !repeated && n + 1 < last; k++) {
          const b = (n + 1) * 32 + k * 4;
          const along = planes[a]! * planes[b]! + planes[a + 1]! * planes[b + 1]! + planes[a + 2]! * planes[b + 2]!;
          if (Math.abs(along) < 1 - 1e-12) continue;
          const other = planes[b + 3]!;
          const larger = Math.max(distance, other);
          const gap = larger + Math.log2(1 - 2 ** -Math.abs(distance - other));
          repeated = gap < Math.max(blur, larger - 20);
        }
        if (!repeated) this.logReach[n] = Math.min(this.logReach[n]!, distance);
      }
    }
  }

  /** Distance and direction to the surface, from where the orbit ended. */
  private measure(map: FractalMap): void {
    const { last, here, slope } = this;
    const estimate = this.escaped || Number.isFinite(map.cap) ? map.estimate(here) : 0;
    this.logDistance = estimate > 0 ? Math.log2(estimate) - this.logGrowth[last]! : -Infinity;
    map.slope(here, slope);
    const J = this.derivative;
    const pull = [0, 4, 8].map((c) => {
      const at = last * 12 + c;
      return J[at]! * slope[0]! + J[at + 1]! * slope[1]! + J[at + 2]! * slope[2]! + J[at + 3]! * slope[3]!;
    });
    const len = Math.hypot(...pull);
    this.normal = len > 1e-300 ? [pull[0]! / len, pull[1]! / len, pull[2]! / len] : [0, 0, 0];
  }
}

/** Divides the columns by a power of two that brings the longest to between 1 and 2. Returns its exponent. */
function normalizeColumns(J: Float64Array): number {
  let longest = 0;
  for (let c = 0; c < 12; c += 4) {
    longest = Math.max(longest, J[c]! ** 2 + J[c + 1]! ** 2 + J[c + 2]! ** 2 + J[c + 3]! ** 2);
  }
  if (!(longest > 0) || !Number.isFinite(longest)) return 0;
  const exponent = Math.floor(0.5 * Math.log2(longest));
  const factor = 2 ** -exponent;
  for (let i = 0; i < 12; i++) J[i]! *= factor;
  return exponent;
}
