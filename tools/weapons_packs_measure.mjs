// Print a pack's gun in its own bone frame: which way it points, its size, and the top edge along the barrel.
//   node tools/weapons_packs_measure.mjs public/models/weapons/packs/mp5.glb <gun bone prefix> [mesh regex]
import * as T from 'three';
import { read, stage } from './weapons_packs_build.mjs';
const [, , file, bone, re = '.'] = process.argv;
const g = read(file), S = stage(g), { json } = g;
S.pose('idle', 0);
const gun = S.nodes.find((o) => o.name.startsWith(bone)), inv = gun.matrixWorld.clone().invert();
const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((a) => new T.Vector3(...a).transformDirection(gun.matrixWorld));
const pick = (dir) => axes.map((a, i) => [Math.abs(a.dot(dir)), i, Math.sign(a.dot(dir))]).sort((a, b) => b[0] - a[0])[0];
const F = pick(new T.Vector3(0, 0, 1)), U = pick(new T.Vector3(0, 1, 0)), R = [0, 1, 2].find((i) => i !== F[1] && i !== U[1]);
console.log('forward', 'xyz'[F[1]], F[2], F[0].toFixed(3), ' up', 'xyz'[U[1]], U[2], U[0].toFixed(3), ' unit', new T.Vector3().setFromMatrixScale(gun.matrixWorld).x.toFixed(4), 'm', 'world', gun.getWorldPosition(new T.Vector3()).toArray().map((v) => v.toFixed(3)).join());
const pts = [], m = new T.Matrix4(), v = new T.Vector3(), sum = new T.Vector3();
json.nodes.forEach((n, i) => {
  if (n.mesh === undefined || !new RegExp(re).test(json.meshes[n.mesh].name) || /glove|sleeve|cloth|hand|arm|body_0$/i.test(json.meshes[n.mesh].name.replace(/^(Deagle|Box001).*/, ''))) return;
  for (const p of json.meshes[n.mesh].primitives) {
    const P = g.get(p.attributes.POSITION).data, sk = n.skin === undefined ? null : json.skins[n.skin];
    const J = sk && g.get(p.attributes.JOINTS_0).data, W = sk && g.get(p.attributes.WEIGHTS_0), ib = sk && g.get(sk.inverseBindMatrices).data;
    for (let k = 0; k < P.length / 3; k++) {
      if (!sk) sum.fromArray(P, k * 3).applyMatrix4(S.nodes[i].matrixWorld);
      else {
        let b = 0;
        for (let c = 1; c < 4; c++) if (W.data[k * 4 + c] > W.data[k * 4 + b]) b = c;
        const j = J[k * 4 + b];
        if (/hand|finger|thumb|arm|bone_/i.test(S.nodes[sk.joints[j]].name)) continue;
        m.fromArray(ib, j * 16).premultiply(S.nodes[sk.joints[j]].matrixWorld);
        sum.fromArray(P, k * 3).applyMatrix4(m);
      }
      v.copy(sum).applyMatrix4(inv);
      const a = v.toArray();
      pts.push([a[F[1]] * F[2], a[U[1]] * U[2], a[R]]);
    }
  }
});
const lo = Math.min(...pts.map((p) => p[0])), hi = Math.max(...pts.map((p) => p[0])), n = 36, step = (hi - lo) / n;
console.log('side axis', 'xyz'[R], 'length', lo.toFixed(4), hi.toFixed(4));
for (let i = 0; i < n; i++) {
  const s = pts.filter((p) => p[0] >= lo + i * step && p[0] <= lo + (i + 1) * step);
  if (!s.length) continue;
  const top = s.reduce((a, b) => (b[1] > a[1] ? b : a)), low = Math.min(...s.map((p) => p[1])), side = s.map((p) => p[2]);
  console.log((lo + (i + 0.5) * step).toFixed(4), 'top', top[1].toFixed(4), 'at', top[0].toFixed(4), 'side', top[2].toFixed(4), 'low', low.toFixed(4), 'width', Math.min(...side).toFixed(4), Math.max(...side).toFixed(4));
}
