// Shared by the image pass and the camera probe, so both see the same surface.
// The Uniforms struct is generated from the parameter schema (gpu/frame.ts),
// and `map` comes from one file in fractals/.

@group(0) @binding(0) var<uniform> u: Uniforms;

const NO_TRAP = vec4f(1e10);

// Iterating shrinks the remaining detail by the growth of the derivative.
// `map` stops once that detail falls below what the caller can resolve, so
// distant surfaces cost fewer iterations and close ones get more detail.
var<private> growthLimit: f32 = 1e18;

fn resolveTo(size: f32) {
  growthLimit = 2.0 * u.bound / size;
}

fn de(p: vec3f) -> f32 {
  // Far outside, the bounding sphere is a cheaper and safer lower bound.
  let outside = length(p) - u.bound;
  if (outside > 0.5 * u.bound) {
    return outside;
  }
  var trap = NO_TRAP;
  return map(p, &trap);
}

// Tetrahedron gradient: four samples instead of six. Not normalized.
fn gradient(p: vec3f, h: f32) -> vec3f {
  let k = vec2f(1.0, -1.0);
  return k.xyy * de(p + k.xyy * h) +
         k.yyx * de(p + k.yyx * h) +
         k.yxy * de(p + k.yxy * h) +
         k.xxx * de(p + k.xxx * h);
}
