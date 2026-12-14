// FN 502 Tactical (.22 LR): animated FP arms + pistol (public/models/weapons/fn502.glb, Cransh).
// Fast semi-auto, very low recoil. The pack has no idle clip: the first frame of walk is held instead.
// Asset notes: docs/WEAPONS.md §1b "fn502.glb".
export default {
  id: 'fn502',
  name: 'FN 502',
  key: 'Digit3',
  kind: 'rigged',
  url: 'models/weapons/fn502.glb',
  hud: { sub: '.22 LR · SEMI', accent: '#d9dfe3' },

  fireMode: 'semi',
  damage: 22,
  rpm: 600,                    // semi-auto cap (as fast as you click)
  magSize: 15,
  reserveStart: 75,
  reserveMax: 180,
  range: 100,
  falloff: { start: 30, end: 90, min: 0.6 },
  noiseScale: 0.7,             // a .22 is quieter

  spread: {
    base: 0.004, move: 0.014, sprint: 0.04, air: 0.03, crouch: 0.7,
    perShot: 0.006, max: 0.035, recovery: 9,
  },
  recoil: {
    pitch: 0.0065, pitchRand: 0.002, yaw: 0.003,
    kickBack: 0.016, kickUp: 0.02, kickRoll: 0.015,
  },

  reload: {
    type: 'mag',
    tactical: { clip: 'reload', duration: 1.983, ammoAt: 1.3, events: [[0.23, 'magOut'], [1.3, 'magIn']] },
    empty: { clip: 'reload_full', duration: 2.983, ammoAt: 1.3, events: [[0.23, 'magOut'], [1.3, 'magIn'], [1.85, 'slideBack'], [2.03, 'slide']] },
    blendIn: 0.14, blendOut: 0.22,
  },

  rig: {
    eye: [0, 0.1691, -0.1258], // the pack's authored camera
    gunBone: 'Main_057', slideBone: 'Slide_058',
    muzzleAxis: [0, -1, 0],    // Main-local: -Y = muzzle, +Z = up, -X = right
    ejectLocal: [-1, 0.25, 0.75],
    idleFrom: { clip: 'walk', t: 0 }, // no idle clip in the pack
    runStepsPerLoop: 2, runRateRange: [0.75, 1.3],
  },

  view: {
    hipNudge: [0.0, 0.0, 0.0],
    // rear sight ear tops / front post tip, measured on the SLIDE's skinned vertices in Main-local space
    sights: { rear: [0, 0.165, 0.0576], front: [0, -0.026, 0.0549], up: [0, 0, 1] },
    adsRearSightDist: 0.3,
    adsLevel: 0.7,
    adsSightLift: 0,
    adsFovOffset: -10,
    sprintWithRunClip: 0.1,
    sprintPos: [0.025, -0.02, 0.03],
    sprintRot: [-0.26, 0.3, 0.3],
    drawPos: [0.0, -0.26, 0.05],
    drawRot: [-0.95, 0.1, 0.2],
  },
  feel: { sway: 1, bob: 0.6, kick: 0.6, breath: 0.6 }, // breath: the held still frame has no idle motion
  anim: { walkClipStepsPerLoop: 2, walkRateRange: [0.6, 1.7], adsIdleRate: 0.35, adsWalkWeight: 0.35 },

  fx: {
    flashColor: [1.0, 0.68, 0.3], flashIntensity: 6, flashSize: 0.08, flashTime: 0.03,
    lightColor: 0xffb070, lightIntensity: 60, lightDistance: 14, lightTime: 0.04,
    tracerChance: 0.12, tracerColor: [1.0, 0.78, 0.45], tracerIntensity: 4, tracerWidth: 0.008, tracerLength: 5, tracerSpeed: 300,
    casing: true, casingColor: 0xcfa45a, casingSize: [0.0029, 0.015],
    smoke: 0,
    impactSparkColor: [1.0, 0.7, 0.35],
  },

  sounds: {
    shot: ['fn_shot_1', 'fn_shot_2', 'fn_shot_3', 'fn_shot_4'], shotRate: [0.97, 1.04], shotVolume: 2.8, maxShotVoices: 5, // short .22 pops: the bus compressor/soft-clip densifies them
    tail: null,
    dry: 'p9_dry', dryRate: 1.1,
    magOut: 'fn_mag_out', magIn: 'fn_mag_in', slideBack: 'fn_slide_back', slide: 'fn_slide',
  },
};
