# Hollow · wardrobe

[Full body](http://localhost:5173/tools/models/?base=hollow) · [Face](http://localhost:5173/tools/models/?base=hollow&view=portrait) · [Walk](http://localhost:5173/tools/models/?base=hollow&clip=walk) · [Earlier civilian](http://localhost:5173/tools/models/?base=civilian)

Run `npm run dev` from the project root if the studio is offline. Drag to orbit and scroll to zoom. The close cameras follow the relevant bone through playback. The relaxed study pose is for the viewer. Choose **bind pose** for the original T-pose or select one of the 16 game clips. **Save view** records the choices, camera preset and clip in a JSON file with a local preview link. **Download GLB** sets the current selections as the file defaults and preserves the full set of clips, shape keys and material options.

## Outfits

Choose an **Outfit** or use the arrows beside it to cycle through the wardrobe. You can pause a movement and change outfits without resetting the pose. **Body only** restores the complete skin. **Download GLB** includes the active outfit, all build keys and all 16 body clips. **Test in forest** applies the selected look to regular spawns.

[Before and after fitting](hollow-fit-comparison.jpg) · [Shirt combinations](hollow-layers.jpg) · [All eight original looks](hollow-outfits.jpg)

### Shirt and headwear

**Trail Crew**, **Backwoods** and **Road Crew** each have a Shirt selector with the original tee, a faded striped tee, a ripped olive tee, a ribbed tank, a torn charcoal tank and no shirt. Use **Headwear** on any hatted outfit to remove its hat, helmet or beret while keeping the rest of the kit. A saved view, a downloaded model or a forest preview retains the selected layers. Ordinary spawns also mix these options.

| Example | Studio |
| --- | --- |
| Backwoods, overalls only | [No shirt or cap](http://localhost:5173/tools/models/?base=hollow&outfit=backwoods&top=bare&cap=off) |
| Backwoods with a ribbed tank | [No cap](http://localhost:5173/tools/models/?base=hollow&outfit=backwoods&top=tank&cap=off) |
| Backwoods with a ripped tee | [Trucker cap](http://localhost:5173/tools/models/?base=hollow&outfit=backwoods&top=torn&cap=on) |
| Trail Crew with jeans | [Torn tank](http://localhost:5173/tools/models/?base=hollow&outfit=crew&top=ash) · [Faded tee](http://localhost:5173/tools/models/?base=hollow&outfit=crew&top=rust) |
| Road Crew | [Ribbed tank](http://localhost:5173/tools/models/?base=hollow&outfit=road&top=tank&cap=on) |

### Fit and coverage

The [fitting step](../../tools/models/garment_fit.py) samples each build's actual torso and arms. It adjusts the garment panels along the surface normals, smooths the adjustment across neighboring vertices and checks clearance again. The jacket has more ease than the tees. The result is baked into the build shapes. The [alternate tops](../../tools/models/hollow_tops.py) use an offset copy of the torso surface with Hollow's skin weights. Texture cutouts define the neck, armholes, hem and tears. One shared layer adds a draw when an alternate shirt is visible.

The complete skin remains in the source. Switching outfits changes which triangles are drawn. The original Trail Crew cut skips 8,602 covered body triangles to avoid clipping and reduce rendering. A sleeveless, torn or shirtless combination restores the upper torso and arms. Body only restores all 34,048 body, eye and dental triangles. The original shirt and hat have separate index ranges, so removing a helmet leaves the pack and straps intact.

### Base looks

| Studio link | Clothing |
| --- | --- |
| [Woodland Patrol](http://localhost:5173/tools/models/?base=hollow&outfit=patrol) | Woodland camouflage, field helmet, webbing and pack |
| [Desert Medic](http://localhost:5173/tools/models/?base=hollow&outfit=medic) | Sand camouflage, field bag, marked pack and red beret |
| [Logger](http://localhost:5173/tools/models/?base=hollow&outfit=logger) | Buffalo plaid, weathered denim and orange watch cap |
| [Backwoods](http://localhost:5173/tools/models/?base=hollow&outfit=backwoods) | Denim bib overalls, stained T-shirt and trucker cap |
| [Park Ranger](http://localhost:5173/tools/models/?base=hollow&outfit=ranger) | Khaki uniform, dark green trousers and campaign hat |
| [Road Crew](http://localhost:5173/tools/models/?base=hollow&outfit=road) | Orange work bibs with visibility bands and a yellow hard hat |
| [Sunday Best](http://localhost:5173/tools/models/?base=hollow&outfit=sunday) | Dark suit, striped tie, pocket square and dress shoes |
| [Trail Crew](http://localhost:5173/tools/models/?base=hollow&outfit=crew) | Distressed Blackwood Forest Service shirt, ripped jeans and lace-ups |

The [wardrobe generator](../../tools/models/hollow_outfits.py) fits MakeHuman system clothing to the same helper cages as Trail Crew, then adds the fabric patterns, damage, original headwear and accessories. Each base outfit uses a single skinned mesh and a single material with a color atlas and a normal map. Long sleeves use an additional body index to hide the forearms. Clothing follows the existing skeleton. Fast arm swings and extreme torsos can still cause some overlap around the straps or cuffs.

The studio loads each additional outfit once on first selection. The forest loads the smaller runtime versions, about 9.4 MB total for the garment files including the additional tops, and shares fitted geometries by build. The outfit files in `public/models/characters/outfits/` are garment layers. For a complete dressed character use the studio download.

## Base outfit

[Compare all five builds](hollow-trail-crew.jpg) · [Facial swelling](hollow-swelling.jpg) · [Medium](http://localhost:5173/tools/models/?base=hollow&build=medium) · [Bloated](http://localhost:5173/tools/models/?base=hollow&build=bloated) · [Body only](http://localhost:5173/tools/models/?base=hollow&build=bloated&outfit=study)

In the normal campaign, regular walkers, runners and crawlers use Hollow. The game shuffles through all eight outfits before reusing one. Each spawn also draws from four builds, three skins and three eye materials. The existing voice and behavior systems still use the actor type. Explicit creature spawns and the boss retain their rigs. The original civilian wardrobe remains a separate development preview.

**Medium** sits halfway between Lean and Stocky. **Bloated** expands the cheeks, skull, neck, belly and limbs around the existing rig. It's available for inspection and explicit forest previews. The ordinary spawn pool excludes it. There is no pop effect or special encounter logic yet.

The simple shorts in the body study are surface color. The shirt, jeans and lace-ups are actual skinned geometry with build shapes. They follow the skeleton without runtime cloth simulation.

The [outfit generator](../../tools/models/trail_crew.py) fits MakeHuman system clothing to Hollow's cage, shapes the hem and sleeves, tucks the waistband, and adds the original Blackwood print, weathering and tears. The three pieces share one material and texture atlas. Covered triangles are skipped while skin behind intentional tears remains visible. The studio retains a second complete body index for fitting future garments. Changing the cut or tear locations may require changing the coverage mask. The screen print uses macOS DIN Condensed Bold.

[Studio](hollow-crew.jpg) · [Crawl](hollow-crew-crawl.jpg) · [Bloated walking](hollow-crew-walk.jpg) · [Bloated body](hollow-bloated-body.jpg) · [Scream](hollow-bloated-scream.jpg)

## Jaw motion

[Open the jaw controls](http://localhost:5173/tools/models/?base=hollow&view=portrait&clip=idle&panel=motion) · [Forest playtest](http://localhost:5173/?body=hollow&skip=generator) · [Scream preview](hollow-motion.jpg)

Use **Try scream** for a single gasp, sustained gape, clench and return to idle. The movement selector can loop a clip for inspection. **Pause** freezes the jaw with the body. Switch off **Animate jaw** or select **bind pose** to inspect the fixed mouth. Choosing a mouth under **Appearance** also sets the starting rest opening.

| Control | Effect |
| --- | --- |
| Breaths / min | Base idle rhythm. Walking and running increase the rate. Zero removes the breathing cycle. |
| Twitches / min | Average frequency of irregular snaps, including occasional double snaps. Zero disables them. |
| Rest opening | 0% is clenched, 50% is the original snarl and 100% is a gape. |
| Maximum opening | Limits the widest pose, including screams. |
| Response speed | Controls how quickly the jaw follows a change in movement. |
| Crowd variation | Randomizes timing and opening per spawn around the selected settings in the forest. Zero keeps the selected rates while preserving individual phases. |

The face follows the current animation time, including playback speed changes. Attacks close near the clip's contact time. Feeding repeats bites, stumbles slacken the jaw and death lets it settle. The skin sections and teeth use the same weights. A separate seed keeps facial variation independent of the director.

**Save view** preserves the sliders, the studio link and the live playtest link. **Download GLB** retains the appearance, static mouth selection, shape keys and original body clips. Procedural motion runs in the studio and forest code.

### Crowd limits

**Test in forest** fixes the regular spawns to the selected studio look. The studio loads the complete editable model. The forest uses a 6.9 MB [runtime model](../../public/models/characters/hollow-runtime.glb) with half-size texture maps and shared geometry per build. When the first eligible head comes into view, the game requests [256 KB of jaw deltas](../../public/models/characters/hollow-jaw.bin) once. Missing detail leaves the static mesh usable.

The nearest four eligible heads get moving jaws. A 25 cm preference for already active faces avoids rapid switching. Updates run at up to 30 Hz within 4 m and 10 Hz out to 10 m. Motion fades over the final 2 m. Offscreen and out-of-range actors use static geometry without a mouth shader. A shared copy of the detail stays cached for re-entry. Body animations retain their existing scheduling.

Tune `game.zombies.settings.faces` in a running preview or edit [the defaults](../../src/enemies/config.js). Set `maxFaces` to zero to stop all facial detail. Inspect `game.zombies.stats().faces` for active faces, updates in the last frame and the shared load state.

## Choose a look

| Control | Options | What changes |
| --- | --- | --- |
| Build | Gaunt, Lean, Medium, Stocky, Bloated | Chest, shoulders, abdomen and limbs on a shared skeleton |
| Skin | Original, Rime, Cinder | Color, wounds, blood trails, surface relief and roughness |
| Mouth | Snarl, Clench, Gape | Lip shape, chin and lower teeth |
| Eyes | Amber, Clouded, Bloodshot | Sclera, iris and pupil |
| Head injury | Intact, Brow, Torn ear | The original head, a cut across the brow or a torn right ear |

The controls work independently. The original snarl and amber eyes remain the defaults. Try the [clouded eyes and clenched teeth](http://localhost:5173/tools/models/?base=hollow&build=gaunt&skin=rime&view=portrait&eyes=clouded&mouth=clench&injury=brow) or inspect the [ear in profile](http://localhost:5173/tools/models/?base=hollow&skin=cinder&view=profile&eyes=bloodshot&mouth=gape&injury=torn-ear).

[Head comparison](hollow-heads.jpg) · [Build comparison](hollow-builds.jpg) · [Chest](hollow-chest.jpg) · [Back](hollow-back.jpg) · [Rime](hollow-rime.jpg) · [Cinder](hollow-cinder.jpg) · [Clench](hollow-clench.jpg) · [Torn ear](hollow-ear.jpg)

[Full body preview](hollow-full.jpg) · [Face preview](hollow-portrait.jpg)

## Source and scope

The [Studio New Punch example](https://www.studionewpunch.com/product/modular_zombie_male/) guided the visual direction. The geometry starts from the project's MakeHuman adult base with age, build and expression targets, followed by local shape edits to the cheekbones, brow, throat, torso and mouth. Hands use the existing finger joints. Skin color, surface relief, occlusion and roughness are baked in bind space. The chest, costal margins, shoulder blades and spine have sculpted depth. Most wounds use surface maps. The brow and ear also change the mesh. The ear is a closed, reshaped stump. There is no detachable part or injury animation.

## Files

- [Editable Blender scene](../../assets/characters/hollow-fitted.blend) opens in rest position. The skin has 13,378 quads. Use the **Select Body**, **Select Eyes** and **Select Teeth** vertex groups to isolate parts. Unhide **Hollow rig** and switch its armature data to **Pose Position** to preview actions. All 24 images are packed. The **Select Shirt**, **Select Jeans** and **Select Lace-ups** vertex groups isolate each garment. Disable **Hide covered skin** to see the full underlying mesh while editing. The original [first pass](../../assets/characters/hollow.blend) is preserved.
- In Blender, start with **Basis**. Choose at most one key from each group of **Gaunt / Medium / Stocky / Bloated**, **Clench / Gape** and **Brow / Torn ear**. Set the chosen keys to 1. Pair a head injury with the matching material in the **Head** slot. Use the **Body** slot for Body, Rime or Cinder and the **Eyes** slot for Eyes, Clouded or Bloodshot. The studio pairs materials and keys automatically.
- [Studio GLB](../../public/models/characters/hollow.glb) has one skeleton, 65 joints and five material groups. The default Trail Crew mesh draws 35,678 triangles including eyes and teeth. The body study draws 34,048. Lean is 1.739 m tall in bind pose. Body textures are 2048² WebP. The affected side of the head has its own 1024² atlas. The material options use KHR_materials_variants. Viewers without variant support can display the chosen default when they support WebP and morph targets.
- [Source data and credits](../blackwood/README.md#rebuild-the-civilian) cover the MakeHuman base, targets and system assets. The game supplies the [animation rig and clips](../ANIMATIONS.md).

## Rebuild

The Python generator is the source for this pass. Manual changes to the Blender copy stay in that file. Preserve edits before rebuilding.

```sh
python3 tools/models/civilian_sources.py --infected
uv run --no-project --with numpy --with pillow --with scipy python tools/models/infected.py
uv run --no-project --with pillow python tools/models/hollow_runtime.py
uv run --no-project --with numpy --with pillow --with scipy python tools/models/hollow_outfits.py
node --test tools/models/*.test.mjs
```

The wardrobe command also accepts individual IDs such as `logger ranger` or `tops`. Rebuild all outfits after modifying the underlying body, shape keys or coverage mask.

The optional Blender step for Trail Crew restores each source quad from its two export triangles. It stops if the editable copy already exists.

```sh
/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 -P tools/models/hollow_blend.py
```
