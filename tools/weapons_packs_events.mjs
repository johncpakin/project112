// When does each moving part leave and return to its place on the gun?
//   node tools/weapons_packs_events.mjs FILE GUN CLIP PART [PART ...]
import * as T from 'three';
import { read, stage } from './weapons_packs_build.mjs';
const [, , file, gun, clip, ...parts] = process.argv;
const S = stage(read(file)), find = (n) => S.nodes.find((o) => o.name.startsWith(n)), G = find(gun);
const at = (o) => new T.Vector3().setFromMatrixPosition(G.matrixWorld.clone().invert().multiply(o.matrixWorld)).multiplyScalar(new T.Vector3().setFromMatrixScale(G.matrixWorld).x * 1000);
S.pose('idle', 0);
const rest = parts.map((p) => at(find(p))), d = S.duration(clip), rows = [];
for (let t = 0; t <= d + 1e-6; t += 1 / 30) { S.pose(clip, t); rows.push([t, ...parts.map((p, i) => at(find(p)).distanceTo(rest[i]))]); }
console.log('##', file.split('/').pop(), clip, d.toFixed(3));
parts.forEach((p, i) => {
  const out = [];
  let away = false;
  rows.forEach((r) => { const now = r[i + 1] > 4; if (now !== away) { out.push((now ? 'leaves ' : 'home ') + r[0].toFixed(2)); away = now; } });
  const peak = rows.reduce((a, b) => (b[i + 1] > a[i + 1] ? b : a));
  console.log('  ', p, out.join(', '), `| furthest ${peak[i + 1].toFixed(0)} mm at ${peak[0].toFixed(2)}`);
});
