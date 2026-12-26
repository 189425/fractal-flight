Project

A website that renders 3D fractals in real time, entirely on the user's machine. The user flies through them full screen and changes their parameters live.

Priorities, in order: smooth flight, image quality, number of controls and fractals.

Constraints

All rendering is client-side on the GPU. No server rendering, no backend. The build output is static files.
GPU acceleration is required, not optional: per-pixel raymarching is too slow on the CPU.
No network requests at runtime.
Stack
TypeScript (strict), Vite
WebGPU with WGSL shaders. No three.js or other engine; the renderer is one full-screen pass.
Tweakpane for the control panel
Vitest for CPU-side logic
No WebGL fallback for now. If WebGPU is unavailable, show a clear message instead of a blank canvas.
Commands

Needs Node 22.12 or newer. Run npm install once.

npm run dev: local dev server on port 5173
npm run build: type-check and production build into dist/
npm run preview: serve dist/ on port 4173
npm test: unit tests (tests/)
Layout
src/
  main.ts            startup and frame loop
  gpu/               device setup, pipelines, uniform buffer, resize
    frame.ts         the Uniforms struct: per-frame fields, then the schema's
    layout.ts        WGSL struct offsets and packing
    resolution.ts    dynamic resolution
    accumulator.ts   schedules the still image: strips and jittered samples
    probe.ts         distance at the camera, read back from the compute pass
  shaders/
    raymarch.wgsl    shared marching, normals, lighting, coloring
    distance.wgsl    shared by the image and the camera probe
    probe.wgsl       compute pass for the camera distance
    present.wgsl     upscale to the canvas, dither, sRGB
    fractals/*.wgsl  one distance estimator per fractal
  camera/            flight controller and input
  params/            parameter schema, presets, URL encoding
  ui/                panel, HUD, fullscreen
Rendering
Sphere-trace a distance estimator (DE) in the fragment shader.
Fractals: Mandelbulb first, then Mandelbox, Menger sponge, quaternion Julia, Sierpinski (KIFS).
Hit threshold scales with distance from the camera (about one pixel's footprint), so detail grows as you approach and distant noise stays low.
Shading: normals from DE gradient, ambient occlusion from step count, orbit-trap coloring, fog. Soft shadows are a toggle.
Render at a variable internal resolution and upscale. Adjust it automatically to hold 60 fps.
When the camera and parameters are still, accumulate jittered frames for anti-aliasing. Reset on any change.
Flight
Mouse look with pointer lock. WASD to move, Space/C up and down, Q/E roll, Shift boost, scroll for speed.
F toggles fullscreen, H hides the UI, R resets the view. Do not bind Ctrl (Ctrl+W closes the tab).
The browser uses Esc to leave pointer lock and fullscreen. Handle those events; don't try to override the key.
Speed is proportional to the DE at the camera, so flight slows near surfaces and never tunnels through them.
Get that distance from a small compute pass with async readback, so the DE exists only in WGSL. A frame or two of latency is fine. Never block the frame loop on readback.
Movement is frame-rate independent (use delta time).
Parameters

params/ holds one schema: name, type, range, default, and which fractal it belongs to. The panel, uniform buffer packing, presets and shareable URLs are all generated from it. Adding a control means adding one schema entry and using it in the shader.

Controls to support:

Shape: power, iterations, bailout, scale, fold limits, rotation per iteration, Julia constant
Quality: max steps, detail threshold, resolution scale, shadows, AO
Look: palette, orbit-trap mix, light direction, fog, glow, field of view
Animation: oscillate any numeric parameter over time

Changes apply on the next frame by writing uniforms. Never recompile a pipeline while a slider is moving; recompile only when the fractal type changes, and cache pipelines.

Known pitfalls
Zoom depth is limited. WGSL has no f64, so detail breaks down at very small scales. Clamp the minimum approach distance. Do not claim infinite zoom; it needs per-fractal work (such as rescaling self-similar fractals) and is out of scope for now.
WGSL uniform alignment: vec3f aligns to 16 bytes. Keep TypeScript packing and the WGSL struct in sync, and test the offsets.
High-DPI screens multiply pixel count. Include devicePixelRatio in the resolution budget.
A frame that runs too long can reset the GPU. Cap steps and iterations, and recover from device.lost.
Build order
WebGPU canvas, resize, fullscreen
Mandelbulb raymarcher with basic lighting
Flight controls and distance-based speed
Parameter schema and panel
Dynamic resolution and accumulation
More fractals, coloring, presets, URL sharing

Finish and verify each step before starting the next.

Verifying changes
Run npm run build and npm test.
Shader and visual changes must also be checked in a real browser: no console or WGSL compile errors, and frame time shown in the HUD. A passing build does not prove the image is correct. If you can't run a browser with WebGPU, say so.
