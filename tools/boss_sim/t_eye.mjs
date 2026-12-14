import { boot, THREE } from './harness.mjs';
const H = await boot({ bossFile: 'real', game: false, trees: false });
const t = H.zombies.debug.bossTemplate();
let head; t.scene.traverse((o) => { if (o.isBone && /Head$/.test(o.name)) head = o; });
const inv = head.getWorldQuaternion(new THREE.Quaternion()).invert();
console.log('head', head.name, 'worldScale', head.getWorldScale(new THREE.Vector3()).toArray().map((v) => v.toFixed(3)));
console.log('model +Z in head-local', new THREE.Vector3(0, 0, 1).applyQuaternion(inv).toArray().map((v) => v.toFixed(2)));
console.log('model +Y in head-local', new THREE.Vector3(0, 1, 0).applyQuaternion(inv).toArray().map((v) => v.toFixed(2)));
console.log('headLocal', t.headLocal.toArray(), 'eyeSpots', t.eyeSpots.spots.map((v) => v.toArray().map((x) => x.toFixed(3))));
// head-weighted vertices: extent along local axes (rest pose)
const mesh = (() => { let m; t.scene.traverse((o) => { if (o.isSkinnedMesh) m = o; }); return m; })();
const hi = mesh.skeleton.bones.indexOf(head);
const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
const v = new THREE.Vector3(), mi = head.matrixWorld.clone().invert(); const pts = [];
for (let i = 0; i < si.count; i++) { for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === hi && sw.getComponent(i, k) > 0.6) { mesh.getVertexPosition(i, v); v.applyMatrix4(mesh.matrixWorld).applyMatrix4(mi); pts.push(v.clone()); break; } }
const box = new THREE.Box3().setFromPoints(pts);
console.log('head verts', pts.length, 'local box min', box.min.toArray().map((x) => x.toFixed(3)), 'max', box.max.toArray().map((x) => x.toFixed(3)));
process.exit(0);
