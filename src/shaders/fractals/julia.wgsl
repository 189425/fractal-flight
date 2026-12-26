const CURVED = true;

fn square(z: vec4f) -> vec4f {
  return vec4f(z.x * z.x - dot(z.yzw, z.yzw), 2.0 * z.x * z.yzw);
}

fn constant() -> vec4f {
  return vec4f(u.juliaX, u.juliaY, u.juliaZ, u.juliaW);
}

fn iterate(p: vec3f, seed: f32, limit: f32, z: ptr<function, vec4f>, grow: ptr<function, f32>, trap: ptr<function, vec4f>) {
  let before = *grow;
  *grow = before * 2.0 * length(*z);
  *z = square(*z) + constant();
  keep(trap, vec4f(abs((*z).xyz), dot(*z, *z)), before, limit);
}

fn nudge(z: vec4f, margin0: vec4f, margin1: vec4f, q: vec3f, limit: f32, near: ptr<function, Near>, trap: ptr<function, vec4f>) {
  let d = (*near).d;
  let s = (*near).scale;
  let moved = z + s * d;
  let next = square(moved) + constant();
  keep(trap, vec4f(abs(next.xyz), dot(next, next)), (*near).grow * s, limit);
  (*near).d = vec4f(
    (2.0 * z.x + s * d.x) * d.x - dot(2.0 * z.yzw + s * d.yzw, d.yzw),
    2.0 * (moved.x * d.yzw + d.x * z.yzw),
  );
  (*near).grow *= 2.0 * length(moved);
}

fn estimate(z: vec3f, r: f32) -> f32 {
  return 0.5 * log(max(r, 1e-12)) * r;
}
