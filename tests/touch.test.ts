import { describe, expect, it } from 'vitest';
import { Fingers } from '../src/camera/touch';

describe('gestures', () => {
  it('drag with one finger, and only once', () => {
    const fingers = new Fingers();
    fingers.press(1, 100, 200);
    fingers.move(1, 130, 190);
    fingers.move(1, 140, 185);
    const g = fingers.take();
    expect(g.drag).toEqual([40, -15]);
    expect(g.spread).toBe(0);
    expect(g.twist).toBe(0);
    expect(fingers.take().drag).toEqual([0, 0]);
  });

  it('spread and pinch with two', () => {
    const fingers = new Fingers();
    fingers.press(1, 100, 100);
    fingers.press(2, 200, 100);
    fingers.move(1, 50, 100);
    fingers.move(2, 250, 100);
    const apart = fingers.take();
    expect(Math.exp(apart.spread)).toBeCloseTo(2);
    expect(apart.twist).toBeCloseTo(0);
    expect(apart.drag[0]).toBeCloseTo(0);
    fingers.move(1, 100, 100);
    fingers.move(2, 200, 100);
    expect(Math.exp(fingers.take().spread)).toBeCloseTo(0.5);
  });

  it('twist without spreading, also past half a turn', () => {
    const fingers = new Fingers();
    const at = (angle: number): readonly [number, number] => [100 * Math.cos(angle), 100 * Math.sin(angle)];
    fingers.press(1, 0, 0);
    fingers.press(2, ...at(3));
    let turned = 0;
    for (let angle = 3; angle <= 4.01; angle += 0.1) {
      fingers.move(2, ...at(angle));
      const g = fingers.take();
      expect(g.spread).toBeCloseTo(0);
      turned += g.twist;
    }
    expect(Math.abs(turned)).toBeCloseTo(1);
  });

  it('do not jump when a finger comes or goes', () => {
    const fingers = new Fingers();
    fingers.press(1, 0, 0);
    fingers.press(2, 300, 0);
    fingers.move(2, 310, 0);
    fingers.take();
    fingers.lift(1);
    expect(fingers.take()).toEqual({ drag: [0, 0], spread: 0, twist: 0 });
    fingers.press(3, 900, 900);
    expect(fingers.take()).toEqual({ drag: [0, 0], spread: 0, twist: 0 });
    fingers.clear();
    fingers.move(2, 0, 0);
    expect(fingers.take().drag).toEqual([0, 0]);
  });
});
