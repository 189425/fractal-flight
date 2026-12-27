/** What fingers on the view did since the last frame. */
export interface Gesture {
  /** Movement of a single finger, in pixels. */
  readonly drag: readonly [number, number];
  /** How far two fingers spread, as the natural logarithm of the ratio. Negative when they close. */
  readonly spread: number;
  /** How far two fingers turned around each other, clockwise, in radians. */
  readonly twist: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Two fingers this close together have no direction worth measuring. */
const CLOSEST = 24;

/** Turns the fingers on the view into gestures: one drags, two spread and twist. */
export class Fingers {
  private readonly down = new Map<number, Point>();
  private drag: readonly [number, number] = [0, 0];
  private spread = 0;
  private twist = 0;

  get count(): number {
    return this.down.size;
  }

  press(id: number, x: number, y: number): void {
    this.down.set(id, { x, y });
  }

  move(id: number, x: number, y: number): void {
    const before = this.down.get(id);
    if (!before) return;
    const [first, second] = this.down.keys();
    const now = { x, y };
    this.down.set(id, now);
    if (second === undefined) {
      this.drag = [this.drag[0] + x - before.x, this.drag[1] + y - before.y];
      return;
    }
    if (id !== first && id !== second) return;
    const other = this.down.get(id === first ? second : first!)!;
    const [ax, ay] = [before.x - other.x, before.y - other.y];
    const [bx, by] = [now.x - other.x, now.y - other.y];
    const [a, b] = [Math.hypot(ax, ay), Math.hypot(bx, by)];
    if (a < CLOSEST || b < CLOSEST) return;
    this.spread += Math.log(b / a);
    this.twist += Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
  }

  lift(id: number): void {
    this.down.delete(id);
  }

  /** The gesture so far, which starts over. */
  take(): Gesture {
    const { drag, spread, twist } = this;
    this.drag = [0, 0];
    this.spread = this.twist = 0;
    return { drag, spread, twist };
  }

  clear(): void {
    this.down.clear();
    this.take();
  }
}
