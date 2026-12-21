// First-person hands and guns made by animators. Each entry replaces the look, the clips and the reload
// timing of one campaign weapon; its damage, ammo and sound family stay in blackwood.js.
// Sources, licences and rig notes: docs/WEAPONS.md "Animated packs". Cue times are clip seconds, read off the
// moving parts with tools/weapons_packs_events.mjs.
import fpsPistol from './fpsPistol.js';
import benelli from './benelli.js';
import ak74m from './ak74m.js';
import sniper from './sniper.js';

const legacy = ({ url, rig, view, feel, anim, reload }) => ({ url, rig, view, feel, anim, reload });
const file = (id) => 'models/weapons/packs/' + id + '.glb';
const anim = { walkClipStepsPerLoop: 2, walkRateRange: [0.65, 1.6], adsIdleRate: 0.3, adsWalkWeight: 0.3 };
// Packs with their own walk cycle need little extra sway. The others borrow the game's.
const clipFeel = { sway: 1, bob: 0.45, kick: 0.5, breath: 0 };
const stillFeel = { sway: 1, bob: 0.9, kick: 0.6, breath: 0.9 };
const view = (sights, more = {}) => ({
  hipNudge: [0, 0, 0], sights, adsRearSightDist: 0.2, adsLevel: 1, adsSightLift: 0, adsFovOffset: -12,
  sprintWithRunClip: 0.1, sprintPos: [0.02, -0.03, 0.03], sprintRot: [-0.25, 0.3, 0.25],
  drawPos: [0, -0.3, 0.05], drawRot: [-0.9, 0.1, 0.2], ...more,
});
const eye = [0, 0, 0]; // weapons_packs_build.mjs puts the eye at the origin
const mag = (tactical, empty, more = {}) => ({ type: 'mag', tactical, empty: { blendIn: 0.08, ...empty }, blendIn: 0.14, blendOut: 0.22, ...more });

export const ANIMATED = {
  pistol: legacy(fpsPistol),
  // Lifted from the author's framing so the magazine change happens on screen.
  ak: { ...legacy(ak74m), view: { ...ak74m.view, hipNudge: [0.018, 0.012, 0.008] } },
  sniper: legacy(sniper),
  auto: { ...legacy(benelli), magSize: 7, fireMode: benelli.fireMode },
  p90: {
    name: 'Saiga-9', url: file('saiga9'),
    rig: { eye, gunBone: 'Saiga_058', slideBone: 'Rif_059', muzzleAxis: [0, -1, 0], ejectLocal: [-1, 0.3, 0.5] },
    view: view({ rear: [0.0016, 0.073, 0.059], front: [0.0016, -0.154, 0.0592], up: [0, 0, 1] }, { adsFovOffset: -10 }),
    feel: clipFeel, anim,
    reload: mag(
      { clip: 'reload', duration: 2.65, ammoAt: 1.88, events: [[0.77, 'magOut'], [1.88, 'magIn']] },
      { clip: 'reload_full', duration: 4.317, rate: 1.3, ammoAt: 2.3, events: [[0.92, 'magOut'], [2.3, 'magIn'], [3.45, 'boltBack'], [3.62, 'boltForward']] },
    ),
  },
  ember: {
    url: file('ember'),
    rig: { eye, gunBone: 'Weapon_0726', slideBone: 'Charging_Handle_0727', muzzleAxis: [0, 0, 1], ejectLocal: [-1, 0.8, -0.2],
      hold: { bone: 'Charging_Handle_0727', clip: 'reload_full', t: 0.02 } },
    view: view({ rear: [-0.001, -0.0105, -0.11], front: [-0.001, 0.0005, 0.0923], up: [0, 1, 0] }, { adsRearSightDist: 0.33 }),
    feel: clipFeel, anim,
    reload: mag(
      { clip: 'reload', duration: 3.33, rate: 1.35, ammoAt: 2.12, events: [[1.0, 'magOut'], [2.12, 'magIn']] },
      { clip: 'reload_full', duration: 2.93, rate: 1.25, ammoAt: 1.4, holdReleaseAt: 2.1, events: [[0.37, 'magOut'], [1.4, 'magIn'], [2.24, 'slide']] },
    ),
  },
  uzi: {
    url: file('uzi'),
    rig: { eye, gunBone: 'UZI_Body_0725', slideBone: null, muzzleAxis: [0, 0, 1], ejectLocal: [-1, 0.6, -0.2] },
    view: view({ rear: [0.0078, 0.0575, -0.146], front: [0.0078, 0.0545, 0.1515], up: [0, 1, 0] }),
    feel: clipFeel, anim,
    reload: mag(
      { clip: 'reload', duration: 2.033, ammoAt: 1.02, events: [[0.27, 'magOut'], [1.02, 'magIn']] },
      { clip: 'reload_full', duration: 3.7, rate: 1.25, ammoAt: 1.29, events: [[0.27, 'magOut'], [1.29, 'magIn'], [2.2, 'boltBack'], [2.56, 'boltForward']] },
    ),
  },
  mp5: {
    url: file('mp5'),
    rig: { eye, gunBone: 'bdy_86', slideBone: 'bolt_78', muzzleAxis: [0, 1, 0], ejectLocal: [-0.6, -0.2, -1] },
    view: view({ rear: [-0.0775, -0.254, 0], front: [-0.0785, 0.13, 0], up: [-1, 0, 0] }),
    feel: clipFeel, anim,
    reload: mag(
      { clip: 'reload', duration: 2.833, rate: 1.2, ammoAt: 2.04, events: [[0.92, 'magOut'], [2.04, 'magIn']] },
      { clip: 'reload_full', duration: 3.667, rate: 1.2, ammoAt: 2.1, events: [[0.92, 'magOut'], [2.1, 'magIn'], [2.62, 'boltBack'], [2.8, 'boltForward']] },
    ),
  },
  m4a1: {
    url: file('m4a1'),
    rig: { eye, gunBone: 'Main_j_049', slideBone: 'Bolt_j_052', muzzleAxis: [0, 0, 1], ejectLocal: [-1, 0.4, -0.3],
      hold: { bone: 'Bolt_j_052', clip: 'reload_full', t: 0.02 } },
    view: view({ rear: [0.3, 8.4, -6.4], front: [0.3, 8.5, 34.5], up: [0, 1, 0] }, { adsFovOffset: -15 }),
    feel: stillFeel, anim,
    reload: mag(
      { clip: 'reload', duration: 3.667, rate: 1.35, ammoAt: 2.04, events: [[0.86, 'magOut'], [2.04, 'magIn']] },
      { clip: 'reload_full', duration: 3.7, rate: 1.2, ammoAt: 1.95, holdReleaseAt: 2.4, events: [[0.76, 'magOut'], [1.95, 'magIn'], [2.5, 'boltForward']] },
    ),
  },
  garand: {
    name: 'Battle Rifle', url: file('garand'), magSize: 20, damage: 42,
    rig: { eye, gunBone: 'FAL', slideBone: 'bolt', muzzleAxis: [0, 0, 1], ejectLocal: [-1, 0.5, -0.2] },
    view: view({ rear: [0, 15.7, -6.3], front: [0, 15.9, 64.6], up: [0, 1, 0] }, { adsFovOffset: -15 }),
    feel: stillFeel, anim,
    reload: mag(
      { clip: 'reload', duration: 2, ammoAt: 1.3, events: [[0.56, 'magOut'], [1.3, 'magIn']] },
      { clip: 'reload_full', duration: 2.667, ammoAt: 1.27, events: [[0.52, 'magOut'], [1.27, 'magIn'], [1.84, 'boltBack'], [2.14, 'boltForward']] },
    ),
  },
  pump: {
    url: file('pump'), fireEvents: [[0.42, 'boltLock'], [0.58, 'boltForward']],
    rig: { eye, gunBone: 'Body_058', slideBone: 'Slide_059', muzzleAxis: [0, 0.802, 0.597], ejectLocal: [-1, 0.3, -0.5] },
    view: view({ rear: [0, 0.2134, 0.021], front: [0, 0.7762, 0.4741], up: [0, 0.597, -0.802] }, { adsFovOffset: -10, hipNudge: [0.015, -0.015, 0.045] }),
    feel: clipFeel, anim,
    reload: {
      type: 'shell', blendIn: 0.15, blendOut: 0.25, oneRate: 1.35,
      // The pack loads four shells 1.333 s apart, then works the pump. One lap repeats per shell, and the
      // last shell skips ahead three laps, to the same pose, for the ending.
      one: [{ clip: 'reload_one', duration: 2.183, loopFrom: 0.85, insertAt: 1.34, events: [[1.34, 'shellIn'], [6.02, 'boltLock'], [6.2, 'boltForward']], tail: { at: 1.42, skip: 4 }, lastDuration: 6.817 }],
    },
  },
  double: {
    url: file('double'),
    rig: { eye, gunBone: 'base', slideBone: null, muzzleAxis: [0, 0, 1], ejectLocal: [-1, 0.6, -0.4] },
    view: view({ rear: [0, 7.6, 14], front: [0, 7.4, 52.9], up: [0, 1, 0] }, { adsFovOffset: -10, adsRearSightDist: 0.3 }),
    feel: stillFeel, anim,
    reload: {
      type: 'shell', blendIn: 0.12, blendOut: 0.25,
      full: { clip: 'reload_full', duration: 2.366, inserts: [1.84, 1.9], closeFrom: 2, blendIn: 0.1, events: [[0.1, 'boltLock'], [1.84, 'shellIn'], [2.14, 'boltForward']] },
      single: { clip: 'reload_one', duration: 2.5, inserts: [1.95], closeFrom: 2.1, blendIn: 0.1, events: [[0.1, 'boltLock'], [1.95, 'shellIn'], [2.28, 'boltForward']] },
    },
  },
};

/** The same weapon with animator-made hands, when there is a pack for it. */
export function animated(def) {
  const art = def.kind === 'shared' && !def.imported && ANIMATED[def.id];
  return art ? { ...def, kind: 'rigged', ...art } : def;
}
