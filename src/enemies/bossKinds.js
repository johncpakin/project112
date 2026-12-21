// The seven end-of-camp bosses. Each entry overrides SETTINGS.boss (./config.js), so anything left out
// keeps the original boss's behaviour. The camp encounters pick a kind and supply where it appears,
// what it attacks besides the players (`siegeOf`) and how its reinforcements arrive (`summon`).
//
//   body        'glb' (zombie_boss.glb) or a regular character key, scaled up to `height` metres
//   look        tint (x base colour), glow (self-light colour) and glowLift (its strength)
//   smallArms   share of body damage that gets through the plates before phase 2 (headshots and the
//               mounted gun always do full damage)
//   staggerTaken   damage multiplier while it kneels
//   dive        sinks into the ground and erupts under a player. A ring marks the spot.
//   howl        calls a pack. Enough damage during the howl cancels it.
//   windupBreak enough damage while it winds up on a structure cancels the swing
//   siegeCharge charges at barricades as well as players
//   shroud      modifiers while an encounter keeps it shrouded (the generator's blackout)
export const BOSS_KINDS = {
  bloodthirsty: { name: 'The Bloodthirsty', hint: 'Kill the monster', hp: 3500 },

  blackout: {
    name: 'The Blackout', hint: 'The dark shields it · Keep the power on', hp: 3000,
    body: 'possessed', height: 2.6, radius: 0.75,
    look: { tint: [0.36, 0.56, 1], glow: 0x2a62ff, glowLift: 0.5, enrageEmissive: 0x5a9dff, enrageLift: 0.6 },
    eyes: { color: [0x4aa8ff, 0x3a90ff, 0x9ad4ff], intensity: [6, 8, 13] },
    shroud: { speed: 1.25, taken: 0.4, note: 'Shielded by the dark' },
    phases: [
      { walkSpeed: 2.1, swipeCooldown: [1.7, 2.5], swipeRate: 0.9, chargeCooldown: null },
      { walkSpeed: 2.3, swipeCooldown: [1.4, 2.1], swipeRate: 0.95, chargeCooldown: null },
      { walkSpeed: 2.7, swipeCooldown: [1.0, 1.5], swipeRate: 1.05, chargeCooldown: [8, 11], firstCharge: [3, 5] },
    ],
  },

  ironhide: {
    name: 'Ironhide', hint: 'Break its plates with the mounted gun', hp: 6500,
    height: 3.3, radius: 1,
    look: { tint: [0.62, 0.72, 0.82], metalness: 0.65, roughness: 0.42 },
    eyes: { color: [0xffb03a, 0xff7a1c, 0xff2a00] },
    smallArms: 0.35,
    maxHitFraction: 0.05,
    catchUpMult: 1.5,
    charge: { minDist: 7, maxDist: 42, windupTime: 1.6, speed: 9, maxTime: 4.2, homing: 0.22, crashStagger: 2 },
    phases: [
      { walkSpeed: 2.2, swipeCooldown: [1.9, 2.7], swipeRate: 0.8, chargeCooldown: [10, 14], firstCharge: [7, 9] },
      { walkSpeed: 2.3, swipeCooldown: [1.6, 2.3], swipeRate: 0.85, chargeCooldown: [9, 12], firstCharge: [3, 5] },
      { walkSpeed: 2.7, swipeCooldown: [1.1, 1.6], swipeRate: 0.95, chargeCooldown: [6, 9], firstCharge: [2, 3] },
    ],
  },

  drowned: {
    name: 'The Drowned', hint: 'When it sinks, keep moving', hp: 2900,
    body: 'girl', height: 2.7, radius: 0.7,
    look: { tint: [0.44, 0.72, 0.66], glow: 0x3aa898, glowLift: 0.2, roughness: 0.3, enrageEmissive: 0x2ad0b4, enrageLift: 0.4 },
    eyes: { color: [0x7affd8, 0x5cf0d0, 0xd0fff0], intensity: [5, 7, 11] },
    dive: { every: [[10, 13], [8, 11], [5.5, 8]], sink: 1, under: 1.3, warn: 1.15, rise: 0.55, open: 1.5,
      radius: 3, damage: 28, knock: { speed: 7, time: 0.28, up: 2.6 } },
    phases: [
      { walkSpeed: 2.3, swipeCooldown: [1.5, 2.3], swipeRate: 0.95, chargeCooldown: null },
      { walkSpeed: 2.5, swipeCooldown: [1.3, 1.9], swipeRate: 1, chargeCooldown: null },
      { walkSpeed: 2.9, swipeCooldown: [0.9, 1.4], swipeRate: 1.1, chargeCooldown: null },
    ],
  },

  tolltaker: {
    name: 'The Toll Taker', hint: 'Bait its charge · Shoot while it kneels', hp: 3300,
    height: 2.7, radius: 0.8,
    look: { tint: [1.25, 0.66, 0.4] },
    eyes: { color: [0xffd23a, 0xffa01c, 0xff3a00] },
    staggerTaken: 1.6, siegeCharge: true, boardDamage: 2,
    swipe: { damage: 26 },
    charge: { minDist: 4.5, maxDist: 30, windupTime: 1.1, speed: 9.5, homing: 0.18, crashStagger: 2.8, damage: 34 },
    phases: [
      { walkSpeed: 1.9, swipeCooldown: [1.9, 2.7], swipeRate: 0.85, chargeCooldown: [5, 7], firstCharge: [0.4, 0.8] },
      { walkSpeed: 2.05, swipeCooldown: [1.6, 2.4], swipeRate: 0.9, chargeCooldown: [4.5, 6], firstCharge: [1, 2] },
      { walkSpeed: 2.4, swipeCooldown: [1.1, 1.6], swipeRate: 1, chargeCooldown: [3.2, 4.8], firstCharge: [1, 1.8] },
    ],
  },

  houndmaster: {
    name: 'The Houndmaster', hint: 'Shoot it while it howls to stop the pack', hp: 2800,
    body: 'deadman', height: 2.35, radius: 0.55, // fits the windows and the stairs
    look: { tint: [0.95, 0.72, 0.5], glow: 0xff7a3a, glowLift: 0.1 },
    boardDamage: 3,
    howl: { every: [[11, 14], [9, 12], [7, 9]], time: 2.3, breakDamage: 220, stagger: 2.6, adds: [2, 3], maxAlive: 9 },
    swipe: { damage: 24, startRange: 2.1, reach: 2.4, recover: 0.6, knock: { speed: 6, time: 0.25, up: 1.4 } },
    slam: { radius: 3.5, adds: [2, 2] },
    phases: [
      { walkSpeed: 2.6, swipeCooldown: [1.1, 1.7], swipeRate: 1.1, chargeCooldown: null },
      { walkSpeed: 2.9, swipeCooldown: [0.9, 1.4], swipeRate: 1.2, chargeCooldown: null },
      { walkSpeed: 3.4, swipeCooldown: [0.7, 1.1], swipeRate: 1.3, chargeCooldown: null },
    ],
  },

  feller: {
    name: 'The Feller', hint: 'It chops the supports · Hurt it mid-swing', hp: 3600,
    height: 3.6, radius: 1,
    look: { tint: [0.74, 0.95, 0.5] },
    eyes: { color: [0xc8ff4a, 0xffc21c, 0xff3a00] },
    windupBreak: { damage: 200, stagger: 1.6 },
    swipe: { startRange: 2.7, reach: 3.1, recover: 1.1 },
    phases: [
      { walkSpeed: 2.2, swipeCooldown: [2.2, 3.0], swipeRate: 0.55, chargeCooldown: null },
      { walkSpeed: 2.5, swipeCooldown: [1.8, 2.5], swipeRate: 0.62, chargeCooldown: null },
      { walkSpeed: 3.0, swipeCooldown: [1.3, 1.9], swipeRate: 0.72, chargeCooldown: null },
    ],
  },
};

const plain = v => v && typeof v === 'object' && !Array.isArray(v);

/** Boss settings with one kind's overrides. The first boss keeps the live settings object itself. */
export function bossConfig(kind, base) {
  const over = BOSS_KINDS[kind];
  if (!over || kind === 'bloodthirsty') return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = plain(v) && plain(base[k]) ? { ...base[k], ...v } : v;
  return out;
}
