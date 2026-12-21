// How deep the off hand sinks into the gun over whole reloads, and how far the
// wrist is asked to bend. node tools/blackwood/motion_check.mjs [gun,gun] [take]
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BLACKWOOD } from '../../src/weapons/defs/blackwood.js';
import { SETTINGS } from '../../src/weapons/config.js';
import { createBlackwoodViewModel } from '../../src/weapons/viewmodel/blackwood.js';
import { partGeometry } from '../../src/weapons/viewmodel/props.js';
import { loose } from '../../src/weapons/viewmodel/reloadParts.js';
import { setup } from './bake_grasps.mjs';
import { field, meshesOf } from './grasp_solver.mjs';

export const takesOf = (r) => (r.type === 'shell' ? { full: r.full, single: r.single, one: r.one?.[0] } : { tactical: r.tactical, empty: r.empty });
const loader = new GLTFLoader();
let shared;

export async function bench(id, cell = 0.002) {
  const { actor, load, hands } = await (shared ??= setup('arms'));
  const art = await load(id), motion = art.getObjectByName('Motion');
  const still = new T.Matrix4();
  const solids = { motion: field(meshesOf(motion, art), cell) };
  motion.removeFromParent();
  solids.body = field(meshesOf(art), cell, new T.Box3(new T.Vector3(-0.09, -0.12, -0.42), new T.Vector3(0.09, 0.2, 0.16)));
  const spare = loose[id]?.part;
  if (spare) solids.spare = field([{ geometry: partGeometry(spare), matrix: still }], cell);
  const def = BLACKWOOD.find((d) => d.id === id);
  const vm = createBlackwoodViewModel(def, await loader.loadAsync('http://local/' + def.url), SETTINGS, actor);
  const play = vm.debug.rig.reload, skin = [...hands.L.points].map(([bone, l]) => {
    const thin = [];
    for (let i = 0; i < l.length; i += 9) thin.push(l[i], l[i + 1], l[i + 2]);
    return [bone, thin];
  });
  const inv = new T.Matrix4(), toPose = new T.Matrix4(), m = new T.Matrix4(), moving = new T.Matrix4();
  function pose(spec, t) {
    vm.update(0, { ads: 0, reload: { spec, t, clipT: t, last: true, cycle: 0 } });
    vm.mount.updateMatrixWorld(true);
  }
  /** Deepest point per part of the hand at time t, in metres. */
  function depth(spec, t, each) {
    pose(spec, t);
    toPose.copy(vm.debug.pose.matrixWorld).invert();
    const list = [[solids.body, null], [solids.motion, (play.motion.updateMatrix(), moving.copy(play.motion.matrix).invert())]];
    if (solids.spare && play.mag.visible) { play.mag.updateMatrix(); list.push([solids.spare, play.mag.matrix.clone().invert()]); };
    let worst = 0;
    for (const [bone, l] of skin) {
      let d = 0.03;
      for (const [sdf, frame] of list) {
        m.multiplyMatrices(toPose, bone.matrixWorld);
        if (frame) m.premultiply(frame);
        const e = m.elements;
        for (let i = 0; i < l.length; i += 3) {
          const x = l[i], y = l[i + 1], z = l[i + 2];
          const q = sdf(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
          if (q < d) d = q;
        }
      }
      each?.(bone.name.replace('_L', ''), d);
      if (-d > worst) worst = -d;
    }
    return worst;
  }
  return { def, vm, play, actor, depth, pose };
}

if (process.argv[1]?.endsWith('motion_check.mjs')) {
  const ids = (process.argv[2] ?? BLACKWOOD.map((d) => d.id).join(',')).split(',');
  for (const id of ids) {
    const b = await bench(id), takes = takesOf(b.def.reload);
    for (const [name, spec] of Object.entries(takes)) {
      if (!spec || (process.argv[3] && process.argv[3] !== name)) continue;
      const end = spec.lastDuration ?? spec.duration, part = {};
      let bend = 0, at = 0, over = 0, n = 0;
      for (let t = 0; t <= end; t += 1 / 30) {
        b.depth(spec, t, (k, d) => { if (-d > (part[k]?.[0] ?? 0.004)) part[k] = [-d, t]; });
        const a = b.actor.flex.bend('L') * 57.3;
        n++;
        if (a > 35) over++;
        if (a > bend) { bend = a; at = t; }
      }
      console.log(id.padEnd(7), name.padEnd(8), `wrist ${bend.toFixed(0)}° @${at.toFixed(2)}, over 35° ${((100 * over) / n).toFixed(0)}% |`,
        Object.entries(part).sort((x, y) => y[1][0] - x[1][0]).slice(0, 5).map(([k, [d, t]]) => `${k} ${(d * 1000).toFixed(0)}mm@${t.toFixed(2)}`).join(', '));
    }
  }
}
