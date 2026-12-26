import type { Vec3 } from '../camera/math';
import type { FractalId, NumberId, ParamValues } from './schema';

export interface FractalInfo {
  readonly id: FractalId;
  readonly label: string;
  /** Controls holding the rotation applied on every iteration, if it has one. */
  readonly rotation?: readonly [NumberId, NumberId, NumberId];
  /** Radius of a sphere around the origin that contains the whole shape. */
  readonly bound: (p: ParamValues) => number;
  /** Where the camera starts, in multiples of the bound. It looks at the origin. */
  readonly start: Vec3;
}

const MARGIN = 1.03;

export const FRACTALS: Readonly<Record<FractalId, FractalInfo>> = {
  mandelbulb: {
    id: 'mandelbulb',
    label: 'Mandelbulb',
    rotation: ['bulbRotX', 'bulbRotY', 'bulbRotZ'],
    // |z|^n - |c| > |z| holds beyond this radius, so every orbit outside escapes.
    bound: (p) =>
      MARGIN *
      Math.max(
        2 ** (1 / (p.bulbPower - 1)),
        p.bulbJulia * Math.hypot(p.bulbJuliaX, p.bulbJuliaY, p.bulbJuliaZ),
      ),
    start: [1.25, 0.75, 1.75],
  },
  mandelbox: {
    id: 'mandelbox',
    label: 'Mandelbox',
    rotation: ['boxRotX', 'boxRotY', 'boxRotZ'],
    bound: (p) => {
      // Half-width of the set: 2(s + 1) / (s - 1) for positive scales, 2 for negative ones.
      const s = Math.max(p.boxScale, 1.1);
      const half = p.boxScale >= 0 ? (2 * (s + 1)) / (s - 1) : 2;
      return MARGIN * Math.sqrt(3) * p.boxFoldLimit * half;
    },
    start: [0.75, 0.55, 1.35],
  },
  menger: {
    id: 'menger',
    label: 'Menger sponge',
    rotation: ['mengerRotX', 'mengerRotY', 'mengerRotZ'],
    bound: (p) => MARGIN * Math.hypot(p.mengerOffsetX, p.mengerOffsetY, p.mengerOffsetZ),
    start: [0.95, 0.7, 1.4],
  },
  julia: {
    id: 'julia',
    label: 'Quaternion Julia',
    bound: (p) => MARGIN * 0.5 * (1 + Math.sqrt(1 + 4 * Math.hypot(p.juliaX, p.juliaY, p.juliaZ, p.juliaW))),
    start: [0.9, 0.6, 1.3],
  },
  sierpinski: {
    id: 'sierpinski',
    label: 'Sierpinski',
    rotation: ['sierRotX', 'sierRotY', 'sierRotZ'],
    bound: (p) => MARGIN * Math.sqrt(3) * p.sierOffset,
    start: [1.3, 0.55, 1.2],
  },
};

export const FRACTAL_IDS = Object.keys(FRACTALS) as FractalId[];

export const isFractalId = (id: unknown): id is FractalId => typeof id === 'string' && Object.hasOwn(FRACTALS, id);
