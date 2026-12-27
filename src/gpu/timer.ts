const SLOTS = 6;
/** The passes of a frame, in order. */
export const PASSES = ['approach', 'march', 'light', 'blend'] as const;
export type PassName = (typeof PASSES)[number];
export type PassTimes = Partial<Record<PassName, number>>;

const STAMPS = PASSES.length * 2;
const BYTES = STAMPS * 8;
const MIN_MS = 0.05;

interface Slot {
  readonly resolve: GPUBuffer;
  readonly read: GPUBuffer;
  busy: boolean;
}

export type OnGpuTime = (ms: number, passes: PassTimes) => void;

export interface Measurement {
  /** For the pass descriptor. */
  pass(name: PassName): GPURenderPassTimestampWrites | undefined;
  /** Call before encoder.finish(). */
  resolve(encoder: GPUCommandEncoder): void;
  /** Call after queue.submit(). Reports later, without blocking. */
  report(done: OnGpuTime): void;
}

/**
 * GPU time of a frame, from its first timed pass to its last. Uses timestamp queries where the device has them,
 * and otherwise the time until the queue drains, which reads a little high.
 */
export class GpuTimer {
  private readonly queries: GPUQuerySet | null;
  private readonly slots: Slot[] = [];

  constructor(private readonly device: GPUDevice) {
    if (!device.features.has('timestamp-query')) {
      this.queries = null;
      return;
    }
    this.queries = device.createQuerySet({ type: 'timestamp', count: SLOTS * STAMPS });
    for (let i = 0; i < SLOTS; i++) {
      this.slots.push({
        // Resolving starts at multiples of 256 bytes only, so each slot has a buffer to itself.
        resolve: device.createBuffer({ size: BYTES, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
        read: device.createBuffer({ size: BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
        busy: false,
      });
    }
  }

  /** Whether times come from the GPU itself. */
  get exact(): boolean {
    return this.queries !== null;
  }

  measure(): Measurement {
    const { queries } = this;
    if (!queries) return this.measureQueue();
    const index = this.slots.findIndex((s) => !s.busy);
    const slot = this.slots[index];
    if (!slot) return { pass: () => undefined, resolve: () => {}, report: () => {} };
    slot.busy = true;
    const timed: PassName[] = [];
    return {
      pass: (name) => {
        timed.push(name);
        const at = index * STAMPS + PASSES.indexOf(name) * 2;
        return { querySet: queries, beginningOfPassWriteIndex: at, endOfPassWriteIndex: at + 1 };
      },
      resolve: (encoder) => {
        encoder.resolveQuerySet(queries, index * STAMPS, STAMPS, slot.resolve, 0);
        encoder.copyBufferToBuffer(slot.resolve, 0, slot.read, 0, BYTES);
      },
      report: (done) => {
        slot.read.mapAsync(GPUMapMode.READ).then(
          () => {
            const stamps = new BigUint64Array(slot.read.getMappedRange());
            const between = (from: PassName, to: PassName): number =>
              Number(stamps[PASSES.indexOf(to) * 2 + 1]! - stamps[PASSES.indexOf(from) * 2]!) / 1e6;
            const total = between(timed[0]!, timed[timed.length - 1]!);
            // What the other passes left in this slot is from an older frame.
            const passes = Object.fromEntries(timed.map((name) => [name, Math.max(between(name, name), 0)]));
            slot.read.unmap();
            slot.busy = false;
            // Browsers round timestamps, so a very cheap pass can read as zero.
            if (total >= 0) done(Math.max(total, MIN_MS), passes);
          },
          () => {}, // device lost; the renderer is being replaced
        );
      },
    };
  }

  private measureQueue(): Measurement {
    return {
      pass: () => undefined,
      resolve: () => {},
      report: (done) => {
        const start = performance.now();
        this.device.queue.onSubmittedWorkDone().then(
          () => done(performance.now() - start, {}),
          () => {},
        );
      },
    };
  }
}
