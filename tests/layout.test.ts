import { describe, expect, it } from 'vitest';
import { packUniforms, UNIFORMS, UNIFORMS_WGSL } from '../src/gpu/frame';
import { layoutStruct, structSource, UniformWriter } from '../src/gpu/layout';
import { fractalMap } from '../src/deep/maps';
import { defaults, SCHEMA } from '../src/params/schema';

const offset = (name: string): number | undefined => UNIFORMS.fields.get(name)?.offset;

describe('WGSL struct layout', () => {
  it('follows the uniform alignment rules', () => {
    const { fields, size } = layoutStruct([
      { name: 'a', type: 'f32' }, // 0
      { name: 'b', type: 'vec3f' }, // aligned up to 16
      { name: 'c', type: 'f32' }, // fits in the vec3f's last 4 bytes
      { name: 'd', type: 'vec2f' }, // 32
      { name: 'e', type: 'u32' }, // 40
      { name: 'f', type: 'vec2f' }, // aligned up to 48
      { name: 'g', type: 'mat3x3f' }, // aligned up to 64, 48 long
      { name: 'h', type: 'f32' }, // 112
      { name: 'i', type: 'array<vec4f, 2>' }, // aligned up to 128, 32 long
      { name: 'j', type: 'f32' }, // 160
    ]);
    const offsets = Object.fromEntries([...fields].map(([name, f]) => [name, f.offset]));
    expect(offsets).toEqual({ a: 0, b: 16, c: 28, d: 32, e: 40, f: 48, g: 64, h: 112, i: 128, j: 160 });
    expect(size).toBe(176);
  });

  it('rejects duplicate names', () => {
    expect(() => layoutStruct([{ name: 'x', type: 'f32' }, { name: 'x', type: 'u32' }])).toThrow(/Duplicate/);
  });

  it('declares the fields in the order they were laid out', () => {
    expect(structSource('S', [{ name: 'a', type: 'vec3f' }, { name: 'b', type: 'u32' }])).toBe(
      'struct S {\n  a: vec3f,\n  b: u32,\n}\n',
    );
  });
});

describe('UniformWriter', () => {
  const layout = layoutStruct([
    { name: 'v', type: 'vec3f' },
    { name: 'n', type: 'u32' },
    { name: 'm', type: 'mat3x3f' },
  ]);

  it('writes integers as integers and pads matrix columns', () => {
    const w = new UniformWriter(layout);
    w.vector('v', [1, 2, 3]);
    w.number('n', 7);
    w.rows('m', [[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
    expect([...new Float32Array(w.buffer, 0, 3)]).toEqual([1, 2, 3]);
    expect(new Uint32Array(w.buffer)[3]).toBe(7);
    expect([...new Float32Array(w.buffer, 16, 12)]).toEqual([1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 0]);
  });

  it('refuses a wrong name or shape', () => {
    const w = new UniformWriter(layout);
    expect(() => w.number('missing', 1)).toThrow(/Unknown/);
    expect(() => w.vector('v', [1, 2])).toThrow(/vec3f/);
    expect(() => w.number('v', 1)).toThrow(/not a scalar/);
  });
});

describe('the frame uniforms', () => {
  it('starts with the camera at the offsets the shader expects', () => {
    expect(offset('cameraPosition')).toBe(0);
    expect(offset('pixelSize')).toBe(12);
    expect(offset('cameraRight')).toBe(16);
    expect(offset('cameraForward')).toBe(48);
    expect(offset('bound')).toBe(60);
    expect((offset('iterRot') ?? 1) % 16).toBe(0);
    expect((offset('paletteStops') ?? 1) % 16).toBe(0);
    expect(UNIFORMS.size % 16).toBe(0);
  });

  it('has one field for every shared parameter and none for local ones', () => {
    for (const p of SCHEMA) {
      expect(UNIFORMS.fields.has(p.id), p.id).toBe(!p.local);
      if (!p.local) expect(UNIFORMS_WGSL).toContain(`  ${p.id}: ${p.type === 'number' && !p.integer ? 'f32' : 'u32'},`);
    }
  });

  it('packs values where the layout says', () => {
    const w = new UniformWriter(UNIFORMS);
    const values = { ...defaults(), bulbPower: 7.25, bulbIterations: 11, shadows: true, palette: 'ember' };
    packUniforms(w, {
      fractal: 'mandelbulb',
      values,
      map: fractalMap('mandelbulb', values),
      unit: -400,
      clearance: 1.5,
      lastLevel: 90,
      frame: 12,
      position: [1, 2, 3],
      orientation: [0, 0, 0, 1],
      width: 640,
      height: 360,
      screenHeight: 1440,
      resting: true,
      jitter: [0.25, -0.25],
    });
    const f32 = new Float32Array(w.buffer);
    const u32 = new Uint32Array(w.buffer);
    const at = (name: string): number => (offset(name) ?? NaN) / 4;
    expect([...f32.slice(0, 3)]).toEqual([1, 2, 3]);
    expect([...f32.slice(at('cameraForward'), at('cameraForward') + 3)]).toEqual([0, 0, -1]);
    expect([...f32.slice(at('resolution'), at('resolution') + 2)]).toEqual([640, 360]);
    expect(f32[at('bulbPower')]).toBe(7.25);
    expect(u32[at('bulbIterations')]).toBe(11);
    expect(u32[at('shadows')]).toBe(1);
    expect(u32[at('resting')]).toBe(1);
    expect(f32[at('clearance')]).toBe(1.5);
    // Detail is sized for the screen, not for the fewer pixels that a moving frame draws.
    expect(f32[at('pixelSize')]! / f32[at('footprint')]!).toBeCloseTo(4);
    expect(u32[at('lastLevel')]).toBe(90);
    expect(u32[at('palette')]).toBe(1);
    for (const [name, field] of UNIFORMS.fields) {
      if (field.type !== 'u32') expect(Number.isFinite(f32[at(name)]), name).toBe(true);
    }
  });
});
