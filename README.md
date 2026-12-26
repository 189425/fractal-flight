# Fractal Flight

Fly through 3D fractals in real time, in your browser. Everything is drawn on your own graphics card with WebGPU, and you can change the shapes while you fly.

**[Try it live](https://189425.github.io/fractal-flight/)** (needs a browser with WebGPU)

![The inside of a Mandelbox, like a glowing red and gold city](docs/images/circuit-city.jpg)

- **Five fractals**, each with its own controls, and 12 presets to start from.
- **Zoom without a fixed limit.** Detail keeps appearing as you get closer.
- **Showcase flights** of two minutes for every fractal and preset, for when you'd rather watch.
- **Smooth by design.** The resolution adjusts itself to hold 60 fps, and the picture sharpens as soon as you stop.
- **Private and offline.** There is no server, and the built page makes no network requests once it has loaded.

## The fractals

| | | |
|:---:|:---:|:---:|
| ![Mandelbulb](docs/images/mandelbulb.jpg) | ![Mandelbox](docs/images/mandelbox.jpg) | ![Menger sponge](docs/images/menger.jpg) |
| **Mandelbulb** | **Mandelbox** | **Menger sponge** |
| ![Quaternion Julia set](docs/images/julia.jpg) | ![Sierpinski tetrahedron](docs/images/sierpinski.jpg) | ![Menger sponge with a rotation in every iteration](docs/images/menger-rotated.jpg) |
| **Quaternion Julia** | **Sierpinski** | **Menger, rotated in every step** |

All pictures on this page are screenshots of the site.

## Run it

You need [Node.js](https://nodejs.org) 22.12 or newer, and a browser with WebGPU: a current version of Chrome, Edge, Safari or Firefox. It has been tested in Chrome on Windows. A dedicated graphics card helps a lot.

```sh
git clone https://github.com/189425/fractal-flight.git
cd fractal-flight
npm install
npm run dev
```

Then open <http://localhost:5173>.

To put it on a website, run `npm run build` and upload the `dist` folder to any static host. The page has to be served over https, because browsers only allow WebGPU on secure pages and on localhost.

The live version is served from the `gh-pages` branch, which holds a copy of `dist`.

## Controls

Click the view to start flying.

| Input | Action |
|---|---|
| Mouse | Look around |
| `W` `A` `S` `D` | Move |
| `Space` / `C` | Up / down |
| `Q` / `E` | Roll |
| `Shift` | Boost |
| Scroll wheel | Flight speed |
| `T` | Start the showcase flight |
| `F` | Fullscreen |
| `H` | Hide the panels |
| `R` | Reset the view |
| `Esc` | Free the pointer |

Flight slows down by itself near a surface, so you can keep going closer without crashing into it.

![The control panel next to a Mandelbulb of power 3](docs/images/panel.jpg)

The panel changes everything live:

- **Shape:** power, scale, folds, rotation per iteration, Julia constants and more, depending on the fractal.
- **Look:** eight palettes, light, fog, glow, gloss, exposure and field of view.
- **Quality:** target frame rate, resolution, detail, soft shadows and ambient occlusion.
- **Animation:** let any numeric setting swing back and forth over time.

**Copy link to this view** puts the fractal, its settings and your exact position into a link, even deep inside a zoom.

## How it works

The renderer is written from scratch in TypeScript and WGSL, without a 3D engine.

- **Ray marching.** For every pixel, a ray steps through space, using an estimate of the distance to the fractal to know how far it can safely go. Marching and lighting run in separate passes.
- **Deep zoom.** Graphics cards calculate with about seven digits, which runs out quickly. So the camera's position is kept on the CPU as a chain of ever smaller offsets, and the shader only works with distances from the camera.
- **Shared iterations.** Deep in a zoom, most iterations are the same for all pixels. The CPU sums those up into a few matrices, and each pixel only does the last ones itself.
- **Reusing frames.** Moving frames are drawn at a variable resolution and blended with the ones before. At rest, the picture builds up from 64 full-resolution samples.

Zooming has been measured in the browser down to a distance of 10⁻⁶⁰, and 10⁻⁵² for the Mandelbulb. The numbers used for the camera's path would run out at around 10⁻³⁰⁰.

## Development

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 5173 |
| `npm run build` | Type check and production build into `dist/` |
| `npm run preview` | Serve the build on port 4173 |
| `npm test` | Unit tests |
| `npm run flights` | Plan the showcase flights again |

```
src/
  camera/     flight, look-ahead and input
  deep/       camera position and shared iterations, in double precision
  gpu/        render passes, dynamic resolution, accumulation
  params/     all parameters, presets and links
  shaders/    WGSL, with one file per fractal
  showcase/   the recorded flights
  ui/         panel, readout and fullscreen
tests/        unit tests
tools/        the planner for the showcase flights
```

- **A new control** is one entry in `src/params/schema.ts` plus its use in the shader. The panel, links and presets pick it up from there.
- **A fractal's formula exists twice:** in `src/deep/maps.ts` for the CPU and in `src/shaders/fractals/` for the graphics card. Change both together.
- **After changing a formula, its defaults or a preset**, run `npm run flights`. The tests check that every flight keeps clear of the surface.

Built with [Vite](https://vite.dev), [Tweakpane](https://tweakpane.github.io/docs/) and [Vitest](https://vitest.dev).
