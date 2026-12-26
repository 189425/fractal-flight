import { describe, expect, it } from 'vitest';
import { Flight, limitStep, type FlightInput, type Surroundings } from '../src/camera/flight';
import { add, dot, length, lookAt, normalize, rotate, scale, sub, type Vec3 } from '../src/camera/math';
import { FRACTAL_IDS } from '../src/params/fractals';
import { arrive, boundOf, CASES, randomizer, spot } from './visitor';

const REST: FlightInput = { move: [0, 0, 0], roll: 0, boost: false, look: [0, 0] };
const AHEAD: FlightInput = { ...REST, move: [0, 0, 1] };
const AROUND = { maxRadius: 50, keepAway: -Infinity };

/** Stand-in for a fractal: a ball around the origin. */
class Ball implements Surroundings {
  position: Vec3;
  radius = 1;
  /** What the estimate says for every unit of true distance. */
  optimism = 1;

  constructor(at: Vec3) {
    this.position = at;
  }

  get logDistance(): number {
    const gap = length(this.position) - this.radius;
    return gap > 0 ? Math.log2(gap * this.optimism) : -Infinity;
  }

  get normal(): Vec3 {
    return normalize(this.position);
  }

  measure(step: Vec3, exponent: number): number {
    const gap = length(add(this.position, scale(step, 2 ** exponent))) - this.radius;
    return gap > 0 ? Math.log2(gap * this.optimism) : -Infinity;
  }

  move(step: Vec3, exponent: number): boolean {
    const next = add(this.position, scale(step, 2 ** exponent));
    if (length(this.position) > this.radius && length(next) <= this.radius) return false;
    this.position = next;
    return true;
  }
}

function start(at: Vec3 = [0, 0, 4]): { ball: Ball; flight: Flight } {
  const ball = new Ball(at);
  const flight = new Flight(ball);
  flight.haltLookingAt([0, 0, 0]);
  return { ball, flight };
}

/** Flies for a while and returns the closest it came to the surface. */
function fly(ball: Ball, flight: Flight, input: FlightInput, seconds: number, dt = 1 / 60): number {
  let closest = Infinity;
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    flight.update(dt, input, AROUND);
    closest = Math.min(closest, length(ball.position) - ball.radius);
  }
  return closest;
}

describe('camera math', () => {
  it.each<[Vec3, Vec3]>([
    [[0, 0, 4], [0, 0, 0]],
    [[3, 2, 1], [0, 0, 0]],
    [[-1, 5, 2], [2, 0, 7]],
    [[0, 5, 0], [0, 0, 0]], // straight down, where the up vector is no help
  ])('lookAt from %j faces %j', (from, to) => {
    const forward = rotate(lookAt(from, to), [0, 0, -1]);
    const expected = normalize(sub(to, from));
    forward.forEach((x, i) => expect(x).toBeCloseTo(expected[i] ?? NaN, 10));
  });
});

describe('flight', () => {
  it('never passes through a surface, at any speed, frame rate or error of the estimate', () => {
    for (const dt of [1 / 144, 1 / 60, 1 / 20, 0.1]) {
      for (const optimism of [0.5, 1, 2]) {
        const { ball, flight } = start();
        ball.optimism = optimism;
        flight.changeSpeed(100); // as fast as the wheel goes
        const closest = fly(ball, flight, { ...AHEAD, boost: true }, 2, dt);
        expect(closest, `dt ${dt}, optimism ${optimism}`).toBeGreaterThan(0);
        expect(closest, `dt ${dt}, optimism ${optimism}`).toBeLessThan(0.05);
      }
    }
  });

  it('keeps getting closer for as long as it flies ahead', () => {
    const { ball, flight } = start();
    fly(ball, flight, AHEAD, 8);
    const before = ball.logDistance;
    fly(ball, flight, AHEAD, 8);
    expect(ball.logDistance).toBeLessThan(before - 4);
  });

  it('can back away from the surface it came close to', () => {
    const { ball, flight } = start();
    fly(ball, flight, AHEAD, 6);
    fly(ball, flight, { ...REST, move: [0, 0, -1] }, 25);
    expect(length(ball.position)).toBeGreaterThan(2);
  });

  it('slows down in proportion to the distance', () => {
    const rate = (z: number): number => {
      const { ball, flight } = start([0, 0, z]);
      fly(ball, flight, { ...REST, move: [1, 0, 0] }, 1);
      const before = ball.position;
      flight.update(1 / 60, { ...REST, move: [1, 0, 0] }, AROUND);
      return length(sub(ball.position, before)) / 2 ** ball.logDistance;
    };
    expect(rate(1.0001) / rate(1.001)).toBeCloseTo(1, 1);
  });

  it('changes pace gradually when something thin comes between it and the view', () => {
    const { ball, flight } = start([0, 0, 1.5]);
    const sideways: FlightInput = { ...REST, move: [1, 0, 0] };
    fly(ball, flight, sideways, 1);
    let before = 0;
    let worst = 0;
    // Without smoothing, the pace would drop by more than four octaves from one frame to the next.
    for (let i = 0; i < 60; i++) {
      if (i === 20) ball.optimism = 0.05; // the surface is suddenly 20 times closer
      const from = ball.position;
      flight.update(1 / 60, sideways, AROUND);
      const pace = Math.log2(length(sub(ball.position, from)));
      if (i > 0) worst = Math.max(worst, Math.abs(pace - before));
      before = pace;
    }
    expect(worst).toBeLessThan(0.9);
  });

  it('covers the same ground at any frame rate', () => {
    const end = (dt: number): number => {
      const { ball, flight } = start([0, 0, 6]);
      fly(ball, flight, AHEAD, 1.2, dt);
      return length(ball.position);
    };
    expect(end(1 / 30)).toBeCloseTo(end(1 / 120), 1);
  });

  it('comes to a complete stop', () => {
    const { ball, flight } = start();
    fly(ball, flight, AHEAD, 0.5);
    fly(ball, flight, REST, 1.5);
    expect(flight.update(1 / 60, REST, AROUND)).toBe(false);
  });

  it('glides on when it takes over a moving camera, then stops', () => {
    const { ball, flight } = start();
    const facing = lookAt([0, 0, 4], [3, 0, 0]);
    flight.glide(facing, [0.8, 0, 0], 0);
    flight.update(1 / 60, REST, AROUND);
    expect(ball.position[0]).toBeGreaterThan(0.6 * 0.8 / 60);
    expect(ball.position[0]).toBeLessThan(0.8 / 60);
    expect(Math.abs(ball.position[2] - 4)).toBeLessThan(1e-6);
    fly(ball, flight, REST, 2);
    expect(flight.update(1 / 60, REST, AROUND)).toBe(false);
  });

  it('backs out when the shape closes around it', () => {
    const { ball, flight } = start([0, 0, 1.1]);
    flight.update(1 / 60, REST, AROUND);
    ball.radius = 1.3;
    fly(ball, flight, REST, 1);
    expect(length(ball.position)).toBeGreaterThan(1.3);
  });

  it('keeps its distance from a shape in motion', () => {
    const { ball, flight } = start([0, 0, 1.001]);
    for (let i = 0; i < 120; i++) flight.update(1 / 60, REST, { ...AROUND, keepAway: -6 });
    expect(ball.logDistance).toBeGreaterThan(-6.1);
  });

  it('stays within reach of the fractal', () => {
    const { ball, flight } = start();
    flight.changeSpeed(100);
    fly(ball, flight, { ...REST, move: [0, 0, -1], boost: true }, 5);
    expect(length(ball.position)).toBeLessThanOrEqual(AROUND.maxRadius + 1e-9);
  });
});

describe('zooming in', () => {
  it.each(CASES.slice(0, FRACTAL_IDS.length))('goes on and on in $name, by flying to what is in view', (c) => {
    const at = arrive(c);
    const flight = new Flight(at);
    flight.haltLookingAt([0, 0, 0]);
    const limits = { maxRadius: 8 * boundOf(c), keepAway: -Infinity };
    const random = randomizer(7);
    const dt = 1 / 30;
    for (let time = 0; time < 100 && at.logDistance > -60; ) {
      const target = spot(at, flight.orientation, random);
      if (!target) {
        flight.orientation = lookAt([0, 0, 0], scale(at.normal, -1));
        time += 1;
        continue;
      }
      const unit = Math.floor(at.logDistance);
      let left = scale(target.ray, target.t);
      at.takeMoved(unit);
      for (let held = 0; held < 6; held += dt) {
        const up = rotate(flight.orientation, [0, 1, 0]);
        const ahead = normalize(left);
        flight.orientation = lookAt([0, 0, 0], ahead, Math.abs(dot(up, ahead)) > 0.98 ? [1, 0, 0] : up);
        flight.update(dt, AHEAD, limits);
        time += dt;
        expect(at.logDistance).not.toBe(-Infinity);
        left = sub(left, at.takeMoved(unit)!);
        if (length(left) < 1.5 * 2 ** (at.logDistance - unit)) break;
      }
    }
    expect(at.logDistance).toBeLessThan(-36); // 1e-11, and no end in sight
  });
});

describe('limitStep', () => {
  it('leaves a small step alone', () => {
    expect(limitStep([0.01, -0.01, 0], 0.1, [0, 1, 0])).toEqual([0.01, -0.01, 0]);
  });

  it('slides along the surface instead of into it', () => {
    const [x, y] = limitStep([0.02, -5, 0], 0.1, [0, 1, 0]);
    expect(x).toBeCloseTo(0.02);
    expect(y).toBeCloseTo(-0.04);
  });

  it('never goes further than the distance is good for', () => {
    expect(length(limitStep([3, 4, 0], 0.1, [0, 1, 0]))).toBeCloseTo(0.05);
  });
});
