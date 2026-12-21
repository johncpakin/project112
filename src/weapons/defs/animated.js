// The campaign guns, held by one shared pair of hands that move the way an animator made them move.
// The gun model, damage, ammo and sounds stay in blackwood.js. The movement is baked by tools/retarget.
// Sources and licences: docs/WEAPONS.md "Animated reloads". Cue times are clip seconds.
const mag = (tactical, empty) => ({ type: 'mag', tactical, empty: { blendIn: 0.08, ...empty }, blendIn: 0.14, blendOut: 0.22 });
const take = (clip, duration, ammoAt, events, more) => ({ clip, duration, ammoAt, events, ...more });
// Clips with their own walk cycle need little extra sway. The others borrow the game's.
const walks = { sway: 1, bob: 0.45, kick: 0.5, breath: 0 }, still = { sway: 1, bob: 0.9, kick: 0.6, breath: 0.9 };

export const ANIMATED = {
  pistol: { aim: [0, 0.095, 0.039], rig: { motionIs: 'slide', hold: 'reload_full' }, reload: mag(
    take('reload', 1.317, 1.1, [[0.29, 'magOut'], [1.1, 'magIn']]),
    take('reload_full', 1.65, 1.1, [[0.29, 'magOut'], [1.1, 'magIn'], [1.33, 'slide']], { holdReleaseAt: 1.2 })) },
  ember: { aim: [0, 0.106, 0.052], rig: { motionIs: 'slide', spare: true, hold: 'reload_full' }, reload: mag(
    take('reload', 3.33, 2.12, [[1, 'magOut'], [2.12, 'magIn']], { rate: 1.35 }),
    take('reload_full', 2.93, 1.4, [[0.37, 'magOut'], [1.4, 'magIn'], [2.24, 'slide']], { rate: 1.25, holdReleaseAt: 2.1 })) },
  uzi: { nudge: [0, 0.02, -0.03], aim: [0, 0.129, 0.069], rig: { motionIs: 'mag' }, reload: mag(
    take('reload', 2.033, 1.02, [[0.27, 'magOut'], [1.02, 'magIn']]),
    take('reload_full', 3.7, 1.29, [[0.27, 'magOut'], [1.29, 'magIn'], [2.2, 'boltBack'], [2.56, 'boltForward']], { rate: 1.25 })) },
  mp5: { nudge: [0.01, 0.0, -0.07], aim: [0, 0.124, 0.069], rig: { motionIs: 'mag' }, reload: mag(
    take('reload', 2.833, 2.04, [[0.92, 'magOut'], [2.04, 'magIn']], { rate: 1.2 }),
    take('reload_full', 3.667, 2.1, [[0.92, 'magOut'], [2.1, 'magIn'], [2.62, 'boltBack'], [2.8, 'boltForward']], { rate: 1.2 })) },
  p90: { nudge: [0, 0.0, -0.05], aim: [0, 0.136, -0.035], rig: { motionIs: 'mag' }, reload: mag(
    take('reload', 2.7, 1.95, [[0.55, 'magOut'], [1.95, 'magIn']], { rate: 1.1 }),
    take('reload_full', 2.7, 1.95, [[0.55, 'magOut'], [1.95, 'magIn'], [2.12, 'boltForward']])) },
  ak: { nudge: [0.01, 0.015, -0.05], aim: [0, 0.117, -0.153], fov: -15, rig: { motionIs: 'mag', spare: true }, reload: { ...mag(
    [take('reload', 2.648, 1.87, [[1.12, 'magOut'], [1.87, 'magIn']]), take('reload_alt', 2.815, 1.63, [[0.95, 'magOut'], [1.63, 'magIn']])],
    take('reload_full', 3.498, 1.87, [[1.12, 'magOut'], [1.87, 'magIn'], [2.47, 'boltBack'], [2.58, 'boltForward']])) } },
  m4a1: { nudge: [0.01, 0.015, -0.05], aim: [0, 0.121, 0.014], fov: -15, feel: still, rig: { motionIs: 'mag', spare: true }, reload: mag(
    take('reload', 3.667, 2.04, [[0.86, 'magOut'], [2.04, 'magIn']], { rate: 1.35 }),
    take('reload_full', 3.7, 1.95, [[0.76, 'magOut'], [1.95, 'magIn'], [2.5, 'boltForward']], { rate: 1.2 })) },
  garand: { nudge: [0.01, 0, -0.06], aim: [0, 0.118, 0.002], fov: -15, feel: still, rig: { motionIs: 'slide' }, reload: mag(
    take('reload_one', 2.5, 1.95, [[0.1, 'boltBack'], [1.95, 'magIn'], [2.28, 'boltForward']]),
    take('reload_full', 2.366, 1.84, [[0.1, 'boltBack'], [1.84, 'magIn'], [2.14, 'boltForward']])) },
  double: { nudge: [0.01, 0.005, -0.06], aim: [0, 0.103, -0.012], fov: -10, feel: still, rig: { motionIs: 'barrels', shells: [[0.018, 0.075, -0.148], [-0.018, 0.075, -0.148]] }, reload: { type: 'shell', blendIn: 0.12, blendOut: 0.25,
    full: { clip: 'reload_full', duration: 2.366, inserts: [1.84, 1.9], closeFrom: 2, blendIn: 0.1, events: [[0.1, 'boltLock'], [1.84, 'shellIn'], [2.14, 'boltForward']] },
    single: { clip: 'reload_one', duration: 2.5, inserts: [1.95], closeFrom: 2.1, blendIn: 0.1, events: [[0.1, 'boltLock'], [1.95, 'shellIn'], [2.28, 'boltForward']] } } },
  pump: { nudge: [0.02, -0.02, -0.08], aim: [0, 0.105, -0.012], fov: -10, fireEvents: [[0.42, 'boltLock'], [0.58, 'boltForward']], rig: { motionIs: 'forend', shells: [[0, 0.052, -0.13]] }, reload: { type: 'shell', blendIn: 0.15, blendOut: 0.25, oneRate: 1.35,
    // Four shells were filmed 1.333 s apart, then the pump stroke. One lap repeats per shell, and the last
    // shell skips ahead three laps, to the same pose, for the ending.
    one: [{ clip: 'reload_one', duration: 2.183, loopFrom: 0.85, insertAt: 1.34, events: [[1.34, 'shellIn'], [6.02, 'boltLock'], [6.2, 'boltForward']], tail: { at: 1.42, skip: 4 }, lastDuration: 6.817 }] } },
  auto: { nudge: [0.01, -0.03, -0.11], aim: [0, 0.126, -0.012], fov: -10, rig: { motionIs: 'mag' }, reload: mag(
    take('reload', 2.65, 1.88, [[0.77, 'magOut'], [1.88, 'magIn']]),
    take('reload_full', 4.317, 2.3, [[0.92, 'magOut'], [2.3, 'magIn'], [3.45, 'boltLock'], [3.62, 'boltForward']], { rate: 1.2 })) },
  sniper: { nudge: [0.02, -0.06, -0.13], aim: [0, 0.146, 0.118], fov: null, rig: { motionIs: 'mag' }, reload: mag(
    take('reload', 3.167, 2.2, [[0.75, 'magOut'], [2.2, 'magIn']]),
    take('reload_full', 4.75, 3.15, [[0.7, 'boltBack'], [1.65, 'magOut'], [3.15, 'magIn'], [3.98, 'boltForward']])) },
};

/** The same weapon with the shared hands and an animator's movement. */
export function animated(def) {
  const A = def.kind === 'shared' && !def.imported && ANIMATED[def.id];
  if (!A) return def;
  const [x, y, z] = A.aim, { hold, ...rig } = A.rig;
  return {
    ...def, kind: 'acted', motion: 'models/weapons/hands/' + def.id + '.glb', reload: A.reload,
    ...(A.fireEvents ? { fireEvents: A.fireEvents } : {}),
    rig: { eye: [0, 0, 0], gunBone: 'Gun', slideBone: null, muzzleAxis: [0, 0, -1], ejectLocal: [0.9, 0.7, 0.2], softKey: true, ...(hold ? { hold: { bone: 'Rack', clip: hold, t: 0.02 } } : {}), ...rig },
    view: { ...def.view, hipNudge: A.nudge ?? [0, 0.035, -0.035], sights: { rear: [x, y, z], front: [x, y, z - 0.2], up: [0, 1, 0] }, adsRearSightDist: Math.max(0.14, 0.31 + z), adsLevel: 1, adsSightLift: 0,
      adsFovOffset: A.fov === null ? def.view.adsFovOffset : A.fov ?? -12, sprintWithRunClip: 0.1, sprintPos: [0.02, -0.03, 0.03], sprintRot: [-0.25, 0.3, 0.25], drawPos: [0, -0.3, 0.05], drawRot: [-0.9, 0.1, 0.2] },
    feel: A.feel ?? walks,
    anim: { walkClipStepsPerLoop: 2, walkRateRange: [0.65, 1.6], adsIdleRate: 0.3, adsWalkWeight: 0.3 },
  };
}
