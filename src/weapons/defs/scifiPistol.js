// SECOND WEAPON: "Arc pistol" — sci-fi gun-only view-model (public/models/weapons/scifi_pistol.glb),
// fully code-animated from its separate parts. Heavy energy round: slow, hard-hitting, cyan bolt.
// Asset notes (node names, slide/mag axes): docs/WEAPONS.md §3.
export default {
  id: 'arc',
  name: 'Arc Pistol',
  key: 'Digit2',
  kind: 'parts',
  url: 'models/weapons/scifi_pistol.glb',

  damage: 72,                  // 2 body shots or 1 headshot on anything
  rpm: 140,
  magSize: 8,
  reserveStart: 32,
  reserveMax: 64,
  range: 140,
  falloff: { start: 60, end: 140, min: 0.75 },
  semiAuto: true,

  spread: {
    base: 0.002, move: 0.012, sprint: 0.04, air: 0.03, crouch: 0.7,
    perShot: 0.02, max: 0.05, recovery: 4.5,
  },
  recoil: {
    pitch: 0.034, pitchRand: 0.006, yaw: 0.008,
    kickBack: 0.06, kickUp: 0.11, kickRoll: 0.05,
  },

  reload: {
    tactical: { duration: 1.5, ammoAt: 1.02, events: [[0.28, 'magOut'], [1.02, 'magIn']] },
    empty:    { duration: 1.85, ammoAt: 1.02, events: [[0.28, 'magOut'], [1.02, 'magIn'], [1.42, 'slide']] },
  },

  view: {
    // Grip (model origin) in camera space; model barrel points -Z already.
    hipPosition: [0.14, -0.15, -0.42],
    hipRotation: [0.03, 0.16, -0.05],  // pitch, yaw (toward centre), roll
    scale: 1.0,
    adsRearSightDist: 0.33,    // distance of the holo-sight glass from the eye in ADS
    adsSightLift: 0.0,
    adsFovOffset: -16,
    sprintPos: [0.02, -0.025, 0.03],
    sprintRot: [-0.3, 0.32, 0.32],
    drawPos: [0.0, -0.24, 0.05],
    drawRot: [-0.9, 0.1, 0.2],
  },
  feel: { sway: 1.15, bob: 1, kick: 1, breath: 1 },
  parts: {
    slideTravel: 0.02,         // +Z (rearward), max ~0.025 before the port overruns
    magDropDir: [0, -0.915, 0.404],
    triggerPull: -0.3,
  },

  fx: {
    flashColor: [0.25, 0.85, 1.0], flashCore: [1.0, 0.55, 0.2], flashIntensity: 12, flashSize: 0.15, flashTime: 0.07,
    lightColor: 0x52d6ff, lightIntensity: 150, lightDistance: 26, lightTime: 0.11,
    tracerChance: 1, tracerColor: [0.3, 0.9, 1.0], tracerIntensity: 14, tracerWidth: 0.03, tracerLength: 10, tracerSpeed: 220,
    casing: false,
    smoke: 0,
    impactSparkColor: [0.35, 0.85, 1.0],
    glow: { base: 1.6, fire: 3.5, empty: 0.25, decay: 6 }, // emissiveIntensity of the gun's lights
  },

  sounds: {
    // arc_shot_N: .45/12 ga body + charged sub thump + energy snap/zap/crackle + long airy forest tail
    shot: ['arc_shot_1', 'arc_shot_2', 'arc_shot_3', 'arc_shot_4', 'arc_shot_5'], shotRate: [0.97, 1.03], shotVolume: 1,
    zap: false,                // the energy layer is baked into the shot files now
    tail: null,
    dry: 'arc_dry',            // heavier click + dying-energy fizzle
    magOut: 'reload_mag_out', magIn: 'reload_mag_in', slide: 'reload_slide',
    reloadRate: 0.9,
  },
};
