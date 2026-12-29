# Cloud Art

A sky you can draw on and fly through. The clouds are simulated air and water, so you can pull them, punch holes in them or paint your own, then leave them to the wind.

[Open the sky](https://ahmedawadrit.github.io/cloud-art/sky/) or read the [progress page](https://ahmedawadrit.github.io/cloud-art/), which also explains how it works.

![The words Cloud art written in cloud above a low sun](media/title-1809.jpg)

It runs on your graphics card, in Chrome, Edge or its own Windows app. So far it has been tested on one Windows laptop.

## Get the Windows app

[Download cloud-art-windows.zip](https://ahmedawadrit.github.io/cloud-art/download/cloud-art-windows.zip) (0.3 MB), unzip it and open `Cloud Art.exe`. It needs 64-bit Windows 10 or 11 with the Edge WebView2 Runtime, which most PCs already have. The app isn't signed, so Windows may warn about it the first time. Choose "More info", then "Run anyway", or build it yourself as described below.

## Quality levels

Pick one under Settings. Auto chooses by timing your graphics card, and turns the sharpness down if the sky starts to stutter.

| Level | Cells of air | Size of a cell | Meant for |
| --- | --- | --- | --- |
| Low | 1.6 million | 120 m | Laptops. Holds 60 frames a second on a Radeon Pro 5500M |
| Medium | 2.9 million | 100 m | A mid-range graphics card |
| High | 5.5 million | 80 m | A strong graphics card |
| Ultra | 13 million | 60 m | The strongest cards |

Medium, High and Ultra haven't been timed on a stronger card yet.

## Run it on your own computer

You need [Node.js](https://nodejs.org) 22 or newer. There is nothing to install and no build step.

```
npm start
```

Then open http://localhost:5173/ for the progress page or http://localhost:5173/sky/ for the simulator.

## Make the Windows app

```
powershell -ExecutionPolicy Bypass -File desktop\build.ps1
```

This makes `dist\Cloud Art` and a zip of it. To publish a new build, copy the zip into `download`.

The app is a window around the same simulator. It asks for the fast graphics card on PCs that have two, and it takes F11 for full screen. The build needs two WebView2 files that come with Visual Studio. The top of the script says where else to get them.

## Where things are

| Path | What it holds |
| --- | --- |
| `index.html`, `site.css`, `site.js` | The progress page |
| `sky/index.html`, `sky/ui.css`, `sky/src/ui.js` | The simulator's page and controls |
| `sky/src/main.js` | Settings, weather changes, flying, view, lightning, automatic quality |
| `sky/src/hands.js` | Turns the pointer into strokes in the air |
| `sky/src/presets.js` | The seven kinds of weather and four brushes |
| `sky/src/engine.js`, `sky/src/gpu.js` | Runs the GPU work for each frame, and the quality levels |
| `sky/src/physics.js` | The formulas on their own, so they can be tested |
| `sky/shaders/sim.wgsl` | Air, water, heat, rain, ice, pressure, healing and the tools |
| `sky/shaders/seed.wgsl` | The natural clouds for each weather |
| `sky/shaders/clouds.wgsl`, `light.wgsl` | Cloud detail and light |
| `sky/shaders/atmo_*.wgsl`, `composite.wgsl`, `post.wgsl` | Sky, high cloud, stars, sea and film response |
| `desktop/` | The Windows app's source |
| `download/` | The built Windows app |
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
