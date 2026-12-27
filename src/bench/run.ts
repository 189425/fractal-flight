import { version } from '../../package.json';
import { Location } from '../deep/location';
import { fractalMap } from '../deep/maps';
import { jitterFor } from '../gpu/accumulator';
import { viewFrom } from '../gpu/frame';
import type { Renderer } from '../gpu/renderer';
import { PASSES, type PassTimes } from '../gpu/timer';
import { FRACTALS, isFractalId } from '../params/fractals';
import { PRESETS } from '../params/presets';
import { defaults, type ParamValues } from '../params/schema';
import type { Scene } from '../params/store';
import { showcaseTrack } from '../showcase/flights';
import { sampleTrack } from '../showcase/track';
import { describeDevice } from './device';
import { PLACES, type FlightResult, type Report, type VariantResult, type ViewResult } from './report';
import { geometricMean, mean, quantile, smoothness, spread, type FrameSample } from './stats';
import { FLIGHT_SECONDS, FLIGHTS, SETTLE_SECONDS, SUITE, VARIANTS, VIEW_PIXELS, VIEW_SIZE, VIEWS, type ViewTest } from './suite';

const TARGET_FPS = 60;
/** A graphics card needs a moment to get up to speed. */
const WARM_UP_MS = 250;
const MEASURE_MS = 450;
const FEWEST = 6;
/** Other programs use the graphics card too, but rarely both times. */
const ROUNDS = 2;
const MOST = 400;
/** Enough to keep the GPU busy all the time. */
const IN_FLIGHT = 2;
/** Views expected to take longer than this at full size are drawn smaller: long frames make the system reset the GPU. */
const LONGEST_MS = 150;

/** What the test needs from the app. */
export interface Host {
  readonly renderer: Renderer;
  readonly canvas: HTMLCanvasElement;
  /** Size of the canvas when the app draws. */
  readonly size: readonly [number, number];
  readonly refreshMs: number;
  /** Flies a part of a showcase flight the way it always does, and reports every frame. */
  fly(flight: string, from: number, seconds: number, probe: (frame: FrameSample) => void): Promise<void>;
}

export function sceneOf(flight: string): Scene {
  if (isFractalId(flight)) return { fractal: flight, params: {} };
  const preset = PRESETS.find((p) => p.name === flight);
  if (!preset) throw new Error(`There is no flight called ${flight}.`);
  return preset.scene;
}

export const flightLabel = (flight: string): string => (isFractalId(flight) ? FRACTALS[flight].label : flight);

interface Measured {
  readonly frames: number;
  readonly gpu: readonly number[];
  readonly passes: readonly PassTimes[];
  readonly cpu: readonly number[];
  /** Time per frame while the GPU had no rest. */
  readonly eachMs: number;
}

/** Draws one view over and over, at a size that doesn't depend on the screen. */
class Easel {
  private readonly at = new Location();
  /** Never resolves; fails when the GPU goes away. */
  private readonly lost: Promise<never>;

  constructor(
    private readonly host: Host,
    private readonly signal: AbortSignal,
  ) {
    this.lost = host.renderer.lost.then((info) => {
      throw new Error(`The graphics card was reset: ${info.message || info.reason}`);
    });
    this.lost.catch(() => {}); // whoever waits for it hears of it
  }

  /** Returns the measurements for a share of the full width and height. */
  private async draw(test: ViewTest, extra: Partial<ParamValues>, scale: number, warmUp: number, ms: number): Promise<Measured> {
    const { renderer, canvas } = this.host;
    const scene = sceneOf(test.flight);
    const values = { ...defaults(), ...scene.params, ...extra } as ParamValues;
    const map = fractalMap(scene.fractal, values);
    const track = showcaseTrack(test.flight);
    if (!track) throw new Error(`There is no flight called ${test.flight}.`);
    const { links, orientation } = sampleTrack(track, test.at);
    this.at.setMap(map, FRACTALS[scene.fractal].bound(values));
    this.at.place(links);
    await renderer.prepare(scene.fractal, map.turned);
    if (canvas.width !== VIEW_SIZE[0] || canvas.height !== VIEW_SIZE[1]) [canvas.width, canvas.height] = VIEW_SIZE;
    renderer.resize(...VIEW_SIZE);

    const [width, height] = [Math.round(VIEW_SIZE[0] * scale), Math.round(VIEW_SIZE[1] * scale)];
    const gpu: number[] = [];
    const passes: PassTimes[] = [];
    const cpu: number[] = [];
    const ends: number[] = [];
    const running: Promise<void>[] = [];
    const start = performance.now();
    let frame = 0;
    for (;;) {
      this.signal.throwIfAborted();
      const before = performance.now();
      const warm = before - start > warmUp;
      const over = before - start > warmUp + ms || ends.length >= MOST;
      if (over && ends.length > FEWEST) break;
      renderer.render({
        view: viewFrom(this.at, Math.floor(this.at.logDistance), {
          fractal: scene.fractal,
          values,
          map,
          orientation,
          width,
          height,
          screenHeight: VIEW_SIZE[1],
          resting: false,
          jitter: jitterFor(1 + (frame % 256)),
          frame,
        }),
        orbit: this.at.orbit,
        moved: frame === 0 ? null : [0, 0, 0],
        rested: 0,
        still: 0,
        onGpuTime: (time, parts) => {
          if (!warm) return;
          gpu.push(time);
          passes.push(parts);
        },
      });
      if (warm) cpu.push(performance.now() - before);
      frame++;
      running.push(renderer.settled().then(() => void (warm && ends.push(performance.now()))));
      if (running.length >= IN_FLIGHT) await Promise.race([running.shift(), this.lost]);
    }
    await Promise.race([Promise.all(running), this.lost]);
    return { frames: ends.length, gpu, passes, cpu, eachMs: (ends[ends.length - 1]! - ends[0]!) / (ends.length - 1) };
  }

  private cost(m: Measured): number {
    return this.host.renderer.exactTimes ? quantile(m.gpu, 0.5) : m.eachMs;
  }

  /** `before` is the result of an earlier round. The faster one counts: whatever disturbs the test only adds time. */
  async measure(test: ViewTest, extra: Partial<ParamValues> = {}, before?: ViewResult): Promise<ViewResult> {
    let scale = before?.scale ?? 1;
    if (!before) {
      // A small picture first, to see what a large one would take.
      const small = this.cost(await this.draw(test, extra, 0.25, 60, 60)) * 16;
      scale = small < LONGEST_MS ? 1 : small < 4 * LONGEST_MS ? 0.5 : 0.25;
    }
    const m = await this.draw(test, extra, scale, WARM_UP_MS, MEASURE_MS);
    const part = (name: (typeof PASSES)[number]): number => quantile(m.passes.map((p) => p[name] ?? 0), 0.5);
    const ms = this.cost(m) / scale ** 2;
    const rounds = [...(before?.rounds ?? []), ms];
    if (before && before.ms <= ms) return { ...before, rounds };
    return {
      ...test,
      label: flightLabel(test.flight),
      logDistance: this.at.logDistance,
      scale,
      frames: m.frames,
      ms,
      rounds,
      gpuMs: spread(m.gpu),
      eachMs: m.eachMs,
      cpuMs: spread(m.cpu),
      passes: this.host.renderer.exactTimes
        ? { approach: part('approach'), march: part('march'), light: part('light'), blend: part('blend') }
        : null,
    };
  }
}

const rounded = (x: number): number => Math.round(x * 100) / 100;

async function measureFlight(host: Host, flight: string, from: number): Promise<FlightResult> {
  const frames: FrameSample[] = [];
  await host.fly(flight, from, FLIGHT_SECONDS, (f) => frames.push(f));
  let time = 0;
  const settled = frames.filter((f) => (time += f.gapMs) > SETTLE_SECONDS * 1000);
  const refreshes = Math.max(1, Math.floor(1000 / host.refreshMs / TARGET_FPS + 0.1));
  return {
    flight,
    label: flightLabel(flight),
    from,
    ...smoothness(settled.map((f) => f.gapMs), refreshes * host.refreshMs),
    scale: mean(settled.map((f) => f.scale)),
    gpuMs: spread(settled.map((f) => f.gpuMs)),
    cpuMs: spread(settled.map((f) => f.cpuMs)),
    gaps: settled.map((f) => rounded(f.gapMs)),
    gpu: settled.map((f) => rounded(f.gpuMs)),
    cpu: settled.map((f) => rounded(f.cpuMs)),
    scales: settled.map((f) => rounded(f.scale)),
  };
}

const SURFACES = VIEWS.filter((v) => v.place === 'surface');
/** How many parts the test has, for the progress display. */
export const PARTS = ROUNDS * (VIEWS.length + VARIANTS.length * SURFACES.length) + FLIGHTS.length;

/** Runs the whole test, a little over a minute. `progress` hears what comes next. */
export async function runTest(host: Host, signal: AbortSignal, progress: (part: number, text: string) => void): Promise<Report> {
  let part = 0;
  const next = (text: string): void => progress(++part, text);
  const easel = new Easel(host, signal);

  const usual = new Map<ViewTest, ViewResult>();
  const varied = VARIANTS.map(() => new Map<ViewTest, ViewResult>());
  for (let round = 0; round < ROUNDS; round++) {
    for (const test of VIEWS) {
      next(`${flightLabel(test.flight)}, ${PLACES[test.place]}`);
      usual.set(test, await easel.measure(test, {}, usual.get(test)));
      if (test.place !== 'surface') continue;
      for (const [i, { name, values }] of VARIANTS.entries()) {
        next(`${flightLabel(test.flight)}, ${name.toLowerCase()}`);
        varied[i]!.set(test, await easel.measure(test, values, varied[i]!.get(test)));
      }
    }
  }
  const views = [...usual.values()];
  const variants = VARIANTS.map(({ name }, i): VariantResult => {
    const ratios = [...varied[i]!].map(([test, v]) => v.ms / usual.get(test)!.ms);
    return { name, share: geometricMean(ratios) };
  });
  const flights: FlightResult[] = [];
  for (const { flight, from } of FLIGHTS) {
    signal.throwIfAborted();
    next(`${flightLabel(flight)}, in flight`);
    flights.push(await measureFlight(host, flight, from));
  }
  signal.throwIfAborted();
  return {
    format: 'fractal-flight-performance',
    suite: SUITE,
    app: version,
    date: new Date().toISOString(),
    device: await describeDevice(host.renderer, host.size, host.refreshMs),
    score: geometricMean(views.map((v) => VIEW_PIXELS / 1000 / v.ms)),
    compileMs: Object.fromEntries([...host.renderer.compileMs].map(([id, ms]) => [id, Math.round(ms)])),
    views,
    variants,
    flights,
  };
}
