// The distance to the fractal, at any depth.
//
// A point near the camera shares the camera's path through the iterations until
// the fractal's stretching has pulled the two apart. The camera's path comes
// from the CPU in double precision (src/deep); here only the difference to it is
// worked out, so single precision is enough at every scale.
//
// Points are offsets from the camera, in units of roughly the camera's own
// distance to the surface. The Uniforms struct is generated from the parameter
// schema (gpu/frame.ts). One file in fractals/ provides `iterate`, `nudge`,
// `estimate` and CURVED, which is false for maps made only of folds, turns and
// scales (and balls turned inside out). Struct layouts match src/deep/jumps.ts.

@group(0) @binding(0) var<uniform> u: Uniforms;

/// The camera's orbit at the start of an iteration, and its signed distances to that iteration's folds.
struct Level {
  z: vec4f,
  margin0: vec4f,
  margin1: vec4f,
}

/// How to get from an offset in space straight to an offset at a later iteration.
struct Jump {
  position: mat3x4f,
  carry: mat3x4f,
  margin0: vec4f,
  margin1: vec4f,
  growCarry: f32,
  growSeed: f32,
  scale: f32,
  seed: f32,
  level: u32,
  next: u32,
  exponent: i32,
  more: u32, // iterations to do one by one after `level`, before the next jump
  trap: vec4f,
  bend: mat3x4f, // for curved maps: second-order part, squares first
  bendMixed: mat3x4f,
}

@group(0) @binding(1) var<storage, read> levels: array<Level>;
@group(0) @binding(2) var<storage, read> jumps: array<Jump>;

const FIRST_BAND = -3;
const LAST_BAND = 46;
const STOPS = 17u;
const NEAR_CAP = 192u; // iterations on an offset
const FAR_CAP = 96u; // iterations on the point itself
const NO_TRAP = vec4f(1e10);
const TRAP_AGE = 12.0;
const TRAP_FADE = 0.04;

/// An offset from the camera's orbit: d * scale. Kept apart, so that offsets
/// far below what an f32 can hold still work.
struct Near {
  d: vec4f,
  scale: f32,
  exponent: i32,
  grow: f32, // growth of lengths since the start, divided by scale
  seed: f32, // what the starting offset adds on every iteration, divided by scale
}

// Iterating shrinks the remaining detail by the growth of the derivative.
// `map` stops once that detail falls below what the caller can resolve, so
// distant surfaces cost fewer iterations and close ones get more detail.
var<private> growthLimit: f32 = 1e18;

fn resolveTo(size: f32) {
  growthLimit = 2.0 * u.bound / size;
}

// Curved maps stretch space unevenly, into strands and sheets. Along them it is
// much further to the surface than across. `map` works out how many times
// further it is in the direction of `heading`.
var<private> heading: vec3f;
var<private> haste: f32 = 1.0;
const MOST_HASTE = 16.0;

fn powerOfTwo(e: i32) -> f32 {
  return select(bitcast<f32>(u32(e + 127) << 23u), 0.0, e < -126);
}

fn exponentOf(x: f32) -> i32 {
  return i32((bitcast<u32>(x) >> 23u) & 255u) - 127;
}

/// clamp(v + d) - clamp(v), given how far v is inside the lower and upper limits.
fn clampShift(d: f32, lower: f32, upper: f32) -> f32 {
  let range = lower + upper;
  let inside = clamp(d, -lower, upper);
  let below = clamp(d + lower, 0.0, range);
  let above = clamp(d - upper, -range, 0.0);
  return select(select(inside, above, upper < 0.0), below, lower < 0.0);
}

/// min(v + d, 0) - min(v, 0): how much further behind a fold plane an offset ends up.
fn behindShift(d: f32, v: f32) -> f32 {
  return select(min(d, -v), min(v + d, 0.0), v >= 0.0);
}

/// Remembers the lowest trap reading. The newest iterations fade in and very old
/// ones fade out, so colors drift instead of popping while the view zooms.
fn keep(trap: ptr<function, vec4f>, reading: vec4f, grow: f32, limit: f32) {
  let age = log2(limit / max(grow, 1e-30));
  *trap = min(*trap, reading + TRAP_FADE * max(age - TRAP_AGE, 0.0) + 0.4 * max(1.5 - age, 0.0));
}

/// Whether the fractal's own rotation is in use. Most are drawn without, and do without its cost.
override TURNED: bool = true;

fn turn(z: vec3f) -> vec3f {
  if (TURNED) {
    return u.iterRot * z;
  }
  return z;
}

fn map(x: vec3f, trap: ptr<function, vec4f>) -> f32 {
  let band = clamp(exponentOf(length(x)), FIRST_BAND, LAST_BAND);
  let unit = powerOfTwo(band);
  let q = x / unit;
  let limit = growthLimit * unit;

  var slot = u32(band - FIRST_BAND);
  var near = Near(jumps[slot].position * q, jumps[slot].scale, jumps[slot].exponent, jumps[slot].growSeed, jumps[slot].seed);
  var n = jumps[slot].level;
  if (CURVED) {
    near.d += jumps[slot].bend * (q * q) + jumps[slot].bendMixed * (q.xxy * q.yzz);
    let along = jumps[slot].position * heading + jumps[slot].bend * (2.0 * q * heading) +
      jumps[slot].bendMixed * (q.xxy * heading.yzz + q.yzz * heading.xxy);
    haste = 1.0 / clamp(length(along) / jumps[slot].growSeed + 1.0 / MOST_HASTE, 1.0 / MOST_HASTE, 1.0);
    // The camera's orbit leads until the offset is a fair part of the point itself.
    *trap = jumps[slot].trap + TRAP_FADE * log2(limit);
    for (var i = 0u; i < NEAR_CAP; i++) {
      let z = levels[n].z;
      if (n >= u.lastLevel || dot(near.d, near.d) * near.scale * near.scale > u.plain2 * dot(z, z)) {
        break;
      }
      nudge(z, vec4f(0.0), vec4f(0.0), q, limit, &near, trap);
      n++;
      if (dot(near.d, near.d) > 1e24) {
        near.exponent += 40;
        near.scale = powerOfTwo(near.exponent);
        near.d *= powerOfTwo(-40);
        near.grow *= powerOfTwo(-40);
        near.seed *= powerOfTwo(-40);
      }
    }
  } else {
    // Folds that cut through the view long before the detail is done, one by one.
    for (var i = 0u; i < STOPS; i++) {
      let next = jumps[slot].next;
      if (next == 0u) {
        break;
      }
      var ignored = NO_TRAP;
      nudge(levels[n].z, jumps[slot].margin0, jumps[slot].margin1, q, limit, &near, &ignored);
      let end = n + jumps[slot].more;
      let magnify = 1.0 / near.scale;
      while (n < end) {
        n++;
        nudge(levels[n].z, levels[n].margin0 * magnify, levels[n].margin1 * magnify, q, limit, &near, &ignored);
      }
      slot = next;
      near.d = jumps[slot].position * q + jumps[slot].carry * near.d.xyz;
      near.grow = near.grow * jumps[slot].growCarry + jumps[slot].growSeed;
      near.scale = jumps[slot].scale;
      near.seed = jumps[slot].seed;
      n = jumps[slot].level;
    }
    *trap = jumps[slot].trap + TRAP_FADE * log2(limit);
  }

  var z = levels[n].z + near.d * near.scale;
  var grow = near.grow * near.scale;
  let seed = near.seed * near.scale;
  let p = u.cameraPosition + q * seed;
  for (var i = 0u; i < FAR_CAP; i++) {
    if (dot(z, z) > u.bail2 || grow > limit || n >= u.levelCap) {
      break;
    }
    iterate(p, seed, limit, &z, &grow, trap);
    n++;
  }
  return estimate(z.xyz, length(z)) / grow * unit;
}

fn de(x: vec3f) -> f32 {
  // Far outside, the bounding sphere is a cheaper and safer lower bound.
  let outside = length(u.cameraPosition + x * u.unit) - u.bound;
  if (outside > 0.5 * u.bound) {
    haste = 1.0;
    return outside * u.perWorld;
  }
  var trap = NO_TRAP;
  return map(x, &trap);
}

struct Surroundings {
  slope: vec3f, // gradient of the distance, not normalized
  trap: vec4f,
}

/// Four samples around a point, at the corners of a tetrahedron.
fn probe(x: vec3f, h: f32) -> Surroundings {
  var out = Surroundings(vec3f(0.0), vec4f(0.0));
  for (var i = 0u; i < 4u; i++) {
    let corner = vec3f(vec3u((i + 3u) >> 1u, i >> 1u, i) & vec3u(1u)) * 2.0 - 1.0;
    var trap = NO_TRAP;
    out.slope += corner * map(x + corner * h, &trap);
    out.trap += 0.25 * trap;
  }
  return out;
}
