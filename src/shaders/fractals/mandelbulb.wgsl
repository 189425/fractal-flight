// z is in the bulb's own axes: its pole is z, while the world's up is y.

const CURVED = true;

fn times(a: vec2f, b: vec2f) -> vec2f {
  return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

/// Multiplies the angle of a unit vector by a whole number from 2 to 16, without any trig.
fn turnTimes(start: vec2f, n: u32) -> vec2f {
  var out = vec2f(1.0, 0.0);
  var power = start;
  for (var rest = n; ; ) {
    if ((rest & 1u) != 0u) {
      out = times(out, power);
    }
    rest = rest >> 1u;
    if (rest == 0u) {
      break;
    }
    power = times(power, power);
  }
  return out;
}

/// Around the poles the azimuth stretches up to n times more than the rest. Counting
/// half of that keeps the distances safe without making them needlessly short.
fn polarStretch(sinBefore: f32, sinAfter: f32) -> f32 {
  return sqrt(max(1.0, abs(sinAfter) / max(sinBefore, 1e-6)));
}

fn iterate(p: vec3f, seed: f32, limit: f32, zp: ptr<function, vec4f>, grow: ptr<function, f32>, trap: ptr<function, vec4f>) {
  let c = mix(p.xzy, vec3f(u.bulbJuliaX, u.bulbJuliaZ, u.bulbJuliaY), u.bulbJulia);
  let n = u.bulbPower;
  let phase = vec2f(u.bulbTheta, u.bulbPhi) * 0.017453293;
  let before = *grow;
  var z = u.iterRot * (*zp).xyz;
  let planar = length(z.xy);
  let r = max(length(z), 1e-12);
  let rn1 = pow(r, n - 1.0);
  // Direction after the turn: cosine and sine of the azimuth, then of the angle from the pole.
  var azimuth: vec2f;
  var polar: vec2f;
  if (fract(n) == 0.0 && phase.x == 0.0 && phase.y == 0.0) {
    azimuth = turnTimes(select(vec2f(1.0, 0.0), z.xy / planar, planar > 1e-12), u32(n));
    polar = turnTimes(vec2f(z.z, planar) / r, u32(n));
  } else {
    let theta = atan2(planar, z.z) * n + phase.x;
    let phi = atan2(z.y, z.x) * n + phase.y;
    azimuth = vec2f(cos(phi), sin(phi));
    polar = vec2f(cos(theta), sin(theta));
  }
  *grow = n * rn1 * polarStretch(planar / r, polar.y) * before + (1.0 - u.bulbJulia) * seed;
  z = rn1 * r * vec3f(polar.y * azimuth, polar.x) + c;
  keep(trap, vec4f(abs(z.xzy), dot(z, z)), before, limit);
  *zp = vec4f(z, 0.0);
}

/// sin(s * x) / s, accurate for small s * x, where the built-in one is not.
fn sinOver(x: f32, s: f32) -> f32 {
  let h = x * s;
  let h2 = h * h;
  return select(x * (1.0 - h2 / 6.0 * (1.0 - h2 / 20.0 * (1.0 - h2 / 42.0))), sin(h) / max(s, 1e-30), h2 > 0.6);
}

/// The angle atan2(s * y, x) / s, likewise.
fn turnOver(y: f32, x: f32, s: f32) -> f32 {
  let t = y / select(x, 1e-30, x == 0.0);
  let t2 = t * t * s * s;
  let series = t * (1.0 - t2 * (1.0 / 3.0 - t2 * (0.2 - t2 / 7.0)));
  return select(series, atan2(s * y, x) / max(s, 1e-30), x <= 0.0 || t2 > 0.02);
}

fn nudge(start: vec4f, margin0: vec4f, margin1: vec4f, q: vec3f, limit: f32, near: ptr<function, Near>, trap: ptr<function, vec4f>) {
  let s = (*near).scale;
  let n = u.bulbPower;
  let phase = vec2f(u.bulbTheta, u.bulbPhi) * 0.017453293;
  let z = u.iterRot * start.xyz;
  let d = u.iterRot * (*near).d.xyz;
  let z1 = z + s * d;
  let planar = length(z.xy);
  let planar1 = length(z1.xy);
  let r = max(length(z), 1e-12);
  let r1 = max(length(z1), 1e-12);
  let flat = dot(d.xy, z.xy + z1.xy);
  let dPlanar = flat / max(planar + planar1, 1e-20);
  let dr = (flat + d.z * (z.z + z1.z)) / (r + r1);

  let theta = atan2(planar, z.z) * n + phase.x;
  let phi = atan2(z.y, z.x) * n + phase.y;
  let dTheta = n * turnOver(dPlanar * z.z - planar * d.z, planar * planar1 + z.z * z1.z, s);
  var turn = turnOver(z.x * d.y - z.y * d.x, dot(z.xy, z1.xy), s);
  // atan2 jumps where y changes sign behind the axis. A whole power hides that; any other shows a seam.
  if (fract(n) != 0.0 && (z.y >= 0.0) != (z1.y >= 0.0) && z.x * abs(z1.y) + z1.x * abs(z.y) < 0.0) {
    turn += select(6.2831853, -6.2831853, z.y >= 0.0) / max(s, 1e-30);
  }
  let dPhi = n * turn;

  // sin(a + b) - sin(a) and its cosine twin, in the form that keeps small b exact.
  let halfTheta = 2.0 * sinOver(0.5 * dTheta, s);
  let midTheta = theta + 0.5 * s * dTheta;
  let dSinTheta = cos(midTheta) * halfTheta;
  let dCosTheta = -sin(midTheta) * halfTheta;
  let halfPhi = 2.0 * sinOver(0.5 * dPhi, s);
  let midPhi = phi + 0.5 * s * dPhi;
  let dPhiVector = vec2f(-sin(midPhi), cos(midPhi)) * halfPhi;

  // (1 + a)^n - 1, by series: a is at most a few percent here.
  let a = dr / r;
  let as_ = a * s;
  let y = n * a * (1.0 - as_ * (0.5 - as_ * (1.0 / 3.0 - as_ * (0.25 - as_ * 0.2))));
  let ys = y * s;
  let rise = y * (1.0 + ys / 2.0 * (1.0 + ys / 3.0 * (1.0 + ys / 4.0 * (1.0 + ys / 5.0 * (1.0 + ys / 6.0)))));

  let sinTheta = sin(theta);
  let sinTheta1 = sinTheta + s * dSinTheta;
  let phiVector1 = vec2f(cos(phi), sin(phi)) + s * dPhiVector;
  let cosTheta1 = cos(theta) + s * dCosTheta;
  let rn = pow(r, n);
  let follow = 1.0 - u.bulbJulia;
  let before = (*near).grow;
  (*near).d = vec4f(
    rn * vec3f(rise * sinTheta1 * phiVector1 + dSinTheta * phiVector1 + sinTheta * dPhiVector, rise * cosTheta1 + dCosTheta) +
      follow * (*near).seed * q.xzy,
    0.0,
  );
  (*near).grow = n * pow(r1, n - 1.0) * polarStretch(planar1 / r1, sinTheta1) * before + follow * (*near).seed;

  let c = mix(u.cameraPosition.xzy, vec3f(u.bulbJuliaX, u.bulbJuliaZ, u.bulbJuliaY), u.bulbJulia);
  let next = pow(r1, n) * vec3f(sinTheta1 * phiVector1, cosTheta1) + c;
  keep(trap, vec4f(abs(next.xzy), dot(next, next)), before * s, limit);
}

fn estimate(z: vec3f, r: f32) -> f32 {
  return 0.5 * log(max(r, 1e-12)) * r;
}
