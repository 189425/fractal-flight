// The full-screen pass: sphere tracing, normals, lighting and color.

const STEP_CAP = 512u; // a frame that runs too long can reset the GPU
const SHADOW_STEP_CAP = 40u;
const OVERSTEP = 1.5; // how far past each distance bound to try first
const KEY_COLOR = vec3f(1.0, 0.94, 0.86);

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

// Surface threshold at distance t: about one pixel's footprint.
fn threshold(t: f32) -> f32 {
  return max(u.pixelSize * u.detail * t, u.minEpsilon);
}

struct Trace {
  hit: bool,
  t: f32,
  steps: f32, // fractional, so shading based on it has no bands
  halo: f32,  // 0 when the ray came close to the surface, 1 when it stayed clear
}

fn march(ro: vec3f, rd: vec3f, near: f32, far: f32, reach: f32) -> Trace {
  var out = Trace(false, near, 0.0, 1.0);
  var t = near;
  var previous = 1e10;
  var stride = 0.0;
  var relax = OVERSTEP;
  for (var i = 0u; i < STEP_CAP; i++) {
    if (i >= u.maxSteps) {
      break;
    }
    let eps = threshold(t);
    resolveTo(eps);
    let d = de(ro + rd * t);
    // Two neighbouring free spheres that don't touch may have skipped a surface.
    // Go back to the edge of the last one and stop overstepping.
    if (relax > 1.0 && d + previous < stride) {
      t -= stride - stride / relax;
      stride = 0.0;
      relax = 1.0;
      continue;
    }
    if (d < eps) {
      out.hit = true;
      out.t = t;
      out.steps = f32(i) - 1.0 + clamp((previous - eps) / max(previous - d, 1e-12), 0.0, 1.0);
      return out;
    }
    out.halo = min(out.halo, d / max(min(0.3 * t, reach), 1e-9));
    previous = d;
    stride = max(d * u.stepScale * relax, eps);
    t += stride;
    if (t > far) {
      return out;
    }
  }
  // Out of steps while grazing a surface: closer to a hit than to open sky.
  out.hit = true;
  out.t = t;
  out.steps = f32(u.maxSteps);
  return out;
}

// Shadows cost as much as everything else together, so moving frames take a few
// coarse steps and the still image takes many fine ones.
fn shadow(p: vec3f, l: vec3f, eps: f32) -> f32 {
  let resting = u.resting != 0u;
  let start = eps * select(8.0, 4.0, resting);
  let steps = select(12u, SHADOW_STEP_CAP, resting);
  let growth = select(0.15, 0.04, resting);
  let blur = select(0.08, 0.02, resting);
  var light = 1.0;
  var t = start;
  let b = dot(p, l);
  let exit = -b + sqrt(max(b * b - dot(p, p) + u.bound * u.bound, 0.0));
  for (var i = 0u; i < SHADOW_STEP_CAP; i++) {
    if (i >= steps) {
      break;
    }
    resolveTo(max(eps, t * blur));
    let d = de(p + l * t);
    light = min(light, 14.0 * d / t);
    if (light < 0.05) {
      return 0.0;
    }
    t += max(d, eps + t * growth);
    if (t > exit) {
      break;
    }
  }
  return light * light * (3.0 - 2.0 * light);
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

fn surfaceColor(ro: vec3f, rd: vec3f, trace: Trace) -> vec3f {
  let eps = threshold(trace.t);
  let p = ro + rd * trace.t;
  resolveTo(eps * 0.25); // finer than the march, so normals stay clean
  let slope = gradient(p, eps);
  let slopeLength = length(slope);
  let n = select(-rd, slope / max(slopeLength, 1e-20), slopeLength > 1e-20);

  var trap = NO_TRAP;
  _ = map(p, &trap);
  let radial = sqrt(trap.w);
  let planar = dot(trap.xyz, vec3f(0.9, 0.6, 1.3));
  let albedo = palette(mix(radial, planar, u.trapMix) * u.paletteScale * 0.8 + u.paletteShift);

  let occlusion = exp2(-u.aoStrength * max(trace.steps - 8.0, 0.0) / 32.0);
  let l = u.lightDirection;
  let facing = dot(n, l);
  var key = max(facing, 0.0) * u.lightStrength;
  if (u.shadows != 0u && key > 0.0) {
    key *= shadow(p + n * eps * 2.0, l, eps);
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

fn shade(ro: vec3f, rd: vec3f) -> vec3f {
  let sky = skyColor(rd);
  // Only march inside the bounding sphere, widened so the glow fades out within it.
  let reach = 0.35 * u.bound;
  let outer = u.bound + reach;
  let b = dot(ro, rd);
  let h = b * b - dot(ro, ro) + outer * outer;
  if (h <= 0.0) {
    return sky;
  }
  let far = -b + sqrt(h);
  if (far <= 0.0) {
    return sky;
  }
  let trace = march(ro, rd, max(-b - sqrt(h), 0.0), far, reach);

  if (!trace.hit) {
    let clearance = 1.0 - clamp(trace.halo, 0.0, 1.0);
    return sky + u.glowColor * u.glow * pow(clearance, 7.0);
  }
  let color = surfaceColor(ro, rd, trace);
  let depth = trace.t / u.bound;
  let haze = 1.0 - exp(-u.fog * depth * depth);
  return mix(color, sky, haze) + u.glowColor * u.glow * 0.3 * pow(min(trace.steps / 160.0, 1.0), 2.0);
}

// ACES filmic fit (Narkowicz). Output is linear, 0 to 1.
fn tonemap(x: vec3f) -> vec3f {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

@fragment
fn fs(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  let ndc = ((frag.xy + u.jitter) * 2.0 - u.resolution) / u.resolution.y;
  let rd = normalize(u.cameraForward + (ndc.x * u.cameraRight - ndc.y * u.cameraUp) * u.tanHalfFov);
  return vec4f(tonemap(shade(u.cameraPosition, rd) * exp2(u.exposure)), 1.0);
}
