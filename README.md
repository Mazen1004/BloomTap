# BloomTap

One tap to plant a focus tree. Over the month your world turns from desert to oasis to jungle, and you can walk through it in first person.

Each finished focus session plants a tree. The first trees are palms around a spring in the desert; later come broadleaf trees, then tall canopy trees. Around every tree the land comes to life: grass, wildflowers, weeds, ferns and shrubs spread out and grow taller with the month, the pool widens, a stream starts to flow, birds and butterflies arrive, and by the end you're standing in a misty jungle under a leaf roof.

![The five stages: desert, spring, oasis, woodland, jungle](docs/contact-sheet.jpg)

![Inside the jungle](docs/jungle.jpg)

<p>
  <img src="docs/phone-0.6.jpg" width="240" alt="Woodland on a phone">
  <img src="docs/phone-1.jpg" width="240" alt="Jungle on a phone">
</p>

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests (vitest)
npm run build    # type-check and build to dist/
```

## Using it

- **Plant**: tap the Plant button. The timer keeps running if you close the tab; come back later and the tree is there. Hold the button (or use Settings) to change the focus length and monthly goal.
- **Walk**: on a computer, click the land to look around (Pointer Lock), walk with WASD or the arrow keys, hold Shift to run, Esc to let go of the mouse. Dragging with the mouse also looks. On a phone, drag to look and use the stick at the bottom left.
- **Overview**: flies up to a slowly circling bird's-eye view and back.
- When a session finishes the new tree springs up, golden pollen swirls round it and life spreads out from its foot; if it's out of view, the camera turns toward it.

URL parameters (handy for testing):

| Parameter | Effect |
| --- | --- |
| `?preview=0.6` | Show the world at 60% of the goal without touching your data |
| `?quality=low\|medium\|high` | Force a quality tier (otherwise picked for the device) |
| `?cam=x,z,yawDeg,pitchDeg` | Start the camera there (yaw 0 looks north, across the pool) |
| `?time=10` | Freeze animation time, for repeatable screenshots |

## How it's built

TypeScript, [three.js](https://threejs.org), Vite. No runtime network requests: everything is generated in the browser or bundled.

Pure, tested modules (no DOM, no Three.js):

- `src/logic.ts`: months, progress, stages, where each tree goes, the stream's course.
- `src/ecology.ts`: how much of each layer of life there is through the month (`layerAmount`), grass height, fog density, bird count, canopy cover, the "life field" (the spring's green plus a patch of life around every planted tree) and jittered grid placement.
- `src/terrain.ts`: simplex-noise dunes that flatten into gentle hills where green spreads, the pool basin, the dry hollow, the well's pad, and a stream bed carved from the pool whose surface never runs uphill.
- `src/quality.ts`: low/medium/high tiers, picked per device (phones low or medium, integrated Intel GPUs medium) and stepped down automatically when frames are slow.

The world (`src/world/`):

- `World.ts`: scene, render loop, overview flight, the "comes to life" moment, tier step-down. Rendering pauses when the tab is hidden or the settings dialog is open, and drops to about 30 fps after 20 s without input.
- `controls.ts`: first-person walking at eye height 1.7 m; follows the land, wades shallow water, stays on the map, slides around trunks and the well.
- `sky.ts`: three's Sky addon with clouds, ACES tone mapping, a fog colour read back from the sky just above the horizon (no seam), capped sky brightness and a tight sun glow; dusty desert, clear oasis, misty blue-green jungle.
- `ground.ts`: a 180 m height grid plus a coarse ring to the horizon. One shader paints sand with wind ripples, dry soil, grass, forest floor and wet mud, driven by a baked field texture (height, life, life before the newest tree, plantable, wetness).
- `fieldLayer.ts`: GPU-instanced grass (dense tile near the player, sparse tile further out), wildflowers in six colours and weeds. The tiles wrap around the camera, read height and life from the field, sway in wind gusts and bend away from the player's legs. Layers that haven't grown yet aren't drawn.
- `scatter.ts`, `plants.ts`: rocks, dry scrub and dead bushes that give way as the land greens; ferns (waist-high late in the month) and shrubs (chest-high), instanced with near and far models.
- `trees.ts`: procedural palms whose fronds are real geometry (a midrib with about 30 leaflets a side); broadleaf and tall trees from [ez-tree](https://github.com/dgreenheck/ez-tree), two variants each, built once and instanced, with a lighter far model; far trees cast no shadow. Young self-seeded trees, big canopy trees and a forest on the horizon appear late in the month.
- `canopy.ts`: from the woodland on, an invisible high leaf canopy drawn only into the sun's shadow map, for dappled shade and sunflecks. The pool and stream stay sunlit.
- `water.ts`: the pool and the flowing stream, clear in the shallows and deep teal in the middle, rippling and reflecting the sky.
- `well.ts`: the old well on the pool's bank: courses of cut sandstone, a wooden frame and roof, crank, rope and bucket.
- `life.ts`: circling birds, butterflies, drifting pollen, faint light shafts and the golden swirl when a tree is planted.
- `shaders.ts`, `textures.ts`: shared GLSL (field lookups, wind, leaf translucency) and procedural canvas textures.

ez-tree's published bundle inlines all of its textures as about 4 MB of JavaScript. `vite.config.ts` builds it from its source instead and swaps its texture module for `src/world/ezTreeTextures.ts`, which bundles only the seven images used (about 1.5 MB of JPEG/PNG), so the app's JavaScript stays around 690 kB (about 180 kB gzipped).

## Rendering cost

Measured with `renderer.info` at the start position, 1280×720, every pass of a frame counted (shadow map and bloom included). Triangle counts include instances that are hidden in the shader. These come from a software renderer, so they say nothing about frame rates on real devices.

| Tier | Desert: draw calls / triangles | Jungle: draw calls / triangles |
| --- | --- | --- |
| low | 27 / 0.30 M | 86 / 2.0 M |
| medium | 27 / 0.33 M | 96 / 3.7 M |
| high | 41 / 0.36 M | 108 / 6.0 M |

Tiers differ in pixel ratio, MSAA, shadow map size, ground resolution, grass/flower density, how much understory is kept (40% / 70% / 100%), tree detail distance, how many wild trees there are, the canopy shadows (medium and high) and bloom (high only).

## Credits and licences

- [three.js](https://github.com/mrdoob/three.js) (MIT).
- [ez-tree](https://github.com/dgreenheck/ez-tree) by Daniel Greenheck (MIT), used for the broadleaf and tall trees. Its leaf images ship with the package under its MIT licence.
- Bark textures bundled from ez-tree are CC0: oak bark from [Poly Haven](https://polyhaven.com/a/bark_brown_02), birch bark from [TextureCan](https://www.texturecan.com/details/221/).
- [simplex-noise](https://github.com/jwagner/simplex-noise.js) (MIT).
- Everything else (palms, plants, rocks, the well, sky and ground shading, textures) is generated in code.
