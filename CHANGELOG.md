# Project 112 · Zombie Forest patch notes

This log starts with the December 13, 2026 playtests. New patches go at the **bottom**. Dates follow Los Angeles time. See [the entry template](AGENTS.md) and [Codex review workflow](codex/README.md#project-patch-notes).

## 2026-12-13 · Local co-op lobbies

- **Added** Two to four survivors can host or join with a six-digit code, see the live roster, ready up and enter the forest together. The lobby displays the LAN address.
- **Changed** The host runs the campaign, waves and enemies. Guests can damage the same enemies. Esc releases one player's mouse while the squad keeps playing.
- **Limits** Rooms last until the host leaves. Mid-run reconnect and host migration are unavailable.
- **Files** [Lobby](server/lobby.js), [menu](src/ui/lobby.js), [gameplay sync](src/net/multiplayer.js), [playtest guide](docs/MULTIPLAYER.md)
- **Checks** Tested capacity and disconnects plus two Chrome clients on the same Mac. Headless tests emulated mouse capture. Separate computers remain unverified.
- **Codex** Review `system-multiplayer` and `rm-17-multiplayer` for the playable LAN build and its limits.

## 2026-12-13 · Squad movement and combat feedback

- **Added** Teammates appear as animated City Soldiers with distance markers, visible equipment, directional movement, climbing and reload gestures.
- **Fixed** Other players can see firing effects and hear shots from the shooter's position.
- **Limits** Some hand poses are approximate. Legacy first-person items use similar third-person props.
- **Files** [Soldier rig](src/player/remoteBody.js), [equipment](src/player/remoteGear.js), [credits](public/models/characters/city_soldier.txt), [screenshot](docs/multiplayer/teammate.jpg)
- **Checks** Verified remote movement, shot events and audio playback in Chrome. The optimized soldier uses one shared mesh and texture with separate rigs.
- **Codex** Update `system-multiplayer` and add the City Soldier model and attribution to Assets & credits.

## 2026-12-13 · Seven routes from the clearing

- **Added** Press J to view the seven trails and squad positions. Use the arrow keys to inspect a route. Each route has a radio stop, a patrol leader and an end defense. Crossovers connect A1 to B2 and C2 to D2.
- **Added** Defend the shoreline at Lakeside, the barricades at Bridge Camp and the windows and door at Hunting Lodge. The watchtower is now route G.
- **Changed** The Codex world and spider maps share the game's route data. The maps retain their own editable layouts.
- **Files** [Route data](src/world/routes.js), [stops](src/game/expedition.js), [defenses](src/game/camps/outer.js), [Codex maps](codex/seed/maps.js), [field map](docs/multiplayer/trails.jpg)
- **Checks** Verified all 14 stops, both crossovers, campaign transitions and three new defenses in simulations. Checked both Codex maps in Chrome.
- **Codex** Maps already updated. Review `system-spider-map`, `system-branching-trails` and `rm-7-route-choice-map-graph` against the playable routes.

## 2026-12-13 · Personal inventory and trail supplies

- **Added** Collect equipment, ammo and bandages with E. Press I for inventory and H to use a bandage. Each restores up to 35 health and players can carry five.
- **Changed** Everyone has their own pickups. Equipment stays unlocked through individual deaths and resets for a new run. The full loadout remains available with `?arsenal=full`.
- **Files** [Inventory](src/game/inventory.js), [inventory HUD](src/ui/inventoryHud.js), [equipment ownership](src/weapons/index.js)
- **Checks** Verified all eight unlocks, healing, capacity, ammo, respawn persistence and new-run reset in Chrome.
- **Codex** Review `rm-8-weapon-pickups-unlocks` and `q-weapon-unlocks`. Add a personal inventory and healing entry.

## 2026-12-13 · Checkpoint Echo runner waves

- **Changed** Runners now enter from the forward field. Solo waves contain 52, 76, 92 and 128 runners. Squads get a flat 50% increase to 78, 114, 138 and 192. The live cap is 36.
- **Fixed** Runners can route around props. Stalled runners return to an open lane with their remaining health. A marker identifies the last runner.
- **Changed** The checkpoint seat has a wider view. Squad members share the seat and belt crates.
- **Files** [Encounter](src/game/camps/military.js), [field routing](src/game/camps/field.js), [wave settings](src/game/config.js)
- **Checks** Checkpoint simulations covered arrival lanes, blocked spawns, party counts and seat ownership. A guest claimed and released the seat in Chrome.
- **Codex** Review `camp-military` and `zombie-runner` for wave totals, approach and recovery behavior.

## 2026-12-13 · Shared defenses and squad respawns

- **Fixed** Host deaths no longer restart a squad's active defense. A three-second countdown shows the number of survivors still alive. Solo retains three lives and checkpoint retries.
- **Fixed** Guests can start and restart the generator, build the tower, climb independently and repair the supports once per wave. The first player reaching the deck starts the defense.
- **Files** [Campaign](src/game/index.js), [generator](src/game/camps/generator.js), [tower](src/game/camps/watchtower.js), [respawn](src/player/index.js)
- **Checks** Two Chrome clients verified guest controls, host respawn during a defense and a guest climbing first while the host stayed below.
- **Codex** Review `system-multiplayer`, `camp-generator` and `camp-watchtower`.

## 2026-12-13 · Enemy voices and emergence

- **Changed** Removed the brains and hungry chase calls from playback and spaced out repeated speech. First generator ignition plays a layered voice asking “Why have you awakened us?”
- **Added** Upright enemies reach forward as they rise from the ground.
- **Files** [Voice selection](src/audio/zombieVoices.js), [ignition cue](public/audio/awakened.mp3), [generator audio](src/game/camps/generatorAudio.js), [enemy poses](src/enemies/zombie.js)
- **Checks** Verified the audio file and ran the generator simulations. The mix and pose still need player feedback.
- **Codex** Review `system-voices-in-game`, `voice-shambler`, `voice-boss` and `camp-generator`.

## 2026-12-13 · Forest landmarks and return bunkers

- **Added** Ash Hollow has a ruined townhouse, Relay Shack has a gas station and abandoned Hudson, and Motor Pool has a graffiti-covered hangar. These are exterior landmarks.
- **Changed** Each end camp now unlocks a cliffside bunker instead of automatically returning the squad. Press E to open the sliding doors, then click the white light or press E again. From the tower deck, press E to descend first.
- **Fixed** A guest can return the whole squad without firing. The last bunker brings everyone back to the clearing and completes the expedition.
- **Files** [Landmarks](src/world/landmarks.js), [return interaction](src/game/returnGate.js), [credits](public/models/landmarks/CREDITS.md), [screenshots](docs/landmarks/index.html)
- **Checks** Checked paths to all seven exits, the door sequence and final return in Chrome. Verified a guest-triggered return with two clients.
- **Codex** Review `place-spider-a2`, `place-spider-b1`, `place-spider-c2`, `place-spawn` and `system-spider-map`. Add the bunker interaction and landmark credits.

## 2026-12-13 · Shared patch notes and public project setup

- **Added** A [README](README.md) with our family project's story, [main menu](docs/screenshots/menu.jpg), [gameplay](docs/screenshots/gameplay.jpg), controls and local co-op setup.
- **Added** A shared patch log and read-only JSON reader for future Codex reviews. The project instructions ask coding assistants to log completed changes, include screenshots for visual work and push reviewed commits.
- **Changed** Private map credits, Codex data, raw recordings and source art stay local. Public copies use anonymous map text. Simulation tools resolve project paths from the checkout.
- **Files** [Project instructions](AGENTS.md), [Claude instructions](CLAUDE.md), [Copilot instructions](.github/copilot-instructions.md), [patch reader](tools/patch-notes.mjs), [Codex workflow](codex/README.md#project-patch-notes)
- **Checks** Validated the log, checked staged files and Git identity, and ran the tools and Codex tests in an isolated copy without local data.
- **Codex** Review `system-codex` for the patch reader and private backup workflow. No nightly schedule has been enabled.

## 2026-12-13 · Game-only build

- **Changed** The browser build in `dist/` excludes development previews and unused character assets. The developer Codex, Creature Lab and test tools stay in the workspace. The in-game field guide is still available.
- **Files** [Build configuration](vite.config.js), [build instructions](README.md#build-the-game)
- **Checks** Installed dependencies and built from the public file set. Compared its output to the workspace build and launched the result in Chrome.
- **Limits** LAN co-op still needs the lobby server. A static host alone can serve single player.
- **Codex** none


## 2026-12-13 · Canopy & Monolith brand kit, app icons, HUD & bag mockups

- **Added** A [Brand Kit & UI Studio](docs/brand-kit/index.html) for Project 112 with six exportable SVG logos (stacked, horizontal, and icon marks with and without blood splatter), shared CSS/JSON design tokens ([tokens.css](docs/brand-kit/tokens.css), [tokens.json](docs/brand-kit/tokens.json)), and six app icon directions with live 16px–180px scale previews.
- **Added** Ten in-game HUD mockup variations grounded over the real [gameplay scene](docs/screenshots/gameplay.jpg) (six Nano Banana concepts plus four interactive HTML/CSS layouts covering Arc Raiders glass, co-op squad & radar, combat tactical, and peak boss encounters) with shortlist and side-by-side comparison tools.
- **Added** Four Arc Raiders-inspired minimal bag inventory & end-boss keyring UI mockups ([interactive viewer](docs/brand-kit/mockups.html)) covering primary/secondary weapons, armor, bandage, grenade, accessories, compact backpack grid, and a seven-route bunker keyring.
- **Files** [Brand Studio](docs/brand-kit/index.html), [Interactive Mockups](docs/brand-kit/mockups.html), [Design Tokens](docs/brand-kit/tokens.css), [SVG Logos](docs/brand-kit/logos/project-112-stacked-blood.svg)
- **Checks** Verified all four Brand Studio tabs, all 10 HUD mockups, all 6 app icons, and all 4 interactive bag/keyring views in headless Chrome with zero JS errors.
- **Limits** These are design mockups and brand assets only; the in-game HUD and expanded bag/keyring systems are not wired into `src/` yet pending selection.
- **Codex** none


## 2026-12-14 · V2 redline HUD synthesis and tactile bag & keyring mockups

- **Added** Four refined Nano Banana in-game HUD candidates combining the bold serif top objective (`REACH SURVIVOR CAMP` / `ROUTE A · 31M`), HUD 03 weapon silhouette with vertical ammo pips, three crimson life diamonds, compact Health + Stamina bars (removing shields and the circular sprint meter), borderless top-left co-op squad rows, and trail-lantern breadcrumb guidance instead of a direct camp waypoint.
- **Added** Four tactile, anti-slop Bag Inventory & End-Boss Keyring UI concepts with realistic illustrated gear and physical bunker keyrings (Arc Matte Gunmetal Rig, Waxed-Canvas & Steel Carabiner, Canopy Architectural Glass, and Diegetic Moonlit Gear Flatlay).
- **Changed** Updated the [Brand Kit & UI Studio](docs/brand-kit/index.html) to open on the new `★ V2 Redlines` comparison tab and marked App Icon 01 ([Monolith 112 & Crimson Beacon](docs/brand-kit/assets/icon-01-monolith-112.jpg)) as the chosen icon direction.
- **Files** [Brand Studio](docs/brand-kit/index.html), [HUD V2-01](docs/brand-kit/assets/hud-v2-01-canopy-synthesis.jpg), [HUD V2-04](docs/brand-kit/assets/hud-v2-04-trail-lantern-cue.jpg), [Inventory V2-01](docs/brand-kit/assets/inv-v2-01-gunmetal-rig.jpg), [Inventory V2-02](docs/brand-kit/assets/inv-v2-02-canvas-carabiner.jpg), [Inventory V2-03](docs/brand-kit/assets/inv-v2-03-monolith-glass.jpg), [Inventory V2-04](docs/brand-kit/assets/inv-v2-04-diegetic-flatlay.jpg)
- **Checks** Inspected all eight V2 mockup renders and verified the updated Brand Studio page in headless Chrome.
- **Limits** Design mockups only; trail-lantern checkpoint guidance, refined HUD layout, and the expanded bag/keyring UI are not yet wired into `src/`.
- **Codex** none


## 2026-12-14 · In-game HUD & gunmetal inventory build plan for Codex

- **Added** A phased [UI redesign plan & Codex handoff](docs/UI_REDESIGN_PLAN.md) locking in App Icon 01, HUD V2-02 (`Lantern-Lit Field Instrument`) with HUD V2-04 trail-lantern breadcrumb guidance, and Inventory V2-01 (`Arc Matte Gunmetal Rig`, omitting the day/time clock and top-right power icons).
- **Files** [UI Redesign Plan](docs/UI_REDESIGN_PLAN.md), [Brand Studio](docs/brand-kit/index.html)
- **Checks** Verified all referenced codebase hooks (`src/ui/hud.js`, `src/ui/weaponHud.js`, `src/world/trailProps.js`, `src/game/inventory.js`, `src/game/returnGate.js`, `src/net/multiplayer.js`) and validated the patch log with `node tools/patch-notes.mjs --check`.
- **Limits** Planning and handoff package only; game UI implementation starts in the next Codex session.
- **Codex** none

## 2026-12-14 · Lantern guidance, gunmetal field pack and bunker keys

- **Changed** The [Canopy & Monolith HUD](docs/screenshots/hud-v2.jpg) shows three life diamonds, health, stamina, squad health and a model-specific ammo display. Each player sees the remaining road distance and the next lantern over 6 m ahead. Straying beyond 2.2 trail widths points back to the road.
- **Added** Press I for the [12-slot field pack](docs/screenshots/inventory-v2.jpg). Drag or click to equip, right-click to use or move, and drag to Drop Here to leave a personal case. Use E to recover it, 1 and 2 to switch loadout slots, H to heal 35 HP from up to five bandages, and J for the map. Clearing each route awards its A–G key until the next run.
- **Changed** Co-op shows unlimited retries. F2 still cycles the performance display, now off by default. Shift+G replaces the G debug knockdown shortcut.
- **Fixed** Fast E taps no longer block subsequent pickups. The build includes the favicon, item art and the jaw data requested by the Hollow runtime model.
- **Files** [HUD](src/ui/hud.js), [model renders and supplies](public/ui/items/), [trail guidance](src/game/index.js), [inventory](src/game/inventory.js), [pack and keyring](src/ui/inventoryHud.js), [co-op checks](tools/multiplayer_check.mjs)
- **Checks** Production build and 23 Node tests passed. Headless Chrome at 1440×810 and 2560×1080 covered solo and two-client play, route guidance, inventory moves, pickups, healing, map, pause, tuning, death, respawn, key persistence and reset. Checked all nine full-arsenal slots and the zombie demo. Final runs logged no console errors.
- **Limits** Grenades and flares have reserved slots only. The rig has no damage mechanics. Co-op tests emulated pointer lock and used debug camp clears. One enemy health sync check timed out before a complete rerun passed. Vite still warns about bundle size.
- **Codex** Review `system-spider-map`, `system-branching-trails`, `system-blackwood-armory`, `system-multiplayer` and a new field pack and bunker keyring topic.

## 2026-12-17 · Repairable lodge and bridge barricades

- **Changed** Each opening now takes six landed hits to breach, up from three at the lodge and two at the bridge. Each hit knocks off one board. The HUD shows the [three board counts](docs/screenshots/lodge-boards.jpg) in order from left to right as you approach.
- **Added** Stand within 1.9 m and [hold E for one second](docs/screenshots/lodge-repair.jpg) to replace one board. Release and hold again for another. All boards return between waves and on a restart.
- **Fixed** During the defense, even one board blocks movement. Rebuilding a breach stops incoming attackers in that lane while enemies already through keep chasing you.
- **Files** [Encounter and co-op](src/game/camps/outer.js), [falling boards](src/world/outerCamps.js), [enemy collision](src/enemies/grid.js), [player collision](src/player/collision.js), [defense simulation](tools/game_sim/outer.mjs)
- **Checks** Production build, 23 Node tests and the outer camp and spider map simulations passed. In Orca, verified live lodge hits, one-board repair and a wave reset. Two bridge clients agreed on guest repairs from zero and five boards.
- **Limits** Browser checks used simulated pointer lock, debug travel and wave controls, and scripted bridge damage and repair timing. Lodge spawn positions are unchanged.
- **Codex** Review `camp-hunting-lodge`, `camp-bridge` and `system-multiplayer`.

## 2026-12-18 · Hold the Hunting Lodge from inside

- **Changed** The first living player inside [Route F](docs/screenshots/lodge-exterior.jpg) boards up the two side windows and porch. [Zombies approach from outside](docs/screenshots/lodge-assault.jpg). Each opening takes six hits. Hold E for one second within 1.9 m inside to [replace one board](docs/screenshots/lodge-reboard.jpg). All 18 return between waves.
- **Added** Circle the map table, climb the [left stairs](docs/screenshots/lodge-stairs.jpg) and jump off the [2.6 m loft](docs/screenshots/lodge-overlook.jpg) to evade pursuers. Start single player with `?skip=lodge` to try it.
- **Fixed** A guest can start the hold. Late arrivals can hold E at the boarded porch to enter. Leaving through a breach keeps the fight running. A living defender must be inside to secure the lodge.
- **Files** [Layout and ten screenshots](docs/HUNTING_LODGE.md), [lodge](src/world/lodge.js), [barricades](src/world/outerCamps.js), [encounter](src/game/camps/outer.js), [enemy movement](src/enemies/zombie.js), [outer camps](tools/game_sim/outer.mjs), [spider map](tools/game_sim/spider.mjs), [co-op](tools/multiplayer_check.mjs)
- **Checks** Production build, 54 Node tests, both simulations and the two-client regression passed. Headless Chrome covered entry, live breaches, leaving and returning, guest repairs, [stair pursuit](docs/screenshots/lodge-chase.jpg) and a jump down. Simulations covered pursuit back down and all three waves.
- **Limits** Browser runs used scripted input, emulated pointer lock, invulnerability, debug travel and wave skips. The longer co-op regression also scripted porch damage. Stair collision uses a smooth incline. Full-wave balance still needs a human playtest. Vite warns about bundle size.
- **Codex** Review `camp-hunting-lodge`, `trail-spawn-lodge` and `system-multiplayer`.

## 2026-12-20 · Sprint slides, radio weapons and shootable camp lights

- **Added** Tap C or Ctrl at sprint speed to [slide](docs/screenshots/squad-slide.jpg) for 0.78 seconds at a cost of 12 stamina. Hold to stay crouched or jump to cancel. Step over rocks and logs up to 0.65 m high and jump onto larger rocks within reach.
- **Changed** Start with the Trail Pistol in slot 2. Hold E for 1.4 seconds at the first radio on each route and tap E to take a personal weapon. Find a [pump at F1](docs/screenshots/trap-line.jpg) and an AK inside the lodge. Checkpoint Echo and Bridge have the .223 M4A1 with a separate 30-round magazine and reserve.
- **Fixed** In an expedition, 1, 2 and the wheel only select equipped guns. Sprint swaps take about 0.32 seconds. Press I to [move the pump to secondary](docs/screenshots/lodge-kit.jpg). Teammate bodies and pistols warm up before play. Movement updates target 30 Hz with 55 ms of interpolation, up from 20 Hz with 80 ms.
- **Changed** Dimmed [water reflections](docs/screenshots/lakeside-m4.jpg), rebuilt the [beached skiff](docs/screenshots/skiff.jpg) and made the glass lamps at Lakeside, Bridge and Lodge shootable for the whole squad until a new run.
- **Files** [Movement](src/player/controller.js), [obstacles](src/player/collision.js), [squad](src/net/multiplayer.js), [weapons](src/weapons/index.js), [route cases](src/game/routeGear.js), [inventory](src/game/inventory.js), [water and lamps](src/world/outerCamps.js), [route guide](docs/MULTIPLAYER.md), [animation checklist](docs/PLAYER_ANIMATIONS.md)
- **Checks** Production build, 60 Node tests, outer camp and spider simulations and [two-client regression](tools/multiplayer_check.mjs) passed. Chrome covered all seven radio pickups solo, walking over a 0.42 m rock, guest slides, sprint swaps, stowing the pistol, firing the M4A1, guest lamp damage and restart.
- **Limits** Browser tests used local headless clients, scripted input, emulated pointer lock, invulnerability and debug travel and wave controls. Real LAN latency and weapon balance need playtesting. Slide poses are procedural. Tall rocks can still block movement. Vite warns about bundle size.
- **Codex** Review `system-multiplayer`, `system-blackwood-armory`, `system-spider-map`, `place-spider-f1`, `camp-hunting-lodge`, `camp-lakeside` and new player traversal and M4A1 topics.

## 2026-12-20 · Shorter gunshots and a firmer reload grip

- **Changed** Removed stacked echoes from local, teammate and mounted fire. The Trail Pistol cycles five short recordings and the M4A1 has its own sound. The shotgun fades in about 0.35 seconds and the Watchtower in 0.44 seconds. [Watch six weapons fire and reload at Trap Line](docs/screenshots/weapon-handling.mp4).
- **Fixed** Ranger gloves now brace the [AK magazine](docs/screenshots/reload-ak.jpg) with the thumb and lift the trigger finger during reloads. Magazines clear the well before turning, the [pump shell](docs/screenshots/reload-pump.jpg) follows the fingers, and the [empty pistol slide](docs/screenshots/reload-pistol.jpg) closes on its sound cue. Smoothed the Garand and P90 wrist release.
- **Files** [Sound build](tools/audio_build_weapons.mjs), [credits](public/audio/weapons/CREDITS.md), [teammate shots](src/player/remoteGear.js), [glove model](tools/blackwood/arms.py), [finger poses](src/weapons/viewmodel/gloves.js), [weapon motion](src/weapons/viewmodel/performance.js), [audio checks](tools/audio_browser_test.mjs), [contact tests](tools/blackwood/reload-grips.test.mjs)
- **Checks** Production build, 66 Node tests and the local two-client regression passed. Chrome decoded 65 sounds, fired all 12 campaign weapons, checked 13 teammate shot paths and rendered singles and bursts without clipping. AK, M4A1 and Watchtower thumb pads stayed within 2 mm of the magazine at three measured poses.
- **Limits** Captures used scripted input, debug ammo and travel, emulated pointer lock and disabled ambient spawns. The optional fingerless gloves keep their existing finger poses. Some grips compress the glove and the sleeve partly covers the double-barrel breech. Listening on other speakers and headphones remains untested. Vite warns about bundle size.
- **Codex** Review `system-blackwood-armory`, `system-multiplayer`, `sounds-pistol`, `sounds-ak`, `sounds-smg`, `sounds-shotgun`, `sounds-sniper`, `sounds-arc`, `sounds-fn502`, `weapon-mounted-mg` and a new M4A1 sound topic.

## 2026-12-21 · A real reload for every gun

- **Changed** Rebuilt all twelve first-person reloads. Palms and fingertips now rest on the magazine, shell or handle, and the forearm bends from an elbow. [Watch them in game](docs/screenshots/reloads.mp4).
- **Changed** The [Auto](docs/screenshots/reload-auto.jpg) swaps its box magazine in 2.95 seconds, or 3.7 with the handle pull when empty. It used to push single shells into the side for up to 7. Firing no longer interrupts its reload.
- **Added** Each gun has its own routine. The [AK](docs/screenshots/reload-ak.jpg) rocks its magazine and racks over the top. The M4A1 drops the old one and slaps the catch. The MP5 locks its handle and slaps it home. The Uzi pulls the top knob. The P90 swaps the long top magazine. The Watchtower works its bolt after shots and empty reloads. The Garand ejects a clip. The Double Barrel throws its hulls. The [Pump](docs/screenshots/reload-pump.jpg) thumbs shells into the tube and ends on a stroke. The [Trail Pistol](docs/screenshots/reload-pistol.jpg) and Ember pull the slide when empty.
- **Fixed** A reload cut short by a shot or swap eases back instead of snapping.
- **Files** [Takes](src/weapons/defs/reloads.js), [playback](src/weapons/viewmodel/reload.js), [solved holds](src/weapons/viewmodel/grasps.js), [solver](tools/blackwood/grasp_solver.mjs), [loose parts](src/weapons/viewmodel/props.js), [teammates](src/player/remoteGear.js), [tests](tools/blackwood/reloads.test.mjs), [contact sheet](tools/models/reload-sheet.js)
- **Checks** Production build, Node tests, four game simulations and the two-client regression passed. In headless Chrome, all twelve finished an empty or partial reload with the right ammo and no console errors.
- **Limits** Captures used scripted input, debug ammo and emulated pointer lock. Resting grips and wrists are unchanged and still need work. The optional AK47 keeps its older hand motion. Reload times changed on most guns and need a balance pass.
- **Codex** Review `system-blackwood-armory`, `system-multiplayer`, `weapon-shared-auto`, `weapon-shared-ak`, `weapon-shared-mp5`, `weapon-shared-garand`, `weapon-shared-double`, `weapon-shared-pump`, `weapon-shared-sniper`, `weapon-shared-pistol` and `weapon-shared-ember`.

## 2026-12-21 · Per-gun support holds and straighter wrists

- **Changed** Each of the twelve guns has its own resting support hold, fitted to its fore-end. All of them used one shared hand pose before. The Trail Pistol and Ember are now [held with both hands](docs/screenshots/hold-pistol.jpg).
- **Fixed** Both forearms always point back to an elbow, so [resting wrists](docs/screenshots/hold-m4.jpg) no longer kink. The most any wrist bends at rest is about 35 degrees.
- **Files** [Hold definitions](tools/blackwood/bake_grasps.mjs), [solved holds](src/weapons/viewmodel/grasps.js), [glove and arm control](src/weapons/viewmodel/gloves.js), [playback](src/weapons/viewmodel/reload.js), [tests](tools/blackwood/reloads.test.mjs)
- **Checks** Production build, weapon and tool tests passed. Six guns were held and reloaded in headless Chrome without console errors.
- **Limits** The arm model still has a bulky sleeve and a short wrist. A rebuilt model is in progress. The co-op regression was not rerun for this change.
- **Codex** Review `system-blackwood-armory`, `weapon-shared-pistol` and `weapon-shared-ember`.

## 2026-12-21 · Reload poses matched to real footage

- **Changed** Rifles, SMGs, sidearms and the Auto now come up steep with the left side toward you while you reload, as they do in real first-person footage. They used to stay almost flat.
- **Changed** The elbow follows the hand, so the whole arm shifts across instead of the wrist doing the turning. Fresh rifle, MP5, Watchtower and Auto magazines are [held up in view](docs/screenshots/reload-auto.jpg) before they go in. The AK rolls to show its handle for the rack. [Watch all twelve](docs/screenshots/reloads.mp4).
- **Files** [Takes](src/weapons/defs/reloads.js), [playback](src/weapons/viewmodel/reload.js)
- **Checks** Production build and 58 weapon and tool tests passed. All twelve guns reloaded in headless Chrome with the right ammo and no console errors.
- **Limits** Footage was studied for pose and timing only. None of it is stored here. The Garand, Double Barrel, Pump and P90 keep their earlier gun angles. The rebuilt arm model is still in progress.
- **Codex** Review `system-blackwood-armory` and the `weapon-shared` entries.

## 2026-12-21 · Guns take up different amounts of pack space

- **Changed** The Trail Pistol and Ember take 1 pack slot, the Uzi, MP5 and P90 take 2, and rifles, shotguns and the Watchtower take 3. Supplies take 1. The pack still has [12 slots](docs/screenshots/pack-mixed.jpg).
- **Added** A gun is one continuous tile. Dragging shows its [footprint](docs/screenshots/pack-drag.jpg), and a refused move [says why](docs/screenshots/pack-no-room.jpg). The pack rearranges itself when there is enough free space in total.
- **Files** [Pack rules](src/game/fieldPack.js), [inventory](src/game/inventory.js), [pack screen](src/ui/inventoryHud.js), [tests](tools/fieldPack.test.mjs)
- **Checks** Pack tests cover every full mix of sizes and 2,400 random moves. The production build and two-client regression passed on the pack branch.
- **Limits** Browser checks used scripted input. The `?arsenal=full` mode still uses one slot per gun. Real mouse feel needs a playtest.
- **Codex** Review `system-blackwood-armory`, `system-multiplayer` and the field pack topic.

## 2026-12-21 · Shooting range with every gun

- **Added** Pick [Shooting Range](docs/screenshots/range-menu.jpg) on the title menu, or open `?range=1`. You get all twelve guns with endless reserve ammo. Scroll or press 1–9, 0, - and = to switch.
- **Added** The [range](docs/screenshots/range.jpg) has pop-up targets at 10, 25, 50 and 75 m and two moving ones, with [hit zone, damage and distance](docs/screenshots/range-hit.jpg). B switches between bright and [night light](docs/screenshots/range-night.jpg), V slows time to 0.25x, Z spawns five zombies, X clears them and G toggles protection. Esc leads back to the title.
- **Added** The range props come from a scripted Blender build.
- **Files** [Range](src/range/index.js), [rules](src/range/rules.js), [menu](src/ui/mainMenu.js), [Blender script](tools/range/build_range.py), [model](public/models/range/range.glb), [tests](tools/range/range.test.mjs)
- **Checks** The merged production build, 68 weapon, range and tool tests and the two-client regression passed. Headless Chrome scrolled through all twelve guns without console errors. Leaving the range for a normal run was checked before the merge.
- **Limits** Browser checks used scripted input and emulated pointer lock. Slow motion does not slow sounds. The night view is dimmer on low and medium quality. The `?arsenal` modes show fewer guns here.
- **Codex** Add a shooting range topic. Review `system-blackwood-armory`.

## 2026-12-21 · Zombies find their way, spawn in the right places and walk differently

- **Fixed** Zombies path around tents, bunkers and posts, and step over logs and rocks up to 0.65 m high. In tests, arrivals past a tent went from 3 of 16 to 16 of 16, and past logs from 6 of 16 to 16 of 16.
- **Fixed** Crawlers rise only inside a camp's clearing, never out in the forest or on trails. Nothing spawns inside or behind a bunker, inside a tent, or anywhere without a way to reach you.
- **Added** [Twenty walks](docs/screenshots/zombie-walks.jpg), each left- and right-handed. No two living zombies share the same one. Co-op players see matching walks.
- **Files** [Pathing](src/enemies/nav.js), [walks](src/enemies/gaits.js), [spawning](src/enemies/index.js), [director](src/enemies/director.js), [camp routes](src/game/camps/approach.js), [tests](tools/pathing.test.mjs)
- **Checks** About 4,200 spawns across all camps and trails had no bad placement. In headless Chrome, 20 of 20 zombies crossed the Survivor Camp tents.
- **Limits** One walk slides its feet about 14% more than before. Checkpoint Echo can still move a stalled runner back up the field in view. No one has playtested it by hand.
- **Codex** Review `place-spider-a2`, `camp-hunting-lodge`, `camp-lakeside`, `system-multiplayer` and add zombie walks and pathing topics.

## 2026-12-21 · A boss at every camp

- **Added** The final wave at all seven camps now ends in a boss with its own name and trick. Survivor Camp keeps [The Bloodthirsty](docs/screenshots/boss-survivor.jpg). New are [The Blackout](docs/screenshots/boss-generator.jpg) at the generator, [Ironhide](docs/screenshots/boss-military.jpg) at Checkpoint Echo, [The Drowned](docs/screenshots/boss-lakeside.jpg) at Lakeside, [The Toll Taker](docs/screenshots/boss-bridge.jpg) at the bridge, [The Houndmaster](docs/screenshots/boss-lodge.jpg) at the lodge and [The Feller](docs/screenshots/boss-watchtower.jpg) at the watchtower.
- **Changed** Final waves at the six new boss camps have fewer regular zombies. Dying to a boss in solo restarts only the final wave.
- **Removed** The “something big is coming” text and both brains and hungry voice files. The loader also skips any future file with those names.
- **Fixed** The boss simulation starts a new run for each camp, so its scripted deaths no longer use up the three lives.
- **Files** [Boss types](src/enemies/bossKinds.js), [combat](src/enemies/boss.js), [final waves](src/game/camps/bossWave.js), [boss guide](docs/CHARACTERS.md), [voices](src/audio/zombieVoices.js), [simulation](tools/game_sim/bosses.mjs)
- **Checks** The merged build and 118 Node tests passed. Every boss arrived, reached its target, came back after a death and was killed, in simulation and in headless Chrome. The extended two-client regression passed.
- **Limits** Browser runs used scripted damage. Balance needs a playtest, and boss health does not scale with squad size.
- **Codex** Review `camp-generator`, `camp-watchtower`, `camp-hunting-lodge`, `camp-bridge`, `camp-lakeside`, `voice-shambler`, `voice-boss`, `system-multiplayer` and add a camp bosses topic.

## 2026-12-21 · New arms, straight wrists and hands that go around the gun

- **Changed** Rebuilt both first-person arms with a scripted Blender model. They have a real wrist, a tapered forearm, cleaner fingers and a slimmer sleeve. Rolling the hand now twists the whole forearm instead of kinking at the cuff.
- **Fixed** Wrists no longer fold during reloads. The [AK](docs/screenshots/reload-ak.jpg) used to ask for a 91° bend and now stays near 35°. Hands line up with the forearm, and the elbow always hangs below the hand.
- **Fixed** Fingers used to pass up to 33 mm through the gun between grips. Every move now has a solved path around it. Most stay within 5 mm.
- **Files** [Arm model](tools/blackwood/arms.py), [path solver](tools/blackwood/bake_paths.mjs), [paths](src/weapons/viewmodel/paths.js), [arm control](src/weapons/viewmodel/gloves.js), [holds](tools/blackwood/bake_grasps.mjs), [motion check](tools/blackwood/motion_check.mjs), [rig notes](docs/blackwood/arms.md)
- **Checks** Production build, 124 Node tests and the two-client regression passed. One earlier co-op run timed out waiting for zombie damage to sync, and two later runs got past that step. All twelve guns [reloaded in headless Chrome](docs/screenshots/reloads.mp4) with the right ammo and no console errors.
- **Limits** The Double Barrel still bends the wrist to 63° and a fingertip dips up to 15 mm into the breech. The Garand dips up to 10 mm. The optional fingerless gloves use the new holds but were not reviewed again.
- **Codex** Review `system-blackwood-armory` and the `weapon-shared` entries.

## 2026-12-21 · Every reload is now made by an animator

- **Changed** All twelve guns use first-person arms, guns and reloads [made by real animators](docs/screenshots/reload-hands.jpg). The hand-solved reloads and their arms are no longer used in first person. [Watch all twelve](docs/screenshots/reloads.mp4).
- **Changed** The Auto is a Benelli M4. It holds 7 shells, loads them by hand and fires once per click. The Pump loads shell by shell and then racks. The Double Barrel breaks open and takes one or two shells.
- **Changed** Two guns were replaced because no freely licensed animated version was found. The P90 is now a Saiga-9. The Garand is now a Battle Rifle with a 20-round magazine and 42 damage, up from 8 rounds and 30 damage.
- **Added** New inventory and HUD pictures for the eight new guns. `?arsenal=blackwood` brings back the old set for comparison.
- **Files** [Gun setup](src/weapons/defs/animated.js), [pack builder](tools/weapons_packs_build.mjs), [pack settings](tools/weapons_packs.mjs), [sources and licences](docs/WEAPONS.md#animated-packs), [file checks](tools/animated.test.mjs), [live check](tools/weapons_live.mjs)
- **Checks** All twelve guns were held, aimed and reloaded, both part full and empty, in the real range in headless Chrome. Ammo was right and there were no console errors. The production build, Node tests and two-client regression passed.
- **Limits** Gloves and sleeves differ between packs. Teammates and pickups still show the earlier gun models. The arms by bumstrum in some Cransh packs may be non-commercial, so check with the author before selling the game. Nobody has played it by hand yet.
- **Codex** Review `system-blackwood-armory` and the `weapon-shared` entries, including the Saiga-9 and Battle Rifle replacements.

## 2026-12-21 · Original guns back, one pair of hands, animator movement

- **Fixed** The previous patch swapped every gun and gave each one different arms. All twelve original guns are back with their own models, names, ammo and damage, including the P90, the Garand and the magazine-fed Auto.
- **Changed** Every gun is held by the [same pair of hands](docs/screenshots/reload-hands.jpg): dark gloves and a green jacket. Only the animators' movement is kept, moved onto those hands and refitted so they grip our magazines, handles, shells and fore-ends. [Watch all twelve](docs/screenshots/reloads.mp4).
- **Added** The P90 lifts its top magazine off and presses a new one down. The Garand takes a clip pushed in from above. Both are adapted from other guns' movement, because no usable originals were found.
- **Fixed** The AK's alternate reload counted its ammo 0.6 s after the magazine clicked in.
- **Removed** The replacement guns, their arms and their pictures.
- **Files** [Gun setup](src/weapons/defs/animated.js), [hands and gun assembly](src/weapons/viewmodel/acted.js), [movement tools](tools/retarget/bake.mjs), [hands and movement files](public/models/weapons/hands), [sources and licences](docs/WEAPONS.md#animated-reloads), [checks](tools/animated.test.mjs)
- **Checks** All twelve guns were held, aimed and reloaded, both part full and empty, in the real range in headless Chrome with the right ammo and no console errors. New tests check that magazines are seated on the ammo cue and that the visible hand never jumps. The production build and 127 Node tests passed. The two-client regression timed out once waiting for zombie damage to sync while two other browsers were recording, then passed when run alone.
- **Limits** Nobody has played it by hand yet. Fingertips are fitted to simple slices of each gun, so small gaps or overlaps remain. Sleeves can look long while aiming.
- **Codex** Review `system-blackwood-armory` and the `weapon-shared` entries. Ignore the Saiga-9 and Battle Rifle replacements from the previous note.
