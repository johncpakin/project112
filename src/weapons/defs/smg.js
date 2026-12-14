// SMG: animated FP arms + compact 9 mm SMG (public/models/weapons/smg.glb, Cransh "SMG FPS Animations").
// Full-auto, light recoil, wide hip spread that tightens a lot in ADS. Has draw / run / inspect clips.
// Asset notes: docs/WEAPONS.md §1b "smg.glb".
export default {
  id: 'smg',
  name: 'SMG',
  key: 'Digit4',
  kind: 'rigged',
  url: 'models/weapons/smg.glb',
  hud: { sub: '9MM · FULL-AUTO', accent: '#9fc26a' },

  fireMode: 'auto',
  damage: 20,
  rpm: 860,                    // 14.3 rounds/s
  magSize: 30,                 // long double-stack stick (the model's mag holds ~30-32)
  reserveStart: 150,
  reserveMax: 300,
  range: 100,
  falloff: { start: 20, end: 70, min: 0.6 },

  spread: {
    base: 0.013, move: 0.02, sprint: 0.05, air: 0.04, crouch: 0.75,
    perShot: 0.0035, max: 0.05, recovery: 8,
    adsScale: 0.18, adsMove: 0.4,
  },
  recoil: {
    pitch: 0.0055, pitchRand: 0.003, yaw: 0.0045,
    climb: 0.05, climbMax: 10, drift: 0.004, adsScale: 0.35,
    kickBack: 0.012, kickUp: 0.01, kickRoll: 0.016,
  },

  reload: {
    type: 'mag',
    // the authored clips are long (3.9 / 4.4 s): played 1.3x faster
    tactical: { clip: 'reload', duration: 3.948, rate: 1.3, ammoAt: 2.69, events: [[0.72, 'magOut'], [2.69, 'magIn']] },
    empty: { clip: 'reload_full', duration: 4.398, rate: 1.3, ammoAt: 2.69, events: [[0.72, 'magOut'], [2.69, 'magIn'], [3.28, 'boltBack'], [3.55, 'boltForward']] },
    blendIn: 0.16, blendOut: 0.25,
  },

  rig: {
    eye: [0, 0.2367, 0.0011],  // the pack's authored camera
    gunBone: 'PBody_058', slideBone: 'Rif_059',
    muzzleAxis: [0, 0, 1],     // PBody-local: +Z = muzzle, +Y = up, -X = right (same as the pistol)
    runStepsPerLoop: 2, runRateRange: [0.75, 1.3],
    inspectEvents: [[4.47, 'boltBack'], [6.03, 'boltForward']],
  },

  view: {
    hipNudge: [0.0, 0.0, 0.0],
    sights: { rear: [0, 0.1977, -0.1], front: [0, 0.1959, 0.139] }, // rear notch wall tops / front post tip (PBody-local vertex maxima)
    adsRearSightDist: 0.2,
    adsLevel: 1,
    adsSightLift: 0,
    adsFovOffset: -12,
    sprintWithRunClip: 0.1,
    sprintPos: [0.02, -0.03, 0.03],
    sprintRot: [-0.25, 0.3, 0.25],
    drawPos: [0.0, -0.28, 0.05],
    drawRot: [-0.9, 0.1, 0.2],
  },
  feel: { sway: 1, bob: 0.45, kick: 0.5, breath: 0 },
  anim: { walkClipStepsPerLoop: 2, walkRateRange: [0.65, 1.6], adsIdleRate: 0.3, adsWalkWeight: 0.3 },

  fx: {
    flashColor: [1.0, 0.64, 0.28], flashIntensity: 8, flashSize: 0.14, flashTime: 0.035,
    lightColor: 0xffa860, lightIntensity: 110, lightDistance: 20, lightTime: 0.045,
    tracerChance: 0.22, tracerColor: [1.0, 0.75, 0.4], tracerIntensity: 6, tracerWidth: 0.011, tracerLength: 7, tracerSpeed: 360,
    casing: true, casingColor: 0xc9a04a, casingSize: [0.0046, 0.019],
    smoke: 0,
    impactSparkColor: [1.0, 0.7, 0.35],
  },

  sounds: {
    shot: ['smg_shot_1', 'smg_shot_2', 'smg_shot_3', 'smg_shot_4'], shotRate: [0.97, 1.04], shotVolume: 2.3, maxShotVoices: 4,
    tail: ['smg_tail_1', 'smg_tail_2'], tailVolume: 1, tailEvery: 0.28, maxTailVoices: 3,
    dry: 'p9_dry', dryRate: 0.95,
    magOut: 'smg_mag_out', magIn: 'smg_mag_in', boltBack: 'smg_bolt_back', boltForward: 'smg_bolt_fwd',
  },
};
