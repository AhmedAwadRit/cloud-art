# Cloud Art

A sky you can draw on. The clouds are simulated air and water, so you can pull them, punch holes in them or paint your own, then leave them to the wind.

[Open the sky](https://ahmedawadrit.github.io/cloud-art/sky/) or read the [progress page](https://ahmedawadrit.github.io/cloud-art/), which also explains how it works.

![The words Cloud art written in cloud above a low sun](media/title-1809.jpg)

It needs a computer with a graphics card and a browser with WebGPU. So far it has been tested in Chrome on Windows.

## Run it on your own computer

You need [Node.js](https://nodejs.org) 22 or newer. There is nothing to install and no build step.

```
npm start
```

Then open http://localhost:5173/ for the progress page or http://localhost:5173/sky/ for the simulator.

## Where things are

| Path | What it holds |
| --- | --- |
| `index.html`, `site.css`, `site.js` | The progress page |
| `sky/index.html`, `sky/ui.css`, `sky/src/ui.js` | The simulator's page and controls |
| `sky/src/main.js` | Settings, weather changes, view, lightning, automatic quality |
| `sky/src/hands.js` | Turns the pointer into strokes in the air |
| `sky/src/presets.js` | The seven kinds of weather and four brushes |
| `sky/src/engine.js`, `sky/src/gpu.js` | Runs the GPU work for each frame |
| `sky/src/physics.js` | The formulas on their own, so they can be tested |
| `sky/shaders/sim.wgsl` | Air, water, heat, rain, pressure and the tools |
| `sky/shaders/clouds.wgsl`, `light.wgsl` | Cloud detail and light |
| `sky/shaders/atmo_*.wgsl`, `composite.wgsl`, `post.wgsl` | Sky, high cloud, stars, hills and film response |
| `media/` | Pictures on the progress page |

## Test it

```
npm test           # the formulas, no browser needed
npm run test:gpu   # the simulation on your graphics card
npm run test:ui    # every control, with a real mouse and keyboard
```

The last two need Chrome or Edge and `npm start` running in another terminal.

## Add to the progress page

1. If the look has changed, retake the pictures with `npm start` running: `node tools/media.mjs`, or name the ones you want, such as `node tools/media.mjs punch cat`.
2. For a picture of anything else: `node tools/capture.mjs --query "weather=storm&hour=17.5" --wait 3 --out media/log/name.jpg`. Any setting can go in the query.
3. In `index.html`, find `Add new entries here` and put a new block directly under it:

```html
<article class="entry">
  <h3><time datetime="2027-01-15">15 January 2027</time></h3>
  <div>
    <p class="lead">What changed, in a sentence or two.</p>
    <p>Why, and what went wrong on the way.</p>
  </div>
</article>
```

4. Commit and push. GitHub Pages updates the site within a few minutes.
