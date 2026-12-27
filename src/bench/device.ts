import type { Renderer } from '../gpu/renderer';

export interface DeviceInfo {
  /** What the driver calls the graphics card, where the browser tells. */
  readonly graphics: string;
  readonly adapter: { readonly vendor: string; readonly architecture: string; readonly device: string; readonly description: string };
  readonly browser: string;
  readonly touch: boolean;
  readonly cores: number;
  /** Rounded by the browser, and at most 8 or 32 in most of them. */
  readonly memoryGb: number | null;
  /** False when running on battery, null when unknown. */
  readonly pluggedIn: boolean | null;
  readonly screen: { readonly width: number; readonly height: number; readonly pixelRatio: number };
  /** Pixels of the page's canvas. */
  readonly canvas: { readonly width: number; readonly height: number };
  readonly refreshHz: number;
  /** Whether the GPU measured its own times. Otherwise they are taken from outside and read a little high. */
  readonly gpuTimestamps: boolean;
  readonly limits: { readonly texture: number; readonly buffer: number };
}

/** WebGPU keeps the model to itself in most browsers. WebGL is more talkative. */
function graphicsName(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return '';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name: unknown = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return typeof name === 'string' ? name : '';
  } catch {
    return '';
  }
}

interface Extras {
  readonly deviceMemory?: number;
  readonly getBattery?: () => Promise<{ readonly charging: boolean }>;
}

export async function describeDevice(
  renderer: Renderer,
  canvas: readonly [number, number],
  refreshMs: number,
): Promise<DeviceInfo> {
  const { adapterInfo, limits } = renderer.device;
  const extras = navigator as Navigator & Extras;
  const battery = await extras.getBattery?.().catch(() => null);
  return {
    graphics: graphicsName(),
    adapter: {
      vendor: adapterInfo?.vendor ?? '',
      architecture: adapterInfo?.architecture ?? '',
      device: adapterInfo?.device ?? '',
      description: adapterInfo?.description ?? '',
    },
    browser: navigator.userAgent,
    touch: navigator.maxTouchPoints > 0,
    cores: navigator.hardwareConcurrency,
    memoryGb: extras.deviceMemory ?? null,
    pluggedIn: battery?.charging ?? null,
    screen: { width: screen.width, height: screen.height, pixelRatio: devicePixelRatio },
    canvas: { width: canvas[0], height: canvas[1] },
    refreshHz: Math.round(10_000 / refreshMs) / 10,
    gpuTimestamps: renderer.exactTimes,
    limits: { texture: limits.maxTextureDimension2D, buffer: limits.maxBufferSize },
  };
}
