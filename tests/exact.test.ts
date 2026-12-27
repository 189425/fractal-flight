import { describe, expect, it, vi } from 'vitest';
import { circle, eulerColumns } from '../src/camera/math';
import { Location, type Offset } from '../src/deep/location';
import { SphericalPower } from '../src/deep/steps';
import { boundOf, CASES, dive, arrive, mapOf } from './visitor';

const INEXACT = ['sin', 'cos', 'atan2', 'hypot', 'pow', 'exp', 'log', 'log1p', 'expm1'] as const;

/** Rounds these functions differently, as another browser may. */
function another<T>(run: () => T): T {
  const spies = INEXACT.map((name) => {
    const real = Math[name] as (...x: number[]) => number;
    return vi.spyOn(Math, name).mockImplementation((...x: number[]) => {
      const y = real(...x);
      return Number.isInteger(y) ? y : y * (1 + 2 ** -52);
    });
  });
  try {
    return run();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

describe('arithmetic that is the same in every browser', () => {
  it('has a cosine and a sine', () => {
    for (let angle = -10; angle < 10; angle += 0.137) {
      const [c, s] = circle(angle);
      expect(c).toBeCloseTo(Math.cos(angle), 14);
      expect(s).toBeCloseTo(Math.sin(angle), 14);
      expect(another(() => circle(angle))).toEqual([c, s]);
    }
    expect(circle(0)).toEqual([1, 0]);
    expect(another(() => eulerColumns(8, 14, -9))).toEqual(eulerColumns(8, 14, -9));
  });

  it('raises to whole powers as angles would', () => {
    const z = [0.41, -0.73, 0.52, 0];
    const d = [3e-9, -1e-9, 2e-9, 0];
    for (const [power, polar, azimuth] of [[8, 0, 0], [3, 0.4, -1.1], [5, -0.2, 2]] as const) {
      const products = new SphericalPower(power, polar, azimuth);
      const angles = new SphericalPower(power + 1e-13, polar, azimuth);
      const run = (step: SphericalPower) => {
        const [at, by, J] = [Float64Array.from(z), Float64Array.from(d), new Float64Array(12)];
        J[0] = J[5] = J[10] = 1;
        step.shift(at, by);
        step.derive(at, new Float64Array(0), 0, J);
        step.run(at);
        return [...at, ...by.map((x) => x * 1e8), ...J];
      };
      const [a, b] = [run(products), run(angles)];
      a.forEach((x, i) => expect(x, `${power}, number ${i}`).toBeCloseTo(b[i]!, 6));
    }
  });
});

describe.each(CASES.filter((c) => Number.isInteger(c.values.bulbPower)))('a place deep inside $name', (c) => {
  it('is the same place in another browser', () => {
    const here = arrive(c);
    dive(here, 110);
    // As a link or a flight has it: the numbers alone.
    const links = JSON.parse(JSON.stringify(here.links)) as Offset[];
    const arriveBy = (): number => {
      const at = new Location();
      at.setMap(mapOf(c), boundOf(c));
      at.place(links);
      return at.logDistance;
    };
    const depth = arriveBy();
    if (depth > -90) return; // some have nothing to see that far down
    expect(another(arriveBy)).toBeCloseTo(depth, 3);
  });
});
