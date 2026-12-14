# Performance review brief (second opinion)

You are doing an independent performance review of a browser game: Zombie Forest, a first-person
zombie shooter built with Vite + three.js 0.187 (WebGLRenderer) and the `postprocessing` library, in
this folder. The owner sees the frame rate drop as more content has been added, plays in Chrome on an
Apple Silicon Mac (retina display, usually many tabs open), and wants better FPS without losing visual
quality. Another agent already took measurements (below). Your job is to check them, measure
independently, and bring what you know about Chrome and WebGL specifically.

## Rules

- **Do not modify any existing file.** Write your findings to `docs/PERF_REVIEW_ANTIGRAVITY.md` only.
  You may create throwaway scripts under your own temp directory.
- The owner's dev server is running on port 5173 — leave it alone and do not start anything on that
  port. For your own tests use `npx vite --port 5210 --strictPort` and stop it when done.
- No git commits. No new dependencies. Do not send project contents anywhere beyond what running you already implies.

## How to measure

- `node tools/shot.mjs <url> <out.jpg> <waitMs> "<js expression>" [settleMs]` drives headless Chrome over
  the DevTools protocol, prints console errors and the value of the expression, and saves a screenshot.
  Environment: `CHROME_FLAGS="--disable-frame-rate-limit --disable-gpu-vsync"` uncaps the frame rate,
  `WINDOW="2560,1440"` sets the window size.
- `window.game` is the debug handle: `renderer`, `scene`, `camera`, `world` (moon, hemi, settings, camps),
  `postfx` (composer, bloom, grade, vignette, smaa, grain), `player` (flashlight.light, teleport(x, z, yaw, pitch)),
  `zombies` (spawn(x, z, opts), list, settings), `perf` (snapshot(), setMode('off')).
  Pointer lock does not exist headless; hide the overlay with `game.overlay.classList.add('hidden')` and
  set `settings.pauseWhenUnlocked = false` on `game.game` and `game.zombies` to keep things running.
- `?quality=low|medium|high|ultra` picks the preset (default high; it caps the pixel ratio at 1 / 1.25 / 1.5 / 2).
  `?camp=generator` and `?camp=military` start at the two newest camps. `?skip=boss` starts the boss fight.
- The in-game performance monitor (top-left, F2) shows FPS, per-system CPU time, draw calls, triangles,
  textures, geometries and shader count. Source: `src/ui/perfMonitor.js`, loop in `src/main.js`.
- Relevant source: `src/core/postfx.js` (effect chain), `src/world/` (terrain, trees, grass, scatter/chunks,
  lighting, fog, camps, trail props and lantern light sharing), `src/world/settings.js` (quality presets),
  `src/player/flashlight.js`, `src/enemies/` (skinned zombies, pooling, update throttling), `src/weapons/`
  (view-model rendering in `viewmodel/common.js`, effects), `src/audio/`.

## What was measured already (treat as claims to verify)

Headless Chrome on an M4 Max, 2560×1440 at pixel ratio 1, uncapped, standing at spawn, high preset.
Baseline 9.8 ms per frame (about 102 fps), 407 draw calls, 2.1 M triangles including shadow passes.
JavaScript: all game systems together about 0.8 ms, render submission about 2 ms.

| Change | Frame time | Difference |
|---|---|---|
| Baseline | 9.81 ms | |
| No post-processing (raw render) | 6.23 ms | −3.6 ms |
| Resolution ×1.5 | 15.28 ms | +5.5 ms |
| Resolution ×0.75 | 7.82 ms | −2.0 ms |
| No moon shadow | 7.83 ms | −2.0 ms |
| No flashlight shadow | 8.28 ms | −1.5 ms |
| No tree foliage (alpha-tested cards, instanced) | 8.41 ms | −1.4 ms |
| No grass (about 80k instanced blades, one draw call) | 8.96 ms | −0.85 ms |
| No trunks | 9.26 ms | −0.55 ms |
| No rocks, logs, stumps | 9.40 ms | −0.4 ms |
| No ferns | 9.66 ms | about 0 |
| 24 zombies in view added | 11.34 ms | +1.5 ms |

Scene facts: everything in the forest is instanced (3 foliage types about 1.0 M triangles each across
the map, culled by distance in chunks). Lights at spawn: 1 directional (shadow), 4 spot (2 with shadows),
5 point (1 with shadow), 1 hemisphere. Height fog is patched into three's fog shader chunks for every
material. The view-model (arms + gun) is drawn with its own projection in the same scene.

Working conclusion so far: the game is limited by per-pixel work (resolution × post-processing ×
lights × shadows), not by object counts or JavaScript. On the owner's retina display the high preset
renders at 1.5× pixel ratio, so far more pixels than this test.

## What I want from you

1. Verify or refute the table with your own measurements (say how you measured; note that headless
   timing via requestAnimationFrame has limits — use GPU timer queries or tracing if you can).
2. Measure the places the first pass did not: the lit generator camp (`?camp=generator`), the military
   camp from the mounted gun, the boss fight, a 36-zombie flood, and walking between camps
   (hitches: shader compiles, texture uploads, garbage collection, chunk updates).
3. Chrome and WebGL specifics: canvas and context creation flags, ANGLE/Metal behaviour on Apple
   Silicon, half-float render targets, MSAA vs SMAA, how Chrome throttles or deprioritises a tab's GPU
   work when many tabs or windows are open, compositor and present costs, memory pressure, anything in
   `chrome://gpu` terms that matters, and whether WebGPU (three's WebGPURenderer) is a realistic win here
   or a rewrite trap.
4. A ranked list of optimisations with expected saving, visual cost (none / subtle / visible), effort,
   and risk. Separate "no visible change" items from trade-offs. Be concrete: name the file and the change.
5. Anything the performance monitor should show that it does not (for example GPU time, dropped
   frames, pixel count, shadow pass cost).

Keep the report tight: findings first, numbers in tables, then the ranked list.

## New evidence from the owner's real session (2026-12-12)

The owner's in-game monitor, playing in a real Chrome window, showed: **75 FPS average, 13.4 ms; 1% low
36 fps; worst frame 28 ms; game code (CPU) 2.07 ms of which render submission 1.69 ms; 500 draw calls;
2.40 M triangles; resolution 2560×1216 at pixel ratio 1.00; 241 textures, 190 geometries, 82 shaders;
JS heap 187 MB; 5 zombies; high preset.** The frame graph showed mostly tall orange bars (over 20 ms)
with short green ones between them, so frame pacing is uneven rather than uniformly slow: with an average
of 13.4 ms the frames must be alternating short and long. The display refresh rate is unknown (an average
of 75 fps means it is above 60 Hz). Questions this raises, which I want you to answer with evidence:

- What produces alternating short/long frames here: missed vsync on a high-refresh display, the
  shadow-map passes, compositor/present behaviour, something in `renderer.setAnimationLoop` + the
  EffectComposer, timer resolution, or work that runs every other frame (the zombie module throttles
  far zombies' animation to every 2nd-4th frame; the lantern light sharing; grass re-centring)?
- How to get even pacing: a frame limiter to a divisor of the refresh rate, dynamic resolution, moving
  periodic work off alternating frames, or something Chrome-specific.
- Game code is only about 2 ms, so the other ~11 ms is GPU or browser. How would you prove which, in
  Chrome, on this machine (GPU timer queries, tracing, `chrome://gpu`, Performance panel)?
