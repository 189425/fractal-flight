fn map(p: vec3f, trap: ptr<function, vec4f>) -> f32 {
  let s = u.mengerScale;
  let corner = vec3f(u.mengerOffsetX, u.mengerOffsetY, u.mengerOffsetZ);
  let shift = corner * (s - 1.0);

  var z = p;
  var grown = 1.0;
  for (var i = 0u; i < 24u; i++) {
    if (i >= u.mengerIterations) {
      break;
    }
    z = abs(u.iterRot * z);
    // Sort descending, so one corner stands in for all of them.
    if (z.x < z.y) { z = z.yxz; }
    if (z.x < z.z) { z = z.zyx; }
    if (z.y < z.z) { z = z.xzy; }
    *trap = min(*trap, vec4f(abs(z - corner * 0.5), dot(z, z)));
    z = z * s - shift;
    if (z.z < -0.5 * shift.z) {
      z.z += shift.z;
    }
    grown *= s;
    if (dot(z, z) > 1e4 || grown > growthLimit) {
      break;
    }
  }
  let q = abs(z) - corner;
  return (length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0)) / grown;
}
