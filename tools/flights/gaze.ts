import { add, axisAngle, clamp, cross, dot, length, multiply, normalize, normalizeQuat, rotate, scale, sub, type Quat, type Vec3 } from '../../src/camera/math';
import { KNOT_SECONDS } from '../../src/showcase/track';
import { far, near, onPath, pathSeconds, smooth, type Path } from './plan';
import { roughly, type Shape } from './shape';

const DT = 0.05;

/** Seconds the camera takes to follow what it looks at. */
const LAG = 0.7;

/** Orientation with the given line of sight and the up direction nearest to `up`. */
function facing(gaze: Vec3, up: Vec3): Quat {
  const back = scale(gaze, -1);
  const right = normalize(cross(up, back), [1, 0, 0]);
  const top = cross(back, right);
  const m = [right, top, back] as const;
  // Shepperd's method, by way of whichever component is largest.
  const w = 1 + m[0][0] + m[1][1] + m[2][2];
  const x = 1 + m[0][0] - m[1][1] - m[2][2];
  const y = 1 - m[0][0] + m[1][1] - m[2][2];
  const z = 1 - m[0][0] - m[1][1] + m[2][2];
  const yz = m[1][2] - m[2][1];
  const zx = m[2][0] - m[0][2];
  const xy = m[0][1] - m[1][0];
  const most = Math.max(w, x, y, z);
  if (most === w) return normalizeQuat([yz, zx, xy, w]);
  if (most === x) return normalizeQuat([x, m[1][0] + m[0][1], m[2][0] + m[0][2], yz]);
  if (most === y) return normalizeQuat([m[1][0] + m[0][1], y, m[2][1] + m[1][2], zx]);
  return normalizeQuat([m[2][0] + m[0][2], m[2][1] + m[1][2], z, xy]);
}

const slerp = (a: Quat, b: Quat, t: number): Quat => {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  const c = Math.min(1, s * (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  const angle = Math.acos(c);
  const [p, q] = angle < 1e-4 ? [1 - t, t] : [Math.sin((1 - t) * angle) / Math.sin(angle), Math.sin(t * angle) / Math.sin(angle)];
  return normalizeQuat([0, 1, 2, 3].map((i) => p * a[i]! + s * q * b[i]!) as unknown as Quat);
};

/**
 * Turns the camera along the path: at the whole shape while far away, at the
 * focus while close, a little ahead of itself, and leaning into the turns.
 * Returns one orientation per control point.
 */
export function aimAlong(shape: Shape, path: Path, open = false, lead = 0.7, bank = 0.5): Quat[] {
  const seconds = pathSeconds(path);
  const steps = Math.round(seconds / DT);
  const focus = roughly(path.focus);
  const wanted: Quat[] = [];
  let up: Vec3 = rotate(shape.facing, [0, 1, 0]);
  let before = rotate(shape.facing, [0, 0, -1]);
  const size = (log: number): number => smooth(near(shape), far(shape), log);
  for (let i = 0; i <= steps; i++) {
    const t = i * DT;
    const { log, direction } = onPath(path, t);
    const r = 2 ** log;
    const soon = onPath(path, Math.min(t + 0.25, seconds));
    const past = onPath(path, Math.max(t - 0.25, 0));
    // All lengths in units of the distance from the focus.
    const velocity = scale(sub(scale(soon.direction, 2 ** (soon.log - log)), scale(past.direction, 2 ** (past.log - log))), 2);
    const sideways = sub(velocity, scale(direction, dot(velocity, direction)));
    const target = add(scale(focus, -size(log) / r), scale(sideways, lead * (1 - 0.6 * size(log))));
    const gaze = normalize(sub(target, direction));
    // Carry the up direction along, and let the horizon settle where there is one.
    up = normalize(sub(up, scale(gaze, dot(up, gaze))), up);
    const level: Vec3 = sub([0, 1, 0], scale(gaze, gaze[1]));
    const pull = DT * 0.35 * (0.12 + size(log)) * length(level) ** 2;
    up = normalize(add(up, scale(normalize(level, up), pull)), up);
    const turn = scale(cross(before, gaze), 1 / DT);
    before = gaze;
    const lean = clamp(-bank * dot(turn, up), -0.35, 0.35) * (1 - 0.7 * size(log));
    wanted.push(multiply(axisAngle(gaze, lean), facing(gaze, up)));
  }
  // Start and end exactly as the scene does, then smooth in both directions so nothing lags behind.
  for (let i = 0; i <= steps; i++) {
    const t = i * DT;
    const own = smooth(0, 9, t) * (open ? 1 : smooth(0, 10, seconds - t));
    wanted[i] = slerp(shape.facing, wanted[i]!, own);
  }
  const k = 1 - Math.exp(-DT / LAG);
  for (let round = 0; round < 2; round++) {
    for (let i = 1; i <= steps; i++) wanted[i] = slerp(wanted[i - 1]!, wanted[i]!, k);
    for (let i = steps - 1; i >= 0; i--) wanted[i] = slerp(wanted[i + 1]!, wanted[i]!, k);
  }
  const knots: Quat[] = [];
  let last: Quat = shape.facing;
  const count = path.logs.length;
  for (let i = 0; i < count; i++) {
    const ends = i < 3 ? 0 : i >= count - 3 ? steps : Math.round(((i - 1) * KNOT_SECONDS) / DT);
    let q = ends === 0 || (ends === steps && !open) ? shape.facing : wanted[ends]!;
    // Of the two quaternions for the same rotation, take the one next to its neighbor.
    if (q[0] * last[0] + q[1] * last[1] + q[2] * last[2] + q[3] * last[3] < 0) q = [-q[0], -q[1], -q[2], -q[3]];
    knots.push(q);
    last = q;
  }
  return knots;
}
