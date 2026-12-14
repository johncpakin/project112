# zombieForest compact art

The five closed game props share a fir stamp, worn edges, painted field numbers and the same character rig interface. All geometry, markings and texture data come from the local generator. The models use fictional silhouettes without functional internals. The Ember variant uses a separate emissive material for its blue chevrons.

| Game ID | Visual cue | Triangles | Material draws |
| --- | --- | ---: | ---: |
| pistol | Graphite and olive, brown grip, twin orange slashes | 19,564 | 5 |
| ember | Porcelain white fins and a blue glass spine | 20,112 | 6 |
| uzi | Squared body and brown ribbing | 29,268 | 4 |
| mp5 | Blue-grey sweeping profile with a cloth band | 33,488 | 5 |
| p90 | Olive arches under a raised bridge and amber insert | 32,272 | 4 |

## Rebuild

Run this from the project root. The build replaces the generated master and the five GLBs, so save any direct Blender edits under another name first.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -t 6 \
  --python-exit-code 1 -P tools/blackwood/compact.py
```

For a single prop preview, append `-- --preview /tmp/blackwood-art --only ember`. To render all five without writing the library, append `-- --preview /tmp/blackwood-art --draft`. The preview uses Cycles and produces left and rear three-quarter views.

## Editing and runtime

Open `assets/blackwood/compact.blend` to edit individual named pieces and bevels. Each collection has its own root with locally positioned markers. Root offsets spread the props out for inspection in Blender. Changes that need to survive regeneration belong in the corresponding design function in `tools/blackwood/compact.py`.

Each file in `public/models/blackwood/` has a root named for its game ID. It contains a fixed mesh, the animated `Motion` node and four identity-oriented markers. The runtime uses Y up and negative Z forward. `Grip_R` is the origin, `Grip_L` places the other hand, `Aim` controls camera framing and `Tip` locates the visual effect. The armature and motion live outside each prop.

The generator checks the node hierarchy, geometry budgets and embedded images on every build. Keep vertex colours, UVs and normals on both meshes. The palette and edge polishing use `COLOR_0`, multiplied by the shared surface texture. The glTF also carries a normal map and a packed roughness and metalness map. The same image sampler settings apply to all finishes.
