/** Color stops per palette. They wrap around, so the last blends into the first. */
export const STOPS = 6;

export interface Palette {
  readonly id: string;
  readonly label: string;
  readonly stops: readonly [string, string, string, string, string, string];
  /** Sky color near the bottom and the top of the view. */
  readonly sky: readonly [string, string];
  readonly glow: string;
}

export const PALETTES = [
  {
    id: 'verdigris',
    label: 'Verdigris',
    stops: ['#2a1710', '#8c4a26', '#d99a5b', '#e9dcc0', '#5fa693', '#1d4f50'],
    sky: ['#1b1f22', '#33464c'],
    glow: '#e8a765',
  },
  {
    id: 'ember',
    label: 'Ember',
    stops: ['#190a0c', '#5c1218', '#c33a1c', '#f59a36', '#ffe3a6', '#7a2a2e'],
    sky: ['#0d0a10', '#2b1a22'],
    glow: '#ff7a2f',
  },
  {
    id: 'glacier',
    label: 'Glacier',
    stops: ['#0c1a2b', '#1f4f79', '#5fa8cf', '#e6f4f7', '#a9c0cf', '#3a4a66'],
    sky: ['#8fa9b8', '#3e6384'],
    glow: '#cfeeff',
  },
  {
    id: 'orchid',
    label: 'Orchid',
    stops: ['#1a0f2e', '#5a2a7a', '#c0529b', '#f7b7a8', '#fbeede', '#4b5fa8'],
    sky: ['#140f22', '#3a2a55'],
    glow: '#ff8fc0',
  },
  {
    id: 'bone',
    label: 'Bone',
    stops: ['#2b2826', '#7b7068', '#c9bcab', '#f3ece0', '#a79a8c', '#4d4641'],
    sky: ['#b9b4ab', '#7d838a'],
    glow: '#fff3da',
  },
  {
    id: 'reef',
    label: 'Reef',
    stops: ['#04222b', '#0b6a72', '#2fbf9f', '#f2e9a0', '#f2795a', '#8a2f55'],
    sky: ['#041a22', '#0d4450'],
    glow: '#5ff0d0',
  },
  {
    id: 'lichen',
    label: 'Lichen',
    stops: ['#20241a', '#4f5f2b', '#a3b04a', '#ebe3b0', '#c98a4b', '#5b3a2a'],
    sky: ['#c4c3a4', '#7c9490'],
    glow: '#f0ffae',
  },
  {
    id: 'spectrum',
    label: 'Spectrum',
    stops: ['#e0403a', '#f0a030', '#d8dc4a', '#36b37a', '#3a78d0', '#8a4ac0'],
    sky: ['#0a0c12', '#1c2333'],
    glow: '#ffffff',
  },
] as const satisfies readonly Palette[];

export function findPalette(id: string): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES[0];
}

/** '#rrggbb' to linear RGB. */
export function linearRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const channel = (shift: number): number => {
    const c = ((n >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [channel(16), channel(8), channel(0)];
}
