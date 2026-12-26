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
npm run flights: plan the showcase flights again (tools/flights/); needed after changing a fractal's formula, its defaults or a preset's shape or viewpoint
Layout
src/
  main.ts            startup and frame loop
  gpu/               device setup, pipelines, uniform buffer, resize
    renderer.ts      the passes of a frame, pipelines, buffers, images
    frame.ts         the Uniforms struct: per-frame fields, then the schema's
    layout.ts        WGSL struct offsets and packing
    blend.ts         uniforms of the temporal pass
    resolution.ts    dynamic resolution
    accumulator.ts   schedules what happens at rest: refining, then the still image
    timer.ts         GPU time of a frame
  deep/              everything that needs double precision, on the CPU
    steps.ts         the pieces a formula is made of: folds, scalings, powers
    maps.ts          each fractal as a list of steps
    orbit.ts         the camera's orbit, its derivatives and distance
    location.ts      where the camera is, to any depth
    jumps.ts         shortcuts through the iterations that all pixels share
  shaders/
    raymarch.wgsl    three passes: approach (tiles), march, light
    distance.wgsl    distance to the surface near the camera, by way of the jumps
    temporal.wgsl    upscale, blend with earlier frames, dither, sRGB
    fractals/*.wgsl  one iteration and distance estimate per fractal
  camera/            flight controller, look-ahead and input
  params/            parameter schema, presets, URL encoding
  showcase/          the recorded flights and how they are played
  ui/                panel, HUD, fullscreen
tools/flights/       plans the showcase flights; not part of the site
Rendering
Sphere-trace a distance estimator (DE) in the fragment shader.
Fractals: Mandelbulb first, then Mandelbox, Menger sponge, quaternion Julia, Sierpinski (KIFS).
Hit threshold scales with distance from the camera (about the footprint of one pixel on screen), so detail grows as you approach and distant noise stays low. Never size it for the internal resolution: that melts the detail away in every moving frame and fills in dark gaps, so the picture gets brighter.
Shading: normals from DE gradient, ambient occlusion from a few distances along the normal, orbit-trap coloring, fog. Soft shadows are a toggle. Occlusion must not come from the step count: that changes from frame to frame and makes the light flicker.
Lighting reaches no further than a few times the distance to what it lights, so it looks alike at every scale and never pops.
March and light in separate passes. In one shader, neighboring pixels that finish at different times made lighting about eight times slower.
Render at a variable internal resolution and upscale by blending with the frames before. Adjust it automatically to hold 60 fps. Samples count by how close they land in screen pixels, and the picture's alpha keeps how much each pixel has seen.
When the camera and parameters are still, first go on with moving frames, which sharpen the whole picture from the first one on, then accumulate jittered full-resolution frames for anti-aliasing. Reset on any change.
Flight
Mouse look with pointer lock. WASD to move, Space/C up and down, Q/E roll, Shift boost, scroll for speed.
F toggles fullscreen, H hides the UI, R resets the view. Do not bind Ctrl (Ctrl+W closes the tab).
The browser uses Esc to leave pointer lock and fullscreen. Handle those events; don't try to override the key.
Speed follows the DE at the camera, so flight slows near surfaces and never tunnels through them, and also how far the way ahead is free (lookahead.ts), so that flying along a wall doesn't come to a crawl.
The distance comes from the camera's orbit on the CPU (deep/), at double precision and without latency.
The pace is smoothed on a logarithmic scale and rises at a limited rate. Nothing may make it jump.
Movement is frame-rate independent (use delta time).
Deep zoom

Zoom has no fixed limit, and the iterations go on for as long as they matter at the pixel's size ("Endless detail", on by default).
The camera's position is a chain of ever smaller offsets (location.ts), each a double with an exponent. The shader works in offsets from the camera, in units of the distance to the surface, so f32 is enough at any depth.
An iteration that is linear across everything in view is the same for all pixels. The CPU sums those up into one matrix per range of distances (jumps.ts); each pixel starts from there and does only the last iterations itself.
Every formula therefore exists twice: as steps in deep/maps.ts and as WGSL in shaders/fractals/. Change both together.
On a plane of symmetry the same fold cuts through the view at every iteration. Those iterations can't be skipped and are done one by one, in runs; such views are right, but render at a lower resolution.
Measured in the browser down to 1e-60, the Mandelbulb to 1e-52. The practical limit is the range of f64 in the orbit, around 1e-300.
Showcase flights

One of about two minutes for every fractal and every preset: panel button or T. Any flight input takes over.
Each is a spline around a focus point, with the distance kept as a logarithm, in showcase/flights.json. The planner in tools/flights/ finds a clear, lit and smooth way around the actual shape. Don't edit the file by hand.
A new preset or fractal needs a flight. tests/showcase.test.ts checks length, clearance and smoothness of all of them.
Parameters

params/ holds one schema: name, type, range, default, and which fractal it belongs to. The panel, uniform buffer packing, presets and shareable URLs are all generated from it. Adding a control means adding one schema entry and using it in the shader.

Controls to support:

Shape: power, iterations, bailout, scale, fold limits, rotation per iteration, Julia constant
Quality: max steps, detail threshold, resolution scale, shadows, AO
Look: palette, orbit-trap mix, light direction, fog, glow, field of view
Animation: oscillate any numeric parameter over time

Changes apply on the next frame by writing uniforms. Never recompile a pipeline while a slider is moving; recompile only when the fractal type changes, and cache pipelines.

Known pitfalls
WGSL has no f64. Never use a world position in a shader for anything but the bounding sphere; use offsets from the camera.
The approach pass works for whole tiles, so it may only take strides that are certain to be free. Skipping something there shows as 8-pixel blocks.
The distance estimate of the Mandelbulb and the Julia set needs the largest singular value of the Jacobian. The usual scalar derivative is up to ten times off at depth, and shows as blocks and speckles.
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
A laptop's graphics card slows down when hot, by up to ten times. To compare the speed of two versions, let them take turns frame by frame on the same view.
