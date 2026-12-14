// ===================================================================================================
// DEV FALLBACK (Lane C2) — stand-in camps 2 + 3 and their trails, used ONLY while the world does not yet
// provide world.camps / world.trails (docs/OVERNIGHT.md "World contract for camps"). It synthesises the
// exact contract shapes so src/game can be built and tested before Lane C1's world lands:
//   - a Generator Camp: a generator box + two floodlight poles (PointLights) + a string of bulbs,
//     features.generator.setRunning(bool) drives them; features.lights lists them.
//   - a Military Camp: a sandbag ring with a primitive mounted gun rig (yawPivot / pitchPivot / muzzle / eye)
//     and three belt crates (features.gun, features.ammoCrates).
//   - trails: camp 1 -> generator (long, winding), camp 1 -> military (short), generator <-> military.
// Everything is deterministic (own RNG, never Math.random) and placed relative to camp 1 inside the map.
// The game switches to the real world automatically (src/game/campaign.js) when world.camps/trails exist.
// ===================================================================================================
import * as THREE from 'three';
import { createPolyTrail } from './trail.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function heightFn(world) { return (x, z) => { const h = world.getHeightAt?.(x, z); return Number.isFinite(h) ? h : 0; }; }

/** Winding polyline from a to b: a big sideways arc (amp, signed) + small wiggles. ~1 m spacing. */
function windingTrail(world, a, b, { amp = 8, wiggle = 3, phase = 0 } = {}) {
  const H = heightFn(world);
  const half = (world.size ?? 300) / 2 - 6;
  const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
  const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
  const n = Math.max(8, Math.ceil(L * 1.3));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const s = t * L;
    const ease = Math.min(1, t * 6, (1 - t) * 6); // straight into / out of the camps
    const lat = amp * Math.sin(Math.PI * t) + wiggle * Math.sin(s / 9 + phase) * ease;
    let x = a.x + ux * s + nx * lat, z = a.z + uz * s + nz * lat;
    x = THREE.MathUtils.clamp(x, -half, half); z = THREE.MathUtils.clamp(z, -half, half);
    pts.push(new THREE.Vector3(x, H(x, z), z));
  }
  return createPolyTrail(pts, 3);
}

function ribbon(world, trail, color = 0x3a2e22) {
  // flat dirt strip a few cm above the terrain so the stand-in trail can be followed by eye
  const H = heightFn(world);
  const pos = [], idx = [];
  const w = 1.3;
  const step = 1.5;
  let k = 0;
  for (let s = 0; s <= trail.length; s += step, k++) {
    const p = trail.sample(s);
    const nx = -p.dirZ, nz = p.dirX;
    for (const side of [-1, 1]) {
      const x = p.x + nx * w * side, z = p.z + nz * w * side;
      pos.push(x, H(x, z) + 0.04, z);
    }
    if (k > 0) { const i = (k - 1) * 2; idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0, side: THREE.DoubleSide }));
  m.receiveShadow = true;
  m.name = 'devTrail';
  return m;
}

function marker(world, x, z, color) {
  // short glowing post every ~22 m (stand-in for C1's lanterns)
  const H = heightFn(world);
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.2, 6), new THREE.MeshStandardMaterial({ color: 0x2b241c, roughness: 0.9 }));
  post.position.y = 0.6;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  lamp.position.y = 1.25;
  g.add(post, lamp);
  g.position.set(x, H(x, z), z);
  return g;
}

/** Remove world colliders inside a circle (dev camps stand in the forest; the trees there become walk-through). */
function clearColliders(world, x, z, r) {
  const cols = world.colliders;
  if (!Array.isArray(cols)) return 0;
  let n = 0;
  for (let i = cols.length - 1; i >= 0; i--) {
    const c = cols[i];
    if (c?.devKeep) continue;
    if (Math.hypot(c.x - x, c.z - z) < r) { cols.splice(i, 1); n++; }
  }
  return n;
}

function pickSites(world, c1, arriveDir, spawn, trail1) {
  const half = (world.size ?? 300) / 2;
  const fwd = Math.atan2(arriveDir.x, arriveDir.z);
  const ok = (p, margin) => Math.abs(p.x) < half - margin && Math.abs(p.z) < half - margin &&
    Math.hypot(p.x - spawn.x, p.z - spawn.z) > 60 && trail1.closest(p.x, p.z).dist > 28;
  for (const margin of [30, 22, 16]) {
    let best = null;
    for (let D = 95; D >= 70; D -= 12.5) {
      for (let ag = -160; ag <= -20; ag += 10) {
        const a1 = fwd + ag * Math.PI / 180;
        const g = { x: c1.x + Math.sin(a1) * D, z: c1.z + Math.cos(a1) * D };
        if (!ok(g, margin)) continue;
        for (let am = 20; am <= 160; am += 10) {
          const a2 = fwd + am * Math.PI / 180;
          const m = { x: c1.x + Math.sin(a2) * D, z: c1.z + Math.cos(a2) * D };
          if (!ok(m, margin)) continue;
          const sep = Math.hypot(g.x - m.x, g.z - m.z);
          if (sep < 70) continue;
          const score = Math.min(sep, 130) + 25 * (Math.cos(ag * Math.PI / 180) + Math.cos(am * Math.PI / 180)) + D * 0.2;
          if (!best || score > best.score) best = { g, m, score };
        }
      }
    }
    if (best) return best;
  }
  // last resort: either side of camp 1, clamped
  const cl = (v) => THREE.MathUtils.clamp(v, -half + 20, half - 20);
  const rx = Math.cos(fwd), rz = -Math.sin(fwd);
  return { g: { x: cl(c1.x - rx * 70), z: cl(c1.z - rz * 70) }, m: { x: cl(c1.x + rx * 70), z: cl(c1.z + rz * 70) } };
}

// ------------------------------------------------------------------ generator camp stand-in
function buildGeneratorCamp(world, scene, pos, faceAngle) {
  const H = heightFn(world);
  const group = new THREE.Group();
  group.name = 'devGeneratorCamp';
  group.position.set(pos.x, H(pos.x, pos.z), pos.z);
  group.rotation.y = faceAngle;
  scene.add(group);
  const toWorld = (lx, lz) => new THREE.Vector3(lx, 0, lz).applyAxisAngle(new THREE.Vector3(0, 1, 0), faceAngle).add(new THREE.Vector3(pos.x, 0, pos.z));
  const ground = (v) => { v.y = H(v.x, v.z); return v; };

  // generator: body + exhaust + panel light
  const genLocal = { x: 3.5, z: -3 };
  const gen = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.95, 0.85), new THREE.MeshStandardMaterial({ color: 0x3e5032, roughness: 0.6, metalness: 0.4 }));
  body.position.y = 0.6;
  const skid = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.12, 1.0), new THREE.MeshStandardMaterial({ color: 0x23251f, roughness: 0.8, metalness: 0.5 }));
  skid.position.y = 0.06;
  const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.6, 6), new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.5, metalness: 0.8 }));
  pipe.position.set(-0.45, 1.3, 0.2);
  const panelMat = new THREE.MeshBasicMaterial({ color: 0x331100, toneMapped: false });
  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.02), panelMat);
  panel.position.set(0.35, 0.75, 0.435);
  gen.add(body, skid, pipe, panel);
  gen.position.set(genLocal.x, 0, genLocal.z);
  group.add(gen);
  // fuel drums
  const drumMat = new THREE.MeshStandardMaterial({ color: 0x6b2a1c, roughness: 0.55, metalness: 0.5 });
  for (const [x, z] of [[5.2, -2.4], [5.4, -3.4], [-6, 4]]) {
    const d = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.88, 12), drumMat);
    d.position.set(x, 0.44, z); group.add(d);
  }

  // floodlight poles + string bulbs
  const lights = [];
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2a2a28, roughness: 0.7, metalness: 0.6 });
  const lampOn = new THREE.Color(0xfff1d0).multiplyScalar(6), lampOff = new THREE.Color(0x15130f);
  const lampMats = [];
  for (const [lx, lz, aim] of [[-7, -6, 0.75], [7, 6, -2.4]]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 5.2, 8), poleMat);
    pole.position.set(lx, 2.6, lz);
    const headMat = new THREE.MeshBasicMaterial({ color: lampOff.clone(), toneMapped: false });
    lampMats.push(headMat);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.35, 0.25), headMat);
    head.position.set(lx, 5.1, lz); head.rotation.y = aim;
    group.add(pole, head);
    const light = new THREE.PointLight(0xffe7c0, 0, 30, 1.6);
    light.position.set(lx * 0.8, 4.8, lz * 0.8);
    light.castShadow = false;
    group.add(light);
    lights.push({ position: ground(toWorld(lx, lz)), light, on: 28 });
  }
  const bulbs = [];
  const bulbGeo = new THREE.SphereGeometry(0.06, 6, 4);
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const x = -6 + t * 12, z = 5 - t * 2, y = 2.5 - Math.sin(t * Math.PI) * 0.6;
    const m = new THREE.MeshBasicMaterial({ color: lampOff.clone(), toneMapped: false });
    const b = new THREE.Mesh(bulbGeo, m);
    b.position.set(x, y, z);
    group.add(b);
    bulbs.push(m);
  }
  // tents (simple ridge tents)
  const tentMat = new THREE.MeshStandardMaterial({ color: 0x4a4636, roughness: 0.95, side: THREE.DoubleSide });
  for (const [x, z, r] of [[-5, -5, 0.6], [-6.5, 1.5, 1.6], [2, 6.5, -0.3]]) {
    const t = new THREE.Mesh(new THREE.ConeGeometry(1.6, 1.6, 4, 1, true), tentMat);
    t.position.set(x, 0.8, z); t.rotation.y = r + Math.PI / 4; t.scale.set(1, 1, 1.5);
    group.add(t);
  }
  group.traverse((o) => { if (o.isMesh) { o.castShadow = !(o.material?.isMeshBasicMaterial); o.receiveShadow = true; } });

  const genPos = ground(toWorld(genLocal.x, genLocal.z));
  const colliders = [{ x: genPos.x, z: genPos.z, radius: 0.85, name: 'generator', devKeep: true }];
  const generator = {
    position: genPos,
    object3d: gen,
    running: true,
    setRunning(on) {
      on = !!on;
      generator.running = on;
      for (const l of lights) l.light.intensity = on ? l.on : 0;
      for (const m of lampMats) m.color.copy(on ? lampOn : lampOff);
      for (const m of bulbs) m.color.copy(on ? new THREE.Color(0xffc27a).multiplyScalar(3) : lampOff);
      panelMat.color.setHex(on ? 0x55ff66 : 0x331100);
    },
    _dev: true,
  };
  generator.setRunning(true);
  return { group, generator, lights, colliders };
}

// ------------------------------------------------------------------ military camp stand-in (gun rig from primitives)
function buildMilitaryCamp(world, scene, pos, faceAngle, { clutter = true } = {}) {
  const H = heightFn(world);
  const group = new THREE.Group();
  group.name = 'devMilitaryCamp';
  const gy = H(pos.x, pos.z);
  group.position.set(pos.x, gy, pos.z);
  group.rotation.y = faceAngle; // local -Z = the killing field
  scene.add(group);
  const Y = new THREE.Vector3(0, 1, 0);
  const toWorld = (lx, lz) => new THREE.Vector3(lx, 0, lz).applyAxisAngle(Y, faceAngle).add(new THREE.Vector3(pos.x, 0, pos.z));
  const ground = (v) => { v.y = H(v.x, v.z); return v; };

  const sandMat = new THREE.MeshStandardMaterial({ color: 0x6d6148, roughness: 1 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x23261f, roughness: 0.45, metalness: 0.85 });
  const olive = new THREE.MeshStandardMaterial({ color: 0x3b4429, roughness: 0.7, metalness: 0.3 });

  // emplacement: a horseshoe of sandbags in front of the gun (gun at local (0, -4))
  const emp = new THREE.Group();
  emp.position.set(0, 0, -4);
  group.add(emp);
  const bagGeo = new THREE.BoxGeometry(0.62, 0.26, 0.36);
  for (let row = 0; row < 3; row++) {
    for (let i = -6; i <= 6; i++) {
      const a = (i / 6) * 1.55 + (row % 2) * 0.06;
      const r = 1.55;
      const b = new THREE.Mesh(bagGeo, sandMat);
      b.position.set(Math.sin(a) * r, 0.13 + row * 0.25, -Math.cos(a) * r);
      b.rotation.y = -a;
      emp.add(b);
    }
  }
  // tripod + gun
  const tripod = new THREE.Group();
  for (let k = 0; k < 3; k++) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 1.15, 6), metal);
    const a = k * 2.094 + 0.5;
    leg.position.set(Math.sin(a) * 0.3, 0.52, -Math.cos(a) * 0.3 - 0.2);
    leg.rotation.set(Math.cos(a) * 0.35, 0, Math.sin(a) * 0.35);
    tripod.add(leg);
  }
  emp.add(tripod);
  const yawPivot = new THREE.Group();
  yawPivot.name = 'gunYaw';
  yawPivot.position.set(0, 1.08, -0.2);
  emp.add(yawPivot);
  const pitchPivot = new THREE.Group();
  pitchPivot.name = 'gunPitch';
  yawPivot.add(pitchPivot);
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 0.75), olive);
  receiver.position.set(0, 0, 0.05);
  const cover = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.5), metal);
  cover.position.set(0, 0.09, 0.0);
  const jacket = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.8, 10), metal);
  jacket.rotation.x = Math.PI / 2; jacket.position.set(0, 0.0, -0.7);
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.4, metalness: 0.9, emissive: 0x000000 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.55, 8), barrelMat);
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.0, -1.35);
  barrel.name = 'gunBarrel';
  const grips = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.05), metal);
  grips.position.set(0, -0.02, 0.48);
  const handleL = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.14, 6), olive);
  handleL.position.set(-0.15, -0.06, 0.5);
  const handleR = handleL.clone(); handleR.position.x = 0.15;
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.24), olive);
  box.position.set(-0.17, -0.1, -0.05);
  // rear sight + front post (lined up with the eye)
  const rear = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.01), metal); rear.position.set(0, 0.14, 0.25);
  const front = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.09, 0.012), metal); front.position.set(0, 0.08, -1.0);
  pitchPivot.add(rear, front);
  pitchPivot.add(receiver, cover, jacket, barrel, grips, handleL, handleR, box);
  const muzzle = new THREE.Object3D();
  muzzle.name = 'gunMuzzle';
  muzzle.position.set(0, 0, -1.64);
  pitchPivot.add(muzzle);
  const eye = new THREE.Object3D();
  eye.name = 'gunEye';
  eye.position.set(0, 0.34, 1.0);
  pitchPivot.add(eye);

  if (clutter) {
  // camp clutter: two tents, crates, a wrecked truck box, a watch post
  const tentMat = new THREE.MeshStandardMaterial({ color: 0x40472f, roughness: 0.95, side: THREE.DoubleSide });
  for (const [x, z, r] of [[-7, 4, 0.2], [6, 5, -0.4]]) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.8, 4.2), tentMat);
    t.position.set(x, 0.9, z); t.rotation.y = r; group.add(t);
  }
  const truck = new THREE.Group();
  const cab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.8, 1.8), olive); cab.position.set(0, 1.2, -2.2);
  const bed = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.0, 3.6), olive); bed.position.set(0, 0.95, 0.6);
  truck.add(cab, bed); truck.position.set(-9, 0, -6); truck.rotation.set(0, 0.5, 0.08); group.add(truck);
  const post = new THREE.Mesh(new THREE.BoxGeometry(1.6, 3.2, 1.6), new THREE.MeshStandardMaterial({ color: 0x3a3024, roughness: 0.9 }));
  post.position.set(8.5, 1.6, -4); group.add(post);

  }
  // belt crates (one belt each) near the gun
  const crates = [];
  const crateMat = new THREE.MeshStandardMaterial({ color: 0x47502f, roughness: 0.65, metalness: 0.35 });
  for (const [x, z, r] of [[-2.6, -1.2, 0.3], [2.5, -0.8, -0.2], [0.4, 1.6, 0.9]]) {
    const c = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 0.3), crateMat);
    c.position.set(x, 0.16, z); c.rotation.y = r; group.add(c);
    crates.push({ position: ground(toWorld(x, z)), object3d: c });
  }
  group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  group.updateMatrixWorld(true);

  const gunPos = ground(toWorld(0, -4 + 0.95));
  const colliders = [];
  // sandbag horseshoe colliders (world space)
  for (let i = -6; i <= 6; i += 2) {
    const a = (i / 6) * 1.55;
    const p = toWorld(Math.sin(a) * 1.55, -4 - Math.cos(a) * 1.55);
    colliders.push({ x: p.x, z: p.z, radius: 0.42, name: 'sandbags', devKeep: true });
  }
  if (clutter) for (const [x, z, r] of [[-7, 4, 2.1], [6, 5, 2.1], [8.5, -4, 1.1], [-9, -6, 1.8]]) { const p = toWorld(x, z); colliders.push({ x: p.x, z: p.z, radius: r, devKeep: true }); }
  const gun = {
    position: gunPos,
    yawPivot, pitchPivot, muzzle, eye,
    yawCenter: wrap(faceAngle),   // world yaw, camera convention (forward = (-sin, -cos)); local -Z of the group
    yawRange: THREE.MathUtils.degToRad(62),
    pitchRange: THREE.MathUtils.degToRad(16),
    barrel,
    _dev: true,
  };
  return { group, gun, crates, colliders, fieldDir: { x: -Math.sin(faceAngle), z: -Math.cos(faceAngle) } };
}

/**
 * DEV FALLBACK for a real Military Camp that has no features.gun yet: a sandbag emplacement + primitive gun rig +
 * three belt crates at `pos`, the field (gun's -Z) along `faceAngle` (camera-yaw convention). Returns
 * { gun, ammoCrates } in the contract shapes. Removed as soon as the world's camp has its own gun.
 */
export function buildStandInGun(world, scene, pos, faceAngle) {
  // pos = where the gun should sit; the builder puts the gun 4 m in front of its group origin
  const ox = pos.x + Math.sin(faceAngle) * 4, oz = pos.z + Math.cos(faceAngle) * 4;
  const m = buildMilitaryCamp(world, scene, { x: ox, z: oz }, faceAngle, { clutter: false });
  if (Array.isArray(world.colliders)) world.colliders.push(...m.colliders);
  m.group.name = 'devStandInGun';
  return { gun: m.gun, ammoCrates: m.crates, group: m.group };
}

/**
 * Build the stand-in camps 2/3 + trails relative to camp 1. Returns { camps: [gen, mil], trails: [...] }
 * in the world-contract shapes (camp 1 + trail 1 are added by the caller).
 */
export function buildDevWorld(world, ctx, camp1, trail1) {
  const scene = ctx.scene;
  const H = heightFn(world);
  const spawn = world.spawn ?? { x: 0, z: 0 };
  const end = trail1.sample(trail1.length);
  const c1 = camp1.position;
  const ad = { x: c1.x - end.x, z: c1.z - end.z };
  const al = Math.hypot(ad.x, ad.z) || 1;
  ad.x /= al; ad.z /= al;
  const { g, m } = pickSites(world, c1, ad, spawn, trail1);
  const R1 = (camp1.radius ?? 11) + 3;

  const dirTo = (a, b) => { const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1; return { x: dx / l, z: dz / l }; };
  const exitPoint = (c, d, r) => ({ x: c.x + d.x * r, z: c.z + d.z * r });

  // generator camp faces where its trail arrives from; military faces AWAY from camp 1 (field beyond)
  const dG = dirTo(c1, g), dM = dirTo(c1, m);
  const genFace = Math.atan2(-dG.x, -dG.z) + Math.PI * 0.15;
  const milFace = Math.atan2(-dM.x, -dM.z); // local -Z (field) points away from camp 1
  const devGen = buildGeneratorCamp(world, scene, g, genFace);
  const devMil = buildMilitaryCamp(world, scene, m, milFace);

  const mkCamp = (id, name, p, extra) => ({
    id, name, kind: id,
    position: new THREE.Vector3(p.x, H(p.x, p.z), p.z),
    radius: 12, triggerRadius: 15, fire: null,
    entrances: [], features: {}, _dev: true, ...extra,
  });
  const genCamp = mkCamp('generator', 'Blackwood Generator Camp', g, {
    features: { generator: devGen.generator, lights: devGen.lights },
  });
  const milCamp = mkCamp('military', 'Checkpoint Echo', m, {
    features: { gun: devMil.gun, ammoCrates: devMil.crates },
  });
  // military entrances: the two flank gaps (left / right of the emplacement, toward the field)
  {
    const f = devMil.fieldDir, rx = -f.z, rz = f.x;
    milCamp.entrances = [
      { x: m.x + rx * 11 + f.x * 2, z: m.z + rz * 11 + f.z * 2 },
      { x: m.x - rx * 11 + f.x * 2, z: m.z - rz * 11 + f.z * 2 },
    ];
    milCamp.fieldDir = f;
  }
  genCamp.entrances = [{ x: g.x - dG.x * 12, z: g.z - dG.z * 12 }];

  // trails: endpoints just outside the camps, so the trigger radius fires right at the trail's end
  const t1Start = exitPoint(c1, dG, R1), t1End = exitPoint(g, { x: -dG.x, z: -dG.z }, 12);
  const t2Start = exitPoint(c1, dM, R1), t2End = exitPoint(m, { x: -dM.x, z: -dM.z }, 12);
  // military trail must arrive from BEHIND the gun (the camp's back), not through the killing field:
  // camp 1 is behind it by construction (field faces away from camp 1).
  const side = (a, b) => { // bulge away from camp 1
    const mx = (a.x + b.x) / 2 - c1.x, mz = (a.z + b.z) / 2 - c1.z;
    const d = dirTo(a, b);
    return Math.sign(-d.z * mx + d.x * mz) || 1;
  };
  const dGM = dirTo(g, m);
  const t3Start = exitPoint(g, dGM, 12), t3End = exitPoint(m, { x: -dGM.x, z: -dGM.z }, 12);
  const trailGen = windingTrail(world, t1Start, t1End, { amp: 20, wiggle: 4, phase: 0.7 });
  const trailMil = windingTrail(world, t2Start, t2End, { amp: -5, wiggle: 2.5, phase: 2.1 });
  const trailCon = windingTrail(world, t3Start, t3End, { amp: 14 * side(t3Start, t3End), wiggle: 3, phase: 1.3 });
  Object.assign(trailGen, { id: 'survivor-generator', from: 'survivor', to: 'generator', _dev: true });
  Object.assign(trailMil, { id: 'survivor-military', from: 'survivor', to: 'military', _dev: true });
  Object.assign(trailCon, { id: 'generator-military', from: 'generator', to: 'military', _dev: true });

  // visuals: ribbons + glowing posts, colliders cleared in the camps and along the trails
  for (const [t, col] of [[trailGen, 0xffc14d], [trailMil, 0xff6a4a], [trailCon, 0xd9cfb8]]) {
    scene.add(ribbon(world, t));
    for (let s = 10; s < t.length - 6; s += 22) { const p = t.sample(s); scene.add(marker(world, p.x - p.dirZ * 2.2, p.z + p.dirX * 2.2, col)); }
  }
  let removed = clearColliders(world, g.x, g.z, 14) + clearColliders(world, m.x, m.z, 14);
  // the military killing field: no colliders in the arc in front of the gun (out to 60 m)
  {
    const gp = devMil.gun.position, f = devMil.fieldDir;
    const cols = world.colliders ?? [];
    for (let i = cols.length - 1; i >= 0; i--) {
      const c = cols[i];
      if (c.devKeep) continue;
      const dx = c.x - gp.x, dz = c.z - gp.z, d = Math.hypot(dx, dz);
      if (d < 3 || d > 62) continue;
      if ((dx * f.x + dz * f.z) / d > Math.cos(devMil.gun.yawRange + 0.1)) { cols.splice(i, 1); removed++; }
    }
  }
  for (const t of [trailGen, trailMil, trailCon]) {
    const cols = world.colliders ?? [];
    for (let i = cols.length - 1; i >= 0; i--) { const c = cols[i]; if (!c.devKeep && t.closest(c.x, c.z).dist < 2.2) { cols.splice(i, 1); removed++; } }
  }
  if (Array.isArray(world.colliders)) world.colliders.push(...devGen.colliders, ...devMil.colliders);

  return {
    camps: [genCamp, milCamp],
    trails: [trailGen, trailMil, trailCon],
    stats: { generator: [+g.x.toFixed(1), +g.z.toFixed(1)], military: [+m.x.toFixed(1), +m.z.toFixed(1)],
      lengths: [trailGen.length, trailMil.length, trailCon.length].map((l) => +l.toFixed(0)), collidersRemoved: removed },
    groups: [devGen.group, devMil.group],
  };
}
