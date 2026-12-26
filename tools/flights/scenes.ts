import type { Vec3 } from '../../src/camera/math';
import { FRACTAL_IDS } from '../../src/params/fractals';
import { PRESETS } from '../../src/params/presets';
import type { Scene } from '../../src/params/store';
import type { Style } from './plan';

export interface Showpiece {
  /** What the flight is filed under: the fractal's id or the preset's name. */
  readonly key: string;
  readonly scene: Scene;
  readonly style: Style;
  /** The point it dives towards, picked by eye from what `search` came up with. */
  readonly focus: Vec3 | null;
}

/** Around the whole shape, down along its surface, a long dive, and all the way back out. */
const dive = (octaves: number): Style['profile'] => [
  [0, 0],
  [10, 0.55],
  [30, 0.15],
  [42, -1.7],
  [52, -2.6],
  [90, -octaves],
  [95, -octaves],
  [114, 0.4],
  [120, 0],
];

/** For scenes that open close to the surface: straight down from there, then out to see it all. */
const plunge = (octaves: number): Style => ({
  profile: [
    [0, 0],
    [8, -1.6],
    [16, -2.4],
    [54, -octaves],
    [59, -octaves],
    [79, -1.2],
    [91, 0.35],
    [104, 0.6],
    [120, 0.45],
  ],
  sweep: [9, 6],
  open: true,
});

/** For smooth shapes, which stretch into plain stripes further down: in and out of the folds, twice. */
const wander: Style = {
  profile: [
    [0, 0],
    [9, 0.5],
    [24, 0],
    [38, -2.4],
    [52, -5.5],
    [62, -5.5],
    [74, -1.6],
    [84, -2.6],
    [94, -3],
    [111, 0.4],
    [120, 0],
  ],
  sweep: [11, 9],
};

const standard = (octaves: number): Style => ({ profile: dive(octaves), sweep: [10, 6] });

const STYLES: Readonly<Record<string, Style>> = {
  mandelbulb: standard(24),
  mandelbox: standard(33),
  sierpinski: standard(25),
  julia: wander,
  'Folded silk': wander,
  'Bone china': wander,
  Magma: standard(24),
  'Twisted lace': standard(23),
  'Reef garden': plunge(29),
  'Circuit city': plunge(29),
  'Frozen city': plunge(29),
  'Ice corridor': plunge(29),
  // Its surface never holds still, so this one stays above it.
  'Breathing bulb': {
    profile: [[0, 0], [20, 0.5], [45, -0.9], [70, -0.4], [95, -1.1], [112, 0.4], [120, 0]],
    sweep: [10, 8],
  },
};

const FOCI: Readonly<Record<string, Vec3>> = {
  mandelbulb: [0.14802878647229614, -0.11191342788133514, 1.02961294279772],
  mandelbox: [3.21571851749719, 1.6111994385130977, 5.719318425578654],
  menger: [-0.05902882291513392, 1.000000000341207, -0.3620175208307818],
  julia: [0.10457127284509693, -0.2577761462202557, 0.8405004862044483],
  sierpinski: [-0.03513398265315087, -0.7538839728233953, 0.2187500106136797],
  'Breathing bulb': [0.8363660008875836, 0.13660286511845454, 0.34280256339229465],
  'Reef garden': [0.697306306510082, 0.2718853752321872, 0.7915305893041444],
  Magma: [0.2798305317229955, 0.6947024511437772, -0.09601648944856175],
  'Orchid cavern': [0.28412060973914655, -0.1978691323613392, 0.9426110494035879],
  'Circuit city': [0.8558978863357386, 5.30955049153233, 2.688241422694063],
  'Frozen city': [3.3714650464312244, -0.20176707964129245, 5.9663804535410065],
  'Carved amber': [-0.23084299828991398, 0.465051865732568, 2.0000000008818155],
  'Ice corridor': [0.08854766577446688, -0.3333333328440456, -0.5432418650589053],
  Barnacles: [0.03341922851431779, 1.001402651901422, 0.18522192670109375],
  'Folded silk': [0.21276787081554338, 0.10851438323053508, 0.5162635203378272],
  'Bone china': [0.6251209059422173, -0.039388722803338716, -0.5769469895200827],
  'Twisted lace': [1.170901309642674, 0.6206068080683897, 0.45957948388750863],
};

export const SHOWPIECES: readonly Showpiece[] = [
  ...FRACTAL_IDS.map((id) => ({ key: id as string, scene: { fractal: id, params: {} } })),
  ...PRESETS.map((p) => ({ key: p.name, scene: p.scene })),
].map((s) => ({ ...s, style: STYLES[s.key] ?? standard(29), focus: FOCI[s.key] ?? null }));
