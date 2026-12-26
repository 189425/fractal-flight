import type { Quat, Vec3 } from '../camera/math';
import type { Offset } from '../deep/location';
import { defaults, findParam, sanitize, SCHEMA, type FractalId, type NumberId, type ParamId, type ParamValue, type ParamValues } from './schema';

/** Swings a number parameter back and forth between two values. */
export interface Oscillation {
  readonly param: NumberId;
  readonly from: number;
  readonly to: number;
  /** Seconds for a full cycle. */
  readonly period: number;
}

export const PERIOD = { min: 1, max: 120 } as const;

export interface Pose {
  readonly position: Vec3;
  readonly orientation: Quat;
  /** Ever smaller steps on from the position, for places too deep for its digits. */
  readonly beyond?: readonly Offset[];
}

/** Everything a link or a preset describes. Parameters left out are at their defaults. */
export interface Scene {
  readonly fractal: FractalId;
  readonly params: Partial<ParamValues>;
  readonly pose?: Pose;
  readonly oscillations?: readonly Oscillation[];
}

/** Current parameter values. `version` goes up on every change, so the frame loop can notice cheaply. */
export class ParamStore {
  fractal: FractalId = 'mandelbulb';
  oscillations: readonly Oscillation[] = [];
  readonly values: ParamValues = defaults();
  version = 0;

  set(id: ParamId, value: unknown): void {
    const param = findParam(id);
    const clean = param && sanitize(param, value);
    if (clean === undefined || this.values[id] === clean) return;
    (this.values as Record<ParamId, ParamValue>)[id] = clean;
    this.version++;
  }

  setOscillations(list: readonly Oscillation[]): void {
    this.oscillations = list;
    this.version++;
  }

  /**
   * Replaces the scene. Controls marked local always keep their values, and
   * `keepQuality` does the same for the rest of the quality group.
   */
  load(scene: Scene, keepQuality: boolean): void {
    this.fractal = scene.fractal;
    for (const p of SCHEMA) {
      if (p.local || (keepQuality && p.group === 'quality')) continue;
      this.set(p.id, scene.params[p.id] ?? p.default);
    }
    this.setOscillations(scene.oscillations ?? []);
  }
}
