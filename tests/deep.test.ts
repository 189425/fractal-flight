import { describe, expect, it } from 'vitest';
import { add, length, scale, sub, type Vec3 } from '../src/camera/math';
import { FIRST_BAND, JUMP_FLOATS, JumpTable, LAST_BAND, LEVEL_FLOATS } from '../src/deep/jumps';
import { FRACTAL_IDS } from '../src/params/fractals';
import { arrive, CASES, dive, mapOf } from './visitor';

const DEEP = 100; // bits, or 1e-30

describe('deep location', () => {
  it.each(CASES)('gets as close as it likes to $name', (c) => {
    const at = arrive(c);
    dive(at, DEEP);
    expect(at.logDistance).toBeLessThan(-DEEP);
    expect(at.logDistance).toBeGreaterThan(-DEEP - 40);
    expect(length(at.normal)).toBeCloseTo(1, 6);
    // Every link takes over where the digits of the one before run out.
    expect(at.links.length).toBeGreaterThan(3);
    expect(at.links.length).toBeLessThan(16);
  });

  it('goes far beyond the range of the numbers on the graphics card', () => {
    const at = arrive(CASES[1]!);
    dive(at, 900);
    expect(at.logDistance).toBeLessThan(-900);
  });

  it.each(CASES)('measures the same distance to $name by way of links as in one go', (c) => {
    const at = arrive(c);
    dive(at, 20);
    const direct = at.logDistance;
    const end = at.position;
    const middle: Vec3 = add(end, [3e-4, -2e-4, 1e-4]);
    at.place([
      { vector: middle, exponent: 0 },
      { vector: scale(sub(end, middle), 2 ** 11), exponent: -11 },
    ]);
    expect(at.logDistance).toBeCloseTo(direct, 3);
  });

  it.each(CASES)('looks around $name without going there', (c) => {
    const at = arrive(c);
    dive(at, 60);
    const unit = Math.floor(at.logDistance);
    const before = at.logDistance;
    const step: Vec3 = add(scale(at.normal, 0.4), [0.3, -0.2, 0.1]);
    const there = at.measure(step, unit);
    expect(at.logDistance).toBe(before);
    if (at.move(step, unit)) expect(at.logDistance).toBeCloseTo(there, 6);
    else expect(there).toBe(-Infinity);
  });

  it('comes back the way it went', () => {
    const at = arrive(CASES[1]!);
    dive(at, 60);
    const before = at.logDistance;
    const step: Vec3 = scale(at.normal, 0.2);
    const unit = Math.floor(before);
    at.move(step, unit);
    expect(at.logDistance).not.toBe(before);
    at.move(scale(step, -1), unit);
    expect(at.logDistance).toBeCloseTo(before, 9);
  });

  it('stays outside when a move would lead inside', () => {
    const at = arrive(CASES[2]!);
    dive(at, 10);
    const before = at.logDistance;
    // The sponge is solid just below its faces.
    const through = scale(at.normal, -1.001 * 2 ** (before + 10));
    if (!at.move(through, -10)) expect(at.logDistance).toBe(before);
    expect(at.logDistance).not.toBe(-Infinity);
  });

  it('reports movement once, and none after a jump', () => {
    const at = arrive(CASES[0]!);
    expect(at.takeMoved(0)).toBeNull();
    at.move([0.5, 0, 0], -3);
    at.move([0.25, 0, 0], -3);
    expect(at.takeMoved(-3)![0]).toBeCloseTo(0.75);
    expect(length(at.takeMoved(-3)!)).toBe(0);
    at.follow([{ vector: add(at.position, [0, 0.01, 0]), exponent: 0 }], [0, 0.01, 0], 0);
    expect(at.takeMoved(0)![1]).toBeCloseTo(0.01);
    at.placeAt([0, 0, 3]);
    expect(at.takeMoved(0)).toBeNull();
  });
});

describe('jump tables', () => {
  it.each(CASES)('hold only usable numbers for $name, at any depth', (c) => {
    const at = arrive(c);
    const map = mapOf(c);
    const table = new JumpTable();
    for (const bits of [0, 12, 40, DEEP]) {
      dive(at, bits);
      table.build(at.orbit, map, Math.floor(at.logDistance));
      const words = new Uint32Array(table.jumps.buffer);
      expect(table.levelsUsed, `${bits} bits`).toBe((at.orbit.last + 1) * LEVEL_FLOATS);
      expect(table.levels.subarray(0, table.levelsUsed).every(Number.isFinite), `${bits} bits`).toBe(true);
      expect(table.jumpsUsed, `${bits} bits`).toBeGreaterThan(0);
      for (let i = 0; i < table.jumpsUsed; i += JUMP_FLOATS) {
        // Words 36 to 39 are integers: the iteration it leads to, the jump after that, an exponent, and a count.
        expect(table.jumps.subarray(i, i + 36).some(Number.isNaN), `${bits} bits, jump ${i / JUMP_FLOATS}`).toBe(false);
        expect(words[i + 36], `${bits} bits, jump ${i / JUMP_FLOATS}`).toBeLessThanOrEqual(at.orbit.last);
      }
    }
  });

  it('lead to where an offset is large enough to add to the point, on planes of symmetry as well', () => {
    const spots = CASES.map((c) => {
      const at = arrive(c);
      dive(at, 40);
      return { c, at };
    });
    // Two fold planes meet here, so every iteration folds along them again.
    const c = CASES.find(({ name }) => name === 'mandelbox')!;
    const symmetric = arrive(c);
    symmetric.placeAt([5.625055987958955, 0.999999999992559, 6.000000000779374 + 1e-9]);
    spots.push({ c, at: symmetric });

    let most = 0;
    for (const { c, at } of spots) {
      const map = mapOf(c);
      const table = new JumpTable();
      table.build(at.orbit, map, Math.floor(at.logDistance));
      const words = new Uint32Array(table.jumps.buffer);
      for (let band = FIRST_BAND; band <= LAST_BAND; band++) {
        let slot = band - FIRST_BAND;
        while (words[slot * JUMP_FLOATS + 37]) slot = words[slot * JUMP_FLOATS + 37]!;
        const n = words[slot * JUMP_FLOATS + 36]!;
        if (n === at.orbit.last || !map.conformal) continue;
        const offset = table.jumps[slot * JUMP_FLOATS + 34]! * 2 ** at.orbit.norm(n, true);
        const point = Math.hypot(...at.orbit.z.subarray(n * 4, n * 4 + 4));
        // An f32 has 24 bits; 11 of them may be lost.
        expect(offset / point, `${c.name}, band ${band}`).toBeGreaterThan(2 ** -11);
        most = Math.max(most, table.stops(band));
      }
    }
    expect(most).toBeGreaterThan(16);
  });

  it('leave less to do for every pixel than the whole orbit', () => {
    for (const c of CASES.slice(0, FRACTAL_IDS.length)) {
      const at = arrive(c);
      dive(at, DEEP);
      const table = new JumpTable();
      table.build(at.orbit, mapOf(c), Math.floor(at.logDistance));
      const closest = new Uint32Array(table.jumps.buffer)[36]!;
      expect(at.orbit.last - closest, c.name).toBeLessThan(0.35 * at.orbit.last);
    }
  });
});
