// AK-74M: animated FP arms + rifle (public/models/weapons/ak74m.glb, Cransh). Full-auto.
// Asset notes (eye point, bones, markers, clip events): docs/WEAPONS.md §1b "ak74m.glb".
export default {
  id: 'ak',
  name: 'AK-74M',
  key: 'Digit5',
  kind: 'rigged',
  url: 'models/weapons/ak74m.glb',
  hud: { sub: '5.45 · AUTO', accent: '#c9a36a' },

  // ---- ballistics ----
  fireMode: 'auto',
  damage: 30,                  // body; head/limb multipliers are applied by the zombie
  rpm: 600,
  magSize: 30,
  reserveStart: 120,
  reserveMax: 270,
  range: 160,
  falloff: { start: 50, end: 160, min: 0.7 },

  // ---- spread (radians, half-angle) ----
  spread: {
    base: 0.007, move: 0.02, sprint: 0.05, air: 0.04, crouch: 0.75,
    perShot: 0.0055, max: 0.05, recovery: 6,
    adsScale: 0.22,            // ADS multiplier on spread (default config.ads.spreadScale)
  },

  // ---- recoil ----
  recoil: {
    pitch: 0.0115, pitchRand: 0.004, yaw: 0.0035,
    climb: 0.085, climbMax: 8, // vertical kick grows 8.5% per consecutive shot (up to x1.68); the player's recoil spring recovers it
    drift: 0.0055,             // slow left/right wander during a burst
    adsScale: 0.35,
    kickBack: 0.022, kickUp: 0.018, kickRoll: 0.02,
  },

  // ---- reloads (clip time; measured from the Pmag/Rif bones) ----
  reload: {
    type: 'mag',
    // two tactical variants, picked at random
    tactical: [
      { clip: 'reload', duration: 2.648, ammoAt: 1.87, events: [[1.12, 'magOut'], [1.87, 'magIn']] },
      { clip: 'reload_alt', duration: 2.815, ammoAt: 2.23, events: [[0.95, 'magOut'], [2.23, 'magIn']] },
    ],
    empty: { clip: 'reload_full', duration: 3.498, ammoAt: 1.87, events: [[1.12, 'magOut'], [1.87, 'magIn'], [2.47, 'boltBack'], [2.58, 'boltForward']] },
    blendIn: 0.16, blendOut: 0.25,
  },

  // ---- rig ----
  rig: {
    eye: [0, 0.2367, -0.0792], // the pack's authored camera (Head_Cam is 8 cm closer and looks cramped)
    gunBone: 'PBody_058', slideBone: 'Rif_059',
    muzzleAxis: [0, 1, 0],     // PBody-local: +Y = muzzle, -Z = up, -X = right
    ejectLocal: [-1, -0.25, -0.75],
    runStepsPerLoop: 2, runRateRange: [0.75, 1.3],
  },

  // ---- view-model placement / feel ----
  view: {
    hipNudge: [0.018, -0.012, 0.0], // a touch right / down from the authored framing
    sights: { rear: [0, 0.06, -0.0705], front: [0, 0.59, -0.0705], up: [0, 0, -1] }, // rear notch / front post tops (PBody-local)
    adsRearSightDist: 0.24,
    adsLevel: 1,
    adsSightLift: 0,
    adsFovOffset: -15,
    sprintWithRunClip: 0.1,    // the run clip carries the sprint pose; keep a little of the procedural lowering
    sprintPos: [0.02, -0.03, 0.03],
    sprintRot: [-0.25, 0.3, 0.25],
    drawPos: [0.0, -0.3, 0.05],
    drawRot: [-0.9, 0.1, 0.2],
  },
  feel: { sway: 1.1, bob: 0.45, kick: 0.55, breath: 0 },
  anim: {
    walkClipStepsPerLoop: 2,
    walkRateRange: [0.65, 1.6],
    adsIdleRate: 0.3,
    adsWalkWeight: 0.3,
  },

  // ---- effects ----
  fx: {
    flashColor: [1.0, 0.6, 0.24], flashIntensity: 10, flashSize: 0.2, flashTime: 0.045,
    lightColor: 0xffa055, lightIntensity: 150, lightDistance: 26, lightTime: 0.06,
    tracerChance: 0.35, tracerColor: [1.0, 0.72, 0.35], tracerIntensity: 7, tracerWidth: 0.014, tracerLength: 9, tracerSpeed: 420,
    casing: true, casingColor: 0x8c7a4c, casingSize: [0.0052, 0.039], // lacquered steel 5.45x39
    smoke: 1,
    impactSparkColor: [1.0, 0.7, 0.35],
  },

  // ---- audio ---- (public/audio/weapons/, built by tools/audio_build_weapons.mjs)
  // ak_shot_N: short dry shot (crack + body); ak_tail_N: outdoor slap-back echoes + rolling decay, played
  // at most every `tailEvery` s so a burst stays clean.
  sounds: {
    shot: ['ak_shot_1', 'ak_shot_2', 'ak_shot_3', 'ak_shot_4'], shotRate: [0.97, 1.03], shotVolume: 1.75, maxShotVoices: 4,
    tail: ['ak_tail_1', 'ak_tail_2'], tailVolume: 0.75, tailEvery: 0.3, maxTailVoices: 3,
    dry: 'p9_dry', dryRate: 0.82,
    magOut: 'ak_mag_out', magIn: 'ak_mag_in', boltBack: 'ak_bolt_back', boltForward: 'ak_bolt_fwd',
  },
};
