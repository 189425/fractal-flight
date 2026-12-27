import type { Offset } from '../deep/location';
import flights from './flights.json';
import type { Track } from './track';

/**
 * One flight for every fractal, filed under its id, and for every preset,
 * under its name. They are planned by tools/flights, which knows the shapes:
 * the same flight around a different shape would run into it.
 */
export function showcaseTrack(key: string): Track | null {
  const flight = (flights as Readonly<Record<string, { readonly focus: number[]; readonly knots: number[] }>>)[key];
  return flight ? { focus: unpackFocus(flight.focus), knots: flight.knots } : null;
}

/** A position, then steps on from there with the power of two that each is multiplied by. */
export function unpackFocus(numbers: readonly number[]): Offset[] {
  const [x = 0, y = 0, z = 0] = numbers;
  const focus: Offset[] = [{ vector: [x, y, z], exponent: 0 }];
  for (let i = 3; i + 3 < numbers.length; i += 4) {
    focus.push({ vector: [numbers[i]!, numbers[i + 1]!, numbers[i + 2]!], exponent: numbers[i + 3]! });
  }
  return focus;
}

export const packFocus = (focus: readonly Offset[]): number[] =>
  focus.flatMap(({ vector, exponent }, i) => (i === 0 ? vector : [...vector, exponent]));
