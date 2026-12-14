// Boss asset paths + hitbox coverage (mesh vs proxies, ray sampling on the posed skinned mesh).
import { boot, check, summary, THREE, overrides, ROOT } from './harness.mjs';
import fs from 'fs';
const { rayZombie, proxiesFor } = await import(`${ROOT}/src/enemies/hitboxes.js`);

const realBoss = fs.existsSync(`${ROOT}/public/models/zombie_boss.glb`);
console.log(`real models/zombie_boss.glb present: ${realBoss}`);

// ---------------------------------------------------------------- asset fallbacks
let H = await boot({ bossFile: 'models/camp/campfire.glb', game: false, trees: false });
check('static (unskinned) boss GLB -> fallback', H.zombies.bossInfo().model === 'fallback');
H = await boot({ bossFile: 'models/weapons/fps_pistol.glb', game: false, trees: false });
check('skinned GLB without the zombie clips -> fallback', H.zombies.bossInfo().model === 'fallback');
H = await boot({ bossFile: 'models/zombie.glb', game: false, trees: false });
const gi = H.zombies.bossInfo();
check('valid skinned GLB (ch10 stand-in) -> glb path', gi.model === 'glb', `scale ${gi.scale.toFixed(2)}, head r ${gi.headRadius.toFixed(3)}`);
{ // the glb path spawns + fights like the fallback
  const b = H.zombies.debug.spawnBoss({ x: 40, z: 54 });
  H.player.teleport(40, 40); H.player.god = true;
  H.step(4);
  check('glb-path boss walks / chases', ['chase', 'swipe', 'recover'].includes(b.state), b.state);
}

// late arrival: missing at boot, lands before the boss wave -> re-checked when the wave begins
H = await boot({ bossFile: 'missing', game: false, trees: false });
check('missing at boot -> fallback', H.zombies.bossInfo().model === 'fallback');
overrides.set('/models/zombie_boss.glb', fs.readFileSync(`${ROOT}/public/models/zombie.glb`));
H.zombies.startWaves({ maxWaves: 1, waves: [{ count: { shambler: 1 } }], anchor: { x: 0, z: 0 }, firstDelay: 0.1, boss: { wave: 1, now: true, anchor: { x: 0, z: 0 } } });
H.step(0.3);
await new Promise((r) => setTimeout(r, 300));
check('re-checked at the boss wave -> picks up the new GLB', H.zombies.bossInfo().glbLoaded === true);
H.zombies.stop(); H.zombies.despawnAll();

if (realBoss) {
  H = await boot({ bossFile: 'real', game: false, trees: false });
  const ri = H.zombies.bossInfo();
  console.log('REAL boss file:', JSON.stringify(ri));
}

// ---------------------------------------------------------------- hitbox coverage
function bakeStatic(root) {
  // posed skinned meshes -> static world-space meshes (fast raycasts)
  root.updateMatrixWorld(true);
  const out = [];
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const g = o.geometry, n = g.attributes.position.count, pos = new Float32Array(n * 3), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) { o.getVertexPosition(i, v); v.applyMatrix4(o.matrixWorld); pos.set([v.x, v.y, v.z], i * 3); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); if (g.index) sg.setIndex(g.index);
    out.push(new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
  });
  return out;
}
function coverage(zb, label, pose) {
  zb.root.updateMatrixWorld(true);
  const meshes = bakeStatic(zb.root);
  const box = new THREE.Box3(); meshes.forEach((m) => { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox); });
  const rc = new THREE.Raycaster();
  const s = zb.scale, tp = zb.template, proxies = proxiesFor(tp);
  let mesh = 0, both = 0, proxyOnly = 0, headMesh = 0, headProxy = 0;
  const views = [[0, 0, 1], [1, 0, 0], [0.7, 0, -0.7]];
  const size = box.getSize(new THREE.Vector3());
  const NX = 34, NY = 54;
  for (const [vx, vz] of views.map((v) => [v[0], v[2]])) {
    const dir = new THREE.Vector3(-vx, 0, -vz).normalize();
    const right = new THREE.Vector3(-dir.z, 0, dir.x);
    const c = box.getCenter(new THREE.Vector3());
    const W = Math.max(size.x, size.z) * 1.15, Hh = size.y * 1.08;
    for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
      const o = c.clone().addScaledVector(right, (i / (NX - 1) - 0.5) * W).setY(box.min.y + (j / (NY - 1)) * Hh).addScaledVector(dir, -6);
      rc.set(o, dir);
      const mh = rc.intersectObjects(meshes, false)[0];
      const ph = rayZombie(rc.ray, zb.bones, tp.headRadius, s, 50, proxies);
      const headZone = mh && mh.point.y > box.min.y + size.y * 0.86;
      if (mh) { mesh++; if (ph) both++; if (headZone) { headMesh++; if (ph?.part === 'head') headProxy++; } }
      else if (ph) proxyOnly++;
    }
  }
  const recall = both / mesh, air = proxyOnly / Math.max(1, both + proxyOnly);
  console.log(`  ${label.padEnd(26)} ${pose.padEnd(14)} height ${size.y.toFixed(2)} m  mesh-hit rays covered by proxies ${(recall * 100).toFixed(0)} %  proxy hits off the mesh ${(air * 100).toFixed(0)} %  head-zone -> 'head' ${(headProxy / Math.max(1, headMesh) * 100).toFixed(0)} %`);
  return { recall, air, height: size.y };
}
function pose(zb, clip, t) {
  zb.mixer.stopAllAction(); zb.current = null;
  const a = zb.play(clip, { fade: 0, loop: false, at: t });
  a.paused = false; zb.mixer.update(0);
}

const results = {};
for (const [label, file] of [['fallback boss (deadman)', 'missing'], ...(realBoss ? [['REAL zombie_boss.glb', 'real']] : [])]) {
  H = await boot({ bossFile: file, game: false, trees: false });
  const b = H.zombies.debug.spawnBoss({ x: 0, z: 30 });
  for (const [clip, t] of [['walk', 1.0], ['attack', 1.067], ['bite_2', 0.8]]) {
    pose(b, clip, t);
    results[`${label}/${clip}`] = coverage(b, label, `${clip}@${t}`);
  }
}
// baseline: a regular deadman
H = await boot({ bossFile: 'missing', game: false, trees: false });
const reg = H.zombies.spawn(0, 30, { type: 'shambler', character: 'deadman', scale: 1 });
for (const [clip, t] of [['walk', 1.0], ['attack', 1.067]]) { pose(reg, clip, t); results[`regular/${clip}`] = coverage(reg, 'regular deadman (baseline)', `${clip}@${t}`); }

const fb = results['fallback boss (deadman)/walk'];
check('fallback boss walk height (hunched) 2.2-3 m', fb.height > 2.2 && fb.height < 3.1, fb.height.toFixed(2));
check('boss proxies cover >= 80 % of rays that hit its mesh (walk)', fb.recall >= 0.8, (fb.recall * 100).toFixed(0) + ' %');
check('boss coverage within 5 pts of a regular zombie', Math.abs(fb.recall - results['regular/walk'].recall) < 0.05);

summary();
process.exit(process.exitCode ?? 0);
