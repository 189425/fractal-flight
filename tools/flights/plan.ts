import { add, clamp, cross, dot, length, normalize, scale, sub, type Vec3 } from '../../src/camera/math';
import { KNOT_SECONDS, splineWeights } from '../../src/showcase/track';
import { roughly, tangents, type Focus, type Shape } from './shape';

/** Height profile of a flight: seconds, then log2 of the distance from the focus in bounds. */
export type Profile = readonly (readonly [number, number])[];

export interface Style {
  readonly profile: Profile;
  /** Degrees per second around the focus, when far out and when close in. */
  readonly sweep: readonly [number, number];
  /** Comes to rest wherever it is by then, not where it started. */
  readonly open?: boolean;
  /** Flown backwards: from the depths out to the viewpoint. */
  readonly rising?: boolean;
}

export interface Path {
  readonly focus: Focus;
  /** One per control point. */
  readonly logs: number[];
  readonly directions: Vec3[];
  readonly cost: number;
}

const DEGREE = Math.PI / 180;
/** Closer than this to the surface, in distances from the focus, is out of bounds. */
const TIGHT = 0.05;

const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** The profile at any time, with all corners rounded off. */
export function profileAt(profile: Profile, seconds: number): number {
  const linear = (t: number): number => {
    if (t <= profile[0]![0]) return profile[0]![1];
    for (let i = 1; i < profile.length; i++) {
      const [t1, y1] = profile[i]!;
      const [t0, y0] = profile[i - 1]!;
      if (t <= t1) return y0 + ((y1 - y0) * (t - t0)) / (t1 - t0);
    }
    return profile[profile.length - 1]![1];
  };
  const end = profile[profile.length - 1]![0];
  const width = Math.min(5, seconds, end - seconds);
  let sum = 0;
  let weights = 0;
  for (let k = -8; k <= 8; k++) {
    const w = (1 - (k / 8.5) ** 2) ** 2;
    weights += w;
    sum += w * linear(seconds + (k / 8) * width);
  }
  return sum / weights;
}

/** Turns u by the arc v, and v along with it. */
function travel(u: Vec3, v: Vec3): readonly [Vec3, Vec3] {
  const angle = length(v);
  if (angle < 1e-9) return [u, v];
  const h = scale(v, 1 / angle);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [normalize(add(scale(u, c), scale(h, s))), scale(sub(scale(h, c), scale(u, s)), angle)];
}

interface State {
  readonly u: Vec3;
  readonly v: Vec3;
  readonly cost: number;
  readonly from: State | null;
}

/** log2 of the distance from the focus at which the whole shape, not the focus, is what there is to see. */
const near = (shape: Shape): number => Math.log2(0.3 * shape.bound);
const far = (shape: Shape): number => Math.log2(1.2 * shape.bound);

/**
 * How freely the camera hangs there, relative to its distance from the focus,
 * how clearly it sees the focus, and how much it looks at sides in the dark.
 */
function openness(shape: Shape, log: number, u: Vec3): readonly [number, number, number] {
  const free = shape.distance(u, log);
  if (free < TIGHT) return [free, 0, 1];
  const near = log < far(shape) ? dot(shape.normal, shape.light) : 1;
  const dark = Math.max(smooth(0.15, -0.6, near), smooth(0.1, -0.7, dot(u, shape.light)));
  let view = free;
  if (log < far(shape)) {
    for (let k = 1; k <= 7 && view > 0.004; k++) {
      view = Math.min(view, shape.distance(u, log - 0.5 * k));
    }
  }
  return [free, view, dark];
}

function hardship(shape: Shape, log: number, [free, view, dark]: readonly [number, number, number]): number {
  const close = 1 - smooth(near(shape), far(shape), log);
  return (
    Math.min((0.16 / free) ** 2, 9) +
    0.8 * dark +
    close * Math.min((0.05 / Math.max(view, 1e-3)) ** 2, 12) +
    // A low angle over the surface shows depth; hanging straight above it does not.
    close * 1.5 * Math.max(0, free - 0.55) ** 2
  );
}

/** Whether the way between two control points stays clear of the surface. */
function clear(shape: Shape, stage: number, log0: number, u0: Vec3, log1: number, u1: Vec3): boolean {
  const parts = 1 + Math.ceil(Math.abs(log1 - log0) / 0.5);
  for (let k = 1; k < parts; k++) {
    const x = k / parts;
    const u = normalize(add(scale(u0, 1 - x), scale(u1, x)));
    if (shape.at((stage + x) * KNOT_SECONDS).distance(u, log0 + (log1 - log0) * x) < TIGHT) return false;
  }
  return true;
}

const TURNS = [-42, -20, 0, 20, 42].map((d) => d * DEGREE);
const PACES = [0.7, 1, 1.4];

/** Searches for the smoothest open path around the focus that starts and ends at the shape's viewpoint. */
export function plan(shape: Shape, focus: Focus, style: Style, random: () => number, width = 60): Path | null {
  const { profile, sweep } = style;
  shape.aim(focus);
  const seconds = profile[profile.length - 1]![0];
  const spans = Math.round(seconds / KNOT_SECONDS);
  const home = sub(shape.start, roughly(focus));
  const homeLog = Math.log2(length(home));
  const homeward = normalize(home);
  const size = Math.log2(shape.bound);
  const ends = (i: number): boolean => i === 0 || (i === profile.length - 1 && !style.open);
  const outline = profile.map(([t, y], i) => [t, ends(i) ? homeLog : y + size] as const);
  const logAt = (stage: number): number => profileAt(outline, clamp(stage * KNOT_SECONDS, 0, seconds));

  // Nothing is further from the surface than from a point on it. If this is, the focus has lost its place.
  if (shape.at(seconds / 2).distance(homeward, Math.min(...outline.map(([, y]) => y))) > 4) return null;

  const paceAt = (stage: number): number => {
    const t = stage * KNOT_SECONDS;
    const mix = smooth(-3, 0.5, logAt(stage) - size);
    // The flight starts from rest and comes to rest.
    const ease = smooth(0, 9, t) * smooth(0, 9, seconds - t);
    return DEGREE * KNOT_SECONDS * (sweep[1] + (sweep[0] - sweep[1]) * mix) * Math.max(ease, 0.02);
  };
  // How far the camera can still turn from each stage to the end.
  const reach = new Array<number>(spans + 1).fill(0);
  for (let i = spans - 1; i >= 0; i--) reach[i] = reach[i + 1]! + paceAt(i);

  const [a, b] = tangents(homeward);
  let beam: State[] = [];
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * 2 * Math.PI;
    const v = scale(add(scale(a, Math.cos(angle)), scale(b, Math.sin(angle))), paceAt(0));
    beam.push({ u: homeward, v, cost: 0, from: null });
  }
  for (let i = 0; i < spans; i++) {
    const log = logAt(i + 1);
    const pace = paceAt(i + 1);
    // Cheap things first: of all the ways to turn, few are worth checking against the shape.
    const cells = new Map<string, State[]>();
    for (const state of beam) {
      const speed = length(state.v);
      const ahead = normalize(state.v);
      const aside = cross(state.u, ahead);
      for (const turn of TURNS) {
        const heading = add(scale(ahead, Math.cos(turn)), scale(aside, Math.sin(turn)));
        for (const step of PACES) {
          const next = clamp(step * speed, 0.3 * pace, 1.7 * pace);
          const [u, v] = travel(state.u, scale(heading, next));
          let cost = state.cost + 0.35 * (turn / (30 * DEGREE)) ** 2 + 0.5 * (next / pace - 1) ** 2;
          if (!style.open) {
            const left = Math.acos(clamp(dot(u, homeward), -1, 1));
            cost += 30 * Math.max(0, left - 0.65 * reach[i + 1]!) ** 2;
          }
          // Views from straight above or below the shape make the horizon spin.
          cost += 0.5 * smooth(near(shape), far(shape), log) * smooth(0.75, 0.97, Math.abs(u[1]));
          const cell = u.map((x) => Math.round(x * 9)).join() + v.map((x) => Math.round((x / next) * 1.2)).join();
          const rivals = cells.get(cell);
          const child = { u, v, cost, from: state };
          if (rivals) rivals.push(child);
          else cells.set(cell, [child]);
        }
      }
    }
    shape.at((i + 1) * KNOT_SECONDS);
    const fit: State[] = [];
    for (const rivals of cells.values()) {
      rivals.sort((p, q) => p.cost - q.cost);
      for (const child of rivals.slice(0, 3)) {
        const seen = openness(shape, log, child.u);
        if (seen[0] < TIGHT) continue;
        fit.push({ ...child, cost: child.cost + hardship(shape, log, seen) });
        break;
      }
    }
    fit.sort((p, q) => p.cost - q.cost);
    beam = [];
    for (const child of fit) {
      if (clear(shape, i, logAt(i), child.from!.u, log, child.u)) beam.push(child);
      if (beam.length === width) break;
    }
    if (beam.length === 0) return null;
  }
  const best = beam.reduce((p, q) => {
    const miss = (s: State): number => s.cost + (style.open ? 0 : 40) * Math.acos(clamp(dot(s.u, homeward), -1, 1)) ** 2;
    return miss(q) < miss(p) ? q : p;
  });
  const directions: Vec3[] = [];
  for (let s: State | null = best; s; s = s.from) directions.unshift(s.u);

  const last = spans;
  const end = style.open ? directions[last]! : homeward;
  // Spread what is missing at the end over the last part of the flight.
  const miss = sub(end, directions[last]!);
  for (let i = 0; i <= last; i++) {
    directions[i] = normalize(add(directions[i]!, scale(miss, smooth(last - 14, last, i))));
  }
  const endLog = logAt(last);
  const logs = directions.map((_, i) => logAt(i));
  // Three equal control points at each end hold the curve there, at rest.
  const path = {
    focus,
    logs: [homeLog, homeLog, homeLog, ...logs.slice(2, last - 1), endLog, endLog, endLog],
    directions: [homeward, homeward, homeward, ...directions.slice(2, last - 1), end, end, end],
    cost: best.cost / spans,
  };
  polish(shape, path, random);
  return path;
}

/** Works on the finished curve: moves single control points wherever that gives it more room or evens it out. */
function polish(shape: Shape, path: Path, random: () => number): void {
  const { directions, logs } = path;
  const count = directions.length;
  const spans = count - 3;
  const parts = Array.from({ length: spans }, (_, i) =>
    Math.max(3, Math.ceil(Math.abs(logs[i + 2]! - logs[i + 1]!) / 0.45)),
  );
  const crowding = (span: number): number => {
    let sum = 0;
    const n = parts[span]!;
    for (let k = 0; k < n; k++) {
      const t = (span + (k + 0.5) / n) * KNOT_SECONDS;
      const { log, direction } = onPath(path, t);
      const seen = openness(shape.at(t), log, direction);
      const free = seen[0];
      sum += (hardship(shape, log, seen) + (free < 1.6 * TIGHT ? 40 * (1.6 - free / TIGHT) : 0)) / n;
    }
    return sum;
  };
  const bend = (i: number): number => {
    let sum = 0;
    for (let k = Math.max(i - 3, 0); k <= Math.min(i, count - 4); k++) {
      // Third differences: changes in how fast the camera turns.
      const [p, q, r, s] = [directions[k]!, directions[k + 1]!, directions[k + 2]!, directions[k + 3]!];
      const jolt = sub(sub(s, p), scale(sub(r, q), 3));
      const turn = sub(add(p, r), scale(q, 2));
      sum += dot(jolt, jolt) + 0.3 * dot(turn, turn);
    }
    return 220 * sum;
  };
  const room = parts.map((_, span) => crowding(span));
  for (const size of [0.16, 0.08, 0.05, 0.025]) {
    for (let i = 3; i < count - 3; i++) {
      const spansHere = [i - 3, i - 2, i - 1, i].filter((k) => k >= 0 && k < spans);
      const total = (): number => bend(i) + spansHere.reduce((sum, k) => sum + room[k]!, 0);
      let best = total();
      const [a, b] = tangents(directions[i]!);
      const turn = random() * 2 * Math.PI;
      const even = normalize(
        sub(
          scale(add(directions[i - 1]!, directions[i + 1]!), 4 / 6),
          scale(add(directions[i - 2]!, directions[i + 2]!), 1 / 6),
        ),
      );
      for (let k = 0; k < 5; k++) {
        const old = directions[i]!;
        const kept = spansHere.map((s) => room[s]!);
        const angle = turn + (k * Math.PI) / 2;
        directions[i] =
          k === 4
            ? normalize(add(directions[i]!, even))
            : normalize(add(old, add(scale(a, size * Math.cos(angle)), scale(b, size * Math.sin(angle)))));
        if (bend(i) < best) for (const s of spansHere) room[s] = crowding(s);
        const next = total();
        if (next < best) best = next;
        else {
          directions[i] = old;
          spansHere.forEach((s, j) => (room[s] = kept[j]!));
        }
      }
    }
  }
}

/** Position relative to the focus, as the finished curve has it. */
export function onPath(path: Path, seconds: number): { readonly log: number; readonly direction: Vec3 } {
  const spans = path.logs.length - 3;
  const at = clamp(seconds / KNOT_SECONDS, 0, spans);
  const span = Math.min(Math.floor(at), spans - 1);
  const w = splineWeights(at - span);
  let log = 0;
  let u: Vec3 = [0, 0, 0];
  for (let i = 0; i < 4; i++) {
    log += w[i]! * path.logs[span + i]!;
    u = add(u, scale(path.directions[span + i]!, w[i]!));
  }
  return { log, direction: normalize(u) };
}

export const pathSeconds = (path: Path): number => (path.logs.length - 3) * KNOT_SECONDS;

/** Smallest distance to the surface along the way, relative to that from the focus. */
export function clearance(shape: Shape, path: Path): { readonly least: number; readonly at: number } {
  let least = Infinity;
  let at = 0;
  shape.aim(path.focus);
  for (let t = 0; t <= pathSeconds(path); t += 0.1) {
    const { log, direction } = onPath(path, t);
    const free = shape.at(t).distance(direction, log);
    if (free < least) {
      least = free;
      at = t;
    }
  }
  return { least, at };
}

export { smooth, near, far };
