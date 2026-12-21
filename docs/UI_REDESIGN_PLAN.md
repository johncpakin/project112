# Project 112 — In-Game HUD & Bag Inventory Implementation Plan

This document locks in the visual direction, asset references, technical architecture, and phased build plan for replacing the legacy in-game HUD and expanding the personal inventory into a tactile bag + end-boss keyring system.

---

## 1. Locked-In Visual Direction & Reference Assets

All approved references live in the repo under `docs/brand-kit/`:

| Asset | Approved Target | Repo Path |
|---|---|---|
| **Brand Studio (Interactive)** | Full brand kit, logos, tokens & V2 redlines | `docs/brand-kit/index.html` |
| **Design Tokens** | Official Canopy & Monolith palette + fonts | `docs/brand-kit/tokens.css`, `docs/brand-kit/tokens.json` |
| **Vector Logos** | Stacked & horizontal SVGs (blood + clean) | `docs/brand-kit/logos/project-112-stacked-blood.svg`, `project-112-stacked-clean.svg`, `project-112-horizontal-blood.svg`, `project-112-horizontal-clean.svg` |
| **App Icon (Locked)** | **Icon 01 · Monolith `112` & Crimson Beacon** | `docs/brand-kit/assets/icon-01-monolith-112.jpg`, `docs/brand-kit/logos/project-112-app-icon.svg` |
| **In-Game HUD (Locked)** | **HUD V2-02 · Lantern-Lit Field Instrument** | `docs/brand-kit/assets/hud-v2-02-lantern-instrument.jpg` |
| **Trail Guidance Reference** | **HUD V2-04 · Trail Lantern Checkpoint Cue** | `docs/brand-kit/assets/hud-v2-04-trail-lantern-cue.jpg` |
| **Inventory / Bag / Keyring (Locked)** | **INV V2-01 · Arc Matte Gunmetal Rig** | `docs/brand-kit/assets/inv-v2-01-gunmetal-rig.jpg` |
| **Interact Ring Reference** | Circular amber `[E]` hold ring (HUD 09) | `docs/brand-kit/assets/hud-09-split-brackets.jpg` |
| **Live Main Menu Reference** | Existing Canopy & Monolith 3D menu | `docs/screenshots/menu.jpg` |
| **Current Gameplay Baseline** | Legacy HUD being replaced | `docs/screenshots/gameplay.jpg` |

### Core Brand Tokens (`docs/brand-kit/tokens.css`)
- **Surfaces:** Obsidian `#07090C` · Timber Void `#0D1217` · Canopy Slate `#1A242C` · Hairlines `rgba(232,236,240,0.14)`
- **Ink:** Lunar Silver `#E8ECF0` · Moonlight Fog `#8FA3B3` · Ash Muted `#586774`
- **Accents:** Beacon Crimson `#E03A32` · Arterial Oxblood `#8B0E14` · Lantern Amber `#E6A852` · Spruce Sage `#5B7369` · Ice Cyan `#7BC8D8`
- **Fonts:** `Bodoni Moda` (monumental numerals) · `Cormorant Garamond` (tracked editorial titles/objectives) · `Inter` (clean UI body) · `JetBrains Mono` (tabular ammo, distances, keycaps)

### Explicit Design Non-Negotiables (Redline Rules)
1. **HUD — No shields / no armor bar:** Project 112 currently has **Health** and **Stamina/Adrenaline** only. Do not render a fake shield bar on the HUD.
2. **HUD — No circular sprint meter:** Stamina/adrenaline is a slim horizontal lantern-amber bar directly beneath the arterial-crimson Health bar.
3. **HUD — Diamonds for lives (never hearts):** Use 3 crisp crimson diamond life indicators (matching `hud-v2-02-lantern-instrument.jpg`).
4. **HUD — No direct camp waypoint while on a trail:** Do not drop a floating camp diamond across the forest that encourages players to cut off-trail through trees. Guide players lantern-to-lantern along the road while counting down trail distance in the top objective header.
5. **HUD — Borderless co-op squad (zero SaaS cards):** Top-left squad rows use tiny circular status dots, clean uppercase names, distances, and thin fading horizontal health lines floating directly over the dark viewport — **no dark rectangle boxes and no `border-left` accent stripes**.
6. **Inventory — Match `inv-v2-01-gunmetal-rig.jpg` minus header clutter:**
   - **Remove** the `DAY 4 · 02:41 AM` clock and top-right squad/power/logout icons from the mockup.
   - **Keep** the blood-splattered `PROJECT 112 | INVENTORY` header, recessed matte gunmetal 3-column trays (`LOADOUT`, `FIELD PACK [N/12]`, `KEYRING [N/7]`), subtle machined bevels, subtle inner corner ticks, realistic weapon/item artwork, and physical forged-iron keyring plate.
   - **Zero AI-dashboard slop:** No generic rounded Tailwind cards, no thick colored left borders, and no generic outline icons standing in for weapons or gear.

---

## 2. Current Codebase Audit & Integration Points

| System | Existing Files | Key Hooks & Contracts |
|---|---|---|
| **Root & Fonts** | `index.html`, `src/ui/style.css` | Loads `Bodoni Moda`, `Cormorant Garamond`, `Inter`; add `JetBrains Mono` + Icon 01 favicon. Keep `#hud` and `#overlay.cm-overlay` contracts intact. |
| **Core HUD** | `src/ui/hud.js`, `src/ui/style.css` | Exposes `ctx.hud_api`: `setHealth`, `setStamina`, `setAdrenaline`, `setLives`, `setObjective`, `callout`, `toast`, `setWaypoint`, `setWaypoints`, `flashDamage`, `setCrosshairSpread`. |
| **Weapon HUD** | `src/ui/weaponHud.js` | Reads `ctx.weapons.current`, `ctx.weapons.all`, listens to `fire`, `reload`, `switch`, `unlock`, `inventoryReset`, `variant`. Contains SVG `ICONS` (`pistol`, `arc`, `fn502`, `smg`, `ak`, `shotgun`, `sniper`). |
| **Trail Lanterns & Waypoints** | `src/world/trailProps.js`, `src/world/index.js`, `src/game/index.js`, `src/ui/waypoint.js` | `lineTrail()` already computes `lanterns.push({ x, y, z, dirX, dirZ, s, head })` with arc-length `s`! Expose per-trail `lanterns` on `world.trails` and drive next-lantern cues in `src/game/index.js`. |
| **Co-op Squad Data** | `src/net/multiplayer.js`, `src/net/session.js` | Tracks remote squadmates in `remotes` Map (`pose`, `position`, `isDead`, health/name from session roster). Add a lightweight `hud.setSquad(members)` method driven by `multiplayer.js` when `active === true` (hidden in solo). |
| **Inventory & Pickups** | `src/game/inventory.js`, `src/ui/inventoryHud.js`, `src/weapons/index.js` | Personal per-player loot (`CAPACITY = 5` bandages, `+35` HP on `[H]`, `[E]` pickup cases, `[I]` toggle, `[J]` trail map). Weapons unlock via `weapons.unlock(id)`. |
| **End-Boss Return Bunkers & Keys** | `src/game/returnGate.js`, `src/game/expedition.js`, `src/world/routes.js` | Seven routes (`A`–`G`) each end at a camp defense / boss that calls `returnGate.unlock(campId)`. Award that route's persistent **Bunker Key** onto the player's 7-slot Keyring at the same unlock moment! |
| **Secondary HUD Modules** | `src/ui/bossBar.js`, `src/ui/prompt.js`, `src/ui/towerRadar.js`, `src/ui/mountedPanel.js`, `src/ui/campHud.js` | Self-contained DOM styles — harmonize palette, typography, and amber/crimson accents with `tokens.css`. |

---

## 3. Phased Build Plan

### Phase 1 — Design Tokens, App Icon & In-Game HUD V2-02
**Target reference:** `docs/brand-kit/assets/hud-v2-02-lantern-instrument.jpg`

1. **Import Tokens & Favicon (`index.html`, `src/ui/style.css`):**
   - Load `JetBrains Mono` alongside the existing Google Fonts in `index.html`.
   - Wire `<link rel="icon" type="image/svg+xml" href="/favicon.svg">` using `docs/brand-kit/logos/project-112-app-icon.svg` (or copy to `public/favicon.svg` + PNG apple-touch-icon generated from `icon-01-monolith-112.jpg`).
   - Mirror `docs/brand-kit/tokens.css` variables at the top of `src/ui/style.css`.
2. **Top-Center Objective (`src/ui/hud.js`, `src/ui/style.css`):**
   - Style `.hud-objective` in tracked `Cormorant Garamond` uppercase lunar silver (`REACH SURVIVOR CAMP`) with a glowing 6px crimson beacon dot (`#E03A32`) on the left, tracked mono sub-line (`ROUTE A · 31M`) underneath, and a subtle fading warm-amber/silver horizontal hairline rule.
3. **Top-Left Borderless Co-op Squad (`src/ui/hud.js`, `src/net/multiplayer.js`):**
   - Add `hud.setSquad(list)` rendering up to 3 teammates (`{ name, healthFrac, distanceM, isDead }`).
   - Layout: floating borderless rows (zero boxes, zero `border-left` bars) — tiny circular status pip (silver when healthy, warm amber when `< 50%`, dim crimson when down), clean uppercase name left, tabular distance right (`12M`), and a thin fading 2px horizontal health hairline underneath.
   - Hidden completely in solo play.
4. **Bottom-Left Vitals & Key Hints (`src/ui/hud.js`, `src/ui/inventoryHud.js`, `src/ui/style.css`):**
   - Replace `.hud-lives` heart SVGs with **3 crisp crimson diamonds** (filled with subtle crimson glow when active, hollow muted outline when lost).
   - Replace `.hud-bars` with a sleek arterial-crimson Health bar (with pale damage-lag trail) and a compact slim **warm lantern-amber** Stamina bar directly underneath (brightening during Adrenaline burst + subtle cooldown hairline). **No shield/armor bar and no circular sprint gauge.**
   - Unify the bottom-left key hint strip directly under the bars: crisp subtle dark keycaps `[H] BANDAGE 2` · `[G] FRAG 0` (hide or dim if grenades not yet implemented) · `[I] BAG` · `[J] MAP` — removing the old floating black `.pack-quick` pill bar.
5. **Bottom-Right Weapon Readout (`src/ui/weaponHud.js`, `src/ui/style.css`):**
   - Remove the opaque bordered `.wpn` rectangle and fix the legacy `TRAIL PISTOL` / `15` text overlap.
   - Rebuild the layout to match `hud-v2-02-lantern-instrument.jpg`:
     - Top row: tracked weapon name (`TRAIL PISTOL`) + compact boxed slot keys (`[1]`, `[2]`, etc., active slot bordered in warm lantern amber).
     - Main row: crisp high-detail line-art weapon silhouette on the left, bold tabular clip count (`15`) above muted reserve (`60`) separated by a subtle hairline in the center, and a **vertical column of thin warm-amber bullet pips** along the far right edge (scaling cleanly for larger mags like 30-round rifles via double-column or condensed ticks, and thick shells for shotguns; switching to crimson on low/empty + subtle `[R] RELOAD`).
   - Upgrade `ICONS` in `src/ui/weaponHud.js` to crisp technical line-art strokes matching every weapon in `src/weapons/defs/` (`fpsPistol`, `fn502`, `scifiPistol`, `smg`, `ak74m`, `benelli`, `sniper`, `blackwood`).

### Phase 2 — Trail-Lantern Breadcrumb Guidance
**Target reference:** `docs/brand-kit/assets/hud-v2-04-trail-lantern-cue.jpg`

1. **Expose Trail Lanterns (`src/world/trailProps.js`, `src/world/scatter.js`, `src/world/index.js`):**
   - Return each trail's ordered lantern array (`{ x, y, z, s, head }`) from `lineTrail()` and attach it as `trail.lanterns` on each trail API object in `world.trails` (including reversed views in `reverseTrailView` where `s` becomes `length - s`).
2. **Lantern-to-Lantern Waypoint Logic (`src/game/index.js`):**
   - While in `phase === 'trail'` (walking a trail toward a camp):
     - Compute `const { s, dist } = trail.closest(player.position.x, player.position.z)`.
     - Set top objective sub-text to **remaining trail distance** (`ROUTE A · ${Math.max(0, Math.round(trail.length - s))}M`) so the distance ticks down as you follow the road rather than straight-line distance through trees.
     - Find the next lantern ahead along the trail (`lantern.s > s + 6`). If one exists, point the world waypoint to `{ x: lantern.x, y: lantern.y + 2.55, z: lantern.z }` with subtle warm lantern-amber diamond styling (`label: 'TRAIL'`, `color: '#e6a852'`).
     - If the player wanders far off-trail (`dist > trail.width * 2.2`), point back to the nearest trail lantern/centerline (`RETURN TO TRAIL`) rather than letting them bee-line straight to the camp.
     - Only show the camp / return-bunker marker once the player reaches the final lantern / camp clearing entrance (or when `returnGate.unlock()` opens the exit bunker).

### Phase 3 — Real Weapon & Item Artwork Pipeline (Anti-Slop)
**Target reference:** `docs/brand-kit/assets/inv-v2-01-gunmetal-rig.jpg`

1. **Studio-Lit Weapon & Gear Thumbnails (`tools/render-ui-icons.mjs` or `public/ui/items/`):**
   - Do **not** use generic thin wireframe icons for the Inventory screen.
   - Generate crisp, transparent-background side-profile studio-lit PNG renders (`512×220` for weapons, `256×256` for square pack items) stored in `public/ui/items/`:
     - **Weapons:** Render each actual GLB from `public/models/` (AK-74M, Benelli, Trail Pistol, FN 502, Sci-Fi Pistol, SMG, Sniper) using a small headless Three.js/Blender orthographic camera script with consistent cool moonlit top-rim lighting so every weapon in the inventory matches the exact 3D gun you hold!
     - **Gear & Supplies:** High-craft rendered/illustrated PNGs for `chest-rig`, `bandage`, `grenade`, `flashlight`, `flare`, `ammo-rifle`, `ammo-pistol`, `ammo-shotgun`, `adrenaline`, `battery`, and tarnished steel/brass `bunker-key` + debossed empty key silhouette SVG!

### Phase 4 — Arc Matte Gunmetal Inventory, Minimal 12-Slot Field Pack & 7-Route Keyring
**Target reference:** `docs/brand-kit/assets/inv-v2-01-gunmetal-rig.jpg` (**without** `DAY 4 · 02:41 AM` and **without** the top-right squad/power icons!)

1. **Data Model (`src/game/inventory.js`):**
   - Expand personal inventory state cleanly while keeping existing pickups, ammo, bandages, and `?arsenal=full` 100% compatible:
     - **Loadout slots:**
       - `primary` (slot 1 — primary weapon ID, e.g. rifle/shotgun/SMG/sniper)
       - `secondary` (slot 2 — sidearm weapon ID, starts with Trail Pistol)
       - `rig` (equipped chest rig / armor metadata — ready for future durability/capacity upgrades; displays cleanly even before armor damage mechanics are wired)
       - `quickSlots`: `bandage` (`[H]`, stackable up to 5, `+35 HP`), `grenade` (`[G]`, ready for frag pickup/throw), `flashlight` (`[F]`, synced with `player.flashlight`), `flare` (`[Q]`, ready for tactical accessory)
     - **Minimal Field Pack (`12` slots, 3×4 grid):**
       - Holds spare unlocked weapons not currently in Primary/Secondary, spare ammo boxes, extra bandages, flares, grenades, and future expedition items.
       - Guns span cells as one tile: pistols 1, compact guns 2, rifles, shotguns and the sniper 3. Supplies take 1.
       - Supports **drag-and-drop** (HTML5 / Pointer Events) between Field Pack cells and Primary / Secondary / Quick Slots, plus **left-click equip**, **right-click use/move**, and drop!
     - **End-Boss Keyring (`7` fixed route slots, `A`–`G`):**
       - Each route (`A` Survivor, `B` Generator, `C` Checkpoint Echo, `D` Lakeside, `E` Bridge Camp, `F` Hunting Lodge, `G` Watchtower) has a keyring entry `{ route, campId, label, recovered: false }`.
       - When a route's end-boss / defense clears (hooked into `encounterCleared` / `returnGate.unlock(campId)`), mark `recovered = true`, fire a clean HUD toast (`Bunker Key Recovered · Route X`), and persist it for the rest of the expedition (reset on new run).
2. **Gunmetal Inventory UI (`src/ui/inventoryHud.js`, `src/ui/style.css`):**
   - Fullscreen dark blurred-forest backdrop (`backdrop-filter: blur(8px)` with subtle obsidian vignette; note in co-op the game keeps running smoothly underneath).
   - **Header bar:** Left = inline blood-splattered `PROJECT 112` lockup + thin vertical divider + tracked `INVENTORY` + tiny amber dot. **Right side stays completely clean** (or quiet subtle `[I] CLOSE` only — **NO** day counter, **NO** clock, **NO** power/logout icon!).
   - **3-Column Gunmetal Layout:**
     - **Left (`LOADOUT`):** Recessed matte gunmetal trays (`#15191e` over `#0b0e12`, subtle 1px inner bevel + tiny corner L-ticks, warm amber numeric badges `30/90`, `15/60`):
       - `[1] PRIMARY` wide tray with drag-ready weapon render
       - `[2] SECONDARY` wide tray with drag-ready weapon render
       - `GEAR / RIG` tray with chest rig render
       - 4 compact square quick-use trays below (`[H] BANDAGE`, `[G] GRENADE`, `[F] FLASHLIGHT`, `[Q] FLARE`)
     - **Center (`FIELD PACK [N / 12]`):** Crisp 3×4 recessed square gunmetal cells with subtle inner corner ticks, studio-lit item art, bottom-right quantity labels (`×60`, `×2`), faint grid crosshairs on empty cells, and smooth drag ghost / drop-target highlights.
     - **Right (`KEYRING [N / 7]`):** Machined dark recessed metal plate with beveled frame and 4 tiny corner rivets, featuring a physical forged-iron keyring loop at the top displaying each recovered tarnished brass/steel bunker key with clean route labels (`ROUTE A · SURVIVOR`, `ROUTE B · GENERATOR`, etc.) and 5–7 debossed empty key silhouettes below for locked routes!
   - **Footer bar:** Clean left-aligned keybind legend (`[I] CLOSE   [J] TRAIL MAP   [L-CLICK / DRAG] EQUIP   [R-CLICK] USE`) and quiet build tag bottom-right.

### Phase 5 — Unify Secondary HUD Components & Verify
1. **Harmonize Secondary Overlays:**
   - `src/ui/prompt.js`: Update `[E]` circular hold progress ring to warm lantern amber (`#E6A852`) with crisp lunar-silver tracked label (matching `docs/brand-kit/assets/hud-09-split-brackets.jpg`).
   - `src/ui/bossBar.js`: Align boss name to `Cormorant Garamond`, arterial-crimson bar gradient, and subtle amber phase ticks.
   - `src/ui/towerRadar.js` & `src/ui/mountedPanel.js`: Swap palette tokens to match obsidian/amber/crimson Canopy & Monolith tokens.
2. **Verification & Patch Log:**
   - Test in Chrome (16:9 `1440×810` and 21:9 `2560×1080`):
     - Solo gameplay: HUD V2-02 renders cleanly with zero squad list, diamond lives decrement on death, Health + slim amber Stamina animate smoothly, weapon switching updates silhouettes + vertical amber bullet pips with zero text overlap.
     - Trail guidance: Walking Route A shows the amber lantern waypoint advancing post-by-post along the trail while the top header counts down trail distance cleanly (no straight-line camp diamond through trees).
     - Inventory `[I]`: Gunmetal 3-column layout matches `inv-v2-01-gunmetal-rig.jpg` (minus Day/clock/power), drag-and-drop swaps Primary/Secondary/Pack weapons, `[H]` heals & updates counts, clearing a camp defense awards its Bunker Key on the Keyring.
     - 2-client Local Co-op: Borderless top-left squad list shows teammate name, distance, and live health hairline with zero boxes/slop.
     - Regression checks: `?demo=zombies`, `?arsenal=full`, `Esc` pause menu, `YOU DIED` screen, `[J]` Trail Map, `Tab` tuning, and `npm run build` all pass with 0 console errors.
   - Capture fresh in-game screenshots (`docs/screenshots/hud-v2.jpg`, `docs/screenshots/inventory-v2.jpg`), append patch notes to `CHANGELOG.md`, run `node tools/patch-notes.mjs --check`, and commit/push.

---

## 4. Copy-Paste Codex Handoff Prompt

> Copy everything inside the fenced block below to kick off Codex on this build.

```text
You are implementing the new Canopy & Monolith in-game HUD, trail-lantern breadcrumb guidance, and Arc Matte Gunmetal bag inventory + end-boss keyring for Project 112 (Zombie Forest).

READ FIRST:
1. Read `AGENTS.md` and the latest entries in `CHANGELOG.md`.
2. Read the full implementation spec in `docs/UI_REDESIGN_PLAN.md`.
3. Inspect the approved visual reference mockups and brand tokens:
   - Design tokens: `docs/brand-kit/tokens.css` and `docs/brand-kit/tokens.json`
   - Locked App Icon: `docs/brand-kit/assets/icon-01-monolith-112.jpg` and `docs/brand-kit/logos/project-112-app-icon.svg`
   - Locked HUD target: `docs/brand-kit/assets/hud-v2-02-lantern-instrument.jpg`
   - Trail-lantern waypoint target: `docs/brand-kit/assets/hud-v2-04-trail-lantern-cue.jpg`
   - Locked Inventory / Pack / Keyring target: `docs/brand-kit/assets/inv-v2-01-gunmetal-rig.jpg`
   - Interact hold ring reference: `docs/brand-kit/assets/hud-09-split-brackets.jpg`

STRICT DESIGN RULES (DO NOT VIOLATE):
- HUD V2-02:
  - Top-center: bold tracked Cormorant Garamond serif objective (`REACH SURVIVOR CAMP`), glowing crimson beacon dot on left, `ROUTE A · <trail meters>M` sub-label, subtle warm-amber horizon hairline.
  - Top-left (co-op only, hidden in solo): borderless floating squad rows (tiny status dot + uppercase name + distance + thin fading horizontal health line in silver, amber when <50%). NO boxes and NO `border-left` accent stripes.
  - Bottom-left: 3 crisp crimson diamonds for lives (NO hearts), arterial-crimson Health bar, slim horizontal warm-amber Stamina/Adrenaline bar right below it (NO shields/armor bar and NO circular sprint gauge), and clean keycap hints (`[H] BANDAGE`, `[G] FRAG`, `[I] BAG`, `[J] MAP`).
  - Bottom-right: boxless `weaponHud.js` matching HUD V2-02 — weapon name + boxed `[1] [2]` slot badges above, crisp detailed line-art weapon silhouette for every weapon in `src/weapons/defs/`, bold tabular clip count over muted reserve (`15` / `60`), and a vertical column of warm-amber bullet pips along the far right edge (zero overlapping text).
- TRAIL GUIDANCE (HUD V2-04):
  - Expose per-trail lantern post coordinates + arc-length `s` from `src/world/trailProps.js` onto `world.trails[i].lanterns`.
  - While walking a trail in `src/game/index.js`, remove the direct straight-line camp waypoint diamond; instead point a subtle warm lantern-amber waypoint (`TRAIL · <m>M`) to the next roadside lantern post ahead (`lantern.s > playerS + 6`) while counting down total remaining trail arc-length in the top objective header. Keep camp/bunker markers once inside the clearing or after `returnGate.unlock()`.
- INVENTORY / FIELD PACK / KEYRING (INV V2-01):
  - Match `docs/brand-kit/assets/inv-v2-01-gunmetal-rig.jpg` (recessed matte gunmetal trays with subtle bevels and corner ticks, blood-splattered `PROJECT 112` + `INVENTORY` header, 3 columns: `LOADOUT`, `FIELD PACK [N/12]`, `KEYRING [N/7]`).
  - OMIT the `DAY 4 · 02:41 AM` clock and top-right squad/power icons from the mockup.
  - NO generic rounded SaaS cards, NO thick colored left-border bars, and NO plain generic outline icons for guns/items. Bake or author crisp studio-lit item thumbnails (`public/ui/items/`) for every weapon GLB and item (bandages, grenades, flashlight, flares, ammo boxes, rig, tarnished bunker keys).
  - Support drag-and-drop between `FIELD PACK` (3×4 minimal 12-slot grid) and `LOADOUT` (`[1] PRIMARY`, `[2] SECONDARY`, `GEAR/RIG`, and 4 quick-slots `[H] BANDAGE`, `[G] GRENADE`, `[F] FLASHLIGHT`, `[Q] FLARE`) while preserving existing personal loot, `[H]` healing, `[J]` map, and `?arsenal=full`.
  - Wire the 7-slot `KEYRING` (`A`–`G`) so clearing a route's end-boss / camp defense (`encounterCleared` / `returnGate.unlock`) awards that route's persistent bunker key on the forged-iron keyring plate (reset on new run).

EXECUTION & VERIFICATION:
- Implement in clean, testable phases following `docs/UI_REDESIGN_PLAN.md` (Phase 1 HUD + favicon -> Phase 2 trail-lantern guidance -> Phase 3 real item/weapon art -> Phase 4 gunmetal inventory + keyring -> Phase 5 secondary HUD harmonization).
- Verify visually in Chrome at both 16:9 and 21:9 (solo + 2-client co-op), confirm `npm run build` passes with zero console errors, capture updated screenshots (`docs/screenshots/hud-v2.jpg` and `docs/screenshots/inventory-v2.jpg`), append a patch note to `CHANGELOG.md`, run `node tools/patch-notes.mjs --check`, and commit/push only task files per `AGENTS.md`.
```
