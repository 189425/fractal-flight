import { add, normalize, rotate, scale, type Quat, type Vec3 } from '../src/camera/math';
import { Location } from '../src/deep/location';
import { fractalMap } from '../src/deep/maps';
import { FRACTAL_IDS, FRACTALS } from '../src/params/fractals';
import { PRESETS } from '../src/params/presets';
import { defaults, type FractalId, type ParamValues } from '../src/params/schema';

/** Every scene that comes with the app, and ways to get around in them. */
export interface Case {
  readonly name: string;
  readonly fractal: FractalId;
  readonly values: ParamValues;
}

export const CASES: readonly Case[] = [
  ...FRACTAL_IDS.map((fractal) => ({ name: fractal as string, fractal, values: defaults() })),
  ...PRESETS.map((p) => ({
    name: p.name,
    fractal: p.scene.fractal,
    values: { ...defaults(), ...p.scene.params } as ParamValues,
  })),
];

export const mapOf = (c: Case) => fractalMap(c.fractal, c.values);
export const boundOf = (c: Case): number => FRACTALS[c.fractal].bound(c.values);

export function arrive(c: Case): Location {
  const at = new Location();
  at.setMap(mapOf(c), boundOf(c));
  at.placeAt(scale(FRACTALS[c.fractal].start, boundOf(c)));
  return at;
}

export function randomizer(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647 - 0.5;
  };
}

/** How far a ray goes until it seems to touch the surface, in units of 2^unit, or null if it leaves. */
export function look(at: Location, ray: Vec3, unit: number, sharpness = 1e-3): number | null {
  let t = 0;
  for (let i = 0; i < 100 && t < 1e3; i++) {
    const gap = 2 ** (at.measure(scale(ray, t), unit) - unit);
    if (gap <= sharpness * t) return t;
    t += 0.9 * gap;
  }
  return null;
}

/** Goes from one thing in sight to the next, each time something small seen close up, until it is 2^-bits away. */
export function dive(at: Location, bits: number): void {
  const random = randomizer();
  let heading = scale(normalize(at.position), -1);
  let misses = 0;
  while (at.logDistance > -bits && misses < 300) {
    const unit = Math.floor(at.logDistance);
    const before = at.logDistance;
    // Mostly onwards, and all around when nothing is there.
    const ray = normalize(add(heading, scale([random(), random(), random()], 0.4 + 0.15 * misses)));
    const t = look(at, ray, unit);
    if (t !== null && at.move(scale(ray, t), unit)) heading = ray;
    misses = at.logDistance < before - 1 ? 0 : misses + 1;
  }
}

/** Something to fly to, near the middle of the view first. */
export function spot(at: Location, orientation: Quat, random: () => number): { ray: Vec3; t: number } | null {
  const unit = Math.floor(at.logDistance);
  for (let k = 0; k < 14; k++) {
    const spread = k === 0 ? 0 : 1 + 0.2 * k;
    const ray = normalize(rotate(orientation, [spread * random(), spread * random(), -1]));
    const t = look(at, ray, unit);
    if (t !== null) return { ray, t };
  }
  return null;
}
