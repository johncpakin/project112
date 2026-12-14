import { sketch } from './sketch.js';

// Seed part 3: roadmap (stages done, the overnight lanes, the lanes being worked on now, a PROPOSED backlog order),
// decisions, open questions. Status of built work is reconciled against the game files and docs (2026-12-12,
// afternoon): what is in the game and owner-approved is `done`, what is in the game but not yet play-tested by the
// owner is `playable`, and work that is still landing is `in-progress` — never marked done ahead of the evidence.
const PLAN = 'docs/PLAN.md';
const BRIEF = 'overnight brief, 2026-12-12';
const CODEX = 'Codex proposal, 2026-12-12';
const PERF = 'docs/PERF_REVIEW_BRIEF.md, docs/PERF_SHOOTING_BRIEF.md + src/';

export const ROADMAP = [
  // ── stages from docs/PLAN.md ──
  ...[
    [0, 'Scaffold + asset intake', '`npm run dev` boots.', 'done'],
    [1, 'World', 'Terrain, trees, grass, rocks, moonlight, fog, night sky, post FX.', 'done'],
    [2, 'Player movement', 'Pointer lock, WASD, sprint, jump, crouch, head bob, flashlight, tree collision.', 'done'],
    [3, 'Pistol', 'View-model, fire / recoil / reload animation, muzzle flash, ammo HUD, hit raycast. (Nine shared-arm models in testing.)', 'done'],
    [4, 'Zombies', 'Model + animation state machine, chase, attack, take damage, die.', 'done'],
    [5, 'Survival loop + trail to Camp 1', 'Player HP + damage feedback, waves, score, death / restart; trail → camp 1 → 5 waves, boss on wave 5 → "Camp secured". PLAN.md still lists this as todo / in progress, but the overnight brief lists the camp-1 flow as working and owner-approved.', 'done'],
    [6, 'Polish', 'Audio, blood/impact FX, pickups, perf tiers. There now: gun audio, blood bursts, ammo boxes, quality presets, positional zombie voices, GPU warm-up, the frame pacer and the performance monitor. Still open: voice content for every enemy, shooting smoothness at 144 Hz (in progress), pickups beyond ammo.', 'in-progress'],
  ].map(([n, title, summary, status]) => ({
    slug: `stage-${n}`, kind: 'roadmap', title: `Stage ${n} — ${title}`, status, priority: 1, tags: ['stage'], source: PLAN, summary,
    fields: { horizon: status === 'done' ? 'done' : 'near', order: n, lane: 'earlier sessions' },
    links: n === 6 ? [['uses', 'system-voices-in-game'], ['uses', 'system-perf-pass-1'], ['uses', 'system-perf-shooting']] : undefined,
  })),
  // ── the overnight lanes (2026-12-12) — all landed; status from what is in the game ──
  ...[
    ['A', 'Zombie behaviour', 'playable', 'New Mixamo clips in every zombie GLB (agonize, attack_2, stand_up, transition); personalities, approach beats, scream chains, knock-down and get back up, varied attacks / deaths; animation inventory + gap list (docs/ANIMATIONS.md).', ['behaviour-chaining', 'behaviour-knockdown', 'behaviour-variety', 'animation-gap-list']],
    ['B', 'The Codex', 'playable', 'This app: a local web app + SQLite database (codex/), seeded with every idea and the real state of the game.', []],
    ['C1', 'World: camps 2 and 3', 'playable', 'Multi-camp world (src/world/network.js): the map grew to 410 m with trail 1 / camp 1 untouched; Blackwood Generator Camp, Checkpoint Echo, the fork trails and the connector (docs/CAMP_SITES.md).', ['camp-generator', 'camp-military', 'trail-camp1-generator', 'trail-camp1-military', 'trail-generator-military']],
    ['C2', 'Game: camp flow', 'playable', 'Campaign graph across camps (src/game/campaign.js), path choice, the generator blackout encounter and the mounted-gun flood encounter.', ['camp-generator', 'camp-military', 'weapon-mounted-mg', 'system-branching-trails']],
    ['E', 'Zombie voices', 'playable', 'Creature Lab exports play in the game as positional zombie voices (src/audio/); procedural placeholders where a creature has no sound yet.', ['system-voices-in-game']],
    ['D', 'Character intake', 'done', 'Four downloads processed (docs/CHARACTERS.md): zombie woman and possessed undead are live random skins; the hooded woman (apparition) and the soldier mutation (encounter) are prepared special models; Humanity Reconstructed held, not processed.', ['char-zombie-girl', 'char-possessed-undead', 'char-hooded-horror', 'char-soldier-mutation']],
  ].map(([lane, title, status, summary, parts], i) => ({
    slug: `lane-${lane.toLowerCase()}`, kind: 'roadmap', title: `Overnight · Lane ${lane} — ${title}`, status, priority: 3, tags: ['overnight', `lane-${lane.toLowerCase()}`], source: BRIEF, summary,
    fields: { horizon: 'done', order: i + 1, lane: `Lane ${lane}` },
    body: status === 'done' ? 'Finished: every deliverable in the brief exists.' : 'Landed and playable; the owner has not play-tested it yet. Remaining polish lives on the entries it built (linked below).',
    links: parts.map((p) => ['uses', p]),
  })),
  // ── performance (2026-12-12, daytime): pass 1 landed; the shooting pass is being worked on now ──
  {
    slug: 'lane-perf-1', kind: 'roadmap', title: 'Performance pass 1 — frame rate without losing the look', status: 'playable', priority: 3, tags: ['performance'], source: PERF,
    summary: 'GPU warm-up at boot, light gating, chunked instancing, zombie update throttling, the frame pacer and the performance monitor + recorder.',
    fields: { horizon: 'done', order: 7, lane: 'Performance' },
    body: 'Built after the owner\'s report of uneven frames (75 fps average, 1 % low 36 fps, frames alternating short / long), with an independent second opinion in `docs/PERF_REVIEW_ANTIGRAVITY.md`. Details on the system entry.',
    links: [['uses', 'system-perf-pass-1']],
  },
  {
    slug: 'lane-perf-shooting', kind: 'roadmap', title: 'Shooting performance — frames on time while firing', status: 'in-progress', priority: 3, tags: ['performance', 'now'], source: PERF,
    summary: 'HUD and pacing fixes are playable. High FPS averaged 125–129 FPS in two combat tests. Sustained 144 FPS in combat remains open.',
    fields: { horizon: 'tonight', order: 1, lane: 'Performance' },
    body: 'Compare longer F4 recordings during ordinary play with the isolated Chrome results in docs/PERFORMANCE.md.',
    links: [['uses', 'system-perf-shooting']],
  },
  // ── proposed backlog order (Codex proposal, NOT a decision) ──
  ...[
    ['near', 1, 'Finish the Generator and Military camps', 'Both are playable now (overnight). Left: the owner\'s play-test, tuning the blackout timing and the mounted-gun flood, and each camp\'s boss or finale (neither has one).',
      'They exist, the owner rated both highly ("really good", "kind of fun"), and they prove the multi-camp route. Finishing them is mostly tuning plus one finale each.', ['camp-generator', 'camp-military', 'q-camp-finales']],
    ['near', 2, 'Wave modifiers v1', 'The Hunt, Blood Moon, Glass Cannon, One in the Chamber, Blackout — announced at the start of some waves.',
      'Almost pure configuration: every one is an existing variable (spawn mix, count, damage, ammo, lights). Blackout reuses the generator lights. Cheapest big jump in variety.', ['mod-the-hunt', 'mod-blood-moon', 'mod-glass-cannon', 'mod-one-in-the-chamber', 'mod-blackout']],
    ['near', 3, 'Full voice sets for every enemy', 'Record idle / alert / scream / attack / hurt / death / knock-down / get-up sets per type in the Creature Lab.',
      'Playback is built (Lane E); content is the gap: four creatures have exported sounds, almost all of them idles, and runners have no creature of their own. The Voices page lists what is missing per type.', ['system-voices-in-game']],
    ['near', 4, 'Between-wave upgrades', 'Blood Rush, Quick Hands, Dead Eye as a pick between waves.',
      'Small: reload rate, headshot multiplier and the adrenaline speed boost already exist.', ['upgrade-blood-rush', 'upgrade-quick-hands', 'upgrade-dead-eye']],
    ['near', 5, 'Cheap behaviour variants', 'Berserker, Swarm, Screamer, Sleeper.',
      'They reuse clips and systems we have (scream + alert, kneel loop, speed on damage); no new models needed. Lane A\'s personalities already give a taste (the "screamer" personality stops, screams and runs; the "feigner" plays dead), but none of them is a type of its own yet.', ['zombie-berserker', 'zombie-swarm', 'zombie-screamer', 'zombie-sleeper']],
    ['next', 6, 'Weather + the 30-zombie reveal', 'Fog, darkness and a thunderstorm, building to the reveal moment.',
      'The owner\'s most vivid idea. Fog, moon and flashlight are already tunable; needs a lightning flash, flashlight flicker and a staged spawn.', ['weather-reveal-30-zombies', 'weather-heavy-fog', 'weather-thunderstorm', 'weather-darkness']],
    ['next', 7, 'Route choice + map graph', 'Generalise tonight\'s fork into a graph of camps and trails with safer/longer vs shorter/deadlier routes; prototype the spider-leg layout.',
      'The two new camps and the fork now exist, so there is something to choose between; the next step is making routes differ (risk, reward, length). Settle the map-structure questions first.', ['system-branching-trails', 'system-spider-map']],
    ['next', 8, 'Weapon pickups / unlocks', 'Decide how weapons are found, then build pickups.',
      'Hidden cabins, the radio signal, the locked crate and the golden zombie all need it. Blocked by an open question.', ['q-weapon-unlocks', 'enc-hidden-cabin', 'obj-radio-signal', 'obj-locked-crate', 'obj-golden-zombie']],
    ['next', 9, 'Risk / reward objectives v1', 'Supply drop, abandon camp early, optional sixth wave.',
      'Supply drop and the sixth wave reuse the wave director; abandoning a camp is a flow change.', ['obj-supply-drop', 'obj-abandon-camp', 'obj-locked-crate']],
    ['next', 10, 'Environmental traps v1', 'Exploding barrels first, then falling logs.',
      'Shootable objects reuse the hit raycast; barrels need an explosion + knock-down (pairs with Lane A\'s knock-down).', ['trap-exploding-barrels', 'trap-falling-logs']],
    ['next', 11, 'Second boss: The Mother', 'A boss that keeps spawning smaller zombies.',
      'The slam already calls adds; a new model is the main cost.', ['boss-mother']],
    ['next', 12, 'Special zombies with new logic', 'Bloater, Carrier, Alpha, Reanimator (regular).',
      'Need explosion FX, spawn-on-death and an aura — more code than the cheap variants. Corpse revival already exists in the engine (`zombies.reviveNear`, unused).', ['zombie-bloater', 'zombie-carrier', 'zombie-alpha', 'zombie-reanimator']],
    ['later', 13, 'More camps', 'Bridge, hunting lodge (shared barricade/breach system), lakeside, logging camp, infested campsite, fire watchtower, research facility.',
      'Each needs new models; bridge + lodge share one barricade system. Watchtower and research facility the owner explicitly put later.', ['camp-bridge', 'camp-hunting-lodge', 'camp-lakeside', 'camp-logging', 'camp-infested', 'camp-watchtower', 'camp-research-facility']],
    ['later', 14, 'Signature bosses', 'The Hollow, The Infection, The Reanimator.',
      'The Reanimator needs a properly licensed model first; the Hollow fits the hooded demon.', ['boss-hollow', 'boss-infection', 'boss-reanimator']],
    ['later', 15, 'Random encounters', 'Crashed helicopter, vehicles, dead soldiers, the survivor who turns, the mutating soldier.',
      'Mostly asset-bound. The survivor who turns is now cheaper: the Transition clip is in the game and the soldier mutation model is prepared with its turn.', ['enc-crashed-helicopter', 'enc-abandoned-vehicles', 'enc-dead-soldiers', 'enc-survivor-turns', 'enc-soldier-mutation']],
    ['later', 16, 'Stalker, Mimic and the hooded demon', 'The psychological ones.', 'Need new perception rules (looking away), voice work and a warp/teleport system. The hooded woman\'s model is prepared (idle / stare / glide / lunge), so the demon is now code-bound, not asset-bound.', ['zombie-stalker', 'zombie-mimic', 'zombie-hooded-demon']],
    ['later', 17, 'Multiplayer', 'Co-op from a shared spawn.', 'The owner said "later". Keep randomness seed-driven in the meantime so it can be shared (zombie randomness already goes through a seedable RNG, `src/enemies/rng.js`).', ['system-multiplayer']],
    ['near', 18, 'Mixamo set 3 from the gap list', 'The owner downloads the top three gaps (get up from the back, hit reactions, a fast knock-down fall); Lane A\'s converter adds them to every zombie.',
      'Small owner effort, big feel gain: they fix the weakest moments Lane A listed (every knock-down falls forwards, hits are a procedural bend).', ['animation-gap-list', 'anim-gap-getup-back', 'anim-gap-hit-reaction', 'anim-gap-knockdown-fall']],
    ['next', 19, 'Put the prepared special models to work', 'The hooded apparition and the soldier mutation encounter: both models are game-ready, the game code is not.',
      'The assets are done (docs/CHARACTERS.md lists exactly what the engine needs), so each is a contained code job. The soldier is non-commercial — fine while the game is free.', ['char-hooded-horror', 'char-soldier-mutation', 'zombie-hooded-demon', 'enc-soldier-mutation', 'q-special-model-first']],
  ].map(([horizon, order, title, summary, reasoning, parts]) => ({
    slug: `rm-${order}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '').slice(0, 40)}`, kind: 'roadmap', title, status: 'idea', priority: horizon === 'near' ? 2 : 1,
    tags: ['proposal', horizon], source: CODEX, summary,
    fields: { horizon, order, proposal: true, reasoning: `**Proposal, not a decision.** ${reasoning}` },
    links: parts.map((p) => ['uses', p]),
  })),
];

export const SYSTEMS_EXTRA = [
  {
    slug: 'system-voices-in-game', kind: 'system', title: 'Zombie voices in game (Creature Lab → manifest → positional audio)', status: 'playable', priority: 3,
    tags: ['audio', 'voices', 'lane-e', 'in-game'], source: BRIEF,
    summary: 'Creature Lab exports land in public/audio/zombies/<creatureId>/<category>_NN.wav with a manifest; the game plays them as positional zombie voices (Lane E). Content is the gap.',
    fields: { area: 'Audio', notes: 'Each creature in manifest.json has a `gameType` (shambler / runner / crawler / boss); a file\'s category is its name up to the last _NN.' },
    body: `How a zombie gets its voice (\`src/audio/zombieVoices.js\`, Lane E — decided once per zombie at spawn, first match wins):

1. \`mapping.byCharacter[zombie.character]\` (e.g. every deadman uses one creature)
2. \`mapping.byType[zombie.type]\`
3. every creature whose **gameType equals the zombie's type** — the normal route; several creatures of a type are shared out least-used first. The creature id never has to match the type.
4. \`mapping.fallback[type]\` — a borrowed voice, re-pitched per type (\`typeRate\`)
5. procedural placeholder voices, then silence.

Moments → categories: idle / chase (periodic), alert (scream), aggro, attack / bite, hurt, death, knockdown / getup (Lane A's events), stumble, pause, spawn; boss: roar, charge, slam, enrage, crash, incoming, steps. A missing category falls back through the alias list in \`src/audio/config.js\`, and a category answers to its first word (\`roar_big_01\` plays for roar). Under the Vite dev server the manifest is polled, so a new export is heard in the running game seconds later.

The **Voices** page shows this live: what each creature has exported and what each enemy still needs.

**State (2026-12-12 afternoon):** playback is built and in the game. Exported so far: \`boss\` (2 idles), \`crawler\` (1 idle), \`demon-possession\` (4 idles + 1 attack, gameType boss) and \`shambler\` (1 idle) — so nearly every category is still a fallback or a procedural placeholder, and **runners have no creature of their own** (they borrow the default / shambler voice, re-pitched). The Creature Lab now has 10 creature files (several are takes of the same creature, e.g. \`demon-possession-02/-03\`); each has its own voice entry.`,
  },
  {
    slug: 'system-codex', kind: 'system', title: 'The Zombie Forest Codex', status: 'playable', priority: 2, tags: ['tools', 'lane-b'], source: 'owner, 2026-12-12',
    summary: 'This app. A local web app + SQLite database in codex/, seeded with every idea and the real state of the game.',
    reaction: "Think of this as the Zombie Forest Codex. Build it as a little local web app with a local database with all the stuff. Make it its own little site in its own folder… This way, we can keep track of all these good ideas of things we want to build into it as we go forward.",
    fields: { area: 'Tools', notes: 'Start: `npm run codex`. Data: codex/data/codex.db, mirrored to codex/data/export.json on every change. Drift check: `node codex/seed.js --check` (also on the Overview page) compares the Codex with the game files.' },
    links: [['part-of', 'lane-b']],
  },
  {
    slug: 'system-perf-pass-1', kind: 'system', title: 'Performance pass 1 (warm-up, light gate, chunks, pacer, monitor)', status: 'playable', priority: 3,
    tags: ['performance', 'rendering', 'in-game'], source: PERF,
    summary: 'Boot warm-up reduces shader stalls. The renderer skips invisible work and the monitor shows frame pacing and system costs.',
    fields: {
      area: 'Performance',
      values: {
        'owner report before': '75 fps avg, 1 % low 36 fps, worst 28 ms, frames alternating short / long (high preset, 2560×1216)',
        'GPU warm-up': 'src/game/gpuWarm.js + warmup.js, src/world/prewarm.js — weapons, zombie skins and camps compile / upload behind "Click to play"',
        'light gate': 'src/world/lightGate.js — point / spot lights skip shadow + BRDF where they add nothing (pooled camp / lantern lights)',
        'chunked instancing': 'src/world/chunks.js — per-chunk InstancedMesh, frustum + distance cull, LOD',
        'zombie steering grid': 'src/enemies/grid.js — spatial hash over colliders',
        'frame pacer': 'src/core/pacer.js — Auto renders on every refresh, drops to every 2nd only when misses persist',
        'monitor': 'src/ui/perfMonitor.js — F2 cycles; F4 records a session to perf-logs/*.json; tools/perflog.mjs summarises',
      },
      notes: 'Quality presets: ?quality=low|medium|high|ultra (pixel-ratio cap 1 / 1.25 / 1.5 / 2). The owner\'s rule for this work: better FPS without losing visual quality.',
    },
    body: `Evidence: the files above exist in \`src/\`; measurements and the second opinion are in \`docs/PERF_REVIEW_BRIEF.md\` and \`docs/PERF_REVIEW_ANTIGRAVITY.md\` (baseline 9.8 ms at 2560×1440 headless; the game is limited by per-pixel work — resolution × post-processing × lights × shadows — not by object counts or JavaScript).

Status is *playable*, not *done*: the owner has not confirmed the result on his machine, and the shooting pass has further results from isolated Chrome tests.`,
    links: [['part-of', 'lane-perf-1'], ['related', 'system-look-tuning']],
  },
  {
    slug: 'system-perf-shooting', kind: 'system', title: 'Combat rendering and High FPS mode', status: 'playable', priority: 3,
    tags: ['performance', 'weapons', 'in-game'], source: 'docs/PERFORMANCE.md',
    summary: 'Tab → Frame pacing → High FPS gives priority to frame rate. Auto retains the original resolution. The HUD, frame pacing and rendering improvements apply across modes.',
    fields: {
      area: 'Performance',
      values: {
        'owner report': '99 % frames on time walking; 97 → 80 → 66 → 57 % while shooting (144 Hz, 2560×1216, high, pacing Auto)',
        'landed': 'traceWorld intersects the terrain as a heightfield (src/weapons/index.js): ~0.73 → 0.08 ms per ray, shoot() 2.1 → 0.5 ms (pistol), 9.3 → 0.9 ms (shotgun)',
        'HUD': 'Removed per-shot pip fades and glows, isolated the weapon panel and moved crosshair animation to transforms.',
        'pacing': 'Auto counts elapsed refresh intervals, ignores short bursts and retries full speed after recovery. The monitor grades frames against their original deadlines.',
        'rendering': 'Color-only SMAA skips an unused depth copy. Grass and lighting skip invisible work. Deadman now takes two main-pass draws instead of five.',
        'High FPS': 'Optional 80% scene resolution on each axis, staggered moon and floodlight shadow updates, native HUD. The flashlight still updates every frame.',
        '144 Hz test': 'High FPS averaged 143.9 FPS at spawn, 125.2 FPS at Survivor Camp with 16 enemies and 129.0 FPS at Checkpoint Echo with 36 enemies.',
      },
      notes: 'The test used a clean Chrome profile at 2560×1216. See docs/PERFORMANCE.md for the method, trade-offs and native results. Earlier measurements are in docs/PERF_SHOOTING_ANTIGRAVITY.md.',
    },
    body: `The old F4 recording shows a drop to half refresh **before the first shot**. The HUD contributed additional stalls while firing.

The updated build reached the display limit at spawn in High FPS mode. It still missed some frames in heavy combat. Longer runs in the regular browser profile remain to be checked. F2 cycles the monitor and F4 records a run.`,
    links: [['part-of', 'lane-perf-shooting'], ['related', 'system-perf-pass-1'], ['related', 'weapon-mounted-mg'], ['related', 'camp-military']],
  },
  {
    slug: 'system-infected-appearance', kind: 'system', title: 'Modular infected art direction', status: 'idea', priority: 2,
    tags: ['characters', 'reference', 'performance'], source: 'https://www.studionewpunch.com/product/modular_zombie_male/',
    summary: 'Vary the infected face, skin and silhouette first. Mix worn clothing independently. Preserve crowd performance.',
    fields: {
      area: 'Enemy art',
      values: {
        'Reference': 'Studio NewPunch Modular Zombie Male. The gallery shows independent heads, hair, body finishes, shirts, trousers and footwear.',
        'Look': 'Sunken eyes, asymmetric decay and worn fabrics should read under the flashlight. Give each civilian a distinct silhouette.',
        'Crowd': 'Choose a compatible combination at spawn. Share the rig and materials, hide covered surfaces and reuse assembled meshes. Keep distant faces static.',
        'Expressions': 'Optional close-up test only. Try a jaw opening during a scream. Brow changes can wait. Avoid per-frame facial work for a crowd.',
      },
      notes: 'Reference only. No pack assets imported. A future test should compare the same Checkpoint Echo wave with and without the extra art, including slow frames, draw calls and texture memory.',
    },
    links: [['related', 'system-blackwood-wardrobe'], ['related', 'system-perf-shooting']],
  },
  {
    slug: 'system-blackwood-wardrobe', kind: 'system', title: 'zombieForest · Civilian wardrobe', status: 'playable', priority: 2,
    tags: ['characters', 'art', 'prototype'], source: 'docs/blackwood/README.md',
    summary: 'A new adult civilian wears four fitted outfits across eight presets. The original infected keep their authored skins. The Bloodthirsty can wear a bramble crown or shelf fungus. Playtest with ?wardrobe=field.',
    fields: {
      area: 'Enemy art',
      values: {
        'Studio': '/tools/models/ lets you fit headwear and packs, preview animations, save a recipe and export an animated GLB.',
        'Rotation': 'Trails and camps draw from separate themed pools. Existing looks stay in the mix. Outfit draws use their own seeded sequence.',
        'Runtime': 'Clothes and body share one animated skin. The optional hat and pack share a second mesh. Boss variants are cosmetic. Existing collision and behaviour stay in place.',
      },
      notes: 'Viewer prototype only. The owner prefers the modular infected reference. Keep the regular campaign on its existing skins.',
    },
    links: [['related', 'camp-generator'], ['related', 'camp-military'], ['related', 'boss-bloodthirsty']],
  },
  {
    slug: 'system-blackwood-armory', kind: 'system', title: 'zombieForest · Shared first-person arms', status: 'playable', priority: 2,
    tags: ['weapons', 'art', 'prototype'], source: 'docs/blackwood/README.md',
    summary: 'The normal game has nine slots. Press 4 again to cycle AK, AK-74M, AK47 and M4A1. The viewer offers five alternates. The shared hands have field and fingerless versions.',
    fields: {
      area: 'First-person art',
      values: {
        'Studio': '/tools/models/?prop=double&take=reload plays the first-person animation. Choose a model, switch takes or drag the time slider to pause on a frame.',
        'Art libraries': 'Editable arms, compact, long and scatter scenes live in assets/blackwood. Runtime GLBs live in public/models/blackwood.',
        'Comparison': '?prop=ak74m loads the Cransh rig with all eight clips and its original hands. ?prop=ak47 pairs wburton’s animated art with Exactly’s fitted gloves. Orbit reloads can be paused and rotated. The downloaded M4A1 is a local materials study.',
        'Earlier rigs': '?arsenal=mixed restores five authored rigs within the nine slots. ?arsenal=legacy restores the earlier seven.',
        'Animation': 'The 12 custom models use wrist and knuckle timing sampled from Cransh with their own hand contacts. The Pump glove follows the art. Double Barrel has one- and two-count takes. Garand has a separate 2.48-second take. Related models share gesture patterns with individual staging. Audio comes from existing families.',
      },
      notes: 'Review thumb contact and wrist motion in orbit and during play. The Cransh rig includes arms with a potential noncommercial restriction. See docs/blackwood/arms.md. Character changes remain separate.',
    },
    links: [['related', 'char-fp-arms'], ['related', 'system-blackwood-wardrobe']],
  },
];

export const DECISIONS = [
  ['dec-fps-forest-waves', 'First person, one bounded forest, wave-based survival', 'Earlier sessions (default design calls)', PLAN, 'The default design calls in PLAN.md: first-person view; one large fenced/bounded forest map; wave-based survival. "Change any time."'],
  ['dec-fp-arms-placeholder', 'Keep the (likely non-commercial) FP arms for now', 'Owner', PLAN, 'Owner\'s call: use the bumstrum arms for now, replace them later. Fine while the game is free; must be swapped before any sale.'],
  ['dec-cc-only', 'Only CC0 / CC-BY assets, with source and licence recorded', 'Overnight brief', BRIEF, 'Keeps the game releasable. Non-commercial assets already in use are flagged in the Assets view.'],
  ['dec-reanimator-hold', 'Humanity Reconstructed model on hold', 'Overnight brief', BRIEF, 'Listed CC-BY 4.0, but its names indicate it was extracted from the commercial game MIR4. The Reanimator design is kept; the model is not used.'],
  ['dec-camps-2-3', 'Camps 2 and 3 are the Generator Camp and the Military Camp, forking from Camp 1', 'Orchestrator (from the owner\'s reactions)', BRIEF, 'The owner rated the woodland generator camp "really good" and the mounted-gun camp "kind of fun". Layout: a fork from Camp 1 plus a connecting trail so the other camp stays reachable.'],
  ['dec-deadman-default', 'Deadman is the main zombie look (70 / 30 with Ch10)', 'Earlier session', 'src/enemies/config.js', 'Deadman reads better under moonlight and has half the triangles. (Its licence needs checking — see the Assets view.) Since Lane D added two more skins at the default weight 0.35, deadman is still the most common look but now about 41 % of regular spawns, not 70 %.'],
  ['dec-look-not-locked', 'Owner look values are not locked in yet', 'Owner (via brief)', BRIEF, 'tuning.json holds the dialled-in values; the LOOK and flashlight defaults in code stay untouched until the owner locks a look in.'],
  ['dec-codex-sqlite', 'Codex: SQLite + a JSON export, zero dependencies', 'Codex lane', CODEX, 'node:sqlite (built into Node 24) keeps the app dependency-free like the Creature Lab. The JSON export is rewritten on every change so the content can be reviewed and restored from git.'],
  ['dec-map-410', 'The world grew to 410 m; spawn, trail 1 and camp 1 never move', 'Lane C1', 'docs/CAMP_SITES.md', 'Three camps, four trails and an ~86 m killing field did not fit in 300 m. Trail 1 and camp 1 are still planned in the original 300 m square (LEGACY_SIZE), so they come out bit-identical; any future size should be 300 + k × 13.75 m.', '2026-12-12'],
  ['dec-skins-vs-specials', 'Zombie woman + possessed undead are random skins; the hooded woman and the soldier are special models', 'Lane D', 'docs/CHARACTERS.md', 'The two humanoids retarget cleanly onto the Mixamo set, so they joined the regular skin pool. The hooded woman\'s gown would tear in crawls and deaths and her role is not a walker (apparition); the soldier is an encounter / mini-boss and is non-commercial. Humanity Reconstructed was not processed (MIR4 hold).', '2026-12-12'],
  ['dec-camp-encounters', 'Generator Camp: 5 waves, no boss. Checkpoint Echo: 4 flood waves, no boss', 'Lane C2', 'src/game/config.js', 'Overnight scope was "momentum, not finished games": Blackwood originally followed the camp 1 wave sizes and now has larger waves split between the player and the generator; the military camp has four waves built around the mounted gun (the brief said five). Both have a boss hook left empty (MILITARY.bossHook: null).', '2026-12-12'],
  ['dec-perf-keep-look', 'Performance work must not cost visual quality', 'Owner (via the performance brief)', 'docs/PERF_REVIEW_BRIEF.md', 'The owner wants better FPS without losing visual quality, so fixes are ranked "no visible change" first and trade-offs are listed separately for him to choose.', '2026-12-12'],
  ['dec-terrain-heightfield-ray', 'Bullets hit the terrain as a heightfield, not as triangles', 'Shooting performance work', 'docs/PERF_SHOOTING_BRIEF.md', 'Ray-casting 320k terrain triangles cost ~1.4 ms per bullet. Marching + bisecting the height function gives the same hit points (300 random rays agree) at ~0.1 ms; props are still hit as meshes.', '2026-12-12'],
].map(([slug, title, by, source, rationale, on]) => ({
  slug, kind: 'decision', title, status: 'done', tags: ['decision'], source, summary: rationale.split('. ')[0] + '.',
  fields: { decided_by: by, decided_on: on || '2026-12', rationale },
}));

export const QUESTIONS = [
  ['q-weapon-unlocks', 'How are weapons found or unlocked?', 3, 'All nine campaign slots are available during testing (`weapons.unlock(id)` exists but nothing calls it). Hidden cabins, the radio signal, the locked crate and the golden zombie all assume weapons are found.',
    ['Start with a pistol, find the rest in the world', 'Unlock one per camp secured', 'Keep all owned; the finds are rare variants / attachments', 'A mix: base guns unlocked, rare guns found']],
  ['q-map-structure', 'Which map structure leads: a linear chain from spawn, or the spider with the spawn in the middle?', 3, 'The game now has spawn → Camp 1 → fork (Generator / Military) + a connector between them (built overnight). The spider idea puts the spawn in the centre with 6–8 legs. Both are drawn on the Map page.',
    ['Spider: central spawn, 6–8 legs', 'Chain: Camp 1 is the hub, forks after it', 'Spider, but Camp 1 is the first ring on every leg']],
  ['q-fresh-not-random', 'How do we keep each run fresh without a "No Man\'s Sky random seed"?', 3, 'The owner: "How do we make this not a No Man\'s Sky random seed type event, but in a way that does keep it fresh and random?"',
    ['Hand-built camps and trail pieces, arranged per run from a seed (authored pieces, random order)', 'Fixed map, random modifiers / weather / encounters', 'A few authored maps, picked per run', 'Codex suggestion: authored pieces + seeded arrangement + random modifiers — and the seed is shareable for co-op']],
  ['q-next-camp', 'Which camp after the Generator and Military camps?', 2, 'Candidates and what they need are on the Camps page.', ['Bridge camp (owner: "that one would be cool")', 'Hunting lodge (shares the barricade system with the bridge)', 'Lakeside (zombies from the water)', 'Fire watchtower (owner: "later")']],
  ['q-run-shape', 'What is a run? How many camps, and what ends it?', 2, 'With several camps: does a run visit all of them, a chosen path of N, or go until you die? Is there a final camp / extraction?', ['All camps on the chosen path, then extraction', 'Endless: keep choosing trails until you die', 'Fixed count (e.g. 3 camps) per run']],
  ['q-death-rules', 'What happens when you die across several camps?', 1, 'Camp 1 today: respawn at a checkpoint, restart wave 1 (boss wave restarts only wave 5).', ['Per-camp checkpoint (as now)', 'Run over: back to spawn', 'Co-op: teammates revive you']],
  ['q-modifier-frequency', 'How often do wave modifiers appear, and are they random or set per camp?', 1, '"At the beginning of some waves, display a crucial modifier."', ['Random, ~1 in 3 waves', 'One fixed modifier per camp', 'Escalating: more modifiers on later camps']],
  ['q-upgrade-rules', 'Upgrades: picked or random, and do they last the camp or the run?', 1, '"Temporary upgrades between waves."', ['Pick 1 of 3 between waves, lasts the camp', 'Random drop, lasts until death']],
  ['q-commercial', 'Will the game ever be sold?', 3, 'Decides whether the non-commercial assets must go: the FP arms (5 guns), the soldier mutation (now converted into public/models/characters/, still CC-BY-NC), FN509 — and the deadman zombie\'s "Sketchfab Standard" licence needs checking either way.', ['Free forever: NC assets can stay', 'Maybe: replace NC assets before release', 'Yes: replace now while it is cheap']],
  ['q-reanimator-model', 'Where does a model for The Reanimator come from?', 1, 'The Humanity Reconstructed download is on hold (appears ripped from MIR4).', ['Find a CC-BY alternative on Sketchfab', 'Commission one', 'Kitbash from existing zombie + wings/props']],
  ['q-hooded-rig', 'The hooded horror woman has no arm bones — use it as a non-attacking warper?', 1, 'Fact check from Lane D\'s intake: she DOES have arm bones (no fingers); the brief was wrong. She is prepared as an apparition with idle, stare, glide, a two-handed lunge and her own run, so the question is now only whether she should ever attack.', ['Yes: it warps and screams, never swipes', 'Find a different model for the demon', 'Warps, stares, and lunges once up close (Lane D\'s prepared clips)']],
  ['q-five-way', '"Standard five-way survival" — did you mean five-WAVE survival?', 1, 'Filed as "Abandoned campgrounds — standard five-wave survival", which is what Camp 1 already is.', ['Five-wave', 'Something else (e.g. five directions)']],
  [sketch.question, sketch.author ? `Can you add a photo of the map you and ${sketch.author} drew?` : 'Can you add a photo of the original trail map?', 1,
    sketch.author ? `There is an entry for it ("${sketch.author}' drawn map") with an image button.` : 'Use the image button on the original map entry.', []],
  ['q-reveal-trigger', 'The 30-zombie reveal: a scripted set piece at one spot, or a random weather event?', 2, 'It could be both: random storms, with the reveal guaranteed once per run.', ['Scripted on one trail', 'Random during storms', 'Random, guaranteed once per run']],
  ['q-skins', 'Zombie skins: tied to a type (e.g. hooded = demon) or random across all types?', 1, '"Different skins of zombies to do different things."', ['Each skin is its own type', 'Skins random across types', 'Both: specials have fixed skins, regulars random']],
  ['q-knockdown-tuning', 'Knock-downs: how often, and should headshots ever knock down instead of kill?', 1, 'Lane A\'s defaults are in: a pistol body hit drops a shambler ~21 % of the time (leg ~29 %, shotgun ~46 %), they stay down 1–1.5 s (your number), low-health ones may play dead 2–4 s. This is for tuning after you play it (SETTINGS.knockdown in src/enemies/config.js; G knocks down the nearest zombie).', []],
  ['q-camp-finales', 'Should the Generator Camp and Checkpoint Echo end with a boss or a finale?', 2, 'Both are playable without one (the military camp has an empty boss hook). Camp 1 ends with The Bloodthirsty.', ['Each gets its own boss', 'A finale wave instead of a boss', 'Only the last camp of a run gets a boss']],
  ['q-special-model-first', 'Which prepared special model goes into the game first: the hooded apparition or the soldier who mutates?', 1, 'Both models are game-ready (docs/CHARACTERS.md); neither is used yet. The soldier is non-commercial.', ['The hooded apparition (warps through the forest)', 'The soldier mutation encounter (survivor who turns)', 'Both together']],
].map(([slug, title, priority, context, options]) => ({
  slug, kind: 'question', title, status: 'idea', priority, tags: ['for-owner'], source: 'Codex, collected 2026-12-12', summary: context.split('. ')[0].replace(/`/g, '').replace(/\.?$/, '.'),
  fields: { ask: 'Owner', context, options },
}));
