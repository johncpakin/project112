// PRIMARY: animated FP arms + Springfield XD (public/models/weapons/fps_pistol.glb).
// Asset notes (bones, clip timings, markers): docs/WEAPONS.md §1.
export default {
  id: 'pistol',
  name: 'XD Pistol',
  key: 'Digit1',
  kind: 'rigged',
  url: 'models/weapons/fps_pistol.glb',

  // ---- ballistics ----
  damage: 34,                  // body; head/limb multipliers are applied by the zombie (enemies/config.js)
  rpm: 400,                    // semi-auto cap
  magSize: 15,
  reserveStart: 60,
  reserveMax: 150,
  range: 120,
  falloff: { start: 40, end: 120, min: 0.6 }, // damage multiplier lerps to `min` over [start,end] m
  semiAuto: true,

  // ---- spread (radians, half-angle) ----
  spread: {
    base: 0.004, move: 0.016, sprint: 0.04, air: 0.03, crouch: 0.7,
    perShot: 0.011, max: 0.05, recovery: 7, // bloom decays at this rate (1/s)
  },

  // ---- recoil ----
  recoil: {
    pitch: 0.016, pitchRand: 0.004, yaw: 0.005,  // camera kick via player.addRecoil
    kickBack: 0.035, kickUp: 0.045, kickRoll: 0.03, // procedural view-model kick (on top of the fire clip)
  },

  // ---- reloads (times match the baked clips) ----
  reload: {
    tactical: { clip: 'reload_easy', duration: 1.317, ammoAt: 1.1, events: [[0.29, 'magOut'], [1.1, 'magIn']] },
    empty:    { clip: 'reload_full', duration: 1.65,  ammoAt: 1.1, events: [[0.29, 'magOut'], [1.1, 'magIn'], [1.33, 'slide']],
      blendIn: 0.06,           // the clip starts slide-open: cut in fast so the held-open slide doesn't flicker
      holdReleaseAt: 1.2 },    // stop forcing the slide open (the clip's slide release follows at 1.33)
    blendIn: 0.14, blendOut: 0.22,
  },

  // ---- view-model placement / feel ----
  view: {
    // Documented camera alignment: rig.rotation.y = PI, rig.position = (0, -0.2158, 0); `hipNudge` is added.
    hipNudge: [0.012, -0.012, 0.0],
    // ADS: rear sight is put on the view axis at this distance (m) from the eye; the gun is levelled.
    adsRearSightDist: 0.31,
    adsLevel: 0.6,             // fraction of the hip cant removed in ADS (1 = perfectly upright; more shows the left arm)
    adsSightLift: 0,           // m: sight line offset along the gun up axis (0 = front post tip exactly on the aim point)
    adsFovOffset: -12,         // degrees, passed to player.setFovOffset
    sprintPos: [0.025, -0.02, 0.03],
    sprintRot: [-0.26, 0.3, 0.3],    // pitch (down), yaw (inward), roll — rotated about the grip
    drawPos: [0.0, -0.26, 0.05],
    drawRot: [-0.95, 0.1, 0.2],
  },
  feel: { sway: 1, bob: 0.4, kick: 0.6, breath: 0 }, // multipliers on SETTINGS (rig already has idle/walk clips)
  anim: {
    walkClipStepsPerLoop: 2,   // walk clip (0.65 s) covers two footfalls
    walkRateRange: [0.6, 1.7],
    adsIdleRate: 0.35,         // idle clip slows in ADS (less wobble)
    adsWalkWeight: 0.35,       // walk clip weight multiplier in ADS
    slideHold: 0.048,          // m, slide locked back on empty (PBody -Z)
    slideHoldAt: 0.035,        // s into the fire clip when the hold engages
  },

  // ---- effects ----
  fx: {
    flashColor: [1.0, 0.62, 0.26], flashIntensity: 9, flashSize: 0.15, flashTime: 0.05,
    lightColor: 0xffa860, lightIntensity: 120, lightDistance: 22, lightTime: 0.07,
    tracerChance: 0.3, tracerColor: [1.0, 0.75, 0.4], tracerIntensity: 6, tracerWidth: 0.012, tracerLength: 7, tracerSpeed: 320,
    casing: true, casingColor: 0xc9a04a, casingSize: [0.0046, 0.019],
    smoke: 1,
    impactSparkColor: [1.0, 0.7, 0.35],
  },

  // ---- audio ---- (files in public/audio/weapons/, built by tools/audio_build_weapons.mjs)
  // Each p9_shot_N is a complete layered shot (crack + sub/body + slide action + forest tail);
  // the audio module round-robins them (never the same variant twice in a row).
  sounds: {
    // Owner-supplied shot (assets/raw/audio/owner/Single Pistol Shot.wav, trimmed + normalised).
    // The generated set is still on disk: ['p9_shot_1', … 'p9_shot_5'].
    shot: ['p9_owner_shot'], shotRate: [0.96, 1.04], shotVolume: 1,
    tail: null,                // tail is baked into the shot files
    dry: 'p9_dry',
    magOut: 'reload_mag_out', magIn: 'reload_mag_in', slide: 'reload_slide',
  },
};
