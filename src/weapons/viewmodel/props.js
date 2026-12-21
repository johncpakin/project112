// Loose parts a reload needs that the prop GLBs do not carry: spare magazines,
// shells, an en-bloc clip and charging handles. Metres, −Z toward the muzzle,
// +Y up, origin at the centre of the part. One vertex-coloured draw each.
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function kit() {
  const parts = [];
  const paint = (g, color) => {
    const c = new T.Color(color),
      flat = g.index ? g.toNonIndexed() : g,
      n = flat.attributes.position.count,
      rgb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(rgb, i * 3);
    flat.setAttribute('color', new T.BufferAttribute(rgb, 3));
    parts.push(flat);
  };
  const box = (w, h, d, x, y, z, c, r = 0.0018) =>
    paint(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)).translate(x, y, z), c);
  // Cylinder along the bore.
  const rod = (r0, r1, len, x, y, z, c, n = 18) =>
    paint(new T.CylinderGeometry(r0, r1, len, n).rotateX(-Math.PI / 2).translate(x, y, z), c);
  const across = (r, len, x, y, z, c, n = 18) =>
    paint(new T.CylinderGeometry(r, r, len, n).rotateZ(Math.PI / 2).translate(x, y, z), c);
  return { box, rod, across, done: () => mergeGeometries(parts) };
}

const steel = 0x59636b, dark = 0x23282c, brass = 0xc79a4c, copper = 0xb06a3c;

// A cartridge pointing at the muzzle.
function round(k, x, y, z, r, len) {
  k.rod(r, r, len * 0.66, x, y, z + len * 0.17, brass, 12);
  k.rod(r * 0.28, r * 0.72, len * 0.34, x, y, z - len * 0.33, copper, 12);
}

const makers = {
  pistolMag() {
    const k = kit();
    k.box(0.021, 0.092, 0.031, 0, 0, 0, steel);
    k.box(0.027, 0.009, 0.039, 0, -0.049, -0.001, dark, 0.003);
    for (let i = 0; i < 4; i++) k.box(0.0222, 0.0035, 0.0045, 0, -0.03 + i * 0.016, 0.007, brass, 0.0006);
    k.box(0.0215, 0.012, 0.022, 0, 0.044, 0.004, dark);
    round(k, 0, 0.05, -0.002, 0.0052, 0.028);
    return k.done();
  },
  emberCell() {
    const k = kit();
    k.box(0.024, 0.09, 0.033, 0, 0, 0, 0x33434e, 0.004);
    k.box(0.0252, 0.058, 0.013, 0, 0.004, 0, 0x74f2ff, 0.003);
    for (let i = 0; i < 3; i++) k.box(0.026, 0.004, 0.034, 0, -0.018 + i * 0.022, 0, dark, 0.001);
    k.box(0.029, 0.011, 0.041, 0, -0.049, 0, 0xbab9a7, 0.004);
    k.box(0.016, 0.006, 0.02, 0, 0.047, 0, 0xdb692f, 0.002);
    return k.done();
  },
  enbloc() {
    const k = kit();
    for (let row = 0; row < 4; row++)
      for (const s of [-1, 1]) round(k, s * 0.0058, -0.0185 + row * 0.0118 + (s > 0 ? 0.0045 : 0), 0, 0.0057, 0.082);
    for (const s of [-1, 1]) k.box(0.0018, 0.046, 0.034, s * 0.0125, 0, 0.02, steel, 0.0008);
    k.box(0.026, 0.05, 0.002, 0, 0, 0.0415, steel, 0.0009);
    return k.done();
  },
  // The spent en-bloc clip: just the spring steel.
  clip() {
    const k = kit();
    for (const s of [-1, 1]) k.box(0.0018, 0.046, 0.034, s * 0.0125, 0, 0, steel, 0.0008);
    k.box(0.026, 0.05, 0.002, 0, 0, 0.0205, steel, 0.0009);
    return k.done();
  },
  shell() {
    const k = kit();
    k.rod(0.0113, 0.0113, 0.05, 0, 0, -0.009, 0xb32e1e, 22);
    k.rod(0.0095, 0.0113, 0.003, 0, 0, -0.0355, 0x7e1d13, 22);
    k.rod(0.0116, 0.0116, 0.016, 0, 0, 0.0225, 0xc48c45, 22);
    k.rod(0.013, 0.013, 0.0024, 0, 0, 0.0315, 0xe5b674, 22);
    k.rod(0.0042, 0.0042, 0.001, 0, 0, 0.033, 0x71412a, 14);
    return k.done();
  },
  // Side charging handle. Its root sits against the receiver at x = 0.
  handle() {
    const k = kit();
    k.box(0.016, 0.009, 0.016, 0.006, 0, 0, steel);
    k.across(0.0072, 0.021, 0.022, 0, 0, dark);
    for (let i = 0; i < 3; i++) k.across(0.0077, 0.0016, 0.016 + i * 0.006, 0, 0, steel);
    return k.done();
  },
  // Turn-bolt. Origin on the bolt axis, knob out to the right and down.
  turnbolt() {
    const k = kit();
    k.rod(0.0085, 0.0085, 0.06, 0, 0, -0.012, 0x6b757c, 20);
    k.box(0.036, 0.0095, 0.012, 0.022, -0.002, 0.012, steel, 0.003);
    k.across(0.0105, 0.02, 0.046, -0.003, 0.012, dark, 20);
    k.across(0.0115, 0.004, 0.046, -0.003, 0.012, steel, 20);
    return k.done();
  },
};

const cache = new Map();
export function partGeometry(name) {
  if (!cache.has(name)) cache.set(name, makers[name]());
  return cache.get(name);
}
let finish;
export function part(name) {
  finish ??= new T.MeshStandardMaterial({ vertexColors: true, metalness: 0.42, roughness: 0.42 });
  const m = new T.Mesh(partGeometry(name), finish.clone());
  m.name = 'Reload_' + name;
  m.visible = false;
  return m;
}

// Separate a handle that was modelled as part of the static body. Connected
// islands that fit entirely inside the box move to their own geometry.
const splits = new WeakMap();
export function splitIslands(model, [min, max]) {
  // A teammate's copy may be cloned from a prop that was already separated.
  const done = model.getObjectByName('Reload_handle');
  if (done) {
    done.position.set(0, 0, 0);
    done.quaternion.identity();
    return done;
  }
  const box = new T.Box3(new T.Vector3(...min), new T.Vector3(...max));
  const group = new T.Group();
  group.name = 'Reload_handle';
  model.updateMatrixWorld(true);
  const toModel = new T.Matrix4(), inv = model.matrixWorld.clone().invert();
  const meshes = [];
  model.traverse((o) => { if (o.isMesh && !/^Reload_/.test(o.name)) meshes.push(o); });
  const attach = (geometry, mesh) => {
    const piece = new T.Mesh(geometry, mesh.material);
    piece.applyMatrix4(toModel.multiplyMatrices(inv, mesh.matrixWorld));
    group.add(piece);
  };
  for (const mesh of meshes) {
    let under = mesh;
    while (under && under.name !== 'Motion') under = under.parent;
    if (under) continue;
    const g = mesh.geometry, p = g.attributes.position, idx = g.index;
    const known = splits.get(g);
    if (known) {
      if (known.moved) { attach(known.moved, mesh); mesh.geometry = known.keep; }
      continue;
    }
    const parent = Int32Array.from({ length: p.count }, (_, i) => i);
    const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    // Exported seams duplicate vertices, so weld by position first.
    const seen = new Map();
    for (let i = 0; i < p.count; i++) {
      const key = Math.round(p.getX(i) * 2e5) + ',' + Math.round(p.getY(i) * 2e5) + ',' + Math.round(p.getZ(i) * 2e5);
      if (seen.has(key)) parent[find(i)] = find(seen.get(key)); else seen.set(key, i);
    }
    for (let i = 0; i < idx.count; i += 3) {
      const a = find(idx.getX(i));
      parent[find(idx.getX(i + 1))] = a;
      parent[find(idx.getX(i + 2))] = a;
    }
    toModel.multiplyMatrices(inv, mesh.matrixWorld);
    const outside = new Set(), v = new T.Vector3();
    for (let i = 0; i < p.count; i++)
      if (!box.containsPoint(v.fromBufferAttribute(p, i).applyMatrix4(toModel))) outside.add(find(i));
    const keep = [], moved = [];
    for (let i = 0; i < idx.count; i += 3)
      (outside.has(find(idx.getX(i))) ? keep : moved).push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
    if (!moved.length) { splits.set(g, {}); continue; }
    const take = (list) => {
      const c = new T.BufferGeometry();
      for (const [k, a] of Object.entries(g.attributes)) c.setAttribute(k, a);
      c.setIndex(list);
      return c;
    };
    const parts = { keep: take(keep), moved: take(moved) };
    splits.set(g, parts);
    attach(parts.moved, mesh);
    mesh.geometry = parts.keep;
  }
  model.add(group);
  return group;
}
