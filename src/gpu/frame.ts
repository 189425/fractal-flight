import { eulerColumns, radians, rotate, type Quat, type Vec3 } from '../camera/math';
import type { Location } from '../deep/location';
import type { FractalMap } from '../deep/maps';
import { FRACTALS } from '../params/fractals';
import { findPalette, linearRgb, STOPS } from '../params/palettes';
import { SCHEMA, type FractalId, type ParamDef, type ParamValues } from '../params/schema';
import { layoutStruct, structSource, type Field, type UniformWriter } from './layout';

/** Per-frame values computed on the CPU. The schema's parameters follow them. */
const HEADER: readonly Field[] = [
  { name: 'cameraPosition', type: 'vec3f' },
  { name: 'pixelSize', type: 'f32' },
  { name: 'cameraRight', type: 'vec3f' },
  { name: 'tanHalfFov', type: 'f32' },
  { name: 'cameraUp', type: 'vec3f' },
  { name: 'unit', type: 'f32' },
  { name: 'cameraForward', type: 'vec3f' },
  { name: 'bound', type: 'f32' },
  { name: 'lightDirection', type: 'vec3f' },
  { name: 'resting', type: 'u32' },
  { name: 'skyLow', type: 'vec3f' },
  { name: 'perWorld', type: 'f32' },
  { name: 'skyHigh', type: 'vec3f' },
  { name: 'clearance', type: 'f32' },
  { name: 'glowColor', type: 'vec3f' },
  { name: 'bail2', type: 'f32' },
  { name: 'plain2', type: 'f32' },
  { name: 'lastLevel', type: 'u32' },
  { name: 'levelCap', type: 'u32' },
  { name: 'frame', type: 'u32' },
  { name: 'footprint', type: 'f32' },
  { name: 'jitter', type: 'vec2f' },
  { name: 'resolution', type: 'vec2f' },
  { name: 'iterRot', type: 'mat3x3f' },
  { name: 'paletteStops', type: `array<vec4f, ${STOPS}>` },
];

const fieldFor = (p: ParamDef): Field => ({
  name: p.id,
  type: p.type === 'number' && !p.integer ? 'f32' : 'u32',
});

const UNIFORM_PARAMS = SCHEMA.filter((p) => !p.local);
const FIELDS: readonly Field[] = [...HEADER, ...UNIFORM_PARAMS.map(fieldFor)];

export const UNIFORMS = layoutStruct(FIELDS);
export const UNIFORMS_WGSL = structSource('Uniforms', FIELDS);

export interface View {
  readonly fractal: FractalId;
  readonly values: ParamValues;
  readonly map: FractalMap;
  /** Rounded; deep positions only exist as an orbit. */
  readonly position: Vec3;
  readonly orientation: Quat;
  /** The shader measures lengths in units of 2^unit. */
  readonly unit: number;
  /** Distance from the camera to the surface, in those units. */
  readonly clearance: number;
  /** Index of the last point of the camera's orbit. */
  readonly lastLevel: number;
  readonly width: number;
  readonly height: number;
  /** Height of the picture on screen. Detail is sized for its pixels, however few are drawn at a time. */
  readonly screenHeight: number;
  /** Whether this belongs to the still image, which can afford finer work. */
  readonly resting: boolean;
  /** Sub-pixel offset of this sample, in pixels. */
  readonly jitter: readonly [number, number];
  /** Counts up, so that noise differs from frame to frame. */
  readonly frame: number;
}

/** Fills in what follows from where the camera is. */
export function viewFrom(
  { logDistance, orbit, position }: Location,
  unit: number,
  rest: Omit<View, 'position' | 'unit' | 'clearance' | 'lastLevel'>,
): View {
  return { ...rest, position, unit, clearance: 2 ** (logDistance - unit), lastLevel: orbit.last };
}

export function packUniforms(out: UniformWriter, view: View): void {
  const { values, position, orientation, height } = view;
  const info = FRACTALS[view.fractal];
  const tanHalfFov = Math.tan(radians(values.fov) / 2);

  out.vector('cameraPosition', position);
  out.vector('cameraRight', rotate(orientation, [1, 0, 0]));
  out.vector('cameraUp', rotate(orientation, [0, 1, 0]));
  out.vector('cameraForward', rotate(orientation, [0, 0, -1]));
  out.number('tanHalfFov', tanHalfFov);
  out.number('pixelSize', (2 * tanHalfFov) / height);
  out.number('footprint', (2 * tanHalfFov) / view.screenHeight);
  out.number('unit', 2 ** view.unit);
  out.number('perWorld', 2 ** Math.min(-view.unit, 100));
  out.number('clearance', view.clearance);
  out.number('bail2', view.map.bail2);
  out.number('plain2', view.map.plain ** 2);
  out.number('lastLevel', view.lastLevel);
  out.number('levelCap', Math.min(view.map.cap, 0xffffffff));
  out.number('frame', view.frame);
  out.number('bound', info.bound(values));

  const azimuth = radians(values.lightAzimuth);
  const elevation = radians(values.lightElevation);
  out.vector('lightDirection', [
    Math.sin(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
    Math.cos(azimuth) * Math.cos(elevation),
  ]);

  const palette = findPalette(values.palette);
  out.vector('skyLow', linearRgb(palette.sky[0]));
  out.vector('skyHigh', linearRgb(palette.sky[1]));
  out.vector('glowColor', linearRgb(palette.glow));
  out.rows('paletteStops', palette.stops.map((hex) => [...linearRgb(hex), 1]));

  out.number('resting', Number(view.resting));
  out.vector('jitter', view.jitter);
  out.vector('resolution', [view.width, view.height]);
  const [rx, ry, rz] = info.rotation ?? [];
  out.rows('iterRot', rx && ry && rz ? eulerColumns(values[rx], values[ry], values[rz]) : eulerColumns(0, 0, 0));

  for (const p of UNIFORM_PARAMS) {
    const value = values[p.id];
    if (p.type === 'choice') out.number(p.id, p.options.findIndex((o) => o.id === value));
    else out.number(p.id, Number(value));
  }
}
