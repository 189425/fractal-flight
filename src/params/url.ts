import { clamp, normalizeQuat } from '../camera/math';
import type { Offset } from '../deep/location';
import { isFractalId } from './fractals';
import { appliesTo, findParam, sanitize, SCHEMA, type NumberId, type ParamDef, type ParamValue, type ParamValues } from './schema';
import { PERIOD, type Oscillation, type Scene } from './store';

// A link is the page address plus a fragment, so it never reaches a server:
// #fractal=menger&mengerScale=2.8&cam=<x_y_z_qx_qy_qz_qw>&osc=mengerRotX_-5_5_20
// Deep views add steps too small for the position's digits: &deep=<x_y_z_exponent>

/** Enough for a zoom of about 10^1500. */
const MAX_STEPS = 200;

/** Shortest text that keeps single precision. */
const text = (n: number): string => String(Number(n.toPrecision(9)));

function encodeValue(param: ParamDef, value: ParamValue): string {
  if (param.type === 'number') return text(value as number);
  return param.type === 'bool' ? (value === true ? '1' : '0') : String(value);
}

function decodeValue(param: ParamDef, raw: string): ParamValue | undefined {
  if (param.type === 'number') return raw.trim() === '' ? undefined : sanitize(param, Number(raw));
  if (param.type === 'bool') return raw === '1' ? true : raw === '0' ? false : undefined;
  return sanitize(param, raw);
}

/** Only what differs from the defaults, and only what the fractal uses. */
export function encodeScene(scene: Scene): string {
  const out = new URLSearchParams({ fractal: scene.fractal });
  for (const p of SCHEMA) {
    const value = scene.params[p.id];
    if (p.local || !appliesTo(p, scene.fractal) || value === undefined || value === p.default) continue;
    out.set(p.id, encodeValue(p, value));
  }
  if (scene.pose) {
    // Every digit of the position counts: the steps beyond it start exactly there.
    out.set('cam', [...scene.pose.position.map(String), ...scene.pose.orientation.map(text)].join('_'));
    for (const { vector, exponent } of scene.pose.beyond ?? []) out.append('deep', [...vector, exponent].join('_'));
  }
  for (const o of scene.oscillations ?? []) {
    const param = findParam(o.param);
    if (param && appliesTo(param, scene.fractal)) {
      out.append('osc', [o.param, ...[o.from, o.to, o.period].map(text)].join('_'));
    }
  }
  return out.toString();
}

function numbers(parts: readonly string[], count: number): number[] | undefined {
  if (parts.length !== count || parts.some((p) => p.trim() === '')) return undefined;
  const list = parts.map(Number);
  return list.every(Number.isFinite) ? list : undefined;
}

function decodeOscillation(raw: string): Oscillation | undefined {
  const [id = '', ...rest] = raw.split('_');
  const param = findParam(id);
  const parts = numbers(rest, 3);
  if (param?.type !== 'number' || !parts) return undefined;
  const [from = 0, to = 0, period = 0] = parts;
  return {
    param: param.id as NumberId,
    from: sanitize(param, from) as number,
    to: sanitize(param, to) as number,
    period: clamp(period, PERIOD.min, PERIOD.max),
  };
}

/** Steps to a deep position. One bad step makes the ones after it meaningless, so reading stops there. */
function decodeBeyond(list: readonly string[]): Offset[] {
  const steps: Offset[] = [];
  for (const raw of list.slice(0, MAX_STEPS)) {
    const [x = NaN, y = NaN, z = NaN, exponent = NaN] = numbers(raw.split('_'), 4) ?? [];
    if (!Number.isInteger(exponent) || exponent > 0 || exponent < -1e5 || !(Math.hypot(x, y, z) < 1e12)) break;
    steps.push({ vector: [x, y, z], exponent });
  }
  return steps;
}

/** Reads a link's fragment. Anything unreadable is skipped, and null means it is not a scene at all. */
export function decodeScene(fragment: string): Scene | null {
  const input = new URLSearchParams(fragment.replace(/^#/, ''));
  const fractal = input.get('fractal');
  if (!isFractalId(fractal)) return null;

  const params: Record<string, ParamValue> = {};
  for (const p of SCHEMA) {
    const raw = input.get(p.id);
    if (raw === null || p.local || !appliesTo(p, fractal)) continue;
    const value = decodeValue(p, raw);
    if (value !== undefined) params[p.id] = value;
  }

  const cam = numbers((input.get('cam') ?? '').split('_'), 7);
  const [x = 0, y = 0, z = 0, qx = 0, qy = 0, qz = 0, qw = 1] = cam ?? [];

  const beyond = decodeBeyond(input.getAll('deep'));

  const oscillations = new Map<NumberId, Oscillation>();
  for (const raw of input.getAll('osc')) {
    const o = decodeOscillation(raw);
    const param = o && findParam(o.param);
    if (o && param && !param.local && appliesTo(param, fractal)) oscillations.set(o.param, o);
  }

  return {
    fractal,
    params: params as Partial<ParamValues>,
    ...(cam ? { pose: { position: [x, y, z], orientation: normalizeQuat([qx, qy, qz, qw]), beyond } } : {}),
    oscillations: [...oscillations.values()],
  };
}
