# Fractal Flight

Fly through 3D fractals in real time, in your browser. Everything is drawn on your own graphics card with WebGPU, and you can change the shapes while you fly.

### [Open Fractal Flight](https://189425.github.io/fractal-flight/)

There is nothing to install. You need a current version of Chrome, Edge, Safari or Firefox with WebGPU. Fly with a mouse and keyboard, or with your fingers on a phone or tablet. It has been tested in Chrome on Windows, with the touch controls only on a simulated phone so far. A dedicated graphics card helps a lot.

[![The inside of a Mandelbox, like a glowing red and gold city](docs/images/circuit-city.jpg)](https://189425.github.io/fractal-flight/)

- **Five fractals**, each with its own controls, and 20 presets to start from.
- **Zoom without a fixed limit.** Detail keeps appearing as you get closer.
- **Showcase flights** of about two minutes for every fractal and preset, for when you'd rather watch. Eight of them are deep dives.
- **Screenshots** in full resolution, copied with one key.
- **A performance test** that turns any device into a report you can compare.
- **Smooth by design.** The resolution adjusts itself to hold 60 fps, and the picture sharpens as soon as you stop.
- **Runs on your machine.** Once the page has loaded, it makes no network requests at all.

## The fractals

| | | |
|:---:|:---:|:---:|
| ![Mandelbulb](docs/images/mandelbulb.jpg) | ![Mandelbox](docs/images/mandelbox.jpg) | ![Menger sponge](docs/images/menger.jpg) |
| **Mandelbulb** | **Mandelbox** | **Menger sponge** |
| ![Quaternion Julia set](docs/images/julia.jpg) | ![Sierpinski tetrahedron](docs/images/sierpinski.jpg) | ![Menger sponge with a rotation in every iteration](docs/images/menger-rotated.jpg) |
| **Quaternion Julia** | **Sierpinski** | **Menger, rotated in every step** |

All pictures on this page are screenshots of the site.

## Deep dives

| | | |
|:---:|:---:|:---:|
| ![A coral-like Mandelbox seen as a whole](docs/images/zoom-1.jpg) | ![The edge of a reef, full of detail](docs/images/zoom-2.jpg) | ![Another reef with just as much detail](docs/images/zoom-3.jpg) |
| **Start** | **After a minute**, 10⁻¹⁶ away | **After two minutes**, 10⁻⁴⁵ away |

These three are from one flight, the preset *Coral abyss*. The distances are from the camera to the surface, and the whole shape is a few units wide.

The last eight presets in the list go deeper than ordinary numbers reach. *Old masonry* gets the closest, at 10⁻⁶². *Endless scaffold* and *Glowing web* start deep inside and rise until the whole shape is in view. Choose a preset and press `T` to watch.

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
| `P` | Copy a screenshot |
| `F` | Fullscreen |
| `H` | Hide the panels |
| `R` | Reset the view |
| `Esc` | Free the pointer |

On a touch screen:

| Touch | Action |
|---|---|
| Drag with one finger | Look around |
| Spread or pinch two fingers | Fly closer or back off |
| Twist two fingers | Roll |
| Stick on the left | Move, and boost when pushed past its edge |
| Arrows on the right | Up / down |
| Buttons at the top | Showcase flight, screenshot, fullscreen, settings |

Flight slows down by itself near a surface, so you can keep going closer without crashing into it.

![The control panel next to a Mandelbulb of power 3](docs/images/panel.jpg)

The panel changes everything live:

- **Shape:** power, scale, folds, rotation per iteration, Julia constants and more, depending on the fractal.
- **Look:** eight palettes, light, fog, glow, gloss, exposure and field of view.
- **Quality:** target frame rate, resolution, detail, soft shadows and ambient occlusion.
- **Animation:** let any numeric setting swing back and forth over time.

**Copy link to this view** puts the fractal, its settings and your exact position into a link, even deep inside a zoom. Only a Mandelbulb with a fractional power may look different deep down in another browser.

**Screenshots** have the full resolution of your screen and leave out the panels. If you're moving, the picture is sharpened first. When the browser won't allow copying, it is saved as a file instead.

## Performance test

**Performance test** in the panel measures how well a device copes, in a little over a minute. It draws 15 fixed views at 1920 × 1080, each in two rounds, and then flies past all five fractals on your screen. The report shows:

- a score in megapixels per second, which can be compared between devices
- how long each view takes, and which part of the work takes the time
- frame rate, resolution and every single frame time in flight

**Copy as text** gives you a summary to paste somewhere, and **Save data file** has all measurements as JSON. The report stays on your device unless you share it.

## How it works

The renderer is written from scratch in TypeScript and WGSL, without a 3D engine.

- **Ray marching.** For every pixel, a ray steps through space, using an estimate of the distance to the fractal to know how far it can safely go. Marching and lighting run in separate passes.
- **Deep zoom.** Graphics cards calculate with about seven digits, which runs out quickly. So the camera's position is kept on the CPU as a chain of ever smaller offsets, and the shader only works with distances from the camera.
- **Shared iterations.** Deep in a zoom, most iterations are the same for all pixels. The CPU sums those up into a few matrices, and each pixel only does the last ones itself.
- **Reusing frames.** Moving frames are drawn at a variable resolution and blended with the ones before. At rest, the picture builds up from 64 full-resolution samples.
- **The same everywhere.** Deep down, the last digit of every calculation matters. The camera's path only uses operations that all browsers round alike, so a flight recorded on one computer finds the same place on another.

Zooming has been measured in the browser down to a distance of 10⁻⁶⁰, and 10⁻⁵² for the Mandelbulb. The numbers used for the camera's path would run out at around 10⁻³⁰⁰.

## Development

You only need this to change the code. It takes [Node.js](https://nodejs.org) 22.12 or newer.

```sh
git clone https://github.com/189425/fractal-flight.git
cd fractal-flight
npm install
npm run dev
```

Then open <http://localhost:5173>.

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 5173 |
| `npm run build` | Type check and production build into `dist/` |
| `npm run preview` | Serve the build on port 4173 |
| `npm test` | Unit tests |
| `npm run flights` | Plan the showcase flights again. Add a name to plan only that one: `npm run flights -- "Coral abyss"` |

```
src/
  bench/      the performance test and its report
  camera/     flight, look-ahead and input for keys, mouse and touch
  deep/       camera position and shared iterations, in double precision
  gpu/        render passes, dynamic resolution, accumulation
  params/     all parameters, presets and links
  shaders/    WGSL, with one file per fractal
  showcase/   the recorded flights
  ui/         panel, readout, touch controls, screenshots and report page
tests/        unit tests
tools/        the planner for the showcase flights
```

- **A new control** is one entry in `src/params/schema.ts` plus its use in the shader. The panel, links and presets pick it up from there.
- **A fractal's formula exists twice:** in `src/deep/maps.ts` for the CPU and in `src/shaders/fractals/` for the graphics card. Change both together.
- **After changing a formula, its defaults or a preset**, run `npm run flights`. The tests check that every flight keeps clear of the surface.
- **The live site** is served from the `gh-pages` branch, which holds a copy of `dist/`. It doesn't update by itself.

Built with [Vite](https://vite.dev), [Tweakpane](https://tweakpane.github.io/docs/) and [Vitest](https://vitest.dev).
