// Drives one zombie across empty ground and records its joints. Measures foot slide and how different two walks look.
import './shim.mjs';
import { makePlayer, seedRandom, THREE as T } from './harness.mjs';
import { canonicalBoneName } from '../../src/enemies/assets.js';

export const JOINTS = ['Head', 'Spine2', 'LeftForeArm', 'LeftHand', 'RightForeArm', 'RightHand', 'LeftLeg', 'LeftFoot', 'RightLeg', 'RightFoot'];

export async function lab() {
  seedRandom(3);
  globalThis.location ??= { search: '' };
  const { createZombies } = await import('../../src/enemies/index.js');
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(), world = { size: 400, colliders: [], getHeightAt: () => 0, spawn: { x: 0, z: 0 } };
  const player = makePlayer(world);
  player.god = true;
  const zombies = await createZombies({ scene, world, player, camera }, { baseUrl: 'http://local/', loadBoss: false, prewarm: false });
  Object.assign(zombies.settings, { pauseWhenUnlocked: false, debugKeys: false, mixerFullRateDist: 1e4, mixerFarDist: 1e4, alwaysVisibleDist: 1e4 });
  const p = new T.Vector3();
  /** o: spawn options + { speed }. Returns { slide, frames }: metres slid per metre walked, and one stride of joints around the root. */
  function record(o, seconds = 6) {
    zombies.despawnAll();
    player.teleport(0, 180);
    const z = zombies.spawn(0, -150, { type: 'shambler', character: 'ch10', personality: 'relentless', aggro: true, rise: false, force: true, scale: 1, heading: 0, ...o });
    if (o.gait) z.setGait(o.gait);
    z.speed = o.speed;
    const bones = {};
    z.model.traverse(b => { if (b.isBone) bones[canonicalBoneName(b.name)] = b; });
    const dt = 1 / 60, feet = ['LeftToeBase', 'RightToeBase'].map(n => ({ bone: bones[n], at: null }));
    let slid = 0, walked = 0, backward = 0, planted = 0, from = z.position.z;
    const frames = [];
    for (let i = 0; i < seconds / dt; i++) {
      zombies.update(dt, 0);
      z.speed = o.speed;
      if (i * dt < 2) { from = z.position.z; for (const f of feet) f.at = null; if (i * dt < 1.9) continue; }
      z.root.updateMatrixWorld(true);
      const now = feet.map(f => f.bone.getWorldPosition(new T.Vector3()));
      const low = now[0].y < now[1].y ? 0 : 1;
      // The lower foot carries the weight. Whatever it moves over the ground is slide.
      if (feet[low].at) {
        slid += Math.hypot(now[low].x - feet[low].at.x, now[low].z - feet[low].at.z);
        backward += now[low].z - feet[low].at.z;
        planted++;
      }
      feet.forEach((f, k) => { f.at = now[k]; });
      frames.push(JOINTS.flatMap(n => bones[n].getWorldPosition(p).sub(z.position).toArray()));
    }
    walked = z.position.z - from;
    return { slide: slid / walked, drift: backward / walked, walked, frames, z };
  }
  return { zombies, record, player, scene };
}

/** Mean joint distance (m) between two recordings, both by average pose and by range of motion. */
export function difference(a, b) {
  const stats = r => r.frames[0].map((_, k) => {
    let m = 0, s = 0;
    for (const f of r.frames) m += f[k];
    m /= r.frames.length;
    for (const f of r.frames) s += (f[k] - m) ** 2;
    return [m, Math.sqrt(s / r.frames.length)];
  });
  const A = a.stats ??= stats(a), B = b.stats ??= stats(b);
  let sum = 0;
  for (let j = 0; j < A.length; j += 3) {
    let pose = 0, motion = 0;
    for (let k = 0; k < 3; k++) { pose += (A[j + k][0] - B[j + k][0]) ** 2; motion += (A[j + k][1] - B[j + k][1]) ** 2; }
    sum += Math.sqrt(pose) + Math.sqrt(motion);
  }
  return sum / (A.length / 3);
}
