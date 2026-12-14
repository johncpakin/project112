// Zombie tunables. Units: metres, seconds, radians, hit points.
// Everything gameplay-feel related for enemies lives here so it can be tuned in one place.
// The live object is exposed as zombies.settings (mutating it at runtime works for most values).

/** Characters (GLBs) — see docs/ANIMATIONS.md. `weight` = spawn probability share. */
export const CHARACTERS = {
  deadman: {
    file: 'models/zombie_deadman.glb',
    manifestKey: 'deadman',
    weight: 0.7,
    idleVariants: ['idle', 'original'], // `original` = deadman's own twitchy idle
    eyeGlow: true,                       // has separate eye meshes -> emissive eyes
  },
  ch10: {
    file: 'models/zombie.glb',
    manifestKey: 'ch10',
    weight: 0.3,
    idleVariants: ['idle'],
    eyeGlow: false,
  },
  /**
   * The final-wave boss. `lazy`: never loaded at boot and never picked for regular spawns; loaded in
   * the background after startup (and re-checked when the boss wave begins). If the GLB is missing,
   * static (no skin) or lacks the required clips, a tinted, scaled-up copy of `fallback.from` is used.
   */
  boss: {
    file: 'models/zombie_boss.glb',
    manifestKey: 'boss',
    weight: 0,
    lazy: true,
    idleVariants: ['idle'],
    eyeGlow: true,
    requiredClips: ['walk', 'attack'],            // + 'death' or 'dying' (checked separately)
    fallback: {
      from: 'deadman',
      tint: [0.58, 0.34, 0.31],                   // multiplies the base colour (darker, redder)
      emissive: 0x140202,                         // faint blood-red self-light so the silhouette reads in the dark
      roughness: 0.78,
    },
  },
};

/**
 * Natural ground speeds (m/s at timeScale 1, character scale 1). Overridden at load time by
 * public/models/zombie.anims.json per character; these are fallbacks.
 */
export const CLIP_DEFAULTS = {
  walk: { speed: 0.33 },
  run: { speed: 3.0 },
  crawl: { speed: 0.42 },
  crawl_run: { speed: 2.19 },
  attack: { hitTime: 1.067 },
  neck_bite: { hitTime: 2.4 },
  bite_2: { hitTime: 0.95 },   // crawler bite (kneeling lunge) — estimate, tune by eye
};

/**
 * Enemy archetypes.
 *  speed            chase ground speed range [min,max] m/s (one value picked per zombie)
 *  moveClip         locomotion clip while chasing; timeScale = speed / clip natural speed
 *  burstClip/Speed  optional faster clip used when within burstRange of the player (crawlers lunge)
 *  attacks          [{ clip, weight, damageScale, timeScale, minDist? }]
 */
export const TYPES = {
  shambler: {
    hp: 100,
    damage: 15,
    speed: [1.2, 1.6],
    moveClip: 'walk',
    wanderSpeed: 0.55,
    turnRate: 3.0,
    radius: 0.33,
    attackRange: 1.3,
    attackCooldown: [0.3, 1.4],
    attacks: [
      { clip: 'attack', weight: 0.8, damageScale: 1, timeScale: 1.15 },
      { clip: 'neck_bite', weight: 0.2, damageScale: 1.4, timeScale: 1.25, maxDist: 1.05 },
    ],
    screamChance: 0.45,
    proxyLow: false,
  },
  runner: {
    hp: 60,
    damage: 10,
    speed: [4.0, 4.5],
    moveClip: 'run',
    wanderSpeed: 0.6,
    turnRate: 5.0,
    radius: 0.33,
    attackRange: 1.35,
    attackCooldown: [0.15, 0.8],
    attacks: [
      { clip: 'attack', weight: 0.85, damageScale: 1, timeScale: 1.45 },
      { clip: 'neck_bite', weight: 0.15, damageScale: 1.5, timeScale: 1.4, maxDist: 1.05 },
    ],
    screamChance: 0.7,
  },
  crawler: {
    hp: 50,
    damage: 12,
    speed: [0.95, 1.25],
    moveClip: 'crawl',
    burstClip: 'crawl_run',
    burstSpeed: 2.3,
    burstRange: 7,
    wanderSpeed: 0.45,
    turnRate: 2.4,
    radius: 0.33,
    attackRange: 1.45,
    attackCooldown: [0.4, 1.5],
    attacks: [
      { clip: 'bite_2', weight: 1, damageScale: 1, timeScale: 1.2 },
    ],
    screamChance: 0,
    crawler: true,
  },
  /** Final-wave boss. Spawned only via zombies.spawnBoss() (see SETTINGS.boss for its behaviour). */
  boss: {
    hp: 3500,                  // ~60-90 s of accurate pistol fire (34/shot, 15-round mags); rebalance here
    damage: 35,                // heavy swipe (SETTINGS.boss.swipe.damage overrides if set)
    speed: [2.0, 2.0],         // phase-1 walk; later phases: SETTINGS.boss.phases[n].walkSpeed
    moveClip: 'walk',
    wanderSpeed: 1.2,
    turnRate: 1.7,
    radius: 0.9,               // absolute (not multiplied by the model scale)
    attackRange: 2.5,
    attackCooldown: [1.6, 2.4],
    attacks: [{ clip: 'attack', weight: 1, damageScale: 1, timeScale: 0.85 }],
    screamChance: 0,
    boss: true,
  },
};

export const SETTINGS = {
  maxAlive: 24,               // live (non-corpse) zombies cap
  maxCorpses: 14,             // oldest corpses sink early beyond this

  // ---- damage model ----
  headshotMultiplier: 3,
  limbMultiplier: 0.75,
  legCrippleFraction: 0.35,   // leg damage >= this * maxHealth may drop a walker to crawling
  legCrippleChance: 0.65,
  staggerTime: 0.35,          // s of slowdown after any hit
  staggerSlow: 0.25,          // speed multiplier while staggered
  interruptDamage: 25,        // a single hit this big cancels an attack wind-up (before the hit frame)
  flinchAngle: 0.32,          // rad peak torso bend on hit (procedural additive flinch)

  // ---- perception ----
  aggroRadius: 35,
  sprintAggroScale: 1.45,     // radius multiplier while the player sprints
  crouchAggroScale: 0.6,
  gunshotRadius: 70,          // suggested radius for alert(position, radius) on gunfire
  perceptionInterval: 0.25,   // s between perception checks per unaware zombie
  maxConcurrentScreams: 2,

  // ---- attack ----
  attackStaggerGap: 0.45,     // s: min gap between two zombies STARTING an attack (keeps swings out of sync)
  attackStaggerDelay: [0.2, 0.7], // s: how long a zombie waits when it had to hold off
  attackRateJitter: [0.88, 1.2],  // random play-rate multiplier per swing
  attackHitRange: 1.65,       // centre-to-centre distance at the hit frame for damage to land
  attackHitArc: 1.15,         // rad half-angle in front of the zombie
  attackHitHeight: 1.6,       // max |dy| between feet

  // ---- steering ----
  avoidLookAhead: 2.2,        // m beyond which colliders are ignored
  avoidMargin: 0.25,          // extra clearance around colliders
  separationRadius: 1.1,      // zombies push apart inside this distance
  separationWeight: 1.6,
  boundsMargin: 1.5,
  stuckCheckInterval: 1.2,

  // ---- spawning ----
  spawnMinDist: 48,           // beyond fog visibility
  spawnMaxDist: 62,
  ringMinPlayerDist: 20,      // spawnAround(): never closer than this to the player
  spawnScale: [0.94, 1.07],   // random per-zombie size
  riseTime: 1.4,              // s for rise-from-ground spawns (opts.rise)

  // ---- death / corpses ----
  corpseTime: [8, 10],        // s a corpse lies before sinking
  sinkTime: 3,
  sinkDepth: 1.4,

  // ---- perf ----
  frustumPad: 1.4,            // bounding sphere radius (m) used for the manual frustum test
  alwaysVisibleDist: 6,       // closer than this stays rendered even off-screen (shadows)
  mixerFullRateDist: 40,      // beyond: animation updated every 2nd frame
  mixerFarDist: 70,           // beyond: every 3rd frame (also used off-screen)
  shadowDist: 45,             // zombies beyond this don't cast shadows
  animRateMatch: 1,           // 1 = play-rate exactly matches ground speed (no foot slide)

  // ---- look ----
  eyeColor: 0xff5a1e,
  eyeIntensity: 3.0,

  // ---- game loop ----
  pauseWhenUnlocked: true,    // freeze zombies while the pointer is unlocked (overlay shown)
  resetOnRespawn: true,       // despawn everything on player respawn; restart waves if running
  debugKeys: true,            // Z spawn ahead, X damage nearest (40), N start waves, Shift+N stop (B = boss: src/game)

  // ---- boss (TYPES.boss holds hp / base speed / radius) ----
  boss: {
    height: 2.9,               // standing height in m; scale = height / authored (manifest idle) height: real GLB 2.6 m -> 1.12x, deadman fallback 1.8 m -> 1.6x
    mass: 10,                  // separation: regular zombies get shoved aside, the boss barely moves
    headshotMultiplier: 1.5,   // limbs use the global limbMultiplier
    maxHitFraction: 0.1,       // one hit never takes more than this share of max hp (one-shot weapons)
    flinchDamage: 70,          // a single hit this big makes it visibly flinch + slows it briefly
    flinchSlowTime: 0.3,
    catchUpDist: 16,           // beyond this it lumbers 30 % faster
    catchUpMult: 1.3,
    introTime: 2.6,            // s of roaring at the tree line after spawning, before it walks in
    // stuck safety: closes < minProgress m on the player per `window` s while chasing -> squeeze the collision radius
    unstick: { window: 1.5, minProgress: 0.6, radii: [0.45, 0.2], time: 3 },
    gloatTime: 4,              // player dead: roars once, then idles
    staggerClip: 'bite_2',     // kneel (falls back to idle if missing)
    thresholds: [0.66, 0.33],  // health fractions -> phase 2, phase 3 (enrage)
    // hit proxies of the real GLB (manifest radii x these; claws = capsules past the hands). Tuned by
    // ray-sampling the posed mesh: ~90 % of rays that hit the mesh hit a proxy (regular zombies: ~91 %).
    // The deadman fallback keeps the regular proportions scaled up.
    hitbox: { torsoMul: 1.25, limbMul: 1.65, clawExt: 0.9, clawRadius: 0.065 },
    // per phase (index 0 = phase 1)
    phases: [
      { walkSpeed: 2.0, swipeCooldown: [1.7, 2.5], swipeRate: 0.85, chargeCooldown: null },
      { walkSpeed: 2.15, swipeCooldown: [1.4, 2.1], swipeRate: 0.9, chargeCooldown: [9, 13], firstCharge: [2.5, 4] },
      { walkSpeed: 2.6, swipeCooldown: [0.9, 1.4], swipeRate: 1.0, chargeCooldown: [5.5, 8], firstCharge: [1.5, 2.5] },
    ],
    eyes: {                    // per phase: emissive colour / intensity (bloom picks it up)
      color: [0xff3a14, 0xff2a0c, 0xff0a00],
      intensity: [5, 7, 13],
      // real GLB has no eye meshes -> two glow sprites on the head bone (head-radius units from the
      // head-sphere centre, toward the face)
      forward: 0.68, up: 0.45, spread: 0.3, spriteSize: 0.1,
    },
    look: {                    // real GLB only (its texture is dark and was authored unlit)
      baseColor: 1.15,         // multiplies the base colour
      emissiveLift: 0.13,      // texture as emissive map x this -> silhouette reads in moonlight / fog
      emissiveColor: 0xffe6d8,
      enrageEmissive: 0xff2a10,// phase 3: the self-light shifts to this (blood-red glow) ...
      enrageLift: 0.3,         // ... at this strength
    },
    swipe: {
      startRange: 2.5,         // starts a swipe within this (centre to centre)
      reach: 2.75,             // player within this at the hit frame takes damage
      arc: 1.0,                // rad half-angle in front
      damage: 35,
      recover: 0.9,            // s standing open after a swipe (opening)
      knock: { speed: 8.5, time: 0.32, up: 2.2 }, // player velocity override (m/s, s) + hop
    },
    charge: {
      minDist: 6, maxDist: 24, // only charges when the player is in this band
      windupTime: 1.25,        // roar telegraph (scream clip from windupAt, at windupRate)
      windupAt: 0.35, windupRate: 1.35,
      aimTurnRate: 2.6,        // rad/s while winding up (locks on)
      speed: 7.5,
      accelTime: 0.25,
      maxTime: 2.5,
      homing: 0.3,             // rad/s steering during the run (nearly straight: side-step it)
      overshoot: 3.5,          // run ends this far past where the player stood
      hitPad: 0.35,            // contact distance beyond the two radii
      damage: 30,
      knock: { speed: 11, time: 0.38, up: 3.0 },
      crashProgress: 0.55,     // < this share of the intended step made it past a collider -> crash
      crashStagger: 1.5,       // s kneeling after hitting a tree / tent (reward for kiting)
      hitRecover: 0.8,
      endRecover: 1.0,
    },
    threshold: {
      stagger: 2.2,            // s kneeling when crossing 66 % / 33 % (opening), then the slam
    },
    slam: {
      hitTime: 1.2,            // s into the roar (the scream is strongest 1.0-2.0 s)
      radius: 5,
      damage: 15,
      knock: { speed: 6, time: 0.22, up: 1.6 },
      addsTime: 1.4,
      adds: [3, 4],            // runners called from the tree line
      addsRing: [26, 36],      // m around the anchor (camp) / boss
      shake: 1,
    },
    death: {
      rate: 0.75,              // death clip play-rate (slowed)
      corpseTime: 40,          // s before it sinks
      collapseDelay: 1.6,      // s after its death the rest of the wave collapses (director)
    },
    shake: { roar: 0.5, charge: 0.35, crash: 0.6, slam: 1.0 },
  },

  // ---- wave director ----
  waves: {
    firstDelay: 3,            // s after startWaves() before wave 1
    breather: 10,             // s between waves
    baseCount: 6,             // zombies in wave 1
    perWave: 4,               // + per wave
    maxCount: 80,
    spawnInterval: [1.6, 0.45], // s between spawns: wave 1 -> late waves
    hpPerWave: 0.05,          // +5% hp per wave after the first
    speedPerWave: 0.025,      // +2.5% speed per wave, capped
    speedCap: 1.25,
    /** Spawn weights per wave number. */
    mix(wave) {
      return {
        shambler: 1,
        crawler: wave >= 2 ? 0.22 : 0,
        runner: wave >= 3 ? Math.min(0.14 * (wave - 2), 0.6) : 0,
      };
    },
  },
};
