import { PALETTES } from './palettes';

/**
 * The one list of controls. The panel, the uniform buffer, presets, shared
 * links and animation are all generated from it. To add a control, add an
 * entry here and read `u.<id>` in the shader.
 */

export type FractalId = 'mandelbulb' | 'mandelbox' | 'menger' | 'julia' | 'sierpinski';
export type Group = 'shape' | 'quality' | 'look';

interface Common {
  /** Also the field name in the WGSL uniform struct. */
  readonly id: string;
  readonly label: string;
  readonly group: Group;
  /** Omitted when the control applies to every fractal. */
  readonly fractal?: FractalId;
  /**
   * Set for controls that tune this machine rather than the picture. They stay
   * on the CPU: no uniform field, and never part of a link or preset.
   */
  readonly local?: true;
}

export interface NumberParam extends Common {
  readonly type: 'number';
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly default: number;
  /** Whole numbers only; packed as u32 instead of f32. */
  readonly integer?: true;
}

export interface BoolParam extends Common {
  readonly type: 'bool';
  readonly default: boolean;
}

export interface ChoiceParam extends Common {
  readonly type: 'choice';
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly default: string;
}

export type ParamDef = NumberParam | BoolParam | ChoiceParam;

const PARAMS = [
  // Mandelbulb
  { id: 'bulbPower', label: 'Power', type: 'number', group: 'shape', fractal: 'mandelbulb', min: 1.5, max: 16, step: 0.01, default: 8 },
  { id: 'bulbIterations', label: 'Iterations', type: 'number', integer: true, group: 'shape', fractal: 'mandelbulb', min: 2, max: 16, step: 1, default: 8 },
  { id: 'bulbBailout', label: 'Bailout', type: 'number', group: 'shape', fractal: 'mandelbulb', min: 1.2, max: 8, step: 0.1, default: 3 },
  { id: 'bulbTheta', label: 'Theta phase', type: 'number', group: 'shape', fractal: 'mandelbulb', min: -180, max: 180, step: 0.5, default: 0 },
  { id: 'bulbPhi', label: 'Phi phase', type: 'number', group: 'shape', fractal: 'mandelbulb', min: -180, max: 180, step: 0.5, default: 0 },
  { id: 'bulbRotX', label: 'Rotate X', type: 'number', group: 'shape', fractal: 'mandelbulb', min: -90, max: 90, step: 0.1, default: 0 },
  { id: 'bulbRotY', label: 'Rotate Y', type: 'number', group: 'shape', fractal: 'mandelbulb', min: -90, max: 90, step: 0.1, default: 0 },
  { id: 'bulbRotZ', label: 'Rotate Z', type: 'number', group: 'shape', fractal: 'mandelbulb', min: -90, max: 90, step: 0.1, default: 0 },
  { id: 'bulbJulia', label: 'Julia mix', type: 'number', group: 'shape', fractal: 'mandelbulb', min: 0, max: 1, step: 0.001, default: 0 },
  { id: 'bulbJuliaX', label: 'Julia X', type: 'number', group: 'shape', fractal: 'mandelbulb', min: -1.2, max: 1.2, step: 0.001, default: 0.35 },
  { id: 'bulbJuliaY', label: 'Julia Y', type: 'number', group: 'shape', fractal: 'mandelbulb', min: -1.2, max: 1.2, step: 0.001, default: 0.4 },
  { id: 'bulbJuliaZ', label: 'Julia Z', type: 'number', group: 'shape', fractal: 'mandelbulb', min: -1.2, max: 1.2, step: 0.001, default: -0.25 },

  // Mandelbox
  { id: 'boxScale', label: 'Scale', type: 'number', group: 'shape', fractal: 'mandelbox', min: -3.5, max: 3.5, step: 0.001, default: 2 },
  { id: 'boxIterations', label: 'Iterations', type: 'number', integer: true, group: 'shape', fractal: 'mandelbox', min: 3, max: 24, step: 1, default: 14 },
  { id: 'boxFoldLimit', label: 'Fold limit', type: 'number', group: 'shape', fractal: 'mandelbox', min: 0.4, max: 2, step: 0.001, default: 1 },
  { id: 'boxMinRadius', label: 'Min radius', type: 'number', group: 'shape', fractal: 'mandelbox', min: 0.05, max: 1.2, step: 0.001, default: 0.5 },
  { id: 'boxFixedRadius', label: 'Fixed radius', type: 'number', group: 'shape', fractal: 'mandelbox', min: 0.4, max: 2, step: 0.001, default: 1 },
  { id: 'boxBailout', label: 'Bailout', type: 'number', group: 'shape', fractal: 'mandelbox', min: 10, max: 400, step: 1, default: 100 },
  { id: 'boxRotX', label: 'Rotate X', type: 'number', group: 'shape', fractal: 'mandelbox', min: -90, max: 90, step: 0.1, default: 0 },
  { id: 'boxRotY', label: 'Rotate Y', type: 'number', group: 'shape', fractal: 'mandelbox', min: -90, max: 90, step: 0.1, default: 0 },
  { id: 'boxRotZ', label: 'Rotate Z', type: 'number', group: 'shape', fractal: 'mandelbox', min: -90, max: 90, step: 0.1, default: 0 },

  // Menger sponge
  { id: 'mengerScale', label: 'Scale', type: 'number', group: 'shape', fractal: 'menger', min: 1.6, max: 4, step: 0.001, default: 3 },
  { id: 'mengerIterations', label: 'Iterations', type: 'number', integer: true, group: 'shape', fractal: 'menger', min: 1, max: 14, step: 1, default: 8 },
  { id: 'mengerOffsetX', label: 'Offset X', type: 'number', group: 'shape', fractal: 'menger', min: 0.2, max: 2, step: 0.001, default: 1 },
  { id: 'mengerOffsetY', label: 'Offset Y', type: 'number', group: 'shape', fractal: 'menger', min: 0.2, max: 2, step: 0.001, default: 1 },
  { id: 'mengerOffsetZ', label: 'Offset Z', type: 'number', group: 'shape', fractal: 'menger', min: 0.2, max: 2, step: 0.001, default: 1 },
  { id: 'mengerRotX', label: 'Rotate X', type: 'number', group: 'shape', fractal: 'menger', min: -90, max: 90, step: 0.1, default: 0 },
  { id: 'mengerRotY', label: 'Rotate Y', type: 'number', group: 'shape', fractal: 'menger', min: -90, max: 90, step: 0.1, default: 0 },
  { id: 'mengerRotZ', label: 'Rotate Z', type: 'number', group: 'shape', fractal: 'menger', min: -90, max: 90, step: 0.1, default: 0 },

  // Quaternion Julia
  { id: 'juliaX', label: 'Constant X', type: 'number', group: 'shape', fractal: 'julia', min: -1.2, max: 1.2, step: 0.001, default: -0.291 },
  { id: 'juliaY', label: 'Constant Y', type: 'number', group: 'shape', fractal: 'julia', min: -1.2, max: 1.2, step: 0.001, default: -0.399 },
  { id: 'juliaZ', label: 'Constant Z', type: 'number', group: 'shape', fractal: 'julia', min: -1.2, max: 1.2, step: 0.001, default: 0.339 },
  { id: 'juliaW', label: 'Constant W', type: 'number', group: 'shape', fractal: 'julia', min: -1.2, max: 1.2, step: 0.001, default: 0.437 },
  { id: 'juliaSlice', label: 'W slice', type: 'number', group: 'shape', fractal: 'julia', min: -1, max: 1, step: 0.001, default: 0 },
  { id: 'juliaIterations', label: 'Iterations', type: 'number', integer: true, group: 'shape', fractal: 'julia', min: 3, max: 32, step: 1, default: 14 },
  { id: 'juliaBailout', label: 'Bailout', type: 'number', group: 'shape', fractal: 'julia', min: 2, max: 32, step: 0.1, default: 8 },

  // Sierpinski
  { id: 'sierScale', label: 'Scale', type: 'number', group: 'shape', fractal: 'sierpinski', min: 1.3, max: 3, step: 0.001, default: 2 },
  { id: 'sierIterations', label: 'Iterations', type: 'number', integer: true, group: 'shape', fractal: 'sierpinski', min: 1, max: 22, step: 1, default: 13 },
  { id: 'sierOffset', label: 'Offset', type: 'number', group: 'shape', fractal: 'sierpinski', min: 0.5, max: 1.6, step: 0.001, default: 1 },
  { id: 'sierRotX', label: 'Rotate X', type: 'number', group: 'shape', fractal: 'sierpinski', min: -90, max: 90, step: 0.1, default: 0 },
  { id: 'sierRotY', label: 'Rotate Y', type: 'number', group: 'shape', fractal: 'sierpinski', min: -90, max: 90, step: 0.1, default: 0 },
  { id: 'sierRotZ', label: 'Rotate Z', type: 'number', group: 'shape', fractal: 'sierpinski', min: -90, max: 90, step: 0.1, default: 0 },

  // Quality
  { id: 'endless', label: 'Endless detail', type: 'bool', group: 'quality', default: true },
  { id: 'autoResolution', label: 'Auto resolution', type: 'bool', group: 'quality', local: true, default: true },
  { id: 'targetFps', label: 'Target fps', type: 'number', integer: true, group: 'quality', local: true, min: 30, max: 144, step: 1, default: 60 },
  { id: 'resolutionScale', label: 'Max resolution', type: 'number', group: 'quality', local: true, min: 0.2, max: 1, step: 0.01, default: 1 },
  { id: 'maxSteps', label: 'Max steps', type: 'number', integer: true, group: 'quality', min: 32, max: 512, step: 1, default: 200 },
  { id: 'detail', label: 'Detail (px)', type: 'number', group: 'quality', min: 0.25, max: 4, step: 0.01, default: 0.8 },
  { id: 'stepScale', label: 'Step length', type: 'number', group: 'quality', min: 0.3, max: 1, step: 0.01, default: 0.9 },
  { id: 'shadows', label: 'Soft shadows', type: 'bool', group: 'quality', default: true },
  { id: 'aoStrength', label: 'Occlusion', type: 'number', group: 'quality', min: 0, max: 2, step: 0.01, default: 1 },

  // Look
  { id: 'palette', label: 'Palette', type: 'choice', group: 'look', options: PALETTES, default: 'verdigris' },
  { id: 'paletteScale', label: 'Color spread', type: 'number', group: 'look', min: 0.1, max: 4, step: 0.01, default: 0.7 },
  { id: 'paletteShift', label: 'Color shift', type: 'number', group: 'look', min: 0, max: 1, step: 0.001, default: 0 },
  { id: 'trapMix', label: 'Orbit trap mix', type: 'number', group: 'look', min: 0, max: 1, step: 0.01, default: 0.35 },
  { id: 'lightAzimuth', label: 'Light azimuth', type: 'number', group: 'look', min: -180, max: 180, step: 1, default: 50 },
  { id: 'lightElevation', label: 'Light elevation', type: 'number', group: 'look', min: -90, max: 90, step: 1, default: 42 },
  { id: 'lightStrength', label: 'Light', type: 'number', group: 'look', min: 0, max: 4, step: 0.01, default: 1.5 },
  { id: 'ambient', label: 'Ambient', type: 'number', group: 'look', min: 0, max: 2, step: 0.01, default: 0.7 },
  { id: 'headlight', label: 'Headlight', type: 'number', group: 'look', min: 0, max: 2, step: 0.01, default: 0.25 },
  { id: 'gloss', label: 'Gloss', type: 'number', group: 'look', min: 0, max: 1, step: 0.01, default: 0.35 },
  { id: 'fog', label: 'Fog', type: 'number', group: 'look', min: 0, max: 1, step: 0.01, default: 0.15 },
  { id: 'glow', label: 'Glow', type: 'number', group: 'look', min: 0, max: 1, step: 0.01, default: 0.06 },
  { id: 'sky', label: 'Sky', type: 'number', group: 'look', min: 0, max: 2, step: 0.01, default: 1 },
  { id: 'exposure', label: 'Exposure (EV)', type: 'number', group: 'look', min: -3, max: 3, step: 0.01, default: 0 },
  { id: 'fov', label: 'Field of view', type: 'number', group: 'look', min: 20, max: 120, step: 0.5, default: 60 },
] as const satisfies readonly ParamDef[];

type Entry = (typeof PARAMS)[number];
type ValueOf<D> = D extends { type: 'number' } ? number : D extends { type: 'bool' } ? boolean : string;

export type ParamId = Entry['id'];
export type NumberId = Extract<Entry, { type: 'number' }>['id'];
export type ParamValues = { [D in Entry as D['id']]: ValueOf<D> };
export type ParamValue = number | boolean | string;

export const SCHEMA: readonly (ParamDef & { readonly id: ParamId })[] = PARAMS;

const byId = new Map<string, ParamDef & { readonly id: ParamId }>(SCHEMA.map((p) => [p.id, p]));

export function findParam(id: string): (ParamDef & { readonly id: ParamId }) | undefined {
  return byId.get(id);
}

export function defaults(): ParamValues {
  return Object.fromEntries(SCHEMA.map((p) => [p.id, p.default])) as ParamValues;
}

export function appliesTo(param: ParamDef, fractal: FractalId): boolean {
  return param.fractal === undefined || param.fractal === fractal;
}

/** Removes floating-point residue such as 0.30000000000000004 from a slider's value. */
export function roundToStep(param: ParamDef, value: unknown): unknown {
  if (param.type !== 'number' || typeof value !== 'number') return value;
  const decimals = String(param.step).split('.')[1]?.length ?? 0;
  return Number(value.toFixed(decimals)) || 0; // no -0
}

/**
 * Brings an outside value (a link, a slider, an animation) into the range the
 * shader was written for. Returns undefined when it cannot be read at all.
 */
export function sanitize(param: ParamDef, value: unknown): ParamValue | undefined {
  switch (param.type) {
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
      const bounded = Math.min(Math.max(value, param.min), param.max);
      return param.integer ? Math.round(bounded) : bounded;
    }
    case 'bool':
      return typeof value === 'boolean' ? value : undefined;
    case 'choice':
      return param.options.some((o) => o.id === value) ? (value as string) : undefined;
  }
}
