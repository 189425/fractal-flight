import type { Vec3 } from '../camera/math';
import type { Probe } from '../camera/flight';

const SLOTS = 4;
const BYTES = 16;

interface Slot {
  readonly read: GPUBuffer;
  busy: boolean;
}

/**
 * Reads the distance at the camera back from the GPU without ever waiting for
 * it: results arrive a frame or two later, tagged with where they were taken.
 */
export class DistanceProbe {
  readonly output: GPUBuffer;
  private readonly slots: Slot[] = [];

  constructor(device: GPUDevice) {
    this.output = device.createBuffer({ size: BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    for (let i = 0; i < SLOTS; i++) {
      this.slots.push({
        read: device.createBuffer({ size: BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
        busy: false,
      });
    }
  }

  /**
   * Encodes one measurement and returns the function to call after submit, or
   * null when every readback is still in flight and this frame should skip it.
   */
  encode(
    encoder: GPUCommandEncoder,
    pipeline: GPUComputePipeline,
    bindings: GPUBindGroup,
    position: Vec3,
    done: (probe: Probe) => void,
  ): (() => void) | null {
    const slot = this.slots.find((s) => !s.busy);
    if (!slot) return null;
    slot.busy = true;
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindings);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(this.output, 0, slot.read, 0, BYTES);
    return () => {
      slot.read.mapAsync(GPUMapMode.READ).then(
        () => {
          const [x = 0, y = 0, z = 0, distance = 0] = new Float32Array(slot.read.getMappedRange());
          slot.read.unmap();
          slot.busy = false;
          done({ distance, normal: [x, y, z], position });
        },
        () => {}, // device lost; the renderer is being replaced
      );
    };
  }
}
