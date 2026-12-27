import { eulerColumns, type Vec3 } from '../camera/math';
import { FRACTALS } from '../params/fractals';
import type { FractalId, ParamValues } from '../params/schema';
import { BallFold, BoxFold, Mirror, QuaternionSquare, Rotate, Scale, SphericalPower, type Step } from './steps';

/** One fractal at one set of parameters, as the camera's orbit sees it. */
export interface FractalMap {
  readonly steps: readonly Step[];
  /** Margins kept per iteration. */
  readonly margins: number;
  /** Which world axis each part of z starts as; -1 for the fixed fourth part. */
  readonly axes: readonly [number, number, number, number];
  readonly fourth: number;
  /** Added after the steps: a constant, plus the starting point times `follow`. */
  readonly constant: Vec3;
  readonly follow: number;
  /** The step after which the orbit trap is read; steps.length means after the addition. */
  readonly trapAfter: number;
  readonly trapCenter: Vec3;
  /** The orbit has left once |z| squared passes this. */
  readonly bail2: number;
  /** Iterations at most. Infinite detail has no limit. */
  readonly cap: number;
  /** Only folds, turns and scales: angles are kept, so stretches between folds can be undone. */
  readonly conformal: boolean;
  /** Only plane folds, whose repeats at the next iteration are redundant. */
  readonly mirrored: boolean;
  /** The fractal's own rotation is in use. */
  readonly turned: boolean;
  /** An offset larger than this share of |z| can simply be added to it. */
  readonly plain: number;
  /** Distance to the shape that the iteration started from, before dividing by the growth. */
  estimate(z: Float64Array): number;
  /** Direction in which `estimate` grows. */
  slope(z: Float64Array, out: Float64Array): void;
}

const radial = (z: Float64Array, out: Float64Array): void => {
  const r = Math.max(Math.hypot(z[0]!, z[1]!, z[2]!, z[3]!), 1e-300);
  for (let i = 0; i < 4; i++) out[i] = z[i]! / r;
};

const escapeEstimate = (z: Float64Array): number => {
  const r = Math.max(Math.hypot(z[0]!, z[1]!, z[2]!, z[3]!), 1e-300);
  return 0.5 * Math.log(r) * r;
};

const KEPT = { axes: [0, 1, 2, -1], fourth: 0, constant: [0, 0, 0] as Vec3, follow: 0, trapCenter: [0, 0, 0] as Vec3 } as const;

export function fractalMap(fractal: FractalId, v: ParamValues): FractalMap {
  const [rx, ry, rz] = FRACTALS[fractal].rotation ?? [];
  const turn: Step[] = rx && ry && rz && (v[rx] || v[ry] || v[rz]) ? [new Rotate(eulerColumns(v[rx], v[ry], v[rz]))] : [];
  const turned = turn.length > 0;
  const cap = (iterations: number): number => (v.endless ? Infinity : iterations);

  switch (fractal) {
    case 'mandelbulb': {
      const steps = [...turn, new SphericalPower(v.bulbPower, (v.bulbTheta * Math.PI) / 180, (v.bulbPhi * Math.PI) / 180)];
      return {
        ...KEPT,
        turned,
        steps,
        margins: 0,
        axes: [0, 2, 1, -1], // the bulb's pole is z; the world's up is y
        constant: [v.bulbJulia * v.bulbJuliaX, v.bulbJulia * v.bulbJuliaZ, v.bulbJulia * v.bulbJuliaY],
        follow: 1 - v.bulbJulia,
        trapAfter: steps.length,
        bail2: v.bulbBailout ** 2,
        cap: cap(v.bulbIterations),
        conformal: false,
        mirrored: false,
        plain: 0.01,
        estimate: escapeEstimate,
        slope: radial,
      };
    }
    case 'julia': {
      const steps = [new QuaternionSquare([v.juliaX, v.juliaY, v.juliaZ, v.juliaW])];
      return {
        ...KEPT,
        turned,
        steps,
        margins: 0,
        fourth: v.juliaSlice,
        trapAfter: steps.length,
        bail2: v.juliaBailout ** 2,
        cap: cap(v.juliaIterations),
        conformal: false,
        mirrored: false,
        plain: 0.01,
        estimate: escapeEstimate,
        slope: radial,
      };
    }
    case 'mandelbox': {
      // Between -1.1 and 1.1 the map stops expanding and has no usable distance.
      const s = v.boxScale >= 0 ? Math.max(v.boxScale, 1.1) : Math.min(v.boxScale, -1.1);
      const steps = [
        new BoxFold(v.boxFoldLimit),
        new BallFold(v.boxMinRadius ** 2, v.boxFixedRadius ** 2),
        ...turn,
        new Scale(s),
      ];
      return {
        ...KEPT,
        turned,
        steps,
        margins: 8,
        follow: 1,
        trapAfter: 1,
        bail2: v.boxBailout ** 2,
        cap: cap(v.boxIterations),
        conformal: true,
        mirrored: false,
        plain: 0.05,
        estimate: (z) => Math.hypot(z[0]!, z[1]!, z[2]!),
        slope: radial,
      };
    }
    case 'menger': {
      const s = v.mengerScale;
      const corner: Vec3 = [v.mengerOffsetX, v.mengerOffsetY, v.mengerOffsetZ];
      const shift = corner.map((c) => c * (s - 1));
      const folds = [
        ...turn,
        new Mirror(1, 0, 0),
        new Mirror(0, 1, 0),
        new Mirror(0, 0, 1),
        // Sort descending, so one corner stands in for all of them.
        new Mirror(1, -1, 0),
        new Mirror(1, 0, -1),
        new Mirror(0, 1, -1),
      ];
      const outside = (z: Float64Array): number[] => corner.map((c, i) => Math.abs(z[i]!) - c);
      return {
        ...KEPT,
        turned,
        steps: [...folds, new Scale(s, shift), new Mirror(0, 0, 1, -0.5 * shift[2]!)],
        margins: 7,
        trapAfter: folds.length,
        trapCenter: [corner[0] / 2, corner[1] / 2, corner[2] / 2],
        bail2: 1e4,
        cap: cap(v.mengerIterations),
        conformal: true,
        mirrored: true,
        plain: 0.05,
        estimate: (z) => {
          const q = outside(z);
          return Math.hypot(...q.map((x) => Math.max(x, 0))) + Math.min(Math.max(...q), 0);
        },
        slope: (z, out) => {
          const q = outside(z);
          const largest = Math.max(...q);
          for (let i = 0; i < 3; i++) {
            const pull = largest > 0 ? Math.max(q[i]!, 0) : Number(q[i] === largest);
            out[i] = pull * Math.sign(z[i]!);
          }
          out[3] = 0;
        },
      };
    }
    case 'sierpinski': {
      const s = v.sierScale;
      const c = v.sierOffset;
      const shift = [c * (s - 1), c * (s - 1), c * (s - 1)];
      // Mirror in three planes of the tetrahedron towards the corner (1, 1, 1).
      const folds = [...turn, new Mirror(1, 1, 0), new Mirror(1, 0, 1), new Mirror(0, 1, 1)];
      const faces = [[-1, -1, -1], [1, 1, -1], [1, -1, 1], [-1, 1, 1]] as const;
      const height = (z: Float64Array, f: readonly number[]): number => f[0]! * z[0]! + f[1]! * z[1]! + f[2]! * z[2]!;
      return {
        ...KEPT,
        turned,
        steps: [...folds, new Scale(s, shift)],
        margins: 3,
        trapAfter: folds.length,
        bail2: 1e4,
        cap: cap(v.sierIterations),
        conformal: true,
        mirrored: true,
        plain: 0.05,
        estimate: (z) =>
          Math.max(
            (Math.max(...faces.map((f) => height(z, f))) - c) * Math.sqrt(1 / 3),
            Math.hypot(z[0]!, z[1]!, z[2]!) - c * Math.sqrt(3),
          ),
        slope: (z, out) => {
          if (Math.hypot(z[0]!, z[1]!, z[2]!) > 2 * Math.sqrt(3) * c) return radial(z, out);
          const top = faces.reduce((a, b) => (height(z, b) > height(z, a) ? b : a));
          for (let i = 0; i < 3; i++) out[i] = top[i]!;
          out[3] = 0;
        },
      };
    }
  }
}
