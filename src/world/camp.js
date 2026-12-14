// The camp at the end of the trail. Loads public/models/camp/{camp.json, camp.glb, campfire.glb};
// if anything is missing or fails, warns once and builds a simple procedural placeholder camp so the
// game always boots. The camp is rotated so one of its entrances faces the incoming trail, its json
// colliders are transformed to world space, and the campfire gets the animated FX + firelight.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mulberry32 } from './noise.js';
import { createFireFX } from './fire.js';
import { lanternGeometries, lanternMaterials, LANTERN_COLOR } from './trailProps.js';
import { createGlowSprites } from './glow.js';

// Dev aid: ?camp=placeholder forces the procedural fallback camp.
const BASE = (() => {
  try { if (new URLSearchParams(window.location.search).get('camp') === 'placeholder') return '/models/camp-missing/'; } catch { /* non-browser */ }
  return '/models/camp/';
})();
export const FIRE_SHADOW_LAYER = 5;

function withTimeout(p, ms, what) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out`)), ms))]);
}

/** Starts loading immediately; resolves to { json, camp, campfire, error } (never rejects). */
export function loadCampAssets() {
  const jsonP = fetch(BASE + 'camp.json')
    .then((r) => (r.ok && (r.headers.get('content-type') || '').includes('json') ? r.json() : Promise.reject(new Error('camp.json missing'))))
    .then((j) => {
      if (!(j && typeof j.radius === 'number' && Array.isArray(j.colliders))) throw new Error('camp.json malformed');
      return j;
    });
  const loader = new GLTFLoader();
  const glb = (name) => withTimeout(loader.loadAsync(BASE + name), 45000, name).then((g) => g.scene);
  const all = jsonP.then((json) => Promise.all([json, glb('camp.glb'), glb('campfire.glb').catch((e) => { console.warn('[world/camp] campfire.glb unavailable, using a procedural fire ring:', e.message); return null; })]));
  return {
    json: jsonP.catch(() => null),
    all: all.then(([json, camp, campfire]) => ({ json, camp, campfire, error: null }))
      .catch((error) => ({ json: null, camp: null, campfire: null, error })),
  };
}

/** Camp-local -> world rotation angle so local entrance `e` points along world direction `u`. */
function facingAngle(e, u) { return Math.atan2(u.x, u.z) - Math.atan2(e.x, e.z); }

/** The local entrance that faces the incoming trail: the widest, ties -> the +Z one. */
function trailEntrance(json) {
  let entrance = { x: 0, z: 1 };
  if (json?.entrances?.length) {
    entrance = [...json.entrances].sort((a, b) => ((b.minWidth ?? 0) - (a.minWidth ?? 0)) || (b.z - a.z))[0];
  }
  return entrance;
}

/** Camp 1's yaw for a given camp.json + trail approach direction (used by the network planner). */
export function campYaw(json, approach) { return facingAngle(trailEntrance(json), approach); }

export function createCamp({ scene, settings, layout, getHeightAt, assets, colliders, raycastTargets, props, fog }) {
  const { camp: L } = layout;
  const group = new THREE.Group();
  group.name = 'camp';
  const centre = new THREE.Vector3(L.x, getHeightAt(L.x, L.z), L.z);
  const approach = new THREE.Vector3(L.approachX, 0, L.approachZ).normalize();
  const json = assets.camp ? assets.json : null;

  // Which local entrance faces the trail: the widest, ties -> the +Z one.
  const entrance = trailEntrance(json);
  const yaw = facingAngle(entrance, approach);
  group.position.copy(centre);
  group.rotation.y = yaw;
  group.updateMatrixWorld(true);
  const toWorld = (x, z) => new THREE.Vector3(x, 0, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(centre);

  const fireLocal = json?.fire ?? { x: 0, y: 0, z: 0 };
  const firePos = toWorld(fireLocal.x, fireLocal.z);
  firePos.y = getHeightAt(firePos.x, firePos.z) + (fireLocal.y || 0);
  const stats = { source: assets.camp ? 'glb' : 'placeholder', colliders: 0 };

  const prepare = (root, { fireShadow = true } = {}) => {
    root.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const transparent = mats.some((m) => m.transparent);
      for (const m of mats) m.side = THREE.DoubleSide;   // cloth / thin walls
      o.castShadow = !transparent;
      o.receiveShadow = true;
      if (fireShadow && !transparent) o.layers.enable(FIRE_SHADOW_LAYER);
      raycastTargets.push(o);
    });
  };

  if (assets.camp) {
    prepare(assets.camp);
    group.add(assets.camp);
    for (const c of json.colliders) {
      const w = toWorld(c.x, c.z);
      colliders.push({ x: +w.x.toFixed(3), z: +w.z.toFixed(3), radius: c.radius });
      stats.colliders++;
    }
  } else {
    stats.colliders += buildPlaceholderCamp(group, props, colliders, toWorld, raycastTargets, settings);
  }

  // Campfire model (or a procedural ring of stones + logs).
  if (assets.campfire) {
    const cf = assets.campfire;
    cf.position.set(fireLocal.x, 0, fireLocal.z);
    prepare(cf, { fireShadow: false });  // the light sits inside it — it must not shadow itself
    group.add(cf);
  } else {
    group.add(buildFireRing(props, fireLocal, raycastTargets));
  }
  // Fire ring collider (don't walk through the fire).
  colliders.push({ x: +firePos.x.toFixed(3), z: +firePos.z.toFixed(3), radius: 0.85 });
  stats.colliders++;

  // Procedural touches: a rope strung across the trail-facing entrance between two posts with two
  // hanging lanterns (a lit gate you see from the last stretch of trail) + log seats round the fire.
  const extras = buildGateAndSeats(group, props, entrance, json, colliders, toWorld, raycastTargets, fog, scene);
  stats.colliders += extras.colliders;

  scene.add(group);
  group.updateMatrixWorld(true);
  const fire = createFireFX({ scene, position: firePos, settings, fog, flameY: 0.1 });

  const radius = L.radius;
  return {
    group,
    position: centre.clone(),
    radius,
    triggerRadius: +(json ? Math.min(json.radius + 1, radius - 2) : radius - 4).toFixed(2),
    fire: fire.base.clone(),
    fireLight: fire.light,
    yaw,
    stats,
    update(dt, t, camera, renderer) {
      fire.update(t, camera, renderer);
      extras.update?.();
    },
  };
}

// ---------------------------------------------------------------- procedural pieces
function buildFireRing(props, at, raycastTargets) {
  const g = new THREE.Group();
  g.position.set(at.x, 0, at.z);
  const n = 10;
  const rocks = new THREE.InstancedMesh(props.rocks[1], props.rockMat, n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const s = 0.2 + (i % 3) * 0.03;
    q.setFromEuler(e.set(0, a * 3.1, 0));
    m.compose(new THREE.Vector3(Math.cos(a) * 0.72, -0.02, Math.sin(a) * 0.72), q, new THREE.Vector3(s, s * 0.9, s));
    rocks.setMatrixAt(i, m);
  }
  rocks.castShadow = true; rocks.receiveShadow = true;
  rocks.computeBoundingSphere();
  g.add(rocks);
  const logs = new THREE.InstancedMesh(props.log.geometry, props.logMats, 4);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    q.setFromEuler(e.set(0, a, 0.5, 'YXZ'));
    m.compose(new THREE.Vector3(Math.cos(a) * 0.22, 0.12, -Math.sin(a) * 0.22), q, new THREE.Vector3(0.12, 0.35, 0.35));
    logs.setMatrixAt(i, m);
  }
  logs.castShadow = true;
  logs.computeBoundingSphere();
  g.add(logs);
  raycastTargets.push(rocks, logs);
  return g;
}

function tentGeometry(w, l, h) {
  // A-frame: two sloped roof panels + back gable; front left open.
  const hw = w / 2, hl = l / 2;
  const v = [
    // left panel
    -hw, 0, -hl, 0, h, -hl, 0, h, hl,   -hw, 0, -hl, 0, h, hl, -hw, 0, hl,
    // right panel
    hw, 0, -hl, hw, 0, hl, 0, h, hl,    hw, 0, -hl, 0, h, hl, 0, h, -hl,
    // back gable
    -hw, 0, -hl, hw, 0, -hl, 0, h, -hl,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

function buildPlaceholderCamp(group, props, colliders, toWorld, raycastTargets, settings) {
  const rng = mulberry32(settings.look.seed + 4100);
  let count = 0;
  const canvas = new THREE.MeshStandardMaterial({ color: 0x4a4a36, roughness: 0.95, side: THREE.DoubleSide });
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b5236, roughness: 0.9 });
  const add = (mesh) => {
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.layers.enable(FIRE_SHADOW_LAYER);
    group.add(mesh); raycastTargets.push(mesh);
  };
  // Three tents in an arc facing the fire (local -Z side + sides), doors toward the centre.
  for (const t of [{ ang: -Math.PI / 2, r: 7 }, { ang: -Math.PI / 2 + 2.1, r: 7 }, { ang: -Math.PI / 2 - 2.1, r: 7 }]) {
    const x = Math.cos(t.ang) * t.r, z = Math.sin(t.ang) * t.r;
    const tent = new THREE.Mesh(tentGeometry(2.8, 3.6, 2.1), canvas);
    tent.position.set(x, 0, z);
    tent.rotation.y = Math.atan2(-x, -z) + Math.PI;  // open front (+Z local) toward the fire
    add(tent);
    // Colliders along both side walls + back.
    const fwd = new THREE.Vector3(Math.sin(tent.rotation.y), 0, Math.cos(tent.rotation.y));
    const side = new THREE.Vector3(fwd.z, 0, -fwd.x);
    for (const k of [-1.2, 0, 1.2]) {
      for (const sgn of [-1, 1]) {
        const w = toWorld(x + side.x * 1.15 * sgn + fwd.x * k, z + side.z * 1.15 * sgn + fwd.z * k);
        colliders.push({ x: w.x, z: w.z, radius: 0.45 }); count++;
      }
    }
    const b = toWorld(x - fwd.x * 1.7, z - fwd.z * 1.7);
    colliders.push({ x: b.x, z: b.z, radius: 0.8 }); count++;
  }
  // Crates.
  for (let i = 0; i < 4; i++) {
    const a = 0.8 + i * 1.6 + rng() * 0.3, r = 9 + rng() * 1.5;
    const s = 0.55 + rng() * 0.3;
    const crate = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), wood);
    crate.position.set(Math.cos(a) * r, s / 2, Math.sin(a) * r);
    crate.rotation.y = rng() * 3;
    add(crate);
    const w = toWorld(crate.position.x, crate.position.z);
    colliders.push({ x: w.x, z: w.z, radius: s * 0.7 }); count++;
  }
  return count;
}

function buildGateAndSeats(group, props, entrance, json, colliders, toWorld, raycastTargets, fog, scene) {
  let count = 0;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  // Entrance frame (camp-local): along = towards the entrance from the centre, side = perpendicular.
  const el = Math.hypot(entrance.x, entrance.z) || 1;
  const ax = entrance.x / el, az = entrance.z / el;
  const sx = az, sz = -ax;
  const rimR = json ? json.radius - 0.6 : 12;
  const halfGap = json ? Math.min(2.6, (entrance.minWidth ?? 4.8) / 2 + 0.3) : 2.6;
  const postH = 2.5;
  const postGeo = new THREE.CylinderGeometry(0.07, 0.09, postH, 7).translate(0, postH / 2, 0);
  const posts = new THREE.InstancedMesh(postGeo, props.logMats[0], 2);
  const ends = [];
  [-1, 1].forEach((sgn, i) => {
    const x = ax * rimR + sx * halfGap * sgn, z = az * rimR + sz * halfGap * sgn;
    q.setFromEuler(e.set(sgn * 0.04, 0, sgn * 0.05));
    m.compose(new THREE.Vector3(x, -0.25, z), q, new THREE.Vector3(1, 1, 1));
    posts.setMatrixAt(i, m);
    ends.push(new THREE.Vector3(x + sgn * 0.05 * sx, postH - 0.35, z + sgn * 0.05 * sz));
    const w = toWorld(x, z);
    colliders.push({ x: +w.x.toFixed(3), z: +w.z.toFixed(3), radius: 0.14 }); count++;
  });
  posts.castShadow = true; posts.receiveShadow = true;
  posts.computeBoundingSphere();
  posts.layers.enable(FIRE_SHADOW_LAYER);
  group.add(posts);
  raycastTargets.push(posts);

  // Sagging rope.
  const sag = 0.45;
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const p = ends[0].clone().lerp(ends[1], t);
    p.y -= sag * 4 * t * (1 - t);
    pts.push(p);
  }
  const ropeCurve = new THREE.CatmullRomCurve3(pts);
  const rope = new THREE.Mesh(new THREE.TubeGeometry(ropeCurve, 24, 0.012, 4), new THREE.MeshStandardMaterial({ color: 0x3a3226, roughness: 1 }));
  rope.castShadow = false;
  group.add(rope);

  // Two lanterns hanging off the rope.
  const { frame, glass, glassCentreY } = lanternGeometries();
  const mats = lanternMaterials();
  const frameMesh = new THREE.InstancedMesh(frame, mats.metal, 2);
  const glassMesh = new THREE.InstancedMesh(glass, mats.glass, 2);
  const glowItems = [];
  [0.33, 0.67].forEach((t, i) => {
    const p = ropeCurve.getPoint(t);
    q.setFromEuler(e.set(0, i * 1.3, 0.04 * (i ? 1 : -1)));
    m.compose(p, q, new THREE.Vector3(1, 1, 1));
    frameMesh.setMatrixAt(i, m);
    glassMesh.setMatrixAt(i, m);
    glassMesh.setColorAt(i, LANTERN_COLOR);
    const wp = p.clone().add(new THREE.Vector3(0, glassCentreY, 0)).applyMatrix4(group.matrixWorld);
    glowItems.push({ pos: wp, size: 1.1, color: [0.95, 0.45, 0.13], seed: 0.4 + i * 0.3, fogScale: 0.75 });
  });
  for (const mesh of [frameMesh, glassMesh]) { mesh.computeBoundingSphere(); group.add(mesh); }
  frameMesh.castShadow = true;
  const glow = createGlowSprites({ scene, fog, name: 'campGateGlow', flicker: 0.1, items: glowItems });

  // Log seats round the fire, between the tents and the entrance lanes.
  const seats = new THREE.InstancedMesh(props.log.geometry, props.logMats, 3);
  const base = Math.atan2(az, ax);
  for (let i = 0; i < 3; i++) {
    const a = base + (i * 2 * Math.PI) / 3 + Math.PI / 3 * 0.55;
    const r = 2.55;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    // Log axis tangential: local +X along (cos yaw, -sin yaw) == (-sin a, cos a)
    const yaw = Math.atan2(-Math.cos(a), -Math.sin(a));
    q.setFromEuler(e.set(0, yaw, 0, 'YXZ'));
    m.compose(new THREE.Vector3(x, 0.12, z), q, new THREE.Vector3(0.28, 0.52, 0.52));
    seats.setMatrixAt(i, m);
    for (const k of [-0.55, 0, 0.55]) {
      const w = toWorld(x - Math.sin(a) * k, z + Math.cos(a) * k);
      colliders.push({ x: +w.x.toFixed(3), z: +w.z.toFixed(3), radius: 0.3 }); count++;
    }
  }
  seats.castShadow = true; seats.receiveShadow = true;
  seats.layers.enable(FIRE_SHADOW_LAYER);
  seats.computeBoundingSphere();
  group.add(seats);
  raycastTargets.push(seats);
  return { colliders: count, update() { glow.update(); } };
}
