// One distance and surface direction at the camera, read back by the flight controller.

@group(0) @binding(1) var<storage, read_write> result: vec4f;

@compute @workgroup_size(1)
fn probe() {
  let p = u.cameraPosition;
  let d = de(p);
  let slope = gradient(p, max(abs(d) * 0.25, u.minEpsilon * 2.0));
  let len = length(slope);
  result = vec4f(select(vec3f(0.0), slope / max(len, 1e-20), len > 1e-20), d);
}
