import './style.css';
import { Flight, type FlightInput } from './camera/flight';
import { Input } from './camera/input';
import { add, dot, length, rotate, scale, sub } from './camera/math';
import { Location, type Offset } from './deep/location';
import { fractalMap, type FractalMap } from './deep/maps';
import { Accumulator, jitterFor, MAX_SAMPLES } from './gpu/accumulator';
import { UnsupportedError } from './gpu/device';
import type { View } from './gpu/frame';
import { Renderer } from './gpu/renderer';
import { ResolutionController } from './gpu/resolution';
import { Animator } from './params/animate';
import { FRACTAL_IDS, FRACTALS } from './params/fractals';
import { PRESETS } from './params/presets';
import { appliesTo, findParam, SCHEMA, type ParamValues } from './params/schema';
import { ParamStore, type Pose, type Scene } from './params/store';
import { decodeScene, encodeScene } from './params/url';
import { showcaseTrack } from './showcase/flights';
import { between, sampleTrack, trackSeconds, type Track } from './showcase/track';
import { toggleFullscreen } from './ui/fullscreen';
import { Hud } from './ui/hud';
import { showMessage } from './ui/message';
import { Panel } from './ui/panel';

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

class App {
  private readonly store = new ParamStore();
  private readonly animator = new Animator();
  private readonly location = new Location();
  private readonly flight = new Flight(this.location);
  private readonly resolution = new ResolutionController();
  private readonly accumulator = new Accumulator();
  private readonly input: Input;
  private readonly hud: Hud;
  private readonly panel: Panel;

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
      fullscreen: () => void this.fullscreen(),
      pause: (on) => (this.animator.paused = on),
    });
    this.input = new Input(canvas, {
      fullscreen: () => void this.fullscreen(),
      toggleUi: () => ui.classList.toggle('hidden'),
      resetView: () => this.resetView(),
      showcase: () => this.panel.showcase(),
      scroll: (notches) => this.flight.changeSpeed(notches),
      captured: (on) => {
        ui.classList.toggle('flying', on);
        if (on) this.takeOver();
      },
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
    requestAnimationFrame((now) => {
      this.lastFrame = now;
      this.tick(now);
    });
  }

  // GPU lifetime

  private async connect(): Promise<void> {
    const renderer = await Renderer.create(this.canvas);
    await renderer.prepare(this.store.fractal);
    this.renderer = renderer;
    this.stale = true;
    this.resolution.caution();
    void renderer.lost.then((info) => this.recover(info));
    // Compile the rest in the background, so switching fractals is instant.
    for (const id of FRACTAL_IDS) await renderer.prepare(id);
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
      const ratio = window.devicePixelRatio;
      this.size = exact
        ? [exact.inlineSize, exact.blockSize]
        : [Math.round((box?.inlineSize ?? 1) * ratio), Math.round((box?.blockSize ?? 1) * ratio)];
      this.stale = true;
    });
    try {
      observer.observe(this.canvas, { box: 'device-pixel-content-box' });
    } catch {
      observer.observe(this.canvas); // Safari has no device-pixel box
    }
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

    const { links, offset, orientation } = sampleTrack(track, 0);
    const [first, ...beyond] = links;
    const start: Pose = { position: first?.vector ?? [0, 0, 4], beyond, orientation };
    if (!this.isAt(start)) {
      this.dimming = true;
      this.canvas.classList.add('dimmed');
      await new Promise((done) => setTimeout(done, FADE_OUT_MS));
      this.dimming = false;
    }
    this.loadScene({ ...scene, pose: start }, true);
    this.home = chosen?.scene.pose ?? null;
    this.store.set('endless', true);
    this.animator.restart();
    this.tour = { track, length: trackSeconds(track), shape: this.describeShape(), seconds: 0, offset };
    this.panel.sync();
    this.panel.setTouring(true);
    this.ui.classList.add('touring');
    this.canvas.classList.remove('dimmed');
    this.hud.say('Showcase flight. Click the view or press a flight key to take over.', 5);
  }

  private describeShape(): string {
    const { fractal, values, oscillations } = this.store;
    const own = SCHEMA.filter((p) => p.id === 'endless' || (p.group === 'shape' && appliesTo(p, fractal)));
    const moving = oscillations.filter((o) => findParam(o.param)?.group === 'shape');
    return JSON.stringify([fractal, own.map((p) => values[p.id]), moving]);
  }

  /** Whether the camera is so close to this pose that going there would not show. */
  private isAt(pose: Pose): boolean {
    const to = (pose.beyond ?? []).reduce((sum, o) => add(sum, scale(o.vector, 2 ** o.exponent)), pose.position);
    const gap = length(sub(to, this.location.position));
    const facing = rotate(pose.orientation, [0, 0, -1]);
    return (
      gap < 2e-3 * 2 ** this.location.logDistance &&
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

  // Frame loop

  private readonly tick = (now: number): void => {
    requestAnimationFrame(this.tick);
    if (this.renderer?.busy) return;
    const elapsed = now - this.lastFrame;
    this.lastFrame = now;
    if (elapsed <= 0 || !this.renderer) return;
    if (elapsed < 1000) this.frameMs += (elapsed - this.frameMs) * 0.1;
    const dt = Math.min(elapsed / 1000, MAX_DT);

    const { store, flight, accumulator, location } = this;
    const values = this.animator.apply(store.values, store.oscillations, dt);
    const edited = store.version !== this.seenVersion;
    this.seenVersion = store.version;
    const animating = store.oscillations.length > 0 && !this.animator.paused;
    const reshaping = animating && store.oscillations.some((o) => findParam(o.param)?.group === 'shape');
    if (edited || reshaping) this.reshape(values);

    const bound = FRACTALS[store.fractal].bound(values);
    const input = this.input.sample(values.fov);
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
      this.stale = !this.drawMoving(this.renderer, values);
    } else {
      const rested = accumulator.refine(this.shown.scale);
      if (rested > 0) this.drawMoving(this.renderer, values, rested);
      else this.drawStill(this.renderer, values, dt);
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
  };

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
    const { logDistance, orbit, position } = this.location;
    if (logDistance !== -Infinity) this.unit = Math.floor(logDistance);
    return {
      fractal: this.store.fractal,
      values,
      map: this.map,
      position,
      orientation: this.flight.orientation,
      unit: this.unit,
      clearance: 2 ** (logDistance - this.unit),
      lastLevel: orbit.last,
      width: size[0],
      height: size[1],
      screenHeight: this.canvas.height,
      resting,
      jitter,
      frame: this.frame++,
    };
  }

  /** One frame at the internal resolution that fits the time budget. `rested` counts those since the view stopped. */
  private drawMoving(renderer: Renderer, values: ParamValues, rested = 0): boolean {
    const [canvasWidth, canvasHeight] = this.fitCanvas(renderer);
    const { autoResolution, resolutionScale, targetFps } = this.store.values;
    const scale = this.resolution.current(autoResolution, resolutionScale);
    const width = Math.max(1, Math.round(canvasWidth * scale));
    const height = Math.max(1, Math.round(canvasHeight * scale));
    if (!renderer.isReady(this.store.fractal)) return false;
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
        this.resolution.report(ms, scale, targetFps, resolutionScale);
      },
    });
    this.fade = 0;
    this.shown = { width, height, scale };
    return true;
  }

  /** The view is at rest: add to the full-resolution, anti-aliased image. */
  private drawStill(renderer: Renderer, values: ParamValues, dt: number): void {
    const { width, height } = this.canvas;
    const strip = this.accumulator.next(height);
    if (!strip) return;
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
