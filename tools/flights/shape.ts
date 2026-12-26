import { add, dot, length, lookAt, normalize, radians, rotate, scale, sub, type Quat, type Vec3 } from '../../src/camera/math';
import { JumpTable } from '../../src/deep/jumps';
import { fractalMap, type FractalMap } from '../../src/deep/maps';
import { Orbit } from '../../src/deep/orbit';
import { Animator } from '../../src/params/animate';
import { FRACTALS } from '../../src/params/fractals';
import { defaults, type ParamValues } from '../../src/params/schema';
import type { Scene } from '../../src/params/store';

/** Repeatable random numbers from 0 to 1. */
export function randomizer(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), s | 1) + 0x6d2b79f5) >>> 0;
    const x = Math.imul(s ^ (s >>> 7), s | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

export const randomDirection = (random: () => number): Vec3 => {
  const z = 2 * random() - 1;
  const a = 2 * Math.PI * random();
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(a), r * Math.sin(a), z];
};

/** Any two directions at right angles to n and to each other. */
export function tangents(n: Vec3): readonly [Vec3, Vec3] {
  const [x, y, z] = n;
  const s = z >= 0 ? 1 : -1;
  const a = -1 / (s + z);
  const b = x * y * a;
  return [
    [1 + s * x * x * a, s * b, -s * x],
    [b, s + y * y * a, -y],
  ];
}

/** A scene's shape as the planner sees it: distances only, at double precision. */
export class Shape {
  readonly bound: number;
  readonly start: Vec3;
  readonly facing: Quat;
  /** The shape changes while the flight runs. */
  readonly moving: boolean;
  readonly values: ParamValues;
  /** Towards the sun. */
  readonly light: Vec3;
  private readonly maps: { readonly map: FractalMap; readonly bound: number }[] = [];
  private readonly orbit = new Orbit();
  private readonly table = new JumpTable();
  private now = 0;
  evaluations = 0;

  constructor(readonly scene: Scene) {
    this.values = { ...defaults(), ...scene.params } as ParamValues;
    const info = FRACTALS[scene.fractal];
    const azimuth = radians(this.values.lightAzimuth);
    const elevation = radians(this.values.lightElevation);
    this.light = [
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      Math.cos(azimuth) * Math.cos(elevation),
    ];
    const oscillations = scene.oscillations ?? [];
    this.moving = oscillations.length > 0;
    // Ten versions a second are close enough together to stand for all.
    const animator = new Animator();
    for (let i = 0; i <= (this.moving ? 1300 : 0); i++) {
      const values = animator.apply(this.values, oscillations, i === 0 ? 0 : 0.1);
      this.maps.push({ map: fractalMap(scene.fractal, values), bound: info.bound(values) });
    }
    this.bound = Math.max(...this.maps.map((m) => m.bound));
    this.start = scene.pose?.position ?? scale(info.start, info.bound(this.values));
    this.facing = scene.pose?.orientation ?? lookAt(this.start, [0, 0, 0]);
  }

  at(seconds: number): this {
    this.now = this.moving ? Math.min(Math.max(Math.round(seconds * 10), 0), this.maps.length - 1) : 0;
    return this;
  }

  /** Distance to the surface; zero inside. */
  distance(p: Vec3): number {
    const { map, bound } = this.maps[this.now]!;
    const outside = length(p) - bound;
    if (outside > 0.5 * bound) return outside;
    this.evaluations++;
    this.orbit.trace(map, p, -90);
    return 2 ** this.orbit.logDistance;
  }

  /** What it costs to draw the surroundings from here: iterations that every sample has to do one by one. */
  stops(p: Vec3): number {
    if (this.distance(p) === 0) return 0;
    this.table.build(this.orbit, this.maps[this.now]!.map, Math.floor(this.orbit.logDistance));
    let sum = 0;
    for (let band = 0; band < 10; band++) sum += this.table.stops(band);
    return sum / 10;
  }

  /** Away from the surface, for the last distance taken. */
  get normal(): Vec3 {
    return this.orbit.normal;
  }

  /** First hit along a ray, or null. */
  hit(from: Vec3, direction: Vec3, reach: number, precision = 2e-3, steps = 160): number | null {
    let t = 0;
    for (let i = 0; i < steps && t < reach; i++) {
      const d = this.distance(add(from, scale(direction, t)));
      if (d < precision * t || d === 0) return t;
      t += d;
    }
    return null;
  }
}

/** Where a flight could dive to: a point just off the surface. */
export function findFocus(shape: Shape, random: () => number, depth: number, inView = false): Vec3 | null {
  const { bound } = shape;
  let from: Vec3;
  let direction: Vec3;
  if (inView) {
    from = shape.start;
    const across = 0.9 * (random() - 0.5);
    direction = normalize(rotate(shape.facing, [across, 0.9 * (random() - 0.5), -1]));
  } else {
    from = scale(randomDirection(random), 1.6 * bound);
    const to = scale(randomDirection(random), 0.75 * bound * Math.cbrt(random()));
    direction = normalize(sub(to, from));
  }
  const t = shape.hit(from, direction, 4 * bound, 1e-3);
  if (t === null || t === 0) return null;
  let p = add(from, scale(direction, 0.995 * t));
  let heading = direction;
  const wander = 0.2 + 0.7 * random();
  for (let i = 0; i < 600; i++) {
    const d = shape.distance(p);
    if (d === 0) return null;
    if (d < 2 ** (-depth - 2) * bound) return p;
    heading = normalize(sub(scale(heading, wander), shape.normal));
    p = add(p, scale(heading, (0.45 + 0.3 * random()) * d));
  }
  return null;
}

/** How much there is to see from here: bends and steps between neighboring rays that the sun reaches. */
export function richness(shape: Shape, from: Vec3, gaze: Vec3): number {
  const N = 7;
  const [a, b] = tangents(gaze);
  const reach = 2.5 * shape.bound;
  const seen: { n: Vec3; log: number }[] = [];
  for (let i = 0; i < N * N; i++) {
    const x = ((i % N) / (N - 1) - 0.5) * 1.05;
    const y = (Math.floor(i / N) / (N - 1) - 0.5) * 1.05;
    const ray = normalize(add(gaze, add(scale(a, x), scale(b, y))));
    const t = shape.hit(from, ray, reach, 6e-3, 60);
    seen.push(t === null ? { n: [0, 0, 0], log: 9 } : { n: shape.normal, log: Math.log2(Math.max(t, 1e-30)) });
  }
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < N * N; i++) {
    for (const j of [i % N < N - 1 ? i + 1 : -1, i + N]) {
      const p = seen[i]!;
      const q = seen[j];
      if (!q) continue;
      pairs++;
      if (p.log === 9 && q.log === 9) continue;
      sum += 0.5 * (1 - dot(p.n, q.n)) + Math.min(Math.abs(p.log - q.log) * 0.25, 0.5);
    }
  }
  const lit = seen.reduce((total, s) => total + Math.max(dot(s.n, shape.light), 0), 0) / seen.length;
  return (sum / pairs) * (0.5 + 1.2 * lit);
}
