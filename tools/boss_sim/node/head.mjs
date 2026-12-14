globalThis.self = globalThis;
const ROOT = process.argv[2];
const THREE = await import(ROOT + '/node_modules/three/build/three.module.js');
const { GLTFLoader } = await import(ROOT + '/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
import fs from 'fs';
const m = JSON.parse(fs.readFileSync(ROOT + '/public/models/zombie.anims.json')).characters.boss;
const buf = fs.readFileSync(ROOT + '/public/models/zombie_boss.glb');
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
console.warn = () => {}; console.error = () => {};
const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
const scene = gltf.scene; scene.updateMatrixWorld(true);
let head; scene.traverse(o => { if (o.isBone && o.name.replace(/^mixamorig\d*[:_]?/, '') === 'Head') head = o; });
const c = head.localToWorld(new THREE.Vector3(...m.hitbox.headCenterInHeadBoneSpace));
console.log('head bone', head.name, 'centre via localToWorld', c.toArray().map(v => v.toFixed(3)), 'manifest rest', m.hitbox.headCenterRest);
const mixer = new THREE.AnimationMixer(scene);
for (const [n, t] of [['walk', 1.0], ['attack', 1.067], ['scream', 1.5]]) {
  mixer.stopAllAction(); const a = mixer.clipAction(gltf.animations.find(x => x.name === n)); a.play(); mixer.setTime(t); scene.updateMatrixWorld(true);
  const p = head.localToWorld(new THREE.Vector3(...m.hitbox.headCenterInHeadBoneSpace));
  console.log(n, t, 'head centre', p.toArray().map(v => v.toFixed(2)));
}
