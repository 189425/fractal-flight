export type Vec3 = readonly [number, number, number];
/** Quaternion as x, y, z, w. */
export type Quat = readonly [number, number, number, number];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** Unit vector along `a`, or `fallback` when `a` has no usable direction. */
export function normalize(a: Vec3, fallback: Vec3 = [0, 0, 1]): Vec3 {
  const len = length(a);
  return len > 1e-12 && Number.isFinite(len) ? scale(a, 1 / len) : fallback;
}

export const clamp = (x: number, lo: number, hi: number): number => Math.min(Math.max(x, lo), hi);
export const radians = (deg: number): number => (deg * Math.PI) / 180;

export const IDENTITY: Quat = [0, 0, 0, 1];

/**
 * Cosine and sine of an angle, the same to the last bit in every browser.
 * Math.cos and Math.sin may round as they like, and a place deep inside a
 * turned fractal is somewhere else entirely once a single bit differs.
 */
export function circle(angle: number): readonly [number, number] {
  const quarters = Math.round(angle / (Math.PI / 2));
  const x = angle - quarters * (Math.PI / 2);
  let c = 1;
  for (let n = 18; n > 0; n -= 2) c = 1 - ((c * x * x) / n) / (n - 1);
  let tail = 1;
  for (let n = 18; n > 0; n -= 2) tail = 1 - ((tail * x * x) / (n + 1)) / n;
  const s = x * tail;
  switch (((quarters % 4) + 4) % 4) {
    case 0:
      return [c, s];
    case 1:
      return [-s, c];
    case 2:
      return [-c, -s];
    default:
      return [s, -c];
  }
}

export function axisAngle(axis: Vec3, angle: number): Quat {
  const [c, s] = circle(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, c];
}

/** Applies `b` first, then `a`. */
export function multiply(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function normalizeQuat(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!(len > 1e-12) || !Number.isFinite(len)) return IDENTITY;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

export const conjugate = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

export function rotate(q: Quat, v: Vec3): Vec3 {
  const u: Vec3 = [q[0], q[1], q[2]];
  const t = scale(cross(u, v), 2);
  return add(add(v, scale(t, q[3])), cross(u, t));
}

/** Orientation at `from` looking at `to`. The camera looks down its own -Z. */
export function lookAt(from: Vec3, to: Vec3, worldUp: Vec3 = [0, 1, 0]): Quat {
  const back = normalize(sub(from, to));
  const side = cross(worldUp, back);
  const right = length(side) > 1e-6 ? normalize(side) : ([1, 0, 0] as const);
  const up = cross(back, right);
  // Rotation matrix with columns right, up, back, converted to a quaternion.
  const [m00, m10, m20] = right;
  const [m01, m11, m21] = up;
  const [m02, m12, m22] = back;
  const trace = m00 + m11 + m22;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    return normalizeQuat([(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4]);
  }
  if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    return normalizeQuat([s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]);
  }
  if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    return normalizeQuat([(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s]);
  }
  const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
  return normalizeQuat([(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s]);
}

/** Columns of the rotation X, then Y, then Z, with angles in degrees. */
export function eulerColumns(x: number, y: number, z: number): [Vec3, Vec3, Vec3] {
  const q = multiply(
    axisAngle([0, 0, 1], radians(z)),
    multiply(axisAngle([0, 1, 0], radians(y)), axisAngle([1, 0, 0], radians(x))),
  );
  return [rotate(q, [1, 0, 0]), rotate(q, [0, 1, 0]), rotate(q, [0, 0, 1])];
}
