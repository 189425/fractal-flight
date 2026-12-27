import './style.css';
import { Flight, type FlightInput } from './camera/flight';
import { runTest, PARTS, sceneOf, type Host } from './bench/run';
import type { FrameSample } from './bench/stats';
import { Input } from './camera/input';
import { dot, length, rotate, scale } from './camera/math';
import { gapBetween, Location, type Offset } from './deep/location';
import { fractalMap, type FractalMap } from './deep/maps';
import { Accumulator, jitterFor, MAX_SAMPLES } from './gpu/accumulator';
import { UnsupportedError } from './gpu/device';
import { viewFrom, type View } from './gpu/frame';
import { Pacer } from './gpu/pacer';
import { Renderer } from './gpu/renderer';
import { ResolutionController } from './gpu/resolution';
import { Animator } from './params/animate';
import { FRACTAL_IDS, FRACTALS } from './params/fractals';
import { PRESETS } from './params/presets';
import { appliesTo, findParam, SCHEMA, type ParamValues } from './params/schema';
import { ParamStore, type Pose, type Scene } from './params/store';
import { decodeScene, encodeScene } from './params/url';
import { showcaseTrack } from './showcase/flights';
import { between, poseOf, sampleTrack, trackSeconds, type Track } from './showcase/track';
import { toggleFullscreen } from './ui/fullscreen';
import { Hud } from './ui/hud';
import { showMessage } from './ui/message';
import { Panel } from './ui/panel';
import { showProgress, showReport } from './ui/report';
import { keepPicture } from './ui/save';
import { TouchControls } from './ui/touch';

const MAX_DT = 0.1; // after a stall, resume gently instead of jumping
const LINK_DELAY_MS = 800;
/** The still image takes over from the moving one in this time. */
const FADE_SECONDS = 0.3;
/** Moving frames repeat their sub-pixel offsets after this many. */
const JITTER_CYCLE = 256;
/** Distance to keep from a shape that is itself in motion, relative to its size. */
const BREATHING_ROOM = 2e-3;
/** Time to fade out before a showcase flight that starts somewhere else. Matches style.css. */
const FADE_OUT_MS = 350;
/** Samples per pixel in a screenshot, and how long to wait for them at most. */
const PICTURE_SAMPLES = 24;
const PICTURE_MS = 3000;
/** GPU time per frame while a screenshot is in the making; nothing else has to stay smooth. */
const PICTURE_BUDGET_MS = 30;
/** Screens finer than this many pixels per point are drawn a little coarser on touch devices: nobody sees it, and it saves half the work. */
const FINEST_TOUCH = 2;
const NO_INPUT: FlightInput = { move: [0, 0, 0], roll: 0, boost: false, look: [0, 0] };
const MAX_RECOVERIES = 3;
const RECOVERY_WINDOW_MS = 60_000;

/** A showcase flight in progress. */
interface Tour {
  readonly track: Track;
  readonly length: number;
  /** What the shape was at the start; the way was planned around that. */
  readonly shape: string;
  seconds: number;
  /** Where the last frame was, from the track's focus. */
  offset: Offset;
}

/** A screenshot in the making. */
interface Exposure {
  readonly since: number;
  readonly done: (picture: Blob) => void;
  readonly failed: (reason: Error) => void;
}

/** A performance test, until its report is closed. */
interface Test {
  /** The test draws by itself. */
  drawing: boolean;
  /** Hears of every frame the app draws for it. */
  probe: ((frame: FrameSample) => void) | null;
  readonly stop: AbortController;
}

class App {
  private readonly store = new ParamStore();
  private readonly animator = new Animator();
  private readonly location = new Location();
  private readonly flight = new Flight(this.location);
  private readonly resolution = new ResolutionController();
  private readonly accumulator = new Accumulator();
  private readonly pacer = new Pacer();
  private readonly input: Input;
  private readonly hud: Hud;
  private readonly panel: Panel;
  private readonly pads: TouchControls;

  private renderer: Renderer | null = null;
  private size: readonly [number, number] = [1, 1];
  /** Something outside the parameters and camera requires a new image. */
  private stale = true;
  private seenVersion = -1;
  private map: FractalMap = fractalMap(this.store.fractal, this.store.values);
  /** log2 of the unit the shader measures in; kept when the camera has no distance to go by. */
  private unit = 0;
  private frame = 0;
  /** Share of the still image in what is on screen. */
  private fade = 0;
  private tour: Tour | null = null;
  private dimming = false;
  /** Where "reset view" goes, when a preset set its own viewpoint. */
  private home: Pose | null = null;
  private lastFrame = 0;
  /** What the last frame was drawn with. */
  private drawn: ParamValues = this.store.values;
  private exposure: Exposure | null = null;
  private test: Test | null = null;
  /** Done when the shaders of all fractals are compiled. */
  private others: Promise<void> = Promise.resolve();
  private byTouch = false;
  private linkDirtySince: number | null = null;
  private readonly losses: number[] = [];

  private frameMs = 16.7;
  private gpuMs = 0;
  private shown = { width: 1, height: 1, scale: 1 };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly ui: HTMLElement,
  ) {
    this.loadScene(decodeScene(location.hash) ?? { fractal: 'mandelbulb', params: {} }, false);
    this.hud = new Hud(ui);
    this.panel = new Panel(ui, this.store, {
      chooseFractal: (fractal) => {
        // Keep the look, and what was set for each fractal before.
        this.loadScene({ fractal, params: { ...this.store.values } }, true);
        this.panel.clearPreset();
      },
      choosePreset: (index) => {
        const preset = PRESETS[index];
        if (!preset) return;
        this.loadScene(preset.scene, true);
        this.home = preset.scene.pose;
        this.panel.sync();
      },
      showcase: (preset) => void this.toggleShowcase(preset),
      resetParams: () => {
        this.store.load({ fractal: this.store.fractal, params: {} }, false);
        this.panel.clearPreset();
      },
      resetView: () => this.resetView(),
      copyLink: () => void this.copyLink(),
      screenshot: () => void this.screenshot(),
      testPerformance: () => void this.testPerformance(),
      fullscreen: () => void this.fullscreen(),
      pause: (on) => (this.animator.paused = on),
    });
    this.pads = new TouchControls(ui, {
      toggleMenu: () => ui.classList.toggle('menu'),
      showcase: () => this.panel.showcase(),
      screenshot: () => void this.screenshot(),
      fullscreen: () => void this.fullscreen(),
    });
    /** Keys do nothing while a test runs. */
    const free = (act: () => void) => (): void => {
      if (!this.test) act();
    };
    this.input = new Input(canvas, this.pads, {
      fullscreen: free(() => void this.fullscreen()),
      toggleUi: free(() => ui.classList.toggle('hidden')),
      resetView: free(() => this.resetView()),
      showcase: free(() => this.panel.showcase()),
      screenshot: free(() => void this.screenshot()),
      cancel: () => this.test?.stop.abort(new Error('Test stopped')),
      scroll: (notches) => this.flight.changeSpeed(notches),
      captured: (on) => {
        ui.classList.toggle('flying', on);
        if (on) this.takeOver();
      },
      touching: (on) => this.setTouch(on),
      touched: () => this.takeOver(),
    });
    window.addEventListener('popstate', () => {
      const scene = decodeScene(location.hash);
      if (!scene) return;
      this.loadScene(scene, false);
      this.panel.clearPreset();
    });
    this.watchSize();
  }

  async start(): Promise<void> {
    await this.connect();
    if (this.byTouch) this.hud.say('Drag to look around. Spread two fingers to fly closer.', 6);
    requestAnimationFrame((now) => {
      this.lastFrame = now;
      this.tick(now);
    });
  }

  // GPU lifetime

  private async connect(): Promise<void> {
    const renderer = await Renderer.create(this.canvas);
    await renderer.prepare(this.store.fractal, this.map.turned);
    this.renderer = renderer;
    this.stale = true;
    this.resolution.caution();
    void renderer.lost.then((info) => this.recover(info));
    // Not to be waited for, or the first picture would come after all of them.
    this.others = this.compileOthers(renderer);
  }

  /** Compiles everything else in the background, so that switching fractals is instant. */
  private async compileOthers(renderer: Renderer): Promise<void> {
    try {
      for (const id of FRACTAL_IDS) await renderer.prepare(id, false);
      for (const id of FRACTAL_IDS) if (FRACTALS[id].rotation) await renderer.prepare(id, true);
    } catch (error) {
      if (this.renderer === renderer) report(this.ui, error);
    }
  }

  private async recover(info: GPUDeviceLostInfo): Promise<void> {
    this.renderer = null;
    const now = performance.now();
    this.losses.push(now);
    const recent = this.losses.filter((t) => now - t < RECOVERY_WINDOW_MS).length;
    console.warn(`GPU device lost (${info.reason || 'unknown'}): ${info.message}`);
    if (recent > MAX_RECOVERIES) {
      showMessage(
        this.ui,
        'The graphics card keeps resetting',
        'Rendering stopped to protect it. Lower the step count or the iterations, or close other programs that use the graphics card, then try again.',
      );
      return;
    }
    try {
      await this.connect();
      this.hud.say('Graphics restarted');
    } catch (error) {
      report(this.ui, error);
    }
  }

  private watchSize(): void {
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const exact = entry.devicePixelContentBoxSize?.[0];
      const box = entry.contentBoxSize[0];
      const finest = this.byTouch ? FINEST_TOUCH : Infinity;
      const pixels = (points = 1, exact?: number): number => {
        const about = points * window.devicePixelRatio;
        // The exact number settles the rounding. An emulated phone gives that of the real screen instead.
        const number = exact !== undefined && Math.abs(exact - about) < 2 ? exact : about;
        return Math.round(Math.min(number, points * finest));
      };
      this.size = [pixels(box?.inlineSize, exact?.inlineSize), pixels(box?.blockSize, exact?.blockSize)];
      this.stale = true;
    });
    try {
      observer.observe(this.canvas, { box: 'device-pixel-content-box' });
    } catch {
      observer.observe(this.canvas); // Safari has no device-pixel box
    }
  }

  /** Shows the controls for fingers, or the ones for mouse and keyboard. */
  private setTouch(on: boolean): void {
    this.byTouch = on;
    this.ui.classList.toggle('touch', on);
    if (!on) this.ui.classList.remove('menu');
  }

  // Scenes

  private loadScene(scene: Scene, keepQuality: boolean): void {
    this.endTour();
    this.store.load(scene, keepQuality);
    this.home = null;
    this.reshape(this.store.values);
    if (scene.pose) this.goTo(scene.pose);
    else this.resetView();
    this.resolution.caution();
  }

  private goTo(pose: Pose): void {
    this.endTour();
    this.location.place([{ vector: pose.position, exponent: 0 }, ...(pose.beyond ?? [])]);
    this.flight.halt(pose.orientation);
    this.stale = true;
  }

  /** Back to the preset's viewpoint, or to an overview of the whole fractal. */
  private resetView(): void {
    if (this.home) return this.goTo(this.home);
    this.endTour();
    const info = FRACTALS[this.store.fractal];
    this.location.placeAt(scale(info.start, info.bound(this.store.values)));
    this.flight.haltLookingAt([0, 0, 0]);
    this.stale = true;
  }

  /** Tells the camera's side about the shape as it is now. */
  private reshape(values: ParamValues): void {
    const { fractal } = this.store;
    this.map = fractalMap(fractal, values);
    this.location.setMap(this.map, FRACTALS[fractal].bound(values));
  }

  // Showcase flights

  private async toggleShowcase(preset: number | null): Promise<void> {
    if (this.tour) return this.takeOver();
    if (this.dimming) return;
    const chosen = preset === null ? undefined : PRESETS[preset];
    const { fractal, values, oscillations } = this.store;
    const track = showcaseTrack(chosen?.name ?? fractal);
    if (!track) return;
    // The way was planned around this very shape. The look is the viewer's to choose.
    const isShape = (id: string): boolean => findParam(id)?.group === 'shape';
    const shape = Object.fromEntries(
      SCHEMA.filter((p) => isShape(p.id)).map((p) => [p.id, chosen?.scene.params[p.id] ?? p.default]),
    );
    const scene: Scene = {
      fractal: chosen?.scene.fractal ?? fractal,
      params: { ...values, ...shape },
      oscillations: [
        ...(chosen?.scene.oscillations ?? []).filter((o) => isShape(o.param)),
        ...oscillations.filter((o) => !isShape(o.param)),
      ],
    };
    // "Back" in the browser returns to the view from before.
    this.updateAddress();
    history.pushState(null, '', location.href);

    const start = poseOf(sampleTrack(track, 0));
    this.ui.classList.remove('menu');
    if (!this.isAt(start)) {
      this.dimming = true;
      this.canvas.classList.add('dimmed');
      await new Promise((done) => setTimeout(done, FADE_OUT_MS));
      this.dimming = false;
    }
    this.setOff(scene, track, 0);
    this.home = chosen?.scene.pose ?? null;
    this.panel.sync();
    this.panel.setTouring(true);
    this.pads.setTouring(true);
    this.ui.classList.add('touring');
    this.canvas.classList.remove('dimmed');
    const how = this.byTouch ? 'Touch the view' : 'Click the view or press a flight key';
    this.hud.say(`Showcase flight. ${how} to take over.`, 5);
  }

  /** Puts the camera on a track. */
  private setOff(scene: Scene, track: Track, seconds: number): void {
    const from = sampleTrack(track, seconds);
    this.loadScene({ ...scene, pose: poseOf(from) }, true);
    this.store.set('endless', true);
    this.animator.restart();
    this.tour = { track, length: trackSeconds(track), shape: this.describeShape(), seconds, offset: from.offset };
  }

  private describeShape(): string {
    const { fractal, values, oscillations } = this.store;
    const own = SCHEMA.filter((p) => p.id === 'endless' || (p.group === 'shape' && appliesTo(p, fractal)));
    const moving = oscillations.filter((o) => findParam(o.param)?.group === 'shape');
    return JSON.stringify([fractal, own.map((p) => values[p.id]), moving]);
  }

  /** Whether the camera is so close to this pose that going there would not show. */
  private isAt(pose: Pose): boolean {
    const { links, logDistance } = this.location;
    if (logDistance === -Infinity) return false;
    const to = [{ vector: pose.position, exponent: 0 }, ...(pose.beyond ?? [])];
    const unit = Math.floor(logDistance);
    const facing = rotate(pose.orientation, [0, 0, -1]);
    return (
      length(gapBetween(links, to, unit)) < 2e-3 &&
      dot(facing, rotate(this.flight.orientation, [0, 0, -1])) > 0.99999
    );
  }

  /** The next frame of the flight. Returns whether the camera moved. */
  private advanceTour(tour: Tour, dt: number): boolean {
    if (this.animator.paused) return false;
    const from = tour.offset;
    tour.seconds += dt;
    const { links, offset, orientation } = sampleTrack(tour.track, tour.seconds);
    const step = between(from, offset, offset.exponent);
    tour.offset = offset;
    this.location.follow(links, step, offset.exponent);
    this.flight.glide(orientation, scale(step, 1 / dt), offset.exponent);
    this.hud.setProgress(Math.min(tour.seconds / tour.length, 1));
    if (tour.seconds >= tour.length) {
      this.endTour();
      this.flight.halt(orientation);
    }
    return true;
  }

  /** Hands the camera over where it is, still in motion. */
  private takeOver(): void {
    if (!this.tour) return;
    this.endTour();
    this.linkDirtySince = this.lastFrame;
  }

  private endTour(): void {
    if (!this.tour) return;
    this.tour = null;
    this.hud.setProgress(0);
    this.panel.setTouring(false);
    this.pads.setTouring(false);
    this.ui.classList.remove('touring');
  }

  private get pose(): Pose {
    const [first, ...beyond] = this.location.links;
    return { position: first?.vector ?? [0, 0, 4], orientation: this.flight.orientation, beyond };
  }

  private currentScene(): Scene {
    const { fractal, values, oscillations } = this.store;
    return { fractal, params: values, pose: this.pose, oscillations };
  }

  private updateAddress(): string {
    this.linkDirtySince = null;
    history.replaceState(null, '', `#${encodeScene(this.currentScene())}`);
    return location.href;
  }

  private async copyLink(): Promise<void> {
    const link = this.updateAddress();
    try {
      await navigator.clipboard.writeText(link);
      this.hud.say('Link copied');
    } catch {
      this.hud.say('Copy the link from the address bar');
    }
  }

  private async fullscreen(): Promise<void> {
    if (!(await toggleFullscreen())) this.hud.say('Fullscreen is not available here');
  }

  // Screenshots

  private async screenshot(): Promise<void> {
    if (this.exposure || !this.renderer) return;
    const picture = new Promise<Blob>((done, failed) => {
      this.exposure = { since: performance.now(), done, failed };
    });
    try {
      const { width, height } = this.canvas;
      const how = await keepPicture(picture);
      this.hud.say(`Screenshot ${how === 'copied' ? 'copied' : 'saved as a file'}, ${width} × ${height}`);
    } catch {
      this.hud.say('The screenshot did not work. Please try again.');
    }
  }

  /** Everything stands still until the picture is sharp. Then it is taken. */
  private expose(renderer: Renderer, exposure: Exposure, dt: number): void {
    const { accumulator, canvas } = this;
    const late = performance.now() - exposure.since > PICTURE_MS;
    if (accumulator.samples < (late ? 1 : PICTURE_SAMPLES)) {
      this.drawStill(renderer, this.drawn, dt, PICTURE_BUDGET_MS);
      return;
    }
    renderer.showStill();
    this.fade = 1;
    this.exposure = null;
    // In the same task as the drawing: afterwards the canvas belongs to the screen.
    canvas.toBlob((blob) => {
      if (blob) exposure.done(blob);
      else exposure.failed(new Error('The browser made no picture of the canvas.'));
    }, 'image/png');
  }

  // Performance test

  private async testPerformance(): Promise<void> {
    const { renderer, store, ui } = this;
    if (this.test || !renderer) return;
    this.endTour();
    const before = { scene: this.currentScene(), values: { ...store.values }, home: this.home };
    const test: Test = { drawing: true, probe: null, stop: new AbortController() };
    this.test = test;
    document.body.classList.add('testing');
    ui.classList.remove('menu', 'hidden');
    const progress = showProgress(ui, () => test.stop.abort(new Error('Test stopped')));
    const hide = (): void => {
      if (document.hidden) test.stop.abort(new Error('The test only runs while the page is in view. It has stopped.'));
    };
    document.addEventListener('visibilitychange', hide);
    // The same settings everywhere, or the results could not be compared.
    for (const p of SCHEMA) store.set(p.id, p.default);

    const getSize = (): readonly [number, number] => this.size;
    const getRefresh = (): number => this.pacer.refresh;
    const host: Host = {
      renderer,
      canvas: this.canvas,
      get size() {
        return getSize();
      },
      get refreshMs() {
        return getRefresh();
      },
      fly: async (flight, from, seconds, probe) => {
        const track = showcaseTrack(flight);
        if (!track) return;
        this.setOff(sceneOf(flight), track, from);
        test.drawing = false;
        let time = 0;
        try {
          await new Promise<void>((done, failed) => {
            test.stop.signal.addEventListener('abort', () => failed(test.stop.signal.reason as Error), { once: true });
            void renderer.lost.then((info) => failed(new Error(`The graphics card was reset: ${info.message}`)));
            test.probe = (frame) => {
              probe(frame);
              time += frame.gapMs;
              if (time >= seconds * 1000) done();
            };
          });
        } finally {
          test.probe = null;
          test.drawing = true;
          this.endTour();
        }
      },
    };

    const finish = (): void => {
      this.test = null;
      document.body.classList.remove('testing');
      this.loadScene(before.scene, false);
      for (const p of SCHEMA) store.set(p.id, before.values[p.id]);
      this.home = before.home;
      this.panel.sync();
    };
    try {
      await this.others; // compiling would slow down the first views
      const report = await runTest(host, test.stop.signal, (part, text) =>
        progress.set((part - 1) / PARTS, `${part} of ${PARTS}: ${text}`),
      );
      showReport(ui, report, {
        again: () => {
          finish();
          void this.testPerformance();
        },
        close: finish,
      });
    } catch (error) {
      finish();
      this.hud.say(error instanceof Error ? error.message : String(error), 5);
    } finally {
      progress.remove();
      document.removeEventListener('visibilitychange', hide);
      test.drawing = false;
    }
  }

  // Frame loop

  private readonly tick = (now: number): void => {
    requestAnimationFrame(this.tick);
    if (this.test?.drawing) {
      this.lastFrame = now;
      return;
    }
    if (!this.pacer.due(now, this.store.values.targetFps) || this.renderer?.busy) return;
    const elapsed = now - this.lastFrame;
    this.lastFrame = now;
    if (elapsed <= 0 || !this.renderer) return;
    const start = performance.now();
    if (elapsed < 1000) this.frameMs += (elapsed - this.frameMs) * 0.1;
    this.advance(this.renderer, now, Math.min(elapsed / 1000, MAX_DT));
    this.test?.probe?.({
      gapMs: elapsed,
      cpuMs: performance.now() - start,
      gpuMs: this.gpuMs,
      scale: this.shown.scale,
    });
  };

  private advance(renderer: Renderer, now: number, dt: number): void {
    const { store, flight, accumulator, location } = this;
    if (this.exposure && !this.stale) return this.expose(renderer, this.exposure, dt);

    const values = this.animator.apply(store.values, store.oscillations, dt);
    this.drawn = values;
    const edited = store.version !== this.seenVersion;
    this.seenVersion = store.version;
    const animating = store.oscillations.length > 0 && !this.animator.paused;
    const reshaping = animating && store.oscillations.some((o) => findParam(o.param)?.group === 'shape');
    if (edited || reshaping) this.reshape(values);

    const bound = FRACTALS[store.fractal].bound(values);
    const sampled = this.input.sample(values.fov, dt);
    const input = this.test ? NO_INPUT : sampled;
    if (this.tour && (isSteering(input) || (edited && this.tour.shape !== this.describeShape()))) this.takeOver();
    const moved = this.tour
      ? this.advanceTour(this.tour, dt)
      : flight.update(dt, input, {
          maxRadius: 8 * bound,
          keepAway: reshaping ? Math.log2(BREATHING_ROOM * bound) : -Infinity,
        });
    if (this.tour) this.linkDirtySince = null;
    else if (moved || edited) this.linkDirtySince = now;
    if (this.linkDirtySince !== null && now - this.linkDirtySince > LINK_DELAY_MS) this.updateAddress();

    if (moved || edited || animating || this.stale) {
      accumulator.reset();
      this.stale = !this.drawMoving(renderer, values);
    } else {
      const rested = accumulator.refine(this.shown.scale);
      if (rested > 0) this.drawMoving(renderer, values, rested);
      else this.drawStill(renderer, values, dt);
    }

    this.hud.update(now, () => ({
      fps: 1000 / this.frameMs,
      frameMs: this.frameMs,
      gpuMs: this.gpuMs,
      ...this.shown,
      samples: accumulator.samples,
      maxSamples: MAX_SAMPLES,
      logDistance: location.logDistance,
      speed: flight.speed,
    }));
  }

  private fitCanvas(renderer: Renderer): readonly [number, number] {
    const width = Math.max(1, Math.min(this.size[0], renderer.maxSize));
    const height = Math.max(1, Math.min(this.size[1], renderer.maxSize));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    renderer.resize(width, height);
    return [width, height];
  }

  private view(
    values: ParamValues,
    size: readonly [number, number],
    resting: boolean,
    jitter: readonly [number, number],
  ): View {
    const { logDistance } = this.location;
    if (logDistance !== -Infinity) this.unit = Math.floor(logDistance);
    return viewFrom(this.location, this.unit, {
      fractal: this.store.fractal,
      values,
      map: this.map,
      orientation: this.flight.orientation,
      width: size[0],
      height: size[1],
      screenHeight: this.canvas.height,
      resting,
      jitter,
      frame: this.frame++,
    });
  }

  /** One frame at the internal resolution that fits the time budget. `rested` counts those since the view stopped. */
  private drawMoving(renderer: Renderer, values: ParamValues, rested = 0): boolean {
    const [canvasWidth, canvasHeight] = this.fitCanvas(renderer);
    const { autoResolution, resolutionScale, targetFps } = this.store.values;
    const scale = this.resolution.current(autoResolution, resolutionScale);
    const width = Math.max(1, Math.round(canvasWidth * scale));
    const height = Math.max(1, Math.round(canvasHeight * scale));
    if (!renderer.isReady(this.store.fractal, this.map.turned)) {
      void renderer.prepare(this.store.fractal, this.map.turned);
      return false;
    }
    const view = this.view(values, [width, height], false, jitterFor(1 + (this.frame % JITTER_CYCLE)));
    renderer.render({
      view,
      orbit: this.location.orbit,
      moved: this.location.takeMoved(view.unit),
      rested,
      still: 0,
      onGpuTime: (ms) => {
        this.gpuMs = ms;
        this.accumulator.estimate(ms / (width * height), canvasWidth);
        this.resolution.report(ms, scale, this.pacer.frameMs(targetFps), resolutionScale);
      },
    });
    this.pacer.drawn();
    this.fade = 0;
    this.shown = { width, height, scale };
    return true;
  }

  /** The view is at rest: add to the full-resolution, anti-aliased image. */
  private drawStill(renderer: Renderer, values: ParamValues, dt: number, budget?: number): void {
    const { width, height } = this.canvas;
    const strip = this.accumulator.next(height, budget);
    if (!strip) return;
    this.pacer.drawn();
    if (this.accumulator.samples > 0) this.fade = Math.min(1, this.fade + dt / FADE_SECONDS);
    renderer.render({
      view: this.view(values, [width, height], true, strip.jitter),
      orbit: this.location.orbit,
      moved: null,
      rested: 0,
      strip,
      still: this.fade,
      onGpuTime: (ms) => {
        this.gpuMs = ms;
        this.accumulator.report(ms, strip, height);
      },
    });
    if (this.fade > 0) this.shown = { width, height, scale: 1 };
  }
}

const isSteering = ({ move, look, roll }: FlightInput): boolean => [...move, ...look, roll].some((x) => x !== 0);

function report(ui: HTMLElement, error: unknown): void {
  console.error(error);
  if (error instanceof UnsupportedError) {
    showMessage(ui, 'This page needs WebGPU to draw', error.message);
  } else {
    showMessage(ui, 'The fractal could not be drawn', error instanceof Error ? error.message : String(error));
  }
}

const canvas = document.querySelector<HTMLCanvasElement>('#view');
const ui = document.querySelector<HTMLElement>('#ui');
if (canvas && ui) {
  const app = new App(canvas, ui);
  if (import.meta.env.DEV) Object.assign(window, { app }); // for poking at from the console
  app.start().catch((error: unknown) => report(ui, error));
}
