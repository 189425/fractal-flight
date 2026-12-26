const CURVED = false;

fn stretch() -> f32 {
  // Between -1.1 and 1.1 the map stops expanding and has no usable distance.
  return select(min(u.boxScale, -1.1), max(u.boxScale, 1.1), u.boxScale >= 0.0);
}

fn iterate(p: vec3f, seed: f32, limit: f32, z: ptr<function, vec4f>, grow: ptr<function, f32>, trap: ptr<function, vec4f>) {
  let fold = u.boxFoldLimit;
  let inner = u.boxMinRadius * u.boxMinRadius;
  let fixed2 = u.boxFixedRadius * u.boxFixedRadius;
  let folded = clamp((*z).xyz, vec3f(-fold), vec3f(fold)) * 2.0 - (*z).xyz;
  let r2 = dot(folded, folded);
  keep(trap, vec4f(abs(folded), r2), *grow, limit);
  let k = fixed2 / clamp(r2, inner, max(fixed2, inner));
  let s = stretch();
  *z = vec4f(u.iterRot * (folded * k) * s + p, 0.0);
  *grow = *grow * k * abs(s) + seed;
}

fn nudge(z: vec4f, margin0: vec4f, margin1: vec4f, q: vec3f, limit: f32, near: ptr<function, Near>, trap: ptr<function, vec4f>) {
  let fold = u.boxFoldLimit;
  let inner = u.boxMinRadius * u.boxMinRadius;
  let fixed2 = u.boxFixedRadius * u.boxFixedRadius;
  let scale = (*near).scale;
  var d = (*near).d.xyz;
  d = 2.0 * vec3f(
    clampShift(d.x, margin0.x, margin0.w),
    clampShift(d.y, margin0.y, margin1.x),
    clampShift(d.z, margin0.z, margin1.y),
  ) - d;
  let folded = clamp(z.xyz, vec3f(-fold), vec3f(fold)) * 2.0 - z.xyz;
  let moved = folded + scale * d;
  keep(trap, vec4f(abs(moved), dot(moved, moved)), (*near).grow * scale, limit);

  let c = clamp(dot(folded, folded), inner, max(fixed2, inner));
  let change = clampShift(dot(2.0 * folded + scale * d, d), margin1.z, margin1.w);
  let k = fixed2 / (c + scale * change);
  d = d * k - folded * (k * change / c);
  let s = stretch();
  (*near).d = vec4f(u.iterRot * d * s + q * (*near).seed, 0.0);
  (*near).grow = (*near).grow * k * abs(s) + (*near).seed;
}

fn estimate(z: vec3f, r: f32) -> f32 {
  return r;
}
