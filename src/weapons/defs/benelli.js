// Benelli M4: animated FP arms (sleeve + glove) + semi-auto 12 ga (public/models/weapons/benelli_m4.glb, Cransh).
// 8 pellets per shell, 7+1 tube, shell-by-shell reload that firing interrupts, bolt locks back on the
// last shell (fire_last "last round check" clip) and the full reload ends with the bolt release.
// Asset notes: docs/WEAPONS.md §1b "benelli_m4.glb".
const SHELL_IN = [0.70, 1.52, 2.36, 3.18, 4.02, 4.86, 5.68]; // reload_full: shell pushed into the tube

export default {
  id: 'shotgun',
  name: 'Benelli M4',
  key: 'Digit6',
  kind: 'rigged',
  url: 'models/weapons/benelli_m4.glb',
  hud: { sub: '12 GA · SEMI', accent: '#d8664a', pips: 'shell' },

  fireMode: 'semi',
  damage: 14,                  // per pellet
  pellets: 8,
  pelletSpread: 0.042,         // rad half-angle of the pellet cone (on top of the normal spread)
  pelletAdsTighten: 0.25,      // ADS narrows the cone by 25%
  rpm: 240,
  magSize: 8,                  // 7 in the tube + 1 chambered
  reserveStart: 24,
  reserveMax: 56,
  range: 60,
  falloff: { start: 15, end: 40, min: 0.25 },
  noiseScale: 1.2,             // louder: alerts zombies further away
  autoReloadDelay: 0.5,

  spread: {
    base: 0.006, move: 0.012, sprint: 0.04, air: 0.03, crouch: 0.8,
    perShot: 0.012, max: 0.03, recovery: 5, adsScale: 0.5,
  },
  recoil: {
    pitch: 0.042, pitchRand: 0.01, yaw: 0.012, adsScale: 0.3,
    kickBack: 0.07, kickUp: 0.085, kickRoll: 0.05,
  },

  reload: {
    type: 'shell',
    // one shell per loop; the two authored variants alternate at random. rate: playback speed.
    one: [
      { clip: 'reload_one', duration: 1.65, insertAt: 0.70, events: [[0.70, 'shellIn']] },
      { clip: 'reload_one_alt', duration: 1.867, insertAt: 0.89, events: [[0.89, 'shellIn']] },
    ],
    oneRate: 1.3,
    // empty gun (bolt locked back): loads up to 7 shells, then releases the bolt (chambers one).
    // Firing / running out of reserve jumps (crossfade) to the bolt release at closeFrom.
    full: {
      clip: 'reload_full', duration: 7.067, inserts: SHELL_IN, closeFrom: 5.95, holdReleaseAt: 6.12,
      events: [...SHELL_IN.map((t) => [t, 'shellIn']), [6.17, 'boltForward']],
    },
    blendIn: 0.15, blendOut: 0.25,
  },

  rig: {
    eye: [0.09, 0.975, -0.08], // no camera in the pack: derived (gun lower-right, rib below the eye, left sleeve seam out of view)
    gunBone: 'Main_054', slideBone: 'Slider_055',
    muzzleAxis: [0, 1, 0],     // Main-local: +Y = muzzle, -Z = up, -X = right (0.322 m per local unit)
    ejectLocal: [-1, -0.25, -0.75],
    hold: { bone: 'Slider_055', clip: 'reload_full', t: 0.05 }, // bolt locked back on an empty gun
    fireLast: true,            // last shell: play fire_last (bolt stays back + last-round check)
    fireLastEvents: [[0.09, 'boltLock']],
    runStepsPerLoop: 2, runRateRange: [0.75, 1.3],
  },

  view: {
    hipNudge: [0, 0, 0],
    sights: { rear: [0, -0.51, -0.103], front: [0, 1.39, -0.1192], up: [0, 0, -1] }, // ghost-ring aperture centre / front blade tip
    adsRearSightDist: 0.15,
    adsLevel: 1,
    adsSightLift: 0.0,
    adsFovOffset: -10,
    sprintWithRunClip: 0.1,
    sprintPos: [0.02, -0.03, 0.03],
    sprintRot: [-0.25, 0.3, 0.25],
    drawPos: [0.0, -0.32, 0.05],
    drawRot: [-0.9, 0.1, 0.2],
  },
  feel: { sway: 1.15, bob: 0.5, kick: 0.7, breath: 0 },
  anim: { walkClipStepsPerLoop: 2, walkRateRange: [0.65, 1.6], adsIdleRate: 0.3, adsWalkWeight: 0.3 },

  fx: {
    flashColor: [1.0, 0.58, 0.22], flashIntensity: 12, flashSize: 0.3, flashTime: 0.06,
    lightColor: 0xff9a50, lightIntensity: 220, lightDistance: 30, lightTime: 0.085,
    tracerChance: 0, tracerColor: [1.0, 0.72, 0.35], tracerIntensity: 5, tracerWidth: 0.01, tracerLength: 5, tracerSpeed: 300,
    casing: true, casingColor: 0x9b2a20, casingSize: [0.0105, 0.068],
    smoke: 3,
    impactSparkColor: [1.0, 0.7, 0.35],
  },

  sounds: {
    shot: ['sg_shot_1', 'sg_shot_2', 'sg_shot_3', 'sg_shot_4'], shotRate: [0.97, 1.03], shotVolume: 1.8,
    tail: null,                // tail baked into the shot files
    dry: 'p9_dry', dryRate: 0.78,
    shellIn: ['sg_shell_1', 'sg_shell_2', 'sg_shell_3'],
    boltForward: 'sg_bolt_fwd', boltLock: 'sg_bolt_lock',
  },
};
