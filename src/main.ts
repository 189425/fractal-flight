import './style.css';
import { Flight, type Pose, type Surroundings } from './camera/flight';
import { Input } from './camera/input';
import { scale } from './camera/math';
import { Accumulator, MAX_SAMPLES } from './gpu/accumulator';
import { UnsupportedError } from './gpu/device';
import { minApproach } from './gpu/frame';
import { Renderer } from './gpu/renderer';
import { ResolutionController } from './gpu/resolution';
import { Animator } from './params/animate';
import { FRACTAL_IDS, FRACTALS } from './params/fractals';
import { PRESETS } from './params/presets';
import { ParamStore, type Scene } from './params/store';
import type { ParamValues } from './params/schema';
import { decodeScene, encodeScene } from './params/url';
import { toggleFullscreen } from './ui/fullscreen';
import { Hud } from './ui/hud';
import { showMessage } from './ui/message';
import { Panel } from './ui/panel';

const MAX_DT = 0.1; // after a stall, resume gently instead of jumping
const LINK_DELAY_MS = 800;
const MAX_RECOVERIES = 3;
const RECOVERY_WINDOW_MS = 60_000;

class App {
  private readonly store = new ParamStore();
  private readonly animator = new Animator();
  private readonly flight = new Flight();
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
  /** Goes up when the camera jumps, so distance readings from before are ignored. */
  private epoch = 0;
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
      scroll: (notches) => this.flight.changeSpeed(notches),
      captured: (on) => ui.classList.toggle('flying', on),
    });
    window.addEventListener('hashchange', () => {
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
    this.store.load(scene, keepQuality);
    this.home = null;
    if (scene.pose) {
      this.flight.place(scene.pose);
      this.epoch++;
      this.stale = true;
    } else {
      this.resetView();
    }
    this.resolution.caution();
  }

  /** Back to the preset's viewpoint, or to an overview of the whole fractal. */
  private resetView(): void {
    const info = FRACTALS[this.store.fractal];
    if (this.home) this.flight.place(this.home);
    else this.flight.placeLookingAt(scale(info.start, info.bound(this.store.values)), [0, 0, 0]);
    this.epoch++;
    this.stale = true;
  }

  private currentScene(): Scene {
    const { fractal, values, oscillations } = this.store;
    return { fractal, params: values, pose: this.flight.pose, oscillations };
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

    const { store, flight, accumulator } = this;
    const values = this.animator.apply(store.values, store.oscillations, dt);
    const around: Surroundings = {
      minDistance: minApproach(flight.position),
      maxRadius: 8 * FRACTALS[store.fractal].bound(values),
    };
    const moved = flight.update(dt, this.input.sample(values.fov), around);
    const edited = store.version !== this.seenVersion;
    this.seenVersion = store.version;
    const animating = store.oscillations.length > 0 && !this.animator.paused;
    if (moved || edited) this.linkDirtySince = now;
    if (this.linkDirtySince !== null && now - this.linkDirtySince > LINK_DELAY_MS) this.updateAddress();

    if (moved || edited || animating || this.stale) {
      accumulator.reset();
      this.stale = !this.drawMoving(this.renderer, values, around);
    } else {
      this.drawStill(this.renderer, values, around, dt);
    }

    this.hud.update(now, () => ({
      fps: 1000 / this.frameMs,
      frameMs: this.frameMs,
      gpuMs: this.gpuMs,
      ...this.shown,
      samples: accumulator.samples,
      maxSamples: MAX_SAMPLES,
      distance: flight.distance,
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

  private readonly senseFor = (minDistance: number) => {
    const epoch = this.epoch;
    return (probe: Parameters<Flight['sense']>[0]): void => {
      if (epoch === this.epoch) this.flight.sense(probe, minDistance);
    };
  };

  /** One frame at the internal resolution that fits the time budget. */
  private drawMoving(renderer: Renderer, values: ParamValues, around: Surroundings): boolean {
    const [canvasWidth, canvasHeight] = this.fitCanvas(renderer);
    const { autoResolution, resolutionScale, targetFps } = this.store.values;
    const scale = this.resolution.current(autoResolution, resolutionScale);
    const width = Math.max(1, Math.round(canvasWidth * scale));
    const height = Math.max(1, Math.round(canvasHeight * scale));
    const { position, orientation } = this.flight;
    const drawn = renderer.render({
      view: { fractal: this.store.fractal, values, position, orientation, width, height, resting: false, jitter: [0, 0] },
      show: 'moving',
      onProbe: this.senseFor(around.minDistance),
      onGpuTime: (ms) => {
        this.gpuMs = ms;
        this.accumulator.estimate(ms / (width * height), canvasWidth);
        this.resolution.report(ms, scale, targetFps, resolutionScale);
      },
    });
    if (drawn) this.shown = { width, height, scale };
    return drawn;
  }

  /** The view is at rest: add to the full-resolution, anti-aliased image. */
  private drawStill(renderer: Renderer, values: ParamValues, around: Surroundings, dt: number): void {
    const { width, height } = this.canvas;
    const strip = this.accumulator.next(dt, height);
    if (!strip) return;
    const { position, orientation } = this.flight;
    const show = this.accumulator.samples > 0 ? 'still' : 'moving';
    renderer.render({
      view: { fractal: this.store.fractal, values, position, orientation, width, height, resting: true, jitter: strip.jitter },
      strip,
      show,
      onProbe: this.senseFor(around.minDistance),
      onGpuTime: (ms) => {
        this.gpuMs = ms;
        this.accumulator.report(ms, strip, height);
      },
    });
    if (show === 'still') this.shown = { width, height, scale: 1 };
  }
}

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
