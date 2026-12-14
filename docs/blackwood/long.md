# zombieForest long props

The four original game props use the same separate hand rig as the rest of the zombieForest set. Each GLB has a fixed exterior and an independently animated `Motion` node. The game controller supplies animated movement, hand placement and effects. The Watchtower lens is painted glass for the exterior view. The zoom overlay supplies the scoped view.

| Game asset ID | Art direction | Triangles | Material draws |
| --- | --- | ---: | ---: |
| `ak` | Amber field tape, red walnut, ridged blued metal | 20,116 | 5 |
| `m4a1` | Olive lattice, graphite crown, twin ochre stripes | 30,576 | 4 |
| `garand` | Swept walnut, stitched leather and brass pine medallion | 25,672 | 5 |
| `sniper` | Green cowl, knurled metal, cool lens, stitched cheek pad | 35,398 | 4 |

All geometry, texture tiles, paint and graphic marks are generated locally in Blender. The source uses no downloaded models or image maps. Procedural wood grain, woven cloth and weathered metal are packed as pigment and surface-finish maps. The `Paint` vertex attribute supplies local colours and polished edges.

## Source and rebuild

Open `assets/blackwood/long.blend` in Blender. Each collection keeps its own named, individually editable meshes and a parent that spaces the four props apart for inspection. Use Material Preview for the packed finishes. Save hand edits in a separate copy. Running the generator replaces the generated source file and all four exports.

Run from the project root with Blender 5.2.1 LTS or a compatible installation.

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup -t 3 --python-exit-code 1 -P tools/blackwood/long.py
```

Append `-- --proof /tmp/blackwood-long` to reimport the final GLBs in an empty scene and render two inspection views per prop. Image 0 shows the silhouette, image 1 shows the surfaces facing the first-person camera.

## Runtime contract

The generator combines mesh copies by motion group and material during export. It checks the named locators, colour channel, UVs, normals, triangle count, draw count and absence of an embedded rig. The runtime files live in `public/models/blackwood/` with one GLB per asset ID.

The GLBs face down local −Z with +Y up. In the Blender source, the locators are prefixed with the asset ID to keep names unique. Exports strip the prefix and return the parent to the origin. `Grip_R` is the prop origin and `Grip_L` is the support hand contact. `Aim` and `Tip` are visual markers for the game camera and effect placement. The shared arms are loaded separately. Preserve the glTF `COLOR_0` channel when adjusting or compressing a model, as the pigment tiles alone only provide surface variation.
