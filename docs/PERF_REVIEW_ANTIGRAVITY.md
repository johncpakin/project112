# Zombie Forest — Independent Performance Review (Antigravity)

**Machine & environment measured:** Mac Studio (Apple M4 Max, 40-core GPU, 64 GB unified memory, Metal 4), dual Acer XV271U M3 displays (`2560×1440 @ 144.00 Hz`, DPR `1.00`), Google Chrome `159.0.8154.58` (`ANGLE Metal Renderer: Apple M4 Max`), Three.js `0.187.0`, `postprocessing` `6.39.6`, served via isolated `npx vite --port 5210 --strictPort --bypass-lock`.

---

## Executive Findings

1. **The first-pass conclusion holds, with two major corrections:** the game is overwhelmingly **GPU fragment- and shadow-bound**, not CPU-bound (`0.4–1.6 ms` game logic even with 36 zombies). However, the biggest GPU costs are **shadow PCF evaluation + PBR tree trunks (`MeshStandardMaterial`) + post-processing** — *not* shadow-map resolution or grass — and a single zero-visual-cost bug in `src/world/trees.js:242` (`depthPacking: THREE.RGBADepthPacking` on `foliageDepth`) wastes **`~0.94 ms/frame` (~9% of total frame time)**.
2. **The owner's alternating short/long frames (`75 FPS / 13.4 ms avg`, `36 fps 1% low / 28 ms worst`) are 144 Hz VSync + Chrome 2-frame swapchain beat-patterning, not periodic game code.** This Mac drives `2560×1440 @ 144.00 Hz` (`6.944 ms` per refresh; Chrome viewport `2560×1216 @ 1.00×`). When a GPU frame takes `~10–13 ms` (> 1 refresh, near 2 refreshes), Chrome's 2-deep `BeginMainFrame`/swapchain pipelining fires frame `N+1` at `6.94 ms` (green bar), fills the Metal queue, then stalls frame `N+2` until `20.83 ms` (3 refreshes, orange bar `> 20 ms`). Average of `(6.94 + 20.83) / 2 = 13.89 ms` (~72–75 FPS); occasional 4-refresh slips hit **`27.78 ms` (`28 ms` worst, `36.0 fps` 1% low)** to the decimal.
3. **Worst steady-state scene is the Boss Fight (`11.59 ms` uncapped), not the 36-zombie Military Flood (`10.90 ms`),** because Survivor Camp activates the 6-face `512²` campfire cube shadow alongside Moon (`2048²`) and Flashlight (`1024²`).
4. **Worst hitches are `149–483 ms` freezes during the first ~15 seconds and on camp approach**, caused by background weapon GLB `initTexture` + `compileAsync` (`src/weapons/index.js:137-151`) and deferred first-draw shader compilation when Generator Camp un-hides at `128 m` (`src/world/campSites.js:55-56`).
5. **Quick wins with zero visible change** (`foliageDepth` `BasicDepthPacking`, fixing the `CAMP_SHADOW_LAYER = 6` bug in `campKit.js`, moving weapon/camp shader pre-compilation to boot, removing `backdrop-filter: blur(3px)` and gunshot `offsetWidth` reflows, fixing `generatorCamp.js` per-frame buffer uploads) recover **`~1.5–2.5 ms` steady-state** and eliminate all `150–480 ms` traversal freezes. Adding subtle trade-offs (`SMAA MEDIUM`, trunk LOD + `MeshLambertMaterial` on distant/all bark, light-count/BRDF gating, 72 Hz divisor pacing) pushes steady frame times well under `8–9 ms` (rock-solid `72 FPS` or `144 FPS` headroom).

---

## 1. Verification of First-Pass Table & Measurement Methodology

### How we measured (and critical ANGLE/Metal timing caveats)
- **Uncapped continuous `rAF`** (`--headless=new --enable-gpu --use-angle=metal --disable-frame-rate-limit --disable-gpu-vsync`, `2560×1440`, DPR `1.0`, `high` preset, standing at spawn). To eliminate Apple Silicon GPU DVFS clock drift (which shifted baseline from `9.08 ms` cold to `8.35 ms` warm in sequential runs) and ambient zombie spawns, every key ablation was run in **interleaved `[Baseline → Test → Baseline]` pairs** with `zombies.clear()`, `game.stop()`, `perf.setMode('off')`, and warmed GPU clocks (30 warmup + 90 measured frames per leg).
- **Hardware GPU timer queries (`EXT_disjoint_timer_query_webgl2`)**: Chrome 159 on ANGLE Metal *does* expose `EXT_disjoint_timer_query_webgl2`, so we measured both pipelined continuous queries and isolated per-pass queries (waiting for GPU drain between passes).
- **Critical finding on `EXT_disjoint_timer_query_webgl2` under ANGLE Metal:** Timer queries on Apple Silicon Chrome are **not** clean exclusive shader time.
  - Continuous pipelined `TIME_ELAPSED_EXT` reported **`24.75 ms`** while real uncapped throughput was **`9.08 ms` (`110 FPS`)** — a **2.7× over-report** caused by 2–3 pipelined frames in flight on Metal.
  - Even isolated single-frame queries reported **`18.33 ms`** for `EffectComposer` vs **`7.08 ms`** for raw render (`-11.25 ms` delta), and skipping Bloom's 14 mipmap passes dropped isolated `TIME_ELAPSED_EXT` by **`-8.48 ms`** when real `rAF` only improved **`-1.27 ms`**. ANGLE Metal accumulates inter-pass command-encoder / DVFS wake overhead across `EffectComposer`'s ~18 `MTLRenderCommandEncoder`s.
  - **Takeaway:** Use **interleaved uncapped `rAF`** (verified GPU-bound because `postfx.render()` blocks on Chromium GPU command-buffer backpressure: `9.32 ms` uncapped vs `1.69–2.08 ms` VSync-ON) for true throughput deltas, and **Chrome DevTools Tracing (`gpu,viz,cc`)** to separate GPU vs browser work.

### Isolated Per-Pass Breakdown (Reference Ratios, `2560×1440` DPR 1 vs `3840×2160` DPR 1.5)

| Stage (isolated `TIME_ELAPSED_EXT`, p50) | `2560×1440` (1.0×) | `3840×2160` (1.5×) | Scaling (2.25× pixels) |
|---|---:|---:|---:|
| Raw scene + shadows (no composer) | 6.72 ms | 9.41 ms | 1.40× |
| Shadows (`moon` + `flashlight`) | 3.54 ms (min 0.74) | 7.04 ms (min 1.10) | — (DVFS floor) |
| Main scene `RenderPass` (no shadow re-render) | 5.01 ms | 8.96 ms | 1.79× |
| `EffectPass 1` (Bloom mipmap + AgX + Grade + Vig) | 3.62 ms | 6.32 ms | 1.75× |
| └ Bloom mipmapBlur chain alone | 1.62 ms | 4.11 ms | 2.54× |
| `EffectPass 2` (SMAA HIGH + Grain) | 2.46 ms | 2.77 ms | 1.13× |
| └ SMAA Edge + BlendWeight passes alone | 0.73 ms | 0.96 ms | 1.32× |

### Ablation Verification Table (`2560×1440`, DPR 1.0, `high`, spawn, uncapped)

| Change | First-pass claim | Our paired delta (base → test) | Calls / Tris | Verdict |
|---|---:|---:|---:|---|
| **Baseline** | 9.81 ms | **9.72–10.48 ms** (mean 10.2 ms) | 396–404 / 2.09–2.15M | **Confirmed** (~4% variance) |
| No post-processing (raw render) | −3.60 ms | **−3.13 ms** (9.08 → 5.96 ms) | 376 / 2.09M | **Confirmed** |
| └ No Bloom + no SMAA (TM/Grade/Vig/Grain only) | *(new)* | **−2.75 ms** (10.24 → 7.49 ms) | 380 / 2.09M | **Bloom + SMAA = ~2.75 ms** |
| └ No SMAA + Grain (`pass2` off) | *(new)* | **−1.28 ms** (9.08 → 7.80 ms) | 393 / 2.09M | ~1.3 ms for pass 2 |
| └ No Bloom (mipmapBlur skipped) | *(new)* | **−1.27 ms** (9.08 → 7.81 ms) | 380 / 2.09M | ~1.3 ms for bloom |
| └ SMAA `MEDIUM` (was `HIGH`) | *(new)* | **−0.68 ms** (10.24 → 9.56 ms) | 396 / 2.09M | Easy post-FX win |
| Resolution ×1.5 (`3840×2160`) | +5.50 ms | **+4.74 to +5.01 ms** (13.8–15.3 ms) | 396 / 2.09M | **Confirmed** |
| Resolution ×0.75 (`1920×1080`) | −2.00 ms | **−1.87 ms** (9.08 → 7.22 ms) | 396 / 2.09M | **Confirmed** |
| Resolution `2560×1216` (owner window) | *(new)* | **−0.79 ms** (9.08 → 8.29 ms) | 396 / 2.09M | −15.6% pixels |
| **No moon shadow** | −2.00 ms | **−3.87 ms** (9.72 → 5.85 ms) | 232 / 1.43M | **Under-estimated** (nearly 2× larger) |
| **No flashlight shadow** | −1.50 ms | **−2.36 ms** (10.22 → 7.85 ms) | 346 / 1.82M | **Under-estimated** (+57% larger) |
| No shadows at all | *(new)* | **−5.13 ms** (9.08 → 3.96 ms) | 182 / 1.15M | **>50% of frame time** |
| Moon shadow `1024` (was `2048`) | *(new)* | **−0.15 ms** (10.41 → 10.26 ms) | 396 / 2.09M | **Refutes** shadow-res hypothesis |
| Flashlight shadow `512` (was `1024`) | *(new)* | **−0.04 ms** (10.41 → 10.37 ms) | 396 / 2.09M | Shadow cost is **PCF + foliage**, not res |
| **`foliageDepth` `BasicDepthPacking`** (was RGBA) | *(new)* | **−0.94 ms** (10.11 → 9.18 ms) | 396 / 2.09M | **Free win (zero visual change)** |
| Foliage `castShadow = false` (main stays) | *(new)* | **−1.17 ms** (10.49 → 9.32 ms) | 338 / 1.61M | 80% of foliage shadow cost was RGBA pack |
| No tree foliage | −1.40 ms | **−1.74 ms** (10.42 → 8.68 ms) | 306 / 1.38M | **Confirmed** |
| **No trunks** | −0.55 ms | **−3.27 ms** (10.48 → 7.21 ms) | 297 / 1.69M | **Severely under-estimated** (PBR + no LOD) |
| No terrain | *(new)* | **−1.14 ms** (10.14 → 8.99 ms) | 387 / 2.02M | 10–14 tex taps + PBR |
| No grass (`80k` blades, 560k tris) | −0.85 ms | **−0.42 ms** (10.47 → 10.05 ms) | 395 / 1.53M | **Over-estimated** (Lambert is cheap) |
| No rocks, logs, stumps | −0.40 ms | **−0.06 ms** (10.28 → 10.22 ms) | 279 / 1.94M | Negligible at spawn clearing |
| No ferns | ~0 ms | **+0.27 ms** (noise, ~0 ms) | 388 / 2.09M | **Confirmed** (~0 ms) |
| No ground mist | *(new)* | **−0.15 ms** (10.28 → 10.13 ms) | 394 / 2.09M | Small at spawn |
| ViewModel `renderOrder = -10` / Sky `renderOrder = +1` | *(new)* | **−0.04 ms / +0.57 ms** | 396 / 2.09M | Apple TBDR HSR already culls occluded pixels |
| 24 zombies in view added | +1.50 ms | **+1.17 to +1.79 ms** (10.9–11.1 ms) | 573–616 / 3.40–3.58M | **Confirmed** (`zombies` JS = 0.74 ms) |
| 36 zombies in view added | *(new)* | **+2.64 to +2.81 ms** (11.7–12.7 ms) | 701–736 / 4.29–4.34M | `zombies` JS = 1.09 ms; **+137 bone textures** |

**Key takeaway from the table:** Notice why `No moon shadow` (`−3.87 ms`) + `No flashlight shadow` (`−2.36 ms`) are huge while shrinking their shadow maps to `1024²`/`512²` saves only `−0.15 ms`/`−0.04 ms`. In Three.js `0.187`, `PCFShadowMap` executes **5 Vogel-disk × 4-tap hardware PCF = 20 shadow lookups per pixel per shadow light** (`shadowmap_pars_fragment.glsl.js:171-185`) plus full GGX `RE_Direct` across all **10 direct lights** (`5 Point + 4 Spot + 1 Dir`) unconditionally even when 6+ pooled lights have `intensity === 0` (`lights_fragment_begin.glsl.js:89-151`). Tree trunks (`barkMat`, `MeshStandardMaterial`) hit this full 10-light PBR + 40-tap PCF path, cast shadows, and **never switch to their built trunk LOD** (`scatter.js:139` omits `lod: lod.trunk`).

---

## 2. Unmeasured Scenarios & Traversal Hitch Audit

All measured at `2560×1440`, DPR `1.0`, `high` preset, uncapped, with live game systems running:

| Scenario | Mean rAF (FPS) | p50 / p99 / max | Draw calls | Triangles | Active shadow lights | Notes |
|---|---:|---:|---:|---:|---|---|
| Spawn (0 zombies) | 9.93 ms (100.7) | — | 404 | 2.15M | Moon `2048²`, Flash `1024²` | `texs: 144`, `progs: 57` |
| **Generator Camp — DARK** (`?camp=generator`) | 8.95 ms (111.7) | 9.6 / 15.0 / 15.0 | 480 | 2.04M | Moon, Flash | `campPool_main.autoUpdate = false` |
| **Generator Camp — LIT** (generator ON) | **11.12 ms (89.9)** | 11.0 / 15.6 / 15.6 | **593** | **2.39M** | Moon, Flash, **`campPool_main` `1024²` (Layer 0!)** | **+2.17 ms, +113 calls, +356k tris** |
| └ Generator LIT + `CAMP_SHADOW_LAYER = 6` fix | 11.00 ms (90.9) | **10.7** / 29.1* | **488** | **2.02M** | Moon, Flash, `campPool_main` (Layer 6) | **−105 calls, −371k tris**; rest is 4 lights + 14 cones |
| **Military Camp — Entrance** (`?camp=military`) | 10.33 ms (96.8) | 9.9 / 15.4 / 15.4 | 567 | 2.29M | Moon, Flash, `campPool_main` (Layer 0!) | Flickering work light shadow active |
| **Military Camp — Mounted HMG (idle)** | 8.85 ms (113.0) | 8.7 / 15.4 / 15.4 | 523 | 2.07M | Moon, Flash, `campPool_main` | Cleared killing field has fewer trees |
| **Military Camp — Mounted HMG + 36-Zombie Flood** | **10.90 ms (91.7)** | 10.7 / 16.8 / **30.1** | **929** | **4.61M** | Moon, Flash, `campPool_main` | **`texs: 278` (+121 bone textures)** |
| └ Military 36-Zombie Flood + continuous firing | 10.18 ms (98.2) | 10.3 / 14.5 / 14.5 | 929 | 4.61M | Moon, Flash, `campPool_main` | Firing adds negligible GPU cost |
| **Boss Fight** (`?skip=boss`, Survivor Camp) | **11.59 ms (86.3)** | **11.7** / 17.0 / **26.4** | **688** | **2.58M** | Moon, Flash, **Campfire `6×512²` cube (Layer 5)** | **Heaviest steady-state scene** |
| └ Boss Fight, `campfireLight.castShadow = false` | 12.59 ms* | **10.9** / 289.6* | 617 | 2.45M | Moon, Flash | **−0.8 ms p50, −71 calls**, **289.6 ms recompile stall** |

*\*Toggling `castShadow` at runtime recompiled all scene materials (`NUM_POINT_LIGHT_SHADOWS` 1→0), demonstrating a `289.6 ms` synchronous stall.*

### CPU scaling under 36-zombie flood (`src/main.js` live systems)
- **0 zombies:** total game JS `0.59 ms` (`player 0.16`, `zombies 0.13`, `weapons 0.12`, `world 0.06`, `voices 0.05`).
- **24 zombies:** total game JS `1.22 ms` (`zombies 0.74 ms`).
- **36 zombies:** total game JS **`1.59 ms`** (`zombies 1.09 ms`, `player 0.17 ms`, `weapons 0.15 ms`, `world 0.08 ms`). Even at peak flood, JS game logic is **not** the bottleneck — GPU draw submission (`929 calls`, `4.61M tris`, `137` per-`SkinnedMesh` `FloatType` bone textures uploaded via `texSubImage2D` every frame) dominates.

### Walking Between Camps — Hitch Audit (480-frame continuous traversal: Spawn → Camp 1 → Generator → Military)
Logged every frame with `dt > 18 ms`, shader compile (`dProgs`), texture/geometry upload, or major GC (`dHeapMB < −3 MB`). **45 hitch/upload events found:**

| Frame & Location | Frame time | Cause (observed counters) | Root source in codebase |
|---|---:|---|---|
| **f=1–2** (`spawn → camp1`) | **482.5 ms** | `progs 57→68 (+11)`, `tex +48`, `geom +57` | `src/weapons/index.js:137-151, 201`: background weapon GLB `warmUp()` runs `600 ms` after boot, uploading 48 textures synchronously + triggering Metal PSO compile |
| **f=35–36** (`x=25, z=-24`) | **184.0 ms** | `progs 68→74 (+6)`, `tex +9`, `geom +15` | Next background weapon / boss GLB `compileAsync` finishing on GPU thread (`src/enemies/index.js:390-400, 759`) |
| **f=59–60** (`x=43, z=-40`) | **148.8 ms** | `progs 74→75 (+1)` | First-draw shader compile approaching Camp 1 (`camp.glb` / fire FX materials) |
| **f=63–64** (`45 m` from Camp 1) | **20.7 ms** | `progs 75→77 (+2)`, `calls 554→637 (+83)` | `src/world/fire.js:291-292`: `campfireLight.shadow.autoUpdate` flips `true` at `< 45 m` (6-face cube shadow) |
| **f=125–126** (`camp1 → gen`) | **271.1 ms** | `progs 77→81 (+4)`, `tex +4`, `geom +8` | Remaining background weapon GLB compile / PSO link |
| **f=160–161** (`135→120 m` to Gen) | 12.6 ms (then 6× **25–27 ms**) | `calls 402→493 (+91)`, `tex +1` | `src/world/campSites.js:55-56`: `generatorCamp.group.visible` flips `true` at `128 m` |
| **f=239–240** (`113 m` to Gen) | **218.0 ms** | `progs 81→82 (+1)` | First-draw compile of Generator Camp unique shaders (instanced `coneMaterial` / `exhaustPuffs`) + `campLightPool` handoff at `110 m` (`campKit.js:335`) |
| **f=82, f=148, f=326** | 2–12 ms | `dHeapMB: −23.6, −21.0, −30.1 MB` | Major V8 GC sweeps (~170 KB/frame steady allocation churn from `generatorCamp.js:528-553`, `rigged.js:256`, `hud.js`, `perfMonitor.js:90`) — low pause impact today, but contributes to jitter |

**Additional hidden hitch found in code:** `src/enemies/assets.js:149-172` (`hipsAt`) synchronously calls `SkeletonUtils.clone(template.scene)` + `new THREE.AnimationMixer` (65-bone throwaway clone) the first time any crawler dies or rises for a given `(template, clip, t)` key.

---

## 3. Chrome, WebGL, ANGLE/Metal & WebGPU Specifics

### `chrome://gpu` & WebGL2 context state on this Mac Studio
- **Backend:** `ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Max)`, WebGL 2.0 (GLES 3.0 Chromium), `skia_graphite: enabled_on`, `gpu_compositing: enabled`, `multiple_raster_threads: enabled_on`, `direct_rendering_display_compositor: disabled_off_ok`, `webgpu: enabled` (Apple `metal-3`, `timestamp-query`, `shader-f16`, `rg11b10ufloat-renderable`).
- **Current context attributes (`src/main.js:21`):** `{ alpha: true, antialias: false, depth: true, stencil: false, powerPreference: 'high-performance', premultipliedAlpha: true, preserveDrawingBuffer: false, desynchronized: false }`.
  - **`alpha: true` and `depth: true` are wasted on the default canvas:** `EffectComposer` renders the entire 3D scene into its own offscreen `WebGLRenderTarget` and only blits a depth-disabled fullscreen triangle to the default backbuffer. Keeping `depth: true` allocates a dead 32-bit depth buffer (`14.7 MB` at `2560×1440`, `33 MB` at `3840×2160`). Keeping `alpha: true` prevents opaque `CALayer` optimization unless paired with removing translucent/blur overlays.
  - **`desynchronized: true` is ignored on macOS:** Tested via context override — Chrome returned `desynchronized: false` (macOS CoreAnimation/WindowServer is always composited via `IOSurface`). Don't rely on it.

### ANGLE/Metal on Apple Silicon (TBDR) behavior
- **Hardware HSR (Hidden Surface Removal):** Apple Silicon's tile-based GPU resolves opaque visibility in hardware before running fragment shaders. That is why moving `sky` (`renderOrder = -1000` → `+1`) or `viewmodel` (`renderOrder = 10` → `-10`) yielded **0 ms** on M4 Max (`−0.04 ms` / `+0.57 ms` paired) — though fixing `sky.renderOrder = 1` and `viewmodel.renderOrder = -10` still helps non-TBDR discrete GPUs (Windows/NVIDIA/AMD).
- **Render-pass switching (`MTLRenderCommandEncoder`) overhead:** On TBDR, every FBO switch flushes on-chip tile memory to unified RAM and reloads it next pass. `EffectComposer` currently executes **~18+ render passes/frame** (shadow maps + main HDR `HalfFloat` pass + Bloom's 12–14 mipmap downsample/upsample passes + `EffectPass 1` + SMAA's 3 full-res passes). Reducing full-resolution passes (e.g., `SMAA MEDIUM`, capping Bloom `levels` to `5`) directly cuts unified-memory bandwidth.
- **Synchronous Metal PSO compiles:** Even with `KHR_parallel_shader_compile` (`compileAsync`), ANGLE Metal pipeline state object (PSO) creation stalls Chrome's GPU process for `150–480 ms` when new material/light permutations first render. Every camp and weapon material must be compiled during initial loading, never mid-walk.

### Half-Float Render Targets & MSAA vs SMAA (Measured)

| `EffectComposer` config (`2560×1440` DPR 1 unless noted) | Mean rAF | p50 | p99 | FPS | Delta vs Current |
|---|---:|---:|---:|---:|---:|
| **Current:** `HalfFloat` + MSAA 0 + Bloom + **SMAA HIGH** + Grain | 10.24 ms | 10.1 ms | 16.1 ms | 97.6 | — |
| `HalfFloat` + MSAA 0 + Bloom + **SMAA MEDIUM** + Grain | **9.56 ms** | 9.9 ms | **13.9 ms** | **104.6** | **−0.68 ms** |
| `HalfFloat` + MSAA 0 + Bloom + **SMAA LOW** + Grain | 9.55 ms | 10.1 ms | 15.9 ms | 104.7 | −0.69 ms |
| `HalfFloat` + **MSAA 4×** + Bloom + Grain (**no SMAA**, 1 EffectPass) | 10.32 ms | 10.7 ms | 27.8 ms | 96.9 | **+0.08 ms (worse p99)** |
| `HalfFloat` + **MSAA 2×** + Bloom + Grain (no SMAA) | 10.12 ms | 10.5 ms | 15.4 ms | 98.8 | −0.12 ms |
| `UnsignedByte` + MSAA 4× + Bloom + Grain *(no HDR, bw check)* | 9.71 ms | 9.9 ms | 15.5 ms | 103.0 | −0.53 ms |
| `HalfFloat` + MSAA 0 + TM/Grade/Vig/Grain only *(no Bloom/SMAA)* | 7.49 ms | 8.4 ms | 12.2 ms | 133.6 | −2.75 ms |
| **4K (`3840×2160` DPR 1.5) Current:** `HalfFloat` + Bloom + SMAA HIGH | **15.25 ms** | 14.3 ms | 33.9 ms | 65.6 | — |
| **4K (`3840×2160` DPR 1.5):** `HalfFloat` + **MSAA 4×** + Bloom + Grain | **16.72 ms** | 16.6 ms | 34.3 ms | 59.8 | **+1.47 ms (SLOWER)** |

- **MSAA vs SMAA verdict:** Do **NOT** switch `EffectComposer` to WebGL2 `multisampling: 4` hoping for "free Apple TBDR MSAA". Unlike native Metal `memoryless` MSAA, WebGL2 `renderbufferStorageMultisample(RGBA16F, 4)` + explicit `gl.blitFramebuffer` resolve increases tile memory pressure to 256 bits/pixel and runs 4× coverage on alpha-tested foliage — matching SMAA HIGH at 1440p and running **1.47 ms SLOWER at 4K**. Instead, drop SMAA from `HIGH` to **`MEDIUM`** (`−0.68 ms`, nearly indistinguishable at 1440p) or disable SMAA at DPR ≥ 1.5.
- **`HalfFloatType` verdict:** Costs `~0.61 ms` at 1440p (`29.5 MB` per full-res buffer; `66.4 MB` at 4K), but is **mandatory** for HDR Bloom (`luminanceThreshold: 0.85`, fire/muzzle/flood lenses at `4.2–9.0`) and AgX tone mapping. Keep `HalfFloatType` for `RenderPass` → `EffectPass 1`, and if you keep `EffectPass 2` (SMAA + Grain), its input is already tone-mapped `[0,1]` LDR so `outputBuffer` after ToneMapping doesn't need 16-bit float precision (a known `postprocessing` limitation since `EffectComposer` shares one `frameBufferType` for `inputBuffer`/`outputBuffer`).

### Chrome Compositor, DOM Overlays & Many-Tabs Behaviour
- **Chrome DevTools Trace (`2560×1216`, VSync-ON, 181 frames):**
  - `SkiaOutputSurfaceImplOnGpu::FinishPaintRenderPass`: **363 calls in 181 frames = 2.00 Skia render passes/frame** because `.wpn { backdrop-filter: blur(3px) }` (`src/ui/style.css:129`) forces Skia Graphite to allocate an extra offscreen render pass and sample/blur the WebGL IOSurface behind the weapon panel every single frame. (`.hud-vignette--low` also sets `mix-blend-mode: multiply` at `style.css:17`.)
  - `RasterDecoderImpl::DoEndRasterCHROMIUM::Flush`: **50 calls in 3 s, spikes up to `9.63 ms` on the GPU thread** — driven by `perfMonitor.js:84,134-146` rewriting `body.innerHTML` and redrawing a `232×34` 2D `<canvas>` every `250 ms`!
  - `src/ui/weaponHud.js:66` (`void root.offsetWidth` on **every gunshot**) and `src/ui/bossBar.js:104` (`void root.offsetWidth` on **every boss bullet hit**) trigger forced synchronous layout during combat.
- **Many open tabs in Chrome:**
  - *Hidden background tabs* are aggressively throttled by Chrome (`rAF` paused, timers ≥ 1 s): in our test, 10 active background canvas tabs did **not** reduce foreground uncapped FPS (`10.31 ms` solo → `9.69 ms` with 10 background tabs).
  - *However*, Chrome shares **one single GPU process and Metal command queue** across all tabs and windows. On the owner's dual-monitor setup, any **visible** tab on the second monitor (video, Slack, dashboards, DevTools), background tab media/WebRTC, or **memory pressure** across dozens of tabs (triggering V8/IOSurface eviction and Skia cache flushes) injects **`3–10 ms` GPU-process serialization stalls** (`CommandBufferStub::OnAsyncFlush` hit `9.86 ms` max in our trace) directly into the game's frame budget.
- **Memory pressure:** `241` textures at 5 zombies (`281` at 36 zombies — **+137 `FloatType` bone `DataTexture`s** because every `SkinnedMesh` gets its own bone texture in Three.js), `82` shader programs, `187–253 MB` JS heap with `20–30 MB` GC sawtooths every ~150 frames.

### Is `WebGPURenderer` a Realistic Win or a Rewrite Trap?
**Definite rewrite trap.**
- `postprocessing` `6.39.6` is **WebGL2-only** and cannot run on `WebGPURenderer` (requires migrating the entire chain to Three's TSL `PostProcessing`).
- The codebase has **20 custom GLSL shaders/patches**: 1 global `ShaderChunk` height-fog patch (`fog.js`), 7 `onBeforeCompile` patches (`terrain.js`, `trees.js` ×2, `props.js` ×2, `grass.js`, `viewmodel/common.js`), 10 `ShaderMaterial`s (`sky.js`, `atmosphere.js` ×2, `fire.js` ×3, `glow.js`, `campKit.js` ×2, `weapons/effects.js`), and 2 postprocessing `Effect`s (`postfx.js`). Every one must be rewritten in TSL.
- Most importantly, **CPU draw submission is only `1.69 ms`** (`400–500` draws). `WebGPURenderer` still runs the exact same M4 Max Metal fragment/shadow/bandwidth workload and would deliver **~0–5% steady-state FPS gain** for weeks of high-risk rewrite work.

---

## 4. Deep Dive: Owner's Real Session (2026-12-12) & Uneven Frame Pacing

**Observed real session:** `75 FPS avg (13.4 ms)`, `1% low 36 fps`, `worst 28 ms`, `CPU 2.07 ms` (`render submit 1.69 ms`), `500 calls`, `2.40M tris`, `2560×1216 @ 1.00×`, `241 textures`, `190 geometries`, `82 shaders`, `187 MB heap`, `5 zombies`, `high` preset. Frame graph showed **mostly tall orange bars (`> 20 ms`) with short green bars between them**.

### Q1: What produces the alternating short/long frames?
**Exact hardware proof:** `system_profiler SPDisplaysDataType` on this Mac Studio reports dual **Acer XV271U M3 monitors running at `2560×1440 @ 144.00 Hz` (`1.00×` non-Retina scaling)** — matching the owner's `2560×1216 @ 1.00×` Chrome viewport (1440 minus menu bar/browser chrome).

At **144.00 Hz**, 1 VSync interval = **`6.944 ms`**:
- **1 refresh = `6.94 ms`** → **short green bar** (`≤ 20 ms` in the prior `perfMonitor.js` threshold)
- **2 refreshes = `13.89 ms`** (72.0 FPS) → green bar
- **3 refreshes = `20.83 ms`** (48.0 FPS) → **tall orange bar (`> 20 ms`)**
- **4 refreshes = `27.78 ms`** (**36.0 FPS**) → **exact match for `worst 28 ms` and `1% low 36 fps`!**

**Why frames alternate `6.94 ms` (1 refresh) and `20.83 ms` (3 refreshes) instead of steady `13.89 ms` (2 refreshes):**
1. **Not periodic game code (ruled out by source inspection):**
   - Zombie `AnimationMixer` throttling (`src/enemies/zombie.js:1256-1257`, `enemies/index.js:656`) only throttles `> 40 m` or offscreen, is **staggered** across frames via `(frame + this.id) % every`, and 5 zombies cost `< 0.25 ms` CPU total.
   - Lantern light sharing (`trailProps.js:400-420`), grass (`grass.js:142`), and moon/flashlight shadows run **every frame**, never every 2nd frame.
   - `perfMonitor.js:84` repaints every `250 ms` (~every 18 frames), not every 2nd frame (though its `9.6 ms` Skia raster flush pushes occasional frames to the 4-refresh `27.8 ms` worst case).
2. **True mechanism — Chrome's 2-deep `BeginMainFrame` / swapchain pipeline colliding with 144 Hz VSync when GPU time is `10–13.5 ms`:**
   - Frame `N` starts at `t = 0 ms`, submits `1.7 ms` CPU, and queues `~12 ms` of GPU+compositor work on Metal (`0 → 12 ms`).
   - At `t = 6.94 ms` (next 144 Hz VSync), Chrome's WebGL swapchain allows a **2nd frame in flight**, so `BeginMainFrame` fires immediately (**`rAF` delta = `6.94 ms`, green bar**). Frame `N+1` queues behind Frame `N` on Metal (`12 → 24 ms`).
   - Now the GPU queue / Viz `CompositorFrame` ack window is **full**. Chrome skips `t = 13.89 ms` AND `t = 20.83 ms` waiting for Metal/Viz to drain Frame `N+1`.
   - At `t = 27.78 ms`, Frame `N+2` finally fires (**`rAF` delta = `20.83 ms`, tall orange bar `> 20 ms`!**), emptying the queue so Frame `N+3` fires `6.94 ms` later again.
   - Resulting average: `(6.94 + 20.83) / 2 = 13.89 ms` (**~72–75 FPS** with occasional `13.89 ms` frames), with GPU-thread interference (`perfMonitor` 250 ms Skia flush, `.wpn` `backdrop-filter`, or another visible Chrome tab) occasionally pushing a frame to `4 × 6.94 = 27.78 ms` (**`28 ms` worst, `36 fps` 1% low**).

### Q2: How to get rock-solid even pacing
1. **First, cut GPU time by `2–4 ms` (Section 5)** so even the heaviest scene (`Boss` / `Generator LIT` / `36-zombie flood`) stays comfortably **below `11.0 ms`** (giving `~3 ms` safety margin under `13.89 ms` = 2× 144 Hz).
2. **Add an optional VSync-divisor frame pacer (`72 FPS` on 144 Hz / `60 FPS` on 120 Hz)** in `src/main.js:62`: instead of firing every `6.94 ms` VSync and overflowing Chrome's 2-frame swapchain, skip every other `rAF` callback when estimated refresh rate ≥ 100 Hz and average GPU frame time exceeds `0.85 × refreshInterval` (`> 5.9 ms` at 144 Hz). Skipping alternate `rAF`s keeps swapchain occupancy at **1** instead of oscillating `1 ↔ 2 → stall`, turning `6.94 / 20.83 / 6.94 / 20.83 ms` into **flat `13.89 / 13.89 / 13.89 ms` (`72 FPS`, 1% low `72 FPS`, 0 orange bars)** AND cutting input latency by 1 queued frame!
3. **Add gentle dynamic resolution scaling (DRS)** as a toggle (e.g., `0.75×–1.0×` pixel ratio on `EffectComposer.setSize` + `renderer.setPixelRatio`, stepping only after 30 consecutive missed frames with hysteresis) so heavy moments (`Boss`, `Generator LIT`, retina DPR `1.5×`) never cross the `13.89 ms` cliff.
4. **Eliminate Chrome compositor interference:** remove `backdrop-filter: blur(3px)` on `.wpn`, switch `WebGLRenderer` to `{ alpha: false, depth: false }`, and keep `perfMonitor` in `compact` or `off` during real play (or replace its `innerHTML` rebuild with `textContent` updates).

### Q3: How to prove GPU vs Browser on this exact Mac in Chrome
1. **Quick 10-second proof in DevTools Console (live in the real Chrome window):**
   Run `game.renderer.setPixelRatio(0.5); game.postfx.setSize(innerWidth, innerHeight);` — if average FPS jumps from `75` straight to `144 FPS` (`6.94 ms`, flat green bars), the `~11 ms` was **GPU pixel/fill work** (not browser overhead). If it stays stuck at `75 FPS` with alternating bars, it is **browser/compositor/VSync**.
2. **Definitive Chrome Performance Panel / Perfetto Trace (`chrome://tracing` or DevTools → Performance):**
   - Record 5 s with **GPU** track enabled (or `chrome://tracing` categories: `devtools.timeline`, `gpu`, `viz`, `cc`, `blink.user_timing`, `latencyInfo`).
   - Compare **Main thread** (`FireAnimationFrame` = `~2 ms`) vs **GPU Process (`CrGpuMain` / `CommandBufferStub::OnAsyncFlush` / `SkiaOutputSurfaceImplOnGpu::SwapBuffers`)** vs **Viz (`DirectRenderer::DrawFrame`)**:
     - Long `CommandBufferStub` / Metal execution bars overlapping `BeginMainFrame` = **WebGL GPU bound**.
     - Extra `SkiaOutputSurfaceImplOnGpu::FinishPaintRenderPass` (>1/frame) or `RasterDecoderImpl::DoEndRasterCHROMIUM::Flush` (`5–10 ms`) = **Chrome DOM/CSS compositor (`backdrop-filter` / `perfMonitor`)**.
     - Gaps where GPU is idle while `BeginMainFrame` waits for `SwapBuffers` ack = **VSync / swapchain backpressure**.
3. **Caveat on `EXT_disjoint_timer_query_webgl2` (`perfMonitor.js`):** As proven in Section 1, do **not** trust raw `gpuMs` in `perfMonitor.js` at face value on ANGLE Metal — it reads `16–25 ms` even when real GPU throughput is `9–10 ms`. Always cross-check with the `0.5×` resolution test or Chrome's GPU trace track.

---

## 5. Ranked List of Optimisations

### Part A — No Visible Change (Pure Engineering Wins)

| Rank | Change (Exact File & Lines) | Expected Saving | Visual Cost | Effort | Risk |
|---:|---|---:|---|---|---|
| **A1** | **Drop `RGBADepthPacking` on foliage shadow depth material** (`src/world/trees.js:241-243`): remove `depthPacking: THREE.RGBADepthPacking` (use default `BasicDepthPacking`). Three.js `0.187` `PCFShadowMap` reads the hardware `DepthTexture`, never the color attachment. | **−0.94 ms** (measured paired) | **None** | 1 line | Very low |
| **A2** | **Fix `CAMP_SHADOW_LAYER = 6` bug on `campPool_main`** (`src/world/campKit.js:279-288`): add `l.shadow.camera.layers.set(CAMP_SHADOW_LAYER);` and enable `CAMP_SHADOW_LAYER` on active zombie meshes (`src/enemies/assets.js:55`) + `hmgCradle`/`hmgBody` (`militaryCamp.js:166,194`). Stops camp floodlight from shadow-rendering 105 forest chunks (371k tris) every frame. | **−0.3 to −0.5 ms** at Camps 2 & 3 (**−105 calls, −371k tris**) | **None** (camp + zombies keep exact shadows) | Trivial (10 lines) | Low (verify zombies cast shadow in camp) |
| **A3** | **Eliminate `150–483 ms` traversal & startup hitches** (`src/weapons/index.js:137-152,201`, `src/world/campSites.js:55-56`, `src/enemies/assets.js:149-172`): (1) Run weapon + boss `initTexture`/`compileAsync` during the `"Click to play"` overlay (before gameplay) staggered 1 weapon/frame; (2) temporarily set `b.group.visible = true` and `renderer.compile(b.group, camera, scene)` once at boot for Generator & Military camps before hiding; (3) precompute `hipsAt` cache for death/rise clips at boot. | Eliminates **149–483 ms freezes** | **None** | Medium | Low |
| **A4** | **WebGL context flags & remove CSS compositor triggers** (`src/main.js:21`, `src/ui/style.css:17,129`): pass `{ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' }` (saves 15–33 MB dead depth buffer); replace `backdrop-filter: blur(3px)` on `.wpn` with slightly darker translucent fill (`rgba(8,10,12,.76)`) and remove `mix-blend-mode: multiply` on `.hud-vignette--low` (eliminates 2nd Skia RenderPass every frame). | **−0.3 to −0.6 ms** compositor/present + **−15–33 MB VRAM** | **None / imperceptible** | Trivial (5 lines) | Low (verify `.wpn` legibility) |
| **A5** | **Fix forced synchronous reflows on every shot & boss hit** (`src/ui/weaponHud.js:66`, `src/ui/bossBar.js:104`): replace `classList.remove` + `void root.offsetWidth` + `classList.add` with Web Animations API `root.animate([{ transform: 'translateY(2px)' }, { transform: 'none' }], { duration: 120, easing: 'ease-out' })`. | Eliminates **14 reflows/sec** in combat (smoother 1% lows) | **None** | Trivial | Very low |
| **A6** | **Stop per-frame GPU buffer uploads & GC churn in `generatorCamp.js` and `trailProps.js`** (`src/world/campSites.js:56-57`, `src/world/generatorCamp.js:482,524-561`, `src/world/trailProps.js:414-419`, `src/weapons/viewmodel/rigged.js:256`, `src/ui/hud.js:189-223`): skip `b.update()` when `!b.group.visible` (keep only dome/pool); move generator lamp flicker to shader `uTime` or quantize to 15 Hz instead of uploading 5 GPU buffers every frame; only set `statusCol.needsUpdate = true` when color changes; only upload `lantern` `glassMesh.instanceColor` for lanterns within 60 m (or drive flicker in shader); hoist `used = new Set()` in `rigged.js`; dirty-check `hud.js` DOM style writes. | **−0.15 to −0.3 ms** CPU/GPU + cuts `30 MB` GC sawtooth | **None** | Low–Medium | Very low |
| **A7** | **Skip `RE_Direct` PBR BRDF for zero-intensity / out-of-range pooled lights** (`src/world/fog.js` / custom shader chunk patch on `THREE.ShaderChunk.lights_fragment_begin`): wrap `RE_Direct(...)` inside `if (directLight.visible) { ... }` for the `NUM_POINT_LIGHTS` (5) and `NUM_SPOT_LIGHTS` (4) loops. Currently all 9 direct PBR Cook-Torrance GGX loops run on every pixel even when 6–7 lights are `0.0`! Also hoist `fA = density * exp(-fk * (cameraPosition.y - base))` in `src/world/fog.js:51` to a per-frame uniform instead of calling `exp()` per pixel. | **−0.5 to −1.2 ms** (especially on `MeshStandardMaterial` terrain & trunks) | **None** (exact math) | Low | Low (test all materials) |
| **A8** | **Early-out dead grass blades & 3-tap heightfield** (`src/world/grass.js:105-126`, `src/world/shaderlib.js:47-53`): in grass vertex shader, if `gH < 0.002` output degenerate `gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return;` *before* `terrainHeight()` and `windGust()`. In `TERRAIN_HEIGHT_GLSL`, only fetch `h00` OR `h11` based on `f.x + f.y <= 1.0` (saves 1 `texelFetch` × 720k verts = 720k fetches/frame). | **−0.15 to −0.3 ms** | **None** | Low | Very low |
| **A9** | **Branch-gate terrain texture blends** (`src/world/terrain.js:225-240`): gate `uvA2` (3× 2K taps) behind `if (tgSel > 0.005)`, `uvA1` behind `if (tgSel < 0.995)`, and Layer B (3× 1K taps) behind `if (tgS.r > 0.05)` using `textureGrad` with precomputed `dFdx`/`dFdy`. Cuts 10–14 taps down to 4–7 over ~60% of the ground. | **−0.3 to −0.5 ms** | **None** | Low | Low |
| **A10** | **Wire up the already-built tree trunk LOD** (`src/world/scatter.js:139`): `trees.js` already constructs `lod.trunk` (6-sided tube, 0 dead pine stubs), but `scatter.js:139` never passes `lod: lod?.trunk` to `parts[0]`! Passing it immediately simplifies all trunks beyond `55 m` (`treeLodDistance`). | **−0.2 to −0.4 ms** | **None** (distant fogged trunks) | 1 line | Very low |

### Part B — Visual / Architectural Trade-offs (Ranked by FPS Gain per Visual Cost)

| Rank | Change (Exact File & Lines) | Expected Saving | Visual Cost | Effort | Risk |
|---:|---|---:|---|---|---|
| **B1** | **VSync-divisor frame pacer (`72 FPS` on 144 Hz / `60 FPS` on 120 Hz)** (`src/main.js:62`): detect refresh ≥ 100 Hz; when frame time > `0.85 × refreshInterval`, pace to `refresh / 2` (`13.89 ms` on 144 Hz) instead of overflowing Chrome's 2-frame swapchain. | **Eliminates alternating 7/21 ms stutter** (`1% low 36 → 72 fps`, lower latency) | **None** (looks *far* smoother than uneven 75 FPS) | Low (~25 lines) | Low |
| **B2** | **Switch `SMAAEffect` from `SMAAPreset.HIGH` to `MEDIUM` (and disable on DPR ≥ 1.5)** (`src/core/postfx.js:86`): measured directly in Section 3. | **−0.68 ms** (1440p) / **−1.3 ms** (if off at 4K) | **Subtle** (virtually invisible with grain + dark fog) | 1 line | Very low |
| **B3** | **Switch `barkMat` from `MeshStandardMaterial` to `MeshLambertMaterial` (or use `Lambert` for trunks > 25 m / LOD)** (`src/world/trees.js:223-227`): trunks are matte dark rough bark (`roughness: 1, metalness: 0`), yet `No trunks` saved **`3.27 ms`** because they run full 10-light GGX PBR! Removing specular Cook-Torrance on rough bark keeps diffuse + normal/AO look nearly identical. | **−1.0 to −1.8 ms** | **Subtle** (bark is `roughness: 1`, matte) | Low | Low (tune ambient/diffuse gain slightly) |
| **B4** | **Cap `high` preset `maxPixelRatio` at `1.25` (or add dynamic resolution scaling `0.75×–1.0×`)** (`src/world/settings.js:64`, `src/main.js:79-85`): scaling `1.5× → 1.0×` saved `4.74–5.01 ms`; `1.0× → 0.75×` saved `1.87 ms`. On Retina laptops/Macs, `1.5×` is 2.25× the pixels. | **−2.0 to −5.0 ms** on Retina (`−1.87 ms` at 0.75× on 1440p) | **Subtle** (at 1.25×) / **Visible** (at 0.75×) | Low (preset) / Med (DRS) | Low |
| **B5** | **Throttle campfire cube shadow updates (`6×512²`) to 15–20 Hz (or static + flicker intensity only)** (`src/world/fire.js:287-293`): currently jitters `light.position` by `±5 cm` every frame, forcing a 6-face cube shadow re-render every frame at `< 45 m` (making Boss Fight the slowest scene at `11.59 ms`). Keeping `light.position` fixed (or updating cube shadow every 4th frame) saves ~71 draw calls on 3 of 4 frames. | **−0.6 to −0.8 ms** in Camp 1 / Boss Fight | **Subtle** (intensity flicker stays 60–144 Hz; 5 cm shadow wiggle barely visible) | Low (6 lines) | Very low |
| **B6** | **Disable `castShadow` on distant foliage LOD chunks (`state === 2`, > 55 m) or saplings** (`src/world/scatter.js:143,186`, `src/world/chunks.js:83`): keep full-detail nearby foliage shadows (with `BasicDepthPacking`), skip shadow casting on LOD foliage / small saplings. | **−0.3 to −0.5 ms** (on top of A1) | **Subtle** | Low | Very low |
| **B7** | **Reduce Bloom mipmap levels (`levels: 5`) + lower luminance pass resolution** (`src/core/postfx.js:80-82`): cuts 4–6 fullscreen/half-res `MTLRenderCommandEncoder` passes per frame. | **−0.2 to −0.5 ms** (bigger at 4K) | **Subtle** (slightly tighter bloom halo; tune `radius`) | 1 line | Low |
| **B8** | **Optional "Performance Shadows" mode: disable flashlight shadows or lower `shadowDist` on zombies from `45 m` to `25 m`** (`src/enemies/config.js:266`, `src/player/flashlight.js:20`): disabling flashlight shadow alone saved **`−2.36 ms`**, and capping zombie shadows to `25 m` cuts shadow draw calls during the 36-zombie Military Flood by ~50%. | **−0.5 ms** (zombie shadowDist 25 m) / **−2.36 ms** (no flashlight shadow) | **Subtle** (25 m zombie shadows) / **Visible** (no flashlight shadow) | 1 line | Low |
| **B9** | **Force `camp.glb` single-sided where opaque (`DoubleSide` only on cloth/tents)** (`src/world/camp.js:82`): currently forces `m.side = THREE.DoubleSide` on *every* mesh in `camp.glb` and `campfire.glb`, disabling back-face culling during main + 6-face cube shadow passes. | **−0.15 to −0.3 ms** in Camp 1 / Boss | **None** (if only non-cloth meshes are single-sided) | Low | Medium (check GLB winding) |

---

## 6. What `src/ui/perfMonitor.js` Should Show (and Fix)

The latest `src/ui/perfMonitor.js` already added `EXT_disjoint_timer_query_webgl2` (`gpuMs`) and pacing stats (`hz`, `onTime`, `twoRefresh`, `threePlus`). Six concrete improvements remain:

1. **Fix `perfMonitor`'s own GPU-thread hitch (`9.63 ms` `RasterDecoderImpl` spike every 250 ms):** `perfMonitor.js:134` rebuilds `body.innerHTML` from scratch every `250 ms` and repaints the 2D `<canvas>` inside `end()` on the main frame. Create fixed `<b>` DOM nodes once at init and update `.textContent` only when formatted values change; throttle graph canvas redraws or skip when `mode !== 'full'`.
2. **Stop running `gpuBegin()` / `gpuEnd()` when `mode === 'off'` (`perfMonitor.js:56-79`):** Timer queries still run every frame even when the monitor is hidden! Gate `gpuBegin()` on `mode !== 'off'`, and drain all available queries in `while` instead of shifting only one per frame.
3. **Label or guard `gpuMs` on ANGLE Metal:** Because `TIME_ELAPSED_EXT` over-reports by ~2× under pipelined Metal + `EffectComposer` (Section 1), label it `GPU (queued)` or note `(ANGLE estimate)` so developers aren't misled into thinking GPU work is `24 ms` when real frame time is `10 ms`.
4. **Fix refresh-rate detection (`perfMonitor.js:95-97`):** Using the 5th-percentile frame time (`fast = a[floor(n * 0.05)]`) mis-identifies a **144 Hz** display as **75 Hz** whenever the game runs steadily at 2 refreshes (`13.89 ms`). Track the *all-time session minimum* `rAF` delta (ignoring outliers `< 2 ms`) or `screen` / short blank-frame probe so `hz` stays locked at `144 Hz` and doesn't hide a 2-refresh drop as "100% on time at 75 Hz".
5. **Add missing GPU/content diagnostics:**
   - **Megapixels / frame** (`(width * height / 1e6).toFixed(2) MP`) alongside resolution — immediately exposes why `1.5×` DPR (`8.29 MP`) is 2.25× heavier than `1.0×` (`3.69 MP`).
   - **Active shadow passes** (`moon 2048 + flash 1024 + camp 1024` / `fire 6×512`) and **shadow draw calls vs main draw calls** (splitting `renderer.info.render.calls` before/after `shadowMap.render` and before/after `EffectPass`es takes 4 lines and zero GPU overhead!).
   - **Hitch / compile counter:** count frames `> 2.5 × refreshInterval` and `programs` deltas (`+N shaders compiled`) so traversal/weapon compile stalls are immediately visible instead of vanishing after 180 frames.
   - **Alternating-pacing indicator (lag-1 autocorrelation or consecutive `1↔3` refresh pairs):** directly flags the exact VSync beat pattern seen in the 2026-12-12 session.
