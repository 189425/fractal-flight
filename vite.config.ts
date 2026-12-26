import { defineConfig, type Plugin } from 'vite';

/**
 * The site must make no network requests at runtime. In the built page a
 * content security policy enforces that; the dev server needs its own
 * websocket, so the policy is added to builds only.
 */
function offlinePolicy(): Plugin {
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'", // Tweakpane injects a <style> element
    'img-src data:',
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'offline-policy',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig({
  base: './',
  plugins: [offlinePolicy()],
  build: { target: 'es2023', modulePreload: { polyfill: false } },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
});
