import { describe, expect, it } from 'vitest';
import { Flight, limitStep, type FlightInput } from '../src/camera/flight';
import { length, lookAt, normalize, rotate, sub, type Vec3 } from '../src/camera/math';

const REST: FlightInput = { move: [0, 0, 0], roll: 0, boost: false, look: [0, 0] };
const AHEAD: FlightInput = { ...REST, move: [0, 0, 1] };
const AROUND = { minDistance: 1e-3, maxRadius: 50 };

/** Stand-in for the GPU probe: a unit sphere at the origin. */
const sphere = (position: Vec3) => ({ distance: length(position) - 1, normal: normalize(position), position });

/** Flies with distance readings that arrive `latency` frames late. */
function fly(flight: Flight, input: FlightInput, seconds: number, dt: number, latency = 2): number {
  const inFlight: Vec3[] = [];
  let closest = Infinity;
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    inFlight.push(flight.position);
    if (inFlight.length > latency) flight.sense(sphere(inFlight.shift() as Vec3), AROUND.minDistance);
    flight.update(dt, input, AROUND);
    closest = Math.min(closest, length(flight.position) - 1);
  }
  return closest;
}

function start(at: Vec3 = [0, 0, 4]): Flight {
  const flight = new Flight();
  flight.placeLookingAt(at, [0, 0, 0]);
  flight.sense(sphere(at), AROUND.minDistance);
  return flight;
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
  it('never passes through a surface, at any speed, frame rate or latency', () => {
    for (const dt of [1 / 144, 1 / 60, 1 / 20, 0.1]) {
      for (const latency of [1, 2, 5]) {
        const flight = start();
        flight.changeSpeed(100); // as fast as the wheel goes
        const closest = fly(flight, { ...AHEAD, boost: true }, 6, dt, latency);
        expect(closest, `dt ${dt}, latency ${latency}`).toBeGreaterThan(0);
        expect(length(flight.position) - 1).toBeLessThan(0.02);
      }
    }
  });

  it('can back away from the surface it came to rest on', () => {
    const flight = start();
    fly(flight, AHEAD, 12, 1 / 60);
    fly(flight, { ...REST, move: [0, 0, -1] }, 12, 1 / 60);
    expect(length(flight.position)).toBeGreaterThan(2);
  });

  it('slows down in proportion to the distance', () => {
    const rate = (z: number): number => {
      const flight = start([0, 0, z]);
      for (let i = 0; i < 60; i++) {
        flight.sense({ distance: z - 1, normal: [0, 0, 1], position: flight.position }, AROUND.minDistance);
        flight.update(1 / 60, { ...REST, move: [1, 0, 0] }, AROUND);
      }
      return flight.rate;
    };
    expect(rate(1.02) / rate(1.2)).toBeCloseTo(0.1, 2);
  });

  it('covers the same ground at any frame rate', () => {
    const end = (dt: number): number => {
      const flight = start([0, 0, 6]);
      fly(flight, AHEAD, 1.2, dt, 0);
      return length(flight.position);
    };
    expect(end(1 / 30)).toBeCloseTo(end(1 / 120), 1);
  });

  it('comes to a complete stop', () => {
    const flight = start();
    fly(flight, AHEAD, 0.5, 1 / 60);
    fly(flight, REST, 1.5, 1 / 60);
    expect(flight.update(1 / 60, REST, AROUND)).toBe(false);
  });

  it('waits for a distance after jumping to a new place', () => {
    const flight = start();
    flight.placeLookingAt([0, 0, 3], [0, 0, 0]);
    flight.update(1 / 60, AHEAD, AROUND);
    expect(flight.position).toEqual([0, 0, 3]);
  });

  it('backs out when the shape closes around it', () => {
    const flight = start([0, 0, 0.9]);
    fly(flight, REST, 3, 1 / 60);
    expect(length(flight.position)).toBeGreaterThan(1);
  });

  it('ignores a broken reading', () => {
    const flight = start();
    flight.sense({ distance: NaN, normal: [0, 0, 0], position: [0, 0, 4] }, AROUND.minDistance);
    expect(flight.distance).toBe(3);
  });

  it('stays within reach of the fractal', () => {
    const flight = start();
    flight.changeSpeed(100);
    fly(flight, { ...REST, move: [0, 0, -1], boost: true }, 5, 1 / 60);
    expect(length(flight.position)).toBeLessThanOrEqual(AROUND.maxRadius + 1e-9);
  });
});

describe('limitStep', () => {
  const probe = { distance: 0.1, normal: [0, 1, 0] as Vec3, position: [0, 0, 0] as Vec3 };

  it('leaves a small step alone', () => {
    expect(limitStep([0.01, -0.01, 0], [0, 0, 0], probe, 1e-3)).toEqual([0.01, -0.01, 0]);
  });

  it('slides along the surface instead of into it', () => {
    const [x, y] = limitStep([0.04, -5, 0], [0, 0, 0], probe, 0.1);
    expect(x).toBeCloseTo(0.04);
    expect(y).toBeCloseTo(0);
  });

  it('counts the way travelled since the reading', () => {
    const [, y] = limitStep([0, -1, 0], [0, -0.09, 0], probe, 0);
    expect(y).toBeCloseTo(-0.005);
  });
});
