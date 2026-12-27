import type { ParamValues } from '../params/schema';

/** Goes up whenever results stop being comparable with older ones. */
export const SUITE = 1;

/** Every view is drawn at this size, whatever the screen, so that devices can be compared. */
export const VIEW_SIZE = [1920, 1080] as const;
export const VIEW_PIXELS = VIEW_SIZE[0] * VIEW_SIZE[1];

/** A still view along a showcase flight. */
export interface ViewTest {
  /** What the flight is filed under. */
  readonly flight: string;
  readonly place: 'whole' | 'surface' | 'deep';
  /** Seconds into the flight. */
  readonly at: number;
}

const along = (flight: string, whole: number, surface: number, deep: number): readonly ViewTest[] => [
  { flight, place: 'whole', at: whole },
  { flight, place: 'surface', at: surface },
  { flight, place: 'deep', at: deep },
];

export const VIEWS: readonly ViewTest[] = [
  ...along('mandelbulb', 0, 44, 90),
  ...along('mandelbox', 0, 44, 90),
  ...along('menger', 0, 44, 90),
  ...along('julia', 0, 38, 57),
  ...along('sierpinski', 0, 44, 90),
];

/** Settings to draw the surface views with again, to see what they cost. */
export const VARIANTS: readonly { readonly name: string; readonly values: Partial<ParamValues> }[] = [
  { name: 'Soft shadows off', values: { shadows: false } },
];

/** Parts of showcase flights, drawn like anyone flying would see them: full screen size, adjusting resolution. */
export const FLIGHTS: readonly { readonly flight: string; readonly from: number }[] = [
  { flight: 'mandelbulb', from: 38 },
  { flight: 'mandelbox', from: 38 },
  { flight: 'menger', from: 38 },
  { flight: 'julia', from: 32 },
  { flight: 'sierpinski', from: 38 },
];

export const FLIGHT_SECONDS = 7;
/** The resolution finds its level in this time, which doesn't count. */
export const SETTLE_SECONDS = 2;
