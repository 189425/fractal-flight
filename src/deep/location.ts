import { length, type Vec3 } from '../camera/math';
import type { FractalMap } from './maps';
import { Orbit } from './orbit';

/** A vector times 2^exponent, for steps far smaller than a double can add to a position. */
export interface Offset {
  readonly vector: Vec3;
  readonly exponent: number;
}

/** A new link of the chain starts once the surface is this much closer than the last one is long. */
const LINK_BITS = 26;
/** The last link is folded into the one before it once it is this close to its length. */
const MERGE_BITS = 4;
/** Below this many bits under the distance to the surface, the camera counts as touching it. */
const TOUCHING_BITS = 100;

/** How much deeper than needed the anchors of a flight are followed. */
const SPARE_BITS = 24;

interface Anchor {
  readonly link: Offset;
  readonly orbit: Orbit;
  readonly deepest: number;
}

const logLength = (o: Offset): number => {
  const len = length(o.vector);
  return len > 0 ? Math.log2(len) + o.exponent : -Infinity;
};

/** The way from one place to another in units of 2^exponent. Links that both have in common don't cost any digits. */
export function gapBetween(from: readonly Offset[], to: readonly Offset[], exponent: number): Vec3 {
  const same = (a: Offset, b: Offset | undefined): boolean =>
    b !== undefined && a.exponent === b.exponent && a.vector.every((x, i) => x === b.vector[i]);
  let shared = 0;
  while (shared < from.length && same(from[shared]!, to[shared])) shared++;
  const sum = (links: readonly Offset[]): Vec3 =>
    links.slice(shared).reduce<Vec3>((v, { vector: [x, y, z], exponent: e }) => {
      const unit = 2 ** (e - exponent);
      return [v[0] + x * unit, v[1] + y * unit, v[2] + z * unit];
    }, [0, 0, 0]);
  const [a, b] = [sum(from), sum(to)];
  return [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
}

function plus(to: Offset, step: Vec3, exponent: number): Offset {
  const unit = 2 ** (exponent - to.exponent);
  const [x, y, z] = to.vector;
  return { vector: [x + step[0] * unit, y + step[1] * unit, z + step[2] * unit], exponent: to.exponent };
}

/**
 * Where the camera is, to any depth. A double holds 16 digits, so the position
 * is a chain: a point, a small offset from it, a much smaller one from there,
 * and so on. Each link but the last has a finished orbit; the camera's own
 * orbit is worked out from the last of those on every move.
 */
export class Location {
  private chain: Offset[] = [{ vector: [0, 0, 4], exponent: 0 }];
  /** Orbits at the end of each link but the last. */
  private anchors: Orbit[] = [];
  /** What the last chain's anchors were worked out for. A flight keeps its first links, so most can stay. */
  private known: Anchor[] = [];
  private current = new Orbit();
  private readonly scout = new Orbit();
  private map: FractalMap | null = null;
  private bound = 1;
  private log = 0;
  private direction: Vec3 = [0, 0, 1];
  /** Movement since the last call to takeMoved. */
  private moved: Offset = { vector: [0, 0, 0], exponent: 0 };
  private jumped = true;

  get orbit(): Orbit {
    return this.current;
  }

  /** Rounded to double precision. */
  get position(): Vec3 {
    return this.current.position;
  }

  get links(): readonly Offset[] {
    return this.chain;
  }

  /** log2 of the distance to the surface, or -Infinity when the camera is inside. */
  get logDistance(): number {
    return this.log;
  }

  /** Unit vector away from the surface; zero when unknown. */
  get normal(): Vec3 {
    return this.direction;
  }

  /** Goes somewhere else entirely. */
  place(links: readonly Offset[]): void {
    this.chain = links.length > 0 ? [...links] : [{ vector: [0, 0, 4], exponent: 0 }];
    this.log = 0;
    this.jumped = true;
    this.rebuild();
  }

  placeAt(position: Vec3): void {
    this.place([{ vector: position, exponent: 0 }]);
  }

  /** The fractal changed shape. */
  setMap(map: FractalMap, bound: number): void {
    this.map = map;
    this.bound = bound;
    this.known = [];
    this.rebuild();
  }

  /**
   * Moves by step * 2^exponent. Returns false, and stays, if that would lead
   * from outside the shape to inside.
   */
  move(step: Vec3, exponent: number): boolean {
    const end = this.chain.length - 1;
    const link = this.chain[end]!;
    const wasOutside = this.log !== -Infinity;
    this.chain[end] = plus(link, step, exponent);
    this.update();
    if (wasOutside && this.log === -Infinity) {
      this.chain[end] = link;
      this.update();
      return false;
    }
    if (length(this.moved.vector) === 0) this.moved = { vector: [0, 0, 0], exponent };
    this.moved = plus(this.moved, step, exponent);
    this.relink();
    return true;
  }

  /** What logDistance would be at step * 2^exponent from here. */
  measure(step: Vec3, exponent: number): number {
    const end = this.chain.length - 1;
    this.trace(this.scout, end, plus(this.chain[end]!, step, exponent));
    const outside = length(this.scout.position) - this.bound;
    return outside > 0.5 * this.bound ? Math.log2(outside) : this.scout.logDistance;
  }

  /** Goes to a place that is known to be step * 2^exponent from here, as part of one smooth motion. */
  follow(links: readonly Offset[], step: Vec3, exponent: number): void {
    this.chain = [...links];
    if (length(this.moved.vector) === 0) this.moved = { vector: [0, 0, 0], exponent };
    this.moved = plus(this.moved, step, exponent);
    this.rebuild();
  }

  /** Movement since the last call, in units of 2^exponent, or null after a jump. */
  takeMoved(exponent: number): Vec3 | null {
    const { moved, jumped } = this;
    this.moved = { vector: [0, 0, 0], exponent };
    this.jumped = false;
    return jumped ? null : plus({ vector: [0, 0, 0], exponent }, moved.vector, moved.exponent).vector;
  }

  private rebuild(): void {
    this.anchors = [];
    if (!this.map) return;
    for (let i = 0; i < this.chain.length - 1; i++) this.anchors.push(this.anchor(i));
    this.update();
    this.relink();
  }

  /** The orbit at the end of link i, which isn't the last. The ones before it are in place. */
  private anchor(i: number): Orbit {
    const { known } = this;
    const link = this.chain[i]!;
    const deepest = this.deepest(i, link);
    const last = known[i];
    if (last && last.link === link && last.deepest <= deepest) return last.orbit;
    // A little deeper than needed, so that it lasts for a while. The ones after it were based on the old one.
    const made = { link, orbit: new Orbit(), deepest: deepest - SPARE_BITS };
    this.trace(made.orbit, i, link, made.deepest);
    known.length = Math.min(known.length, i);
    if (known.length === i) known.push(made);
    return made.orbit;
  }

  /** log2 of the distance below which the end of link i counts as touching the surface. */
  private deepest(i: number, link: Offset): number {
    const next = this.chain[i + 1] ?? (i > 0 ? link : undefined);
    return Math.min(this.log, 0, next?.exponent ?? 0) - TOUCHING_BITS;
  }

  /** Follows the end of link i, or of another link in its place. */
  private trace(orbit: Orbit, i: number, link = this.chain[i]!, deepest = this.deepest(i, link)): void {
    const { map } = this;
    if (!map) return;
    const anchor = this.anchors[i - 1];
    if (anchor) orbit.traceNear(map, anchor, link.vector, link.exponent, deepest);
    else orbit.trace(map, link.vector, deepest);
  }

  private update(): void {
    this.trace(this.current, this.chain.length - 1);
    const { position } = this.current;
    const radius = length(position);
    const outside = radius - this.bound;
    if (outside > 0.5 * this.bound) {
      // Far outside, the bounding sphere is the safer estimate.
      this.log = Math.log2(outside);
      this.direction = [position[0] / radius, position[1] / radius, position[2] / radius];
    } else {
      this.log = this.current.logDistance;
      this.direction = this.current.normal;
    }
  }

  private relink(): void {
    if (this.log === -Infinity) return;
    // Merge first: flying outwards leaves short links behind.
    for (;;) {
      const end = this.chain.length - 1;
      if (end === 0) break;
      const link = this.chain[end]!;
      const before = this.chain[end - 1]!;
      if (logLength(link) < logLength(before) - MERGE_BITS && this.log < logLength(before) - LINK_BITS / 2) break;
      this.chain[end - 1] = plus(before, link.vector, link.exponent);
      this.chain.pop();
      this.anchors.pop();
      this.update();
      if (this.log === -Infinity) return;
    }
    const end = this.chain[this.chain.length - 1]!;
    if (this.log < logLength(end) - LINK_BITS) {
      this.anchors.push(this.current);
      this.current = new Orbit();
      this.chain.push({ vector: [0, 0, 0], exponent: Math.floor(this.log) });
      this.update();
    }
  }
}
