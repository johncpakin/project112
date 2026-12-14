// Weapon-system tunables shared by every gun. Per-gun numbers (damage, rate, mag, ADS distance,
// sway multipliers, flash colour...) live in ./defs/*.js. Units: metres, seconds, radians.
// The live object is exposed as weapons.settings — mutating it at runtime works.

export const SETTINGS = {
  // ---- input ----
  fireBuffer: 0.16,            // s: a click this early before the gun is ready still fires (>= 60/rpm => no lost clicks)
  autoReloadOnEmpty: true,     // clicking an empty gun (dry-fire) starts a reload if reserve > 0
  autoReloadDelay: 0.35,       // s after the last round before the auto-reload starts (null = never)
  sprintBlocksFire: true,      // true: can't fire / ADS while sprinting (gun is lowered)

  // ---- hitscan ----
  noiseRadius: null,           // gunshot alert radius; null = zombies.settings.gunshotRadius ?? 70

  // ---- view-model rendering ----
  // The view-model is drawn in the main scene but its depth is squashed into the front
  // `depthSlice` of the depth range with its own near/far, so it never clips into trees and is
  // never clipped by camera.near (0.05). Its FOV is fixed (vmFov) so sprint FOV kick / ADS zoom
  // don't make the gun swim.
  vm: {
    near: 0.004,
    far: 4,
    depthSlice: 0.02,          // fraction of NDC depth used by the view-model (front)
    fov: null,                 // vertical FOV for the view-model; null = camera.fov at creation
    adsFovShare: 0.35,         // fraction of the ADS zoom that also magnifies the view-model
    receiveShadow: true,       // moon/flashlight shadows of trees fall on the arms (it never casts)
    fill: [0.035, 0.038, 0.045],          // flat fill light on the view-model (albedo x this, linear HDR)
    fillFlashlight: [0.11, 0.1, 0.085],   // extra fill while the flashlight is on (spill / bounce)
  },

  // ---- procedural motion (multiplied by each def's feel.* factors) ----
  sway: {
    lookLag: 0.045,            // rad of rotation lag per rad/s of look speed
    lookLagMax: 0.09,
    posLag: 0.012,             // m of positional lag per rad/s of look speed
    posLagMax: 0.025,
    stiffness: 120, damping: 15,
    idleBreath: 0.0025,        // m, slow breathing drift (parts guns; the rig has an idle clip)
    strafeRoll: 0.06,          // rad at walk speed
    moveDrop: 0.008,           // m the gun sags while moving
  },
  bob: {
    strideWalk: 1.5, strideSprint: 2.1,   // metres per footfall (matches player config)
    x: 0.010, y: 0.008, roll: 0.012,      // amplitude at walk speed
    sprintScale: 1.8,
    stepKick: 0.05,            // m/s velocity impulse into the vertical spring per footstep (x bob amplitude)
  },
  jump: { kick: -0.3, landPerSpeed: -0.05, landMax: -0.55, stiffness: 90, damping: 11 }, // m/s impulses
  kickSpring: { stiffness: 260, damping: 20 },
  ads: {
    inRate: 12, outRate: 10,   // 1/s exponential blend speeds
    swayScale: 0.0,            // remaining look-sway / bob / strafe tilt / jump dip in ADS (0 = the sights stay on the aim point;
                               // recoil kick still moves them and its springs return them exactly to centre)
    spreadScale: 0.3,
    moveSpreadScale: 0.5,
    breathScale: 0.0,          // remaining breathing drift (gun-only models) in ADS
    stillPose: true,           // rigged guns: blend to the idle frame the ADS solve uses, so clip motion can't drift the sights
    kickScale: 0.55,
    sprintCancel: true,
  },
  sprint: { inRate: 8, outRate: 10 },
  draw: { raise: 0.42, lower: 0.22 }, // s
  crosshair: { minGap: 3, maxGap: 70, rate: 18 },

  // ---- effects ----
  fx: {
    particles: 384,            // pooled points (normal blend)
    sparks: 192,               // pooled points (additive)
    decals: 64,
    casings: 18,
    tracers: 6,
    casingLife: 3.2,
    casingTink: false,          // synthesized casing "tink" on first ground bounce
    decalSize: [0.07, 0.11],
    lightForward: 1.6,         // m ahead of the muzzle for the flash PointLight (closer = hotter arms)
  },

  // ---- audio ----
  // Files are loudness-matched offline (tools/audio_build_weapons.mjs): shots peak at -1 dBFS,
  // foley sits ~8-10 LU under the shots, so these gains are mostly 1.
  audio: {
    master: 0.8, shot: 0.9, reload: 0.9, dry: 0.9, tink: 0.12,
    // weapons bus: compressor (glue/limiter, has automatic make-up) -> trim -> soft clipper -> master
    bus: { threshold: -10, knee: 8, ratio: 4, attack: 0.002, release: 0.18, trimDb: 0 },
    // per-voice: overlap cap (oldest fades out), +-dB gain jitter, +-pan jitter, foley duck under shots
    runtime: { maxVoices: 8, gainJitterDb: 1, panJitter: 0.06, duckDb: -5, duckTime: 0.16 },
  },
};
