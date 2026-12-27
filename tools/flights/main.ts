import { scale } from '../../src/camera/math';
import { packFocus } from '../../src/showcase/flights';
import { KNOT_VALUES } from '../../src/showcase/track';
import { aimAlong } from './gaze';
import { clearance, onPath, pathSeconds, plan, type Path } from './plan';
import { SHOWPIECES, type Showpiece } from './scenes';
import { findFocus, randomizer, richness, Shape } from './shape';

/**
 * Most separate iterations per sample, on average, that a view along the way may
 * need. On planes of symmetry it can be 20, and the picture gets coarse.
 */
const MOST_STOPS = 6;

/** Closest a flight may come to the surface, relative to its distance from the focus. */
const LEAST = 0.04;

interface Recorded {
  readonly focus: readonly number[];
  readonly knots: readonly number[];
}

const digits = (x: number, n: number): number => Number(x.toFixed(n)) + 0;

function record(piece: Showpiece, shape: Shape, path: Path): Recorded {
  const facing = aimAlong(shape, path, piece.style.open);
  const knots = path.logs.map((log, i) => [
    digits(log, 4),
    ...path.directions[i]!.map((x) => digits(x, 5)),
    ...facing[i]!.map((x) => digits(x, 5)),
  ]);
  return { focus: packFocus(path.focus), knots: (piece.style.rising ? knots.reverse() : knots).flat() };
}

/** One control point per line, so that changes can be read. */
function toText(flights: Readonly<Record<string, Recorded>>): string {
  const entries = Object.entries(flights).map(([key, { focus, knots }]) => {
    const rows: string[] = [];
    for (let i = 0; i < knots.length; i += KNOT_VALUES) {
      rows.push(`      ${knots.slice(i, i + KNOT_VALUES).join(', ')}`);
    }
    return `  ${JSON.stringify(key)}: {\n    "focus": [${focus.join(', ')}],\n    "knots": [\n${rows.join(',\n')}\n    ]\n  }`;
  });
  return `{\n${entries.join(',\n')}\n}\n`;
}

/**
 * Plans the flights again for the chosen focus points, all of them or just the
 * ones named, and returns the new contents of the file.
 */
export function regenerate(keys: readonly string[], file: string): string {
  const old = JSON.parse(file) as Record<string, Recorded>;
  const flights: Record<string, Recorded> = {};
  for (const piece of SHOWPIECES) {
    const { key, focus, style, scene } = piece;
    const before = old[key];
    if (keys.length > 0 && !keys.includes(key)) {
      if (before) flights[key] = before;
      continue;
    }
    const shape = new Shape(scene);
    const path = focus && plan(shape, focus, style, randomizer(1));
    if (!path) throw new Error(`No way around the focus of ${key}. Run a search for another one.`);
    const { least, at } = clearance(shape, path);
    const stops = worstStops(shape, path);
    if (stops > MOST_STOPS) throw new Error(`${key} passes through views that take too long to draw.`);
    if (least < LEAST) throw new Error(`${key} comes too close to the surface after ${at.toFixed(1)} s.`);
    flights[key] = record(piece, shape, path);
    console.log(`${key}: cost ${path.cost.toFixed(2)}, closest ${least.toFixed(2)} after ${at.toFixed(0)} s`);
  }
  return toText(flights);
}

/** The most costly view along the way. */
function worstStops(shape: Shape, path: Path): number {
  let most = 0;
  shape.aim(path.focus);
  for (let t = 0; t < pathSeconds(path); t += 3) {
    const { log, direction } = onPath(path, t);
    most = Math.max(most, shape.at(t).stops(direction, log));
  }
  return most;
}

/** Looks for focus points with a good view all the way down, and prints the best. */
export function search(key: string, seed: number, seconds = 40): void {
  const piece = SHOWPIECES.find((s) => s.key === key);
  if (!piece) throw new Error(`There is no scene called ${key}.`);
  const { style, scene } = piece;
  const shape = new Shape(scene);
  const random = randomizer(seed);
  const depth = Math.max(2, -Math.min(...style.profile.map(([, y]) => y)));
  const found: { focus: Path['focus']; interest: number; cost: number; least: number }[] = [];
  const start = performance.now();
  while (performance.now() - start < seconds * 1000) {
    const focus = findFocus(shape.at(60), random, depth, style.open);
    const path = focus && plan(shape, focus, style, random);
    if (!path) continue;
    const { least } = clearance(shape, path);
    if (least < LEAST || worstStops(shape, path) > MOST_STOPS) continue;
    let interest = 0;
    let views = 0;
    for (let t = 6; t < pathSeconds(path) - 8; t += 6) {
      const { log, direction } = onPath(path, t);
      interest += richness(shape.at(t), direction, log, scale(direction, -1));
      views++;
    }
    found.push({ focus: path.focus, interest: interest / views, cost: path.cost, least });
  }
  found.sort((a, b) => b.interest - 0.12 * b.cost - (a.interest - 0.12 * a.cost));
  for (const f of found.slice(0, 6)) {
    console.log(`[${packFocus(f.focus).join(', ')}]  interest ${f.interest.toFixed(2)}, cost ${f.cost.toFixed(2)}, closest ${f.least.toFixed(2)}`);
  }
}
