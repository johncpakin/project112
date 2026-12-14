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
    // type weights vs the spawn spot's trail position p in [0,1]: mostly shamblers, a lurking crawler or two, runners late
    mix(p) {
      return {
        shambler: 1,
        crawler: p > 0.08 ? 0.16 : 0,
        runner: p > 0.66 ? 0.22 : 0,
      };
    },
    // pre-seeded first encounter so the first contact comes ~25-35 m down the trail
    preseed: { count: 3, s: [27, 36], lateral: [3, 9], types: ['shambler', 'shambler', 'crawler'] },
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
      crawler: [15, 21, 11],   // ~1.1 m/s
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
      name: 'The Bloodthirsty',// boss bar title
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

  // ---- death / respawn ----
  respawn: {
    campDeath: 'checkpoint',   // 'checkpoint' = respawn just outside the camp and restart wave 1; 'spawn' = start over
    bossDeath: 'wave5',        // dying during the boss wave (with campDeath 'checkpoint'): 'wave5' = restart only the
                               // boss wave (its regulars + a fresh boss); 'wave1' = waves restart from 1 like any camp death
    checkpointBack: 25,        // checkpoint = this far back from the trail end (arc length)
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
