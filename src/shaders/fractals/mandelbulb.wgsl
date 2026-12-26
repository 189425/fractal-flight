fn square(z: vec2f) -> vec2f {
  return vec2f(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y);
}

fn map(point: vec3f, trap: ptr<function, vec4f>) -> f32 {
  let p = point.xzy; // the bulb's pole is z; the world's up is y
  let c = mix(p, vec3f(u.bulbJuliaX, u.bulbJuliaZ, u.bulbJuliaY), u.bulbJulia);
  let dc = 1.0 - u.bulbJulia;
  let n = u.bulbPower;
  let phase = vec2f(u.bulbTheta, u.bulbPhi) * 0.017453293;
  // At power 8 the angles only need doubling three times, which avoids all trig.
  let octic = n == 8.0 && phase.x == 0.0 && phase.y == 0.0;

  var z = p;
  var dr = 1.0;
  var r = length(z);
  for (var i = 0u; i < 32u; i++) {
    if (i >= u.bulbIterations) {
      break;
    }
    if (r > u.bulbBailout || dr > growthLimit) {
      break;
    }
    z = u.iterRot * z;
    let planar = length(z.xy);
    r = max(r, 1e-12);
    if (octic) {
      let r2 = r * r;
      let r4 = r2 * r2;
      let azimuth = square(square(square(z.xy / max(planar, 1e-12))));
      let polar = square(square(square(vec2f(z.z, planar) / r)));
      dr = 8.0 * r4 * r2 * r * dr + dc;
      z = r4 * r4 * vec3f(polar.y * azimuth, polar.x) + c;
    } else {
      let theta = atan2(planar, z.z) * n + phase.x;
      let phi = atan2(z.y, z.x) * n + phase.y;
      let rn1 = pow(r, n - 1.0);
      dr = n * rn1 * dr + dc;
      z = rn1 * r * vec3f(sin(theta) * vec2f(cos(phi), sin(phi)), cos(theta)) + c;
    }
    r = length(z);
    *trap = min(*trap, vec4f(abs(z.xzy), r * r));
  }
  return 0.5 * log(max(r, 1e-12)) * r / dr;
}
