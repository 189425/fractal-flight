import { add, dot, length, lookAt, normalize, radians, rotate, scale, sub, type Quat, type Vec3 } from '../../src/camera/math';
import { JumpTable } from '../../src/deep/jumps';
import { Location, type Offset } from '../../src/deep/location';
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

/** A point that a flight dives towards: a position, then ever smaller steps on from there. */
export type Focus = readonly Offset[];

/** The focus as a plain position, which is all there is to see of it from far away. */
export const roughly = (focus: Focus): Vec3 =>
  focus.reduce<Vec3>((sum, { vector, exponent }) => add(sum, scale(vector, 2 ** exponent)), [0, 0, 0]);

/** How far below the smallest distance asked for the focus is followed, in powers of two. */
const SPARE = 60;

/** A scene's shape as the planner sees it: distances only, at any depth around a focus. */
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
  private focus: Focus = [{ vector: [0, 0, 0], exponent: 0 }];
  private center: Vec3 = [0, 0, 0];
  /** The focus's orbits, one for each version of the shape as they are needed. */
  private anchors: (Orbit | undefined)[] = [];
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

  get map(): FractalMap {
    return this.maps[this.now]!.map;
  }

  at(seconds: number): this {
    this.now = this.moving ? Math.min(Math.max(Math.round(seconds * 10), 0), this.maps.length - 1) : 0;
    return this;
  }

  /** Chooses the point that places are given relative to. */
  aim(focus: Focus): this {
    this.focus = focus;
    this.center = roughly(focus);
    this.anchors = [];
    return this;
  }

  private get anchor(): Orbit {
    return (this.anchors[this.now] ??= this.follow(this.maps[this.now]!.map));
  }

  private follow(map: FractalMap): Orbit {
    const deepest = this.focus[this.focus.length - 1]!.exponent - LEAST_BITS - SPARE;
    let orbit = new Orbit();
    this.focus.forEach(({ vector, exponent }, i) => {
      const before = orbit;
      if (i > 0) orbit = new Orbit();
      if (i > 0) orbit.traceNear(map, before, vector, exponent, deepest);
      else orbit.trace(map, scale(vector, 2 ** exponent), deepest);
    });
    return orbit;
  }

  /**
   * Distance to the surface from the place at offset * 2^log from the focus,
   * in units of 2^log; zero inside.
   */
  distance(offset: Vec3, log: number): number {
    const { map, bound } = this.maps[this.now]!;
    const outside = length(add(this.center, scale(offset, 2 ** log))) - bound;
    if (outside > 0.5 * bound) return outside * 2 ** -log;
    this.evaluations++;
    const exponent = Math.floor(log);
    this.orbit.traceNear(map, this.anchor, scale(offset, 2 ** (log - exponent)), exponent, exponent - SPARE);
    return 2 ** (this.orbit.logDistance - log);
  }

  /** What it costs to draw the surroundings from here: iterations that every sample has to do one by one. */
  stops(offset: Vec3, log: number): number {
    if (this.distance(offset, log) === 0) return 0;
    this.table.build(this.orbit, this.maps[this.now]!.map, Math.floor(this.orbit.logDistance));
    let sum = 0;
    for (let band = 0; band < 10; band++) sum += this.table.stops(band);
    return sum / 10;
  }

  /** Away from the surface, for the last distance taken. */
  get normal(): Vec3 {
    return this.orbit.normal;
  }

  /** First hit along a ray, or null. All lengths are in units of 2^log. */
  hit(from: Vec3, log: number, direction: Vec3, reach: number, precision = 2e-3, steps = 160): number | null {
    let t = 0;
    for (let i = 0; i < steps && t < reach; i++) {
      const d = this.distance(add(from, scale(direction, t)), log);
      if (d < precision * t || d === 0) return t;
      t += d;
    }
    return null;
  }
}

/** Bits that one step of a focus covers. */
const LINK = 40;
/** How far off the surface the focus is, below its last step's exponent. */
const LEAST_BITS = 2;

/** Where a flight could dive to: a point just off the surface. */
export function findFocus(shape: Shape, random: () => number, depth: number, inView = false): Focus | null {
  const { bound } = shape;
  shape.aim([{ vector: [0, 0, 0], exponent: 0 }]);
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
  const t = shape.hit(from, 0, direction, 4 * bound, 1e-3);
  if (t === null || t === 0) return null;
  const goal = Math.log2(bound) - depth - LEAST_BITS;
  const focus: Offset[] = [];
  let link: Offset = { vector: add(from, scale(direction, 0.995 * t)), exponent: 0 };
  const at = new Location();
  at.setMap(shape.at(60).map, bound);
  at.place([link]);
  let heading = direction;
  const wander = 0.2 + 0.7 * random();
  for (let i = 0; i < 600 + 8 * depth; i++) {
    const log = at.logDistance;
    if (log === -Infinity) return null;
    if (log < goal) return [...focus, link];
    if (log < link.exponent - LINK) {
      // As many digits as the next step needs are used up: start another one from here.
      focus.push(link);
      link = { vector: [0, 0, 0], exponent: Math.floor(log) };
    }
    heading = normalize(sub(scale(heading, wander), at.normal));
    const unit = 2 ** (log - link.exponent);
    link = { vector: add(link.vector, scale(heading, (0.45 + 0.3 * random()) * unit)), exponent: link.exponent };
    at.place([...focus, link]);
  }
  return null;
}

/** How much there is to see from here: bends and steps between neighboring rays that the sun reaches. */
export function richness(shape: Shape, from: Vec3, log: number, gaze: Vec3): number {
  const N = 7;
  const [a, b] = tangents(gaze);
  const reach = Math.min(2.5 * shape.bound * 2 ** -log, 1e4);
  const seen: { n: Vec3; log: number }[] = [];
  for (let i = 0; i < N * N; i++) {
    const x = ((i % N) / (N - 1) - 0.5) * 1.05;
    const y = (Math.floor(i / N) / (N - 1) - 0.5) * 1.05;
    const ray = normalize(add(gaze, add(scale(a, x), scale(b, y))));
    const t = shape.hit(from, log, ray, reach, 6e-3, 60);
    seen.push(t === null ? { n: [0, 0, 0], log: 9 } : { n: shape.normal, log: Math.log2(Math.max(t, 1e-9)) });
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
