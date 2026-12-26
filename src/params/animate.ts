import { findParam, sanitize, type NumberId, type ParamValue, type ParamValues } from './schema';
import type { Oscillation } from './store';

/** Value after `seconds`: a sine that starts midway between the two ends, heading for `to`. */
export function oscillate(o: Oscillation, seconds: number): number {
  const middle = (o.from + o.to) / 2;
  return middle + ((o.to - o.from) / 2) * Math.sin((2 * Math.PI * seconds) / o.period);
}

/** Runs the oscillations on their own clocks and lays the results over the base values. */
export class Animator {
  paused = false;
  private readonly clocks = new Map<NumberId, number>();

  /** Starts all oscillations over. */
  restart(): void {
    this.clocks.clear();
    this.paused = false;
  }

  /** Values to render this frame. The input object is never modified. */
  apply(values: ParamValues, oscillations: readonly Oscillation[], dt: number): ParamValues {
    for (const id of this.clocks.keys()) {
      if (!oscillations.some((o) => o.param === id)) this.clocks.delete(id);
    }
    if (oscillations.length === 0) return values;
    const out: Record<string, ParamValue> = { ...values };
    for (const o of oscillations) {
      const clock = (this.clocks.get(o.param) ?? 0) + (this.paused ? 0 : dt);
      this.clocks.set(o.param, clock);
      const param = findParam(o.param);
      const value = param && sanitize(param, oscillate(o, clock));
      if (value !== undefined) out[o.param] = value;
    }
    return out as ParamValues;
  }
}
