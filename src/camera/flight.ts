import {
  add,
  axisAngle,
  clamp,
  conjugate,
  dot,
  length,
  lookAt,
  multiply,
  normalize,
  normalizeQuat,
  rotate,
  scale,
  type Quat,
  type Vec3,
} from './math';
import { Lookahead } from './lookahead';

/**
 * What the camera flies through. Lengths near the surface can be far below what
 * a double holds, so distances are base-2 logarithms and steps come with an exponent.
 */
export interface Surroundings {
  /** log2 of the distance to the surface, or -Infinity inside the shape. */
  readonly logDistance: number;
  /** Direction away from the surface; zero when unknown. */
  readonly normal: Vec3;
  /** Rounded position, good enough for anything but the surface. */
  readonly position: Vec3;
  /** Moves by step * 2^exponent. Returns false, and stays, if that would end inside. */
  move(step: Vec3, exponent: number): boolean;
  /** What logDistance would be at step * 2^exponent from here. */
  measure(step: Vec3, exponent: number): number;
}

export interface FlightInput {
  /** Right, up, forward, each -1 to 1. */
  readonly move: Vec3;
  /** Clockwise, -1 to 1. */
  readonly roll: number;
  readonly boost: boolean;
  /** Turn since the last frame, in radians: right and down are positive. */
  readonly look: readonly [number, number];
}

export interface Limits {
  /** The camera never gets further from the origin than this. */
  readonly maxRadius: number;
  /** log2 of the distance to keep while the shape itself is moving; -Infinity for none. */
  readonly keepAway: number;
}

export const BOOST = 3.5;
export const ROLL_RATE = 1.4; // radians per second
const MIN_SPEED = 0.05;
const MAX_SPEED = 12;
/** Seconds over which the pace follows the distance, so passing thin features doesn't jerk. */
const PACE_SECONDS = 0.35;
/** How much a free way ahead adds to the pace: 0 is not at all, 1 is as if nothing else were near. */
const DARING = 0.65;
const SPEED_UP_SECONDS = 0.5;
/** The speed doubles at most this many times a second, so that leaving is as gentle as arriving. */
const DOUBLINGS = 2.6;
const SLOW_DOWN_SECONDS = 0.2;
/** Distance estimates can be up to twice too long, so no step takes more than this share. */
const SAFE_SHARE = 0.4;
const MAX_SUBSTEPS = 6;

/** Exponential smoothing that behaves the same at any frame rate. */
const approach = (from: number, to: number, dt: number, seconds: number): number =>
  to + (from - to) * Math.exp(-dt / seconds);

/** Limits a step so it cannot pass through a surface at this distance, and slides along it instead. */
export function limitStep(step: Vec3, distance: number, normal: Vec3): Vec3 {
  const inward = -dot(step, normal);
  const allowed = distance * SAFE_SHARE;
  let out = inward > allowed ? add(step, scale(normal, inward - allowed)) : step;
  const longest = 0.5 * distance;
  const len = length(out);
  if (len > longest) out = scale(out, longest / len);
  return out;
}

export class Flight {
  orientation: Quat = [0, 0, 0, 1];
  /** Multiplier set with the scroll wheel. */
  speed = 1;

  private thrust: Vec3 = [0, 0, 0];
  private rolling = 0;
  /** log2 of the smoothed distance that sets the pace. Null right after a jump. */
  private pace: number | null = null;
  /** Pace of change of `pace`, for a smooth start and end to every slowdown. */
  private paceRate = 0;
  private readonly ahead: Lookahead;
  /** log2 of what the free way ahead adds to the pace, smoothed. */
  private daring = 0;
  /** log2 of the speed of the last frame, or null after a stop. */
  private cruise: number | null = null;
  /** log2 of the next push out of a shape that closed around the camera. */
  private eject: number | null = null;
  private wayOut: Vec3 = [0, 0, 0];
  private lastLog = 0;

  constructor(private readonly at: Surroundings) {
    this.ahead = new Lookahead(at);
  }

  /** Forgets all movement, after the position was changed from outside. */
  halt(orientation: Quat): void {
    this.orientation = normalizeQuat(orientation);
    this.thrust = [0, 0, 0];
    this.rolling = 0;
    this.pace = null;
    this.paceRate = 0;
    this.ahead.reset();
    this.daring = 0;
    this.cruise = null;
    this.eject = null;
  }

  /** Takes over a camera in motion, which then glides to a stop. The velocity is in units of 2^exponent a second. */
  glide(orientation: Quat, velocity: Vec3, exponent: number): void {
    this.halt(orientation);
    const { logDistance } = this.at;
    if (logDistance === -Infinity) return;
    this.pace = logDistance;
    const [x, y, z] = scale(rotate(conjugate(this.orientation), velocity), 2 ** (exponent - logDistance) / this.speed);
    this.thrust = [x, y, -z];
  }

  haltLookingAt(target: Vec3): void {
    this.halt(lookAt(this.at.position, target));
  }

  changeSpeed(notches: number): void {
    this.speed = clamp(this.speed * 1.18 ** notches, MIN_SPEED, MAX_SPEED);
  }

  /** Advances by `dt` seconds. Returns whether the camera moved. */
  update(dt: number, input: FlightInput, limits: Limits): boolean {
    const facing = this.orientation;

    const [yaw, pitch] = input.look;
    if (yaw !== 0) this.orientation = multiply(this.orientation, axisAngle([0, 1, 0], -yaw));
    if (pitch !== 0) this.orientation = multiply(this.orientation, axisAngle([1, 0, 0], -pitch));
    this.rolling = approach(this.rolling, input.roll, dt, 0.08);
    if (Math.abs(this.rolling) < 0.01 && input.roll === 0) this.rolling = 0;
    if (this.rolling !== 0) {
      this.orientation = multiply(this.orientation, axisAngle([0, 0, 1], -this.rolling * ROLL_RATE * dt));
    }
    if (this.orientation !== facing) this.orientation = normalizeQuat(this.orientation);

    const strength = Math.min(1, length(input.move)) * (input.boost ? BOOST : 1);
    const wanted = scale(normalize(input.move, [0, 0, 0]), strength);
    this.thrust = [
      approach(this.thrust[0], wanted[0], dt, 0.12),
      approach(this.thrust[1], wanted[1], dt, 0.12),
      approach(this.thrust[2], wanted[2], dt, 0.12),
    ];
    if (strength === 0 && length(this.thrust) < 0.01) this.thrust = [0, 0, 0];

    const moved = this.escape(dt, limits) || this.travel(dt, limits);
    return moved || this.orientation !== facing;
  }

  /** Backs out of a shape that closed around the camera, or came too close while it moves. */
  private escape(dt: number, limits: Limits): boolean {
    const { at } = this;
    if (at.logDistance === -Infinity) {
      if (this.eject === null) {
        this.eject = Math.max(this.lastLog - 1, -40);
        this.wayOut = normalize(at.normal, normalize(at.position));
      } else this.eject += 0.5;
      at.move(this.wayOut, this.eject);
      return true;
    }
    this.eject = null;
    this.lastLog = at.logDistance;
    if (at.logDistance >= limits.keepAway) return false;
    const unit = Math.floor(limits.keepAway);
    const missing = 2 ** (limits.keepAway - unit) - 2 ** (at.logDistance - unit);
    at.move(scale(at.normal, missing * Math.min(1, 6 * dt)), unit);
    return true;
  }

  private travel(dt: number, { maxRadius }: Limits): boolean {
    const { at } = this;
    this.follow(dt);
    if (length(this.thrust) === 0 || this.pace === null) {
      this.cruise = null;
      return false;
    }
    const [right, up, forward] = this.thrust;
    let heading = rotate(this.orientation, [right, up, -forward]);
    // Out in the open the camera comes to a gentle stop instead of hitting an invisible wall.
    const outward = normalize(at.position, [0, 0, 0]);
    const leaving = dot(heading, outward);
    if (leaving > 0) {
      const room = clamp((maxRadius - length(at.position)) / (0.5 * maxRadius), 0, 1);
      heading = add(heading, scale(outward, -leaving * (1 - room)));
    }

    this.ahead.update(normalize(heading));
    const daring = DARING * this.ahead.freedom;
    this.daring = approach(this.daring, daring, dt, daring > this.daring ? SPEED_UP_SECONDS : SLOW_DOWN_SECONDS);

    const rise = DOUBLINGS * clamp(this.speed * length(this.thrust), 1, 5) * dt;
    this.cruise = Math.min(this.pace + this.daring, (this.cruise ?? this.pace) + rise);

    let moved = false;
    let left = dt;
    for (let i = 0; i < MAX_SUBSTEPS && left > 0; i++) {
      const unit = Math.floor(at.logDistance);
      const distance = 2 ** (at.logDistance - unit);
      const rate = scale(heading, this.speed * 2 ** (this.cruise - unit));
      // Short steps, so that each one can use a fresh distance.
      const time = Math.min(left, i === MAX_SUBSTEPS - 1 ? left : (0.25 * distance) / Math.max(length(rate), 1e-9));
      left -= time;
      const step = limitStep(scale(rate, time), distance, at.normal);
      if (!at.move(step, unit)) break;
      this.ahead.moved(step, unit);
      moved = true;
    }

    // Smaller shapes have less room around them.
    const radius = length(at.position);
    if (radius > maxRadius) at.move(scale(at.position, maxRadius / radius - 1), 0);
    return moved;
  }

  /** Lets the pace glide towards the distance: a critically damped spring, on a log scale. */
  private follow(dt: number): void {
    const target = this.at.logDistance;
    if (this.pace === null) {
      this.pace = target;
      this.paceRate = 0;
      return;
    }
    // The faster the flight, the sooner the distance is out of date.
    const omega = (2 / PACE_SECONDS) * Math.max(1, this.speed * 2 ** this.daring * length(this.thrust));
    const gap = this.pace - target;
    const drive = (this.paceRate + omega * gap) * dt;
    const decay = Math.exp(-omega * dt);
    this.paceRate = (this.paceRate - omega * drive) * decay;
    this.pace = target + (gap + drive) * decay;
  }
}
