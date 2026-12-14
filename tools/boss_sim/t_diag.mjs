import { boot, THREE, ROOT } from './harness.mjs';
const { rayZombie, proxiesFor } = await import(`${ROOT}/src/enemies/hitboxes.js`);
const H = await boot({ bossFile: 'real', game: false, trees: false });
const b = H.zombies.debug.spawnBoss({ x: 0, z: 30 });
const segDist = (p, a, c) => { const ab = c.clone().sub(a), t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1); return p.distanceTo(a.clone().addScaledVector(ab, t)); };
for (const [clip, t] of [['walk', 1.0], ['attack', 1.067], ['idle', 1]]) {
  b.mixer.stopAllAction(); b.current = null; b.play(clip, { fade: 0, loop: false, at: t }); b.mixer.update(0);
  b.root.updateMatrixWorld(true);
  const meshes = []; b.root.traverse((o) => { if (!o.isSkinnedMesh) return; const g = o.geometry, n = g.attributes.position.count, pos = new Float32Array(n * 3), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) { o.getVertexPosition(i, v); v.applyMatrix4(o.matrixWorld); pos.set([v.x, v.y, v.z], i * 3); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setIndex(g.index); meshes.push(new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ side: 2 }))); });
  const box = new THREE.Box3(); meshes.forEach((m) => { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox); });
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const prox = proxiesFor(b.template), rc = new THREE.Raycaster();
  const miss = {}, excess = {}; let total = 0;
  for (const dir of [new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(-0.7, 0, 0.7).normalize()]) {
    const right = new THREE.Vector3(-dir.z, 0, dir.x);
    for (let i = 0; i < 40; i++) for (let j = 0; j < 60; j++) {
      const o = c.clone().addScaledVector(right, (i / 39 - 0.5) * Math.max(size.x, size.z) * 1.15).setY(box.min.y + j / 59 * size.y * 1.05).addScaledVector(dir, -6);
      rc.set(o, dir);
      const mh = rc.intersectObjects(meshes, false)[0];
      if (!mh) continue; total++;
      const ph = rayZombie(rc.ray, b.bones, b.template.headRadius, b.scale, 50, prox, b.template.headOffset);
      if (ph) continue;
      // which proxy is nearest to the missed surface point, and by how much is it too thin
      let best = null, bd = 1e9;
      for (const [part, limb, na, nb, r] of prox) {
        const A = b.bones[na], B = b.bones[nb]; if (!A || !B) continue;
        const a = new THREE.Vector3().setFromMatrixPosition(A.matrixWorld), e = new THREE.Vector3().setFromMatrixPosition(B.matrixWorld);
        const d = segDist(mh.point, a, e) - (part === 'head' ? b.template.headRadius : r) * b.scale;
        if (d < bd) { bd = d; best = `${na}-${nb}`; }
      }
      (miss[best] ??= []).push(bd);
    }
  }
  console.log(`${clip}: rays hitting mesh ${total}`);
  for (const [k, v] of Object.entries(miss).sort((a, b) => b[1].length - a[1].length)) { v.sort((a, b) => a - b); console.log(`   ${k.padEnd(24)} missed ${String(v.length).padStart(4)}  gap median ${v[v.length >> 1].toFixed(3)} m  p80 ${v[Math.floor(v.length * 0.8)].toFixed(3)} m`); }
}
// bone rest lengths for reference
const names = ['Hips','Spine','Spine1','Spine2','Neck','Head','HeadTop_End','LeftArm','LeftForeArm','LeftHand','LeftUpLeg','LeftLeg','LeftFoot'];
console.log('proxy radii (template units):', JSON.stringify(proxiesFor(b.template).map((p) => [p[2], +p[4].toFixed(3)])));
process.exit(0);
