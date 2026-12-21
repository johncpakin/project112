# zombieForest field gloves

Both hands share one standalone asset, [arms.glb](../../public/models/blackwood/arms.glb). The [editable Blender file](../../assets/blackwood/arms.blend) contains two armatures and two weighted meshes. The [generator](../../tools/blackwood/arms.py) creates the meshes, skin weights, UVs, embedded textures and vertex colours from scratch. It has no dependency on the downloaded character packs.

The left cuff carries an analog watch on the back of the wrist. When the left palm faces up, the dial faces down. The heel of the glove sweeps back into the sleeve. The right cuff has a stitched ridge emblem. The gloves use segmented knuckle panels, finger seams and leather with a fine grain. The sleeves use a woven normal map and a separate weathered colour texture. Short-range occlusion and the clothing palette are baked into the `Patina` vertex layer.

## Pose contract

The GLB uses metres, +X right, +Y up and −Z forward. The right anchor starts at identity. Preserve the left anchor’s exported wrist angle. Both use unit scale.

| Node | Rest position or role |
| --- | --- |
| `Grip_R` | `(0, 0, 0)`, right hand curled around a vertical prop |
| `Grip_L` | `(0, 0.035, −0.300)`, left palm under a horizontal prop |
| `Palm_R`, `Palm_L` | Parent bones for each hand |
| `Sleeve_R`, `Sleeve_L` | Wrist pivots for independent sleeve and cuff adjustment |
| `{Thumb,Index,Middle,Ring,Little}_{01,02,03}_{R,L}` | Three joints per digit from knuckle to tip |

Use a separate scene root for the arms. Look up the prop's anchors on the prop and the hands' anchors on the arms because they have matching names. A grip carries all the geometry on its side, including the sleeve. Leave the armature object and bind matrices intact.

```js
import { clone } from 'three/addons/utils/SkeletonUtils.js';

const hands = clone(loadedArms.scene);
mount.add(hands, prop);
for (const name of ['Grip_L', 'Grip_R']) {
  const anchor = prop.getObjectByName(name);
  const hand = hands.getObjectByName(name);
  // This example assumes the prop and hands share a local frame.
  hand.position.copy(anchor.position);
  // Retain the exported wrist orientation when placing the neutral hands.
}

const index = hands.getObjectByName('Index_02_R');
const rest = index.quaternion.clone();
function setFingerAngle(radians) {
  index.quaternion.copy(rest);
  index.rotateX(radians);
}
```

Restore bone rotations from their original quaternions before applying procedural offsets. For props with transformed parent groups, convert anchor world transforms into the hands' local frame first. The arms have no baked clips. The game owns the gestures, pose offsets and transitions. This rig covers the first-person forearms and hands only. Wide wrist rotations or a fully opened hand may require per-pose corrections to the overlapping glove panels.

In Blender select `FieldRig_L` or `FieldRig_R` in the Outliner, enable viewport overlays and switch to Pose Mode. The sleeve follows the palm by default. Rotate its bone about the wrist to adjust where the arm exits the frame.

## Rebuild

Run from the repository root with Blender 5.2.1. The command replaces both generated files. Save hand edits separately or port them to the generator before rebuilding.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b -t 4 --factory-startup --python-exit-code 1 -P tools/blackwood/arms.py -- --proof /tmp/blackwood-arm-proof
```

The optional `--proof` argument reimports the exported GLB and renders four Cycles views. Omit everything after `arms.py` for an export without proof renders.

## Build checks

The exported pair has 33,660 triangles, 34 joints and six skinned primitives using three shared opaque materials. All four 256 × 256 texture tiles are embedded. The GLB is about 2 MiB.

A Three.js loading check cloned the skin with `SkeletonUtils`, tested both anchor transforms against all 23,842 exported vertices, checked weight sums, and rotated every joint independently. Each joint moved vertices on its own side only. A separate Blender check found outward-facing geometry on all 207 closed mesh islands. Review each new prop through the game camera, including motion extremes, because the skin does not automatically solve contact.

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

[reloads.js](../../src/weapons/defs/reloads.js) holds one take per gun. The same times drive the sound, ammo, magazine and hands. [reload.js](../../src/weapons/viewmodel/reload.js) plays them. Review with the contact sheet, for example [Auto](http://localhost:5173/tools/models/reload-sheet.html?prop=auto&n=16). Add `&crop=.55,.62,1.9` to magnify or `&view=under` to look from below. `node tools/models/shoot-sheets.mjs OUT "auto|prop=auto"` saves sheets.

[Grip offsets](../../src/weapons/viewmodel/grips.js) store three rotations per finger in centiradians. The fitted thumb uses independent opposition and bends. To review a fit, pause an orbit take before contact, during the hold and on return. The [reload tests](../../tools/blackwood/reloads.test.mjs) check contact depth, slipping, timing and sudden jumps. Small intersections can remain between sampled poses and on other silhouettes. First-person arm meshes end at the forearm or shoulder and can show open ends in orbit.
