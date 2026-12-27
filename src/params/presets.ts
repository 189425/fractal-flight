import { lookAt, type Vec3 } from '../camera/math';
import { showcaseTrack } from '../showcase/flights';
import { poseOf, sampleTrack } from '../showcase/track';
import type { Pose, Scene } from './store';

export interface Preset {
  readonly name: string;
  readonly scene: Scene & { readonly pose: Pose };
}

const aim = (position: Vec3, target: Vec3): Pose => ({ position, orientation: lookAt(position, target) });

/** Where the scene's own flight begins, for those that rise from the depths. */
const opening = (name: string, otherwise: Pose): Pose => {
  const track = showcaseTrack(name);
  return track ? poseOf(sampleTrack(track, 0)) : otherwise;
};

/** Starting points worth flying from. Quality settings are left as they are. */
export const PRESETS: readonly Preset[] = [
  {
    name: 'Breathing bulb',
    scene: {
      fractal: 'mandelbulb',
      params: { palette: 'verdigris' },
      pose: aim([1.35, 0.75, 1.75], [0, 0, 0]),
      oscillations: [{ param: 'bulbPower', from: 5, to: 9, period: 45 }],
    },
  },
  {
    name: 'Reef garden',
    scene: {
      fractal: 'mandelbulb',
      params: { palette: 'reef', glow: 0.08 },
      pose: {
        position: [0.6680246, 0.379024, 0.8196062],
        orientation: [-0.1449108, -0.6412538, -0.5028623, 0.5611809],
      },
    },
  },
  {
    name: 'Magma',
    scene: {
      fractal: 'mandelbulb',
      params: { bulbPower: 3, bulbIterations: 12, palette: 'ember' },
      pose: aim([1.311, 0.51, 1.165], [0, 0.073, 0]),
    },
  },
  {
    name: 'Orchid cavern',
    scene: {
      fractal: 'mandelbulb',
      params: { bulbPower: 6, bulbJulia: 1, bulbJuliaX: -0.62, bulbJuliaY: 0.42, bulbJuliaZ: 0.3, palette: 'orchid' },
      pose: aim([1.124, 0.592, 1.183], [0, 0, 0]),
    },
  },
  {
    name: 'Circuit city',
    scene: {
      fractal: 'mandelbox',
      params: { boxScale: 2.2, palette: 'ember', fog: 0.4, glow: 0.04 },
      pose: {
        position: [1.393169, 5.844443, 3.126077],
        orientation: [-0.2013801, 0.2889539, 0.06195076, 0.9338703],
      },
    },
  },
  {
    name: 'Frozen city',
    scene: {
      fractal: 'mandelbox',
      params: { boxMinRadius: 0.25, palette: 'glacier', fog: 0.5, glow: 0 },
      pose: {
        position: [2.773277, 0.7528596, 6.39799],
        orientation: [-0.2511274, 0.5820223, 0.7063596, -0.3150257],
      },
    },
  },
  {
    name: 'Carved amber',
    scene: {
      fractal: 'mandelbox',
      params: { boxScale: -1.6, fog: 0 },
      pose: aim([1.784, 1.249, 2.854], [0.357, 0.357, 0]),
    },
  },
  {
    name: 'Ice corridor',
    scene: {
      fractal: 'menger',
      params: { palette: 'glacier', fog: 0.6, glow: 0 },
      pose: aim([0.053, 0.036, 0.928], [0.036, 0.018, -0.714]),
    },
  },
  {
    name: 'Barnacles',
    scene: {
      fractal: 'menger',
      params: { mengerScale: 2.7, mengerRotX: 12, mengerRotY: -9, mengerRotZ: 6 },
      pose: aim([1.427, 1.07, 1.784], [0, 0, 0]),
    },
  },
  {
    name: 'Folded silk',
    scene: {
      fractal: 'julia',
      params: { palette: 'orchid', paletteScale: 1.2 },
      pose: aim([0.847, 0.462, 0.847], [0.077, 0, 0]),
    },
  },
  {
    name: 'Bone china',
    scene: {
      fractal: 'julia',
      params: { juliaX: -0.2, juliaY: 0.8, juliaZ: 0, juliaW: 0, palette: 'bone', glow: 0 },
      pose: aim([1.108, 0.712, 1.266], [0, 0, 0]),
    },
  },
  {
    name: 'Twisted lace',
    scene: {
      fractal: 'sierpinski',
      params: { sierScale: 1.85, sierRotX: 14, sierRotY: -10, sierRotZ: 20, palette: 'spectrum' },
      pose: aim([1.606, 0.892, 1.606], [0, 0, 0]),
    },
  },
  // From here on, the flights go deeper than ordinary numbers reach.
  {
    name: 'Coral abyss',
    scene: {
      fractal: 'mandelbox',
      params: { boxScale: 2.8, boxRotX: 30, boxRotZ: 30, palette: 'reef', fog: 0 },
      pose: aim([6.8, 5, 11.9], [0, -0.7, 0]),
    },
  },
  {
    name: 'Overgrown strata',
    scene: {
      fractal: 'mandelbox',
      params: { boxScale: 2.3, boxMinRadius: 0.3, boxRotY: 12, palette: 'lichen', fog: 0 },
      pose: aim([7, 5, 12.2], [0, -0.6, 0]),
    },
  },
  {
    name: 'Violet canyon',
    scene: {
      fractal: 'mandelbox',
      params: { boxScale: 2.5, boxRotX: 10, boxRotY: 25, palette: 'orchid', fog: 0 },
      pose: aim([6.5, 4.7, 11.2], [0, -0.6, 0]),
    },
  },
  {
    name: 'Snow crystal',
    scene: {
      fractal: 'mandelbox',
      params: { boxScale: 3, boxMinRadius: 0.25, palette: 'glacier', fog: 0 },
      pose: aim([5.8, 4.2, 9.9], [0, -0.5, 0]),
    },
  },
  {
    name: 'Old masonry',
    scene: {
      fractal: 'menger',
      params: { mengerRotX: 8, mengerRotY: 14, fog: 0 },
      pose: aim([1.7, 1.25, 2.5], [0, 0, 0]),
    },
  },
  {
    name: 'Endless scaffold',
    scene: {
      fractal: 'menger',
      params: { mengerScale: 2.6, mengerOffsetZ: 0.5, palette: 'ember' },
      pose: opening('Endless scaffold', aim([1.7, 1.25, 2.5], [0, 0, 0])),
    },
  },
  {
    name: 'Glowing web',
    scene: {
      fractal: 'sierpinski',
      params: { sierRotX: 20, palette: 'spectrum' },
      pose: opening('Glowing web', aim([2.3, 1, 2.1], [0, 0, 0])),
    },
  },
  {
    name: 'Dragon hide',
    scene: {
      fractal: 'mandelbulb',
      params: { palette: 'spectrum' },
      pose: aim([1.4, 0.8, 1.9], [0, 0, 0]),
    },
  },
];
