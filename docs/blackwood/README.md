# zombieForest model viewer

The [normal campaign](http://localhost:5173/) uses the shared arms with nine test slots. Keyboard and wheel selection follow the same order. Regular zombies use [Hollow’s eight outfits](../models/hollow.md). The civilian and boss wardrobe experiments require an explicit preview.

## Try it locally

Start `npm run dev` from the repository root if Vite is stopped. The links below assume port 5173. The model viewer is a developer page served by Vite. The game flags also work in the production build.

- [Infected studio](http://localhost:5173/tools/models/) opens [Hollow](../models/hollow.md) for outfit and body review. The [civilian wardrobe](http://localhost:5173/tools/models/?base=civilian) lets you dress the civilian, change the hat or pack, preview movements and shuffle looks. Drag to orbit and scroll to zoom. The address tracks your selection.
- [Boss studio](http://localhost:5173/tools/models/?base=boss&look=shelf) shows the current boss with shelf fungus. Bramble crown is available by explicit selection. Both are cosmetic.
- [Armory](http://localhost:5173/tools/models/?prop=garand) lets you select field or fingerless gloves. Complete artist rigs keep their original hands. Hide the arms to review the silhouette. Under **Camera & motion**, select a first-person take to play it in a loop. Drag the time slider to pause on a frame. **Replay** starts the take over. Try the [Double Barrel reload](http://localhost:5173/tools/models/?prop=double&take=reload), [Pump motion](http://localhost:5173/tools/models/?prop=pump&take=fire) and [Garand reload](http://localhost:5173/tools/models/?prop=garand&take=reload).
- [Generator Camp playtest](http://localhost:5173/?skip=generator&prop=pump) starts with slot 7. Use the wheel or keys 1–9 to switch. T previews the inspect gesture.
- [Earlier loadout](http://localhost:5173/?arsenal=legacy) loads the seven previous models for comparison. [Wardrobe experiment](http://localhost:5173/?wardrobe=field) opts into the civilian variants independently.

### Compare the hands

When slot 4 is equipped, press **4** again to cycle AK → AK-74M → AK47 → M4A1. The number keys and wheel still cover nine slots. The new art loads on first selection. All four models share the slot's current HUD counts. A fresh game restores the default order.

- [Cransh's AK-74M in game](http://localhost:5173/?prop=ak74m) retains the artist's hands and all eight clips. Use [Orbit · Reload](http://localhost:5173/tools/models/?prop=ak74m&take=orbit-reload) to pause and inspect contact. Drag to turn, right-drag to pan and scroll to zoom. The first-person menu also has both partial takes, draw, fire, idle, walk and run.
- [wburton's AK47](http://localhost:5173/?prop=ak47) starts with the fitted [fingerless gloves](arms.md). Choose **Hands** in the studio to compare the two shared rigs. Add `?gloves=fingerless` to the normal game for the other slots.
- [Original rig comparison](http://localhost:5173/tools/models/?prop=ak&take=reload&rig=original) plays the earlier artist takes. [Mixed loadout](http://localhost:5173/?arsenal=mixed) restores the earlier combined rigs in slots 1, 3, 4, 8 and 9. Legacy and mixed modes keep fixed models.
- [Local M4A1 materials study](http://localhost:5173/tools/models/?prop=m4a1&take=study&art=download&hands=off) compares drcrazzie's model with the custom one. The downloaded GLB has a single 0.042-second transform clip and no hand rig. It stays in the ignored source folder. Its play link opens the custom version.

The [slot list](../../src/weapons/defs/index.js) sets the campaign order. The viewer can substitute a model in one slot for the current session. Open the normal campaign again to restore the default.

| Key | Campaign | Alternate test |
| --- | --- | --- |
| 1 | Trail Pistol | |
| 2 | Ember | |
| 3 | MP5 | [Uzi](http://localhost:5173/?prop=uzi), [P90](http://localhost:5173/?prop=p90) |
| 4 | AK | [AK-74M](http://localhost:5173/?prop=ak74m), [AK47](http://localhost:5173/?prop=ak47), [M4A1](http://localhost:5173/?prop=m4a1) |
| 5 | Garand | |
| 6 | Double Barrel | |
| 7 | Pump | |
| 8 | Auto | |
| 9 | Watchtower | |

**Save look** downloads a small JSON recipe. Open its `preview` link to continue editing or its `play` link to force that look during a test. **Export GLB** packages a fresh bind-pose copy of the selected character, the fitted garment and all available animation clips. For another art pass, import the GLB into Blender. The base models and clips retain their original provenance. See [Characters](../CHARACTERS.md) and [Animations](../ANIMATIONS.md) before sharing files. Exporting a model does not add it to the campaign.

## Wardrobe

The civilian begins with an adult MakeHuman mesh. The four clothing cuts are a striped shirt, a field jacket, a T-shirt and work overalls. Eight presets combine those clothes with hats and packs. The four previous infected remain available for explicit encounters. The boss has two cosmetic variants. A recipe like `ranger.brim.roll` selects the jacket, ranger hat and bedroll.

The [builder](../../tools/models/civilian.py) applies the body shape, fits garments to the MakeHuman clothing cages, removes covered skin and transfers the weights into the existing game skeleton. It adds distressed colours and pairs each visible body with the fitted clothing in one draw. The [game library](../../public/models/characters/civilian.glb) has one default scene and three alternate meshes. Use **Export GLB** in the viewer to open a chosen outfit and all 16 animated clips in Blender.

[wardrobe.js](../../src/enemies/wardrobe.js) selects presets from different lists for the trails and camps. Each preset names a fitted mesh and optional headwear and pack. The accessories share the character skeleton and add one draw per pass. Actors share geometry and materials across the pool. Hit detection still uses the base animation rig. The original wardrobe links remain valid for the viewer. Previous internal filenames and Codex identifiers stay stable for saved references.

### Rebuild the civilian

Inputs come from the [MakeHuman base data](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data) and [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html). Their source headers identify the base mesh, targets, weights, skin and clothing as CC0. Credits include Manuel Bastioni, Data Collection AB, Joel Palmius, Jonas Hauquier and MakeHuman contributors. See the [MakeHuman licence notes](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md). The existing game animation sources are documented separately in [Animations](../ANIMATIONS.md).

The first command verifies cached source hashes and downloads missing sources into the ignored `assets/raw/civilians` folder. The second regenerates the game library, using the existing Ch10 animation rig. Neither command is required to play.

```sh
python3 tools/models/civilian_sources.py
uv run --no-project --with numpy --with pillow --with scipy python tools/models/civilian.py
```

## Blender libraries

| Editable scene | Contents | Source |
| --- | --- | --- |
| [Arms](../../assets/blackwood/arms.blend) | Field gloves, sleeves, watch and independently posed hands | [Generator](../../tools/blackwood/arms.py) · [Rig notes](arms.md) |
| [Compact](../../assets/blackwood/compact.blend) | Trail Pistol, Ember, Uzi, MP5 and P90 | [Generator](../../tools/blackwood/compact.py) · [Art notes](compact.md) |
| [Long](../../assets/blackwood/long.blend) | AK, M4A1, Garand and Watchtower | [Generator](../../tools/blackwood/long.py) · [Art notes](long.md) |
| [Scatter](../../assets/blackwood/scatter.blend) | Double Barrel, Pump and Auto | [Generator](../../tools/blackwood/scatter.py) |

All twelve original props export a fixed exterior, a movable `Motion` node and four marker nodes. The [view model](../../src/weapons/viewmodel/blackwood.js) moves one actor between props. The [animation code](../../src/weapons/viewmodel/performance.js) samples the same timeline in the game and in the Armory. It controls glove contacts, finger curls, sleeves and the moving artwork. The GLBs alone have no baked clips.

The [catalogue](../../src/weapons/defs/blackwood.js) reuses campaign audio. The Double Barrel has continuous one- and two-count takes. The Garand uses a single 2.48-second take. The Pump preview shows one loop. Some models share gesture patterns with different framing and timing. Dedicated sound design and owner review remain open.

The following command regenerates the four scenes and their [runtime GLBs](../../public/models/blackwood/). Save manual scene edits separately before rebuilding because each generator replaces its outputs. Run only the desired generator when iterating on one library.

```sh
blender="/Applications/Blender.app/Contents/MacOS/Blender"
for library in arms compact long scatter
do
  "$blender" --background --factory-startup -t 3 --python-exit-code 1 -P "tools/blackwood/$library.py" || exit 1
done
```

## Review checklist

Run `node --test tools/blackwood/*.test.mjs` for the prop contacts, outfit combinations, skeleton weights, pooling and seeded spawn checks. Run `npm run build` for the game and `node codex/seed.js --check` for the Codex.

During playtesting, review clothing intersections during crawls and falls, hand contact during fast transitions, and crowd frame times at Checkpoint Echo. The wardrobe adds geometry and shadow work. A sustained high-refresh combat run with the new art remains unverified.

### Visual review

Captured from the viewer and running game during the civilian and glove review.

- [Civilian in a trail shirt](../models/civilian.jpg) and [jacket in a crawl](../models/crawl.jpg)
- [Palm side](../models/wrist.jpg), [side profile](../models/side.jpg) and [back of the wrist](../models/watch.jpg)
- [Fitted thumb in profile](../models/fingerless-thumb.jpg), [the return in the game camera](../models/fingerless-return.jpg) and [the artist rig in orbit](../models/artist-orbit.jpg)
- [Three outfits in the forest with the player flashlight](../models/forest.jpg)
