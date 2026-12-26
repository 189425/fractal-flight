import { describe, expect, it } from 'vitest';
import { Animator, oscillate } from '../src/params/animate';
import { FRACTAL_IDS, FRACTALS } from '../src/params/fractals';
import { PALETTES } from '../src/params/palettes';
import { PRESETS } from '../src/params/presets';
import { appliesTo, defaults, findParam, roundToStep, sanitize, SCHEMA, type ParamValues } from '../src/params/schema';
import { ParamStore, type Scene } from '../src/params/store';
import { decodeScene, encodeScene } from '../src/params/url';

describe('schema', () => {
  it('has unique names that are valid in WGSL', () => {
    const ids = SCHEMA.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][A-Za-z0-9]*$/);
  });

  it('has defaults that are inside their own range', () => {
    for (const p of SCHEMA) expect(sanitize(p, p.default), p.id).toBe(p.default);
  });

  it('gives every fractal an iteration count and a finite size', () => {
    for (const id of FRACTAL_IDS) {
      expect(SCHEMA.some((p) => p.fractal === id && /Iterations$/.test(p.id)), id).toBe(true);
      expect(FRACTALS[id].bound(defaults())).toBeGreaterThan(0);
    }
  });

  it('keeps the bound finite at both ends of every shape control', () => {
    for (const p of SCHEMA) {
      if (p.type !== 'number' || !p.fractal) continue;
      for (const value of [p.min, p.max]) {
        const bound = FRACTALS[p.fractal].bound({ ...defaults(), [p.id]: value });
        expect(bound, `${p.id} = ${value}`).toBeGreaterThan(0);
        expect(bound, `${p.id} = ${value}`).toBeLessThan(200);
      }
    }
  });

  it('cleans up slider values', () => {
    expect(roundToStep(findParam('fog')!, 0.1 + 0.2)).toBe(0.3);
    expect(Object.is(roundToStep(findParam('juliaZ')!, -9.5e-18), 0)).toBe(true);
    expect(roundToStep(findParam('targetFps')!, 59.6)).toBe(60);
    expect(roundToStep(findParam('shadows')!, true)).toBe(true);
  });

  it('clamps, rounds and rejects outside values', () => {
    const power = findParam('bulbPower')!;
    expect(sanitize(power, 999)).toBe(16);
    expect(sanitize(power, NaN)).toBeUndefined();
    expect(sanitize(power, '8')).toBeUndefined();
    expect(sanitize(findParam('bulbIterations')!, 6.6)).toBe(7);
    expect(sanitize(findParam('palette')!, 'nope')).toBeUndefined();
    expect(sanitize(findParam('shadows')!, 1)).toBeUndefined();
  });
});

describe('store', () => {
  it('counts real changes only', () => {
    const store = new ParamStore();
    const before = store.version;
    store.set('fog', store.values.fog);
    store.set('fog', NaN);
    expect(store.version).toBe(before);
    store.set('fog', 0.9);
    expect(store.version).toBe(before + 1);
  });

  it('resets what a scene leaves out, but keeps settings for this machine', () => {
    const store = new ParamStore();
    store.set('fog', 0.9);
    store.set('targetFps', 144);
    store.set('maxSteps', 100);
    store.load({ fractal: 'menger', params: {} }, true);
    expect(store.fractal).toBe('menger');
    expect(store.values.fog).toBe(defaults().fog);
    expect(store.values.targetFps).toBe(144);
    expect(store.values.maxSteps).toBe(100);
    store.load({ fractal: 'menger', params: {} }, false);
    expect(store.values.maxSteps).toBe(defaults().maxSteps);
    expect(store.values.targetFps).toBe(144);
  });
});

describe('links', () => {
  const scene: Scene = {
    fractal: 'mandelbox',
    params: { ...defaults(), boxScale: -1.77, boxIterations: 9, shadows: false, palette: 'reef', fog: 0.123 },
    pose: { position: [0.123456789, -2.5e-5, 3], orientation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] },
    oscillations: [{ param: 'boxScale', from: -2, to: -1.5, period: 30 }],
  };

  it('survive a round trip', () => {
    const back = decodeScene(`#${encodeScene(scene)}`)!;
    expect(back.fractal).toBe('mandelbox');
    expect(back.params).toEqual({ boxScale: -1.77, boxIterations: 9, shadows: false, palette: 'reef', fog: 0.123 });
    back.pose!.position.forEach((x, i) => expect(Math.fround(x)).toBe(Math.fround(scene.pose!.position[i]!)));
    back.pose!.orientation.forEach((x, i) => expect(x).toBeCloseTo(scene.pose!.orientation[i]!, 8));
    expect(back.oscillations).toEqual(scene.oscillations);
  });

  it('leave out defaults, other fractals and local settings', () => {
    const link = encodeScene({
      fractal: 'menger',
      params: { ...defaults(), bulbPower: 3, targetFps: 144, mengerScale: 2.5 },
    });
    expect(link).toBe('fractal=menger&mengerScale=2.5');
  });

  it('round-trip every parameter at both ends of its range', () => {
    for (const p of SCHEMA) {
      if (p.local) continue;
      const fractal = p.fractal ?? 'mandelbulb';
      const values = p.type === 'number' ? [p.min, p.max] : p.type === 'bool' ? [true, false] : p.options.map((o) => o.id);
      for (const value of values) {
        const params = { [p.id]: value } as Partial<ParamValues>;
        const back = decodeScene(encodeScene({ fractal, params }))!;
        expect({ ...defaults(), ...back.params }[p.id], p.id).toBe(value);
      }
    }
  });

  it('reach places far deeper than a number has digits', () => {
    const pose = {
      position: [0.1234567890123456, -1.9876543210987654, 1 / 3] as const,
      orientation: [0, 0, 0, 1] as const,
      beyond: [
        { vector: [1.5, -0.123456789012345, 0.7] as const, exponent: -27 },
        { vector: [0.25, 3.5, -1 / 7] as const, exponent: -210 },
      ],
    };
    const back = decodeScene(encodeScene({ fractal: 'menger', params: {}, pose }))!;
    expect(back.pose?.position).toEqual(pose.position);
    expect(back.pose?.beyond).toEqual(pose.beyond);
  });

  it('ignore damage and clamp hostile values', () => {
    expect(decodeScene('')).toBeNull();
    expect(decodeScene('#fractal=constructor')).toBeNull();
    const odd = decodeScene(
      '#fractal=mandelbulb&bulbPower=1e99&bulbIterations=&fog=abc&mengerScale=3&targetFps=30&cam=1_2_x_0_0_0_1&osc=bulbPower_1_2&osc=fractal_1_2_3&osc=fog_0_9_0.001',
    )!;
    expect(odd.params).toEqual({ bulbPower: 16 });
    expect(odd.pose).toBeUndefined();
    expect(odd.oscillations).toEqual([{ param: 'fog', from: 0, to: 1, period: 1 }]);
  });
});

describe('animation', () => {
  it('swings between both ends, starting in the middle', () => {
    const o = { param: 'fog', from: 0.2, to: 0.6, period: 8 } as const;
    expect(oscillate(o, 0)).toBeCloseTo(0.4);
    expect(oscillate(o, 2)).toBeCloseTo(0.6);
    expect(oscillate(o, 6)).toBeCloseTo(0.2);
    expect(oscillate(o, 8)).toBeCloseTo(0.4);
  });

  it('leaves the base values alone, keeps integers whole and stops when paused', () => {
    const animator = new Animator();
    const base = defaults();
    const list = [{ param: 'bulbIterations', from: 4, to: 10, period: 4 }] as const;
    const moved = animator.apply(base, list, 0.3);
    expect(base.bulbIterations).toBe(defaults().bulbIterations);
    expect(Number.isInteger(moved.bulbIterations)).toBe(true);
    expect(moved.bulbIterations).toBeGreaterThan(7);
    animator.paused = true;
    expect(animator.apply(base, list, 1)).toEqual(moved);
  });

  it('returns the input itself when nothing is running', () => {
    const base = defaults();
    expect(new Animator().apply(base, [], 0.1)).toBe(base);
  });
});

describe('presets and palettes', () => {
  it('only name parameters that exist, apply and are in range', () => {
    for (const { name, scene } of PRESETS) {
      for (const [id, value] of Object.entries(scene.params)) {
        const param = findParam(id)!;
        expect(param, `${name}: ${id}`).toBeDefined();
        expect(appliesTo(param, scene.fractal), `${name}: ${id}`).toBe(true);
        expect(sanitize(param, value), `${name}: ${id}`).toBe(value);
      }
    }
  });

  it('have distinct names', () => {
    expect(new Set(PRESETS.map((p) => p.name)).size).toBe(PRESETS.length);
    expect(new Set(PALETTES.map((p) => p.id)).size).toBe(PALETTES.length);
  });
});
