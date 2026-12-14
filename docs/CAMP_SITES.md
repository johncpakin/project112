# Camp sites

## Lives and checkpoints

The three hearts above HP last for the whole run. Health regenerates separately. Each death costs
one heart. Retry inside the current camp, including deaths on its arrival rim. Active encounters
restart there. A death during Survivor Camp's boss wave retries that wave. On a trail you return to
the last secured camp, or to spawn before the first camp. After the third death, click **Game Over**
to start a new run with three hearts.

## Fire Watchtower (camp 4)

![The completed lookout above the timber stacks](watchtower.jpg)

Both orders through Blackwood Generator Camp and Checkpoint Echo lead to the lookout at (158, 130).
The last trail is 112 m from Checkpoint Echo or 109 m from Blackwood. Use `?skip=watchtower` for a
direct playtest. Hold **E** at the timber stacks for four seconds. Press **E** at either ladder
or the foot of the switchback stairs to reach the sixth-story deck, 18 m above the clearing.
The player takes 10 seconds by ladder or 14 seconds by stairs. Walk onto the clear catwalk
to see the ladders and all four feet from above. The map rotates with your view. The teal arrow
shows your position, red dots mark base attackers and gold chevrons mark climbing zombies.
The last enemy stays marked even if the deck blocks your view.

![The catwalk view of a ladder climber and a crawler at the base](watchtower-catwalk.jpg)

The four waves contain 8, 12, 16 and 20 attackers, including 1, 2, 2 and 3 crawlers respectively.
Crawlers always attack the base. An upright zombie that loses the use of its legs on the approach
switches to the nearest support. Every fifth upright attacker also attacks the base. The others
take the two ladders and the stairs in rotation. They spend about 15–20 seconds ascending.
Each hit costs four points of shared integrity. Hold **E** at the yellow box beside the stair
opening for 1.8 seconds to restore up to 30 points once per wave. Between waves, the tower
regains up to 35 points and the deck supply box restocks. A collapse costs one heart.
With hearts remaining, retry at the timber stacks and rebuild the tower.

The model and deck bounds are in `src/world/watchtower.js`. The encounter is in
`src/game/camps/watchtower.js`, with tunables in `WATCHTOWER` in `src/game/config.js`.
Run `node tools/game_sim/watchtower.mjs` to test the encounter.

## Original camp network (camps 2 and 3)

Built overnight 2026-12-12 by Lane C1. Code: `src/world/network.js` (layout table + planner + terrain
shaping + dirt mask), `scatter.js` (two-phase forest), `trailProps.js` (lining, trailheads, signs),
`campKit.js` (batching, colliders, light pool, shafts, smoke), `generatorCamp.js`, `militaryCamp.js`,
`campSites.js` (builds both, shares lights, distance-hides), wired in `index.js`.

## The map

The playable square grew from **300 m to 410 m** (`LOOK.size`; margin still 70 m, terrain 550 m).
Three camps + four trails + an ~86 m killing field did not fit in 300 m with camps ≥ 40 m inside the
bounds. Trail 1 / camp 1 are still planned by the original planner in the original 300 m square
(`network.js` `LEGACY_SIZE`), and the terrain grid grows by whole cells, so nothing under spawn,
trail 1 or camp 1 moved (see *Invariance* below). Keep any future size at `300 + k × 13.75` m.

Layout table: `WORLD_LAYOUT` in `src/world/network.js` (nodes = camps, edges = trails with seeds,
exit gap / bearing, length range, arrival side). Bearings are `atan2(z, x)` in degrees.

| camp id | name | centre (x, y, z) | radius | triggerRadius | entrances (x, z) |
|---|---|---|---|---|---|
| `survivor` (camp 1, unchanged) | Survivor Camp | (76.9, 0.6, −71.7) | 17.03 | 12.63 | (70.0, −81.1) spawn-survivor · (88.5, −73.0) survivor-generator · (72.3, −61.1) survivor-military |
| `generator` | Blackwood Generator Camp | (150.0, −0.4, 2.0) | 19 | 15 | (143.2, −15.8) survivor-generator · (139.9, 18.1) generator-military |
| `military` | Checkpoint Echo | (52.0, 3.4, 80.0) | 20 | 16 | (42.8, 62.2) survivor-military · (66.1, 65.9) generator-military · (69.7, 89.4) **flank right** · (34.3, 89.4) **flank left** |

| trail id | from → to | length | lobes | min bend radius |
|---|---|---|---|---|
| `spawn-survivor` (trail 1, unchanged) | spawn → survivor | 166 m | 6 | 9.6 m |
| `survivor-generator` | survivor → generator | 133 m | 4 | 9 m |
| `survivor-military` | survivor → military | 172 m | 5 | 9 m |
| `generator-military` (bidirectional) | generator → military | 155 m | 4 | 9 m |

`world.trailFrom('military')` returns a *reversed view* of `generator-military` (`reversed: true`,
`from: 'military'`, `to: 'generator'`, `s` measured from the military end). `world.trails` holds only
the four canonical trails; `world.trails[0] === world.trail`, `world.camps[0] === world.camp`.

Each new trail gets trail 1's full treatment: winding spline (planner rejects anything shorter/longer
than its range, tighter than 7.5 m bends, < 4 S-bends, within 17 m of itself, within 22 m of another
trail away from shared camps, inside a camp/spawn/field), levelled dirt strip in the terrain shader,
edge rocks, cairns, logs, stumps, stakes, lantern posts (count scales with length; same shared
`lanternLights` pool), cleared of trees/props/grass. Instead of trail 1's stakes each new trail starts
with a **lantern-lit trailhead** (a lantern post either side) and a **signpost** pointing down it
("BLACKWOOD GENERATOR CAMP", "CHECKPOINT ECHO"); the bidirectional connector has one at both ends.

### Invariance (verified)
- `getHeightAt` at 50 points along trail 1: **max difference 0.0** vs before (high and low presets);
  trail 1 xz identical; camp 1 centre/radius/trigger identical; spawn height diff 1e-15.
- 400-sample raycast vs `getHeightAt`: max error 9.8e-14 m (high), 2.6e-6 m (low) — same as before.
- Forest: re-running the original single-trail scatter in the page and comparing instance matrices,
  548 of 556 objects within 25 m of trail 1 / camp 1 are bit-identical; the 8 missing sit on the two
  new trailheads; the only new objects there are the new trails' edge rocks.
- How: phase A replays the original scatter (same RNG stream, same decisions in its own spatial hash)
  and keeps only what is inside the old core and off the new features; phase B fills the enlarged area
  at the same densities with its own RNG. Terrain `N` and the splat map scale with the extent so cell
  size and vertex positions are unchanged. The dirt mask is the legacy texel grid extended by whole
  texels.

## Blackwood Generator Camp (`generator`)

Procedural (merged per material — ~12 draw calls + instanced lenses/bulbs/shafts/glows) + two clones
of camp 1's green wall tent (`Tent_B` from `camp.glb`, sharing its geometry/materials, with its
`camp.json` colliders re-used).
- **Generator** on a steel skid at (154.5, 3.0): orange rusty housing, louvres, radiator grille, exhaust
  stack with rain flap + smoke puffs, lifting eye, control panel with gauges, stop button and a
  **status lamp** (steady green running, blinking red stopped). Vibrates slightly while running.
- **Interaction point** (in front of the control panel): (153.2, −0.4, 2.0), radius 1.6 m —
  `features.generator.interactPoint` / `interactRadius`.
- 2 lattice light masts (6.2 m, 4 lamps: 3 inward + 1 at the tree line) and 3 work-light poles
  (4.6 m, 2 lamps: 1 in, 1 out) on concrete ballast = **14 flood lamps**; thick ground cables from the
  generator to every tower; a ring of **string lights** (165 warm bulbs) strung between the towers,
  crossing both entrances overhead; fuel drums (one tipped), jerry cans, workbench with vice/toolbox,
  two timber stacks and crate stacks as cover.
- **Power**: `features.generator.setRunning(bool)`. On: towers come on one after another with a
  ~1 s flicker. Off: hard cut, one stutter (~0.1 s), then dark: lenses, shafts, halos, bulbs, glow
  dome, pooled lights all at 0; only moonlight + the blinking red status lamp. `running` / `power`
  (0..1 current level) are read-only; `onChange(fn)` subscribes.
- Lighting when running: cool-white HDR lenses (bloom), additive light shafts (`lightShafts` knob),
  per-lamp halos, a big cool **glow dome above the trees** visible from ~60 m down the trail, warm
  string bulbs + a warm fill light; real lights from the shared pool (below).
- `features.lights` = 19 entries: 14 `{ kind: 'flood' }` + 5 `{ kind: 'string' }` (one per string),
  each `{ position, kind, light }` where `light` is the pool light driving that fixture right now (or
  `null`). Drive the lights only through `setRunning`.

## Checkpoint Echo (`military`)

- **Emplacement**: sandbag horseshoe (165 instanced hessian bags, 5 layers, open to the rear) at the
  field apex (52, 93), with a **tripod heavy machine gun** rig:
  `rig` (tripod, world-aligned) → `yawPivot` (1.0 m up; `rotation.y` absolute) → `pitchPivot`
  (+0.13 m; `rotation.x`, + = barrel up) → gun body; **barrel along pitchPivot's local −Z**.
  `muzzle` = child of pitchPivot at z −1.56 (its −Z is the firing direction).
  `eye` = child of pitchPivot at (0, 0.49, 0.92) → 1.62 m above the ground, behind the spade grips,
  looking along −Z parallel to the barrel (so the camera follows yaw and pitch; copy its world matrix).
  `yawCenter = −π` (≡ π: points +Z, down the field), `yawRange = 0.873` (±50°, the field),
  `pitchRange = 0.26`, `pitchMin = −0.26`, `pitchMax = 0.20`. Stand position (52, 3.4, 92).
- `features.ammoCrates`: 4 olive belt cans just inside the horseshoe's rear opening —
  (53.3, 91.9), (53.3, 92.4), (50.8, 91.9), (50.7, 92.5); each `object3d` is its own mesh (hide it
  when taken).
- `features.field` = `{ apex, dirX, dirZ, bearing, halfAngle, depth, sample(u, v) }` — the killing
  field fan (apex (52, 93), bearing +Z, ±50°, 86 m deep); `sample(u ∈ 0..1 across, v ∈ 0..1 depth)`
  returns a ground point, handy for spawning the flood.
- **Killing field**: cut out of the forest scatter — 111 trees felled to fresh stumps (some with a
  felled log beside them), cleared completely within 28 m of the gun, 8–22% of trunks left standing
  further out (more along the edges), brush/rocks/ferns kept, **drag marks** baked into the dirt mask,
  a wrecked 6×6 truck (36 m out), a jeep on its side (52 m) and an upright jeep (66 m) as cover, and
  three jersey barriers just in front of the sandbags.
- Around it: 3 olive frame tents with cots (open door ends face the centre), a wrecked truck (missing
  wheel) inside the camp, crate stacks, jersey-barrier chicanes either side of both trail gaps,
  **concertina wire** (double helix coils on pickets) along both flanks with one ~5 m **flank gap**
  each (listed in `entrances` with `flank: true`), a 9 m **radio mast** with guy wires and a blinking
  red beacon, a flag pole with a tattered "E" pennant, two **dead floodlight stands** (one knocked
  over).
- Lighting (dim, cold): one **flickering work light** (buzz + random dropouts) aimed at the
  emplacement, two red emergency lamps, five green chem lights on the ground; the field reads by
  moonlight (and muzzle flash).

## Lights, cost and knobs

`src/world/campKit.js` `createCampLightPool`: a **fixed** set of lights created once (fixed count =
no shader recompiles) and handed to whichever camp the camera is nearest (within 110 m):
main SpotLight (casts a shadow when `campSpotShadow`), `campLights` extra SpotLights, 1 PointLight.
Generator uses main + 3 spots + warm point; military uses main (work light) + red point.

New QUALITY knobs (`src/world/settings.js`): `campLights` (0/1/2/3 extra spots low→ultra),
`campSpotShadow` (off low/medium, on high/ultra), `campShadowSize` (512/512/1024/1024),
`lightShafts` (off on low). Camp geometry hides beyond `treeDrawDistance + 30` m; glow domes and the
mast beacon stay visible.

Measured (headless Chrome, Metal, 1600×900, 60-frame average incl. CPU, owner tuning not applied):

| spot | high before | high after | low before | low after |
|---|---|---|---|---|
| spawn | 5.99 ms · 409 calls · 2.28 M tris | 6.36 ms · 413 · 2.15 M | 3.67 · 298 · 1.09 M | 3.52 · 303 · 1.11 M |
| trail 1 middle | 6.35 · 404 · 2.41 M | 6.16 · 417 · 2.27 M | 3.81 · 326 · 1.22 M | 3.74 · 321 · 1.13 M |
| camp 1 | 7.95 · 637 · 2.62 M | 8.37 · 670 · 2.65 M | 3.54 · 475 · 1.33 M | 3.99 · 501 · 1.36 M |
| generator camp (running) | — | 8.33 · 761 · 2.91 M | — | 4.14 · 501 · 1.29 M |
| military camp | — | 7.86 · 598 · 2.42 M | — | 3.46 · 376 · 1.05 M |
| on the gun (eye) | — | 5.63 · 566 · 2.36 M | — | 3.02 · 353 · 0.99 M |

The flood spot shadow is the single biggest item: +1.1 ms / +130 calls on high while standing in the
lit generator camp (it shadows trees and zombies too). Turn `campSpotShadow` off to drop it. Trees
went from 2,300 to 3,740 instances on high (same density over the bigger map; chunked + distance
culled, so per-view cost is unchanged). Load: planning ~110 ms, scatter roughly doubles.

## Placeholder vs final

Everything in camps 2 + 3 is procedural placeholder geometry except the two `Tent_B` clones
(camp 1's CC-BY tent) and the CC0 textures (`public/textures/camp/`, credits in
`public/textures/CREDITS.md`, 1.1 MB). Good enough at night in fog; the silhouettes are boxy up close.

## Wishlist — downloads that would upgrade each camp

Search Sketchfab with *Downloadable* + licence *CC BY* / *CC0* filters; prefer < 30k tris, PBR.
Polyhaven / Kenney / Quaternius / ambientCG are CC0 alternatives where noted.

| item | camp | why | search terms |
|---|---|---|---|
| Diesel generator on skid | generator | the hero prop players run to in the dark | "diesel generator", "industrial generator low poly", "portable generator PBR", "genset" |
| Light tower / mobile floodlight tower | generator | replaces the lattice masts | "light tower trailer", "mobile light tower", "floodlight tower", "construction light tower" |
| Work light on tripod | generator, military | poles + dead stands | "tripod work light", "halogen work light", "construction lamp tripod" |
| String lights / festoon lights | generator | bulbs + sockets | "string lights", "festoon lights", "fairy lights bulbs" |
| Fuel drums, jerry cans | generator | already OK; nicer wear | "oil drum PBR", "jerry can", "fuel barrel rusty" (Poly Haven has barrels) |
| Cable reel / power distribution box | generator | cable endpoints | "cable reel", "electrical junction box", "power distribution box" |
| Sandbag wall / sandbag bunker | military | the emplacement | "sandbag wall", "sandbags low poly", "sandbag bunker", "military sandbags" |
| Heavy machine gun on tripod (M2 / DShK / MG) | military | needs separable yaw/pitch parts, barrel on −Z | "M2 browning tripod", ".50 cal machine gun tripod", "DShK", "heavy machine gun mounted" |
| Military tent (GP medium, modular) | military | replaces the frame tents | "military tent", "army tent GP medium", "field tent olive" |
| Military truck wreck / abandoned truck | military | field cover + camp prop | "military truck wreck", "abandoned army truck", "M35 truck", "Ural truck destroyed" |
| Jeep / Humvee wreck | military | field cover | "abandoned jeep", "humvee wreck", "military jeep low poly" |
| Concertina / razor wire | military | the flank lines | "concertina wire", "razor wire", "barbed wire coil" |
| Jersey barrier | military | already OK | "jersey barrier", "concrete road barrier" |
| Ammo crates / ammo can | military | features.ammoCrates | "ammo crate military", "ammo can M2A1", "military crates pack" |
| Radio mast / watchtower | military | silhouette above the trees | "radio tower lattice", "military watchtower", "guard tower wooden" |
| Flag pole + cloth flag | military | animated cloth | "flag pole", "tattered flag" |
| Chem light (glow stick) | military | tiny detail | "glow stick", "chemlight" |
