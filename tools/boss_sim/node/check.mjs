globalThis.self = globalThis;
const ROOT = process.argv[2];
const THREE = await import(ROOT + '/node_modules/three/build/three.module.js');
const { GLTFLoader } = await import(ROOT + '/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
import fs from 'fs';
globalThis.createImageBitmap = undefined;
const files = process.argv.slice(3);
for (const f of files) {
  const buf = fs.readFileSync(f);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const origWarn = console.warn; console.warn = () => {}; const origErr = console.error; console.error = () => {};
  const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej)).catch(e => { console.error = origErr; throw e; });
  console.warn = origWarn; console.error = origErr;
  const scene = gltf.scene; scene.updateMatrixWorld(true);
  let sk = []; scene.traverse(o => { if (o.isSkinnedMesh) sk.push(o); });
  const box = () => { const b = new THREE.Box3(); for (const m of sk) { m.computeBoundingBox(); const bb = m.boundingBox.clone().applyMatrix4(m.matrixWorld); b.union(bb); } return b; };
  const fmt = b => `y ${b.min.y.toFixed(3)}..${b.max.y.toFixed(3)} x ${b.min.x.toFixed(2)}..${b.max.x.toFixed(2)} z ${b.min.z.toFixed(2)}..${b.max.z.toFixed(2)}`;
  console.log(f.split('/').pop(), 'skinned meshes', sk.length, 'bones', sk[0].skeleton.bones.length, 'clips', gltf.animations.map(c => c.name + ':' + c.duration.toFixed(2)).join(' '));
  console.log('  rest  ', fmt(box()), ' naive setFromObject', fmt(new THREE.Box3().setFromObject(scene)));
  const mixer = new THREE.AnimationMixer(scene);
  const want = (process.env.SHOTS || 'idle:0,idle:2,walk:0.5,walk:1.5,run:0.2,run:0.6,attack:1.067,scream:1.5,death:2.8,dying:3.3').split(',');
  for (const s of want) {
    const [n, t] = s.split(':'); const clip = gltf.animations.find(c => c.name === n); if (!clip) continue;
    mixer.stopAllAction(); const a = mixer.clipAction(clip); a.play(); mixer.setTime(parseFloat(t)); scene.updateMatrixWorld(true);
    console.log('  ' + s.padEnd(13), fmt(box()));
  }
}
