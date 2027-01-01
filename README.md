# BloomTap

One tap to plant a focus tree. Over the month your world turns from desert to oasis to jungle, and you can walk through it in first person.

Each finished focus session plants a tree. The first ones are palms around a spring in the desert; later come round blossom and broadleaf trees, then jungle giants. Life spreads from every tree: grass, flowers and bushes close over the sand, the waterfall swells, the pool widens, and a stream runs off under a bridge. New places turn up along the worn path as the month goes on: stepping stones, lanterns, a camp, a bridge, giant mushrooms, and a seed of light under the old arch. The Old Tree on the rock starts bare and ends the month as a giant in full blossom.

![The five stages: desert, spring, oasis, woodland, jungle](docs/stages.jpg)

![On the bridge in the jungle](docs/jungle.jpg)

<p>
  <img src="docs/overview.jpg" width="480" alt="The oasis from the air">
  <img src="docs/phone.jpg" width="150" alt="The jungle on a phone">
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
- While a session runs, a sapling grows in a small bed in front of you.
- When it finishes, the new tree springs out of the ground with a burst of leaves and sparkles, and a ring of fresh grass and flowers rolls out from its foot. If it can't be seen well from where you stand, the camera steps over to a clear spot for a few seconds and then brings you back. Any key, drag or the stick brings you back at once.
- The first tree of a new stage also gets a moment of its own: the stage's name goes up, its colours sweep over the land and a new landmark arrives (lanterns, the bridge, the seed of light). Reaching the month's goal is the biggest one. The Plant button works throughout.
- With "reduce motion" on in your system settings there are no bursts, squash, colour waves or flights: the camera cuts instead of travelling, and a new stage's colours and name fade in.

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
- `src/layout.ts`: the hand-composed part: where the landmarks stand, how the path winds between them, and the best spots for the first trees.
- `src/ecology.ts`: how much of each layer of life there is through the month, grass height, bird count, the "life field" (the spring's green plus a patch of life around every planted tree) and jittered grid placement.
- `src/terrain.ts`: dune waves that settle into gentle hills where green spreads, the spring rock, the pool basin, and a stream bed whose water never runs uphill.
- `src/quality.ts`: low/medium/high tiers, picked per device (phones low or medium, integrated Intel GPUs medium) and stepped down automatically when frames are slow.

The world (`src/world/`):

- `World.ts`: scene, render loop, overview flight, the planting moment, tier step-down. Rendering pauses when the tab is hidden or the settings dialog is open, and drops to about 30 fps after 20 s without input.
- `controls.ts`: first-person walking at eye height 1.7 m; follows the land and the bridge, wades shallow water, slides around trunks and stones.
- `palette.ts`: the one place colours live. Five stages of colour keys, blended by progress (with a jump on each stage's first day, see `stageLook` in `logic.ts`) and handed to every shader as uniforms. Colours of living things come as an old and a new one, so a stage can sweep over the land as a wave.
- `reward.ts`: the camera work when a tree is planted. Pure geometry: it tries a few hundred spots round the new tree, scores what would hide it, and picks the clearest; plants still in the way duck into the ground until the camera leaves.
- `toon.ts`: the one shared material. Light is a soft step between a warm sun colour and a tinted shade colour (never black), with a rim, contact shade, smooth shadows and haze in the sky's own colour. Also the shared GLSL for noise, wind and the baked field.
- `geo.ts`, `instances.ts`: a small model builder (tubes, puffs, rounded boxes, cut rocks, leaf shells) and a wrapper for instancing.
- `field.ts`: bakes height, life, water, path and contact shade into two textures that the ground, grass and effects all read, so they agree everywhere.
- `ground.ts`, `grass.ts`: painted land, and GPU-instanced grass whose roots take the ground's colour and light, with gusts rolling over it in waves.
- `treeModels.ts`, `trees.ts`: palms, broadleafs and giants, three silhouettes each, plus the Old Tree and the sapling; instanced, with a light far model.
- `plants.ts`, `scatter.ts`: cacti, agaves, rocks, flowers, bushes, ferns, reeds and mushrooms, and the rules for where each grows.
- `water.ts`: pool, stream and waterfall with stepped depth colours, a breathing foam line, glints, mist and lily pads.
- `props.ts`: the spring rock, arch, well and signpost, and the rewards that arrive with progress.
- `sky.ts`, `horizon.ts`: gradient sky, sun, modelled clouds, the one shadow-casting light; mesas and two layers of far hills.
- `life.ts`, `fx.ts`: birds, butterflies, fireflies, petals, sunbeams, ducks, a frog, a fish and an old tortoise whose shell greens with the month; the planting burst, and the rainbow and petals at the end of the month.

The HUD (`index.html`, `src/style.css`) takes its accent colour from the stage.

## Rendering cost

Measured with `renderer.info` at the start position, 1280×720, every pass of a frame counted (shadow map and bloom included). Triangle counts include instances that are hidden in the shader. These come from a software renderer, so they say nothing about frame rates on real devices.

Draw calls / triangles:

| Tier | Desert | Spring | Oasis | Woodland | Jungle |
| --- | --- | --- | --- | --- | --- |
| low | 31 / 0.23 M | 53 / 0.31 M | 67 / 0.35 M | 68 / 0.42 M | 73 / 0.50 M |
| medium | 32 / 0.33 M | 55 / 0.51 M | 72 / 0.58 M | 81 / 0.77 M | 92 / 0.96 M |
| high | 46 / 0.43 M | 72 / 1.07 M | 95 / 1.20 M | 101 / 1.53 M | 110 / 1.81 M |

Tiers differ in pixel ratio, shadow map size, ground resolution, grass tiles, how many scattered plants and wild trees are kept, tree detail distance and bloom (high only). What stands behind the player is not drawn.

## Credits and licences

- [three.js](https://github.com/mrdoob/three.js) (MIT).
- [simplex-noise](https://github.com/jwagner/simplex-noise.js) (MIT).
- [Fredoka](https://github.com/hafontia/Fredoka-One) typeface, bundled from [@fontsource-variable/fredoka](https://fontsource.org/fonts/fredoka) (SIL Open Font License 1.1).
- Everything else (trees, plants, rocks, props, animals, water, sky, icons) is generated in code.
