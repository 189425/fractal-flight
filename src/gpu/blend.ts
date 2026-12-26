import { radians, rotate, type Quat, type Vec3 } from '../camera/math';
import { layoutStruct, structSource, type Field, type UniformWriter } from './layout';

/** Inputs of shaders/temporal.wgsl. */
const FIELDS: readonly Field[] = [
  { name: 'source', type: 'vec2f' }, // rendered size; the image fills the texture's top-left corner
  { name: 'canvas', type: 'vec2f' },
  { name: 'jitter', type: 'vec2f' }, // offset of this frame's samples, in rendered pixels
  { name: 'tanHalfFov', type: 'f32' },
  { name: 'oldTanHalfFov', type: 'f32' },
  { name: 'right', type: 'vec3f' },
  { name: 'history', type: 'f32' }, // 0 right after a jump, when the last picture shows something else
  { name: 'up', type: 'vec3f' },
  { name: 'still', type: 'f32' }, // share of the still image in what is shown
  { name: 'rested', type: 'f32' }, // frames drawn since the view came to rest; 0 while it moves
  { name: 'forward', type: 'vec3f' },
  { name: 'oldRight', type: 'vec3f' },
  { name: 'oldUp', type: 'vec3f' },
  { name: 'oldForward', type: 'vec3f' },
  { name: 'moved', type: 'vec3f' }, // how far the camera came since the last frame, in shader units
];

export const BLEND = layoutStruct(FIELDS);
export const BLEND_WGSL = structSource('Blend', FIELDS);

export interface BlendView {
  readonly source: readonly [number, number];
  readonly canvas: readonly [number, number];
  readonly jitter: readonly [number, number];
  readonly orientation: Quat;
  readonly fov: number;
  readonly old: { readonly orientation: Quat; readonly fov: number } | null;
  readonly moved: Vec3;
  readonly still: number;
  readonly rested: number;
}

export function packBlend(out: UniformWriter, v: BlendView): void {
  const old = v.old ?? v;
  out.vector('source', v.source);
  out.vector('canvas', v.canvas);
  out.vector('jitter', v.jitter);
  out.number('tanHalfFov', Math.tan(radians(v.fov) / 2));
  out.number('oldTanHalfFov', Math.tan(radians(old.fov) / 2));
  out.vector('right', rotate(v.orientation, [1, 0, 0]));
  out.vector('up', rotate(v.orientation, [0, 1, 0]));
  out.vector('forward', rotate(v.orientation, [0, 0, -1]));
  out.vector('oldRight', rotate(old.orientation, [1, 0, 0]));
  out.vector('oldUp', rotate(old.orientation, [0, 1, 0]));
  out.vector('oldForward', rotate(old.orientation, [0, 0, -1]));
  out.vector('moved', v.moved);
  out.number('history', v.old ? 1 : 0);
  out.number('still', v.still);
  out.number('rested', v.rested);
}
