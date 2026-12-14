// Bolt-action sniper rifle: animated FP arms + scoped rifle (public/models/weapons/sniper.glb, Cransh).
// One shot, then the bolt cycle (baked into the 1.67 s fire clip) locks the trigger. RMB = scope:
// strong zoom, view-model hidden behind a scope overlay, sway. Penetrates up to 2 zombies in a line.
// Asset notes: docs/WEAPONS.md §1b "sniper.glb".
export default {
  id: 'sniper',
  name: 'Bolt Rifle',
  key: 'Digit7',
  kind: 'rigged',
  url: 'models/weapons/sniper.glb',
  hud: { sub: '.338 · BOLT', accent: '#8fb6d9' },

  fireMode: 'bolt',
  boltCycle: 1.15,             // s until the next shot (bolt closed at ~0.98 s in the fire clip)
  damage: 150,
  headshotKills: true,         // a head hit always kills (damage raised to the zombie's remaining health)
  penetration: 2,              // passes through up to 2 zombies (3 hits max)
  penetrationFalloff: 0.75,    // damage x0.75 per zombie passed
  rpm: 60,
  magSize: 5,
  reserveStart: 20,
  reserveMax: 40,
  range: 320,
  falloff: null,
  noiseScale: 1.5,
  autoReloadDelay: 1.2,        // let the bolt cycle finish first

  spread: {
    base: 0.03, move: 0.03, sprint: 0.05, air: 0.05, crouch: 0.8,
    perShot: 0.0, max: 0.06, recovery: 4,
    adsScale: 0.02, adsMove: 0.2, // scoped: pin-point (sway does the work)
  },
  recoil: {
    pitch: 0.05, pitchRand: 0.01, yaw: 0.008, adsScale: 0.1,
    kickBack: 0.06, kickUp: 0.06, kickRoll: 0.04,
  },

  reload: {
    type: 'mag',
    tactical: { clip: 'reload', duration: 3.167, ammoAt: 2.2, events: [[0.75, 'magOut'], [2.2, 'magIn']] },
    empty: { clip: 'reload_full', duration: 4.75, ammoAt: 3.15, events: [[0.7, 'boltBack'], [1.65, 'magOut'], [3.15, 'magIn'], [3.98, 'boltForward']] },
    blendIn: 0.16, blendOut: 0.25,
  },
  // bolt work inside the fire clip (relative to the shot)
  fireEvents: [[0.6, 'boltBack'], [0.92, 'boltForward']],

  rig: {
    eye: [0.02, 0.265, -0.15], // the pack's authored camera (0, 0.2408, -0.0929) moved 2.4 cm up / 5.7 cm back / 2 cm left: the scope crowded the view
    gunBone: 'Body_057', slideBone: 'Bolt_059',
    muzzleAxis: [0, 0.8476, 0.5305], // Body bone is tilted ~38 deg to the barrel; barrel axis from a PCA of the stock/barrel
    ejectLocal: [-1, 0.253, -0.718],
  },

  view: {
    hipNudge: [0, 0, 0],
    // scope eyepiece / objective centres (Body-local), so ADS brings the scope to the eye before the overlay
    sights: { rear: [0, 0.1846, -0.0903], front: [0, 0.3254, 0.022], up: [0, 0.624, -0.782] },
    adsRearSightDist: 0.09,
    adsLevel: 1,
    adsFovOffset: -52,         // 70 -> 18 deg (~4x)
    adsFovShare: 0.2,
    sprintPos: [0.03, -0.04, 0.04],
    sprintRot: [-0.3, 0.35, 0.3],
    drawPos: [0.0, -0.32, 0.05],
    drawRot: [-0.9, 0.1, 0.2],
  },
  scope: {
    overlayAt: 0.8,            // scope-in amount where the overlay is opaque and the view-model hides
    zoomFrom: 0.5,             // FOV zoom starts once the gun is half-way up
    inRate: 9, outRate: 12,
    sway: 0.0032,              // rad, slow figure-8 drift of the aim while scoped (x(1 + 2.5 * move))
    swayMove: 2.5,
    sensitivity: 0.35,         // mouse sensitivity multiplier while scoped (needs player.setLookScale)
    lensVmin: 42,
  },
  feel: { sway: 1.2, bob: 0.5, kick: 0.6, breath: 0 },
  anim: { walkClipStepsPerLoop: 2, walkRateRange: [0.65, 1.6], adsIdleRate: 0.25, adsWalkWeight: 0.25 },

  fx: {
    flashColor: [1.0, 0.6, 0.25], flashIntensity: 12, flashSize: 0.32, flashTime: 0.06,
    lightColor: 0xffa055, lightIntensity: 240, lightDistance: 34, lightTime: 0.09,
    tracerChance: 1, tracerColor: [1.0, 0.8, 0.5], tracerIntensity: 9, tracerWidth: 0.016, tracerLength: 16, tracerSpeed: 700,
    casing: true, casingDelay: 0.66, casingColor: 0xc9a04a, casingSize: [0.0068, 0.069],
    smoke: 3,
    impactSparkColor: [1.0, 0.7, 0.35],
  },

  sounds: {
    shot: ['sn_shot_1', 'sn_shot_2', 'sn_shot_3', 'sn_shot_4'], shotRate: [0.98, 1.02], shotVolume: 1.35,
    tail: null,
    dry: 'p9_dry', dryRate: 0.8,
    boltBack: 'sn_bolt_open', boltForward: 'sn_bolt_close',
    magOut: 'sn_mag_out', magIn: 'sn_mag_in',
  },
};
