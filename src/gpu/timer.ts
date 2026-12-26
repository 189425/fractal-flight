const SLOTS = 6;
const BYTES = 16; // two 64-bit timestamps
const MIN_MS = 0.05;

interface Slot {
  readonly resolve: GPUBuffer;
  readonly read: GPUBuffer;
  busy: boolean;
}

export interface Measurement {
  readonly timestampWrites?: GPURenderPassTimestampWrites;
  /** Call before encoder.finish(). */
  resolve(encoder: GPUCommandEncoder): void;
  /** Call after queue.submit(). Reports later, without blocking. */
  report(done: (ms: number) => void): void;
}

/**
 * GPU time of a render pass. Uses timestamp queries where the device has them,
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
    this.queries = device.createQuerySet({ type: 'timestamp', count: SLOTS * 2 });
    for (let i = 0; i < SLOTS; i++) {
      this.slots.push({
        resolve: device.createBuffer({ size: BYTES, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
        read: device.createBuffer({ size: BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
        busy: false,
      });
    }
  }

  measure(): Measurement {
    const { queries } = this;
    if (!queries) return this.measureQueue();
    const index = this.slots.findIndex((s) => !s.busy);
    const slot = this.slots[index];
    if (!slot) return { resolve: () => {}, report: () => {} };
    slot.busy = true;
    return {
      timestampWrites: {
        querySet: queries,
        beginningOfPassWriteIndex: index * 2,
        endOfPassWriteIndex: index * 2 + 1,
      },
      resolve: (encoder) => {
        encoder.resolveQuerySet(queries, index * 2, 2, slot.resolve, 0);
        encoder.copyBufferToBuffer(slot.resolve, 0, slot.read, 0, BYTES);
      },
      report: (done) => {
        slot.read.mapAsync(GPUMapMode.READ).then(
          () => {
            const [begin = 0n, end = 0n] = new BigUint64Array(slot.read.getMappedRange());
            slot.read.unmap();
            slot.busy = false;
            // Browsers round timestamps, so a very cheap pass can read as zero.
            if (end >= begin) done(Math.max(Number(end - begin) / 1e6, MIN_MS));
          },
          () => {}, // device lost; the renderer is being replaced
        );
      },
    };
  }

  private measureQueue(): Measurement {
    return {
      resolve: () => {},
      report: (done) => {
        const start = performance.now();
        this.device.queue.onSubmittedWorkDone().then(
          () => done(performance.now() - start),
          () => {},
        );
      },
    };
  }
}
