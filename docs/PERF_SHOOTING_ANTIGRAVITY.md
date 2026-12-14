# Shooting Performance — Independent Second Opinion (Antigravity)

**Environment measured:** Mac Studio (Apple M4 Max, 40-core GPU, 64 GB unified memory, Metal), dual Acer XV271U M3 displays (`2560×1440 @ 144.00 Hz`), Google Chrome `159.0.8154.58` (`ANGLE Metal` for WebGL2 + `Skia Graphite / Dawn Metal` for DOM compositing), served on isolated `npx vite --port 5210 --strictPort --bypass-lock`.
**Measurement modes used:**
- **Real visible Chrome window** (`2560×1216` viewport, DPR `1.00`, `high` preset, live `144.00 Hz` display VSync, audio context `running`, driven over CDP) for all sustained-fire distributions, pacer tests, DOM A/B tests, and Chrome DevTools traces (`gpu,viz,cc,devtools.timeline,v8`).
- **Headless Chrome uncapped** (`--headless=new --enable-gpu --use-angle=metal --disable-frame-rate-limit --disable-gpu-vsync`, `2560×1216`, DPR `1.00`, interleaved `[Base → Test → Base]` pairs) for VSync-free GPU throughput ablations.

---

## Executive Findings

1. **The `traceWorld` raycast fix is verified (`9.8×` faster, `0.729 → 0.075 ms/ray`, 300/300 rays agree within `0.1 mm`), but it was NOT the whole story.** Even after the fix, the game sits at **`~5.8–6.2 ms`** uncapped at `2560×1216` — leaving **`< 1.0 ms` of headroom** below the `6.944 ms` 144 Hz cliff. Any small main-thread, compositor, or GPU bump snaps a frame from `6.94 ms` straight to `13.89 ms` (or `20.83 ms`).
2. **Shooting-specific smoking gun (Chrome trace + controlled A/B proof): Chrome's Skia Graphite (`Dawn/Metal`) DOM overlay rasterization stalls `CrGpuMain` for `6.8–10.7 ms` during `SwapBuffers → ScheduleOverlays()` while you fire.**
   - Idle (`16 zombies`, HUD visible): **`18`** Dawn raster flushes (`2.0 ms`), **`0.4 ms`** total `WaitForCommandsToBeScheduled::Dawn`, **`100.0%` on time (`0` late frames in 3 s)**.
   - Full-auto AK (`16 zombies`, HUD normal): **`658`** Dawn raster flushes (**`308.9 ms`**), **`504`** `WaitForCommandsToBeScheduled::Dawn` stalls (**`345.7 ms` total, max `8.78 ms`**; `10.69 ms` in a separate 12z trace), dropping to **`96.4%` on time (`15` late frames)** at Spawn and **`83.9%` (`60` late frames)** in Boss Fight.
   - **Hiding ONLY the `.wpn` weapon panel** cuts Dawn flushes by **86–91%** (`308.9 → 43.6 ms`) and `WaitForCommandsToBeScheduled::Dawn` by **98.5–99.9%** (`345.7 → 5.2 ms` at Spawn; `282.7 → 0.4 ms` in Boss Fight), taking Spawn + 16z AK bursts from **`96.4% → 99.8%` on time (`15 → 1` late frames)**! Root cause: `.wpn__pips i` runs a 120 ms CSS `background` transition + blurred `box-shadow` on every shot (continuous repaint at 600–860 RPM), paired with `clip.textContent` changes and repeating WAAPI `kickAnim` on an un-promoted layer containing an SVG `filter: drop-shadow`. Secondary offenders: `.hud-crosshair` animates layout properties (`top/bottom/left/right` via `--gap`) inside a `filter: drop-shadow` element (`153` Blink Layouts/3 s), and `.mg` updates belt/heat/rounds every frame during mounted fire (`616` Dawn flushes, max `7.30 ms`).
3. **The muzzle-flash `PointLight`, particles, tracers, casings, decals, recoil, audio, and zombie hit logic are NOT the culprit:**
   - Under `lightGate.js`, `muzzleLight` (`castShadow = false`, 0 shader recompiles) lights **38.6–53.1%** of screen pixels (**61.9–85.2%** of lit geometry) depending on gun range (`14–34 m`), yet costs only **`+0.08 to +0.18 ms`** uncapped on M4 Max. Disabling `muzzleLight` during live 144 Hz bursts barely moves on-time % (`99.2% → 99.7%` AK; `93% → 92%` Military MG).
   - **Arms/gun view-models are REFUTED as the shooting drop cause:** hiding the view-model saves only **`0.05–0.37 ms`** across all 7 guns (`3–18` calls, `11.6k–45.7k` tris = `< 2%` of scene tris), and the fire clip animation costs **`~0 ms`**.
4. **When zombies are on screen (16–36) or camp shadows are active (Boss/Military), raw render cost crosses `6.944 ms` even with ZERO DOM:**
   - Boss Fight + 16z with `HUD display:none` still drops to **`86.9%`** on time (GPU `~7.5–7.9 ms` from campfire 6-face cube shadow + moon + flashlight + 16 skinned zombies).
   - Military MG + 36z pushes **main-thread CPU** to **`5.4–5.9 ms`** (`ProxyMain::BeginMainFrame` avg **`6.23 ms`**, max **`9.19 ms`**), dominated by `render (draw submit)` (`4.05–4.38 ms` across `961` calls and `~137` per-`SkinnedMesh` bone textures) + `zombies` (`0.93–1.05 ms`).
5. **The frame pacer (`src/core/pacer.js`) and perf monitor (`src/ui/perfMonitor.js`) actively distort "frames on time" and amplify drops:**
   - **`165 Hz` misdetection (`pacer.js:27-30`):** `minDelta` latches onto a single jittered `< 6.50 ms` rAF callback, classifying the `144.00 Hz` display as **`165 Hz`** in 100% of visible runs and shrinking the on-time threshold from `10.42 ms` to **`9.09 ms`**.
   - **Retroactive divisor mis-grading (`perfMonitor.js:101-106`):** `stats()` grades all 180 historical frames against the *current* `divisor`. When `auto` probes `divisor: 2 → 1` after 30 s, all 180 prior on-time `13.89 ms` frames are instantaneously misclassified as late — crashing displayed "frames on time" **`100% → 19% → 39% → 59% → 80% → 100%`** over `1.25 s` even when every new frame hits 144 Hz.

---

## 1. Verification of `traceWorld` Fix & Per-Shot Cost Breakdown

### A. `traceWorld` Verification (300 Random Rays at Spawn, `range = 160 m`)
`world.raycastTargets` has **690 objects** (49 terrain tiles, 545 `InstancedMesh`es totaling 5,414 instances, 96 other meshes).

| Metric | Old `raycaster.intersectObjects(targets)` | New `traceWorld` (heightfield + clamped props) | Verdict |
|---|---:|---:|---|
| Mean time / ray | **0.729 ms** (terrain `0.588`, instanced `0.074`, other `0.002`) | **0.075 ms** (`0.101 ms` in cold pass) | **Verified (`9.8×` faster)** |
| Hit agreement (300 rays) | — | **300 / 300** within 5 cm (`max err 0.0001 m`, 0 mismatches) | **Exact match** |

**Per-gun `shoot()` main-thread CPU after fix (20 shots/gun, real Chrome):**
`pistol 0.44 ms` (p50 `0.4`, max `1.2`) · `arc 0.27 ms` · `fn502 0.33 ms` · `smg 0.35 ms` · `ak 0.32 ms` · `shotgun (8 pellets) 0.79 ms` (p50 `0.8`, max `1.2`) · `sniper 0.26 ms`. Matches the brief's `0.5 / 0.4 / 0.9 ms` claim.

### B. Muzzle-Flash Light & `lightGate.js` Audit
- `muzzleLight` (`src/weapons/effects.js:189-193`) is a permanent `PointLight` with **`castShadow = false`**, kept in the scene at `intensity = 0` when idle so `NUM_POINT_LIGHTS` never changes.
- **Shader defines / program switches:** Verified **`0` program switches** (`renderer.info.programs.length` stayed locked at `80` at Spawn and `82` at Military/Boss across all firing bursts). `lightGate.js` gates dynamically in GLSL (`if ( directLight.visible )`) without touching defines.
- **Pixels taking the lit path (`40×20` viewport ray-grid sampled from spawn camera to `muzzleWorld + aimDir * 1.6`):**

| Gun | `lightDistance` | `lightTime` / shot interval | Duty cycle (full auto / max RoF) | % of screen lit | % of non-sky geometry lit | Uncapped GPU delta (paired) |
|---|---:|---:|---:|---:|---:|---:|
| FN 502 | 14 m | 40 ms / 100 ms | 40% | 38.6% | 61.9% | ~0 ms (noise) |
| SMG | 20 m | 45 ms / 70 ms | 64% | 42.9% | 68.7% | ~0 ms (noise) |
| XD Pistol | 22 m | 70 ms / 150 ms | 47% | 43.5% | 69.7% | +0.26 ms |
| AK-74M | 26 m | 60 ms / 100 ms | 60% | 48.5% | 77.8% | **+0.14 ms** (dense forest) / **+0.08 ms** (+24z) |
| Shotgun / MG | 30 m | 85 ms / 250 ms (MG: 70 ms / 71 ms) | 34% (MG: **99%**) | 51.5% | 82.6% | **+0.18 ms** (dense forest) |
| Bolt Rifle | 34 m | 90 ms / 1150 ms | 8% | 53.1% | 85.2% | +0.04 ms |

**Why it is so cheap despite lighting ~50% of pixels:** Because `castShadow = false`, `lightGate` only unlocks a single analytic GGX `RE_Direct` BRDF evaluation (zero texture fetches, zero 20-tap PCF shadow lookups), which is ALU-bound and costs `< 0.2 ms` on M4 Max's 40 GPU cores.

### C. Per-Component Shooting Ablations (Uncapped `2560×1216`, DPR `1.0`, paired `[Base → Test → Base]`)

| Component isolated | Base ms | Test ms | Paired Δ ms | Notes |
|---|---:|---:|---:|---|
| Muzzle `PointLight` ON (dense forest, AK 26 m / Shotgun 30 m) | 5.55 / 5.58 | 5.69 / 5.76 | **+0.14 / +0.18 ms** | Tight 8 m radius: `0.00 ms` |
| Muzzle flash quads ONLY (3 additive VM quads + Bloom ON, light=0) | 6.16 | 6.28 | **+0.12 ms** | Bloom mipmap chain already runs every frame regardless |
| Flash quads + PointLight combined (AK 26 m) | 6.15 | 6.28 | **+0.13 ms** | |
| Particles saturated (blood + dust + sparks every frame) | 6.22 | 6.03 | **~0 ms** | 3 `THREE.Points` draw calls, pooled typed arrays |
| Casings (18) + Tracers (6) + Decals (64) all active in view | 6.19 | 6.11 | **~0 ms** | +12 calls / +24 tris; decals use 1 `InstancedMesh` |
| Camera recoil kick every frame (`addRecoil`) | 6.05 | 6.26 | **+0.21 ms** | `lighting.js:40` zeroes `fwd.y`, so pitch kick never shifts moon frustum; moon shadow re-renders every frame regardless |
| View-model fire animation ONLY (`mixer.update` fire clip) | 6.01 | 5.98 | **~0 ms** | Single 60–85 bone rig |
| Weapon audio `play()` + `engine.duck()` (10 shots/s) | 6.06 | 5.99 | **~0 ms** | 65 weapon + 9 zombie buffers decoded at boot (`34.7 ms`, **0 lazy decodes**). `weapons/audio.js:120-135` creates `BufferSource`+`Gain`+`StereoPanner` (capped at 8 voices, no HRTF). `audio/engine.js:45-64` pools all 16 `HRTF` `PannerNode`s once at boot. |
| Zombie hit side (`takeDamage`, `blood`, `knockdown`, `death`) | — | — | **0.01–0.08 ms/hit** | `takeDamage`: `0.013 ms` (max `0.3`); `blood`: `0.013 ms`; `knockdown`: `0.08 ms`; `death`: `0.03 ms`. `public/audio/zombies/manifest.json` has no `hurt`/`death` clips and `placeholderFillGaps: false` (`audio/config.js:132`), so hits currently spawn **0** zombie voice nodes. |
| **Garbage / V8 GC per shot** | — | — | **MinorGC 0.34–0.40 ms** | `5–11` Scavenger MinorGCs per 3 s burst (`2.0–3.8 ms` total, max `0.82 ms`), **0 MajorGCs**. Temporary objects/Vectors/Maps/Sets allocated per shot in `weapons/index.js:629-773` and `effects.js:364-437` (`~15–25` objects/bullet, `~80+` per shotgun blast) are minor noise, not the 14 ms stalls. |
| **DOM HUD churn during shooting (REAL visible Chrome only!)** | **100.0% on time** | **96.4% on time** | **+345.3 ms Dawn stalls / 3 s (max 8.78–10.69 ms)** | Invisible in headless uncapped (`-0.37 ms`), **massive in visible macOS Chrome** due to Skia Graphite (`Dawn`) vs `ANGLE` Metal `IOSurface` sync! |

---

## 2. Sustained Fire at Real 144 Hz & Chrome Trace Attribution

All runs below used a **real visible Chrome window** on the `144.00 Hz` display (`2560×1216`, DPR `1.00`, `high` preset, `audio: running`). "True 144 Hz on-time %" counts frames `< 10.42 ms` (`1.5 × 6.944 ms`).

### A. 5-Second Sustained-Fire Frame-Time Distributions

| Scenario (5 s burst, visible 144 Hz Chrome) | Mode | Mean ms (FPS) | p50 / p90 / p95 / p99 / max (ms) | True 144 Hz on-time | 1 / 2 / 3+ slots | CPU ms (`render submit`) | Calls / Tris |
|---|---|---:|---|---:|---|---:|---|
| Idle (Spawn, 0 zombies) | auto / full | 6.95 (143.9) | 6.9 / 8.1 / 8.4 / 8.6 / 8.7 | **100.0%** | 432 / 0 / 0 | 2.13 (1.64) | 406 / 2.00 M |
| Pistol rapid clicks (~5/s, 0z) | auto | 6.95 (143.9) | 6.9 / 8.1 / 8.4 / 8.7 / 8.7 | **100.0%** | 720 / 0 / 0 | 2.37 | 414 / 2.01 M |
| AK-74M full-auto (600 rpm, 0z) | full | 7.03 (142.3) | 6.9 / 8.1 / 8.5 / 8.7 / **21.4** | **99.2%** | 705 / 4 / 2 | 2.52 | 422 / 2.09 M |
| └ AK-74M full-auto, `muzzleLight` OFF | full | 6.97 (143.5) | 6.9 / 8.1 / 8.4 / 8.7 / 14.6 | **99.7%** | 716 / 2 / 0 | 2.55 | 432 / 2.11 M |
| SMG full-auto (860 rpm, 0z) | full | 6.98 (143.3) | 6.9 / 8.1 / 8.4 / 8.7 / 13.9 | **99.6%** | 714 / 3 / 0 | 2.49 | 444 / 2.12 M |
| Shotgun rapid fire (240 rpm, 8 pellets, 0z) | full | 6.95 (143.9) | 6.9 / 8.0 / 8.4 / 8.6 / 8.8 | **100.0%** | 719 / 0 / 0 | 2.63 | 439 / 2.13 M |
| Spawn + 12 zombies — IDLE | full | 6.95 (143.9) | 6.9 / 8.0 / 8.4 / 8.6 / 8.7 | **100.0%** | 432 / 0 / 0 | 2.75 | 499 / 2.60 M |
| Spawn + 12 zombies — AK full-auto HITTING | full | 7.01 (142.7) | 6.9 / 8.1 / 8.5 / 8.7 / **14.9** | **99.2%** | 707 / 6 / 0 | 3.24 | 513 / 2.63 M |
| Spawn + 16 zombies — IDLE | full | 6.95 (143.9) | 6.9 / — / 7.4 / — / 7.8 | **100.0%** | 432 / 0 / 0 | — | — |
| Spawn + 16 zombies — AK full-auto HITTING | full | 7.20 (138.9) | 6.9 / — / 7.7 / — / **14.2** | **96.4%** | 402 / 15 / 0 | — | — |
| Boss Fight (Survivor Camp, 0→3z) — IDLE | full | 7.25 (137.9) | 7.0 / 7.7 / — / 14.0 / **20.9** | **95.9%** | 414 / 17 / 1 | 2.84 | 633 / 2.45 M |
| Boss Fight + 16z — IDLE | full | 7.52 (132.9) | 7.0 / — / 13.9 / — / **14.7** | **91.7%** | 366 / 33 / 0 | — | — |
| Boss Fight + 16z — AK full-auto HITTING | full | **8.07 (124.0)** | 7.0 / — / 14.0 / — / **14.8** | **83.9%** | 313 / **60** / 0 | 4.00 (3.06) | 756 / 3.41 M |
| Boss Fight + 14z — Shotgun rapid fire | full | 7.43 (134.5) | 6.9 / 7.8 / — / 14.3 / **20.3** | **93.2%** | 627 / 45 / 1 | 3.46 | 648 / 2.64 M |
| Military MG + 36 zombies — IDLE | full | 6.95 (143.9) | 6.9 / 7.4 / 7.7 / 7.8 / 7.9 | **100.0%** | 432 / 0 / 0 | 2.81 (2.01) | 462 / 1.81 M |
| **Military MG + 36z — 850 RPM HITTING** (`71` shots, `41` hits) | **auto** | **7.65 (130.7)** | 7.0 / 7.8 / **13.9** / **14.6** / **55.5** | **91.0%** | 595 / **57** / 2 | **5.62 (4.05)** | **969 / 4.76 M** |
| **Military MG + 36z — 850 RPM HITTING** | **full** | **7.44 (134.3)** | 7.0 / 7.7 / **13.6** / **14.2** / **21.6** | **93.0%** | 626 / **46** / 1 | **5.40 (3.95)** | **949 / 4.49 M** |
| └ Same, `muzzleLight` OFF | full | 7.51 (133.1) | 7.0 / 7.8 / 13.9 / 14.3 / 20.3 | **92.0%** | 620 / 51 / 2 | 5.72 | 966 / 4.43 M |

### B. Chrome Trace Analysis (`gpu,viz,cc,devtools.timeline,v8`, 3-Second Bursts)

| Trace metric (3 s burst) | `trace_ak_12z` (Spawn + 12z AK) | `trace_mg_36z` (Military + 36z MG) | `trace_boss_ak` (Boss + 16z AK) |
|---|---:|---:|---:|
| Rendered frames / long gaps (`>10.42 ms`) | 428 / **5** (`98.3%`) | 409 / **10** (`93.9%`, 23 rAFs >10.4 ms) | 370 / **64** (`81.7%`) |
| `CrRendererMain`: `ProxyMain::BeginMainFrame` | avg `3.72 ms`, max `10.36 ms` | **avg `6.23 ms`, max `9.19 ms`** | avg `4.62 ms`, max `9.94 ms` |
| `CrRendererMain`: `UpdateLayoutTree` / `Layout` / `Paint` | `429` (`35.2 ms`) / `154` (`13.8 ms`) / `812` (`14.5 ms`) | `407` (`47.8 ms`) / **`393` (`38.2 ms`)** / **`901` (`30.6 ms`)** | `373` (`33.0 ms`) / `273` (`24.0 ms`) / **`1129` (`21.1 ms`)** |
| `CrRendererMain`: `MinorGC` / `MajorGC` | 5 (`2.0 ms`, max `0.65`) / **0** | 11 (`3.8 ms`, max `0.42`) / **0** | 7 (`2.7 ms`, max `0.82`) / **0** |
| `CrGpuMain`: `Scheduler::RunTask` total | `2007 ms` (67% busy) | **`2993 ms` (100% saturated)** | **`3000 ms` (100% saturated)** |
| `CrGpuMain`: `WebGL` command execution | `720.3 ms` (`2025` calls) | **`1037.3 ms`** (`2856` calls) | `778.3 ms` (`2074` calls) |
| `CrGpuMain`: `RendererRasterWorker` (DOM Skia Graphite) | **`467.9 ms`** (`776` tasks, max `3.33`) | `120.4 ms` (`1252` tasks, **max `7.41 ms`**) | **`467.7 ms`** (`1758` tasks, **max `8.16 ms`**) |
| `CrGpuMain`: `DoEndRasterCHROMIUM::Flush` | **`319.2 ms`** (`708` flushes) | `70.8 ms` (`616` flushes, **max `7.30 ms`**) | **`313.4 ms`** (`858` flushes, **max `8.10 ms`**) |
| `CrGpuMain`: `WaitForCommandsToBeScheduled::Dawn` | **`367.2 ms`** (`553` waits, **max `10.69 ms`**) | `3.4 ms` (`waitAngle: 177.7 ms`) | **`326.4 ms`** (`553` waits, **max `7.49 ms`**) |
| `CrGpuMain`: `CALayerTreeCoordinator::ApplyBackpressure` | `262.3 ms` (max `7.94 ms`) | **`1549.4 ms`** (max `9.96 ms`) | **`1154.0 ms`** (max `10.11 ms`) |

**Where the long frames literally came from (per-frame trace attribution):**
1. **In `trace_ak_12z` (Spawn + 12z AK), 4 of the 5 dropped frames (`14.32 ms`, `12.82 ms`, `11.06 ms`, `10.87 ms`) were caused 100% by `SkiaOutputDevice->ScheduleOverlays() → IOSurfaceImageBacking::WaitForCommandsToBeScheduled::Dawn` blocking `CrGpuMain` for `6.97–10.69 ms`!** Main-thread JS was only `3.16–4.51 ms` with zero GC!
2. **In `trace_boss_ak` (Boss + 16z AK), long frames split between two GPU bottlenecks:** `WaitForCommandsToBeScheduled::Dawn` spikes (`7.50 ms` on frame #7, `6.84 ms` on frame #331) **plus** `CALayerTreeCoordinator::ApplyBackpressure::Metal` (`8.1–10.4 ms` on frames #175, #197, #234, #111) because GPU render time (`~7.5–7.9 ms`) exceeds `6.944 ms` and stalls CoreAnimation swapchain presentation.
3. **In `trace_mg_36z` (Military + 36z MG), CPU and GPU both saturate:** `CrRendererMain` `BeginMainFrame` averages **`6.23 ms`** (max `9.19 ms`, with `render (draw submit)` = `4.38 ms` for `961` calls + `137` bone texture uploads), while `CrGpuMain` is 100% saturated (`1549 ms` Metal backpressure + `1037 ms` WebGL + `616` Dawn raster flushes peaking at `7.30 ms` from `.mg`).

### C. Controlled DOM / Skia Graphite A/B Proof (Real Visible 144 Hz Chrome, 3 s Bursts)

| Leg (3 s AK full-auto hitting 16 zombies) | Spawn on-time % (late) | Spawn `rasterFlush` | Spawn `waitDawn` (max) | Boss on-time % (late) | Boss `rasterFlush` | Boss `waitDawn` (max) |
|---|---:|---:|---:|---:|---:|---:|
| **1. IDLE (HUD visible, perf full)** | **100.0%** (0) | 18 (`2.0 ms`) | 11 (`0.4 ms`, max `0.14`) | 91.7% (33) | 27 (`5.6 ms`) | 18 (`8.8 ms`, max `6.20`) |
| **2. SHOOTING AK — NORMAL** | **96.4%** (15) | **658 (`308.9 ms`)** | **504 (`345.7 ms`, max `8.78`)** | **83.9%** (60) | **502 (`284.6 ms`)** | **422 (`282.7 ms`, max `9.01`)** |
| **3. SHOOTING AK — ZERO DOM (`hud` + `perf` off)** | **100.0%** (0) | **0 (`0 ms`)** | **0 (`0 ms`)** | **86.9%** (50) | **0 (`0 ms`)** | **0 (`0 ms`)** |
| 4. ONLY `.hud-crosshair` hidden | 97.6% (10) | 720 (`295.1 ms`) | 535 (`236.5 ms`, max `6.87`) | 83.2% (62) | 579 (`270.8 ms`) | 455 (`162.5 ms`, max `7.80`) |
| **5. ONLY `.wpn` weapon panel hidden** | **99.8% (1)** | **293 (`43.6 ms`)** | **259 (`5.2 ms`, max `0.73`)** | **88.1% (46)** | **164 (`25.3 ms`)** | **155 (`0.4 ms`, max `0.04`)** |
| 6. ONLY `.wpn-hitmarker` hidden | 95.4% (19) | 672 (`286.2 ms`) | 500 (`224.5 ms`, max `9.26`) | 82.3% (65) | 498 (`255.4 ms`) | 401 (`200.2 ms`, max `7.15`) |
| 7. Crosshair + `.wpn` + Hitmarker hidden (`perf` full) | 97.9% (9) | 134 (`22.4 ms`) | 124 (`0.4 ms`, max `0.06`) | 85.7% (54) | 18 (`1.8 ms`) | 14 (`0.0 ms`) |
| **8. CSS fix (HUD visible: no pip transition/shadow + `will-change:transform` + crosshair no filter)** | **98.6% (6)** | **310 (`37.7 ms`, −88%)** | **255 (`0.5 ms`, max `0.02`, −99.9%)** | **85.7% (54)** | **271 (`39.1 ms`, −86%)** | **237 (`0.5 ms`, max `0.03`, −99.8%)** |

*Note on Leg 7 at Spawn:* even with crosshair, `.wpn`, and hitmarker hidden, recoil pitch moved the world-anchored `.hud-wp` waypoint while mutating `scale(...)` (`src/ui/waypoint.js:150`), causing the remaining `134` Dawn flushes.

---

## 3. Frame Pacer (`src/core/pacer.js`) & Monitor "Frames On Time" (`src/ui/perfMonitor.js`)

Four concrete bugs make shooting look **dramatically worse** in `Auto` mode and directly explain how the owner's readout plunged through `97% → 80% → 66% → 57%`:

1. **`165 Hz` misdetection on a `144 Hz` display (`src/core/pacer.js:27-30`):**
   - `if (d > 2 && d < minDelta) minDelta = d;` tracks the *minimum* callback gap ever seen. Real Chrome 144 Hz rAF intervals jitter `±0.6 ms` (`p10 = 6.4 ms`, `p50 = 6.9 ms`, `p90 = 8.1 ms`, `p99 = 8.7 ms`). The first jittered `< 6.50 ms` gap permanently snaps `hz` to **`165 Hz`** (`iv = 6.06 ms` instead of `6.944 ms`), because `0.0005` decay per frame is instantly undone by the next jittered callback.
   - **Observed in 100% of our visible 144 Hz runs:** `pacer.info().hz === 165`. This lowers the miss cutoff (`iv * 1.5`) from `10.42 ms` to **`9.09 ms`**, falsely counting jittered on-time 144 Hz frames as missed in both `pacer.js` and `perfMonitor.js`.
2. **Retroactive mis-grading across divisor switches (`src/ui/perfMonitor.js:101-106`):**
   - `stats()` stores only raw frame deltas in `frames[180]`, then divides *all 180 historical frames* by the *current* `iv * div`.
   - **Live reproduction in Chrome (`divisor: 2 → 1` probe, while 100% of new frames hit 144 Hz):**
     - Before probe (`divisor = 2`, steady 72 fps): **`onTime = 100%`**.
     - `250 ms` after probe (`divisor = 1`): **`onTime = 19%`** (`79%` falsely marked "late by 1 slot"!).
     - `500 ms`: **`39%`** → `750 ms`: **`59%`** → `1000 ms`: **`80%`** → `1250 ms`: **`100%`**.
   - Conversely, when `auto` drops `divisor: 1 → 2` during a heavy fight, historical missed `13.89 ms` frames suddenly satisfy `< 1.5 * 13.89` and falsely jump `onTime` to ~99%.
3. **Aggressive drop / flapping / dead `holdUntil` (`src/core/pacer.js:33-50`):**
   - At `divisor = 1`, `win = 120` frames is only **`0.83 s`** at 144 Hz. One brief firefight pushing misses over `20%` (`25` frames) drops the game to 72 Hz for **`30 s`** (`probeAt = now + 30000`), even if the burst ended immediately.
   - On line 46 (`divisor = 1; probing = true; holdUntil = now + 1500;`), `holdUntil` is **never checked** on line 47 (`else if (divisor === 1 && probing)`), and the very first frame after `2 → 1` has `d = now - lastRender ≈ 13.89 ms`, which immediately counts as a miss (`> 1.5 * iv`).
   - On `divisor` changes, `count` (line 66) is not reset and `lastRender` is not invalidated, introducing a boundary stutter.
4. **Note on `perfMonitor` timer-query overhead (`src/ui/perfMonitor.js:56-68`):**
   - Measured live (`16z` idle, 144 Hz): `mode = 'full'`, `'compact'`, and `'off'` all held `143.9 fps / 100% on time`. However, `EXT_disjoint_timer_query_webgl2` on ANGLE Metal still over-reports pipelined time (`11.2–18.1 ms` during `6.95–8.15 ms` frames), and `paint()`'s `body.innerHTML` + 2D `<canvas>` repaint adds `~6` Dawn flushes per 3 s.

### Proposed Better Pacer & Monitor Policy
- **Refresh-rate estimator (`pacer.js:24-31`):** Replace `minDelta` with a **rolling median (p50) of the last 60 unfiltered rAF deltas** (`d` in `[3, 25] ms` — skipping frames that are `> 1.4×` the current median so occasional dropped VSyncs don't bias it), snapped to `RATES` only with hysteresis (require 30 consecutive frames closer to a new rate before switching). This locks cleanly to `144 Hz` (`6.944 ms`).
- **Per-frame slot recording in `perfMonitor.js:46, 71, 106`:** Store a parallel `Uint8Array(N)` (`frameDiv`) alongside `frames[N]` recording the `divisor` active when each frame was paced (or store normalized ratio `d / (iv * div)` directly in `framesRatio[N]`), and ignore the 1 transition frame immediately after a `divisor` change. Then "frames on time" never collapses on a `2 → 1` probe or hides drops on `1 → 2`.
- **Two-speed hysteresis for `auto` (`pacer.js:33-50`):**
  - Drop `1 → 2` only after **two consecutive 180-frame windows** (`~2.5 s` total) with `> 20%` misses (prevents a 0.5 s burst or transient Dawn stall from locking the game at 72 Hz for 30 s), OR immediately if a single 60-frame window exceeds `50%` misses (truly GPU-overloaded scene).
  - Instead of blindly probing up every 30 s (causing a visible cadence hiccup + monitor dip), probe `2 → 1` after `15 s` **only if the last 120 rendered frames at `divisor = 2` had `< 2%` misses AND `cpuMs < iv * 0.55`**; on switch, reset `lastRender = 0` and `count = 0`, ignore the first 2 frames, and evaluate over 180 frames (`~1.25 s`) before confirming or backing off with exponential cooldown (`20 s → 40 s → 60 s`).

---

## 4. Arms / Gun View-Models Audit

**Verdict: REFUTED as the cause of shooting frame drops.** Even the heaviest rigged view-model (`Benelli M4`: `45,748` tris, 6 skinned meshes, 60 bones, 18 textures) adds only **`0.31 ms`** total GPU time — less than 5% of frame time — and does **not** get heavier when you shoot (fire animation delta = **`~0 ms`**).

| Weapon | Kind | Meshes (Skinned) | Bones | Triangles | Material types | Textures (Total MP) | Measured GPU cost (`hidden → visible`, uncapped) |
|---|---|---:|---:|---:|---|---|---:|
| `pistol` (XD) | rigged | 4 (4) | 81 | 32,670 | `MeshPhysicalMaterial` | 7 × 1024² (7.3 MP) | **+0.37 ms** (+4 calls) |
| `arc` | parts | 17 (0) | 0 | 11,601 | `MeshStandardMaterial` | **8 × 2048² (33.6 MP)** | ~0 ms* (+18 calls) |
| `fn502` | rigged | 2 (2) | 63 | 28,590 | `MeshPhysicalMaterial` | 4×1024² + **4×2048² (21.0 MP)** | **+0.05 ms** |
| `smg` | rigged | 4 (4) | 83 | 29,282 | `MeshStandardMaterial` | 11 × 1024² (11.5 MP) | **+0.14 ms** (+4 calls) |
| `ak` | rigged | 3 (3) | 85 | 40,023 | `Standard` + **`Physical`** | 6 × 1024² (6.3 MP) | **+0.37 ms** (+3 calls) |
| `shotgun` | rigged | 6 (6) | 60 | **45,748** | `MeshStandardMaterial` | **18 × 1024² (18.9 MP)** | **+0.31 ms** (+4 calls) |
| `sniper` | rigged | 3 (3) | 79 | 34,812 | `MeshStandardMaterial` | 9 × 1024² (9.4 MP) | **+0.10 ms** (+3 calls) |

*\*`arc` showed `-0.54 ms` noise on one leg due to GPU clock boost between legs; its 11.6k unskinned tris cost `< 0.15 ms`.*

**Specific findings on `src/weapons/viewmodel/common.js`:**
- **Separate projection & depth slice (`common.js:35-44`):** Adds 4 scalar vertex instructions (`gl_Position.xy *= uVmFovScale; gl_Position.z = ...`) — essentially free (`< 0.01 ms`).
- **Fill light (`common.js:29-34`):** Adds 1 `vec3` multiply-add (`totalEmissiveRadiance += diffuseColor.rgb * uVmFill`) — free (`< 0.01 ms`).
- **`receiveShadow: true` (`config.js:26`, `common.js:59`):** Disabling `receiveShadow` on Shotgun measured `+0.04 ms` (noise / `~0 ms`) because the view-model occupies only ~10–15% of pixels.
- **Minor cleanup opportunities (not bottlenecks):** `pistol`, `fn502`, and `ak` use `MeshPhysicalMaterial` (slightly heavier fragment shader than `MeshStandardMaterial`), and `arc` + `fn502` carry twelve `2048×2048` textures (`~200 MB` uncompressed RGBA + mipmaps in VRAM combined, increasing memory pressure when many Chrome tabs are open).

---

## 5. Ranked Fix List & Session Recorder Additions

### Part A — Zero Visual Change (Fixes the Shooting Drops Directly)

| Rank | Fix | File & Line | Expected Effect | Effort / Risk |
|---:|---|---|---|---|
| **1** | **Eliminate Skia Graphite (`Dawn`) per-frame raster stalls on `.wpn`:** remove `.wpn__pips i { transition: background .12s; }` (snap pip state cleanly or toggle `opacity` on a single pre-composited pip layer), remove per-pip blurred `box-shadow` (or draw pips in a tiny static/composited layer), add `will-change: transform; contain: layout style paint;` on `.wpn`, and isolate `.wpn__icon svg` (remove `filter: drop-shadow` or promote it to its own layer so `clip.textContent` changes don't re-raster the SVG shadow). | `src/ui/style.css:128-157`, `src/ui/weaponHud.js:67-73, 104-107` | **−86% to −91% Dawn raster flushes**, **−98.5% to −99.9% `WaitForCommandsToBeScheduled::Dawn` stalls** (`345 ms → < 5 ms` / 3 s, eliminates `7–10.7 ms` overlay spikes); takes Spawn + 16z AK bursts from **`96.4% → ~99.8%` on time**. | Low / Very Low |
| **2** | **Fix `.hud-crosshair` layout thrash + `drop-shadow`:** replace `top`/`bottom`/`left`/`right: var(--gap)` with `transform: translate3d(...)` on `.tick--t/b/l/r`, drop `filter: drop-shadow(...)` on `.hud-crosshair` (use 1 px dark border/outline or `box-shadow` on static ticks), and set `will-change: transform; contain: layout style;` on ticks. | `src/ui/style.css:22-31`, `src/ui/hud.js:188` | Eliminates **`153` Blink Layouts + `~350` Paints per 3 s** of firing/bloom recovery; drops remaining Dawn raster flushes during sustained fire. | Low / Very Low |
| **3** | **Fix `pacer.js` 165 Hz misdetection + `perfMonitor.js` divisor-probe bug + `auto` hysteresis:** use rolling median (p50) of rAF deltas for `hz` (fixes `144 → 165 Hz` misdetection), store per-frame `divisor` in `perfMonitor` ring buffer so `2 → 1` probes don't crash "on time" to `19%`, check `holdUntil` and ignore transition frame, require 2 consecutive windows before dropping `1 → 2`. | `src/core/pacer.js:24-69`, `src/ui/perfMonitor.js:46, 71, 90-109` | Restores true `10.42 ms` 144 Hz on-time threshold (was `9.09 ms`), eliminates fake `100% → 19% → 59% → 80%` readout crashes, stops 0.8 s bursts from locking 72 Hz for 30 s. | Low / Very Low |
| **4** | **Isolate `.mg` mounted panel, `.wpn-hitmarker`, and `.hud-wp` compositor layers:** add `contain: layout style paint; will-change: transform;` to `.mg` and throttle `.mg__heat`/`.mg__belt` updates to `transform: scaleX(...)` on their own promoted `will-change: transform` child (so `rounds.textContent` doesn't repaint the whole `.mg` panel); remove `scale(...)` changes from `.hud-wp` per-frame `transform` when `hd` hasn't changed (`waypoint.js:146-150`: quantize `scale` to `0.02` steps, not `0.001`); give `.wpn-hitmarker` `will-change: transform, opacity` and avoid toggling `.is-head`/`.is-kill` `width`/`height` (use `transform: scale()` or pre-colored child spans). | `src/ui/mountedPanel.js:11-26, 69-74`, `src/weapons/hitmarker.js:4-16, 50-58`, `src/ui/waypoint.js:146-151` | Eliminates **`393` Layouts + `616` Dawn flushes** (max `7.30 ms` stall) during Military MG fire and **`134` Dawn flushes** from recoil-driven waypoint scaling. | Low / Very Low |
| **5** | **Batch zombie skinning / reduce per-zombie draw calls & bone texture uploads (Military 36z CPU bottleneck):** in `trace_mg_36z`, `render (draw submit)` is **`4.38 ms` CPU** (`BeginMainFrame` `6.23 ms` avg, `961` calls, `~137` per-`SkinnedMesh` `FloatType` bone textures uploaded via `texSubImage2D` every frame). Merge multi-mesh zombie characters into 1 `SkinnedMesh` per character (or share one `Skeleton` across sub-meshes + throttle `skeleton.update()` to match `mixerEvery` in `zombie.js` — currently `SkinnedMesh` still uploads `boneTexture` every frame even on frames where `mixer.update` was skipped!). | `src/enemies/zombie.js:53-60, 680-683` (in `enemies/index.js`), `src/enemies/assets.js` | Cuts Military 36z `render (draw submit)` CPU from **`~4.4 ms → ~2.0–2.5 ms`** and saves ~100 bone-texture uploads/frame, giving >2 ms CPU margin at 144 Hz. | Medium / Low |
| **6** | **Eliminate per-shot GC churn + disconnect `StereoPannerNode`:** reuse `_acc`, `_lines`, `_groups`, `_exclude`, `_hitInfo`, and pooled `Vector3`s in `shoot()` / `traceShot()`, avoid `.clone()` in `traceWorld()` and `takeDamage()` payloads, and disconnect `out` (`StereoPannerNode`) in `weapons/audio.js:135`. | `src/weapons/index.js:568-583, 629-773`, `src/weapons/audio.js:126-135` | Cuts `MinorGC` frequency during sustained fire (`11 → ~2` per 3 s, removes `0.4–0.8 ms` jitter spikes). | Low / Very Low |

### Part B — Visual / Budget Trade-Offs (Needed to Hold 144 Hz in Boss Fight & Heavy Zombie Floods)

| Rank | Fix | File & Line | Expected Effect | Visual Cost |
|---:|---|---|---|---|
| **7** | **Campfire cube shadow refresh rate / LOD in Survivor Camp (Boss Fight):** Boss Fight + 16z with ZERO DOM still averages `7.85 ms` (`86.9%` on time at 144 Hz) because the 6-face `512²` campfire `PointLight` shadow runs every single frame alongside Moon (`2048²`) + Flashlight (`1024²`). Throttle campfire shadow map updates to every 2nd or 3rd frame (`autoUpdate = false; needsUpdate = true` on `frame % 3 === 0` — camp props are static, only zombies move!) or disable campfire shadow on `high` (keep on `ultra`). | `src/world/fire.js:291-292`, `src/world/settings.js:81` | **−0.8 to −1.2 ms** steady-state GPU in Survivor Camp / Boss Fight; pushes Boss Fight + 16z under the `6.944 ms` 144 Hz budget (`84% → >97%` on time). | Subtle (3-frame shadow cadence on campfire) to moderate (off) |
| **8** | **SMAA `MEDIUM` (was `HIGH`) + downscale `arc` / `fn502` 2048² view-model textures to `1024²`:** `SMAA HIGH → MEDIUM` was measured at **`−0.68 ms`** GPU across every scene (doubling 144 Hz headroom from `0.9 ms` to `1.6 ms`), and resizing the 12 `2048²` VM textures saves `~150 MB` VRAM (reduces Metal memory pressure when many Chrome tabs are open). | `src/core/postfx.js:86`, `public/models/weapons/scifi_pistol.glb`, `fn502.glb` | **`−0.68 ms` GPU everywhere** + `−150 MB` GPU memory. | Very subtle (minimal aliasing difference at `2560×1216`) |
| **9** | **Cap `muzzleLight` distance to `14–16 m` (and convert `pistol`/`fn502`/`ak` VM materials from `MeshPhysicalMaterial` to `MeshStandardMaterial`):** trims lit-fragment coverage from `53% → ~38%` and simplifies VM fragment shaders. | `src/weapons/defs/ak74m.js:83`, `benelli.js:84`, `sniper.js:81`, `weapons/mounted.js:50`, `viewmodel/common.js:55` | **−0.1 to −0.2 ms** during full-auto / MG fire + fewer shader variants. | Subtle (less distant tree illumination from muzzle flash) |

---

## 6. What the F4 Session Recorder (`src/ui/perfMonitor.js`) Should Capture Next

Currently (`perfMonitor.js:178-190`), F4 records `t, frame, cpu, <systems>, calls, tris, programs, textures, zombieCount, divisor` plus gameplay events. That could NOT distinguish between a **GPU/Metal backpressure stall**, a **Skia Graphite/Dawn DOM raster stall**, a **pacer `165 Hz` misdetection**, or a **V8 GC pause** in the owner's real sessions! Add these lightweight columns & metadata fields:

1. **Pacer & cadence truth (per frame):**
   - `rawRafDt` (actual unfiltered gap between rAF callbacks, even skipped ones — exposes true monitor Hz vs `pacer.hz` misdetection).
   - `pacerHz` and `pacerProbing` (0/1) alongside `divisor`, plus a `pacer:switch` event (`{ from, to, reason, frac }`) so divisor flips and probe-up drops are immediately visible on the timeline.
2. **Shooting / scene state flags (per frame, 1 byte each):**
   - `muzzleLightOn` (`effects.light.intensity > 0 ? 1 : 0`) and `visibleZombies` (`zombies.stats().visible`, distinct from total alive `zombieCount` — tells you whether zombies were actually in the frustum!).
   - `activeShadowLights` (count of shadow-casting lights with `autoUpdate` / `needsUpdate` this frame: e.g. `2` at Spawn, `3` at Generator/Military/Boss).
3. **Browser / DOM / GC / memory health (per frame or event):**
   - `domWrites` (optional counter of HUD mutations that frame: crosshair gap, weapon pips, hitmarker, mounted panel, perfMonitor paint) + `perfPainted` (`0/1` on the 500 ms frames where `perfMonitor` runs `innerHTML` + canvas draw).
   - `heapMB` (`performance.memory?.usedJSHeapSize / 1048576`) so V8 Minor/Major GC drops (`dHeapMB < 0`) correlate directly with long frames.
   - `LoAF` / `LongAnimationFrame` entries via `PerformanceObserver({ type: 'long-animation-frame', buffered: false })` (available in Chrome 123+): captures **`renderStart`, `styleAndLayoutStart`, `blockingDuration`, and `scripts`** for any frame `> 50 ms` — directly exposing Blink Style/Layout/Paint/Compositor stalls from real owner sessions without needing DevTools open!
4. **Session header metadata (`recStop`, lines 197-202):**
   - `window.screen.width/height`, `document.visibilityState`, `gpuRenderer` (`WEBGL_debug_renderer_info`), `pacer.hz` vs `rawMedianHz`, `audioContextState`, and `prewarmMs`.
