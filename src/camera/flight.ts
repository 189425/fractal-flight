import {
  add,
  axisAngle,
  clamp,
  dot,
  length,
  lookAt,
  multiply,
  normalize,
  normalizeQuat,
  rotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from './math';

/** Distance to the fractal, measured on the GPU a frame or two ago. */
export interface Probe {
  readonly distance: number;
  /** Direction away from the surface; zero when the GPU found none. */
  readonly normal: Vec3;
  readonly position: Vec3;
}

export interface Pose {
  readonly position: Vec3;
  readonly orientation: Quat;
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

export interface Surroundings {
  /** The camera never gets closer to a surface than this. */
  readonly minDistance: number;
  /** Nor further from the origin than this. */
  readonly maxRadius: number;
}

const BOOST = 3.5;
const ROLL_RATE = 1.4; // radians per second
const MIN_SPEED = 0.05;
const MAX_SPEED = 12;

/** Exponential smoothing that behaves the same at any frame rate. */
const approach = (from: number, to: number, dt: number, seconds: number): number =>
  to + (from - to) * Math.exp(-dt / seconds);

/**
 * Limits a step so it cannot pass through the surface. The probe is slightly
 * old, but distance can shrink by at most the length travelled since, which
 * gives a safe lower bound for the distance now.
 */
export function limitStep(step: Vec3, position: Vec3, probe: Probe, minDistance: number): Vec3 {
  const now = probe.distance - length(sub(position, probe.position));
  const clearance = now - minDistance;
  const n = normalize(probe.normal, [0, 0, 0]);
  // Take out the part heading into the surface; the rest slides along it.
  const inward = -dot(step, n);
  const allowed = Math.max(0, clearance * 0.5);
  let out = inward > allowed ? add(step, scale(n, inward - allowed)) : step;
  const longest = 0.5 * Math.max(now, minDistance);
  const len = length(out);
  if (len > longest) out = scale(out, longest / len);
  return out;
}

export class Flight {
  position: Vec3 = [0, 0, 4];
  orientation: Quat = [0, 0, 0, 1];
  /** Multiplier set with the scroll wheel. */
  speed = 1;

  private probe: Probe | null = null;
  private thrust: Vec3 = [0, 0, 0];
  private rolling = 0;
  /** Smoothed distance that sets the pace, so passing thin features doesn't jerk. */
  private cruise = 0;
  private eject = 0;
  private lastRate = 0;

  get pose(): Pose {
    return { position: this.position, orientation: this.orientation };
  }

  get distance(): number | null {
    return this.probe?.distance ?? null;
  }

  /** Units per second at the last update. */
  get rate(): number {
    return this.lastRate;
  }

  /** Jumps to a pose. The old distance no longer applies, so movement waits for a new one. */
  place(pose: Pose): void {
    this.position = pose.position;
    this.orientation = normalizeQuat(pose.orientation);
    this.thrust = [0, 0, 0];
    this.rolling = 0;
    this.probe = null;
    this.cruise = 0;
    this.eject = 0;
  }

  placeLookingAt(position: Vec3, target: Vec3): void {
    this.place({ position, orientation: lookAt(position, target) });
  }

  changeSpeed(notches: number): void {
    this.speed = clamp(this.speed * 1.18 ** notches, MIN_SPEED, MAX_SPEED);
  }

  sense(probe: Probe, minDistance: number): void {
    if (!Number.isFinite(probe.distance)) return;
    this.probe = probe;
    // A parameter change can close the shape around the camera. Back out, faster
    // each time, until there is room again.
    if (probe.distance < minDistance * 0.5) {
      this.eject = this.eject === 0 ? minDistance : this.eject * 1.4;
    } else {
      this.eject = 0;
    }
  }

  /** Advances by `dt` seconds. Returns whether the camera moved. */
  update(dt: number, input: FlightInput, around: Surroundings): boolean {
    const before = this.position;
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
      approach(this.thrust[0], wanted[0], dt, 0.1),
      approach(this.thrust[1], wanted[1], dt, 0.1),
      approach(this.thrust[2], wanted[2], dt, 0.1),
    ];
    if (strength === 0 && length(this.thrust) < 0.01) this.thrust = [0, 0, 0];

    this.travel(dt, around);
    const moved = length(sub(this.position, before));
    this.lastRate = dt > 0 ? moved / dt : 0;
    return moved > 0 || this.orientation !== facing;
  }

  private travel(dt: number, around: Surroundings): void {
    const { probe } = this;
    if (!probe) return;
    const { minDistance, maxRadius } = around;

    if (this.eject > 0) {
      const out = normalize(probe.normal, normalize(this.position));
      this.position = add(this.position, scale(out, this.eject));
      this.probe = null; // measure again before the next push
      return;
    }

    const distance = Math.max(probe.distance, minDistance);
    this.cruise =
      this.cruise === 0 ? distance : approach(this.cruise, distance, dt, distance < this.cruise ? 0.06 : 0.3);
    if (length(this.thrust) === 0) return;

    const [right, up, forward] = this.thrust;
    const heading = rotate(this.orientation, [right, up, -forward]);
    const step = scale(heading, this.speed * this.cruise * dt);
    this.position = add(this.position, limitStep(step, this.position, probe, minDistance));

    const radius = length(this.position);
    if (radius > maxRadius) this.position = scale(this.position, maxRadius / radius);
  }
}
