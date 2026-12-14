# Camp assets

Outputs in `public/models/camp/`:

| file | what | tris | size |
| --- | --- | --- | --- |
| `camp.glb` | the whole camp as one arranged scene (3 tents with their contents and outdoor props) | 84,913 drawn (13 unique meshes, some used more than once) | 4.5 MB |
| `campfire.glb` | stone ring, firewood + tripod, hanging pot | 3,186 | 1.0 MB |
| `camp.json` | footprint radius, 140 circle colliders, fire spot, 3 entrances, prop bounds | | 16 KB |
| `_preview/*.png` | check renders (see below) | | |

Both GLBs: metres, +Y up, no lights or cameras. They are plain GLB with `EXT_texture_webp` (required)
and no Draco, meshopt or KTX2, so three's `GLTFLoader` needs no extra decoders. Materials are
double-sided PBR with base colour + normal only; metallic and roughness are plain factors. Textures
are WebP: 1024 for the tent canvas, wood, doors and ground sheet, and 512 for small props. The
campfire textures are 1024. `gltf-transform validate` reports no errors. The only warnings are
unused `TEXCOORD_1` on some primitives of `Tent_A`.

## Sources and licences

The licence details below are copied word for word from each GLB's `asset.extras`. Both models are
**CC-BY-4.0**. Commercial use is allowed. **Attribution is required**: credit the author and link the
source and licence in the game's credits. Neither model is non-commercial.

| file | title | author | licence | source |
| --- | --- | --- | --- | --- |
| `assets/raw/camp/camp_props.glb` | Camp Props | A9908244 (https://sketchfab.com/A9908244) | CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/) | https://sketchfab.com/3d-models/camp-props-dfdaa75f24cb4d1eb1916834c0477af1 |
| `assets/raw/camp/camp_fire.glb` | Camp Fire | madking (https://sketchfab.com/madking) | CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/) | https://sketchfab.com/3d-models/camp-fire-ebb469d5ea764316b3f443e22efa94c0 |

Suggested credit line: *"Camp Props" by A9908244 and "Camp Fire" by madking (Sketchfab), CC BY 4.0, modified (decimated, re-arranged, re-textured).*

## What the sources contained

**camp_props.glb** (104 MB, 1,067,436 tris, 28 meshes, 21 materials, 62 PNGs). This is an
**arranged scene, not a prop sheet**. It holds two furnished tents side by side, about 4 m apart,
already in metres at real scale. Ridges are about 3.0 m high, the camp-bed top is 0.35 m and the table
is 0.76 m. Nothing was rescaled. The two tents are:
- an A-frame tent: plank floor and back gable with a corrugated-metal window, a canvas roof, and plank
  "porch" boards that carry the roof down to the ground at the front. Inside are a rug, a mattress
  with a blanket, two cushions and an open crate.
- a green canvas wall tent with a pole frame, a ground sheet, front curtains and middle curtains, all
  tied back. Inside are a camp bed (tube frame, bed cloth, blanket, pillow), a table with two crate
  stools and two chests.

Most of the triangles sat in meshes the player barely sees:
- Five flat bed "webbing" sheets (`Object_25/26/28/29/30`, about 127k tris each, 1 cm thick) under
  the bed cloth. They were deleted.
- The bed tube frame had 124k tris, the mattress 118k and the green canvas 103k.

`Crates`, `Chests` and `Tent poles` were each a single mesh spread across both tents. They were split
by loose parts and grouped by touching bounds. The materials used `KHR_materials_transmission` (on
glass) and `KHR_materials_specular` (on the rug and table). Both extensions were removed.

**camp_fire.glb** (31 MB, 3,186 tris, 9 PNGs, up to 4k). It holds a stone ring (`kaya`, Turkish for
"rock"), firewood plus a three-leg tripod (`odun`, "firewood"), and a hanging pot. It came from FBX
in centimetres with an extra ×100, so it was about 8.5 units across. It was scaled to a **1.5 m outer
ring diameter**. That makes the tripod 1.48 m tall and the pot about 0.35 m wide, hanging 0.4–0.67 m
above the ground. The origin is the centre of the firewood (= the ring centre) at ground level, with
the stone bottoms at y=0. The nodes are `Stones`, `Logs` and `Pot`. The materials were renamed
`Stone`, `Wood` and `Pot_iron`. All 3,186 triangles were kept.

## What was done to camp.glb

1. Every mesh was baked into world space. The webbing sheets were deleted. Both door-curtain
   materials were merged into one, because their textures were almost identical.
2. Each mesh was reduced to its own triangle budget:
   - **Cloth** (canvas, curtains, mattress, blankets, cushions, pillow, bed cloth) was simplified with
     meshoptimizer (`npx @gltf-transform/cli simplify`, error 2%) and kept smooth normals. Blender's
     collapse decimate tore the layered curtain folds into shards, so it was not used for cloth.
   - **Hard props** (A-frame planks, bed tubes, table) used Blender collapse decimate with 40° sharp
     edges.
   - Crates, chests, poles and the window were kept at full detail.

   Budgets: green canvas 103k→11k, A-frame canvas 35k→6k, A-frame planks 11k→6k, curtains 27.6k→2.6k
   each, mattress 118k→2.9k (the error limit stopped it above the 1.2k target), bed frame 125k→2.5k,
   blankets about 1.4k, pillow 0.5k.
3. Each prop was joined into one node with an English name and its origin at the bottom centre of its
   bounds. The top-level nodes are: `Tent_A` (A-frame), `Tent_B` (green), `Tent_C` (linked copy of
   `Tent_B`), `Bed_1-2`, `Mattress_1`, `Rug_1`, `Cushion_1-2`, `Table_1-2`, `Chest_1-5`, `Crate_1-11`.
   Copies share mesh data in the GLB.
4. **Layout.** The fire spot is the origin. The tents stand at 90°, 210° and 330° around it with their
   doors facing it, and each front edge is 4.2 m from the fire, so the 3 m radius around the origin
   is clear. `Tent_B` is at -Z in three; `Tent_A` and `Tent_C` are lower-left and lower-right.
   - `Tent_C` holds a copy of the bed, the chests and the stool crates, but no table.
   - Outdoor props stand against the tents' outer walls in the back half, away from the gap
     centrelines: a 3-crate pile by `Tent_B`, a chest and a crate by `Tent_A`, and a work table with
     two crate stools by `Tent_C`.
   - Each tent group was lifted so its floor bottom (A-frame planks, ground sheet) is at y=0. The
     lowest vertex is -0.04 m (canvas skirt and pole stakes).
5. **Materials.** The metallic/roughness maps were dropped. Metal parts (tent poles, bed frame,
   corrugated metal) use metallic 0.35 and roughness 0.55; everything else uses metallic 0 and
   roughness 0.85. Glass is plain alpha `BLEND` at 0.35 with no transmission. Unused UV sets were
   removed (the source had 4 on every mesh).

## camp.json

All values are in glTF/three camp-local metres. Blender (x, y, z) maps to three (x, z, -y).
- `radius`: 11.63, the furthest vertex from the origin in XZ.
- `fire`: {0, 0, 0}, where `campfire.glb` goes. The space around it is clear for 3 m, and the tent
  fronts are 4.2 m away.
- `entrances`: 3 points on the rim (direction × radius) at the middle of each gap: (-10.07, -5.82),
  (0, 11.63) and (10.07, -5.82). `minWidth` (4.76 m for each) is twice the narrowest clearance from
  any collider along that gap's centreline, measured from 3 m out to the rim. The +Z gap at (0, 11.63)
  is the natural trail entrance.
- `colliders`: 140 circles with radii 0.35–0.98, each tagged with the `name` of its prop.
  - Each tent has 32 circles of r 0.35 along its side and back walls, so the door facing the fire is
    open and the tents are enterable.
  - The A-frame's side rows sit 1.85 m from the ridge line, where the roof is about 0.8 m high, so
    the camera does not clip the sloping roof.
  - Beds, tables, chests, crates and the mattress are covered by 2–3 circles each.
  - Rug, ground sheet and cushions have no colliders.
- `props`: each top-level node's world-space bounding box as `size` and `center`.
- `tris`: 84,913.
- `notes`.

## Previews (`public/models/camp/_preview/`)

These are Workbench renders with studio light on a dark-green ground plane. The red boxes are 1.8 m
tall.
- `top.png` — orthographic top-down. It shows the colliders (red rings), the 3 m clear circle and the
  footprint radius (yellow), and the gap centrelines (cyan dots).
- `top_cut.png` — the same view, cut at 1.4 m so the tent contents show under their colliders.
- `eye_0/1/2.png` — eye level (1.7 m) from just outside each entrance, looking at the fire.
- `door_tent_b.png` — the 1.8 m box inside `Tent_B`'s doorway. It has clear headroom; the ridge is
  3.1 m high.
- `door_tent_a.png` — the A-frame interior.
- `overview.png` — a 3/4 aerial view.
- `campfire.png` — a close-up of `campfire.glb` with a 1.8 m box.

## Re-run

```sh
B=/Applications/Blender.app/Contents/MacOS/Blender
$B -b --factory-startup --python tools/camp_build.py -- \
  --props assets/raw/camp/camp_props.glb --fire assets/raw/camp/camp_fire.glb --out public/models/camp
$B -b --factory-startup --python tools/camp_preview.py -- --dir public/models/camp
```

The build takes about 20 s and needs `npx` (it calls `@gltf-transform/cli simplify` on temporary
files). The layout settings are at the top of the layout section in `tools/camp_build.py`:
`FRONT_GAP`, the tent angles in `LAYOUT`, and the `outdoor(...)` placements. The triangle budgets are
in `BUDGET`.

## Known limits

- The A-frame interior is low at the sides. The wall colliders keep the player about 1.85 m from the
  ridge line, but the mattress and cushions fill most of the floor anyway.
- `Tent_C` is an exact copy of `Tent_B`, rotated. From some angles that is noticeable.
- The outdoor crates are copies of the small stool crates (0.5 × 0.45 × 0.5 m). The only large open
  crate is inside `Tent_A`.
- `props[].size` is a world-axis bounding box, so rotated props report larger sizes than they really
  are.
