fn map(p: vec3f, trap: ptr<function, vec4f>) -> f32 {
  let c = vec4f(u.juliaX, u.juliaY, u.juliaZ, u.juliaW);
  let limit2 = u.juliaBailout * u.juliaBailout;

  var z = vec4f(p, u.juliaSlice);
  var r2 = dot(z, z);
  var dr2 = 1.0; // squared length of the derivative
  for (var i = 0u; i < 48u; i++) {
    if (i >= u.juliaIterations) {
      break;
    }
    dr2 *= 4.0 * r2;
    z = vec4f(z.x * z.x - dot(z.yzw, z.yzw), 2.0 * z.x * z.yzw) + c;
    r2 = dot(z, z);
    *trap = min(*trap, vec4f(abs(z.xyz), r2));
    if (r2 > limit2 || dr2 > growthLimit * growthLimit) {
      break;
    }
  }
  r2 = max(r2, 1e-20);
  return 0.25 * sqrt(r2 / max(dr2, 1e-20)) * log(r2);
}
