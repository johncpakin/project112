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

// The arm comes up from the lower left almost in line with a magazine, so the
// fingers climb it at a slant and wrap the front edge while the thumb crosses
// the back. `lean` follows the curve of the body.
const mag = (y, front, lean = 0, more = {}) => {
  const c = Math.cos(lean), s = Math.sin(lean);
  return { on: 'mag', f: [0.15, 0.7 * c - 0.7 * s, -0.7 * c - 0.7 * s], n: [0.93, 0, 0.36], at: [-17, y, front], lead: 21, ...more };
};
// Fingers hook the front of a handle on the left of the receiver.
const hook = ([x, y, z], more = {}) => ({ on: 'handle', f: [0.2, 0.78, -0.58], n: [0.88, -0.05, 0.45], at: [x, y, z], lead: 34, along: 16, gap: 0, ...more });

export const specs = {
  ak: {
    mag: mag(-78, -176, 0.42),
    rack: { on: 'handle', f: [0.74, 0.05, -0.67], n: [0, -1, -0.12], at: [40, 84, -104], lead: 40, along: 16, body: true },
  },
  m4a1: { mag: mag(-84, -166, 0.2), smack: { on: 'body', f: [0.1, 0.82, -0.56], n: [0.95, 0, 0.3], at: [-28, 66, -62], lead: 22, flat: true } },
  mp5: { mag: mag(-84, -152, 0.3), rack: hook([-34, 92, -169]), smack: { on: 'body', f: [0.72, 0.36, -0.6], n: [0.5, -0.86, 0], at: [-30, 101, -135], lead: 24, flat: true } },
  auto: { mag: mag(-62, -156, 0.16), pat: { on: 'mag', f: [0.85, 0, -0.52], n: [0, 1, 0.12], at: [0, -106, -132], lead: 0, flat: true }, rack: hook([-44, 91, -118]) },
  sniper: { mag: mag(-38, -152, 0.05, { along: -8, on: 'seated' }), bolt: { on: 'handle', side: 'R', f: [-0.2, 0.35, -0.9], n: [-0.55, 0.8, 0], at: [54, 56, 14], lead: 30, along: 18 } },
  uzi: { mag: mag(-108, -11, 0, { lead: 19, on: 'seated' }), rack: { on: 'handle', f: [0.9, 0.05, -0.42], n: [0.1, -1, 0], at: [0, 118, -26], lead: 40, along: 12, body: true } },
  p90: { mag: { on: 'seated', f: [0.96, 0, -0.28], n: [0.05, -1, 0], at: [22, 92, 92], lead: 26 } },
  pistol: {
    mag: { on: 'mag', f: [0.15, 0.68, -0.72], n: [0.9, 0, 0.42], at: [-10, -16, -15], lead: 21 },
    pat: { on: 'mag', f: [0.85, 0.02, -0.52], n: [0, 1, 0.2], at: [0, -54, 0], lead: 0, flat: true },
    rack: { on: 'body', f: [0.88, 0.2, -0.42], n: [0.25, -0.97, 0], at: [19, 86, 14], lead: 34 },
  },
  ember: {
    mag: { on: 'mag', f: [0.15, 0.68, -0.72], n: [0.9, 0, 0.42], at: [-12, -16, -16], lead: 21 },
    pat: { on: 'mag', f: [0.85, 0.02, -0.52], n: [0, 1, 0.2], at: [0, -54, 0], lead: 0, flat: true },
    rack: { on: 'body', f: [0.88, 0.2, -0.42], n: [0.25, -0.97, 0], at: [22, 96, 60], lead: 34 },
  },
  garand: { mag: { on: 'mag', f: [0.9, -0.1, -0.42], n: [0.2, -1, 0.1], at: [13, 25, 14], lead: 30, gap: 20 } },
  // By the rim, so the hand stays behind an open breech.
  breech: { mag: { on: 'mag', f: [0.2, 0, -0.98], n: [0, 1, 0], at: [0, 0, 20], lead: 40, along: 20, fixed: -7, free: [null, null, [0.1, 0.4, 0.25], [0.25, 0.5, 0.3]] } },
  // Lying along the first two fingers with the thumb on top, nose forward.
  shell: { mag: { on: 'mag', f: [0.5, -0.05, -0.86], n: [0, 1, 0], at: [0, 0, 0], lead: 30, along: 20, fixed: -7, free: [null, null, [0.05, 0.3, 0.2], [0.15, 0.35, 0.25]] } },
};

// Where the off hand lives between reloads. Fingers cross under the fore-end
// at a slant, so the forearm runs straight back to the elbow. `side` rolls the
// palm from underneath toward the left flank.
const under = (z, side = 0.32, more = {}) => ({ on: 'fore', f: [0.76, -0.05, -0.65], n: [side, 1, 0], at: [0, 40, z], lead: 2, ...more });
Object.assign(specs.ak, { support: under(-292) });
Object.assign(specs.m4a1, { support: under(-318, 0.75) });
Object.assign(specs.mp5, { support: under(-226, 0.4) });
Object.assign(specs.auto, { support: under(-312, 0.4) });
Object.assign(specs.sniper, { support: under(-300, 0.3) });
Object.assign(specs.garand, { support: under(-296, 0.3) });
specs.double = { support: under(-268, 0.25) };
specs.pump = { support: under(-326, 0.3) };
Object.assign(specs.uzi, { support: under(-150, 0.45) });
Object.assign(specs.p90, { support: { on: 'fore', f: [0.45, 0.3, -0.84], n: [0.88, 0.1, 0.47], at: [-20, -8, -172], lead: 20 } });
// Sidearms: the off hand closes over the firing hand's fingers.
for (const id of ['pistol', 'ember']) specs[id].support = { on: 'pair', f: [0.45, 0.28, -0.85], n: [0.88, 0.1, 0.46], at: [-30, -14, -46], lead: 22, press: 2.5 };

export async function setup(glove) {
  const loader = new GLTFLoader(), load = async (u) => (await loader.loadAsync('http://local/models/blackwood/' + u + '.glb')).scene;
  const actor = sharedActor(await load(glove), SETTINGS.vm);
  return { actor, load, hands: { L: handModel(actor, 'L'), R: handModel(actor, 'R') } };
}
// The firing hand as a solid, for the hand that wraps around it.
function skinOf(actor) {
  const out = [], v = new T.Vector3(), scene = actor.scene, parent = scene.parent;
  parent?.remove(scene);
  actor.right.position.set(0, 0, 0);
  actor.right.quaternion.identity();
  actor.pose('R', null);
  scene.updateMatrixWorld(true);
  actor.right.traverse((m) => {
    if (!m.isSkinnedMesh) return;
    const p = m.geometry.attributes.position, flat = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).toArray(flat, i * 3);
    const geometry = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(flat, 3));
    geometry.setIndex(m.geometry.index);
    out.push({ geometry, matrix: new T.Matrix4() });
  });
  parent?.add(scene);
  return out;
}
// `need` limits the work to some surfaces, for tests that use only one.
export async function targets(id, load, actor = null, need = ['mag', 'slide', 'body', 'handle', 'fore', 'pair']) {
  const out = {}, still = new T.Matrix4();
  const spare = loose[id];
  if (id === 'shell' || id === 'breech') return { mag: field([{ geometry: partGeometry('shell'), matrix: still }], 0.001) };
  const model = await load(id), motion = model.getObjectByName('Motion');
  if (need.includes('mag')) out.mag = spare ? field([{ geometry: partGeometry(spare.part), matrix: still }], 0.001) : field(meshesOf(motion, model));
  if (need.includes('slide')) out.slide = field(meshesOf(motion, model), 0.0015);
  const h = handles[id];
  let grab;
  if (h?.box) grab = meshesOf(splitIslands(model, h.box), model);
  else if (h) grab = [{ geometry: partGeometry(h.part), matrix: new T.Matrix4().makeScale(h.flip ? -1 : 1, 1, 1).setPosition(...h.at) }];
  if (specs[id].support && specs[id].support.on === 'fore' && need.includes('fore')) {
    const z = specs[id].support.at[2] / 1000;
    out.fore = field(meshesOf(model), 0.0015, new T.Box3(new T.Vector3(-0.07, -0.1, z - 0.11), new T.Vector3(0.07, 0.16, z + 0.12)));
  } else if (actor && specs[id].support?.on === 'pair' && need.includes('pair')) {
    out.pair = field([...meshesOf(model), ...skinOf(actor)], 0.0015, new T.Box3(new T.Vector3(-0.08, -0.1, -0.12), new T.Vector3(0.08, 0.06, 0.12)));
  }
  const near = new T.Box3(new T.Vector3(-0.09, -0.09, -0.27), new T.Vector3(0.09, 0.2, 0.12));
  if (need.includes('body')) out.body = field(meshesOf(model), 0.0018, near);
  // The palm may rest on the receiver while the fingers take the handle.
  if (grab && need.includes('handle')) { const both = field([...meshesOf(model), ...grab], 0.0018, near); out.handle = both; }
  if (need.includes('mag') && !spare) out.seated = field(meshesOf(model), 0.0015, new T.Box3().setFromObject(motion).expandByScalar(0.09));
  return out;
}

async function bake(ids) {
  const table = { arms: {}, fingerless: {} };
  for (const glove of Object.keys(table)) {
    const { actor, load, hands } = await setup(glove);
    for (const id of ids) {
      const fields = await targets(id, load, actor);
      table[glove][id] = {};
      for (const [name, spec] of Object.entries(specs[id])) {
        const s = spec.flat ? { ...spec, max: [-0.38, -0.66, -0.45], openThumb: true } : spec;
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
