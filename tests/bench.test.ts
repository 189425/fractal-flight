import { describe, expect, it } from 'vitest';
import { comfortable, deviceName, doubts, toText, verdict, type FlightResult, type Report, type ViewResult } from '../src/bench/report';
import { PARTS, sceneOf } from '../src/bench/run';
import { geometricMean, quantile, smoothness, spread } from '../src/bench/stats';
import { FLIGHT_SECONDS, FLIGHTS, VIEWS } from '../src/bench/suite';
import { Pacer } from '../src/gpu/pacer';
import { showcaseTrack } from '../src/showcase/flights';
import { trackSeconds } from '../src/showcase/track';

describe('statistics', () => {
  it('find the middle and the ends', () => {
    expect(quantile([4, 1, 3, 2], 0.5)).toBe(2.5);
    expect(quantile([], 0.5)).toBe(0);
    expect(geometricMean([1, 100])).toBeCloseTo(10);
    expect(spread([1, 2, 3, 10])).toMatchObject({ mean: 4, median: 2.5, max: 10 });
  });

  it('tell late frames from regular ones', () => {
    const gaps = [...new Array<number>(99).fill(16.7), 50];
    const { fps, low1Fps, late } = smoothness(gaps, 16.7);
    expect(fps).toBeCloseTo(1000 / (0.99 * 16.7 + 0.5), 5);
    expect(low1Fps).toBeCloseTo(20);
    expect(late).toBeCloseTo(0.01);
  });
});

describe('the performance test', () => {
  it('uses scenes and flights that exist, for as long as they last', () => {
    for (const { flight, at } of VIEWS) expect(trackSeconds(showcaseTrack(flight)!), flight).toBeGreaterThan(at);
    for (const { flight, from } of FLIGHTS) {
      expect(trackSeconds(showcaseTrack(flight)!), flight).toBeGreaterThan(from + FLIGHT_SECONDS);
      expect(sceneOf(flight).fractal).toBe(flight);
    }
    expect(PARTS).toBeGreaterThan(VIEWS.length);
  });
});

const view = (ms: number, rounds = [ms, ms]): ViewResult => ({
  flight: 'menger',
  place: 'deep',
  at: 90,
  label: 'Menger sponge',
  logDistance: -29,
  scale: 1,
  frames: 40,
  ms,
  rounds,
  gpuMs: spread([ms]),
  eachMs: ms,
  cpuMs: spread([0.2]),
  passes: { approach: 0.1 * ms, march: 0.4 * ms, light: 0.4 * ms, blend: 0.1 * ms },
});

const flight = (fps: number, scale: number, cpu = 0.5): FlightResult => ({
  flight: 'menger',
  label: 'Menger sponge',
  from: 38,
  fps,
  low1Fps: fps - 2,
  late: 0,
  scale,
  gpuMs: spread([11]),
  cpuMs: spread([cpu]),
  gaps: [1000 / fps],
  gpu: [11],
  cpu: [cpu],
  scales: [scale],
});

const report = (views: ViewResult[], flights: FlightResult[]): Report => ({
  format: 'fractal-flight-performance',
  suite: 1,
  app: '1.0.0',
  date: '2026-01-02T03:04:05.000Z',
  device: {
    graphics: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786) Direct3D11 vs_5_0 ps_5_0, D3D11)',
    adapter: { vendor: 'nvidia', architecture: 'lovelace', device: '', description: '' },
    browser: 'A browser',
    touch: false,
    cores: 8,
    memoryGb: null,
    pluggedIn: null,
    screen: { width: 1920, height: 1080, pixelRatio: 1 },
    canvas: { width: 1920, height: 1080 },
    refreshHz: 144,
    gpuTimestamps: true,
    limits: { texture: 8192, buffer: 1 },
  },
  score: 100,
  compileMs: { menger: 200 },
  views,
  variants: [{ name: 'Soft shadows off', share: 0.64 }],
  flights,
});

describe('the report', () => {
  it('says what the numbers mean', () => {
    expect(verdict(report([view(8)], [flight(60, 1)]))).toMatch(/steady 60 fps in full resolution/);
    expect(verdict(report([view(30)], [flight(60, 0.5)]))).toMatch(/50% of full resolution.*Menger sponge, deep zoom/);
    expect(verdict(report([view(30)], [flight(31, 0.3)]))).toMatch(/Averages 31 fps in flight, short of 60/);
    expect(verdict(report([view(30)], [flight(40, 1, 20)]))).toMatch(/processor holds it back/);
    expect(comfortable(report([view(8), view(30)], [flight(60, 1)]))).toBe(1);
  });

  it('mentions a graphics card that changes its speed', () => {
    const even = flight(60, 1);
    expect(doubts(report([view(10, [10, 11]), view(10, [10, 30])], [even]))).toBe('');
    expect(doubts(report([view(10, [10, 30]), view(10, [30, 10])], [even]))).toMatch(/^2 of 2 views.*stay cool/);
    const hot = { ...even, gpuMs: spread([11, 11, 12, 140]) };
    expect(doubts(report([view(10)], [even, hot]))).toMatch(/^In 1 of 2 flights.*stay cool/);
  });

  it('names the graphics card', () => {
    const { device } = report([], []);
    expect(deviceName(device)).toBe('NVIDIA GeForce RTX 4070');
    expect(deviceName({ ...device, graphics: 'Apple GPU' })).toBe('Apple GPU');
    expect(deviceName({ ...device, graphics: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)' })).toMatch(/Apple M2/);
    expect(deviceName({ ...device, graphics: '' })).toBe('nvidia lovelace');
  });

  it('becomes a text with a row for every measurement', () => {
    const text = toText(report([view(8), view(30)], [flight(60, 1)]));
    expect(text.match(/^\| Menger sponge, deep zoom \|/gm)).toHaveLength(2);
    expect(text).toMatch(/36% less drawing time/);
    expect(text).not.toMatch(/NaN|undefined/);
  });
});

describe('the pacer', () => {
  /** Frames drawn on a display with this many refreshes a second. */
  const run = (hz: number, target: number, refreshes = 300): { drawn: number; pacer: Pacer } => {
    const pacer = new Pacer();
    let drawn = 0;
    for (let i = 0; i < refreshes; i++) {
      if (!pacer.due(1000 + (i * 1000) / hz, target)) continue;
      pacer.drawn();
      if (i >= refreshes - 120) drawn++;
    }
    return { drawn, pacer };
  };

  it('draws on every refresh of an ordinary display, and on some of a fast one', () => {
    expect(run(60, 60).drawn).toBe(120);
    expect(run(144, 60).drawn).toBe(60);
    expect(run(240, 60).drawn).toBe(30);
    expect(run(240, 120).drawn).toBe(60);
    expect(run(59.94, 60).drawn).toBe(120);
  });

  it('knows how long a frame lasts', () => {
    expect(run(240, 60).pacer.frameMs(60)).toBeCloseTo(1000 / 60, 1);
    expect(run(144, 60).pacer.frameMs(60)).toBeCloseTo(2000 / 144, 1);
  });

  it('does not take a busy graphics card for a slow display', () => {
    const { pacer } = run(120, 120);
    let now = 1e5;
    for (let i = 0; i < 200; i++) {
      now += 25;
      if (pacer.due(now, 120)) pacer.drawn();
    }
    expect(pacer.refresh).toBeCloseTo(1000 / 120, 1);
  });
});
