import { normalize, normalizeQuat, scale, type Quat, type Vec3 } from '../camera/math';
import type { Offset } from '../deep/location';
import type { Pose } from '../params/store';

/**
 * A recorded flight. The camera's place is given as a direction and distance
 * from a focus: the point that the flight dives towards. The distance is kept
 * as a logarithm, so the same curve runs smoothly through every scale.
 */
export interface Track {
  /** Position of the focus: a point, then ever smaller steps on from there. */
  readonly focus: readonly Offset[];
  /** Control points of a uniform cubic B-spline, KNOT_VALUES numbers each. */
  readonly knots: readonly number[];
}

/** Seconds between control points. */
export const KNOT_SECONDS = 1.5;
/** log2 of the distance from the focus, direction from it (3), orientation (4). */
export const KNOT_VALUES = 8;

export interface TrackPoint {
  /** The whole way to the camera, as deep/location.ts takes it. */
  readonly links: readonly Offset[];
  /** The last of these: the offset from the focus. */
  readonly offset: Offset;
  readonly orientation: Quat;
}

export const trackSeconds = (track: Track): number => (track.knots.length / KNOT_VALUES - 3) * KNOT_SECONDS;

/** The curve is smooth up to its second derivative, so neither speed nor acceleration ever jumps. */
export function sampleTrack(track: Track, seconds: number): TrackPoint {
  const spans = track.knots.length / KNOT_VALUES - 3;
  const at = Math.min(Math.max(seconds / KNOT_SECONDS, 0), spans);
  const span = Math.min(Math.floor(at), spans - 1);
  const weights = splineWeights(at - span);
  const value = (k: number): number => {
    let sum = 0;
    for (let i = 0; i < 4; i++) sum += weights[i]! * track.knots[(span + i) * KNOT_VALUES + k]!;
    return sum;
  };
  const log = value(0);
  const exponent = Math.floor(log);
  const direction = normalize([value(1), value(2), value(3)]);
  const offset: Offset = { vector: scale(direction, 2 ** (log - exponent)), exponent };
  return {
    links: [...track.focus, offset],
    offset,
    orientation: normalizeQuat([value(4), value(5), value(6), value(7)]),
  };
}

/** The same place, the way scenes have it. */
export function poseOf({ links, orientation }: TrackPoint): Pose {
  const [first, ...beyond] = links;
  return { position: scale(first!.vector, 2 ** first!.exponent), beyond, orientation };
}

/** Shares of four neighboring control points, at 0 to 1 between the middle two. */
export function splineWeights(x: number): readonly [number, number, number, number] {
  const y = 1 - x;
  return [
    (y * y * y) / 6,
    (3 * x * x * x - 6 * x * x + 4) / 6,
    (3 * y * y * y - 6 * y * y + 4) / 6,
    (x * x * x) / 6,
  ];
}

/** How far it is from one offset to another, in units of 2^exponent. */
export function between(from: Offset, to: Offset, exponent: number): Vec3 {
  const a = 2 ** (from.exponent - exponent);
  const b = 2 ** (to.exponent - exponent);
  return [
    to.vector[0] * b - from.vector[0] * a,
    to.vector[1] * b - from.vector[1] * a,
    to.vector[2] * b - from.vector[2] * a,
  ];
}
