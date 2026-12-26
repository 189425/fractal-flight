/** WebGPU cannot be used here. The message is written for the person at the screen. */
export class UnsupportedError extends Error {}

export async function openDevice(): Promise<GPUDevice> {
  if (!navigator.gpu) {
    throw new UnsupportedError(
      window.isSecureContext
        ? 'This browser does not support WebGPU. Try a current version of Chrome, Edge, Safari or Firefox.'
        : 'WebGPU only works on secure pages. Open this site over https, or from localhost.',
    );
  }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    throw new UnsupportedError(
      'The browser found no usable graphics card. Check that hardware acceleration is turned on in its settings and that the graphics driver is up to date.',
    );
  }
  if (adapter.info?.isFallbackAdapter) {
    throw new UnsupportedError(
      'The browser is drawing on the processor instead of the graphics card, which is too slow for this. Turn on hardware acceleration in its settings.',
    );
  }
  const optional: GPUFeatureName[] = ['timestamp-query'];
  return adapter.requestDevice({ requiredFeatures: optional.filter((f) => adapter.features.has(f)) });
}
