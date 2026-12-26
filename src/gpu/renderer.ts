import type { Probe } from '../camera/flight';
import type { FractalId } from '../params/schema';
import distanceWgsl from '../shaders/distance.wgsl?raw';
import juliaWgsl from '../shaders/fractals/julia.wgsl?raw';
import mandelboxWgsl from '../shaders/fractals/mandelbox.wgsl?raw';
import mandelbulbWgsl from '../shaders/fractals/mandelbulb.wgsl?raw';
import mengerWgsl from '../shaders/fractals/menger.wgsl?raw';
import sierpinskiWgsl from '../shaders/fractals/sierpinski.wgsl?raw';
import presentWgsl from '../shaders/present.wgsl?raw';
import probeWgsl from '../shaders/probe.wgsl?raw';
import raymarchWgsl from '../shaders/raymarch.wgsl?raw';
import type { Strip } from './accumulator';
import { openDevice } from './device';
import { packUniforms, UNIFORMS, UNIFORMS_WGSL, type View } from './frame';
import { UniformWriter } from './layout';
import { DistanceProbe } from './probe';
import { GpuTimer } from './timer';

const MAP_WGSL: Readonly<Record<FractalId, string>> = {
  mandelbulb: mandelbulbWgsl,
  mandelbox: mandelboxWgsl,
  menger: mengerWgsl,
  julia: juliaWgsl,
  sierpinski: sierpinskiWgsl,
};

const IMAGE_FORMAT: GPUTextureFormat = 'rgba16float';

/** Frames the GPU may have waiting. More would only add lag, and pile up when each one is slow. */
const MAX_QUEUED = 3;

interface Pipelines {
  readonly image: GPURenderPipeline;
  readonly probe: GPUComputePipeline;
}

interface Target {
  readonly texture: GPUTexture;
  readonly view: GPUTextureView;
  readonly bindings: GPUBindGroup;
}

export interface FrameJob {
  /** `width` and `height` are the size rendered: internal for moving frames, the canvas for stills. */
  readonly view: View;
  /** Absent for a moving frame; otherwise the piece of the still image to add. */
  readonly strip?: Strip;
  /** Which image goes on screen: the still one once it holds a full sample. */
  readonly show: 'moving' | 'still';
  readonly onProbe?: (probe: Probe) => void;
  readonly onGpuTime: (ms: number) => void;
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

  private readonly canvasFormat = navigator.gpu.getPreferredCanvasFormat();
  private readonly uniforms: GPUBuffer;
  private readonly writer = new UniformWriter(UNIFORMS);
  private readonly presentUniforms: GPUBuffer;
  private readonly imageLayout: GPUBindGroupLayout;
  private readonly probeLayout: GPUBindGroupLayout;
  private readonly imageBindings: GPUBindGroup;
  private readonly probeBindings: GPUBindGroup;
  private readonly presentPipeline: GPURenderPipeline;
  private readonly sampler: GPUSampler;
  private readonly probe: DistanceProbe;
  private readonly timer: GpuTimer;
  private readonly pending = new Map<FractalId, Promise<Pipelines>>();
  private readonly ready = new Map<FractalId, Pipelines>();
  private moving: Target | null = null;
  private still: Target | null = null;
  private queued = 0;
  private width = 0;
  private height = 0;
  /** Size of the image last drawn into `moving`; it fills only part of the texture. */
  private movingSize: readonly [number, number] = [1, 1];

  private constructor(
    readonly device: GPUDevice,
    private readonly context: GPUCanvasContext,
  ) {
    this.lost = device.lost;
    this.maxSize = device.limits.maxTextureDimension2D;
    device.addEventListener('uncapturederror', (e) => console.error('WebGPU error:', e.error.message));

    context.configure({ device, format: this.canvasFormat, alphaMode: 'opaque' });
    this.uniforms = device.createBuffer({
      size: UNIFORMS.size,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.presentUniforms = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.probe = new DistanceProbe(device);
    this.timer = new GpuTimer(device);

    this.imageLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
    });
    this.probeLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.imageBindings = device.createBindGroup({
      layout: this.imageLayout,
      entries: [{ binding: 0, resource: { buffer: this.uniforms } }],
    });
    this.probeBindings = device.createBindGroup({
      layout: this.probeLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniforms } },
        { binding: 1, resource: { buffer: this.probe.output } },
      ],
    });

    const present = this.shader('present', presentWgsl);
    this.presentPipeline = device.createRenderPipeline({
      label: 'present',
      layout: 'auto',
      vertex: { module: present },
      fragment: { module: present, targets: [{ format: this.canvasFormat }] },
    });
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

  /** Compiles a fractal's pipelines off the main thread, once. */
  prepare(fractal: FractalId): Promise<Pipelines> {
    const known = this.pending.get(fractal);
    if (known) return known;
    const { device } = this;
    const shared = `${UNIFORMS_WGSL}\n${distanceWgsl}\n${MAP_WGSL[fractal]}\n`;
    const image = this.shader(`${fractal} image`, shared + raymarchWgsl);
    const probe = this.shader(`${fractal} probe`, shared + probeWgsl);
    const both = Promise.all([
      device.createRenderPipelineAsync({
        label: `${fractal} image`,
        layout: device.createPipelineLayout({ bindGroupLayouts: [this.imageLayout] }),
        vertex: { module: image },
        fragment: {
          module: image,
          targets: [
            {
              format: IMAGE_FORMAT,
              // new = sample * weight + old * (1 - weight). Moving frames use weight 1.
              blend: {
                color: { srcFactor: 'constant', dstFactor: 'one-minus-constant' },
                alpha: { srcFactor: 'one', dstFactor: 'zero' },
              },
            },
          ],
        },
      }),
      device.createComputePipelineAsync({
        label: `${fractal} probe`,
        layout: device.createPipelineLayout({ bindGroupLayouts: [this.probeLayout] }),
        compute: { module: probe },
      }),
    ]).then(([imagePipeline, probePipeline]) => {
      const pipelines = { image: imagePipeline, probe: probePipeline };
      this.warmUp(pipelines);
      this.ready.set(fractal, pipelines);
      return pipelines;
    });
    this.pending.set(fractal, both);
    return both;
  }

  /** Drivers finish compiling on first use. Use both pipelines once now, so that isn't during flight. */
  private warmUp({ image, probe }: Pipelines): void {
    const texture = this.device.createTexture({
      size: [1, 1],
      format: IMAGE_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view: texture.createView(), loadOp: 'clear', storeOp: 'discard' }],
    });
    pass.setPipeline(image);
    pass.setBindGroup(0, this.imageBindings);
    pass.draw(3);
    pass.end();
    const compute = encoder.beginComputePass();
    compute.setPipeline(probe);
    compute.setBindGroup(0, this.probeBindings);
    compute.dispatchWorkgroups(1);
    compute.end();
    this.device.queue.submit([encoder.finish()]);
    texture.destroy();
  }

  /** Both images are allocated at canvas size, so changing the internal resolution costs nothing. */
  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.moving?.texture.destroy();
    this.still?.texture.destroy();
    this.moving = this.target('moving image');
    this.still = this.target('still image');
  }

  private target(label: string): Target {
    const texture = this.device.createTexture({
      label,
      size: [this.width, this.height],
      format: IMAGE_FORMAT,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    const view = texture.createView();
    const bindings = this.device.createBindGroup({
      layout: this.presentPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.presentUniforms } },
        { binding: 1, resource: view },
        { binding: 2, resource: this.sampler },
      ],
    });
    return { texture, view, bindings };
  }

  /** The GPU is behind; skip this display frame instead of adding to its queue. */
  get busy(): boolean {
    return this.queued >= MAX_QUEUED;
  }

  /** Draws one frame. Returns false when it can't yet (still compiling, or no size). */
  render(job: FrameJob): boolean {
    const { view, strip } = job;
    const pipelines = this.ready.get(view.fractal);
    const { moving, still, device } = this;
    if (!pipelines || !moving || !still) return false;

    packUniforms(this.writer, view);
    device.queue.writeBuffer(this.uniforms, 0, this.writer.buffer);

    const encoder = device.createCommandEncoder();
    const afterProbe =
      job.onProbe && this.probe.encode(encoder, pipelines.probe, this.probeBindings, view.position, job.onProbe);

    const timing = this.timer.measure();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: strip ? still.view : moving.view,
          // Later strips and samples add to what is there; a moving frame replaces it.
          loadOp: strip ? 'load' : 'clear',
          storeOp: 'store',
        },
      ],
      timestampWrites: timing.timestampWrites,
    });
    pass.setPipeline(pipelines.image);
    pass.setBindGroup(0, this.imageBindings);
    pass.setViewport(0, 0, view.width, view.height, 0, 1);
    if (strip) pass.setScissorRect(0, strip.y, view.width, strip.height);
    else pass.setScissorRect(0, 0, view.width, view.height);
    const weight = strip?.weight ?? 1;
    pass.setBlendConstant([weight, weight, weight, 1]);
    pass.draw(3);
    pass.end();
    if (!strip) this.movingSize = [view.width, view.height];

    const source = job.show === 'still' ? [this.width, this.height] : this.movingSize;
    device.queue.writeBuffer(
      this.presentUniforms,
      0,
      new Float32Array([source[0] ?? 1, source[1] ?? 1, this.width, this.height]),
    );
    const present = encoder.beginRenderPass({
      colorAttachments: [
        { view: this.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' },
      ],
    });
    present.setPipeline(this.presentPipeline);
    present.setBindGroup(0, job.show === 'still' ? still.bindings : moving.bindings);
    present.draw(3);
    present.end();

    timing.resolve(encoder);
    device.queue.submit([encoder.finish()]);
    this.queued++;
    device.queue.onSubmittedWorkDone().then(
      () => this.queued--,
      () => {}, // device lost; this renderer is being replaced
    );
    timing.report(job.onGpuTime);
    afterProbe?.();
    return true;
  }

  dispose(): void {
    this.device.destroy();
  }
}
