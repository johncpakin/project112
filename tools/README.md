# Asset tools

These scripts run in headless Blender 5.2. Run them from the repo root. The raw inputs in
`assets/raw/` are only read and are never executed.

```sh
B=/Applications/Blender.app/Contents/MacOS/Blender

# Mixamo Ch10 + Scary Zombie Pack -> public/models/zombie.glb (+ manifest section "ch10")
$B -b --factory-startup --python tools/convert_zombie.py -- --char ch10 \
  --pack assets/raw/zombie/scary-zombie-pack \
  --skin assets/raw/zombie/scary-zombie-pack/Ch10_nonPBR.fbx \
  --out public/models/zombie.glb --anims public/models/zombie.anims.json

# Sketchfab "deadman" + the same pack clips (retargeted) -> public/models/zombie_deadman.glb
$B -b --factory-startup --python tools/convert_zombie.py -- --char deadman \
  --pack assets/raw/zombie/scary-zombie-pack \
  --skin assets/raw/zombie/sketchfab/zombie.glb \
  --out public/models/zombie_deadman.glb --anims public/models/zombie.anims.json
```

Each run takes about 10 s. Each run updates only its own character section of `zombie.anims.json`.
`docs/ANIMATIONS.md` is written by hand from that JSON. The optional flags for deadman are
`--height 1.8`, `--decimate 0.2` (body) and `--decimate-small 0.45` (teeth).

## Visual check

`tools/render_check.py` re-imports a GLB and renders a contact sheet: front view on top, side view
below, with a 1.8 m red bar for scale. Pass the shots as `clip:seconds`, and use `rest:0` for the
bind pose.

```sh
$B -b --factory-startup --python tools/render_check.py -- \
  --glb public/models/zombie_deadman.glb --out /tmp/sheet.png \
  --shots "rest:0,walk:0.5,attack:1.067,crawl:1,death:2.8"
# head close-up: --ortho 0.5 --cam-z 1.6
```

To inspect a file: `npx @gltf-transform/cli inspect public/models/zombie.glb`

## Boss (final camp wave)

Four steps turn the Sketchfab scan `assets/raw/zombie/boss/bloodthirsty_zombie_monster.glb` into
`public/models/zombie_boss.glb` and the `boss` section of `zombie.anims.json`. The whole run takes
under a minute. Intermediate files go to `assets/raw/zombie/boss/work/`.

```sh
B=/Applications/Blender.app/Contents/MacOS/Blender; W=assets/raw/zombie/boss/work
# 1. join the 5 chunks, weld, bake the UV transform, lit material, feet at 0 (454k tris)
$B -b --factory-startup --python tools/boss_prep.py -- \
  --src assets/raw/zombie/boss/bloodthirsty_zombie_monster.glb --out $W/boss_clean.glb
# 2. decimate to ~37.7k triangles (gltf-transform keeps the face, teeth and claws better than Decimate)
npx @gltf-transform/cli weld $W/boss_clean.glb $W/w.glb
npx @gltf-transform/cli simplify $W/w.glb $W/s40.glb --ratio 0.083 --error 0.01
# 3. rig + skin + retarget the 12 pack clips + export + manifest section "boss"
$B -b --factory-startup --python tools/boss_rig.py -- \
  --mesh $W/s40.glb --joints assets/raw/zombie/boss/boss_joints.json \
  --pack assets/raw/zombie/scary-zombie-pack \
  --out public/models/zombie_boss.glb --anims public/models/zombie.anims.json
# 4. pose sheets (front row + side row, 1.8 m red bar) -> assets/raw/zombie/boss/preview/
$B -b --factory-startup --python tools/boss_check.py -- --glb public/models/zombie_boss.glb \
  --out assets/raw/zombie/boss/preview/02_locomotion.png \
  --shots "idle:1,walk:0.5,walk:1.5,run:0.2" --shading solid   # --views front,side,back,quarter
```

`boss_rig.py` options: `--height 2.6` (idle-pose height in metres), `--sharpen 2` (weight
sharpening exponent: 1 gives softer, more rubbery elbows), `--voxel 0.01` (bone-heat proxy voxel
size), `--drop clip1,clip2` (leave clips out), `--save-blend file.blend` (keep the rigged scene).
The joint centres are placed by hand in `assets/raw/zombie/boss/boss_joints.json`. Edit them and
re-run step 3 if a joint looks wrong. The overlay image is `boss/preview/00_joints_overlay.png`.

**Mixamo fallback.** `tools/boss_mixamo_export.py` writes
`assets/raw/zombie/boss/mixamo/boss_for_mixamo.fbx` (plus OBJ/MTL/PNG). This is the same 37.7k
decimated mesh with its texture embedded, Y up and facing +Z. To try Mixamo's auto-rigger:

1. Upload the FBX at mixamo.com. The model stands in a lunge with its arms hanging, so Mixamo's
   "T-pose expected" warning does not apply. Place the markers on the sculpted pose:
   - chin under the jutting jaw;
   - wrists at the base of the claws, not the claw tips (the right arm is much longer than the left);
   - elbows at the bend: right arm about halfway down, left arm just below the spiky shoulder pad;
   - knees: left knee forward (thigh horizontal), right knee directly under the hip;
   - groin between the legs at the pelvis.
   Use skeleton LOD "No fingers". The claws ride on the hand bone.
2. Download "FBX Binary, T-pose, With Skin" to `assets/raw/zombie/boss/boss_mixamo.fbx`.
3. Run step 3 with `--skin-fbx assets/raw/zombie/boss/boss_mixamo.fbx` in place of
   `--mesh/--joints`. That route uses Mixamo's rest pose and per-bone rest-direction corrections
   (the deadman method). It was tested end to end with an FBX export of the auto rig.

## Survivor camp

`tools/camp_build.py` turns `assets/raw/camp/camp_props.glb` and `camp_fire.glb` into
`public/models/camp/camp.glb`, `campfire.glb` and `camp.json`. `tools/camp_preview.py` renders check
images into `public/models/camp/_preview/`. See `docs/CAMP_ASSETS.md` for the layout, the collider
format and the licences.

```sh
$B -b --factory-startup --python tools/camp_build.py -- \
  --props assets/raw/camp/camp_props.glb --fire assets/raw/camp/camp_fire.glb --out public/models/camp
$B -b --factory-startup --python tools/camp_preview.py -- --dir public/models/camp
```

The build needs `npx`, because cloth is simplified with `@gltf-transform/cli simplify`.

## Weapons (first-person rigs and weapon audio)

No Blender for the Cransh arms rigs (Blender's glTF importer breaks the arms skinning — docs/WEAPONS.md §1).

```sh
node tools/weapons_cransh_build.mjs [ak smg shotgun sniper fn502]   # raw packs -> public/models/weapons/*.glb (~30 s)
npx vite --port 5188 --bypass-lock                                  # then open /tools/weapons_lab.html (window.lab)
node tools/weapons_cdp.mjs <url> <steps.json>                       # scripted headless-Chrome evals + screenshots
node tools/audio_build_weapons.mjs [p9 arc foley ak smg shotgun sniper fn502 mg]   # offline weapon sound build
node tools/audio_chain_sim.mjs --shots mg_shot_1,.. --tails mg_tail_1,.. --rpm 850 --secs 3 --shotVol 1.6   # node-only sustained-fire render through a model of the runtime chain
node tools/audio_browser_test.mjs [--no-server --port 5189]         # decode check + chain renders / bursts
node tools/audio_analyze.mjs public/audio/weapons/*.mp3             # peak / loudness / lead / low end table
```
`weapons_cdp.mjs` steps: `{"waitFor": "expr"}`, `{"eval": "expr", "label": "x"}`, `{"wait": ms}`, `{"shot": "out.jpg"}`.
Note headless Chrome's viewport is 1600x813 for a 1600x900 window — the screen centre is (800, 406.5).

## New characters (Lane D, 2026-12-12) — see docs/CHARACTERS.md

`tools/char_mixamo.py` turns a downloaded humanoid into a **regular zombie skin** with the full common clip set
(the `deadman` method of `convert_zombie.py`, whose helpers it imports — `convert_zombie.py` only gained an
`if __name__ == "__main__"` guard). It cleans Sketchfab-mangled bone names (`mixamorig:Hips.1_0` → `mixamorig:Hips`),
can rename a non-Mixamo rig with a bone map (`--bonemap`), bakes a non-uniform armature scale
(`--apply-armature-scale`), joins the meshes, merges materials that share a texture, keeps the source alpha mode
(MASK only for cut-out hair), writes WebP ≤ 1024 and adds/replaces only its own `characters.<key>` section of
`zombie.anims.json`. Any such section is picked up by the game as a random skin automatically. ~10 s per run.

```sh
B=/Applications/Blender.app/Contents/MacOS/Blender; P=assets/raw/zombie/scary-zombie-pack
# Zombie girl -> public/models/zombie_girl.glb (+ manifest "girl"); her own clip (a human walk in a circle) is dropped
$B -b --factory-startup --python tools/char_mixamo.py -- --key girl \
  --skin assets/raw/characters/zombie_girl/zombie_girl_kurniawan_walk_in_circle.glb --pack $P --height 1.68 \
  --out public/models/zombie_girl.glb --anims public/models/zombie.anims.json --original drop \
  --licence CC-BY-4.0 --author Decentralized --source-url "Sketchfab: 'Zombie Girl Kurniawan - Walk in Circle'"
# Possessed undead (own 54-joint rig, bone-mapped) -> public/models/zombie_possessed.glb (+ manifest "possessed")
$B -b --factory-startup --python tools/char_mixamo.py -- --key possessed \
  --skin assets/raw/characters/possessed_undead/possessed_undead.glb --pack $P --height 1.85 \
  --bonemap tools/char_possessed_bonemap.json --apply-armature-scale \
  --out public/models/zombie_possessed.glb --anims public/models/zombie.anims.json --original keep \
  --licence CC-BY-4.0 --author giantSwing --source-url "Sketchfab: 'Possessed Undead'" \
  --original-note "possessed only: the model's own 'Take 01' clip. A standing idle variant: hunched, twitching, head jerks and arm flexes. In place. Used by the game as a second idle (idleVariants) automatically."
# pose sheets (same tool as the boss)
$B -b --factory-startup --python tools/boss_check.py -- --glb public/models/zombie_girl.glb \
  --out assets/raw/characters/zombie_girl/preview/01_idle_walk_run_attacks.png \
  --shots "rest:0,idle:1,walk:0.5,run:0.2,attack:1.067,attack_2:1.0,scream:1.5" --ortho 2.3 --cam-z 0.9 --size 320
```

Options: `--original keep|inplace|drop` (`inplace` cancels a curved/circling root path; `--original-loop 1.8,4.5`
trims it to the best loop), `--original-name`, `--decimate 0.5`, `--no-manifest`, `--manifest-file`.
`--bonemap` JSON: `{"Arm1.L": "LeftArm", "FootIK.L": null, "+HeadTop_End": "Head"}` (null = delete the bone,
weights go to the parent; `+Leaf` adds a leaf bone at the top of the vertices weighted to that bone).

Special characters (not regular skins; files in `public/models/characters/`, index `characters.json`):
`tools/char_hooded.py` (hooded apparition) and `tools/char_soldier.py` (soldier mutation encounter) — their
re-run commands are in docs/CHARACTERS.md.

## Shooting range props

`tools/range/build_range.py` models every range prop, paints wear and contact shade into vertex colours,
makes its own tiling textures and writes `public/models/range/range.glb`. Positions and the target outline
come from `src/range/layout.json`, which the game also reads. It takes a few seconds and stops if the
range passes 60,000 triangles.

```sh
$B -b --factory-startup --python-exit-code 1 -P tools/range/build_range.py -- --proof /tmp/range
node --test tools/range/range.test.mjs
```

`--proof` renders eight close and wide checks. Add `--draft` to skip the export.

## Enemy checks

- `node --test tools/pathing.test.mjs tools/spawns.test.mjs tools/gaits.test.mjs`: obstacles, spawn placement in all seven camps and the walks, in the real world built headless by `game_sim/realWorld.mjs`.
- `node tools/game_sim/obstacles.mjs`: table of crossing times per obstacle kind.
- `SHOTS=dir node tools/enemies_check.mjs URL`: a wave through the Survivor Camp tents and a step over a log in headless Chrome.
- `PAGE=gait-sheet BASE=URL node tools/models/shoot-sheets.mjs OUTDIR "walks|t=3" "runs|run=1&t=3"`: all twenty walks side by side.
