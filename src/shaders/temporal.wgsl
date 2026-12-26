// Builds the picture on screen out of the last few frames.
//
// While moving, each frame is drawn at a lower resolution, a fraction of a
// pixel off from the one before. Every screen pixel looks up where its surface
// was in the previous picture and blends the new samples in. Each one counts by
// how close it landed, measured in pixels of the screen, so detail finer than the
// frames drawn builds up within a few of them. The picture's alpha holds how much
// each pixel has seen. It then encodes the result for the display.

// The Blend struct is generated from gpu/blend.ts.

@group(0) @binding(0) var<uniform> b: Blend;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var last: texture_2d<f32>;
@group(0) @binding(3) var bilinear: sampler;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

// Catmull-Rom in five bilinear taps (the corners hardly count): sharper than bilinear.
fn sampleLast(at: vec2f) -> vec3f {
  let size = b.canvas;
  let center = floor(at - 0.5) + 0.5;
  let f = at - center;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let p0 = (center - 1.0) / size;
  let p12 = (center + w2 / w12) / size;
  let p3 = (center + 2.0) / size;
  let a = w12.x * w0.y;
  let c = w0.x * w12.y;
  let d = w12.x * w12.y;
  let e = w3.x * w12.y;
  let g = w12.x * w3.y;
  let sum = textureSampleLevel(last, bilinear, vec2f(p12.x, p0.y), 0.0).rgb * a +
            textureSampleLevel(last, bilinear, vec2f(p0.x, p12.y), 0.0).rgb * c +
            textureSampleLevel(last, bilinear, p12, 0.0).rgb * d +
            textureSampleLevel(last, bilinear, vec2f(p3.x, p12.y), 0.0).rgb * e +
            textureSampleLevel(last, bilinear, vec2f(p12.x, p3.y), 0.0).rgb * g;
  return max(sum / (a + c + d + e + g), vec3f(0.0));
}

fn toYcc(c: vec3f) -> vec3f {
  return vec3f(dot(c, vec3f(0.25, 0.5, 0.25)), 0.5 * (c.r - c.b), dot(c, vec3f(-0.25, 0.5, -0.25)));
}

fn toRgb(c: vec3f) -> vec3f {
  return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

fn encode(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

/// How sharply samples count: in rendered pixels to fill in new surfaces, in pixels
/// of the screen for the picture itself.
const SOFT = 2.3;
const SHARP = 1.4;
/// What a pixel sees per frame at full resolution.
const SEEN = 3.14159 / SHARP;
/// Weight of the soft guess where nothing has been seen yet.
const GUESS = 0.2;
/// What a finished still image counts for when the view starts to move.
const FINISHED = 16.0;

/// How much of what a pixel saw it keeps while the view moves. More is steadier,
/// but smears where the old picture no longer fits.
fn memory(scale: f32) -> f32 {
  let share = mix(0.025, 0.14, scale); // of the newest frame
  return SEEN * scale * scale * (1.0 - share) / share;
}

struct Output {
  @location(0) screen: vec4f,
  @location(1) kept: vec4f,
}

fn finish(color: vec3f, pixel: vec2f) -> vec4f {
  // Half a step of ordered noise hides banding in the sky and fog.
  let noise = fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715)))) - 0.5;
  return vec4f(encode(clamp(color, vec3f(0.0), vec3f(1.0))) + noise / 255.0, 1.0);
}

@fragment
fn fs(@builtin(position) frag: vec4f) -> Output {
  let scale = b.source / b.canvas;
  let at = frag.xy * scale; // this pixel, in rendered pixels
  let nearest = clamp(floor(at - b.jitter), vec2f(0.0), b.source - 1.0);

  // New samples around it, weighted by how close they landed.
  var sum = vec3f(0.0);
  var weights = 0.0;
  var spreads = 0.0;
  var mean = vec3f(0.0);
  var square = vec3f(0.0);
  var closest = 0.0;
  var sharp = vec3f(0.0);
  var landed = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let cell = clamp(nearest + vec2f(f32(x), f32(y)), vec2f(0.0), b.source - 1.0);
      let texel = textureLoad(image, vec2u(cell), 0);
      let color = toYcc(texel.rgb);
      let away = cell + 0.5 + b.jitter - at;
      let w = exp(-SOFT * dot(away, away));
      let close = exp(-SHARP * dot(away / scale, away / scale));
      // Wider, but still fading towards the edge, so the limits below change smoothly across the screen.
      let wide = exp(-0.8 * dot(away, away));
      sum += color * w;
      weights += w;
      sharp += color * close;
      landed += close;
      spreads += wide;
      mean += color * wide;
      square += color * color * wide;
      closest = max(closest, texel.a);
    }
  }
  let fresh = sum / max(weights, 1e-4);
  mean /= spreads;
  let spread = sqrt(max(square / spreads - mean * mean, vec3f(0.0)));

  // Where this surface was on screen a frame ago.
  let ndc = (frag.xy * 2.0 - b.canvas) / b.canvas.y;
  let rd = normalize(b.forward + (ndc.x * b.right - ndc.y * b.up) * b.tanHalfFov);
  let old = rd + b.moved * closest;
  let depth = dot(old, b.oldForward);
  let oldNdc = vec2f(dot(old, b.oldRight), -dot(old, b.oldUp)) / (max(depth, 1e-6) * b.oldTanHalfFov);
  let oldAt = (oldNdc * b.canvas.y + b.canvas) * 0.5;
  let seen = depth > 0.0 && all(oldAt > vec2f(0.0)) && all(oldAt < b.canvas);

  var past = vec3f(0.0);
  var known = 0.0;
  if (b.rested > 0.0) {
    // Nothing moves, so what was seen stays right. Only the first frame forgets a
    // part, because the picture was a little smeared by the way here.
    let kept = textureLoad(last, vec2u(frag.xy), 0);
    past = toYcc(kept.rgb);
    known = min(kept.a, select(1e3, 0.5 * memory(scale.y), b.rested < 1.5));
  } else if (seen && b.history > 0.0) {
    // The old color may be out of date; keep it within what the new samples allow.
    let kept = toYcc(sampleLast(oldAt));
    let low = min(mean - 1.25 * spread, fresh);
    let high = max(mean + 1.25 * spread, fresh);
    past = clamp(kept, low, high);
    known = min(textureSampleLevel(last, bilinear, oldAt / b.canvas, 0.0).a, memory(scale.y));
  }
  let guess = GUESS * exp(-4.0 * known);
  let total = known + landed + guess;
  let rgb = max(toRgb((past * known + sharp + fresh * guess) / total), vec3f(0.0));
  return Output(finish(rgb, frag.xy), vec4f(rgb, total));
}

// Shows a finished picture, fading from the moving image to the still one.
@fragment
fn show(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  let still = textureLoad(image, vec2u(frag.xy), 0).rgb;
  let moving = textureLoad(last, vec2u(frag.xy), 0).rgb;
  return finish(mix(moving, still, b.still), frag.xy);
}

// Copies the picture on screen into the other image: the still one starts from
// the moving one and the other way round, so neither change shows.
@fragment
fn copy(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  let still = textureLoad(image, vec2u(frag.xy), 0).rgb;
  let moving = textureLoad(last, vec2u(frag.xy), 0).rgb;
  return vec4f(mix(moving, still, b.still), FINISHED);
}
