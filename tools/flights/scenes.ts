import { FRACTAL_IDS } from '../../src/params/fractals';
import { PRESETS } from '../../src/params/presets';
import type { Scene } from '../../src/params/store';
import { unpackFocus } from '../../src/showcase/flights';
import type { Style } from './plan';
import type { Focus } from './shape';

export interface Showpiece {
  /** What the flight is filed under: the fractal's id or the preset's name. */
  readonly key: string;
  readonly scene: Scene;
  readonly style: Style;
  /** The point it dives towards, picked by eye from what `search` came up with. */
  readonly focus: Focus | null;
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

/** Down through one scale after another, and staying there. */
const plummet = (octaves: number, seconds = 120): Style => ({
  profile: [
    [0, 0],
    [8, 0.5],
    [20, 0.1],
    [30, -1.7],
    [36, -3.2],
    [seconds - 9, -octaves],
    [seconds, -octaves - 1],
  ],
  sweep: [10, 6],
  open: true,
});

/** All the way down, a look around, and all the way up again. */
const roundTrip = (octaves: number): Style => ({
  profile: [
    [0, 0],
    [7, 0.4],
    [16, -0.6],
    [22, -2.6],
    [61, -octaves],
    [67, -octaves],
    [107, -1.4],
    [115, 0.4],
    [120, 0],
  ],
  sweep: [10, 6],
});

/** From deep inside, ever further back, until the whole shape is in view. */
const ascent = (octaves: number): Style => ({ ...plummet(octaves), rising: true });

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
  'Coral abyss': plummet(150),
  'Overgrown strata': plummet(150),
  'Violet canyon': roundTrip(75),
  'Snow crystal': roundTrip(85),
  // As many powers of two as from the size of the universe down to the Planck length.
  'Old masonry': plummet(205, 130.5),
  'Endless scaffold': ascent(140),
  'Glowing web': ascent(130),
  'Dragon hide': plummet(100),
  // Its surface never holds still, so this one stays above it.
  'Breathing bulb': {
    profile: [[0, 0], [20, 0.5], [45, -0.9], [70, -0.4], [95, -1.1], [112, 0.4], [120, 0]],
    sweep: [10, 8],
  },
};

/** Three coordinates, then smaller steps from there: three more, times two to the power of the fourth. */
const FOCI: Readonly<Record<string, readonly number[]>> = {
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
  'Coral abyss': [
    1.0866574118559869, -2.129923418841773, 4.714163026889363,
    -2.4003882996112655, -0.7356981121278791, -2.4217791366213026, -41,
    -2.637214089483385, -0.9924157383461533, -2.6269804239203713, -82,
    -2.0632192065050483, -0.6560051940649304, -2.1533968178230203, -123,
  ],
  'Overgrown strata': [
    -0.10904177199230648, -1.8545837723902565, 5.182041768338181,
    0.00636090981596179, -3.815612601841674, 0.039093534269676544, -41,
    -0.015417133698992875, -4.767739587171735, 0.07672464588083704, -82,
    0.08949160660773417, -4.0193654399174, 0.0883815679047714, -123,
  ],
  'Violet canyon': [
    2.1235542838504227, 0.6731081892510739, 4.950075059111536,
    1.3301366275723088, -0.2144266762563706, -3.999777637754809, -41,
  ],
  'Snow crystal': [
    -3.1871657753987925, -3.9999998348047474, 0.2673872848812417,
    -5.007144050800288, 0.04136816850980831, -0.04807420086674261, -41,
    -3.4008057030344703, -0.42691022382273525, -0.1263046428047372, -82,
  ],
  'Old masonry': [
    0.7847034211377357, 0.07403320411432489, 1.0372450841276941,
    -0.2237968076665796, -0.9493439962019538, 0.22247445705047186, -41,
    -0.4766214217817644, -1.5024835817832407, 0.5026483806853531, -83,
    -0.3666702705448827, -1.194176901624334, 0.5701521000684505, -124,
    -0.517419110224364, -1.236607948270416, 0.6697946382166059, -165,
    -0.5053239956452689, -0.9542640563353134, 0.707264854498064, -207,
  ],
  'Endless scaffold': [
    0.7321702902832037, 0.13252337103070455, 0.9832553384067566,
    2.840890862773958e-12, -1.2251651346541843, 0.013859720845644428, -42,
    0.08342933618189671, -1.257688394638691, 0.6381950566965241, -83,
    0.06528493182398896, -0.4884052093198079, 1.1538744486795325, -124,
  ],
  'Glowing web': [
    -0.37508427085904783, 0.4156104288494392, -0.2511838917028118,
    -1.2101743548473949, -0.8833503761889392, -0.41040205369539456, -41,
    -1.0345535114705227, -0.9735841310343611, -0.3324400265525019, -83,
    -0.9407601329243198, -0.7749705383754342, -1.2855900357626437, -124,
  ],
  'Dragon hide': [
    -0.2979993099487478, 0.3918480031021335, 0.8159746492387203,
    -5.492616030356821, -0.6371379582785328, -5.247344076858642, -41,
    -7.2141662394857216, -1.4560206208871849, -4.001216911869601, -82,
  ],
};

export const SHOWPIECES: readonly Showpiece[] = [
  ...FRACTAL_IDS.map((id) => ({ key: id as string, scene: { fractal: id, params: {} } })),
  ...PRESETS.map((p) => ({ key: p.name, scene: p.scene })),
].map(({ key, scene }: { readonly key: string; readonly scene: Scene }) => {
  const { pose, ...rest } = scene;
  const style = STYLES[key] ?? standard(29);
  const focus = FOCI[key];
  // A rising flight ends where the fractal is usually seen from. Its scene opens where the flight begins.
  return { key, scene: pose && !style.rising ? { ...rest, pose } : rest, style, focus: focus ? unpackFocus(focus) : null };
});
