// Presses fingertips onto our own gun. The donor's fingers were wrapped around another gun's shapes, so each
// tip moves to the nearest point of the slice of our part it is reaching for.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as T from 'three';
import { read, stage } from '../weapons_packs_build.mjs';
import { partGeometry } from '../../src/weapons/viewmodel/props.js';
import { loose } from '../../src/weapons/viewmodel/reloadParts.js';

const V = T.Vector3;
/** Vertices of the prop, split into the Motion part and the rest, in prop space. */
export function propPoints(id) {
  const file = fileURLToPath(new URL(`../../public/models/blackwood/${id}.glb`, import.meta.url));
  if (!existsSync(file)) throw new Error('no prop ' + id);
  const g = read(file);
  g.json.animations ??= [];
  const S = stage(g), out = { body: [], moving: [] };
  S.top.updateMatrixWorld(true);
  g.json.nodes.forEach((n, i) => {
    if (n.mesh === undefined) return;
    let o = S.nodes[i];
    while (o && o.name !== 'Motion') o = o.parent;
    const list = o ? out.moving : out.body;
    for (const p of g.json.meshes[n.mesh].primitives) {
      const a = g.get(p.attributes.POSITION).data, idx = p.indices === undefined ? null : g.get(p.indices).data;
      const at = (k) => new V().fromArray(a, k * 3).applyMatrix4(S.nodes[i].matrixWorld);
      // Long flat triangles have no vertices in the middle, so sample their edges too.
      for (let k = 0; k < (idx ? idx.length : a.length / 3); k += 3) {
        const t = [0, 1, 2].map((c) => at(idx ? idx[k + c] : k + c));
        for (let c = 0; c < 3; c++) { const b = t[(c + 1) % 3], m = Math.min(24, Math.ceil(t[c].distanceTo(b) / 0.006)); for (let s = 0; s < m; s++) list.push(t[c].clone().lerp(b, s / m)); }
      }
    }
  });
  const L = loose[id];
  if (L) {
    const g2 = partGeometry(L.part).attributes.position, R = new T.Matrix4().makeRotationX(L.lean).setPosition(...L.seat);
    out.loose = Array.from({ length: g2.count }, (_, k) => new V().fromBufferAttribute(g2, k).applyMatrix4(R));
  }
  return out;
}
/** A long part described by the rectangle it fills at every step along `axis`. */
export function slices(points, axis, keep = () => true, step = 0.004) {
  const [u, v] = ['x', 'y', 'z'].filter((k) => k !== axis), map = new Map();
  for (const p of points) {
    if (!keep(p)) continue;
    const k = Math.round(p[axis] / step), r = map.get(k) ?? [1, -1, 1, -1];
    map.set(k, [Math.min(r[0], p[u]), Math.max(r[1], p[u]), Math.min(r[2], p[v]), Math.max(r[3], p[v])]);
  }
  const ks = [...map.keys()].sort((a, b) => a - b);
  return { axis, u, v, step, at(x) {
    if (!ks.length) return null;
    const k = Math.min(ks.at(-1), Math.max(ks[0], Math.round(x / step))), out = [1, -1, 1, -1];
    for (let d = -2; d <= 2; d++) { const r = map.get(k + d); if (r) for (let c = 0; c < 4; c++) out[c] = c % 2 ? Math.max(out[c], r[c]) : Math.min(out[c], r[c]); }
    return out[0] > out[1] ? null : out;
  } };
}
/** Nearest point on the surface grown by `pad`. */
export function press(shape, p, pad) {
  const r = shape.at(p[shape.axis]);
  if (!r) return p.clone();
  const lo = [r[0] - pad, r[2] - pad], hi = [r[1] + pad, r[3] + pad], c = [p[shape.u], p[shape.v]];
  const inside = c[0] > lo[0] && c[0] < hi[0] && c[1] > lo[1] && c[1] < hi[1], out = p.clone();
  if (!inside) { out[shape.u] = Math.min(hi[0], Math.max(lo[0], c[0])); out[shape.v] = Math.min(hi[1], Math.max(lo[1], c[1])); return out; }
  const d = [c[0] - lo[0], hi[0] - c[0], c[1] - lo[1], hi[1] - c[1]], k = d.indexOf(Math.min(...d));
  out[k < 2 ? shape.u : shape.v] = [lo[0], hi[0], lo[1], hi[1]][k];
  return out;
}
/** Bend a finger so its tip reaches `goal`. `joints` are world matrices, edited in place. */
export function bend(joints, tip, goal, limit = 0.6) {
  const pos = joints.map((m) => new V().setFromMatrixPosition(m)), end = tip.clone(), q = new T.Quaternion(), used = joints.map(() => 0);
  for (let pass = 0; pass < 12 && end.distanceTo(goal) > 0.0005; pass++) for (let j = joints.length - 1; j >= 0; j--) {
    const a = end.clone().sub(pos[j]), b = goal.clone().sub(pos[j]);
    q.setFromUnitVectors(a.normalize(), b.normalize());
    let angle = 2 * Math.acos(Math.min(1, q.w));
    const room = Math.max(0, limit - used[j]), share = Math.min(1, room / Math.max(1e-6, angle)) * 0.6;
    q.slerp(new T.Quaternion(), 1 - share);
    used[j] += angle * share;
    const R = new T.Matrix4().makeTranslation(pos[j]).multiply(new T.Matrix4().makeRotationFromQuaternion(q)).multiply(new T.Matrix4().makeTranslation(pos[j].clone().negate()));
    for (let k = j; k < joints.length; k++) { joints[k].premultiply(R); pos[k].setFromMatrixPosition(joints[k]); }
    end.applyMatrix4(R);
  }
  return end;
}
