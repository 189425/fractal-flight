import flights from './flights.json';
import type { Track } from './track';

/**
 * One flight for every fractal, filed under its id, and for every preset,
 * under its name. They are planned by tools/flights, which knows the shapes:
 * the same flight around a different shape would run into it.
 */
export function showcaseTrack(key: string): Track | null {
  const flight = (flights as Readonly<Record<string, { readonly focus: number[]; readonly knots: number[] }>>)[key];
  if (!flight) return null;
  const [x = 0, y = 0, z = 0] = flight.focus;
  return { focus: [{ vector: [x, y, z], exponent: 0 }], knots: flight.knots };
}
