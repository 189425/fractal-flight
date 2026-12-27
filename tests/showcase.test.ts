import { describe, expect, it } from 'vitest';
import { add, dot, length, lookAt, normalize, rotate, scale, sub, type Quat, type Vec3 } from '../src/camera/math';
import { gapBetween, Location, type Offset } from '../src/deep/location';
import { fractalMap } from '../src/deep/maps';
import { Animator } from '../src/params/animate';
import { FRACTAL_IDS, FRACTALS } from '../src/params/fractals';
import { PRESETS } from '../src/params/presets';
import { defaults, type ParamValues } from '../src/params/schema';
import type { Scene } from '../src/params/store';
import { showcaseTrack } from '../src/showcase/flights';
import { between, sampleTrack, trackSeconds, type TrackPoint } from '../src/showcase/track';

const FLIGHTS: readonly { readonly name: string; readonly scene: Scene }[] = [
  ...FRACTAL_IDS.map((fractal) => ({ name: fractal as string, scene: { fractal, params: {} } })),
  ...PRESETS.map((p) => ({ name: p.name, scene: p.scene })),
];

const DT = 1 / 10;

const size = (o: Offset): number => Math.log2(length(o.vector)) + o.exponent;
const angle = (a: Quat, b: Quat): number =>
  2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));

function points(name: string): TrackPoint[] {
  const track = showcaseTrack(name)!;
  const count = Math.round(trackSeconds(track) / DT);
  return Array.from({ length: count + 1 }, (_, i) => sampleTrack(track, i * DT));
}

describe.each(FLIGHTS)('the showcase flight of $name', ({ name, scene }) => {
  it('lasts about two minutes', () => {
    const track = showcaseTrack(name);
    expect(track).not.toBeNull();
    expect(trackSeconds(track!)).toBeGreaterThan(105);
    expect(trackSeconds(track!)).toBeLessThan(135);
  });

  it('starts from the view that the scene opens with', () => {
    const { links, orientation } = sampleTrack(showcaseTrack(name)!, 0);
    const values = { ...defaults(), ...scene.params } as ParamValues;
    const info = FRACTALS[scene.fractal];
    const start = scene.pose?.position ?? scale(info.start, info.bound(values));
    const opening = [{ vector: start, exponent: 0 }, ...(scene.pose?.beyond ?? [])];
    const last = links[links.length - 1]!;
    const gap = gapBetween(opening, links, last.exponent);
    const facing = scene.pose?.orientation ?? lookAt(start, [0, 0, 0]);
    expect(length(gap)).toBeLessThan(1e-3);
    expect(angle(orientation, facing)).toBeLessThan(1e-3);
  });

  it('stays close to the surface without touching it', () => {
    const values = { ...defaults(), ...scene.params } as ParamValues;
    const info = FRACTALS[scene.fractal];
    const animator = new Animator();
    const at = new Location();
    at.setMap(fractalMap(scene.fractal, values), info.bound(values));
    let closest = Infinity;
    let furthest = -Infinity;
    points(name).forEach((p, i) => {
      if (scene.oscillations) {
        const now = animator.apply(values, scene.oscillations, i === 0 ? 0 : DT);
        at.setMap(fractalMap(scene.fractal, now), info.bound(now));
      }
      at.place(p.links);
      closest = Math.min(closest, at.logDistance - size(p.offset));
      furthest = Math.max(furthest, at.logDistance - size(p.offset));
    });
    expect(2 ** closest).toBeGreaterThan(0.03);
    // The focus is on the surface, so that is never much further away.
    expect(2 ** furthest).toBeLessThan(2.5);
  });

  it('moves and turns without a jolt', () => {
    const track = points(name);
    let before: Vec3 | null = null;
    for (let i = 1; i < track.length; i++) {
      const [a, b] = [track[i - 1]!, track[i]!];
      // Speed in distances from the focus a second: the same measure at every scale.
      const unit = Math.floor(size(b.offset));
      const speed = scale(between(a.offset, b.offset, unit), 1 / DT / 2 ** (size(b.offset) - unit));
      expect(length(speed), `speed at ${(i * DT).toFixed(1)} s`).toBeLessThan(2.6);
      if (before) expect(length(sub(speed, before)) / DT, `push at ${(i * DT).toFixed(1)} s`).toBeLessThan(1.6);
      before = speed;
      expect(angle(a.orientation, b.orientation) / DT, `turn at ${(i * DT).toFixed(1)} s`).toBeLessThan(0.8);
    }
    expect(length(before!)).toBeLessThan(0.02); // at rest again
  });

  it('keeps its subject in view', () => {
    const lost = points(name).filter(({ offset, orientation, links }) => {
      const forward = rotate(orientation, [0, 0, -1]);
      const toFocus = scale(normalize(offset.vector), -1);
      const position = links.reduce<Vec3>((sum, o) => add(sum, scale(o.vector, 2 ** o.exponent)), [0, 0, 0]);
      return Math.max(dot(forward, toFocus), dot(forward, scale(normalize(position), -1))) < 0.7;
    });
    expect(lost.length * DT).toBeLessThan(3);
  });
});

describe('showcase flights', () => {
  it('exist for nothing else', () => {
    expect(showcaseTrack('nothing')).toBeNull();
  });

  it('dive past what the numbers on the graphics card can tell apart', () => {
    const deep = FLIGHTS.filter(({ name }) => Math.min(...points(name).map((p) => size(p.offset))) < -20);
    expect(deep.length).toBeGreaterThan(10);
  });
});
