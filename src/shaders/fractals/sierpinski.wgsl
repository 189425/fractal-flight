fn map(p: vec3f, trap: ptr<function, vec4f>) -> f32 {
  let s = u.sierScale;
  let corner = u.sierOffset;

  var z = p;
  var grown = 1.0;
  for (var i = 0u; i < 32u; i++) {
    if (i >= u.sierIterations) {
      break;
    }
    z = u.iterRot * z;
    // Mirror in three planes of the tetrahedron towards the corner (1, 1, 1).
    if (z.x + z.y < 0.0) { z = vec3f(-z.y, -z.x, z.z); }
    if (z.x + z.z < 0.0) { z = vec3f(-z.z, z.y, -z.x); }
    if (z.y + z.z < 0.0) { z = vec3f(z.x, -z.z, -z.y); }
    *trap = min(*trap, vec4f(abs(z), dot(z, z)));
    z = z * s - corner * (s - 1.0);
    grown *= s;
    if (dot(z, z) > 1e4 || grown > growthLimit) {
      break;
    }
  }
  // Distance to the tetrahedron itself: its planes, trimmed by the sphere through
  // its corners, which the planes alone overshoot.
  let faces = max(max(-z.x - z.y - z.z, z.x + z.y - z.z), max(z.x - z.y + z.z, -z.x + z.y + z.z));
  return max((faces - corner) * 0.57735027, length(z) - corner * 1.7320508) / grown;
}
