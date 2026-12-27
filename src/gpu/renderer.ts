import type { Vec3 } from '../camera/math';
import { JumpTable } from '../deep/jumps';
import type { Orbit } from '../deep/orbit';
import type { FractalId } from '../params/schema';
import distanceWgsl from '../shaders/distance.wgsl?raw';
import juliaWgsl from '../shaders/fractals/julia.wgsl?raw';
import mandelboxWgsl from '../shaders/fractals/mandelbox.wgsl?raw';
import mandelbulbWgsl from '../shaders/fractals/mandelbulb.wgsl?raw';
import mengerWgsl from '../shaders/fractals/menger.wgsl?raw';
import sierpinskiWgsl from '../shaders/fractals/sierpinski.wgsl?raw';
import raymarchWgsl from '../shaders/raymarch.wgsl?raw';
import temporalWgsl from '../shaders/temporal.wgsl?raw';
import type { Strip } from './accumulator';
import { BLEND, BLEND_WGSL, packBlend, type BlendView } from './blend';
import { openDevice } from './device';
import { packUniforms, UNIFORMS, UNIFORMS_WGSL, type View } from './frame';
import { UniformWriter } from './layout';
import { GpuTimer, type OnGpuTime } from './timer';

const MAP_WGSL: Readonly<Record<FractalId, string>> = {
  mandelbulb: mandelbulbWgsl,
  mandelbox: mandelboxWgsl,
  menger: mengerWgsl,
  julia: juliaWgsl,
  sierpinski: sierpinskiWgsl,
};

const IMAGE_FORMAT: GPUTextureFormat = 'rgba16float';
/** Distances span more than a half float holds. */
const DISTANCE_FORMAT: GPUTextureFormat = 'rg32float';
/** Pixels along the side of the tiles that share the way to the surface, as in shaders/raymarch.wgsl. */
const TILE = 8;

/** Frames the GPU may have waiting. More would only add lag, and pile up when each one is slow. */
const MAX_QUEUED = 3;

/** The passes that draw a fractal; see shaders/raymarch.wgsl. */
export interface Passes {
  readonly approach: GPURenderPipeline;
  readonly march: GPURenderPipeline;
  readonly light: GPURenderPipeline;
}

interface Image {
  readonly texture: GPUTexture;
  readonly view: GPUTextureView;
}

/** All at canvas size, so changing the internal resolution costs nothing. */
interface Images {
  /** The latest moving frame, in the top-left corner at its own size. */
  readonly fresh: Image;
  /** The picture on screen while moving, and the one it is built from, taking turns. */
  readonly history: readonly [Image, Image];
  /** The still image. */
  readonly still: Image;
  /** One texel per tile: how far its rays are free. */
  readonly starts: Image;
  /** One texel per pixel: where its ray ended. */
  readonly hits: Image;
  readonly bindings: Map<string, GPUBindGroup>;
  /** Bindings for the passes that read `starts` and `hits`. */
  marchBindings: GPUBindGroup;
  lightBindings: GPUBindGroup;
}

export interface FrameJob {
  /** `width` and `height` are the size rendered: internal for moving frames, the canvas for stills. */
  readonly view: View;
  readonly orbit: Orbit;
  /** Camera movement since the last frame drawn, in the view's units. Null after a jump. */
  readonly moved: Vec3 | null;
  /** Absent for a moving frame; otherwise the piece of the still image to add. */
  readonly strip?: Strip;
  /** Frames drawn like moving ones since the view came to rest, this one included; 0 while it moves. */
  readonly rested: number;
  /** Share of the still image in what is shown, 0 to 1. */
  readonly still: number;
  readonly onGpuTime: OnGpuTime;
}

export class Renderer {
  static async create(canvas: HTMLCanvasElement): Promise<Renderer> {
    const device = await openDevice();
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('The canvas could not be connected to WebGPU.');
    return new Renderer(device, context);
  }

  /** Resolves when the GPU device goes away for any reason but dispose(). */
  readonly lost: Promise<GPUDeviceLostInfo>;
  /** Largest canvas side this device can render to. */
  readonly maxSize: number;
  /** Milliseconds it took to compile each fractal, as far as that is done. */
  readonly compileMs = new Map<FractalId, number>();

  private readonly canvasFormat = navigator.gpu.getPreferredCanvasFormat();
  private readonly uniforms: GPUBuffer;
  private readonly writer = new UniformWriter(UNIFORMS);
  private readonly blendUniforms: GPUBuffer;
  private readonly blendWriter = new UniformWriter(BLEND);
  private readonly table = new JumpTable();
  private readonly jumps: GPUBuffer;
  private levels: GPUBuffer;
  private readonly approachLayout: GPUBindGroupLayout;
  private readonly surfaceLayout: GPUBindGroupLayout;
  private readonly screenLayout: GPUBindGroupLayout;
  private approachBindings: GPUBindGroup;
  private readonly blendPipeline: GPURenderPipeline;
  private readonly showPipeline: GPURenderPipeline;
  private readonly copyPipeline: GPURenderPipeline;
  private readonly sampler: GPUSampler;
  private readonly timer: GpuTimer;
  private readonly modules = new Map<FractalId, GPUShaderModule>();
  /** By fractal, and whether its own rotation is in use. */
  private readonly pending = new Map<string, Promise<Passes>>();
  private readonly ready = new Map<string, Passes>();
  private images: Images | null = null;
  /** Which of the two history images is on screen. */
  private turn: 0 | 1 = 0;
  /** How the camera stood when the history image was drawn; null when there is none. */
  private old: BlendView['old'] = null;
  /** Share of the still image in what was last shown. */
  private shownStill = 0;
  private queued = 0;
  private width = 0;
  private height = 0;

  private constructor(
    readonly device: GPUDevice,
    private readonly context: GPUCanvasContext,
  ) {
    this.lost = device.lost;
    this.maxSize = device.limits.maxTextureDimension2D;
    device.addEventListener('uncapturederror', (e) => console.error('WebGPU error:', e.error.message));

    context.configure({ device, format: this.canvasFormat, alphaMode: 'opaque' });
    const uniform = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    this.uniforms = device.createBuffer({ size: UNIFORMS.size, usage: uniform });
    this.blendUniforms = device.createBuffer({ size: BLEND.size, usage: uniform });
    this.jumps = this.storage(this.table.jumps.byteLength);
    this.levels = this.storage(this.table.levels.byteLength);
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.timer = new GpuTimer(device);

    const visibility = GPUShaderStage.FRAGMENT;
    const scene: GPUBindGroupLayoutEntry[] = [
      { binding: 0, visibility, buffer: { type: 'uniform' } },
      { binding: 1, visibility, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility, buffer: { type: 'read-only-storage' } },
    ];
    this.approachLayout = device.createBindGroupLayout({ entries: scene });
    this.surfaceLayout = device.createBindGroupLayout({
      entries: [...scene, { binding: 3, visibility, texture: { sampleType: 'unfilterable-float' } }],
    });
    this.approachBindings = this.bindScene();
    this.screenLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility, buffer: { type: 'uniform' } },
        { binding: 1, visibility, texture: {} },
        { binding: 2, visibility, texture: {} },
        { binding: 3, visibility, sampler: {} },
      ],
    });

    const module = this.shader('temporal', `${BLEND_WGSL}\n${temporalWgsl}`);
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.screenLayout] });
    const pipeline = (entryPoint: string, formats: readonly GPUTextureFormat[]): GPURenderPipeline =>
      device.createRenderPipeline({
        label: entryPoint,
        layout,
        vertex: { module },
        fragment: { module, entryPoint, targets: formats.map((format) => ({ format })) },
      });
    this.blendPipeline = pipeline('fs', [this.canvasFormat, IMAGE_FORMAT]);
    this.showPipeline = pipeline('show', [this.canvasFormat]);
    this.copyPipeline = pipeline('copy', [IMAGE_FORMAT]);
  }

  private storage(size: number): GPUBuffer {
    return this.device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  }

  private bindScene(found?: Image): GPUBindGroup {
    const entries: GPUBindGroupEntry[] = [this.uniforms, this.levels, this.jumps].map((buffer, binding) => ({
      binding,
      resource: { buffer },
    }));
    if (found) entries.push({ binding: 3, resource: found.view });
    return this.device.createBindGroup({ layout: found ? this.surfaceLayout : this.approachLayout, entries });
  }

  private shader(label: string, code: string): GPUShaderModule {
    const module = this.device.createShaderModule({ label, code });
    void module.getCompilationInfo().then((info) => {
      for (const m of info.messages) {
        const text = `${label}.wgsl:${m.lineNum}:${m.linePos} ${m.message}`;
        if (m.type === 'error') console.error(text);
        else if (m.type === 'warning') console.warn(text);
      }
    });
    return module;
  }

  /** Compiles a fractal's pipelines off the main thread, once. `turned` is for one with its own rotation in use. */
  prepare(fractal: FractalId, turned: boolean): Promise<Passes> {
    const key = variant(fractal, turned);
    const known = this.pending.get(key);
    if (known) return known;
    const start = performance.now();
    const made = this.compile(fractal, turned).then((passes) => {
      this.warmUp(passes);
      this.ready.set(key, passes);
      if (!this.compileMs.has(fractal)) this.compileMs.set(fractal, performance.now() - start);
      return passes;
    });
    this.pending.set(key, made);
    return made;
  }

  private async compile(fractal: FractalId, turned: boolean): Promise<Passes> {
    const { device } = this;
    let module = this.modules.get(fractal);
    if (!module) {
      module = this.shader(fractal, [UNIFORMS_WGSL, distanceWgsl, MAP_WGSL[fractal], raymarchWgsl].join('\n'));
      this.modules.set(fractal, module);
    }
    const code = module;
    const constants = { TURNED: Number(turned) };
    const pipeline = (
      entryPoint: string,
      layout: GPUBindGroupLayout,
      target: GPUColorTargetState,
    ): Promise<GPURenderPipeline> =>
      device.createRenderPipelineAsync({
        label: `${variant(fractal, turned)} ${entryPoint}`,
        layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module: code },
        fragment: { module: code, entryPoint, constants, targets: [target] },
      });
    const [approach, march, light] = await Promise.all([
      pipeline('approach', this.approachLayout, { format: DISTANCE_FORMAT }),
      pipeline('march', this.surfaceLayout, { format: DISTANCE_FORMAT }),
      pipeline('light', this.surfaceLayout, {
        format: IMAGE_FORMAT,
        // new = sample * weight + old * (1 - weight). Moving frames use weight 1.
        blend: {
          color: { srcFactor: 'constant', dstFactor: 'one-minus-constant' },
          alpha: { srcFactor: 'one', dstFactor: 'zero' },
        },
      }),
    ]);
    return { approach, march, light };
  }

  /** Drivers finish compiling on first use. Draw a pixel now, so that isn't during flight. */
  private warmUp({ approach, march, light }: Passes): void {
    const starts = this.image('warm-up starts', DISTANCE_FORMAT, 1, 1);
    const hits = this.image('warm-up hits', DISTANCE_FORMAT, 1, 1);
    const target = this.image('warm-up', IMAGE_FORMAT, 1, 1);
    const encoder = this.device.createCommandEncoder();
    const draw = (to: Image, pipeline: GPURenderPipeline, bindings: GPUBindGroup): void => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: to.view, loadOp: 'clear', storeOp: 'store' }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindings);
      pass.draw(3);
      pass.end();
    };
    draw(starts, approach, this.approachBindings);
    draw(hits, march, this.bindScene(starts));
    draw(target, light, this.bindScene(hits));
    this.device.queue.submit([encoder.finish()]);
    for (const image of [starts, hits, target]) image.texture.destroy();
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    if (this.images) {
      const { fresh, still, starts, hits, history } = this.images;
      for (const image of [fresh, still, starts, hits, ...history]) image.texture.destroy();
    }
    const starts = this.image('starts', DISTANCE_FORMAT, Math.ceil(width / TILE), Math.ceil(height / TILE));
    const hits = this.image('hits', DISTANCE_FORMAT);
    this.images = {
      fresh: this.image('fresh'),
      history: [this.image('history 0'), this.image('history 1')],
      still: this.image('still'),
      starts,
      hits,
      bindings: new Map(),
      marchBindings: this.bindScene(starts),
      lightBindings: this.bindScene(hits),
    };
    this.old = null;
    this.shownStill = 0;
  }

  private image(label: string, format = IMAGE_FORMAT, width = this.width, height = this.height): Image {
    const texture = this.device.createTexture({
      label,
      size: [width, height],
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    return { texture, view: texture.createView() };
  }

  private bindScreen(images: Images, image: Image, last: Image): GPUBindGroup {
    const key = `${image.texture.label}, ${last.texture.label}`;
    const known = images.bindings.get(key);
    if (known) return known;
    const made = this.device.createBindGroup({
      layout: this.screenLayout,
      entries: [
        { binding: 0, resource: { buffer: this.blendUniforms } },
        { binding: 1, resource: image.view },
        { binding: 2, resource: last.view },
        { binding: 3, resource: this.sampler },
      ],
    });
    images.bindings.set(key, made);
    return made;
  }

  isReady(fractal: FractalId, turned: boolean): boolean {
    return this.images !== null && this.ready.has(variant(fractal, turned));
  }

  /** The GPU is behind; skip this display frame instead of adding to its queue. */
  get busy(): boolean {
    return this.queued >= MAX_QUEUED;
  }

  /** Whether GPU times are measured by the GPU itself, pass by pass. */
  get exactTimes(): boolean {
    return this.timer.exact;
  }

  private upload({ view, orbit }: FrameJob): void {
    const { device, table } = this;
    table.build(orbit, view.map, view.unit);
    const levelBytes = table.levels.byteLength;
    if (levelBytes > this.levels.size) {
      this.levels.destroy();
      this.levels = this.storage(levelBytes);
      this.approachBindings = this.bindScene();
      if (this.images) {
        this.images.marchBindings = this.bindScene(this.images.starts);
        this.images.lightBindings = this.bindScene(this.images.hits);
      }
    }
    device.queue.writeBuffer(this.jumps, 0, table.jumps, 0, table.jumpsUsed);
    device.queue.writeBuffer(this.levels, 0, table.levels, 0, table.levelsUsed);
    packUniforms(this.writer, view);
    device.queue.writeBuffer(this.uniforms, 0, this.writer.buffer);
  }

  /** Draws one frame. Returns false when it can't yet (still compiling, or no size). */
  render(job: FrameJob): boolean {
    const { view, strip } = job;
    const passes = this.ready.get(variant(view.fractal, view.map.turned));
    const { images, device } = this;
    if (!passes || !images) return false;
    this.upload(job);

    const encoder = device.createCommandEncoder();
    const draw = (
      targets: readonly GPUTextureView[],
      by: GPURenderPipeline,
      image: Image,
      last: Image,
      timestampWrites?: GPURenderPassTimestampWrites,
    ): void => {
      const pass = encoder.beginRenderPass({
        colorAttachments: targets.map((target) => ({ view: target, loadOp: 'clear', storeOp: 'store' })),
        timestampWrites,
      });
      pass.setPipeline(by);
      pass.setBindGroup(0, this.bindScreen(images, image, last));
      pass.draw(3);
      pass.end();
    };

    // The still image starts as a copy of the moving one, so it can take over unnoticed.
    if (strip?.first) draw([images.still.view], this.copyPipeline, images.history[this.turn], images.history[this.turn]);
    // And the moving one goes on from whatever was on screen.
    if (!strip && this.shownStill > 0) {
      draw([images.history[other(this.turn)].view], this.copyPipeline, images.still, images.history[this.turn]);
      this.turn = other(this.turn);
    }

    const timing = this.timer.measure();
    // The still image doesn't move, so one approach serves all of its samples.
    const approaching = !strip || strip.first;
    if (approaching) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: images.starts.view, loadOp: 'clear', storeOp: 'store' }],
        timestampWrites: timing.pass('approach'),
      });
      pass.setPipeline(passes.approach);
      pass.setBindGroup(0, this.approachBindings);
      pass.setViewport(0, 0, Math.ceil(view.width / TILE), Math.ceil(view.height / TILE), 0, 1);
      pass.draw(3);
      pass.end();
    }
    const weight = strip?.weight ?? 1;
    const area = (target: Image, by: GPURenderPipeline, bindings: GPUBindGroup, name: 'march' | 'light'): void => {
      const pass = encoder.beginRenderPass({
        // Later strips and samples add to what is there; a moving frame replaces it.
        colorAttachments: [{ view: target.view, loadOp: strip ? 'load' : 'clear', storeOp: 'store' }],
        timestampWrites: timing.pass(name),
      });
      pass.setPipeline(by);
      pass.setBindGroup(0, bindings);
      pass.setViewport(0, 0, view.width, view.height, 0, 1);
      pass.setScissorRect(0, strip?.y ?? 0, view.width, strip?.height ?? view.height);
      pass.setBlendConstant([weight, weight, weight, 1]);
      pass.draw(3);
      pass.end();
    };
    area(images.hits, passes.march, images.marchBindings, 'march');
    area(strip ? images.still : images.fresh, passes.light, images.lightBindings, 'light');

    const { orientation, values } = view;
    packBlend(this.blendWriter, {
      source: [view.width, view.height],
      canvas: [this.width, this.height],
      jitter: view.jitter,
      orientation,
      fov: values.fov,
      old: job.moved ? this.old : null,
      moved: job.moved ?? [0, 0, 0],
      // Leaving the still image, the copy above needs the mix that was on screen.
      still: strip ? job.still : this.shownStill,
      rested: job.rested,
    });
    device.queue.writeBuffer(this.blendUniforms, 0, this.blendWriter.buffer);

    const screen = this.context.getCurrentTexture().createView();
    if (strip) {
      draw([screen], this.showPipeline, images.still, images.history[this.turn], timing.pass('blend'));
      this.shownStill = job.still;
    } else {
      const next = other(this.turn);
      draw([screen, images.history[next].view], this.blendPipeline, images.fresh, images.history[this.turn], timing.pass('blend'));
      this.turn = next;
      this.old = { orientation, fov: values.fov };
      this.shownStill = 0;
    }

    timing.resolve(encoder);
    device.queue.submit([encoder.finish()]);
    this.queued++;
    device.queue.onSubmittedWorkDone().then(
      () => this.queued--,
      () => {}, // device lost; this renderer is being replaced
    );
    timing.report(job.onGpuTime);
    return true;
  }

  /** Resolves once the GPU is done with everything it was given. */
  settled(): Promise<undefined> {
    return this.device.queue.onSubmittedWorkDone();
  }

  /** Puts the still image on screen by itself, for a picture of it. */
  showStill(): void {
    const { images, device } = this;
    if (!images) return;
    this.blendWriter.number('still', 1);
    device.queue.writeBuffer(this.blendUniforms, 0, this.blendWriter.buffer);
    const encoder = device.createCommandEncoder();
    const view = this.context.getCurrentTexture().createView();
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(this.showPipeline);
    pass.setBindGroup(0, this.bindScreen(images, images.still, images.history[this.turn]));
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
    this.shownStill = 1;
  }

  dispose(): void {
    this.device.destroy();
  }
}

const variant = (fractal: FractalId, turned: boolean): string => (turned ? `${fractal} turned` : fractal);
const other = (turn: 0 | 1): 0 | 1 => (turn === 0 ? 1 : 0);
