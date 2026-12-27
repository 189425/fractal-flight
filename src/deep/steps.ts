/**
 * The building blocks of every iteration, in double precision. The shader has
 * its own copy of each (shaders/fractals); this one follows the camera.
 *
 * Each step can run on a point, and on a tiny offset from a point: `shift`
 * computes step(z + d) - step(z) without ever subtracting two nearly equal
 * numbers, so an offset of 1e-40 keeps all its digits. That is what makes deep
 * zoom possible. Folds do it with their margins: signed distances to the fold
 * planes, which are carried along rather than worked out from z again.
 *
 * Far down, the rounding of every single operation is part of where a point
 * is. So that a place is the same in every browser, z and d may only depend on
 * +, -, *, / and Math.sqrt, which all of them round alike, unlike Math.sin,
 * Math.hypot and the like.
 */

import { circle } from '../camera/math';

/** Points and offsets have four parts; three-dimensional fractals leave the last at 0. */
export type Vec4Buffer = Float64Array;
/** Derivative with respect to the camera position: three columns of four. */
export type Columns = Float64Array;

/** Largest offset, relative to the point, for which a ball fold counts as linear. */
const LINEAR = 5e-5;
/** The same for steps that provide `bend`, whose jumps follow the curve. */
const GENTLE = 5e-3;

export interface Step {
  /** How many margins the step keeps. */
  readonly margins: number;
  /** z becomes step(z). Writes the margins of z. */
  run(z: Vec4Buffer, m: Float64Array, at: number): void;
  /** d becomes step(z + d) - step(z). Reads the margins of z, writes those of z + d. */
  shift(z: Vec4Buffer, d: Vec4Buffer, m: Float64Array, at: number, out: Float64Array, outAt: number): void;
  /** Applies the step's derivative at z to the columns of J. */
  derive(z: Vec4Buffer, m: Float64Array, at: number, J: Columns): void;
  /** Factor by which the step stretches lengths near z, as the distance estimate counts it. */
  growth(z: Vec4Buffer, m: Float64Array, at: number): number;
  /** Radius around z within which the step is linear, or close to its second-order approximation if it has `bend`. */
  reach(z: Vec4Buffer, m: Float64Array, at: number): number;
  /** For smooth steps that aren't linear: the second-order part of step(z + d). d becomes that part. */
  bend?(z: Vec4Buffer, d: Vec4Buffer): void;
}

const dot3 = (a: ArrayLike<number>, i: number, x: number, y: number, z: number): number =>
  a[i]! * x + a[i + 1]! * y + a[i + 2]! * z;

/** clamp(v + d) - clamp(v), given how far v is inside the lower and upper limits. */
function clampShift(d: number, lower: number, upper: number): number {
  if (lower < 0) return Math.min(Math.max(d + lower, 0), lower + upper);
  if (upper < 0) return Math.max(Math.min(d - upper, 0), -(lower + upper));
  return Math.min(Math.max(d, -lower), upper);
}

/** Reflects everything behind a plane through the origin to its front. */
export class Mirror implements Step {
  readonly margins = 1;
  readonly normal: readonly [number, number, number];

  constructor(x: number, y: number, z: number, private readonly offset = 0) {
    const len = Math.sqrt(x * x + y * y + z * z);
    this.normal = [x / len, y / len, z / len];
  }

  run(z: Vec4Buffer, m: Float64Array, at: number): void {
    const [x, y, w] = this.normal;
    const v = dot3(z, 0, x, y, w) - this.offset;
    m[at] = v;
    if (v < 0) this.push(z, 0, -2 * v);
  }

  shift(_z: Vec4Buffer, d: Vec4Buffer, m: Float64Array, at: number, out: Float64Array, outAt: number): void {
    const [x, y, w] = this.normal;
    const v = m[at]!;
    const dv = dot3(d, 0, x, y, w);
    out[outAt] = v + dv;
    const behind = v >= 0 ? Math.min(v + dv, 0) : Math.min(dv, -v);
    this.push(d, 0, -2 * behind);
  }

  derive(_z: Vec4Buffer, m: Float64Array, at: number, J: Columns): void {
    if (m[at]! >= 0) return;
    const [x, y, w] = this.normal;
    for (let c = 0; c < 12; c += 4) this.push(J, c, -2 * dot3(J, c, x, y, w));
  }

  growth(): number {
    return 1;
  }

  reach(_z: Vec4Buffer, m: Float64Array, at: number): number {
    return Math.abs(m[at]!);
  }

  private push(a: Float64Array, i: number, by: number): void {
    a[i]! += by * this.normal[0];
    a[i + 1]! += by * this.normal[1];
    a[i + 2]! += by * this.normal[2];
  }
}

/** Folds each axis back at +limit and -limit. */
export class BoxFold implements Step {
  readonly margins = 6;

  constructor(private readonly limit: number) {}

  run(z: Vec4Buffer, m: Float64Array, at: number): void {
    const f = this.limit;
    for (let i = 0; i < 3; i++) {
      const v = z[i]!;
      m[at + i] = v + f;
      m[at + 3 + i] = f - v;
      z[i] = 2 * Math.min(Math.max(v, -f), f) - v;
    }
  }

  shift(_z: Vec4Buffer, d: Vec4Buffer, m: Float64Array, at: number, out: Float64Array, outAt: number): void {
    for (let i = 0; i < 3; i++) {
      const v = d[i]!;
      const lower = m[at + i]!;
      const upper = m[at + 3 + i]!;
      out[outAt + i] = lower + v;
      out[outAt + 3 + i] = upper - v;
      d[i] = 2 * clampShift(v, lower, upper) - v;
    }
  }

  derive(_z: Vec4Buffer, m: Float64Array, at: number, J: Columns): void {
    for (let i = 0; i < 3; i++) {
      if (m[at + i]! >= 0 && m[at + 3 + i]! >= 0) continue;
      for (let c = 0; c < 12; c += 4) J[c + i] = -J[c + i]!;
    }
  }

  growth(): number {
    return 1;
  }

  reach(_z: Vec4Buffer, m: Float64Array, at: number): number {
    let least = Infinity;
    for (let i = 0; i < 6; i++) least = Math.min(least, Math.abs(m[at + i]!));
    return least;
  }
}

/** Turns a ball inside out: magnified inside the inner radius, inverted up to the outer one. */
export class BallFold implements Step {
  readonly margins = 2;
  private readonly inner: number;
  private readonly outer: number;

  constructor(private readonly min2: number, private readonly fixed2: number) {
    this.inner = min2;
    this.outer = Math.max(fixed2, min2);
  }

  private clamped(r2: number): number {
    return Math.min(Math.max(r2, this.inner), this.outer);
  }

  run(z: Vec4Buffer, m: Float64Array, at: number): void {
    const r2 = dot3(z, 0, z[0]!, z[1]!, z[2]!);
    m[at] = r2 - this.min2;
    m[at + 1] = this.outer - r2;
    const k = this.fixed2 / this.clamped(r2);
    for (let i = 0; i < 3; i++) z[i]! *= k;
  }

  shift(z: Vec4Buffer, d: Vec4Buffer, m: Float64Array, at: number, out: Float64Array, outAt: number): void {
    const r2 = dot3(z, 0, z[0]!, z[1]!, z[2]!);
    const change = 2 * dot3(z, 0, d[0]!, d[1]!, d[2]!) + dot3(d, 0, d[0]!, d[1]!, d[2]!);
    out[outAt] = m[at]! + change;
    out[outAt + 1] = m[at + 1]! - change;
    const c0 = this.clamped(r2);
    const dc = clampShift(change, m[at]!, m[at + 1]!);
    const k1 = this.fixed2 / (c0 + dc);
    const dk = (-(this.fixed2 / c0) * dc) / (c0 + dc);
    for (let i = 0; i < 3; i++) d[i] = d[i]! * k1 + z[i]! * dk;
  }

  derive(z: Vec4Buffer, m: Float64Array, at: number, J: Columns): void {
    const r2 = dot3(z, 0, z[0]!, z[1]!, z[2]!);
    const k = this.fixed2 / this.clamped(r2);
    const inverted = m[at]! > 0 && m[at + 1]! > 0;
    for (let c = 0; c < 12; c += 4) {
      const along = inverted ? (2 * dot3(J, c, z[0]!, z[1]!, z[2]!)) / r2 : 0;
      for (let i = 0; i < 3; i++) J[c + i] = k * (J[c + i]! - along * z[i]!);
    }
  }

  growth(z: Vec4Buffer): number {
    return this.fixed2 / this.clamped(dot3(z, 0, z[0]!, z[1]!, z[2]!));
  }

  reach(z: Vec4Buffer, m: Float64Array, at: number): number {
    const r = Math.sqrt(dot3(z, 0, z[0]!, z[1]!, z[2]!));
    const inner = Math.abs(m[at]!) / (r + Math.sqrt(this.inner));
    const outer = Math.abs(m[at + 1]!) / (r + Math.sqrt(this.outer));
    const curved = m[at]! > 0 && m[at + 1]! > 0 ? LINEAR * r : Infinity;
    return Math.min(inner, outer, curved);
  }
}

/** Rotates by a matrix given as three columns. */
export class Rotate implements Step {
  readonly margins = 0;

  constructor(private readonly columns: readonly (readonly number[])[]) {}

  run(z: Vec4Buffer): void {
    this.apply(z, 0);
  }

  shift(_z: Vec4Buffer, d: Vec4Buffer): void {
    this.apply(d, 0);
  }

  derive(_z: Vec4Buffer, _m: Float64Array, _at: number, J: Columns): void {
    for (let c = 0; c < 12; c += 4) this.apply(J, c);
  }

  growth(): number {
    return 1;
  }

  reach(): number {
    return Infinity;
  }

  private apply(a: Float64Array, i: number): void {
    const [p, q, r] = this.columns;
    const x = a[i]!;
    const y = a[i + 1]!;
    const z = a[i + 2]!;
    for (let k = 0; k < 3; k++) a[i + k] = p![k]! * x + q![k]! * y + r![k]! * z;
  }
}

/** z becomes z * factor - shift. */
export class Scale implements Step {
  readonly margins = 0;

  constructor(private readonly factor: number, private readonly offset: readonly number[] = [0, 0, 0]) {}

  run(z: Vec4Buffer): void {
    for (let i = 0; i < 3; i++) z[i] = z[i]! * this.factor - this.offset[i]!;
  }

  shift(_z: Vec4Buffer, d: Vec4Buffer): void {
    for (let i = 0; i < 3; i++) d[i]! *= this.factor;
  }

  derive(_z: Vec4Buffer, _m: Float64Array, _at: number, J: Columns): void {
    for (let i = 0; i < 12; i++) J[i]! *= this.factor;
  }

  growth(): number {
    return Math.abs(this.factor);
  }

  reach(): number {
    return Infinity;
  }
}

/** Squares a quaternion and adds a constant. */
export class QuaternionSquare implements Step {
  readonly margins = 0;

  constructor(private readonly c: readonly number[]) {}

  run(z: Vec4Buffer): void {
    const [a, b, c, d] = [z[0]!, z[1]!, z[2]!, z[3]!];
    z[0] = a * a - b * b - c * c - d * d + this.c[0]!;
    z[1] = 2 * a * b + this.c[1]!;
    z[2] = 2 * a * c + this.c[2]!;
    z[3] = 2 * a * d + this.c[3]!;
  }

  shift(z: Vec4Buffer, d: Vec4Buffer): void {
    const a = z[0]!;
    const e = d[0]!;
    let real = 2 * a * e + e * e;
    for (let i = 1; i < 4; i++) {
      real -= (2 * z[i]! + d[i]!) * d[i]!;
      d[i] = 2 * ((a + e) * d[i]! + e * z[i]!);
    }
    d[0] = real;
  }

  derive(z: Vec4Buffer, _m: Float64Array, _at: number, J: Columns): void {
    for (let c = 0; c < 12; c += 4) {
      const e = J[c]!;
      let real = z[0]! * e;
      for (let i = 1; i < 4; i++) {
        real -= z[i]! * J[c + i]!;
        J[c + i] = 2 * (z[0]! * J[c + i]! + e * z[i]!);
      }
      J[c] = 2 * real;
    }
  }

  growth(z: Vec4Buffer): number {
    return 2 * Math.hypot(z[0]!, z[1]!, z[2]!, z[3]!);
  }

  reach(z: Vec4Buffer): number {
    return GENTLE * Math.hypot(z[0]!, z[1]!, z[2]!, z[3]!);
  }

  bend(_z: Vec4Buffer, d: Vec4Buffer): void {
    const [a, b, c, e] = [d[0]!, d[1]!, d[2]!, d[3]!];
    d[0] = a * a - b * b - c * c - e * e;
    d[1] = 2 * a * b;
    d[2] = 2 * a * c;
    d[3] = 2 * a * e;
  }
}

/** A point of the complex plane, and how far a second one is from it. */
interface Pair {
  re: number;
  im: number;
  dRe: number;
  dIm: number;
}

/** a becomes a * b, and its difference that of the products. */
function times(a: Pair, b: Pair): void {
  const { re, im, dRe, dIm } = a;
  const [re1, im1] = [b.re + b.dRe, b.im + b.dIm];
  a.dRe = dRe * re1 - dIm * im1 + (re * b.dRe - im * b.dIm);
  a.dIm = dRe * im1 + dIm * re1 + (re * b.dIm + im * b.dRe);
  a.re = re * b.re - im * b.im;
  a.im = re * b.im + im * b.re;
}

/** p to a whole power. Overwrites p. */
function whole(p: Pair, power: number): Pair {
  const out: Pair = { re: 1, im: 0, dRe: 0, dIm: 0 };
  for (let n = power; ; ) {
    if (n % 2 === 1) times(out, p);
    n = Math.floor(n / 2);
    if (n === 0) return out;
    times(p, { ...p });
  }
}

/** Raises a point to a power in spherical coordinates around the z axis: the Mandelbulb's step. */
export class SphericalPower implements Step {
  readonly margins = 0;
  private readonly ahead = new Float64Array(4);
  private readonly back = new Float64Array(4);
  private readonly polarTurn: Pair;
  private readonly azimuthTurn: Pair;
  /** Whole powers are products, so they come out the same everywhere. Others need angles. */
  private readonly isWhole: boolean;

  constructor(
    private readonly power: number,
    private readonly polarPhase: number,
    private readonly azimuthPhase: number,
  ) {
    const turn = (phase: number): Pair => {
      const [re, im] = circle(phase);
      return { re, im, dRe: 0, dIm: 0 };
    };
    this.polarTurn = turn(polarPhase);
    this.azimuthTurn = turn(azimuthPhase);
    this.isWhole = Number.isInteger(power) && power > 0;
  }

  /** The new polar and azimuth directions, the first times the new radius, for z and the difference to z + d. */
  private products(z: Vec4Buffer, d: Vec4Buffer | null): readonly [Pair, Pair] {
    const [x, y, w] = [z[0]!, z[1]!, z[2]!];
    const [dx, dy, dw] = d ? [d[0]!, d[1]!, d[2]!] : [0, 0, 0];
    const [x1, y1] = [x + dx, y + dy];
    const planar = Math.sqrt(x * x + y * y);
    const planar1 = d ? Math.sqrt(x1 * x1 + y1 * y1) : planar;
    const sum = planar + planar1;
    const dPlanar = sum > 0 ? (dx * (x + x1) + dy * (y + y1)) / sum : 0;
    const azimuth: Pair = { re: planar > 0 ? x / planar : 1, im: planar > 0 ? y / planar : 0, dRe: 0, dIm: 0 };
    if (planar1 > 0) {
      azimuth.dRe = planar > 0 ? (dx - azimuth.re * dPlanar) / planar1 : x1 / planar1 - 1;
      azimuth.dIm = planar > 0 ? (dy - azimuth.im * dPlanar) / planar1 : y1 / planar1;
    }
    const polar = whole({ re: w, im: planar, dRe: dw, dIm: dPlanar }, this.power);
    const around = whole(azimuth, this.power);
    times(polar, this.polarTurn);
    times(around, this.azimuthTurn);
    return [polar, around];
  }

  run(z: Vec4Buffer): void {
    if (this.isWhole) {
      const [polar, around] = this.products(z, null);
      z[0] = polar.im * around.re;
      z[1] = polar.im * around.im;
      z[2] = polar.re;
      return;
    }
    const planar = Math.hypot(z[0]!, z[1]!);
    const r = Math.hypot(planar, z[2]!);
    if (r === 0) return;
    const theta = Math.atan2(planar, z[2]!) * this.power + this.polarPhase;
    const phi = Math.atan2(z[1]!, z[0]!) * this.power + this.azimuthPhase;
    const rn = r ** this.power;
    z[0] = rn * Math.sin(theta) * Math.cos(phi);
    z[1] = rn * Math.sin(theta) * Math.sin(phi);
    z[2] = rn * Math.cos(theta);
  }

  shift(z: Vec4Buffer, d: Vec4Buffer): void {
    if (this.isWhole) {
      const [polar, around] = this.products(z, d);
      d[0] = polar.dIm * (around.re + around.dRe) + polar.im * around.dRe;
      d[1] = polar.dIm * (around.im + around.dIm) + polar.im * around.dIm;
      d[2] = polar.dRe;
      return;
    }
    const [x, y, w] = [z[0]!, z[1]!, z[2]!];
    const [dx, dy, dw] = [d[0]!, d[1]!, d[2]!];
    const [x1, y1, w1] = [x + dx, y + dy, w + dw];
    const planar = Math.hypot(x, y);
    const planar1 = Math.hypot(x1, y1);
    const r = Math.hypot(planar, w);
    const r1 = Math.hypot(planar1, w1);
    if (r === 0 || r1 === 0) return;
    const n = this.power;
    const dPlanar = (dx * (x + x1) + dy * (y + y1)) / Math.max(planar + planar1, 1e-300);
    const dr = (dx * (x + x1) + dy * (y + y1) + dw * (w + w1)) / (r + r1);

    const theta = Math.atan2(planar, w) * n + this.polarPhase;
    const phi = Math.atan2(y, x) * n + this.azimuthPhase;
    const dTheta = n * Math.atan2(dPlanar * w - planar * dw, planar * planar1 + w * w1);
    let turn = Math.atan2(x * dy - y * dx, x * x1 + y * y1);
    // atan2 jumps where y changes sign behind the axis. A whole power hides that; any other shows a seam.
    if (!Number.isInteger(n) && y >= 0 !== y1 >= 0 && x * Math.abs(y1) + x1 * Math.abs(y) < 0) {
      turn += y >= 0 ? -2 * Math.PI : 2 * Math.PI;
    }
    const dPhi = n * turn;

    // sin(a + b) - sin(a) and its cosine twin, in the form that keeps small b exact.
    const halfTheta = Math.sin(dTheta / 2);
    const dSinTheta = 2 * Math.cos(theta + dTheta / 2) * halfTheta;
    const dCosTheta = -2 * Math.sin(theta + dTheta / 2) * halfTheta;
    const halfPhi = Math.sin(dPhi / 2);
    const dSinPhi = 2 * Math.cos(phi + dPhi / 2) * halfPhi;
    const dCosPhi = -2 * Math.sin(phi + dPhi / 2) * halfPhi;

    const rn = r ** n;
    const rise = Math.expm1(n * Math.log1p(dr / r));
    const sinTheta = Math.sin(theta);
    const sinTheta1 = sinTheta + dSinTheta;
    const cosPhi1 = Math.cos(phi) + dCosPhi;
    const sinPhi1 = Math.sin(phi) + dSinPhi;
    d[0] = rn * (rise * sinTheta1 * cosPhi1 + dSinTheta * cosPhi1 + sinTheta * dCosPhi);
    d[1] = rn * (rise * sinTheta1 * sinPhi1 + dSinTheta * sinPhi1 + sinTheta * dSinPhi);
    d[2] = rn * (rise * (Math.cos(theta) + dCosTheta) + dCosTheta);
  }

  derive(z: Vec4Buffer, _m: Float64Array, _at: number, J: Columns): void {
    const [x, y, w] = [z[0]!, z[1]!, z[2]!];
    const planar = Math.max(Math.sqrt(x * x + y * y), 1e-300);
    const r = Math.sqrt(planar * planar + w * w);
    const [ct, st] = [w / r, planar / r];
    const [cp, sp] = [x / planar, y / planar];
    // The stretch along the radius times the new directions.
    let [cT, sT, cP, sP] = [0, 0, 0, 0];
    if (this.isWhole) {
      const [polar, around] = this.products(z, null);
      const k = this.power / r;
      [cT, sT, cP, sP] = [polar.re * k, polar.im * k, around.re, around.im];
    } else {
      const k = this.power * r ** (this.power - 1);
      const theta = Math.atan2(planar, w) * this.power + this.polarPhase;
      const phi = Math.atan2(y, x) * this.power + this.azimuthPhase;
      [cT, sT, cP, sP] = [k * Math.cos(theta), k * Math.sin(theta), Math.cos(phi), Math.sin(phi)];
    }
    for (let c = 0; c < 12; c += 4) {
      // Components along the old radial, polar and azimuth directions carry over to the new ones.
      const radial = dot3(J, c, st * cp, st * sp, ct);
      const polar = dot3(J, c, ct * cp, ct * sp, -st);
      const azimuth = (dot3(J, c, -sp, cp, 0) * sT) / st;
      J[c] = radial * sT * cP + polar * cT * cP - azimuth * sP;
      J[c + 1] = radial * sT * sP + polar * cT * sP + azimuth * cP;
      J[c + 2] = radial * cT - polar * sT;
    }
  }

  growth(z: Vec4Buffer): number {
    return this.power * Math.hypot(z[0]!, z[1]!, z[2]!) ** (this.power - 1);
  }

  reach(z: Vec4Buffer): number {
    return ((8 * GENTLE) / Math.max(this.power, 2)) * Math.hypot(z[0]!, z[1]!);
  }

  /** From a step ahead and a step back: what the straight part cancels out of. */
  bend(z: Vec4Buffer, d: Vec4Buffer): void {
    const size = Math.hypot(d[0]!, d[1]!, d[2]!);
    if (size === 0) return;
    const h = (1e-4 * Math.hypot(z[0]!, z[1]!)) / size;
    const { ahead, back } = this;
    for (let i = 0; i < 4; i++) {
      ahead[i] = h * d[i]!;
      back[i] = -h * d[i]!;
    }
    this.shift(z, ahead);
    this.shift(z, back);
    for (let i = 0; i < 4; i++) d[i] = (ahead[i]! + back[i]!) / (2 * h * h);
  }
}
