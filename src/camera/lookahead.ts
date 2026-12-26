import { dot, scale, type Vec3 } from './math';
import type { Surroundings } from './flight';

/** The way ahead is followed no further than this, in distances to the nearest surface, as log2. */
const FURTHEST = 6.5;
/** Measuring a distance takes time, so a look ahead is spread over several frames. */
const STEPS_PER_FRAME = 6;
const MOST_STEPS = 60;
/** Closer than this share of the way there counts as arrived. */
const HIT = 5e-3;
/** A new look ahead starts early when the heading has turned by more than this (cosine). */
const SAME_WAY = 0.995;

/**
 * How far the way ahead is free. The nearest surface alone says little: along
 * a wall the camera may hang very close to it and still have a long way to go.
 */
export class Lookahead {
  /** log2 of the free way ahead over the distance to the nearest surface; 0 or more. */
  freedom = 0;

  private direction: Vec3 | null = null;
  private unit = 0;
  private steps = 0;
  /** Point reached on the ray, from where the camera is now, in units of 2^unit. */
  private point = 0;

  constructor(private readonly at: Surroundings) {}

  reset(): void {
    this.freedom = 0;
    this.direction = null;
  }

  /** The camera went this far, in units of 2^exponent. */
  moved(step: Vec3, exponent: number): void {
    if (this.direction) this.point -= dot(step, this.direction) * 2 ** (exponent - this.unit);
  }

  /** Looks a little further along the heading, a unit vector. */
  update(heading: Vec3): void {
    const { at } = this;
    const near = at.logDistance;
    if (near === -Infinity) return this.reset();
    if (!this.direction || dot(this.direction, heading) < SAME_WAY || this.point < 0) this.start(heading);
    for (let i = 0; i < STEPS_PER_FRAME; i++) {
      const gap = 2 ** (at.measure(scale(this.direction!, this.point), this.unit) - this.unit);
      const way = Math.log2(Math.max(this.point, 1e-9)) + this.unit - near;
      this.steps++;
      if (gap < HIT * this.point || way > FURTHEST || this.steps >= MOST_STEPS) return this.finish(way, heading);
      this.point += gap;
    }
  }

  private start(heading: Vec3): void {
    this.direction = heading;
    this.unit = Math.floor(this.at.logDistance);
    this.point = 2 ** (this.at.logDistance - this.unit);
    this.steps = 0;
  }

  private finish(way: number, heading: Vec3): void {
    this.freedom = Math.min(Math.max(way, 0), FURTHEST);
    this.start(heading);
  }
}
