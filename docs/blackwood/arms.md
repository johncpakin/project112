# zombieForest field gloves

Both hands share one standalone asset, [arms.glb](../../public/models/blackwood/arms.glb). The [generator](../../tools/blackwood/arms.py) sculpts, retopologises, dresses, unwraps, bakes and rigs the pair in one scripted Blender run. It also saves an editable `assets/blackwood/arms.blend`, which stays local. Nothing comes from the downloaded character packs.

The leather glove has segmented knuckle guards, saddle-stitched finger seams, a palm patch and a ribbed cuff over a narrow wrist. The left wrist carries an analog watch on its back. The right has a leather strap, and a ridge emblem is sewn to that sleeve. The jacket sleeve starts just wider than the cuff and keeps widening to the elbow.

## How it is made

1. **Sculpt.** One right hand is a signed distance field in a half-curled "design" pose with fanned fingers. Quadriflow turns it into quads, which are then settled back onto the field. The left is the same skin, stretched bone by bone to its own lengths and mirrored.
2. **Dress.** Guards and patches are cast onto the skin as raised pads whose rims sink below it. They borrow the skin's weights, so they follow it from a flat hand to a fist.
3. **Drape.** The sleeve is a cloth simulation. A tube that is 28 mm too long has its cuff pushed up the arm, so the folds bunch near the wrist and smooth out above.
4. **Bake.** Creases, seams, stitches, grain and wear are painted by position into a 1024 px leather atlas for colour and normals, with roughness at 512 px. Cloth uses a 512 px ripstop tile. Occlusion and cloth colour are in the `Patina` vertex layer.
5. **Rig.** The skin is bound in the design pose, but the nodes are exported in the grip pose. Flat fingers and a fist are each about half a bend from the sculpt. The inverse bind matrices therefore differ from the rest transforms on purpose. Do not call `skeleton.calculateInverses()` or `skeleton.pose()`.

## Pose contract

The GLB uses metres, +X right, +Y up and −Z forward. The right anchor starts at identity. Preserve the left anchor's exported wrist angle. Both use unit scale.

| Node | Rest position or role |
| --- | --- |
| `Grip_R` | `(0, 0, 0)`, right hand curled around a vertical prop |
| `Grip_L` | `(0, 0.035, −0.300)`, left palm under a horizontal prop |
| `Palm_R`, `Palm_L` | Parent bones for each hand |
| `{Thumb,Index,Middle,Ring,Little}_{01,02,03}_{R,L}` | Three joints per digit from knuckle to tip |
| `Sleeve_R`, `Sleeve_L` | Wrist pivots inside the carpals, children of the palm. In their `Grip` frame at `(0.016, 0.008, 0.067)` and `(−0.062, −0.019, 0.004)` |
| `Forearm_Mid_{R,L}`, `Forearm_Elbow_{R,L}` | Roll helpers, both children of `Sleeve`, 105 and 215 mm toward the elbow |

### Wrist and forearm

`Sleeve` and both helpers share one frame on each side. Local **+Y** runs from the wrist to the elbow and local **+X** points to the thumb side. Local Z is the back of the hand on the right and the palm on the left, because the left arm is a mirror image.

With a straight wrist, `Sleeve` +Y points along `(−1, −0.05, 0.05)` in the `Grip_L` frame and `(0.05, 0.141, 0.989)` in the `Grip_R` frame. Measure bends from there. The exported rest is already bent toward the original low elbow.

| Rotation from straight, about local axes | Right | Left | Limit |
| --- | --- | --- | --- |
| +X | extension, elbow toward the back of the hand | flexion | 65° |
| −X | flexion | extension | 65° |
| +Z, elbow away from the thumb | toward the little finger | toward the little finger | 30° |
| −Z | toward the thumb | toward the thumb | 20° |

A hand rolls with its cuff and watch, and the sleeve unwinds that roll on the way to the elbow. For a hand that has rolled by `roll` about +Y past the elbow:

```js
mid.quaternion.setFromAxisAngle(Y, -0.5 * roll);
elbow.quaternion.setFromAxisAngle(Y, -roll);
```

Find `roll` from the thumb side. With `y` and `x` the world directions of `Sleeve`'s axes and `up` the player's up made perpendicular to `y`, `roll = atan2(dot(cross(up, x), y), dot(up, x))`. Thumb up is zero on both arms. On the left arm palm up is positive, on the right it is negative. Leave the helpers' positions alone. If nothing drives them, the whole sleeve rolls with the hand.

### Moving hands

Use a separate scene root for the arms. The prop's anchors and the hands' anchors have matching names, so look each up on its own root. A grip carries all the geometry on its side, including the sleeve. Clone with `SkeletonUtils`. Restore bone rotations from their original quaternions before applying offsets. For props with transformed parents, convert anchor transforms into the hands' frame first. The arms have no baked clips. The game owns gestures, offsets and transitions.

In Blender select `FieldRig_L` or `FieldRig_R` in the Outliner, enable viewport overlays and switch to Pose Mode. Clearing the pose shows the design pose.

## Rebuild

Run from the repository root with Blender 5.2.1. A build takes about half a minute and replaces both generated files. Port hand edits to the generator before rebuilding.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b -t 4 --factory-startup --python-exit-code 1 -P tools/blackwood/arms.py -- --proof /tmp/blackwood-arm-proof
node tools/blackwood/bake_grasps.mjs
node --test tools/blackwood/*.test.mjs
```

The optional `--proof` argument renders [contact sheets](../../tools/blackwood/arms_proof.py) with back faces culled, as in the game. Add any of `hand`, `wrist`, `roll`, `motion` or `reach` to limit them. `motion` moves the off hand from the fore-end to a magazine, a palm-up tap and an overhand rack in eighteen steps. Rebake the holds after every rebuild because they are solved against the skin.

## Build checks

The exported pair has 44,670 triangles, 38 joints and five skinned primitives using three shared opaque materials. Each vertex has at most four weights. Five JPEG textures are embedded. The GLB is about 2.3 MB.

The [rig tests](../../tools/blackwood/arms.test.mjs) skin the exported vertices and check the budget, names and hierarchy, the wrist and forearm widths, a 90° roll each way and wrist bends to 65° and 30°. A rolled sleeve must keep 88% of its radius along its length. Review each new prop through the game camera.

These tests do not follow a hand between holds, so they cannot catch fingers crossing the gun or a wrist asked to bend too far.

Known limits: at full flexion the heel of the palm folds into the cuff. The watch case touches the back of the hand near full extension. Closed fists lose some thickness on the inside of the middle joints. The texture has about 2.4 pixels per millimetre, so stitching softens in extreme close-ups.

## Downloaded art and animation

The original download headers credit the following works under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

- [First-Person Arm & Hand – Fingerless Gloves](https://sketchfab.com/3d-models/first-person-arm-hand-fingerless-gloves-1db487dc4cda4c2e93e79e7989eb587d) by Exactly. Split the static pair, fitted it to the shared skeleton, rebuilt the left thumb pivots, added skin weights and converted 4K textures to 2K WebP.
- [Ak47](https://sketchfab.com/3d-models/ak47-831519a097d84e079fd8bc4b15e5b57d) by wburton. Aligned the scene, named the nine clips, added markers and converted textures. Its animations contain no hands. The game samples the artist's motion and poses both shared wrists over it.
- [FPS AK-74m animations](https://sketchfab.com/3d-models/fps-ak-74m-animations-94be8385c402474cacd39bc096c6ca14) by Cransh. Rescaled and renamed clips, added markers, resized 4K textures to 2K WebP and sampled wrist and finger travel. **Local playtest only for this combined rig.** The bundled arm mesh appears to come from bumstrum's noncommercial pack. See [the existing provenance notes](../WEAPONS.md) before distribution.
- [FN-M4A1 Carbine](https://sketchfab.com/3d-models/fn-m4a1-carbine-93a8617059be4a368377453bea900a7e) by drcrazzie. Original 1K comparison copy in `assets/raw/weapons/visual-reference/m4a1.glb`, reframed in the local viewer.

### Rebuilding the optional rigs

The source files under `assets/raw/weapons/` are local. Use `imports/gloves.glb`, `imports/ak47.glb` and `cransh/ak74m/source-4k.glb`. These are the higher-resolution versions. The Cransh build can also use the previous 1K file. The two source variants have identical position data and animation samples.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python-exit-code 1 -P tools/blackwood/fit_gloves.py
# Python 3.10+ with Pillow
python3 tools/blackwood/pack_imports.py
node tools/weapons_cransh_build.mjs ak
```

### Reload holds

[bake_grasps.mjs](../../tools/blackwood/bake_grasps.mjs) places each hand against the exported art, slides the palm in until it lands and closes every finger until its skin touches. It writes [grasps.js](../../src/weapons/viewmodel/grasps.js) for both glove sets. Rerun it after changing a prop, the arms or a hold, with gun ids to limit it.

[bake_paths.mjs](../../tools/blackwood/bake_paths.mjs) then solves each move between holds so the hand goes around the gun, and writes [paths.js](../../src/weapons/viewmodel/paths.js). Run it after every change to the holds or the takes. [motion_check.mjs](../../tools/blackwood/motion_check.mjs) prints how deep the hand sinks into the gun and how far the wrist bends over whole reloads.

[reloads.js](../../src/weapons/defs/reloads.js) holds one take per gun. The same times drive the sound, ammo, magazine and hands. [reload.js](../../src/weapons/viewmodel/reload.js) plays them. Review with the contact sheet, for example [Auto](http://localhost:5173/tools/models/reload-sheet.html?prop=auto&n=16). Add `&crop=.55,.62,1.9` to magnify or `&view=under` to look from below. `node tools/models/shoot-sheets.mjs OUT "auto|prop=auto"` saves sheets.

[Grip offsets](../../src/weapons/viewmodel/grips.js) store three rotations per finger in centiradians. The fitted thumb uses independent opposition and bends. To review a fit, pause an orbit take before contact, during the hold and on return. The [reload tests](../../tools/blackwood/reloads.test.mjs) check contact depth, slipping, timing and sudden jumps. Small intersections can remain between sampled poses and on other silhouettes. First-person arm meshes end at the forearm or shoulder and can show open ends in orbit.
