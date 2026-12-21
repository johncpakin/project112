# Weapons — assets, licences, rig notes

The campaign uses the [Blackwood models](blackwood/README.md) with [animator-made movement on one shared pair of hands](#animated-reloads). The model viewer offers five more for testing. Tap 4 again in the normal game to cycle slot 4. The following source and licensing notes document the earlier seven-model set, available with `?arsenal=legacy`. The new models reuse the sound and gameplay families.

## Animated reloads

Every campaign gun keeps its own Blackwood model. One shared pair of hands holds all of them, and the movement comes from animators. Only the joints' movement is taken from each source: its gun and arms are not in the game.

- **Hands:** `public/models/weapons/hands/hands.glb`, from [sawnoff animated](https://sketchfab.com/3d-models/sawnoff-animated-806f8327bed34fc3b0e3911d01f0566d) by [DJMaesen (bumstrum)](https://sketchfab.com/bumstrum), CC BY 4.0. Rescaled, arms only.
- **Movement:** one file per gun in the same folder.

| Gun | Movement from | Author | Licence |
|---|---|---|---|
| Trail Pistol, AK, Watchtower | The Cransh packs described below | [Cransh](https://sketchfab.com/ccransh) | CC BY 4.0 |
| Ember | [Desert Eagle, First Person Animations](https://sketchfab.com/3d-models/desert-eagle-first-person-animations-09a213d8510a42d1b747135e85712eff) | [1Matzh](https://sketchfab.com/1Matzh) | CC BY 4.0 |
| Uzi, P90 | [UZI, First Person Animations (2026 Remake)](https://sketchfab.com/3d-models/uzi-first-person-animations-2026-remake-73266e9f1eb949b69a3ab11d8f636048) | [1Matzh](https://sketchfab.com/1Matzh) | CC BY 4.0 |
| MP5 | [FPS Animations LowPoly MP5](https://sketchfab.com/3d-models/fps-animations-lowpoly-mp5-568f00dd76944baaa5eae1a1cc871423) | [Cransh](https://sketchfab.com/ccransh) | CC BY 4.0 |
| M4A1 | [M4 FPS Weapon Animations Pack v.1](https://sketchfab.com/3d-models/m4-fps-weapon-animations-pack-v1-662fc74dda2646cfb48fc610705768ef) | [BarcodeGames](https://sketchfab.com/barcodegames) | CC BY 4.0 |
| Auto | [FPS Arms saiga animations remake](https://sketchfab.com/3d-models/fps-arms-saiga-animations-remake-74e30b71e4a049b2a82b9d18f58e623c) | [Cransh](https://sketchfab.com/ccransh) | CC BY 4.0 |
| Pump | [FPS Arms remington (shotgun)](https://sketchfab.com/3d-models/fps-arms-remington-shotgun-e68ef617fe8a48cca8610d016ffd5881) | [Cransh](https://sketchfab.com/ccransh) | CC BY 4.0 |
| Double Barrel, Garand | [sawnoff animated](https://sketchfab.com/3d-models/sawnoff-animated-806f8327bed34fc3b0e3911d01f0566d) | [DJMaesen (bumstrum)](https://sketchfab.com/bumstrum) | CC BY 4.0 |

No animated P90 or Garand with a usable licence was found, so theirs are adapted. The P90 uses the Uzi's reach over the top. The Garand uses the double barrel's shell push, tipped over to press down.

How `tools/retarget` works:
1. `donors.mjs` reads the joints of each source pack (`assets/raw/weapons/packs`, not in the repository).
2. `core.mjs` copies every bone's direction onto the shared hands and lands the fingertips where the animator had them.
3. `bake.mjs` moves the hand so it holds our magazine, fore-end or handle instead of the source gun's. `touch.mjs` presses the fingertips onto our surfaces.
4. `guns.mjs` holds the settings for each gun. `src/weapons/viewmodel/acted.js` puts the prop, hands and movement together in the game.

- **Rebuild:** `node tools/retarget/bake.mjs [hands] [gun ids]`.
- **Look:** `PAGE=hands-sheet node tools/models/shoot-sheets.mjs OUTDIR "ak|gun=ak&clip=reload_full&view=left"`.
- **Check:** `node --test tools/animated.test.mjs` and `node tools/weapons_live.mjs OUTDIR`.
- **Compare:** `?arsenal=blackwood` brings back the hand-solved reloads and the earlier arms.

## Previous models

Status: sourced 2026-12-11; five Cransh arms+gun packs added the same day (§1b). Everything runtime lives in
`public/models/weapons/` and `public/audio/weapons/`; raw downloads and build artefacts are in `assets/raw/weapons/`.
Build scripts: `tools/weapons_*.py` (Blender 5.2.1 headless; see the header of each one) and, for the Cransh
packs, `tools/weapons_cransh_build.mjs` (Node + `@gltf-transform/cli`, **no Blender** — see the warning in §1).
Previous weapon list, keys and mechanics: §1c. ADS / sight alignment: §1d.

## TL;DR — what to use

| File | What | Size | Use it for |
|---|---|---|---|
| `public/models/weapons/fps_pistol.glb` | **PRIMARY.** Animated FP arms + Springfield XD pistol, skinned (81 joints), 5 clips | 3.9 MB | The view-model. Clips: `idle`, `walk`, `fire`, `reload_easy`, `reload_full` |
| `public/models/weapons/ak74m.glb` | Cransh AK-74M arms rig, 85 joints, 8 clips | 5.3 MB | `ak` (full-auto rifle), §1b |
| `public/models/weapons/smg.glb` | Cransh SMG arms rig, 83 joints, 8 clips (incl. draw/run/inspect) | 5.0 MB | `smg`, §1b |
| `public/models/weapons/benelli_m4.glb` | Cransh Benelli M4 rig (sleeve + glove arms), 60 joints, 8 clips | 5.4 MB | `shotgun`, §1b |
| `public/models/weapons/sniper.glb` | Cransh bolt-action scoped rifle rig, 79 joints, 6 clips | 4.0 MB | `sniper`, §1b |
| `public/models/weapons/fn502.glb` | Cransh FN 502 Tactical (.22) rig, 63 joints, 5 clips (no idle) | 4.0 MB | `fn502`, §1b |
| `public/models/weapons/pistol.glb` | 9mm (Glock-style) pistol, split into animatable nodes, no arms | 1.9 MB | Gun-only fallback, world pickup, or code-animated view-model |
| `public/models/weapons/scifi_pistol.glb` | Sci-fi pistol (owner's favourite), split into parts, no arms | 2.8 MB | Alternative skin / later weapon |
| `public/models/weapons/pistol_fallback.glb` | CC0 1911-style pistol, separate parts | 0.4 MB | Licence-free fallback |

**Coordinate conventions** for `pistol.glb`, `scifi_pistol.glb` and `pistol_fallback.glb`: metres;
barrel/fire direction **−Z**; up **+Y**; right **+X**; root node `Pistol` with its origin at the
**grip centre**. `fps_pistol.glb` uses its own rig space. To place it, see "fps_pistol.glb → camera" below.

---

## 1. fps_pistol.glb (primary, animated arms + pistol)

**Source:** "FPS pistol animations" by **Cransh**:
https://sketchfab.com/3d-models/fps-pistol-animations-0d7a343dcb6f401197a73c91aee93f6d
(licence embedded in the GLB: CC-BY-4.0). The owner downloaded it from Sketchfab; the raw files are
`assets/raw/weapons/fps-pistol-animations/fps_pistol_animations_{1k,full}.glb`.

The author credits these upstream models:
- Hands: "FP Arms" by **bumstrum**.
- Pistol: "Springfield Armory XD Mod.2 Sub-Compact" by **raimeiyonke**,
  https://sketchfab.com/3d-models/springfield-armory-xd-mod2-sub-compact-7e635c86995b4d27b76bfe3bb45e4bc1 (CC-BY).

> **⚠ LICENCE CAVEAT: the arms may be non-commercial.** The arms mesh in this file has exactly
> **14,852 tris**, which is the face count of bumstrum's "FP Arms"
> https://sketchfab.com/3d-models/fp-arms-8416c380544949bb9b224278819cbe6b. That model is
> **CC BY-NC 4.0**. bumstrum also has CC-BY arms (e.g. `06ee1407117d4e5ab343becb4ee44bb6`, 9,860 tris;
> `e3c42c05b22944e5839deb8e003f0987`, 7,240 tris), but neither matches. Cransh's page says CC-BY, but
> treat the arms as **NC** until confirmed. That is fine for a free or non-commercial game. If the game is
> ever sold, swap the arms or get permission from bumstrum.

**Credit text (put in the credits screen):**
> "FPS pistol animations" by Cransh (https://sketchfab.com/ccransh), CC BY 4.0. Arms: "FP Arms" by bumstrum
> (https://sketchfab.com/bumstrum), CC BY-NC 4.0. Pistol: "Springfield Armory XD Mod.2 Sub-Compact" by
> raimeiyonke (https://sketchfab.com/raimeiyonke), CC BY 4.0. Modified (converted / renamed / markers added).

### What changed vs the raw 1k file
Built with `tools/weapons_glb_patch.py`, then `gltf-transform metalrough`, then `gltf-transform webp --quality 88`.
The spec is `assets/raw/weapons/fps-pistol-animations/build/patch_spec.json`.
- **Clips renamed:** `idle`, `walk`, `fire`, `reload_easy`, `reload_full`.
- **Markers added:** empty nodes `Muzzle` and `Ejection`, both children of bone node `PBody_058`.
- **Materials converted** from `KHR_materials_pbrSpecularGlossiness` (three.js no longer supports it) to
  metal/rough, adding `KHR_materials_specular` and `KHR_materials_ior`, which three handles.
- **Textures:** WebP, 1024² (9 images). `EXT_texture_webp` is required; all current browsers support it.
  - I kept the 1k set. At hip-fire framing the gun covers less than ~15% of the screen and looked fine
    in the renders.
  - If the arms look soft up close, the full file has bigger maps. Rerun the same pipeline on
    `fps_pistol_animations_full.glb` and add `gltf-transform resize --width 2048 --height 2048`.
- Skeleton, skin, meshes and animation data are otherwise byte-identical. 32,670 tris.

### Structure
- **Meshes** (all skinned to one skin, 81 joints):
  - `arms_arms_0`: arms, material `arms`.
  - `xd_frame_Material_0`: pistol frame + barrel, 100% bound to `PBody_058`.
  - `xd_frame.001_Material_0`: **slide**, 100% bound to **`Rif_059`**.
  - `xd_frame.002_Material_0`: **magazine**, 100% bound to **`Pmag_061`**.
- **Gun bones:**
  - `PBody_058`: pistol body/frame; parent of `Rif_059` (slide) and `Trigger_060`.
  - `Pmag_061`: magazine. It is a sibling of `PBody_058`, so it can leave the gun.
  - `IK_Hand_Cntrl_L/R`, `Hand_L/R` and finger bones `Bone_L/R.0xx`.
  - `Head_Cam_014`: camera reference. **No clip animates it.**
- **Scale:** the node chain nets out to 1.0, so the rig is in **metres**. The proportions are the usual
  FPS cheat, not life-size: upper arm 0.195 m and forearm 0.200 m (real ≈ 0.30/0.27), while the gun is
  ~0.20 m long × 0.22 m tall incl. magazine (a real XD sub-compact is ≈ 0.16 × 0.12). It reads correctly
  from the eye point. Don't rescale it.

### fps_pistol.glb → camera (three.js camera looks −Z, +Y up)
In the GLB's scene space, `Head_Cam` rests at **(0, 0.2158, 0)** with an **identity** orientation, and
the arms and gun extend toward **+Z**. So the rig "looks" down +Z; turn it 180° about Y:

```js
const rig = new THREE.Group();
rig.add(gltf.scene);
rig.rotation.y = Math.PI;              // rig faces -Z like the camera
rig.position.set(0, -0.2158, 0);       // Head_Cam -> camera origin
camera.add(rig); scene.add(camera);    // view-model follows the camera
// camera.near should be ~0.01 (shoulders sit right at the eye point)
```
Resulting camera-space positions at `idle` t=0:
- Gun body: (0.079, −0.244, −0.350).
- **Muzzle:** (0.034, −0.122, −0.520).
- **Ejection:** (0.040, −0.056, −0.402).

The gun sits centre-right and low, angled slightly inwards. This is the author's framing; nudge
`rig.position` for taste (e.g. +0.03 y to raise it). The arms use `doubleSided` materials and the
shoulders start at the eye, so keep `near` small or render the view-model in a separate pass.
Bullets/raycasts should come from the camera centre. Use `Muzzle` only for flash/tracer origin.

**Markers.** These are child nodes of the bone `PBody_058`, so they follow every clip. Get them with
`gltf.scene.getObjectByName('Muzzle')` and `.getWorldPosition()`.
- `Muzzle`, PBody-local (0, 0.168, 0.132): barrel crown, bore centre (verified in renders).
- `Ejection`, PBody-local (−0.012, 0.198, 0.0): over the ejection port, right side. The shell should be
  thrown toward PBody −X (screen right) and up.
- PBody-local axes: **+Z = muzzle direction**, +Y = up the grip toward the slide, −X = the gun's right side.

**Slide** = bone `Rif_059`. In PBody-local space it moves along **−Z (rearward)**:
- `fire`: 42 mm back.
- `reload_full`: starts locked back at 50 mm.

**Trigger** = bone `Trigger_060`. It has channels but **never actually rotates** in any clip.
If you want a trigger pull, rotate it in code; PBody-local X is its hinge axis.

### Clips (all LINEAR, authored at 60 fps)
| clip | dur (s) | loop? | events (s) | blends with idle? |
|---|---|---|---|---|
| `idle` | 1.983 | **loop** (end = start) | — | — |
| `walk` | 0.650 | **loop** (end = start) | — | start/end differ from idle by ≤0.9°/3.7 mm, so crossfade ~0.15 s |
| `fire` | 0.233 | one-shot | **shot at 0.000** (slide fully back at 0.008–0.07, home by 0.100); recoil settles by 0.233 | yes: starts and ends on the idle pose |
| `reload_easy` (tactical, round chambered) | 1.317 | one-shot | gun tilts 0–0.25; **mag release / mag leaves 0.29**; mag far away by ~0.45 (it is thrown off-screen, ~0.6 m); **new mag seats 1.10**; back to idle by ~1.30 | yes: starts and ends on idle |
| `reload_full` (empty) | 1.650 | one-shot | **starts with slide locked back** (50 mm); **mag leaves 0.29**; **new mag seats 1.10**; **slide release / slide slams home 1.33–1.35**; idle by 1.65 | ends on idle; **start does NOT match idle** (slide open) |

Notes:
- **Only one magazine exists.** In both reloads the same `Pmag` bone flies away (~0.55–0.6 m, out of
  view) and comes back as "the new mag". If you want a falling mag, spawn a separate prop at the
  mag's world transform at 0.29 s.
- **Empty gun:** after the last shot, hold the slide open so `reload_full` starts seamlessly. Either
  freeze `fire` at ~0.04 s, or add 0.048 m to `Rif_059` along its parent's −Z in code. Otherwise the slide
  snaps open on the first frame of `reload_full`.
- Suggested sound sync:
  - `fire`: shot @0.00, optional shell-hit-ground @~0.45 (after clip end).
  - Reloads: mag-out @0.29, mag-in @1.10.
  - `reload_full` only: slide-release @1.33.

### Renders (CPU-skinned exactly like three.js, from the Head_Cam eye point, 70° vertical FOV)
`assets/raw/weapons/fps-pistol-animations/build/`:
- `headcam_idle_0.00s.png`, `headcam_fire_0.04s.png`, `headcam_reload_easy_0.45s.png`,
  `headcam_reload_full_1.20s.png`: the Muzzle (red) and Ejection (green) markers are drawn as dots.
- `topdebug_headcam_idle_0.00s.png`, `topdebug_headcam_fire_0.04s.png`: top-down orthographic views
  that verify the marker positions.
- `rig_analysis.json`: full per-clip sampled data (slide/mag offsets, events).

Re-render: `FPS_SHOTS="idle@0,fire@0.04" Blender -b --python tools/weapons_fps_rig_render.py -- <glb> <outdir>`.
Re-analyse: `tools/weapons_fps_rig_analyze.py`.

> Blender gotcha: Blender 5.2's glTF importer **breaks this rig's arm skinning** (the arms explode
> to ~7 m), while the gun parts import fine. The data itself is valid: a numpy CPU skin per the glTF
> spec gives sane arms. three.js's GLTFLoader computes the same thing, so don't round-trip this file
> through Blender. That is why the patch is done at JSON level.

---

## 1b. Cransh arms+gun packs: ak74m.glb, smg.glb, benelli_m4.glb, sniper.glb, fn502.glb

All five are by **Cransh** (https://sketchfab.com/ccransh), **CC BY 4.0** (embedded in each GLB's `asset.extras`).
Raw downloads: `assets/raw/weapons/cransh/<pack>/`. Four of them use the same bumstrum "FP Arms" mesh as §1
(14,852 tris, same **NC caveat**); the Benelli pack has different arms (a sleeve + "hardknuckle" glove set).

**Credit text:**
> "FPS AK-74m animations", "SMG FPS Animations", "FPS Benelli M4 Animations", "FPS animations sniper rifle",
> "FPS animations FN 502 Tactical" by Cransh (https://sketchfab.com/ccransh), CC BY 4.0. Arms (all but the Benelli
> pack): "FP Arms" by bumstrum, CC BY-NC 4.0 (see §1). Modified (rescaled, renamed clips, markers added, textures
> resized/converted).

Sources: https://sketchfab.com/3d-models/fps-ak-74m-animations-94be8385c402474cacd39bc096c6ca14 ·
https://sketchfab.com/3d-models/smg-fps-animations-ca37ea9148dc4fcc9cc632175d311b23 ·
https://sketchfab.com/3d-models/fps-benelli-m4-animations-225a62190f6043ca975eaa2798ab7e2c ·
https://sketchfab.com/3d-models/fps-animations-sniper-rifle-c15ae8393d824f5b929e3f69691cdd31 ·
https://sketchfab.com/3d-models/fps-animations-fn-502-tactical-dad2ee1250054a63adaa81918887c0fe

### Build (`node tools/weapons_cransh_build.mjs [ak smg shotgun sniper fn502]`, ~30 s for all five)
Per-pack spec at the top of the script. Pipeline (skeleton, skins, IBMs and animation keys are not edited):
1. FN 502 only: `gltf-transform metalrough` (the pack is spec/gloss, which three.js no longer reads).
2. JSON patch: root `Sketchfab_model` matrix rescaled (AK x0.502, SMG x0.505: Sketchfab had auto-scaled them x1.99;
   Benelli x0.0282, see below) · clips renamed · `Muzzle` / `Ejection` empties added under the gun bone ·
   authoring empties `Camera` / `Sun` / `Area` detached · unused `TEXCOORD_1/2` dropped · images named `arms_*` / `gun_*`.
3. `resize` gun textures <= 2048, arms <= 1024 (all packs except the FN are 1024 already; the FN's 4k maps -> 2k gun / 1k arms).
4. `resample --tolerance 1e-5`: drops only redundant (constant / linear) keys — 4.7 MB -> 0.77 MB of animation for
   the AK. Measured: max bone position deviation vs the un-resampled file over 23 samples of every clip =
   **0.15 mm** (AK), 0.27 mm (SMG), 0.03 mm (Benelli).
5. `prune --keep-leaves` (keeps the markers), `webp --quality 88`.
Intermediates go to `assets/raw/weapons/cransh/_build/` (deleted after the build; ADS check crops are kept in `_build/ads_check/`).

**Benelli quirk (fixed in the build):** the three meshes skinned to `Main_054` (gun, sight, shell in the tube) store
their vertex positions in **cm while the skin is in m**, so three.js (and any spec-following viewer) draws the gun
~100x too big. The build multiplies those POSITION accessors by 0.01 (verified in a side render: the grip lands in
the right hand, the fore-end in the left). Nothing else is touched. The rig itself is in odd units (upper arm 11.28);
x0.0282 makes the hand spacing match the AK rig (0.481 m at idle t=0): gun 1.04 m long, upper arm 0.32 m.

### Measuring tools
- `tools/weapons_lab.html` + `tools/weapons_lab.js`: three.js page (serve with `npx vite --port 5188 --bypass-lock`,
  open `/tools/weapons_lab.html`) exposing `window.lab`: load a GLB, pose any clip at any time, bone world
  transforms, skinned-vertex boxes/profiles in any bone's frame, renders from a candidate eye with marker dots.
- `tools/weapons_cdp.mjs <url> <steps.json>`: one headless-Chrome session running eval / screenshot steps (used for
  every measurement and screenshot in this section).

### Eye point (camera) per rig
The rigs look down **+Z**, +Y up; the runtime turns them 180° about Y and puts `def.rig.eye` at the camera origin
(`base.position = (eye.x, -eye.y, eye.z) + view.hipNudge`). In the bumstrum rigs the two shoulder bones
(`Arm_L_02` / `Arm_R_08`) start at **(0, 0.2158, 0)** — exactly `Head_Cam` in the pistol and AK rigs — so that is the
rig's eye. Each pack also contains the author's presentation `Camera` node (FBX camera, looks +Z); from Head_Cam
the rifles looked cramped (dust cover / scope filling the lower right), so the authored camera is used:

| def | eye (GLB space, m) | from | notes |
|---|---|---|---|
| `ak` | (0, 0.2367, -0.0792) + hipNudge (0.018, -0.012, 0) | authored Camera (Head_Cam is 2.1 cm lower, 7.9 cm closer) | |
| `smg` | (0, 0.2367, 0.0011) | authored Camera | |
| `sniper` | (0.02, 0.265, -0.15) | authored Camera (0, 0.2408, -0.0929) moved up 2.4 cm / back 5.7 cm / left 2 cm | scope crowded the view |
| `fn502` | (0, 0.1691, -0.1258) | authored Camera | pistol framing like the XD |
| `shotgun` | (0.09, 0.975, -0.08) | **derived**: no camera / Head_Cam in the pack. Candidate grid rendered from the idle pose; chosen so the gun sits lower-right with the rib under the eye and the cut end of the left sleeve stays behind the camera (eyes further back show it) | |

Screens of every gun (hip / fire / ADS / reload) were checked in game; see the report for paths.

### Bones, markers, sights (gun-bone-local; "right" = the gun's right side)
| def | gun bone | axes (local) | slide/bolt | Muzzle | Ejection | ADS sights (rear -> front) |
|---|---|---|---|---|---|---|
| `ak` | `PBody_058` | +Y muzzle, -Z up, -X right | `Rif_059` (carrier + handle); `Pmag_062` seated mag, `Pmag2_063` spare in the hand | (0, 0.7263, 0.0019) brake crown | (-0.016, -0.02, -0.03) | rear leaf top (0, 0.06, -0.0705) -> front post tip (0, 0.59, -0.0705) |
| `smg` | `PBody_058` | +Z muzzle, +Y up, -X right (as the pistol) | `Rif_059` charging handle (left side); `Pmag_061`, `Pmag_2_062` | (0, 0.1502, 0.3389) | (-0.016, 0.165, 0.03) | rear notch walls (0, 0.1977, -0.1) -> post tip (0, 0.1959, 0.139) |
| `shotgun` | `Main_054` (0.322 m / unit) | +Y muzzle, -Z up, -X right | `Slider_055` bolt, `Load_056` lifter, `Shell_058` hand shell | (0, 1.535, -0.008) barrel crown | (-0.05, 0.02, -0.03) | rear notch/dots (0, -0.51, -0.103) -> blade tip (0, 1.39, -0.1192) |
| `sniper` | `Body_057` | bone tilted ~38° to the barrel: barrel axis (0, 0.848, 0.531) from a PCA of the gun's vertices | `Bolt_059`, `Mag_060` | (0.0001, 0.6272, 0.3544) can crown | (-0.015, 0.2, 0.03) | scope eyepiece (0, 0.1846, -0.0903) -> objective (0, 0.3254, 0.022) |
| `fn502` | `Main_057` | -Y muzzle, +Z up, -X right | `Slide_058`, `Hammer_060`, `Mag_061` | (0, -0.0646, 0.0265) thread protector | (-0.009, 0.03, 0.035) | rear ear tops (0, 0.165, 0.0576) -> post tip (0, -0.026, 0.0549), measured on the **slide** vertices |

Muzzle = centre of the front-most 6 mm slice of gun-bone vertices; checked in side renders. Sight points = vertex
maxima of the sight blades (see §1d for how they were verified).

### Clips and event times (clip seconds; measured from mag / bolt / shell bone motion relative to the gun bone at 60 Hz)
| def | clip | dur | events |
|---|---|---|---|
| `ak` | `idle` 1.982 loop · `walk` 0.982 · `run` 0.398 · `draw` 0.648 | | |
| | `fire` | 0.315 | shot 0; carrier back 118 mm at 0.05, home by 0.15 |
| | `reload` (tactical) | 2.648 | mag out 1.12 (the new mag knocks the old one out), **mag seated 1.87** |
| | `reload_alt` (tactical) | 2.815 | mag out 0.95, seated 2.23 |
| | `reload_full` (empty) | 3.498 | mag out 1.12, seated 1.87, **charging handle back 2.47, released 2.58** |
| `smg` | `idle` 1.648 · `walk` 0.732 · `run` 0.482 · `draw` 0.648 · `inspect` 7.265 (bolt 4.47 / 6.03) | | |
| | `fire` | 0.315 | shot 0; bolt 87 mm back at 0.05 |
| | `reload` | 3.948 | mag out 0.72, seated 2.69 (game plays it x1.3) |
| | `reload_full` | 4.398 | mag out 0.72, seated 2.69, handle back 3.28, released 3.55 (x1.3) |
| `shotgun` | `idle` 2.983 · `walk` 0.983 · `run` 0.483 | | |
| | `fire` | 0.65 | shot 0; bolt back 0-0.067, home 0.15 |
| | `fire_last` | 2.15 | shot 0; **bolt locks back** (stays back to the end) + last-round check |
| | `reload_one` / `reload_one_alt` | 1.65 / 1.867 | shell pushed into the tube **0.70 / 0.89** (game plays them x1.3) |
| | `reload_full` | 7.067 | starts bolt-open; 7 shells in at 0.70, 1.52, 2.36, 3.18, 4.02, 4.86, 5.68; **bolt release 6.17** |
| `sniper` | `idle` 3.0 · `walk` 1.25 (no run / draw) | | |
| | `fire` / `fire_scoped` | 1.667 | shot 0; **bolt open/back 0.60-0.65, forward 0.92, locked 0.98** |
| | `reload` | 3.167 | mag out 0.75, seated 2.2 |
| | `reload_full` | 4.75 | bolt back 0.70, mag out 1.65, seated 3.15, bolt forward 3.98 |
| `fn502` | `walk` 1.317 (frame 0 held as idle) · `run` 0.65 | | |
| | `fire` | 0.483 | shot 0; slide 47 mm back at 0.05, home 0.18 |
| | `reload` | 1.983 | mag dropped 0.23, seated 1.30 |
| | `reload_full` | 2.983 | mag 0.23 / 1.30, slide racked 1.85, released 2.03 |

All clips start and end near the idle pose. The fire clips are played **additively** (delta from their first
frame), so they layer over idle/walk and restart cleanly at 600-860 rpm.

## 1c. In-game weapons (defs in `src/weapons/defs/`)
| key | id | mode | mag | damage | notes |
|---|---|---|---|---|---|
| 1 | `pistol` | semi 400 rpm | 15 | 34 | unchanged (owner-tuned) |
| 2 | `arc` | semi 140 rpm | 8 | 72 | unchanged |
| 3 | `fn502` | semi 600 rpm cap | 15 | 22 | .22, quiet (alert radius x0.7) |
| 4 | `smg` | auto 860 rpm | 30 | 20 | wide hip spread, x0.18 in ADS |
| 5 | `ak` | auto 600 rpm | 30 | 30 | recoil climbs 8.5 %/shot (max x1.68) + drift; tactical reload picks `reload` / `reload_alt` |
| 6 | `shotgun` | semi 240 rpm | 7+1 | 8 x 14 | pellet cone 0.042 rad, falloff 15-40 m to x0.25; shell-by-shell |
| 7 | `sniper` | bolt (1.15 s) | 5 | 150 | headshot always kills, passes through 2 zombies (x0.75 each), scope |

Mechanics in the core (`src/weapons/index.js`), all data-driven from the def: `fireMode` semi/auto/bolt (auto keeps
an exact average rate at any frame rate) · `pellets` + `pelletSpread` with one grouped `takeDamage` per (zombie, body
part), one blood burst per zombie and one hit-marker per shot · `penetration` by repeated raycasts · `headshotKills` ·
`reload.type: 'shell'` (per-shell loop, firing interrupts it; `full` clip from an empty bolt-locked gun that
crossfades to the bolt release when interrupted / out of reserve) · per-def `rig` (eye, bones, clip names, run clip,
draw clip, bolt hold-open pose sampled from a clip, fire_last, idle-from-walk) · `fireEvents` (bolt foley timed to
the fire clip) · `scope` (FOV zoom, DOM overlay `src/weapons/scope.js`, sway, view-model hidden) · recoil `climb` /
`drift` · per-weapon voice caps and tail throttling in the audio. Inventory: `weapons.list` (owned, slot order),
`weapons.all`, `unlock(id)`, `lock(id)`, `isOwned(id)`; non-starting weapons load in the background after boot.
Debug (headless tests): `weapons.debug.enable()`, `setAds(bool)`, `holdFire(ms)`, `click()`, `reload()`,
`sightError(ms)`, `sightPx()`, `loadAll()`.

## 1d. ADS / sight alignment (all seven guns)
Hitscan comes from `player.getAimRay()` = the camera centre; the crosshair and every sight picture must sit there.
- **Sight line:** ADS rotates the view-model so (front - rear) is parallel to camera -Z and translates it so the line
  passes through the camera axis, rear point `adsRearSightDist` in front of the eye (`viewmodel/common.js` `solveAds`).
  The view-model's own FOV only scales clip-space x/y about the centre and its depth trick only touches z, so the
  centre is shared with the world camera (checked; no off-centre projection, no post effect moves pixels).
- **Pose:** the solve is made on the idle t=0 pose; as ADS comes in, idle/walk/run blend to a 1-frame still of that
  exact pose (`ads_still`), so idle breathing / walk can't drift the sights. Procedural look-sway, bob, strafe tilt,
  breathing and jump dip are scaled by `config.ads.swayScale` / `breathScale` = 0 in ADS; only the recoil-kick springs
  move the sights, and they return exactly to centre.
- **Shots:** the aim ray is now taken **before** the shot's own camera recoil is added (it used to be taken after,
  so every round left ~1° high on the pistol, more on the big guns — the "shots don't go down the sights" bug).
- **Measured** (`weapons.debug.sightError(2000)`, px at 1920x1080, max over 2 s of ADS idle and again after a shot
  settled; projection = camera projection x view-model FOV scale):

| gun | before: idle / after a shot (rear, front) | after |
|---|---|---|
| pistol | 3.4, 2.8 / 1.7, 0.8 (+ the 1.2 mm sight "lift" put the post ~2 px low) | 0.0 / 0.0 |
| arc | 2.2, 1.6 / 1.7, 1.2 | 0.0 / 0.0 |
| fn502 | 1.3, 0.8 / 1.1, 0.7 + **sights measured on the frame, not the slide: aim point ~43 px under the notch** | 0.0 / 0.0 |
| smg | 1.5, 1.1 / 2.2, 0.7 + post tip ~4 px low | 0.0 / 0.0 |
| ak | 3.7, 3.4 / 0.8, 0.7 | 0.0 / 0.0 |
| shotgun | 3.0, 1.0 / 2.0, 0.9 + **line ~11 px above the dots / notch** | 0.0 / 0.0 |
| sniper | 17.2, 5.8 / 30.6, 7.3 (view-model hidden behind the overlay; reticle is DOM-centred) | 0.0 / bolt-cycle clip still running |

  The tautology caveat (the probe measures the points the solve uses) is covered by zoomed centre crops with a 1-px
  cross for every gun (`assets/raw/weapons/cransh/_build/ads_check/ads_crops_v4.jpg`): post tip in the notch at the
  cross for the XD, FN, SMG, AK, shotgun; the Arc's holo chevron apex on the cross; scope reticle on the cross.
- **Hit test:** a frozen shambler 25 m out, the real camera turned onto its head centre (teleport yaw/pitch), ADS,
  one shot, 3 tries per gun: head hits 3/3 for pistol, arc, fn502, smg, ak, sniper; shotgun 8 pellets land around the
  head (body/head, pellet cone).
- Not in the weapons module: the camera's landing dip and damage flinch (player `cameraRig`) rotate the view a
  little away from `getAimRay()` for a moment; walking head bob shifts the camera a few cm (parallel, negligible).

---

## 2. pistol.glb (9mm, gun only, code-animated)

**Source:** "9mm Pistol" by **TORI106**, https://sketchfab.com/3d-models/9mm-pistol-43bc09f5aace4346a8a2b6e1580fc03f.
CC-BY-4.0 (embedded in the GLB). Owner-downloaded; raw file `assets/raw/weapons/sketchfab-9mm/9mm_pistol.glb`.
**Credit:** "9mm Pistol" by TORI106 (https://sketchfab.com/TORI106), CC BY 4.0, modified (split into parts, rescaled).

**Build:** `tools/weapons_build_9mm.py` takes the source's 2 material-split meshes and welds seam
duplicates. That yields 24 connectivity islands, which are classified by bbox, rescaled and re-exported.
Then `gltf-transform webp` (2048² ×6, WebP). Report and renders are in
`assets/raw/weapons/sketchfab-9mm/build/` (`right_exploded.png` shows the parts moving).

- **Shape:** Glock-style, **striker-fired, so there is NO hammer**. The rear "hammer-like" block is the
  slide's back plate/striker and is merged into Slide.
- **Size:** 0.19 m long, 0.026 m wide, 0.125 m tall. 4,707 tris.

| Node (child of `Pistol`) | origin (glTF, m) | tris | notes |
|---|---|---|---|
| `Frame` | (0.000, 0.001, −0.054) | 2209 | frame, grip panels, trigger guard, guide rod, trigger pin, takedown, mag release |
| `Slide` | (0, 0.0571, −0.0597) | 1596 | slide + sights + extractor + striker plate; pivot = bbox centre |
| `Barrel` | (0, 0.0574, −0.0946) | 326 | separate; real guns move it ~3–4 mm back with the slide then tilt, optional |
| `Magazine` | (0, 0.000, 0.004) | 208 | body + baseplate; pivot = bbox centre |
| `Trigger` | (0, 0.0233, −0.0474) | 176 | pivot = trigger pin; **pull = `rotation.x = −0.35`** (rad, ~20°) |
| `SlideStop` | (−0.0117, 0.0456, −0.0235) | 192 | left-side slide-stop lever (optional; raise ~10° when empty) |
| `Muzzle` (empty) | (0, 0.0590, −0.1497) | — | barrel crown, bore centre |
| `Ejection` (empty) | (0.0053, 0.0704, −0.0516) | — | right side/top of the ejection port |
| `Grip` (empty) | (0, 0, 0) | — | grip centre = root origin |

- **Slide travel:** along **+Z** (rearward), `slide.position.z += 0.025` at full blowback. A Glock
  really travels ~25–30 mm; 0.025 looks right in the exploded render.
- **Magazine drop:** along the magwell, unit vector **(0, −0.964, 0.265)** (down and slightly to the rear).
  Drop ~0.12 m and fade/hide, or detach to world.
- **Everything is separable:** slide, barrel, magazine, trigger and slide stop. Nothing important is
  fused. Minor: the trigger-safety blade is merged into Trigger, which is what you want anyway.

## 3. scifi_pistol.glb

**Source:** "Sci-Fi Pistol" by **Milin Andrei**, https://sketchfab.com/3d-models/sci-fi-pistol-fab28aeb14894752b49149ef00926aff.
CC-BY-4.0 (embedded). Owner-downloaded; raw `assets/raw/weapons/sci-fi-pistol/sci-fi_pistol.glb`.
**Credit:** "Sci-Fi Pistol" by Milin Andrei (https://sketchfab.com/milinam2002), CC BY 4.0, modified.

- **Build:** `tools/weapons_scifi.py`, then WebP. 11,601 tris, 8 × 2048² WebP, 2.8 MB.
- **Scale:** already metres in the source (0.212 m long), not rescaled.
- **Report:** `assets/raw/weapons/sci-fi-pistol/build/build_report.json`; renders `parts_*.png`, `textured_*.png`.

| Node | origin (glTF) | tris | what |
|---|---|---|---|
| `Frame` | (0, 0.034, −0.069) | 3986 | lower frame, grip, guard, front rocket tubes |
| `Slide` | (0, 0.117, −0.073) | 2766 | slide; children ride with it: `Sight_1..5` (rear sight, rail, post, antenna sight, **holo glass `Sight_5` = only alpha-blended part**), `Button_3`, `PortWalls` |
| `Barrel` | (0, 0.116, −0.146) | 288 | static |
| `Chamber` | (0, 0.123, −0.090) | 68 | static block seen through the port |
| `Trigger` | (0, 0.084, −0.081) | 486 | pivot at top pin (estimated); **no hammer in this model** (`kurok` = trigger) |
| `Magazine` | (0, 0.033, −0.020) | 640 | seated mag (empty; only the baseplate shows) |
| `Button_1`, `Button_2` | frame | 204 / 480 | decorative buttons (frame) |
| `Rocket_1`, `Rocket_2` | (0, 0.080 / 0.061, −0.155) | 766 each | mini-rockets in the frame tubes |
| `Muzzle` / `Ejection` / `Grip` | (0, 0.116, −0.173) / (0, 0.1335, −0.0896) / (0,0,0) | — | the port opens **upward** (not to the right) |

- **Removed:** 4 Spot lights; display extras (a second exploded-view magazine `Magazin_low.004`, its
  6-cartridge stack `patron_low.005`, a loose cartridge `patron_low.004`, a loose display rocket
  `raketa_low.005`).
- **Material fix:** the source marked the whole gun alpha-blend, so it is now opaque except the glass.
- **Slide travel:** along **+Z**. Use 0.020 m by default, 0.025 m max (past ~0.03 the port overruns
  the chamber block).
- **Magazine drop:** **(0, −0.915, 0.404)** (23.8° rake).
- **Fit in the arms rig?**
  - The grip is 0.0295 m wide (the rig's XD is ~0.03) but ~0.060 m deep vs ~0.05 m: about 20% deeper.
  - Rake is 19.5°, Glock-like.
  - You can parent it to `PBody_058` in place of the XD meshes: hide the 3 `xd_frame*` meshes, align
    the grip, and accept slight finger clipping. A uniform scale of ~0.85 matches the grip depth
    (the gun becomes 0.18 m long).
  - The rig's slide/mag bones won't drive its parts automatically. Copy `Rif_059`'s and `Pmag_061`'s
    PBody-relative motion onto `Slide`/`Magazine` in code.
  - Also expect a tall silhouette (antenna sight; 0.21 m from mag base to antenna tip).

## 4. pistol_fallback.glb (CC0)

**Source:** "Pistol" by **loafbrr_1** (OpenGameArt), https://opengameart.org/content/pistol-5. **CC0**
(an earlier CC-BY/CC0 mismatch in the readme was fixed by the author in 2021; the readme now says CC0).
No credit is required; a courtesy credit is "Pistol by loafbrr_1 (CC0)".
- **Raw:** `assets/raw/weapons/loafbrr_pistol/` (zip + extracted: glTF, FBX, blend, 1k PBR textures).
- **Build:** `tools/weapons_build_fallback.py`, then WebP. 1911-style, stylised-realistic, 0.24 m long
  (muzzle to beavertail), 2,243 tris, 0.4 MB.
- **Nodes** under `Pistol`, origins in glTF:
  - `Frame` (0, 0.005, −0.002).
  - `Slide` (0, 0.078, −0.087).
  - `Barrel` (0, 0.086, −0.188).
  - `Hammer` (0, 0.062, 0.012): the author's pivot, rotates about X.
  - `Trigger` (0, 0.051, −0.065): slides back along +Z on a 1911.
  - `Magazine` (0, 0, 0).
  - Markers: `Muzzle` (0, 0.0855, −0.1918), `Ejection` (0.005, 0.099, −0.067), `Grip` (0, 0, 0).
- The author's spare loose magazine was dropped.
- **Motion:** slide travel +Z (~0.03 m); mag drop ≈ (0, −1, 0.1).
- **Renders:** `assets/raw/weapons/loafbrr_pistol/build/fbprev_*.png`.

Also downloaded (CC0, OpenGameArt, unconverted, in `assets/raw/weapons/`):
- `firewarden_lowpoly_pistol/` ("Lowpoly" Pistol by firewarden): 1,350 tris; separate barrel/slide/
  hammer/trigger/magazine (loaded + empty); 256² palette texture.
- `mohamkey_retro_pistol/` (Retro Style Pistol Lowpoly by mohamkey): separate top/magazine/trigger.

## 5. fn509 (inspected, not converted)

"FN509 Pistol" by **Lokeig**, https://sketchfab.com/3d-models/fn509-pistol-fe77cf93173e42bf932d96d91ad1b3a6.
- **Licence:** **CC-BY-NC-4.0 (non-commercial!)**.
- **What it is:** an FN509 Tactical. The slide, frame, mag and trigger are one merged 15.3k-tri mesh. It
  has an RMR-style red dot (1.7k tris) and a weapon light (8.1k tris).
- **Duplicates:** the whole set is duplicated (a second copy lies on its side).
- **Textures:** 6 × 4096² + 3 × 2048² PNG. 66 MB, needs `KHR_materials_transmission`.
- **Verdict:** not worth converting unless a red-dot FN is specifically wanted, and the licence is NC
  anyway. Render: `assets/raw/weapons/fn509/build/fn509_parts_side.png`.

---

## 6. Shortlist — other options (for the owner to click / download)

Licence and stats come from the Sketchfab public API (2026-12-11). Sketchfab downloads need a login.

| # | Model | Licence | Tris | Parts / rig | Anims | Notes |
|---|---|---|---|---|---|---|
| 1 | **FPS pistol animations** (Cransh) https://sketchfab.com/3d-models/fps-pistol-animations-0d7a343dcb6f401197a73c91aee93f6d | CC-BY (arms likely NC, see §1) | 32.7k | arms + pistol, slide/mag/trigger bones | idle, walk, fire, reload ×2 | **Already in use** |
| 2 | **FPS animations FN 502 Tactical** (Cransh) https://sketchfab.com/3d-models/fps-animations-fn-502-tactical-dad2ee1250054a63adaa81918887c0fe | CC-BY (same bumstrum arms) | 28.6k | arms + pistol rig, same skeleton family | 5 (no idle) | drop-in second pistol for the same code path |
| 3 | **Pistol Animations (BLENDER)** mm9 (martinezequielgorno) https://sketchfab.com/3d-models/pistol-animations-blender-93e5143258aa48b4a20c836177969f34 | CC-BY (weapon mesh by TORI106 = our `pistol.glb`) | 14.3k | arms + pistol rig | **9**: idle, walk, jump, draw, holster, fire, reload fast/full | more clips (draw/holster) than #1; check the arms' origin licence |
| 4 | **animated pistol** (bumstrum) https://sketchfab.com/3d-models/animated-pistol-bd896167e7ca44f19597d3afe6a8d83f | CC-BY | 21.9k | arms + pistol, 2k maps | 1 action with keyframe ranges: fire, reloadA, firelast, reloadB, hide, ready, ambient | very complete set (incl. empty-fire); clips must be split by frame range |
| 5 | **G19 Pistol, Game Ready, Free** (Rotuma) https://sketchfab.com/3d-models/g19-pistol-game-ready-free-version-e3412d9803f04bdaa97ad9b68ed665d7 | CC-BY | 9k (pistol) | "ready to be animated", separate assembly + display model | 0 | best gun-only realistic option, 2k PBR |
| 6 | **Colt M1911** (FrenchBaguette) https://sketchfab.com/3d-models/colt-m1911-26adfd631730494ab0fc80c806eada77 | CC-BY | 2.1k | animated slide | 1 | very light, 919 likes |
| 7 | **Springfield Armory XD Mod.2 Sub-Compact** (raimeiyonke) https://sketchfab.com/3d-models/springfield-armory-xd-mod2-sub-compact-7e635c86995b4d27b76bfe3bb45e4bc1 | CC-BY | 15.2k | handgun + mag | 0 | the gun inside #1, static |
| 8 | **Pistol** (loafbrr_1, OpenGameArt) https://opengameart.org/content/pistol-5 | **CC0** | 2.4k | separate slide/barrel/hammer/trigger/mag | 0 | **downloaded → `pistol_fallback.glb`** |

Not recommended:
- Mark 23 Animated (barcodegames): "Free Standard" licence, not CC.
- SIG P320 (5th-Dimension): not downloadable.
- G17 Gen 5 + Olight (haoliu95): CC-BY but 73k tris, unsplit.

**First-person arms (rigged):**
- **First Person hands rigged** (davidfischer), CC-BY, 8.2k tris, blend+fbx, no anims:
  https://sketchfab.com/3d-models/first-person-hands-rigged-547a45535f0c4fe787948f7a7a6a88db
- **fps arms** (bumstrum), **CC-BY** version (not the NC "FP Arms"), 7.0k tris:
  https://sketchfab.com/3d-models/fps-arms-08ec4403a47645d8ad80633abf13d39d.
  Other CC-BY bumstrum arms: https://sketchfab.com/3d-models/first-person-arms-e3c42c05b22944e5839deb8e003f0987 (7.2k)
  and `06ee1407117d4e5ab343becb4ee44bb6` "FP arms" (9.9k). These are the clean swap if the NC arms become a problem.
- **Low Poly FPS Rifle and Hands** (Robin Lamb), **CC0**, gltf/fbx/blend with a shoot anim (low-poly style):
  https://opengameart.org/content/low-poly-fps-rifle-and-hands
- **fps arms (rigged only)**, CC0, OpenGameArt: https://opengameart.org/content/fps-arms-rigged-only

## 7. Recommendation

1. **Ship `fps_pistol.glb` as the view-model now.** It has real hands, a proper fire/reload set, slide
   and mag bones, and markers for flash and shell. Under flashlight/moonlight the metal/rough
   conversion reads well. If the game ever goes commercial, resolve the arms licence (§1): swap to a
   CC-BY bumstrum/davidfischer arm set or ask bumstrum.
2. Keep `pistol.glb` (9mm, split) for world pickups and a code-animated fallback. Its conventions
   match the other two gun-only files, so the weapon code can treat them identically.
3. For a second sidearm with the same code path, grab Cransh's **FN 502** rig (#2). For more clip
   variety (draw/holster), grab the **mm9** rig (#3).
4. `scifi_pistol.glb` is ready as an alternative gun-only model. Mounting it in the arms rig is
   possible with code-driven slide/mag (§3).

## 8. Audio (`public/audio/weapons/`, all CC0)

> **Current set:** see `public/audio/weapons/CREDITS.md` (sources, per-file content, outdoor-tail design) and
> `tools/audio_build_weapons.mjs`. 1.7 MB total, MP3 192k stereo. New-gun foley is synced to the clip event times in
> §1b through the defs (`reload.*.events`, `fireEvents`). The table below is the original (first-session) list.

| File | Content |
|---|---|
| `pistol_shot_1.mp3`, `_2`, `_3` | 9mm shot, near (round-robin) |
| `pistol_shot_distant.mp3` | 9mm shot, mid distance |
| `reload_full.mp3` | whole reload |
| `reload_mag_out.mp3` | mag out |
| `reload_mag_in.mp3` | mag in |
| `reload_slide.mp3` | slide |
| `dry_fire.mp3` | empty click |

Every shot file has its transient within the first 15 ms.

**Sync with `fps_pistol.glb`:**
- `fire`: a shot at t=0.
- Both reloads: `reload_mag_out` @0.29 s, `reload_mag_in` @1.10 s.
- `reload_full` only: `reload_slide` @1.33 s.

**Missing:** a shell-casing sound. See `public/audio/weapons/CREDITS.md` for sources, licences and
where to get one (Freesound CC0 with a login, or the Sonniss GDC bundles).

Sound sources (CC0, no login):
- The Free Firearm Sound Library, https://opengameart.org/content/the-free-firearm-sound-library
- zer0_sol's handgun reload, https://opengameart.org/content/handgun-reload-sound-effect
- LFA's equipment clicks III, https://opengameart.org/content/equipment-clicks-iii
