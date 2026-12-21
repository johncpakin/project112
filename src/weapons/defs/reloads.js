// One reload per gun. Cue times drive the sound, the ammo count and the acting,
// so a hand can never arrive before or after its own click.
//
//   gun    [t, [x, y, z], [pitch, yaw, roll]]   how the gun is presented (m, rad)
//   ammo   [t, place]                           where the magazine is
//   left / right  [arrive, hold, leave]         what each hand is on, and until when
//   slide / rack  [t, 0..1]                     how far that part is pulled back
//   kicks  [t, [x, y, z], [pitch, yaw, roll]]   the gun answering a hit
//
// Holds are solved against the art in tools/blackwood/bake_grasps.mjs. Places
// are named in viewmodel/reload.js: seat, clear and mouth sit on the magazine's
// own path, pouch and past are off screen, and fall drops it.

// How people really present a gun to reload it: turned so its left side faces
// them, then tipped in that plane until the muzzle points up and away. `turn`
// is how flat the side is to the eye and `lift` how steep the barrel stands.
const work = (x, y, z, turn, lift) => {
  const c = Math.cos(lift), k = Math.sin(lift), C = Math.cos(turn), T = Math.sin(turn);
  return [[x, y, z], [Math.asin(k * T), Math.atan2(c * T, C), Math.atan2(-k * C, c)]];
};

const O = [0, 0, 0];
const ends = (end, ...keys) => [[0, O, O], ...keys, [end, O, O]];
const shift = (track, by) => track.map(([t, ...rest]) => [t + by, ...rest]);

// ---- magazine rifles ---------------------------------------------------------
// AK: rock the magazine out of its front lug, rock a new one in, then reach
// over the top and haul the handle.
const akHold = work(-0.03, 0.065, -0.04, 1, 0.98), akLook = work(-0.025, 0.055, -0.045, 0.92, 0.9);
const akRack = work(-0.075, 0.03, -0.07, -0.5, -0.75);
const akSwap = {
  ammo: [[0.52, 'seat'], [0.7, 'clear'], [0.94, 'pouch'], [1.02, 'pouch'], [1.3, 'show'], [1.38, 'show'], [1.56, 'clear'], [1.74, 'seat']],
  kicks: [[0.52, [0, -0.006, 0], [-0.05, 0.02, -0.04]], [1.5, [0, 0.004, 0], [0.02, 0, 0.02]], [1.74, [0, 0.012, 0.004], [0.075, -0.02, 0.05]]],
};
const ak = {
  tactical: {
    duration: 2.45, ammoAt: 1.74, events: [[0.52, 'magOut'], [1.74, 'magIn']],
    gun: ends(2.45, [0.32, ...akHold], [1.1, ...akLook], [1.66, ...akHold], [1.95, [-0.03, 0.08, -0.045], [0.14, 0.5, -0.36]]),
    ...akSwap,
    left: [[0, 'support', 0.06], [0.44, 'mag', 1.86], [2.26, 'support']],
  },
  empty: {
    duration: 3.35, ammoAt: 1.74, events: [[0.52, 'magOut'], [1.74, 'magIn'], [2.5, 'boltBack'], [2.68, 'boltForward']],
    gun: ends(3.35, [0.32, ...akHold], [1.1, ...akLook], [1.7, ...akHold],
      [2.3, ...akRack], [2.72, ...akRack]),
    ...akSwap,
    kicks: [...akSwap.kicks, [2.42, [0, 0, 0.012], [0.03, -0.02, 0]], [2.68, [0, 0, -0.014], [-0.05, 0.01, 0.02]]],
    left: [[0, 'support', 0.06], [0.44, 'mag', 1.86], [2.3, 'rack', 2.62], [3.1, 'support']],
    rack: [[2.34, 0], [2.52, 1], [2.62, 1], [2.68, 0]],
  },
};

// M4A1: the old magazine drops on its own while the hand is already fetching
// the next. Tap it home. On empty, slap the bolt catch.
const m4Hold = work(-0.03, 0.065, -0.04, 1, 1), m4Look = work(-0.025, 0.055, -0.045, 0.92, 0.92);
const m4Swap = {
  ammo: [[0.36, 'seat'], [0.361, 'fall'], [0.72, 'fall'], [0.721, 'pouch'], [0.78, 'pouch'], [1.02, 'show'], [1.08, 'show'], [1.25, 'mouth'], [1.4, 'seat']],
  kicks: [[0.36, [0, 0.004, 0], [0.03, 0, -0.07]], [1.4, [0, 0.014, 0], [0.07, 0, 0.03]]],
};
const m4a1 = {
  tactical: {
    duration: 2.1, ammoAt: 1.4, events: [[0.36, 'magOut'], [1.4, 'magIn']],
    gun: ends(2.1, [0.3, ...m4Hold], [0.85, ...m4Look], [1.4, ...m4Hold]),
    ...m4Swap,
    left: [[0, 'support', 0.1], [0.77, 'mag', 1.5], [1.9, 'support']],
  },
  empty: {
    duration: 2.55, ammoAt: 1.4, events: [[0.36, 'magOut'], [1.4, 'magIn'], [1.9, 'boltForward']],
    gun: ends(2.55, [0.3, ...m4Hold], [0.85, ...m4Look], [1.4, ...m4Hold], [1.9, [-0.045, 0.085, -0.055], [0.14, 0.5, -0.24]]),
    ...m4Swap,
    kicks: [...m4Swap.kicks, [1.89, [0.014, 0, 0], [0, -0.075, -0.04]]],
    left: [[0, 'support', 0.1], [0.77, 'mag', 1.5], [1.78, 'smackOff'], [1.89, 'smack', 1.95], [2.36, 'support']],
  },
};

// MP5: on empty the cocking handle is locked back first, and the reload ends on
// the slap that sends it home.
const mpHold = work(-0.035, 0.08, -0.05, 0.95, 0.88), mpLook = work(-0.03, 0.07, -0.05, 0.88, 0.8);
const mpAmmo = (at) => shift([[0, 'seat'], [0.18, 'clear'], [0.42, 'pouch'], [0.48, 'pouch'], [0.72, 'show'], [0.78, 'show'], [0.96, 'mouth'], [1.12, 'seat']], at);
const mp5 = {
  tactical: {
    duration: 2.3, ammoAt: 1.6, events: [[0.48, 'magOut'], [1.6, 'magIn']],
    gun: ends(2.3, [0.32, ...mpHold], [1.0, ...mpLook], [1.55, ...mpHold]),
    ammo: mpAmmo(0.48),
    kicks: [[0.48, [0, -0.006, 0], [-0.045, 0, -0.03]], [1.6, [0, 0.012, 0], [0.07, 0, 0.03]]],
    left: [[0, 'support', 0.05], [0.4, 'mag', 1.7], [2.1, 'support']],
  },
  empty: {
    duration: 3.2, ammoAt: 2.14, events: [[0.46, 'boltBack'], [1.02, 'magOut'], [2.14, 'magIn'], [2.62, 'boltForward']],
    gun: ends(3.2, [0.32, [-0.045, 0.085, -0.05], [0.1, 0.5, -0.12]], [0.62, [-0.045, 0.09, -0.05], [0.13, 0.5, -0.16]], [0.98, ...mpHold],
      [1.55, ...mpLook], [2.1, ...mpHold], [2.5, [-0.05, 0.08, -0.05], [0.1, 0.46, -0.02]]),
    ammo: mpAmmo(1.02),
    kicks: [[0.36, [0, 0, 0.012], [0.03, 0, 0]], [1.02, [0, -0.006, 0], [-0.045, 0, -0.03]], [2.14, [0, 0.012, 0], [0.07, 0, 0.03]], [2.6, [0, -0.02, -0.006], [-0.1, 0, 0.05]]],
    left: [[0, 'support', 0.03], [0.3, 'rack', 0.54], [0.94, 'mag', 2.24], [2.5, 'smackOff'], [2.6, 'smack', 2.65], [3.0, 'support']],
    rack: [[0.32, 0], [0.48, 1], [2.6, 1], [2.65, 0]],
  },
};

// Uzi: the magazine lives in the grip. Yank down, drive up, pull the top knob.
const uziHold = work(-0.035, 0.12, -0.08, 0.8, 0.7);
const uziAmmo = [[0.42, 'seat'], [0.6, 'clear'], [0.86, 'pouch'], [0.98, 'pouch'], [1.3, 'mouth'], [1.5, 'seat']];
const uziKicks = [[0.42, [0, -0.008, 0], [-0.05, 0, -0.03]], [1.5, [0, 0.016, 0], [0.09, 0, 0.03]]];
const uzi = {
  tactical: {
    duration: 2.15, ammoAt: 1.5, events: [[0.42, 'magOut'], [1.5, 'magIn']],
    gun: ends(2.15, [0.34, ...uziHold], [1.45, ...uziHold]),
    ammo: uziAmmo, kicks: uziKicks,
    left: [[0, 'support', 0.04], [0.36, 'mag', 1.58], [1.96, 'support']],
  },
  empty: {
    duration: 2.85, ammoAt: 1.5, events: [[0.42, 'magOut'], [1.5, 'magIn'], [2.1, 'boltBack'], [2.28, 'boltForward']],
    gun: ends(2.85, [0.34, ...uziHold], [1.45, ...uziHold], [1.95, [-0.06, 0.05, -0.07], [0.08, 0.4, 0.12]], [2.3, [-0.06, 0.05, -0.07], [0.08, 0.4, 0.1]]),
    ammo: uziAmmo,
    kicks: [...uziKicks, [2.02, [0, 0, 0.012], [0.03, 0, 0]], [2.28, [0, 0, -0.012], [-0.05, 0, 0]]],
    left: [[0, 'support', 0.04], [0.36, 'mag', 1.58], [1.94, 'rack', 2.24], [2.64, 'support']],
    rack: [[1.96, 0], [2.12, 1], [2.24, 1], [2.28, 0]],
  },
};

// P90: the long magazine lies along the top. Lift its tail, slide it off, lay
// the next one under the bridge and press the tail down.
const pHold = [[-0.075, 0.035, -0.17], [0.16, 0.5, 0.2]];
const p90Take = {
  duration: 2.75, ammoAt: 1.95, events: [[0.5, 'magOut'], [1.95, 'magIn']],
  gun: ends(2.75, [0.42, ...pHold], [1.1, [-0.07, 0.04, -0.17], [0.12, 0.46, 0.12]], [1.9, ...pHold], [2.1, ...pHold]),
  ammo: [[0.5, 'seat'], [0.68, 'tail'], [0.84, 'clear'], [1.14, 'pouch'], [1.24, 'pouch'], [1.62, 'clear'], [1.8, 'tail'], [1.95, 'seat']],
  kicks: [[0.5, [0, 0.005, 0], [0.03, 0, 0]], [1.95, [0, -0.016, 0], [-0.08, 0, 0.02]]],
  left: [[0, 'support', 0.05], [0.44, 'mag', 2.08], [2.54, 'support']],
};
const p90 = { tactical: p90Take, empty: p90Take };

// Watchtower: a heavy box magazine, then the right hand works the turn-bolt.
const snHold = work(-0.03, 0.06, -0.09, 1, 0.82), snLook = work(-0.025, 0.05, -0.09, 0.92, 0.74);
const snSwap = {
  ammo: [[0.62, 'seat'], [0.84, 'clear'], [1.16, 'pouch'], [1.26, 'pouch'], [1.58, 'show'], [1.68, 'show'], [1.88, 'mouth'], [2.06, 'seat']],
  kicks: [[0.62, [0, -0.007, 0], [-0.035, 0, -0.03]], [2.06, [0, 0.012, 0], [0.055, 0, 0.03]]],
};
export const boltWork = (at) => ({
  right: [[0, 'grip', at - 0.3], [at - 0.04, 'bolt', at + 0.5], [at + 0.78, 'grip']],
  rack: [[at + 0.12, 0], [at + 0.27, 1], [at + 0.33, 1], [at + 0.48, 0]],
  turn: [[at, 0], [at + 0.12, 1], [at + 0.4, 1], [at + 0.52, 0]],
});
const sniper = {
  tactical: {
    duration: 2.9, ammoAt: 2.06, events: [[0.62, 'magOut'], [2.06, 'magIn']],
    gun: ends(2.9, [0.4, ...snHold], [1.3, ...snLook], [2.0, ...snHold]),
    ...snSwap,
    left: [[0, 'support', 0.08], [0.53, 'mag', 2.18], [2.68, 'support']],
  },
  empty: {
    duration: 4.2, ammoAt: 2.06, events: [[0.62, 'magOut'], [2.06, 'magIn'], [3.02, 'boltBack'], [3.3, 'boltForward']],
    gun: ends(4.2, [0.4, ...snHold], [1.3, ...snLook], [2.0, ...snHold],
      [2.75, [-0.09, 0.055, -0.13], [0.06, 0.3, 0.2]], [3.4, [-0.09, 0.055, -0.13], [0.05, 0.3, 0.16]]),
    ...snSwap,
    kicks: [...snSwap.kicks, [3.0, [0, 0, 0.012], [0.035, 0, 0.02]], [3.3, [0, 0, -0.012], [-0.03, 0, -0.03]]],
    left: [[0, 'support', 0.08], [0.53, 'mag', 2.18], [2.66, 'support']],
    ...boltWork(2.82),
  },
};

// ---- sidearms ----------------------------------------------------------------
const pistolHold = work(-0.05, 0.1, -0.06, 0.75, 0.7);
const pistolAmmo = [[0.2, 'seat'], [0.201, 'fall'], [0.55, 'fall'], [0.551, 'pouch'], [0.57, 'pouch'], [0.88, 'mouth'], [1.08, 'seat']];
const pistolKicks = [[0.2, [0, 0, 0], [0.02, 0, -0.1]], [1.08, [0, 0.016, 0], [0.1, 0, 0.02]]];
const pistol = {
  tactical: {
    duration: 1.5, ammoAt: 1.08, events: [[0.2, 'magOut'], [1.08, 'magIn']],
    gun: ends(1.5, [0.2, ...pistolHold], [0.6, ...pistolHold], [1.1, ...pistolHold]),
    ammo: pistolAmmo, kicks: pistolKicks,
    left: [[0, 'support', 0.12], [0.56, 'mag', 0.9], [1.02, 'pat', 1.14], [1.44, 'support']],
  },
  empty: {
    duration: 2.0, ammoAt: 1.08, events: [[0.2, 'magOut'], [1.08, 'magIn'], [1.56, 'slide']],
    gun: ends(2.0, [0.2, ...pistolHold], [0.6, ...pistolHold], [1.1, ...pistolHold], [1.42, [-0.055, 0.055, -0.05], [0.1, 0.32, -0.1]], [1.6, [-0.05, 0.05, -0.05], [0.08, 0.3, -0.08]]),
    ammo: pistolAmmo,
    kicks: [...pistolKicks, [1.46, [0, 0, 0.01], [0.04, 0, 0]], [1.56, [0, 0, -0.012], [-0.07, 0, 0]]],
    left: [[0, 'support', 0.12], [0.56, 'mag', 0.9], [1.02, 'pat', 1.13], [1.42, 'rack', 1.55], [1.94, 'support']],
    slide: [[0, 0.86], [1.44, 0.86], [1.52, 1], [1.545, 1], [1.575, 0]],
  },
};
// Ember: the spent cell is drawn out by hand, still glowing, and the rear hood
// is pulled to wake the new one.
const emberHold = work(-0.05, 0.1, -0.06, 0.8, 0.6);
const emberAmmo = [[0.34, 'seat'], [0.52, 'clear'], [0.74, 'pouch'], [0.84, 'pouch'], [1.12, 'mouth'], [1.3, 'seat']];
const emberKicks = [[0.34, [0, -0.008, 0], [-0.05, 0, 0]], [1.3, [0, 0.014, 0], [0.09, 0, 0.02]]];
const ember = {
  tactical: {
    duration: 1.75, ammoAt: 1.3, events: [[0.34, 'magOut'], [1.3, 'magIn']],
    gun: ends(1.75, [0.28, ...emberHold], [1.32, ...emberHold]),
    ammo: emberAmmo, kicks: emberKicks,
    left: [[0, 'support', 0.03], [0.3, 'pat', 0.36], [0.5, 'mag', 1.09], [1.27, 'pat', 1.36], [1.68, 'support']],
  },
  empty: {
    duration: 2.2, ammoAt: 1.3, events: [[0.34, 'magOut'], [1.3, 'magIn'], [1.78, 'slide']],
    gun: ends(2.2, [0.28, ...emberHold], [1.32, ...emberHold], [1.62, [-0.06, 0.05, -0.06], [0.08, 0.36, 0.02]], [1.82, [-0.06, 0.05, -0.06], [0.07, 0.35, 0.02]]),
    ammo: emberAmmo,
    kicks: [...emberKicks, [1.66, [0, 0, 0.01], [0.04, 0, 0]], [1.78, [0, 0, -0.012], [-0.07, 0, 0]]],
    left: [[0, 'support', 0.03], [0.3, 'pat', 0.36], [0.5, 'mag', 1.09], [1.27, 'pat', 1.35], [1.62, 'rack', 1.77], [2.13, 'support']],
    slide: [[1.64, 0], [1.74, 1], [1.765, 1], [1.795, 0]],
  },
};

// ---- Garand ------------------------------------------------------------------
// The spent clip pings out, a full one is thumbed down from above and the hand
// gets clear before the bolt runs home.
const gaHold = [[-0.055, 0.035, -0.13], [0.2, 0.4, 0.12]];
const garandTake = {
  duration: 2.48, ammoAt: 1.42, events: [[0.3, 'boltBack'], [1.42, 'magIn'], [1.8, 'boltForward']],
  gun: ends(2.48, [0.3, [-0.045, 0.045, -0.11], [0.14, 0.4, 0.2]], [0.9, ...gaHold], [1.42, ...gaHold], [1.8, ...gaHold]),
  ammo: [[0, 'pouch'], [0.66, 'pouch'], [1.12, 'mouth'], [1.42, 'seat']],
  kicks: [[0.3, [0, 0, 0.012], [0.05, 0, 0.03]], [1.36, [0, -0.018, 0], [-0.085, 0, 0]], [1.8, [0, 0, -0.014], [-0.045, 0, -0.02]]],
  left: [[0, 'support', 0.12], [0.6, 'mag', 1.46], [1.74, 'lift'], [2.26, 'support']],
  slide: [[0.24, 0], [0.32, 1], [1.76, 1], [1.82, 0]],
  toss: 0.31,
};
const garand = { tactical: garandTake, empty: garandTake };

// ---- shotguns ----------------------------------------------------------------
// Auto: it feeds from a box magazine, so it is reloaded like one. Straight
// down, straight up, a palm on the base plate, then the side handle on empty.
const auHold = work(-0.03, 0.07, -0.06, 1, 0.92), auLook = work(-0.025, 0.06, -0.065, 0.92, 0.84);
const auSwap = {
  ammo: [[0.58, 'seat'], [0.8, 'clear'], [1.08, 'pouch'], [1.16, 'pouch'], [1.46, 'show'], [1.56, 'show'], [1.76, 'mouth'], [1.92, 'nearly'], [2.19, 'nearly'], [2.25, 'seat']],
  kicks: [[0.58, [0, -0.009, 0], [-0.055, 0, -0.03]], [1.92, [0, 0.006, 0], [0.025, 0, 0]], [2.24, [0, 0.022, 0], [0.11, 0, 0.04]]],
};
const auto = {
  type: 'mag',
  tactical: {
    duration: 2.95, ammoAt: 2.25, events: [[0.58, 'magOut'], [2.25, 'magIn']],
    gun: ends(2.95, [0.36, ...auHold], [1.2, ...auLook], [1.85, ...auHold], [2.29, ...auHold]),
    ...auSwap,
    left: [[0, 'support', 0.08], [0.5, 'mag', 1.93], [2.13, 'patOff'], [2.23, 'pat', 2.33], [2.76, 'support']],
  },
  empty: {
    duration: 3.7, ammoAt: 2.25, events: [[0.58, 'magOut'], [2.25, 'magIn'], [2.92, 'boltLock'], [3.1, 'boltForward']],
    gun: ends(3.7, [0.36, ...auHold], [1.2, ...auLook], [1.85, ...auHold], [2.29, ...auHold],
      [2.78, [-0.055, 0.08, -0.07], [0.1, 0.5, -0.12]], [3.12, [-0.055, 0.08, -0.07], [0.1, 0.5, -0.12]]),
    ...auSwap,
    kicks: [...auSwap.kicks, [2.84, [0, 0, 0.014], [0.035, 0, 0]], [3.1, [0, 0, -0.016], [-0.05, 0, 0]]],
    left: [[0, 'support', 0.08], [0.5, 'mag', 1.93], [2.13, 'patOff'], [2.23, 'pat', 2.33], [2.76, 'rack', 3.05], [3.5, 'support']],
    rack: [[2.78, 0], [2.94, 1], [3.05, 1], [3.1, 0]],
  },
};

// Pump: roll the belly up, thumb one shell at a time into the tube, finish with
// a stroke of the fore-end. `last` is the tail that only plays after the final shell.
const puHold = [[-0.045, 0.115, -0.075], [0.3, 0.46, -0.85]];
const pump = {
  type: 'shell', oneRate: 1,
  one: [{
    clip: 'pump', duration: 1.18, loopFrom: 0.32, insertAt: 0.9, lastDuration: 1.95,
    events: [[0.88, 'shellIn'], [1.4, 'boltLock'], [1.56, 'boltForward']],
    gun: [[0, O, O], [0.32, ...puHold], [1.18, ...puHold]],
    ammo: [[0, 'pouch'], [0.34, 'pouch'], [0.72, 'mouth'], [0.92, 'seat']],
    left: [[0, 'support', 0.02], [0.32, 'mag', 0.93], [1.18, 'pouch']],
    kicks: [[0.86, [0, 0.007, -0.006], [0.035, 0, 0.02]]],
    last: {
      gun: [[0, ...puHold], [0.95, ...puHold], [1.34, [-0.03, 0.05, -0.04], [0.12, 0.3, -0.3]], [1.62, [-0.02, 0.03, -0.03], [0.08, 0.2, -0.16]], [1.95, O, O]],
      left: [[0, 'mag', 0.93], [1.3, 'support']],
      kicks: [[0.86, [0, 0.007, -0.006], [0.035, 0, 0.02]], [1.38, [0, 0, 0.018], [0.06, 0, 0]], [1.55, [0, 0, -0.016], [-0.05, 0, 0]]],
      slide: [[1.33, 0], [1.42, 1], [1.47, 1], [1.57, 0]],
    },
  }],
};

// Double barrel: break it over the knee of the left hand, let the hulls jump
// out, thumb in two and snap it shut with the fore-end.
const dbHold = [[-0.02, 0.06, -0.15], [0.12, 0.24, 0.62]];
function doubleTake(single) {
  const inserts = single ? [1.2] : [1.2, 1.9];
  const closeFrom = inserts.at(-1) + 0.17, c = closeFrom;
  const ammo = [[0, 'pouch'], [0.78, 'pouch'], [1.08, 'mouth'], [1.22, 'seat']];
  return {
    clip: 'double', inserts, closeFrom, duration: closeFrom + 0.8, settle: 0.17,
    events: [[0.26, 'boltLock'], ...inserts.map((t) => [t, 'shellIn']), [c + 0.4, 'boltForward']],
    gun: ends(c + 0.8, [0.26, [-0.03, 0.05, -0.1], [0.3, 0.36, 0.1]], [0.62, ...dbHold], [c + 0.06, ...dbHold], [c + 0.36, [-0.03, 0.03, -0.06], [0.1, 0.22, 0.06]]),
    ammo, second: single ? null : [[0, 'pouch'], [1.5, 'pouch'], [1.78, 'mouth'], [1.92, 'seat']],
    left: [[0, 'support', 0.48], [0.78, 'mag', 1.24], ...(single ? [] : [[1.5, 'mag2', 1.94]]), [c + 0.2, 'support']],
    open: [[0.2, 0], [0.46, 1], [c + 0.16, 1], [c + 0.4, 0]],
    kicks: [[0.44, [0, -0.01, 0], [-0.05, 0, 0]], ...inserts.map((t) => [t, [0, -0.004, -0.008], [-0.025, 0, 0]]), [c + 0.39, [0, 0.012, 0], [0.09, 0, 0.02]]],
    toss: 0.4,
  };
}
const double = { type: 'shell', full: doubleTake(false), single: doubleTake(true) };

export const RELOADS = Object.fromEntries(
  Object.entries({ ak, m4a1, mp5, uzi, p90, sniper, pistol, ember, garand, auto, pump, double }).map(([id, r]) => {
    for (const k of ['tactical', 'empty']) if (r[k]) r[k].clip = id;
    // Names the solved hand path of each take (viewmodel/paths.js).
    for (const k of ['empty', 'tactical', 'full', 'single']) if (r[k]) r[k].key = k;
    for (const o of r.one ?? []) { o.key = 'one'; o.last.key = 'last'; }
    return [id, { type: 'mag', ...r }];
  }),
);
