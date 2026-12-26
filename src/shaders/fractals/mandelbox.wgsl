fn map(p: vec3f, trap: ptr<function, vec4f>) -> f32 {
  // Between -1.1 and 1.1 the map stops expanding and has no usable distance.
  let s = select(min(u.boxScale, -1.1), max(u.boxScale, 1.1), u.boxScale >= 0.0);
  let fold = u.boxFoldLimit;
  let min2 = u.boxMinRadius * u.boxMinRadius;
  let fixed2 = u.boxFixedRadius * u.boxFixedRadius;
  let limit2 = u.boxBailout * u.boxBailout;

  var z = p;
  var dr = 1.0;
  for (var i = 0u; i < 32u; i++) {
    if (i >= u.boxIterations) {
      break;
    }
    z = clamp(z, vec3f(-fold), vec3f(fold)) * 2.0 - z;
    let r2 = dot(z, z);
    *trap = min(*trap, vec4f(abs(z), r2));
    let k = max(fixed2 / clamp(r2, min2, max(fixed2, min2)), 1e-6);
    z = u.iterRot * (z * k);
    dr = dr * k * abs(s) + 1.0;
    z = z * s + p;
    if (dot(z, z) > limit2 || dr > growthLimit) {
      break;
    }
  }
  return length(z) / dr;
}
