// Weapon rig lab (dev only): load a first-person arms+gun GLB in three.js, pose any clip at any time,
// measure bones / skinned vertices, and render from a candidate eye point with marker dots.
// Open http://localhost:<port>/tools/weapons_lab.html and drive window.lab (tools/weapons_cdp.mjs).
// Everything is in the GLB's scene space (metres after the file's own root transforms).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const info = document.getElementById('info');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x3a4048);
scene.add(new THREE.HemisphereLight(0xdde6ff, 0x302820, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(-1, 2, -1.5); scene.add(sun);
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.005, 50);
camera.rotation.order = 'YXZ';
scene.add(camera);
const holder = new THREE.Group(); scene.add(holder);
const markerGroup = new THREE.Group(); scene.add(markerGroup);

const _v = new THREE.Vector3();
let gltf = null, mixer = null, action = null;
const arr = (v) => [+v.x.toFixed(5), +v.y.toFixed(5), +v.z.toFixed(5)];

function findNode(prefix) {
  let hit = null;
  gltf.scene.traverse((o) => { if (!hit && o.name === prefix) hit = o; });
  if (!hit) gltf.scene.traverse((o) => { if (!hit && o.name.startsWith(prefix)) hit = o; });
  return hit;
}
function skinned() { const out = []; gltf.scene.traverse((o) => { if (o.isSkinnedMesh || o.isMesh) out.push(o); }); return out; }
function dominantBone(mesh, i) {
  const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
  if (!si) return null;
  let best = 0, bi = 0;
  for (let c = 0; c < 4; c++) if (sw.getComponent(i, c) > best) { best = sw.getComponent(i, c); bi = si.getComponent(i, c); }
  return mesh.skeleton.bones[bi]?.name ?? null;
}

const lab = {
  THREE, get gltf() { return gltf; }, scene, camera, renderer, holder,
  async load(url) {
    if (gltf) holder.remove(gltf.scene);
    gltf = await new GLTFLoader().loadAsync(url);
    holder.add(gltf.scene);
    gltf.scene.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
    mixer = new THREE.AnimationMixer(gltf.scene);
    action = null;
    this.pose(gltf.animations[0]?.name, 0);
    const meshes = skinned().map((m) => ({ name: m.name, mat: m.material.name, verts: m.geometry.attributes.position.count, skinned: !!m.isSkinnedMesh }));
    const bones = [];
    skinned()[0]?.skeleton?.bones.forEach((b) => bones.push(b.name));
    return { clips: gltf.animations.map((a) => [a.name, +a.duration.toFixed(3)]), meshes, bones };
  },
  pose(clip, t = 0) {
    if (!clip) return;
    if (action) action.stop();
    action = mixer.clipAction(THREE.AnimationClip.findByName(gltf.animations, clip));
    action.play(); action.paused = false;
    action.time = t;
    mixer.update(0);
    gltf.scene.updateMatrixWorld(true);
    return t;
  },
  /** world transform of a node: position, quaternion and its local axes in world */
  world(name) {
    const o = findNode(name); if (!o) return null;
    o.updateWorldMatrix(true, false);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    o.matrixWorld.decompose(p, q, s);
    const ax = (x, y, z) => arr(new THREE.Vector3(x, y, z).applyQuaternion(q));
    return { name: o.name, p: arr(p), q: [q.x, q.y, q.z, q.w].map((v) => +v.toFixed(5)), s: arr(s), x: ax(1, 0, 0), y: ax(0, 1, 0), z: ax(0, 0, 1) };
  },
  dist(a, b) { const A = findNode(a), B = findNode(b); return +A.getWorldPosition(new THREE.Vector3()).distanceTo(B.getWorldPosition(_v)).toFixed(4); },
  /** skinned vertices (world) of meshes whose name matches `meshRe`, optionally only those dominated by a bone matching `boneRe` */
  verts(meshRe = '.', boneRe = null) {
    const out = []; const mr = new RegExp(meshRe), br = boneRe ? new RegExp(boneRe) : null;
    gltf.scene.updateMatrixWorld(true);
    for (const m of skinned()) {
      if (!mr.test(m.name)) continue;
      const n = m.geometry.attributes.position.count;
      for (let i = 0; i < n; i++) {
        if (br && !br.test(dominantBone(m, i) ?? '')) continue;
        m.getVertexPosition(i, _v); _v.applyMatrix4(m.matrixWorld);
        out.push(_v.clone());
      }
    }
    return out;
  },
  /** which bones dominate which meshes (vertex counts) */
  boneUse() {
    const res = {};
    for (const m of skinned()) {
      const c = {}; const n = m.geometry.attributes.position.count;
      for (let i = 0; i < n; i++) { const b = dominantBone(m, i); c[b] = (c[b] || 0) + 1; }
      res[m.name] = c;
    }
    return res;
  },
  bbox(meshRe = '.', boneRe = null, frame = null) {
    let pts = this.verts(meshRe, boneRe);
    if (frame) pts = this.toLocal(pts, frame);
    const b = new THREE.Box3().setFromPoints(pts);
    return { n: pts.length, min: arr(b.min), max: arr(b.max), size: arr(b.getSize(_v)) };
  },
  toLocal(pts, frame) {
    const o = findNode(frame); o.updateWorldMatrix(true, false);
    const inv = o.matrixWorld.clone().invert();
    return pts.map((p) => p.clone().applyMatrix4(inv));
  },
  /** slices along `axis` (0/1/2) in `frame`-local space: for each slice, bbox of the other two axes */
  profile(meshRe, boneRe, frame, axis = 2, step = 0.02) {
    const pts = frame ? this.toLocal(this.verts(meshRe, boneRe), frame) : this.verts(meshRe, boneRe);
    const k = ['x', 'y', 'z'][axis], o = ['x', 'y', 'z'].filter((a) => a !== k);
    let lo = Infinity, hi = -Infinity; for (const p of pts) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); }
    const rows = [];
    for (let a = lo; a < hi; a += step) {
      const s = pts.filter((p) => p[k] >= a && p[k] < a + step);
      if (!s.length) continue;
      const r = { [k]: +(a + step / 2).toFixed(4), n: s.length };
      for (const q of o) { r[q + 'min'] = +Math.min(...s.map((p) => p[q])).toFixed(4); r[q + 'max'] = +Math.max(...s.map((p) => p[q])).toFixed(4); }
      rows.push(r);
    }
    return rows;
  },
  /** camera at `eye` (world) with yaw/pitch/roll (rad, YXZ; yaw PI = looking down +Z) */
  view({ eye = [0, 0, 0], yaw = Math.PI, pitch = 0, roll = 0, fov = 70 } = {}) {
    camera.position.fromArray(eye);
    camera.rotation.set(pitch, yaw, roll, 'YXZ');
    camera.fov = fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    this.render();
    return true;
  },
  /** camera at `from` looking at `to` (world) */
  look(from, to, fov = 30) {
    camera.position.fromArray(from); camera.up.set(0, 1, 0); camera.lookAt(new THREE.Vector3().fromArray(to));
    camera.fov = fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    this.render();
    return true;
  },
  /** bone-local point -> world */
  localToWorld(frame, p) { const o = findNode(frame); o.updateWorldMatrix(true, false); return arr(new THREE.Vector3().fromArray(p).applyMatrix4(o.matrixWorld)); },
  /** marker dots at world points ([[x,y,z],..] or node names) */
  markers(list, color = 0xff2020, r = 0.004) {
    for (const p of list) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), new THREE.MeshBasicMaterial({ color, depthTest: false }));
      m.renderOrder = 99;
      if (typeof p === 'string') findNode(p).getWorldPosition(m.position); else m.position.fromArray(p);
      markerGroup.add(m);
    }
    this.render();
  },
  clearMarkers() { markerGroup.clear(); this.render(); },
  /** screen-space bbox (NDC, -1..1) of skinned vertices for the current view */
  ndcBox(meshRe = '.', boneRe = null) {
    const pts = this.verts(meshRe, boneRe).map((p) => p.project(camera));
    const b = new THREE.Box3().setFromPoints(pts.filter((p) => p.z < 1));
    return { min: arr(b.min), max: arr(b.max) };
  },
  project(p) { return arr(new THREE.Vector3().fromArray(p).project(camera)); },
  text(t) { info.textContent = t; },
  render() { renderer.render(scene, camera); },
};
window.lab = lab;
window.THREE = THREE;
lab.ready = true;
