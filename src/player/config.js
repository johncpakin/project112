// Player tunables. All units metres / seconds / radians unless noted.
// Everything gameplay-feel related lives here so it can be tuned in one place.

export const PLAYER = {
  // ---- body ----
  radius: 0.35,
  eyeHeight: 1.7,
  crouchEyeHeight: 1.0,
  eyeHeightRate: 12,          // 1/s, exponential smoothing of stand <-> crouch
  boundsMargin: 1.0,          // keep this far inside world.size/2

  // ---- ground movement ----
  walkSpeed: 4.2,
  sprintSpeed: 7.0,
  crouchSpeed: 2.1,
  slide: { duration: 0.78, speed: 8, drag: 6.7, minSpeed: 5.6, cost: 12, eye: 0.81 },
  stepHeight: 0.65,           // auto-step over trail rocks and logs
  mantleReach: 0.36,          // extra height within reach at the top of a jump
  backpedalFactor: 0.95,       // multiplier when moving backwards
  groundAccel: 40,            // m/s^2 toward target velocity while pressing keys
  groundFriction: 32,         // m/s^2 deceleration with no input

  // ---- air ----
  gravity: 20,
  jumpSpeed: 6.0,             // ~0.9 m jump
  airAccel: 7,                // m/s^2 air control
  coyoteTime: 0.1,
  jumpBuffer: 0.12,
  terminalVelocity: 40,

  // ---- slopes ----
  slopeSampleDist: 0.5,
  slopeSlowStart: 0.3,        // uphill gradient (rise/run) where slowdown begins (~17 deg)
  slopeSlowFactor: 0.9,       // speed lost per unit of gradient above start
  slopeMinFactor: 0.35,
  groundSnap: 0.25,           // base distance we stick to the ground going downhill

  // ---- stamina (0..maxStamina) ----
  maxStamina: 100,
  staminaDrain: 18,           // per second while sprinting (~5.5 s full bar)
  staminaRegen: 22,           // per second
  staminaRegenDelay: 0.9,     // s after last use
  staminaJumpCost: 8,
  staminaExhaustedUntil: 30,  // after hitting 0, can't sprint until regained this much

  // ---- adrenaline (burst when hit: free sprint + small speed boost) ----
  adrenaline: {
    duration: 5,              // s of unlimited sprint after a hit
    cooldown: 20,             // s between bursts, counted from the trigger
    sprintSpeedMult: 1.05,    // sprint speed multiplier while active (+5 %)
    minDamage: 0.01,          // any hit that removes more HP than this triggers it
  },

  // ---- look ----
  mouseSensitivity: 0.0022,   // rad per pixel
  pitchLimit: 1.53,           // ~88 deg
  maxMouseDelta: 250,         // px per event; drops browser pointer-lock spikes

  // ---- camera feel ----
  sprintFovKick: 7,           // degrees added at full sprint
  fovRate: 6,
  strideWalk: 1.5,            // metres per footfall
  strideSprint: 2.1,
  strideCrouch: 0.95,
  bobVertical: 0.04,          // walk amplitude; scales with speed
  bobLateral: 0.025,
  bobSprintScale: 1.6,
  bobCrouchScale: 0.6,
  bobRollAmount: 0.006,
  strafeRoll: 0.03,           // rad at full strafe speed
  rollRate: 8,
  viewYSmoothing: 18,         // 1/s; camera eases over terrain bumps instead of snapping
  landDipPerSpeed: 0.33,      // spring velocity impulse per m/s of impact (~8 cm dip on a normal jump)
  landDipMax: 6,
  landDipPitch: 0.35,         // rad of pitch per metre of dip (head nods on landing)
  minLandSpeed: 2.0,          // impacts slower than this emit no dip / land event
  dipStiffness: 140,
  dipDamping: 16,

  // ---- recoil (for weapons) ----
  recoilRecovery: 9,          // 1/s exponential recovery of recoil offset

  // ---- health ----
  maxHealth: 100,
  regenDelay: 4.0,            // s without damage before regen starts
  regenRate: 6,               // hp/s
  flinchPitch: 1.1,           // spring velocity impulses (peak ~0.04 x this, rad)
  flinchYaw: 0.8,
  flinchRoll: 0.6,
  flinchStiffness: 160,
  flinchDamping: 14,
  deathOverlayDelay: 1.6,     // s before the "You died" overlay
  deathEyeHeight: 0.3,
  deathRoll: 1.1,
  deathDuration: 1.1,

  // ---- flashlight ----
  flashlight: {
    color: 0xffeedd,
    intensity: 30,            // candela-ish; tune with the world's tone mapping
    distance: 35,
    angle: 0.42,              // half-angle (~24 deg)
    penumbra: 0.55,
    decay: 1.5,
    shadowMapSize: 1024,
    shadowBias: -0.0004,
    shadowNormalBias: 0.03,
    offset: [0.22, -0.18, 0.05], // camera-local mount point (right, down)
    lagRate: 14,              // 1/s; lower = more lag behind camera rotation
    swayAmount: 0.012,        // rad of extra sway from movement bob
  },
};
