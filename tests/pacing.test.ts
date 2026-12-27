import { describe, expect, it } from 'vitest';
import { Accumulator, jitterFor, MAX_SAMPLES } from '../src/gpu/accumulator';
import { MIN_SCALE, ResolutionController } from '../src/gpu/resolution';

/** Runs the controller against a GPU whose frame time is `fullMs` at scale 1, reported 3 frames late. */
function settle(controller: ResolutionController, fullMs: number, frames = 400, fps = 60): number[] {
  const waiting: number[] = [];
  const scales: number[] = [];
  for (let i = 0; i < frames; i++) {
    const scale = controller.current(true, 1);
    scales.push(scale);
    waiting.push(scale);
    if (waiting.length > 3) {
      const rendered = waiting.shift() as number;
      controller.report(fullMs * rendered * rendered, rendered, 1000 / fps, 1);
    }
  }
  return scales;
}

describe('dynamic resolution', () => {
  it('settles within the frame budget and stops changing', () => {
    for (const fullMs of [20, 60, 150]) {
      const scales = settle(new ResolutionController(), fullMs);
      const last = scales.at(-1)!;
      const ms = fullMs * last * last;
      expect(ms, `${fullMs} ms`).toBeLessThan(1000 / 60);
      expect(ms, `${fullMs} ms`).toBeGreaterThan(8);
      expect(new Set(scales.slice(-100)).size, `${fullMs} ms`).toBe(1);
    }
  });

  it('reaches full resolution when there is time to spare', () => {
    expect(settle(new ResolutionController(), 5).at(-1)).toBe(1);
  });

  it('drops within a few frames when the view gets expensive', () => {
    const controller = new ResolutionController();
    settle(controller, 5);
    const scales = settle(controller, 100, 8);
    expect(100 * scales.at(-1)! ** 2).toBeLessThan(1000 / 60);
  });

  it('ignores a single slow frame', () => {
    const controller = new ResolutionController();
    const before = settle(controller, 40).at(-1)!;
    controller.report(90, before, 1000 / 60, 1);
    expect(controller.current(true, 1)).toBe(before);
    expect(Math.min(...settle(controller, 40, 20))).toBeGreaterThan(0.95 * before);
  });

  it('never leaves its limits', () => {
    const controller = new ResolutionController();
    settle(controller, 1e5);
    expect(Math.abs(controller.current(true, 1) - MIN_SCALE)).toBeLessThan(1 / 64); // quantized
    settle(controller, 0.01);
    expect(controller.current(true, 0.6)).toBe(0.6);
  });

  /** Frame times with auto resolution off, for a GPU that needs `fullMs` at scale 1. */
  const manual = (fullMs: number, max: number): { longest: number; scale: number } => {
    const controller = new ResolutionController();
    let longest = 0;
    let scale = 0;
    for (let i = 0; i < 60; i++) {
      scale = controller.current(false, max);
      const ms = fullMs * scale * scale;
      longest = Math.max(longest, ms);
      controller.report(ms, scale, 60, max);
    }
    return { longest, scale };
  };

  it('reaches the chosen scale when auto is off, even below 60 fps', () => {
    expect(manual(60, 0.8).scale).toBe(0.8);
    expect(manual(60, 1).scale).toBe(1);
  });

  it('never risks a GPU reset on the way to a scale that is too expensive', () => {
    const { longest, scale } = manual(4000, 1);
    expect(longest).toBeLessThan(700);
    expect(4000 * scale * scale).toBeLessThan(170);
  });

  it('ignores unusable measurements', () => {
    const controller = new ResolutionController();
    const before = controller.current(true, 1);
    controller.report(NaN, 0.5, 60, 1);
    controller.report(0, 0.5, 60, 1);
    expect(controller.current(true, 1)).toBe(before);
  });
});

describe('still image', () => {
  const HEIGHT = 1000;

  /** Frames that refine the moving image before the still one starts. */
  const refining = (a: Accumulator, scale: number): number[] => {
    const frames: number[] = [];
    for (let n = a.refine(scale); n > 0 && frames.length < 1000; n = a.refine(scale)) frames.push(n);
    return frames;
  };

  it('refines the moving image from the first frame at rest', () => {
    for (const scale of [MIN_SCALE, 0.25, 0.5, 1]) {
      const frames = refining(new Accumulator(), scale);
      expect(frames, `${scale}`).toEqual(frames.map((_, i) => i + 1));
      // Long enough that a short pause doesn't start the still image, and never long.
      expect(frames.length, `${scale}`).toBeGreaterThanOrEqual(8);
      expect(frames.length, `${scale}`).toBeLessThanOrEqual(40);
      if (frames.length < 40) expect(frames.length * scale ** 2, `${scale}`).toBeGreaterThanOrEqual(1.5);
    }
  });

  it('refines again after every movement', () => {
    const a = new Accumulator();
    const frames = refining(a, 0.4);
    expect(a.refine(0.4)).toBe(0);
    a.reset();
    expect(refining(a, 0.4)).toEqual(frames);
  });

  it('covers every row of every sample exactly once, then stops', () => {
    const a = new Accumulator();
    const rows = Array.from({ length: MAX_SAMPLES }, () => new Uint8Array(HEIGHT));
    let guard = 0;
    while (!a.finished && guard++ < 1e5) {
      const sample = a.samples;
      const strip = a.next(HEIGHT);
      if (!strip) continue;
      expect(strip.first).toBe(sample === 0 && strip.y === 0);
      for (let y = strip.y; y < strip.y + strip.height; y++) rows[sample]![y]!++;
      a.report(3 + (sample % 5) * 7, strip, HEIGHT);
    }
    expect(rows.every((r) => r.every((n) => n === 1))).toBe(true);
    expect(a.next(HEIGHT)).toBeNull();
  });

  it('forgets the moving image it starts from, and weighs the rest about evenly', () => {
    const a = new Accumulator();
    const shares: number[] = [];
    let start = 1;
    while (!a.finished) {
      const strip = a.next(HEIGHT);
      if (!strip || strip.y > 0) continue;
      start *= 1 - strip.weight;
      shares.forEach((s, i) => (shares[i] = s * (1 - strip.weight)));
      shares.push(strip.weight);
    }
    expect(start).toBeLessThan(1e-3);
    expect(start + shares.reduce((x, y) => x + y)).toBeCloseTo(1);
    expect(Math.max(...shares)).toBeLessThan(2.5 / MAX_SAMPLES);
  });

  it('keeps strips near the budget once it knows what each part costs', () => {
    // Cheap sky above, expensive surface below.
    const cost = (y: number, h: number): number => {
      let ms = 0;
      for (let r = y; r < y + h; r++) ms += r < 400 ? 0.004 : 0.12;
      return ms;
    };
    const a = new Accumulator();
    a.estimate(0.12 / 1920 / 1.6, 1920);
    a.reset();
    let worst = 0;
    while (a.samples < 6) {
      const settled = a.samples >= 2;
      const strip = a.next(HEIGHT);
      if (!strip) continue;
      const ms = cost(strip.y, strip.height);
      if (settled) worst = Math.max(worst, ms);
      a.report(ms, strip, HEIGHT);
    }
    expect(worst).toBeLessThan(16);
  });

  it('jitters within the pixel, around its center', () => {
    const all = Array.from({ length: MAX_SAMPLES }, (_, i) => jitterFor(i));
    expect(all[0]).toEqual([0, 0]);
    for (const axis of [0, 1] as const) {
      expect(Math.max(...all.map((j) => Math.abs(j[axis])))).toBeLessThanOrEqual(0.5);
      expect(all.reduce((sum, j) => sum + j[axis], 0) / all.length).toBeCloseTo(0, 1);
    }
    expect(new Set(all.map(String)).size).toBe(MAX_SAMPLES);
  });
});
