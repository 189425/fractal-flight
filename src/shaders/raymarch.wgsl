// The passes that draw a fractal: `approach` follows whole tiles of pixels most
// of the way to the surface, `march` takes each pixel the rest of the way, and
// `light` colors what it hit. A GPU runs neighboring pixels in lockstep, and
// after a loop that some leave early they stay out of step. Starting over in a
// new pass lines them up again, which makes the lighting several times faster.
//
// Everything here is measured from the camera, in the units of distance.wgsl.
// Lighting looks no further than a few times the distance to what it lights, so
// a surface looks the same at every zoom level and changes smoothly on the way.

const STEP_CAP = 640u; // a frame that runs too long can reset the GPU
const SHADOW_STEP_CAP = 32u;
const TILE = 8.0; // pixels along the side of a tile, as in gpu/renderer.ts
const APPROACH_STEP_CAP = 128u;
const MAX_SLOPE = 0.3; // limits strides to a little under three times the free distance
const HORIZON = 6e13; // the last distance band; what lies beyond has faded into the sky
const KEY_COLOR = vec3f(1.0, 0.94, 0.86);

/// What the pass before found, per tile or pixel: a distance, and how clear of the
/// surface the ray stayed until there. For `light`, 0 means that nothing was hit.
@group(0) @binding(3) var found: texture_2d<f32>;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

// Surface threshold at distance t: about the footprint of a pixel on screen. Moving
// frames draw fewer pixels, but land on others each time, so their detail adds up.
fn threshold(t: f32) -> f32 {
  return u.footprint * u.detail * t;
}

struct Trace {
  hit: bool,
  t: f32,
  halo: f32,  // 0 when the ray came close to the surface, 1 when it stayed clear
}

fn follow(rd: vec3f, near: f32, far: f32, reach: f32, halo: f32) -> Trace {
  var out = Trace(false, near, halo);
  if (near > far) {
    return out;
  }
  // Strides adapt to how the distance has been changing along the ray: parallel to
  // a wall, twice the distance is free (Balint and Valasek, auto-relaxed sphere tracing).
  heading = rd;
  let ease = select(0.01, 0.0, u.resting != 0u);
  var t = near;
  var free = 0.0; // radius known to be empty around t
  var stride = 0.0;
  var slope = -1.0;
  var spent = 0u;
  for (var i = 0u; i < STEP_CAP; i++) {
    if (spent >= u.maxSteps) {
      break;
    }
    let ahead = t + stride;
    if (ahead > far) {
      out.t = ahead;
      return out;
    }
    // While moving, rays that skim along a surface for long settle for a coarser hit.
    let eps = threshold(ahead) * (1.0 + ease * max(f32(spent) - 20.0, 0.0));
    resolveTo(eps);
    let d = de(rd * ahead);
    let clear = d * haste;
    spent++;
    // Two neighbouring free spheres that don't touch may have skipped a surface: try again, shorter.
    if (stride > free + clear) {
      slope = -1.0;
      stride = free;
      continue;
    }
    if (stride > 0.0) {
      slope = mix(slope, clamp((clear - free) / stride, -1.0, 1.0), 0.35);
    }
    t = ahead;
    if (d < eps) {
      out.hit = true;
      out.t = t;
      return out;
    }
    out.halo = min(out.halo, d / min(0.3 * t, reach));
    free = clear * u.stepScale;
    stride = max(2.0 * free / (1.0 - min(slope, MAX_SLOPE)), 0.5 * eps);
    // Long strides cross the scales between a deep view and the open sky. They come for free.
    spent -= select(0u, 1u, stride > 0.2 * t);
  }
  // Out of steps while grazing a surface: closer to a hit than to open sky.
  out.hit = true;
  out.t = t;
  return out;
}

/// Evenly spread noise that changes every frame, so its grain averages out over time.
fn grain(pixel: vec2f) -> f32 {
  let shifted = pixel + 5.588238 * f32(u.frame % 64u);
  return fract(52.9829189 * fract(dot(shifted, vec2f(0.06711056, 0.00583715))));
}

/// Light left over from the sun. Blockers further away than the camera fade out.
fn shadow(x: vec3f, l: vec3f, t: f32, eps: f32, noise: f32) -> f32 {
  let reach = 1.5 * t;
  let steps = select(24u, SHADOW_STEP_CAP, u.resting != 0u);
  let start = 3.0 * eps;
  // Strides that arrive at the far end in the steps there are, if nothing is in the way.
  let growth = pow(reach / start, 1.0 / f32(steps)) - 1.0;
  heading = l;
  var s = start * (1.0 + growth * noise);
  var light = 1.0;
  for (var i = 0u; i < SHADOW_STEP_CAP; i++) {
    if (i >= steps || s > reach) {
      break;
    }
    resolveTo(max(0.5 * eps, s * 0.05));
    let open = 14.0 * de(x + l * s) / s;
    light = min(light, mix(open, 1.0, smoothstep(0.35, 1.0, s / reach)));
    if (light < 0.02) {
      return 0.0;
    }
    s += max(growth * s, open * haste * s / 14.0);
  }
  light = clamp(light, 0.0, 1.0);
  return light * light * (3.0 - 2.0 * light);
}

/// How much sky a point sees: the distance along the normal falls short where walls are close.
fn openness(x: vec3f, n: vec3f, t: f32, eps: f32) -> f32 {
  if (u.aoStrength == 0.0) {
    return 1.0;
  }
  var blocked = 0.0;
  var h = max(0.008 * t, 2.0 * eps);
  for (var i = 0u; i < 4u; i++) {
    resolveTo(h * 0.15);
    blocked += clamp(1.0 - de(x + n * h) / h, 0.0, 1.0);
    h *= 2.7;
  }
  return exp2(-u.aoStrength * 0.62 * blocked);
}

fn palette(x: f32) -> vec3f {
  let at = fract(x) * 6.0;
  let i = u32(at) % 6u;
  return mix(u.paletteStops[i].rgb, u.paletteStops[(i + 1u) % 6u].rgb, smoothstep(0.0, 1.0, fract(at)));
}

fn skyColor(rd: vec3f) -> vec3f {
  let base = mix(u.skyLow, u.skyHigh, smoothstep(-0.6, 0.8, rd.y)) * u.sky;
  let sun = pow(max(dot(rd, u.lightDirection), 0.0), 12.0);
  return base * (1.0 + 0.8 * sun);
}

fn surfaceColor(rd: vec3f, t: f32, noise: f32) -> vec3f {
  let eps = threshold(t);
  let x = rd * t;
  resolveTo(eps * 0.5); // finer than the march, so normals stay clean
  let around = probe(x, eps);
  let slopeLength = length(around.slope);
  let n = select(-rd, around.slope / max(slopeLength, 1e-30), slopeLength > 1e-30);
  let trap = around.trap;
  let radial = sqrt(max(trap.w, 0.0));
  let planar = dot(trap.xyz, vec3f(0.9, 0.6, 1.3));
  let albedo = palette(mix(radial, planar, u.trapMix) * u.paletteScale * 0.8 + u.paletteShift);

  let occlusion = openness(x, n, t, eps);
  let l = u.lightDirection;
  let facing = dot(n, l);
  var key = max(facing, 0.0) * u.lightStrength;
  if (u.shadows != 0u && key > 0.0) {
    key *= shadow(x + n * eps * 2.0, l, t, eps, noise);
  }

  let skyLight = mix(u.skyLow, u.skyHigh, 0.5 + 0.5 * n.y) * 1.6 + vec3f(0.16);
  let grazing = pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
  let halfway = normalize(l - rd);
  let highlight = pow(max(dot(n, halfway), 0.0), 48.0) * 1.6 + grazing * 0.4;

  var color = albedo * key * KEY_COLOR;
  color += albedo * skyLight * u.ambient * occlusion;
  color += albedo * max(dot(n, -rd), 0.0) * u.headlight * occlusion;
  color += KEY_COLOR * highlight * key * u.gloss;
  color += skyColor(reflect(rd, n)) * (0.04 + grazing) * u.gloss * occlusion;
  return color;
}

/// How far from the shape its glow reaches, as a share of its size.
const GLOW_REACH = 0.35;

/// Where a ray runs inside a sphere around the shape: from x to y, empty if x > y.
fn span(rd: vec3f, radius: f32) -> vec2f {
  let ro = u.cameraPosition;
  let b = dot(ro, rd);
  let h = b * b - dot(ro, ro) + radius * radius;
  let half = sqrt(max(h, 0.0));
  if (h <= 0.0 || half - b <= 0.0) {
    return vec2f(1.0, 0.0);
  }
  return vec2f(max(max(-b - half, 0.0) * u.perWorld, 0.5 * u.clearance), min((half - b) * u.perWorld, HORIZON));
}

/// The direction through a point of the image, given in pixels.
fn direction(at: vec2f) -> vec3f {
  let ndc = (at * 2.0 - u.resolution) / u.resolution.y;
  return normalize(u.cameraForward + (ndc.x * u.cameraRight - ndc.y * u.cameraUp) * u.tanHalfFov);
}

/// Follows a cone around all rays of a tile until something gets near it.
@fragment
fn approach(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  let rd = direction(frag.xy * TILE);
  let widening = u.pixelSize * (0.7072 * (TILE + 1.0) + 0.1);
  let reach = GLOW_REACH * u.bound;
  // The sphere is a little larger than the one below, so it holds the outer rays' part of theirs.
  let run = span(rd, (u.bound + reach) * 1.01 + widening * length(u.cameraPosition));
  if (run.x > run.y) {
    return vec4f(0.0, 1.0, 0.0, 0.0);
  }
  heading = rd;
  var t = run.x;
  var halo = 1.0;
  for (var i = 0u; i < APPROACH_STEP_CAP && t < run.y; i++) {
    let radius = widening * t;
    resolveTo(0.5 * radius);
    let d = de(rd * t);
    halo = min(halo, d / min(0.3 * t, reach * u.perWorld));
    if (d < 2.0 * radius) {
      break;
    }
    // No haste here: a whole tile that skips something shows as a block.
    t += (d - radius) * u.stepScale;
  }
  return vec4f(t, halo, 0.0, 0.0);
}

/// The tile's glow, blended into its neighbors' so that no edges show.
fn tileHalo(pixel: vec2f) -> f32 {
  let at = pixel / TILE - 0.5;
  let last = ceil(u.resolution / TILE) - 1.0;
  let f = fract(at);
  let a = vec2u(clamp(floor(at), vec2f(0.0), last));
  let b = vec2u(clamp(floor(at) + 1.0, vec2f(0.0), last));
  let top = mix(textureLoad(found, a, 0).y, textureLoad(found, vec2u(b.x, a.y), 0).y, f.x);
  let bottom = mix(textureLoad(found, vec2u(a.x, b.y), 0).y, textureLoad(found, b, 0).y, f.x);
  return mix(top, bottom, f.y);
}

@fragment
fn march(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  let rd = direction(frag.xy + u.jitter);
  // Only march inside the bounding sphere, widened so the glow fades out within it.
  let reach = GLOW_REACH * u.bound;
  let run = span(rd, u.bound + reach);
  if (run.x > run.y) {
    return vec4f(0.0, 1.0, 0.0, 0.0);
  }
  let start = textureLoad(found, vec2u(frag.xy / TILE), 0).x;
  let trace = follow(rd, max(run.x, start), run.y, reach * u.perWorld, tileHalo(frag.xy));
  return vec4f(select(0.0, trace.t, trace.hit), trace.halo, 0.0, 0.0);
}

// ACES filmic fit (Narkowicz). Output is linear, 0 to 1.
fn tonemap(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

fn shade(rd: vec3f, t: f32, halo: f32, noise: f32) -> vec3f {
  let sky = skyColor(rd);
  if (t == 0.0) {
    let clearance = 1.0 - clamp(halo, 0.0, 1.0);
    return sky + u.glowColor * u.glow * pow(clearance, 7.0);
  }
  let depth = t * u.unit / u.bound;
  let haze = 1.0 - exp(-u.fog * depth * depth) * (1.0 - smoothstep(28.0, 44.0, log2(t)));
  return mix(surfaceColor(rd, t, noise), sky, haze);
}

// Alpha holds the inverse distance, which the temporal pass needs to follow surfaces.
@fragment
fn light(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  let hit = textureLoad(found, vec2u(frag.xy), 0);
  let color = shade(direction(frag.xy + u.jitter), hit.x, hit.y, grain(frag.xy));
  return vec4f(tonemap(color * exp2(u.exposure)), select(0.0, 1.0 / max(hit.x, 1e-4), hit.x > 0.0));
}
