// Upscales the rendered image to the canvas and encodes it for the display.

struct Present {
  source: vec2f, // rendered size; the image fills the texture's top-left corner
  canvas: vec2f,
}

@group(0) @binding(0) var<uniform> present: Present;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var bilinear: sampler;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

fn tap(x: f32, y: f32) -> vec3f {
  let at = clamp(vec2f(x, y), vec2f(0.5), present.source - 0.5);
  return textureSampleLevel(image, bilinear, at / vec2f(textureDimensions(image)), 0.0).rgb;
}

// Catmull-Rom in nine bilinear taps: sharper than bilinear, without blur.
fn bicubic(at: vec2f) -> vec3f {
  let center = floor(at - 0.5) + 0.5;
  let f = at - center;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let a = center - 1.0;
  let b = center + w2 / w12;
  let c = center + 2.0;
  return (tap(a.x, a.y) * w0.x + tap(b.x, a.y) * w12.x + tap(c.x, a.y) * w3.x) * w0.y +
         (tap(a.x, b.y) * w0.x + tap(b.x, b.y) * w12.x + tap(c.x, b.y) * w3.x) * w12.y +
         (tap(a.x, c.y) * w0.x + tap(b.x, c.y) * w12.x + tap(c.x, c.y) * w3.x) * w3.y;
}

fn encode(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

@fragment
fn fs(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  var color: vec3f;
  if (all(present.source == present.canvas)) {
    color = textureLoad(image, vec2u(frag.xy), 0).rgb;
  } else {
    color = bicubic(frag.xy * present.source / present.canvas);
  }
  // Half a step of ordered noise hides banding in the sky and fog.
  let noise = fract(52.9829189 * fract(dot(frag.xy, vec2f(0.06711056, 0.00583715)))) - 0.5;
  return vec4f(encode(clamp(color, vec3f(0.0), vec3f(1.0))) + noise / 255.0, 1.0);
}
