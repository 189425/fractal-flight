const CURVED = false;

fn corner() -> vec3f {
  return vec3f(u.mengerOffsetX, u.mengerOffsetY, u.mengerOffsetZ);
}

fn foldToCorner(start: vec3f) -> vec3f {
  var z = abs(u.iterRot * start);
  // Sort descending, so one corner stands in for all of them.
  if (z.x < z.y) { z = z.yxz; }
  if (z.x < z.z) { z = z.zyx; }
  if (z.y < z.z) { z = z.xzy; }
  return z;
}

fn iterate(p: vec3f, seed: f32, limit: f32, z: ptr<function, vec4f>, grow: ptr<function, f32>, trap: ptr<function, vec4f>) {
  let s = u.mengerScale;
  let shift = corner() * (s - 1.0);
  var w = foldToCorner((*z).xyz);
  keep(trap, vec4f(abs(w - corner() * 0.5), dot(w, w)), *grow, limit);
  w = w * s - shift;
  // Mirror the far half of the edge onto the near one.
  w.z = abs(w.z + 0.5 * shift.z) - 0.5 * shift.z;
  *z = vec4f(w, 0.0);
  *grow *= s;
}

fn nudge(z: vec4f, margin0: vec4f, margin1: vec4f, q: vec3f, limit: f32, near: ptr<function, Near>, trap: ptr<function, vec4f>) {
  const HALF = 0.70710678;
  const ROOT = 1.41421356;
  var d = u.iterRot * (*near).d.xyz;
  d.x -= 2.0 * behindShift(d.x, margin0.x);
  d.y -= 2.0 * behindShift(d.y, margin0.y);
  d.z -= 2.0 * behindShift(d.z, margin0.z);
  let xy = ROOT * behindShift((d.x - d.y) * HALF, margin0.w);
  d.x -= xy;
  d.y += xy;
  let xz = ROOT * behindShift((d.x - d.z) * HALF, margin1.x);
  d.x -= xz;
  d.z += xz;
  let yz = ROOT * behindShift((d.y - d.z) * HALF, margin1.y);
  d.y -= yz;
  d.z += yz;
  let w = foldToCorner(z.xyz) + d * (*near).scale;
  keep(trap, vec4f(abs(w - corner() * 0.5), dot(w, w)), (*near).grow * (*near).scale, limit);
  d *= u.mengerScale;
  d.z -= 2.0 * behindShift(d.z, margin1.z);
  (*near).d = vec4f(d, 0.0);
  (*near).grow *= u.mengerScale;
}

fn estimate(z: vec3f, r: f32) -> f32 {
  let q = abs(z) - corner();
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}
