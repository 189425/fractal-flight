const CURVED = false;

fn foldToCorner(start: vec3f) -> vec3f {
  var z = u.iterRot * start;
  // Mirror in three planes of the tetrahedron towards the corner (1, 1, 1).
  if (z.x + z.y < 0.0) { z = vec3f(-z.y, -z.x, z.z); }
  if (z.x + z.z < 0.0) { z = vec3f(-z.z, z.y, -z.x); }
  if (z.y + z.z < 0.0) { z = vec3f(z.x, -z.z, -z.y); }
  return z;
}

fn iterate(p: vec3f, seed: f32, limit: f32, z: ptr<function, vec4f>, grow: ptr<function, f32>, trap: ptr<function, vec4f>) {
  let s = u.sierScale;
  let w = foldToCorner((*z).xyz);
  keep(trap, vec4f(abs(w), dot(w, w)), *grow, limit);
  *z = vec4f(w * s - u.sierOffset * (s - 1.0), 0.0);
  *grow *= s;
}

fn nudge(z: vec4f, margin0: vec4f, margin1: vec4f, q: vec3f, limit: f32, near: ptr<function, Near>, trap: ptr<function, vec4f>) {
  const HALF = 0.70710678;
  const ROOT = 1.41421356;
  var d = u.iterRot * (*near).d.xyz;
  let xy = ROOT * behindShift((d.x + d.y) * HALF, margin0.x);
  d.x -= xy;
  d.y -= xy;
  let xz = ROOT * behindShift((d.x + d.z) * HALF, margin0.y);
  d.x -= xz;
  d.z -= xz;
  let yz = ROOT * behindShift((d.y + d.z) * HALF, margin0.z);
  d.y -= yz;
  d.z -= yz;
  let w = foldToCorner(z.xyz) + d * (*near).scale;
  keep(trap, vec4f(abs(w), dot(w, w)), (*near).grow * (*near).scale, limit);
  (*near).d = vec4f(d * u.sierScale, 0.0);
  (*near).grow *= u.sierScale;
}

fn estimate(z: vec3f, r: f32) -> f32 {
  let corner = u.sierOffset;
  // Distance to the tetrahedron itself: its planes, trimmed by the sphere through
  // its corners, which the planes alone overshoot.
  let faces = max(max(-z.x - z.y - z.z, z.x + z.y - z.z), max(z.x - z.y + z.z, -z.x + z.y + z.z));
  return max((faces - corner) * 0.57735027, r - corner * 1.7320508);
}
