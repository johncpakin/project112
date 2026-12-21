// Game-flow tunables (objective, trail spawns, camp waves, waypoint, respawn rules).
// Units: metres / seconds. The live copy is game.settings (mutating it at runtime works).

export const GAME = {
  pauseWhenUnlocked: true,     // freeze the flow while the pointer is unlocked (matches zombies.settings)
  debugKeys: true,             // P teleport near the camp, O skip to the next wave, B jump to the boss

  // ---- phase 'trail': ambient zombies seeded ahead along the trail ----
  trail: {
    budget: [5, 9],            // live trail zombies at progress 0 -> 1 (ramps linearly)
    spawnInterval: [3.2, 1.8], // s between spawns at progress 0 -> 1 (randomised ±30 %)
    ahead: [35, 75],           // spawn this far ahead of the player's trail progress (arc length)
    lateral: [4, 18],          // and this far off the centreline (in the trees)
    minPlayerDist: 25,         // never closer than this to the player
    sightDist: 55,             // never inside the view frustum closer than this (fog hides beyond)
    campClearance: 6,          // keep spawns this far outside camp.radius
    cullBehind: 70,            // despawn trail zombies this far (straight-line) behind, if not visible
    cullProgressLag: 20,       // ... and at least this far behind in trail progress
    walkerChance: [0.25, 0.4], // share that are already shambling down the trail toward the player
    walkerStep: 12,            // m down the trail per walk leg (re-targeted every walkerRetarget s)
    walkerRetarget: 9,
    // type weights vs the spawn spot's trail position p in [0,1]: mostly shamblers, runners late. Crawlers only rise in camps.
    mix(p) {
      return {
        shambler: 1,
        runner: p > 0.66 ? 0.22 : 0,
      };
    },
    // pre-seeded first encounter so the first contact comes ~25-35 m down the trail
    preseed: { count: 3, s: [27, 36], lateral: [3, 9], types: ['shambler', 'shambler', 'shambler'] },
    endMargin: 6,              // no ambient spawns this close (arc length) to the trail end
  },

  // ---- phase 'camp': five waves from the tree line around the camp ----
  camp: {
    maxWaves: 5,
    firstDelay: 6,             // s from entering the camp to wave 1 (callout plays meanwhile)
    breather: 12,              // s between waves (countdown in the objective line)
    ringMin: 35, ringMax: 55,  // spawn ring around the camp centre (fallback for types not listed below)
    // Per-type spawn distance from the camp centre: [min, max, closest allowed to the player].
    // Slow types start close and fast types far, so each takes roughly 10-20 s to reach you.
    ringByType: {
      crawler: [5, 12.5, 5],   // ~1.1 m/s, out of the ground between the tents
      shambler: [24, 32, 15],  // ~1.4 m/s
      runner: [42, 58, 20],    // ~4.2 m/s
    },
    sectors: 3,                // spawn directions per wave
    maxAlive: 14,              // live cap during the waves (incl. leftover trail zombies)
    leftoverRadius: 90,        // trail zombies within this of the camp join the fight; others despawn
    strayDist: 45,             // "Return to the camp" beyond this from the centre during the waves
    waves: [
      { count: { shambler: 6, crawler: 1 },             interval: [1.5, 2.1] },
      { count: { shambler: 8, crawler: 2, runner: 1 },  interval: [1.3, 1.8] },
      { count: { shambler: 9, crawler: 2, runner: 3 },  interval: [1.1, 1.5], hpScale: 1.05 },
      { count: { shambler: 10, crawler: 3, runner: 5 }, interval: [0.9, 1.3], hpScale: 1.1, speedScale: 1.05 },
      // final wave: a lighter regular push (was 12/4/8, hp 1.2, speed 1.1) — the boss is the fight
      { count: { shambler: 8, crawler: 2, runner: 4 },  interval: [1.0, 1.5], hpScale: 1.15, speedScale: 1.05 },
    ],
    // ---- the boss (combat tunables: src/enemies/config.js SETTINGS.boss / TYPES.boss) ----
    boss: {
      wave: 5,                 // which wave brings it (0 / null = no boss)
      triggerKillFrac: 0.4,    // boss comes once this share of the wave's regulars is dead ...
      triggerTime: 25,         // ... or this many seconds into the wave, whichever first
      incomingDelay: 4.5,      // s between the distant roar / callout and it stepping out of the tree line
      ringMin: 30, ringMax: 37,// spawn distance from the camp centre (tree line, inside the fog)
      side: 'opposite',        // 'opposite' the trail entrance (nearest open gap between the tents) | 'random'
      sideJitter: 0.12,        // rad
      restockAmmo: true,       // camp ammo boxes restock once when it appears
      clearedDelay: 5.5,       // s after its death before "Camp secured" (lets the slowed death play out)
      debugRing: [22, 26],     // B key / ?skip=boss: spawn this close (it still roars at the tree line)
    },
    ammoPerBreak: 0,           // reserve rounds given at each wave break (0 = off; the camp ammo boxes restock instead)
    ammoOnClear: 48,           // and when the camp is secured
  },

  // ---- the boss on the last wave of the other six camps (stats: src/enemies/bossKinds.js) ----
  bossWave: {
    triggerKillFrac: 0.4,      // arrives once this share of the wave is dead ...
    triggerTime: 22,           // ... or this many seconds in
    incomingDelay: 3,          // s from the distant roar to its arrival
    clearedDelay: 4.5,         // s after the wave ends before "Camp secured"
  },

  // ---- death / respawn ----
  respawn: {
    lives: 3,                  // shared by the whole run, including trail deaths
    bossDeath: 'wave5',        // dying during the boss wave: 'wave5' = restart only the
                               // boss wave (its regulars + a fresh boss); 'wave1' = waves restart from 1 like any camp death
  },

  // ---- waypoint ----
  waypoint: {
    distance: 'trail',         // 'trail' = remaining walk along the trail; 'direct' = straight line to the camp
    height: 3,                 // marker sits this far above the camp centre
    offTrail: 12,              // beyond this from the centreline: guide back to the trail
    backOnTrail: 8,            // hysteresis: back to the camp marker below this
    trailLead: 10,             // "Back to the trail" points this far ahead of the closest trail point
    color: '#d9cfb8',
    strayColor: '#d7a35c',
  },

  skipCampOffset: 15,          // P key / ?skip=camp: teleport this far back from the trail end
  bossSkipSpot: 4,             // B key / ?skip=boss: start this far from the camp centre (on the trail side)
};

// =====================================================================================================
// Campaign (Lane C2): spawn -> camp 1 -> CHOOSE A PATH (generator | military) -> the other camp -> watchtower.
// Graph from world.camps / world.trails (or the dev fallback, ./devWorld.js). Camp encounters: ./camps/*.js.
// =====================================================================================================
export const CAMPAIGN = {
  nextDelay: 4.5,              // s after "Camp secured" before the next objective (path choice / next trail)
  commitDist: 25,              // m along a trail before the player counts as committed to it (path choice)
  commitLateral: 7,            // ... and within this of its centreline
  commitMargin: 3,             // ... and this much closer to it than to any other offered trail (shared stems)
  chooseHeight: 4,             // marker height above the camp centre while choosing
  campSafeBack: 4,             // respawn spot inside a cleared camp: this far from its centre toward the exit trail
  titleCardMs: 4200,
  strayDist: 48,               // camps 2/3: "Return to the camp" beyond this from the centre (camp 1: GAME.camp.strayDist)
  ammoOnClear: 48,             // camps 2/3: reserve rounds when secured
  // Waypoint colour / glyph per destination camp, and the trail spawner profile per ROUTE KIND (overrides on
  // GAME.trail — see trailSpawner.js). At a fork the LONGER trail gets 'quiet' and the shorter one 'nasty'
  // (the owner's branching-trail idea: one longer + safer, one shorter + more zombies); camp-to-camp trails
  // get 'connector'. forkRule: 'length' | { campId: 'quiet' | 'nasty', ... } to pin them instead.
  forkRule: 'length',
  routes: {
    watchtower: { color: '#ffb96e', glyph: '▲' },
    generator: { color: '#f0c25a', glyph: '\u26A1' },
    military: { color: '#e0745a', glyph: '\u271A' },
  },
  profiles: {
    quiet: {
      flavor: 'The long way round · quieter',
      trail: {
        budget: [3, 6], spawnInterval: [4.2, 2.8], ahead: [35, 80], lateral: [5, 18], walkerChance: [0.15, 0.3],
        mix(p) { return { shambler: 1, runner: p > 0.8 ? 0.1 : 0 }; },
        preseed: { count: 2, s: [30, 42], lateral: [4, 10], types: ['shambler', 'shambler'] },
      },
    },
    nasty: {
      flavor: 'The short way · crawling with them',
      trail: {
        budget: [7, 12], spawnInterval: [2.2, 1.2], ahead: [30, 65], lateral: [4, 15], walkerChance: [0.35, 0.55],
        mix(p) { return { shambler: 1, runner: 0.3 + 0.35 * p }; },
        preseed: { count: 4, s: [26, 38], lateral: [3, 9], types: ['runner', 'shambler', 'shambler', 'runner'] },
      },
    },
    connector: {
      flavor: '',
      trail: {
        budget: [5, 9], spawnInterval: [3.0, 1.8], walkerChance: [0.25, 0.4],
        mix(p) { return { shambler: 1, runner: p > 0.4 ? 0.25 : 0.08 }; },
        preseed: { count: 2, s: [30, 40], lateral: [4, 10], types: ['shambler', 'shambler'] },
      },
    },
  },
};

// ---- Generator Camp ("woodland camp: generator powers lights but randomly shuts off") ----
export const GENERATOR = {
  name: 'Blackwood Generator Camp',
  startOff: true,              // the camp is dark until the player starts the generator
  holdStart: 3.0,              // s holding E to start it
  holdRestart: 2.75,           // s holding E to restart after a failure
  useRange: 2.6,               // m from the generator
  trickle: { interval: [5, 8], max: 4, types: { shambler: 1, crawler: 0.35 } }, // while starting it (before wave 1)
  firstDelay: 4, breather: 12,
  ringMin: 8, ringMax: 15,   // keep every rise inside the 19 m clearing
  minPlayerDistance: 5, sectors: 5, maxAlive: 16,
  integrity: 100, hitCost: 10, // restored on restart or between waves
  bossStun: 3.5,               // s The Blackout kneels when the lights come back on
  // More bodies, same arrival cadence. Half of each wave attacks the generator.
  waves: [
    { count: { shambler: 8, crawler: 2 },             interval: [1.5, 2.1] },
    { count: { shambler: 10, crawler: 2, runner: 2 }, interval: [1.3, 1.8] },
    { count: { shambler: 12, crawler: 3, runner: 3 }, interval: [1.1, 1.5], hpScale: 1.05 },
    { count: { shambler: 13, crawler: 3, runner: 4 }, interval: [1.0, 1.4], hpScale: 1.1, speedScale: 1.05 },
    { count: { shambler: 10, crawler: 2, runner: 4 }, interval: [0.9, 1.3], hpScale: 1.1, speedScale: 1.08 }, // + the boss
  ],
  // failures: never in the first `quietStart` s of a wave; per-wave count [min, max] (index = wave - 1)
  failures: {
    perWave: [[0, 0], [1, 1], [1, 2], [1, 2], [2, 2]],
    quietStart: 12,            // s into a wave before a failure may happen
    minGap: 14,                // s between a restart and the next failure
    window: [12, 45],          // failure times are drawn in this window of the wave (s), then sorted
    telegraph: 2.0,            // s of sputter / flicker before the lights die
    duringBreather: false,     // allow failures between waves
  },
  // in the dark: closer, faster, a few extra, from the side the flashlight isn't pointing
  dark: {
    extra: [2, 3],             // extra zombies per blackout (spawned by the game, part of the wave's clear)
    extraInterval: [1.2, 2.2],
    awayFromLight: 1.9,        // rad: extras spawn at least this far (bearing) from where the player is looking
    speedScale: 1.5, damageScale: 1.5, // applies to every attacker until power returns
    types: { shambler: 1, runner: 0.6, crawler: 0.3 },
  },
  fuel: { enabled: false, cans: 3, startCans: 0, pickupRange: 2.2 }, // optional jerry-can twist (restart costs one)
  ammoBoxes: 2,
  deterministic: false,        // true: failure schedule from a seeded RNG (tests)
  seed: 4242,
};

// ---- Military Camp ("abandoned military camp, mounted guns, limited ammunition… a ton of zombies flood in") ----
export const MILITARY = {
  name: 'Checkpoint Echo',
  maxAlive: 36,                // raised live cap for the flood (measured headless, see docs report)
  firstDelay: 9,               // s from arrival to wave 1 (time to get on the gun)
  breather: 14,
  // The cleared fan is 50° either side of centre. Start closer to its axis
  // so even the outer lanes have room to go around field obstacles.
  field: { near: 36, far: 54, halfAngle: 32, minPlayer: 8 },
  // Three floods, then a thinner one around the boss. One flat
  // party bonus for any squad size. Keep the live cap to bound skinning cost.
  partyScale: 1.5,
  waves: [
    { count: { runner: 52 },  interval: [0.12, 0.18], hpScale: 0.55, speedScale: 1.2 },
    { count: { runner: 76 },  interval: [0.10, 0.15], hpScale: 0.55, speedScale: 1.25 },
    { count: { runner: 92 },  interval: [0.08, 0.13], hpScale: 0.6, speedScale: 1.3 },
    { count: { runner: 64 },  interval: [0.14, 0.24], hpScale: 0.6, speedScale: 1.3 }, // + the boss
  ],
  beltCrates: 3,               // belts in the crates (one each); the gun starts with one loaded
  ammoBoxes: 1,                // one normal ammo box for the personal weapons
};

// Fire Watchtower. Integrity recovers between waves if the structure survives.
export const WATCHTOWER = {
  buildTime: 4, climbTime: 10, stairTime: 14,
  firstDelay: 4, breather: 9, maxAlive: 14,
  hitCost: 4, bossHitCost: 9, bossHitsPerLeg: 3, repair: 35, fieldRepair: 30, repairTime: 1.8,
  waves: [
    { count: { shambler: 6, runner: 1, crawler: 1 }, interval: [1.6, 2.1] },
    { count: { shambler: 7, runner: 3, crawler: 2 }, interval: [1.2, 1.7] },
    { count: { shambler: 8, runner: 6, crawler: 2 }, interval: [0.95, 1.4] },
    { count: { shambler: 6, runner: 5, crawler: 2 }, interval: [0.95, 1.4] }, // + the boss
  ],
};
