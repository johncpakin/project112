// node tools/blackwood/bake_grasps.mjs [gun ...]  →  src/weapons/viewmodel/grasps.js
// Every hold in the reloads, solved against the exported art. Points in mm in
// the prop's frame. f is where the fingers point, n where the palm faces, `at`
// the point that should sit `lead` mm ahead of the palm's centre.
import { writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { field, handModel, meshesOf, solve } from './grasp_solver.mjs';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SETTINGS } from '../../src/weapons/config.js';
import { sharedActor } from '../../src/weapons/viewmodel/blackwood.js';
import { partGeometry, splitIslands } from '../../src/weapons/viewmodel/props.js';
import { handles, loose } from '../../src/weapons/viewmodel/reloadParts.js';

// A magazine is held from the left: fingers run forward and wrap the front
// edge, the thumb crosses the back. `lean` follows the curve of the body.
const mag = (y, front, lean = 0, more = {}) => {
  const c = Math.cos(lean), s = Math.sin(lean);
  return { on: 'mag', f: [0.12, -s, -c], n: [1, 0, 0.1], at: [-17, y, front], lead: 21, ...more };
};
// Fingers hook the front of a handle on the left of the receiver.
const hook = ([x, y, z], more = {}) => ({ on: 'handle', f: [0.25, 0.42, -0.87], n: [1, -0.05, 0.1], at: [x, y, z], lead: 34, along: 16, gap: 0, ...more });

export const specs = {
  ak: {
    mag: mag(-78, -176, 0.42),
    rack: { on: 'handle', f: [0.86, 0, -0.5], n: [0, -1, -0.12], at: [40, 84, -104], lead: 40, along: 16, body: true },
  },
  m4a1: { mag: mag(-84, -166, 0.2), smack: { on: 'body', f: [0.05, 0.5, -0.86], n: [1, 0, 0], at: [-28, 66, -62], lead: 22, flat: true } },
  mp5: { mag: mag(-84, -152, 0.3), rack: hook([-34, 92, -169]), smack: { on: 'body', f: [0.35, 0.1, -0.93], n: [0.5, -0.86, 0], at: [-30, 101, -135], lead: 24, flat: true } },
  auto: { mag: mag(-62, -156, 0.16), pat: { on: 'mag', f: [0.45, 0, -0.9], n: [0, 1, 0.12], at: [0, -106, -132], lead: 0, flat: true }, rack: hook([-44, 91, -118]) },
  sniper: { mag: mag(-32, -152, 0.05, { along: -8 }), bolt: { on: 'handle', side: 'R', f: [-0.2, 0.35, -0.9], n: [-0.55, 0.8, 0], at: [54, 56, 14], lead: 30, along: 18 } },
  uzi: { mag: mag(-104, -11, 0, { lead: 19 }), rack: { on: 'handle', f: [0.72, 0, -0.7], n: [0.1, -1, 0], at: [0, 118, -26], lead: 40, along: 12, body: true } },
  p90: { mag: { on: 'mag', f: [0.86, 0, -0.5], n: [0.05, -1, 0], at: [22, 92, 92], lead: 26 } },
  pistol: {
    mag: { on: 'mag', f: [0.1, 0.12, -1], n: [1, 0, 0.05], at: [-10, -16, -15], lead: 21 },
    pat: { on: 'mag', f: [0.5, 0.05, -0.86], n: [0, 1, 0.2], at: [0, -54, 0], lead: 0, flat: true },
    rack: { on: 'slide', f: [0.72, 0.05, -0.69], n: [0.25, -0.97, 0], at: [19, 86, 14], lead: 34 },
  },
  ember: {
    mag: { on: 'mag', f: [0.1, 0.12, -1], n: [1, 0, 0.05], at: [-12, -16, -16], lead: 21 },
    pat: { on: 'mag', f: [0.5, 0.05, -0.86], n: [0, 1, 0.2], at: [0, -54, 0], lead: 0, flat: true },
    rack: { on: 'slide', f: [0.72, 0.05, -0.69], n: [0.25, -0.97, 0], at: [22, 96, 60], lead: 34 },
  },
  garand: { mag: { on: 'mag', f: [0.74, -0.25, -0.62], n: [0.2, -1, 0.1], at: [13, 25, 14], lead: 30, gap: 20 } },
  // Lying along the first two fingers with the thumb on top, nose forward.
  shell: { mag: { on: 'mag', f: [0.5, -0.05, -0.86], n: [0, 1, 0], at: [0, 0, 0], lead: 30, along: 20, fixed: -7, free: [null, null, [0.05, 0.3, 0.2], [0.15, 0.35, 0.25]] } },
};

const flat = [[-0.5, -0.86, -0.6], [-0.48, -0.86, -0.6], [-0.46, -0.84, -0.58], [-0.42, -0.8, -0.55]];
export async function setup(glove) {
  const loader = new GLTFLoader(), load = async (u) => (await loader.loadAsync('http://local/models/blackwood/' + u + '.glb')).scene;
  const actor = sharedActor(await load(glove), SETTINGS.vm);
  return { actor, load, hands: { L: handModel(actor, 'L'), R: handModel(actor, 'R') } };
}
export async function targets(id, load) {
  const out = {}, still = new T.Matrix4();
  const spare = loose[id];
  if (id === 'shell') return { mag: field([{ geometry: partGeometry('shell'), matrix: still }], 0.001) };
  const model = await load(id), motion = model.getObjectByName('Motion');
  out.mag = spare ? field([{ geometry: partGeometry(spare.part), matrix: still }], 0.001) : field(meshesOf(motion, model));
  out.slide = field(meshesOf(motion, model), 0.0015);
  const h = handles[id];
  let grab;
  if (h?.box) grab = meshesOf(splitIslands(model, h.box), model);
  else if (h) grab = [{ geometry: partGeometry(h.part), matrix: new T.Matrix4().makeScale(h.flip ? -1 : 1, 1, 1).setPosition(...h.at) }];
  const near = new T.Box3(new T.Vector3(-0.09, -0.09, -0.27), new T.Vector3(0.09, 0.2, 0.12));
  out.body = field(meshesOf(model), 0.0018, near);
  // The palm may rest on the receiver while the fingers take the handle.
  if (grab) { const both = field([...meshesOf(model), ...grab], 0.0018, near); out.handle = both; }
  return out;
}

async function bake(ids) {
  const table = { arms: {}, fingerless: {} };
  for (const glove of Object.keys(table)) {
    const { actor, load, hands } = await setup(glove);
    for (const id of ids) {
      const fields = await targets(id, load);
      table[glove][id] = {};
      for (const [name, spec] of Object.entries(specs[id])) {
        const s = spec.flat ? { ...spec, free: flat, thumb: [0.75, 0.1, -0.1, -0.1] } : spec;
        const { p, q, a, report } = solve(actor, hands[spec.side ?? 'L'], fields[spec.on], s);
        const r = (v, k) => v.map((x) => +x.toFixed(k));
        table[glove][id][name] = [r(p, 4), r(q, 4), r(a, 2)];
        const mm = (x) => (x * 1000).toFixed(1).padStart(5);
        console.log(glove.slice(0, 4), id.padEnd(6), name.padEnd(5), 'palm', mm(report.palm), '|', report.fingers.map((d) => d.map(mm).join('')).join(' |'));
      }
    }
  }
  return table;
}

// One worker per few guns. The guns do not depend on each other.
if (!isMainThread && workerData?.bake) parentPort.postMessage(await bake(workerData.bake));
else if (process.argv[1]?.endsWith('bake_grasps.mjs')) {
  const file = new URL('../../src/weapons/viewmodel/grasps.js', import.meta.url);
  const only = process.argv.slice(2), ids = only.length ? only : Object.keys(specs), lanes = Math.min(6, ids.length);
  const { grasps: old } = await import(file.href).catch(() => ({ grasps: { arms: {}, fingerless: {} } }));
  const done = await Promise.all(Array.from({ length: lanes }, (_, k) => new Promise((ok, bad) =>
    new Worker(new URL(import.meta.url), { workerData: { bake: ids.filter((_, i) => i % lanes === k) } }).on('message', ok).on('error', bad))));
  const body = ['arms', 'fingerless'].map((g) => {
    const guns = Object.assign({}, old[g], ...done.map((t) => t[g]));
    return `  ${g}: {\n` + Object.keys(specs).filter((id) => guns[id]).map((id) => `    ${id}: {\n` +
      Object.entries(guns[id]).map(([n, v]) => `      ${n}: ${JSON.stringify(v)},\n`).join('') + '    },\n').join('') + '  },\n';
  }).join('');
  writeFileSync(file, `// Generated by tools/blackwood/bake_grasps.mjs. Do not edit by hand.\n// Wrist position (m), wrist quaternion and 17 joint angles of each hold, in the\n// frame of the thing being held.\nexport const grasps = {\n${body}};\n`);
}
