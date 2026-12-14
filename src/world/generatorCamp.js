// Blackwood Generator Camp: a woodland work camp lit by floodlights and string lights that all hang
// off one diesel generator. When it runs the clearing is bright (cool-white floods, warm bulbs, light
// shafts in the fog, a glow above the trees visible from far down the trail); when it dies EVERY
// powered thing goes dark at once, leaving moonlight and the generator's blinking red status lamp.
//
// Static geometry is procedural and merged per material (StaticBatch); the tents are the camp-1 wall
// tent (Tent_B from public/models/camp/camp.glb) cloned (shared geometry/materials), with its
// camp.json colliders re-used. Real lights come from the shared camp-light pool (campKit.js).
//
// features.generator = { position, object3d, running, setRunning(bool), interactPoint, interactRadius,
//                        power (0..1 current light level), onChange(fn) }
// features.lights    = [{ position, light (pool light driving it right now, or null), kind }]
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './noise.js';
import { createGlowSprites } from './glow.js';
import {
  StaticBatch, pbr, mat, makeColliders, coneGeometry, coneMaterial, createPuffs, CAMP_SHADOW_LAYER,
} from './campKit.js';

const D2R = Math.PI / 180;
const FLOOD_LENS = new THREE.Color(7.5, 7.8, 8.6);     // HDR lens emission when running (blooms)
const FLOOD_TINT = 0xdfe8ff;                            // cool white
const BULB = new THREE.Color(4.2, 2.3, 0.85);           // warm string bulbs
const DEAD_GLASS = new THREE.Color(0.035, 0.037, 0.04);

/**
 * @param {object} o  { scene, settings, camp (network camp), getHeightAt, colliders, raycastTargets, fog,
 *                      tex (campKit textures), props, campScene (camp.glb scene or null), campJson, pool }
 */
export function createGeneratorCamp(o) {
  const { scene, settings, camp: C, getHeightAt, fog, tex, props, pool } = o;
  const rng = mulberry32(settings.look.seed + 6100);
  const group = new THREE.Group();
  group.name = 'generatorCamp';
  const col = makeColliders(o.colliders);
  const targets = o.raycastTargets;
  const cx = C.x, cz = C.z;
  const gy = (x, z) => getHeightAt(x, z);
  const centre = new THREE.Vector3(cx, gy(cx, cz), cz);

  // ---- placement helpers: bearings (deg, atan2(z,x)) + radius from the camp centre, kept off the gaps ----
  const gapB = C.gaps.map((g) => Math.atan2(g.dirZ, g.dirX));
  const clearOfGaps = (bDeg, r, halfWidth = 2.2) => {
    let b = bDeg * D2R;
    for (let it = 0; it < 8; it++) {
      let moved = false;
      for (const gb of gapB) {
        const d = Math.atan2(Math.sin(b - gb), Math.cos(b - gb));
        const need = Math.atan2(halfWidth + 2.6, Math.max(r, 3));   // corridor half-width + margin
        if (r > 5 && Math.abs(d) < need) { b = gb + Math.sign(d || 1) * need; moved = true; }
      }
      if (!moved) break;
    }
    return b;
  };
  const P = (bDeg, r, hw) => { const b = clearOfGaps(bDeg, r, hw); return { x: cx + Math.cos(b) * r, z: cz + Math.sin(b) * r, b }; };
  const faceCentre = (x, z) => Math.atan2(cx - x, cz - z);   // yaw so local +Z faces the centre

  // ---- materials ----
  const M = {
    genPaint: pbr(tex.rustyPaint, { color: 0xd9a066, roughness: 0.9, metalness: 0.25 }),
    steel: pbr(tex.greenMetal, { color: 0x3a3d40, roughness: 0.75, metalness: 0.55, useMap: false }),
    darkSteel: new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.6, metalness: 0.6, name: 'darkSteel' }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x0d0d0e, roughness: 0.7, name: 'rubber' }),
    drumRed: pbr(tex.rustyPaint, { color: 0xffffff, roughness: 0.85, metalness: 0.3 }),
    drumOlive: pbr(tex.greenMetal, { color: 0xb8c4a8, roughness: 0.8, metalness: 0.3 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x5d4632, roughness: 0.92, name: 'wood', normalMap: tex.linen.normal, normalScale: new THREE.Vector2(0.6, 0.6) }),
    paleWood: new THREE.MeshStandardMaterial({ color: 0x8a6f4e, roughness: 0.9, name: 'paleWood', normalMap: tex.linen.normal, normalScale: new THREE.Vector2(0.5, 0.5) }),
    concrete: pbr(tex.concrete, { color: 0x9a9a96, roughness: 1 }),
    tarp: pbr(tex.linen, { color: 0x34404a, roughness: 0.95, useMap: false, side: THREE.DoubleSide }),
  };
  for (const [k, m] of Object.entries(M)) m.name ||= k;
  const batch = new StaticBatch('genCamp');

  // ================================================================ generator
  const genPos = P(12, 4.6, 2.0);
  const genYaw = faceCentre(genPos.x, genPos.z);
  const genY = gy(genPos.x, genPos.z);
  const genGroup = new THREE.Group();
  genGroup.name = 'generator';
  genGroup.position.set(genPos.x, genY, genPos.z);
  genGroup.rotation.y = genYaw;
  const gb = new StaticBatch('generator');
  const I = new THREE.Matrix4();
  // skid: two rails + cross members
  for (const s of [-1, 1]) gb.add(new THREE.BoxGeometry(3.1, 0.14, 0.12), mat(0, 0.07, s * 0.55), M.darkSteel, { uvScale: 1 });
  for (const x of [-1.35, 0, 1.35]) gb.add(new THREE.BoxGeometry(0.1, 0.08, 1.2), mat(x, 0.12, 0), M.darkSteel);
  // fuel tank base + housing
  gb.add(new THREE.BoxGeometry(2.7, 0.32, 1.12), mat(0, 0.3, 0), M.darkSteel);
  gb.add(new THREE.BoxGeometry(2.6, 1.08, 1.08), mat(0, 0.98, 0), M.genPaint, { uvScale: 1.6 });
  gb.add(new THREE.BoxGeometry(2.66, 0.06, 1.14), mat(0, 1.55, 0), M.genPaint, { uvScale: 1.6 });   // roof lip
  // louvres on both long sides + radiator grille on the +X end
  for (const s of [-1, 1]) for (let i = 0; i < 7; i++) gb.add(new THREE.BoxGeometry(0.9, 0.035, 0.03), mat(-0.55, 0.62 + i * 0.09, s * 0.55, 0, s * 0.5), M.darkSteel);
  gb.add(new THREE.BoxGeometry(0.03, 0.8, 0.86), mat(1.315, 0.98, 0), M.darkSteel);
  for (let i = 0; i < 9; i++) gb.add(new THREE.BoxGeometry(0.04, 0.03, 0.84), mat(1.33, 0.64 + i * 0.085, 0), M.steel);
  // exhaust: vertical stack with an elbow and a rain flap, near the -X end
  gb.add(new THREE.CylinderGeometry(0.065, 0.065, 1.05, 10), mat(-0.95, 2.05, -0.25), M.darkSteel);
  gb.add(new THREE.CylinderGeometry(0.075, 0.075, 0.12, 10), mat(-0.95, 1.6, -0.25), M.darkSteel);
  gb.add(new THREE.BoxGeometry(0.16, 0.012, 0.16), mat(-0.95, 2.6, -0.21, 0, -0.5), M.darkSteel);
  // lifting eye + fuel cap
  gb.add(new THREE.TorusGeometry(0.09, 0.02, 6, 12), mat(0.2, 1.66, 0, 0, 0, 0), M.darkSteel);
  gb.add(new THREE.CylinderGeometry(0.07, 0.07, 0.06, 10), mat(0.9, 0.49, -0.5, 0, Math.PI / 2), M.darkSteel);
  // control panel box on the +Z side (faces the camp centre), near the -X end
  gb.add(new THREE.BoxGeometry(0.62, 0.52, 0.14), mat(-0.7, 1.05, 0.6), M.steel);
  gb.add(new THREE.BoxGeometry(0.56, 0.46, 0.01), mat(-0.7, 1.05, 0.675), M.darkSteel, { shadow: false });
  for (const [x, y] of [[-0.86, 1.14], [-0.68, 1.14]]) gb.add(new THREE.CylinderGeometry(0.045, 0.045, 0.02, 12), mat(x, y, 0.685, 0, Math.PI / 2), M.paleWood, { shadow: false });
  gb.add(new THREE.CylinderGeometry(0.035, 0.035, 0.035, 10), mat(-0.52, 0.94, 0.69, 0, Math.PI / 2), M.drumRed, { shadow: false });   // stop button
  // short cable stubs leaving the panel end
  gb.add(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6), mat(-1.32, 0.45, 0.35, 0, 0, Math.PI / 2), M.rubber);
  gb.build(genGroup, targets, { layers: [CAMP_SHADOW_LAYER] });
  // status lamp (its own material: green when running, blinking red when stopped)
  const statusMat = new THREE.MeshBasicMaterial({ color: 0x000000, name: 'statusLamp' });
  const statusLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 10).rotateX(Math.PI / 2), statusMat);
  statusLamp.position.set(-0.5, 1.2, 0.69);
  genGroup.add(statusLamp);
  group.add(genGroup);
  genGroup.updateMatrixWorld(true);
  const statusWorld = statusLamp.getWorldPosition(new THREE.Vector3());
  const exhaustWorld = new THREE.Vector3(-0.95, 2.62, -0.25).applyMatrix4(genGroup.matrixWorld);
  const panelWorld = new THREE.Vector3(-0.7, 0, 1.5).applyMatrix4(genGroup.matrixWorld);
  panelWorld.y = gy(panelWorld.x, panelWorld.z);
  // The two ends of the collider double as the melee target segment.
  const halfAxis = { x: Math.cos(genYaw), z: -Math.sin(genYaw) };
  col.chain(genPos.x - halfAxis.x, genPos.z - halfAxis.z, genPos.x + halfAxis.x, genPos.z + halfAxis.z, 0.72);

  // ================================================================ fuel drums + jerry cans
  const drumGeo = (() => {
    const parts = [new THREE.CylinderGeometry(0.29, 0.29, 0.88, 16).translate(0, 0.44, 0)];
    for (const y of [0.29, 0.59]) parts.push(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 16).translate(0, y, 0));
    parts.push(new THREE.CylinderGeometry(0.295, 0.295, 0.025, 16).translate(0, 0.875, 0));
    return mergeGeometries(parts.map((g) => g.toNonIndexed()));
  })();
  const canGeo = (() => {
    const parts = [new THREE.BoxGeometry(0.17, 0.42, 0.34).translate(0, 0.21, 0), new THREE.BoxGeometry(0.06, 0.05, 0.2).translate(0, 0.45, 0.02),
      new THREE.CylinderGeometry(0.025, 0.025, 0.07, 8).translate(0, 0.45, -0.13)];
    return mergeGeometries(parts.map((g) => g.toNonIndexed()));
  })();
  const drum = (x, z, m, tip = 0) => {
    const y = gy(x, z);
    if (tip) {
      batch.add(drumGeo, mat(x, y + 0.29, z, rng() * 6.28, 0, Math.PI / 2).multiply(new THREE.Matrix4().makeTranslation(0, -0.44, 0)), m, { uvScale: 0.9 });
      col.circle(x, z, 0.5);
    } else {
      batch.add(drumGeo, mat(x, y - 0.01, z, rng() * 6.28), m, { uvScale: 0.9 });
      col.circle(x, z, 0.33);
    }
  };
  {
    const d = P(48, 6.4, 1.2);
    const t = Math.atan2(d.z - cz, d.x - cx) + Math.PI / 2;
    drum(d.x, d.z, M.drumRed); drum(d.x + Math.cos(t) * 0.62, d.z + Math.sin(t) * 0.62, M.drumRed); drum(d.x - Math.cos(t) * 0.6 + 0.3, d.z - Math.sin(t) * 0.6, M.drumOlive);
    const e = P(-22, 7.2, 1.0);
    drum(e.x, e.z, M.drumOlive); drum(e.x + 0.45, e.z + 0.5, M.drumRed);
    drum(e.x - 0.9, e.z + 0.55, M.drumOlive, 1);   // one tipped over
    for (let i = 0; i < 3; i++) {
      const x = e.x + 0.75 + i * 0.22, z = e.z - 0.55 + i * 0.05;
      batch.add(canGeo, mat(x, gy(x, z) - 0.01, z, 0.3 + i * 0.15), i === 1 ? M.drumOlive : M.drumRed, { uvScale: 0.6 });
    }
    col.circle(e.x + 0.95, e.z - 0.5, 0.3);
  }

  // ================================================================ floodlight towers + lamps
  const lamps = [];        // { pos, dir, tower }
  const towers = [];
  const addLamp = (pos, aim, tower, w = 0.46, h = 0.36) => {
    const f = new THREE.Vector3().subVectors(aim, pos).normalize();
    const zAx = f.clone().negate();
    const xAx = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), zAx).normalize();
    const yAx = new THREE.Vector3().crossVectors(zAx, xAx);
    const basis = new THREE.Matrix4().makeBasis(xAx, yAx, zAx).setPosition(pos);
    batch.add(new THREE.BoxGeometry(w, h, 0.2), basis, M.steel, { uvScale: 0 });
    batch.add(new THREE.BoxGeometry(w + 0.04, 0.02, 0.16), basis.clone().multiply(mat(0, h / 2 + 0.01, -0.12, 0, -0.35)), M.darkSteel, { uvScale: 0 });   // visor
    batch.add(new THREE.BoxGeometry(0.05, 0.05, 0.28), basis.clone().multiply(mat(0, 0, 0.22)), M.darkSteel, { uvScale: 0 });                           // bracket
    lamps.push({ pos: pos.clone(), dir: f, basis, tower, w, h, aim: aim.clone() });
  };
  const aimAt = (b, r, y = 0) => { const x = cx + Math.cos(b) * r, z = cz + Math.sin(b) * r; return new THREE.Vector3(x, gy(x, z) + y, z); };
  const buildMast = (p, nIn, nOut, height) => {
    const x0 = p.x, z0 = p.z, y0 = gy(x0, z0);
    const tw = { pos: new THREE.Vector3(x0, y0, z0), height, kind: 'mast', lamps: [] };
    // lattice: 3 legs, rings, braces
    const legs = [];
    for (let k = 0; k < 3; k++) {
      const a = k * 2.094 + p.b;
      legs.push((t) => new THREE.Vector3(x0 + Math.cos(a) * (0.62 - 0.44 * t), y0 + t * height, z0 + Math.sin(a) * (0.62 - 0.44 * t)));
    }
    const strut = (A, B, r) => {
      const d = new THREE.Vector3().subVectors(B, A); const L = d.length();
      const g = new THREE.CylinderGeometry(r, r, L, 5);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      batch.add(g, new THREE.Matrix4().compose(A.clone().lerp(B, 0.5), q, new THREE.Vector3(1, 1, 1)), M.darkSteel, { uvScale: 0 });
    };
    for (const L of legs) strut(L(0), L(1), 0.035);
    const rings = 7;
    for (let i = 1; i <= rings; i++) {
      const t0 = (i - 1) / rings, t1 = i / rings;
      for (let k = 0; k < 3; k++) {
        strut(legs[k](t1), legs[(k + 1) % 3](t1), 0.018);
        strut(legs[k](t0), legs[(k + 1) % 3](t1), 0.014);
      }
    }
    // concrete ballast + head bar (tangential) with lamps
    batch.add(new THREE.BoxGeometry(1.7, 0.35, 1.7), mat(x0, y0 + 0.12, z0, p.b), M.concrete, { uvScale: 1.5 });
    const tb = p.b + Math.PI / 2;
    const tx = Math.cos(tb), tz = Math.sin(tb);
    const headY = y0 + height + 0.1;
    batch.add(new THREE.BoxGeometry(2.0, 0.08, 0.08), mat(x0, headY, z0, -tb), M.darkSteel, { uvScale: 0 });
    batch.add(new THREE.BoxGeometry(2.0, 0.08, 0.08), mat(x0, headY + 0.5, z0, -tb), M.darkSteel, { uvScale: 0 });
    const slots = [-0.75, -0.25, 0.25, 0.75];
    const inward = Math.atan2(cz - z0, cx - x0);
    slots.forEach((u, i) => {
      const out = i >= nIn;
      if (i >= nIn + nOut) return;
      const pos = new THREE.Vector3(x0 + tx * u, headY + (i % 2 ? 0.5 : 0) + 0.02, z0 + tz * u);
      const aim = out ? aimAt(p.b + (u * 0.25), 30, 0) : aimAt(inward + Math.PI + (u * 0.5), (u === -0.25 || u === 0.25) ? 2 : 7, 0);
      if (out) { aim.x = x0 + Math.cos(p.b + u * 0.3) * 16; aim.z = z0 + Math.sin(p.b + u * 0.3) * 16; aim.y = gy(aim.x, aim.z); }
      addLamp(pos, aim, tw);
      tw.lamps.push(lamps.length - 1);
    });
    col.circle(x0, z0, 0.95);
    towers.push(tw);
    return tw;
  };
  const buildPole = (p, nIn, nOut, height) => {
    const x0 = p.x, z0 = p.z, y0 = gy(x0, z0);
    const tw = { pos: new THREE.Vector3(x0, y0, z0), height, kind: 'pole', lamps: [] };
    batch.add(new THREE.CylinderGeometry(0.06, 0.08, height, 8), mat(x0, y0 + height / 2, z0), M.darkSteel, { uvScale: 0 });
    for (let k = 0; k < 3; k++) {     // tripod feet
      const a = k * 2.094 + p.b;
      batch.add(new THREE.CylinderGeometry(0.03, 0.03, 1.3, 5), mat(x0 + Math.cos(a) * 0.45, y0 + 0.5, z0 + Math.sin(a) * 0.45, -a, 0, 0.0).multiply(new THREE.Matrix4().makeRotationZ(0.75)), M.darkSteel, { uvScale: 0 });
    }
    batch.add(new THREE.BoxGeometry(0.55, 0.22, 0.55), mat(x0, y0 + 0.1, z0, p.b), M.concrete, { uvScale: 1.2 });
    const tb = p.b + Math.PI / 2;
    const tx = Math.cos(tb), tz = Math.sin(tb);
    const headY = y0 + height;
    batch.add(new THREE.BoxGeometry(1.0, 0.07, 0.07), mat(x0, headY, z0, -tb), M.darkSteel, { uvScale: 0 });
    const inward = Math.atan2(cz - z0, cx - x0);
    [-0.32, 0.32].forEach((u, i) => {
      if (i >= nIn + nOut) return;
      const out = i >= nIn;
      const pos = new THREE.Vector3(x0 + tx * u, headY + 0.05, z0 + tz * u);
      let aim;
      if (out) { const x = x0 + Math.cos(p.b + u) * 15, z = z0 + Math.sin(p.b + u) * 15; aim = new THREE.Vector3(x, gy(x, z), z); }
      else aim = aimAt(inward + Math.PI + u * 0.8, 5, 0);
      addLamp(pos, aim, tw, 0.38, 0.3);
      tw.lamps.push(lamps.length - 1);
    });
    col.circle(x0, z0, 0.5);
    towers.push(tw);
    return tw;
  };
  const tMain = buildMast(P(-4, 15.2, 1.0), 3, 1, 6.2);
  const tWest = buildMast(P(168, 15.2, 1.0), 3, 1, 6.2);
  buildPole(P(-58, 14.6, 0.6), 1, 1, 4.6);
  buildPole(P(62, 14.6, 0.6), 1, 1, 4.6);
  buildPole(P(-165, 14.6, 0.6), 1, 1, 4.6);
  // tower attach points for the string lights, sorted round the camp
  const ring = [...towers].sort((a, b) => Math.atan2(a.pos.z - cz, a.pos.x - cx) - Math.atan2(b.pos.z - cz, b.pos.x - cx));

  // ================================================================ cables (generator -> each tower)
  const cableFrom = new THREE.Vector3(-1.4, 0, 0.3).applyMatrix4(genGroup.matrixWorld);
  for (const tw of towers) {
    const A = cableFrom, B = tw.pos;
    const pts = [];
    const n = 7;
    const side = rng() < 0.5 ? -1 : 1;
    const dx = B.x - A.x, dz = B.z - A.z, L = Math.hypot(dx, dz);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const wob = Math.sin(t * Math.PI) * side * (0.8 + rng() * 0.8) + Math.sin(t * Math.PI * 3) * 0.25;
      const x = A.x + dx * t - (dz / L) * wob, z = A.z + dz * t + (dx / L) * wob;
      pts.push(new THREE.Vector3(x, 0, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const segs = Math.ceil(L * 2);
    const sp = curve.getSpacedPoints(segs).map((p) => new THREE.Vector3(p.x, gy(p.x, p.z) + 0.03, p.z));
    // climb the last bit up the tower base
    sp.push(new THREE.Vector3(B.x, B.y + 0.6, B.z));
    batch.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(sp), segs + 2, 0.028, 5), I, M.rubber, { uvScale: 0, solid: false, shadow: false });
  }

  // ================================================================ string lights (ring between towers)
  const bulbs = [];
  const strings = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const ya = a.pos.y + 3.25, yb = b.pos.y + 3.25;
    const A = new THREE.Vector3(a.pos.x, ya, a.pos.z), B = new THREE.Vector3(b.pos.x, yb, b.pos.z);
    const L = A.distanceTo(B);
    const sag = 0.35 + L * 0.035;
    const pts = [];
    const n = Math.ceil(L / 0.5);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const p = A.clone().lerp(B, t);
      p.y -= sag * 4 * t * (1 - t);
      pts.push(p);
    }
    batch.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n, 0.007, 4), I, M.rubber, { uvScale: 0, solid: false, shadow: false });
    for (let k = 1; k < n; k++) if (k % 1 === 0) bulbs.push(pts[k].clone().add(new THREE.Vector3(0, -0.07, 0)));
    strings.push({ mid: pts[Math.floor(n / 2)].clone(), from: A, to: B });
  }

  // ================================================================ tents (camp-1 wall tent clones)
  const tentSpots = [P(92, 10.6, 2.8), P(-138, 10.2, 2.8)];
  const campScene = o.campScene;
  const srcTent = campScene?.getObjectByName('Tent_B');
  for (const t of tentSpots) {
    const yaw = faceCentre(t.x, t.z);
    const y = gy(t.x, t.z);
    if (srcTent) {
      const tent = srcTent.clone(true);
      tent.position.set(t.x, y, t.z);
      tent.rotation.set(0, yaw, 0);
      tent.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; m.layers.enable(CAMP_SHADOW_LAYER); targets.push(m); } });
      group.add(tent);
      // camp.json colliders for Tent_B, moved from camp.glb space to here (node rotation is identity).
      const np = srcTent.position;
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      for (const c of o.campJson?.colliders ?? []) {
        if (c.name !== 'Tent_B') continue;
        const lx = c.x - np.x, lz = c.z - np.z;
        col.circle(t.x + lx * cs + lz * sn, t.z - lx * sn + lz * cs, c.radius);
      }
    } else {
      // fallback: simple tarp A-frame
      const g = new THREE.BufferGeometry();
      const hw = 1.5, hl = 2, h = 2.1;
      g.setAttribute('position', new THREE.Float32BufferAttribute([-hw, 0, -hl, 0, h, -hl, 0, h, hl, -hw, 0, -hl, 0, h, hl, -hw, 0, hl, hw, 0, -hl, hw, 0, hl, 0, h, hl, hw, 0, -hl, 0, h, hl, 0, h, -hl], 3));
      g.computeVertexNormals();
      batch.add(g, mat(t.x, y, t.z, yaw), M.tarp, { uvScale: 1.5 });
      col.box(t.x, t.z, yaw, 1.4, 2.0);
    }
  }

  // ================================================================ workbench, timber, crates
  {
    const w = P(-84, 9.0, 1.4);
    const yaw = faceCentre(w.x, w.z);
    const y = gy(w.x, w.z);
    const B = (geo, x, yy, z, m, ry = 0) => batch.add(geo, mat(w.x, y, w.z, yaw).multiply(mat(x, yy, z, ry)), m, { uvScale: 0.8 });
    B(new THREE.BoxGeometry(2.0, 0.08, 0.8), 0, 0.88, 0, M.paleWood);
    for (const [x, z] of [[-0.9, -0.33], [0.9, -0.33], [-0.9, 0.33], [0.9, 0.33]]) B(new THREE.BoxGeometry(0.09, 0.86, 0.09), x, 0.43, z, M.wood);
    B(new THREE.BoxGeometry(1.9, 0.04, 0.7), 0, 0.25, 0, M.wood);
    B(new THREE.BoxGeometry(0.2, 0.14, 0.12), -0.7, 0.99, 0.3, M.darkSteel);      // vice
    B(new THREE.BoxGeometry(0.55, 0.22, 0.24), 0.45, 1.03, -0.1, M.drumRed, 0.2);  // toolbox
    B(new THREE.BoxGeometry(0.5, 0.3, 0.35), 0.2, 0.42, 0.0, M.drumOlive, -0.3);   // battery box on the shelf
    col.box(w.x, w.z, yaw, 1.05, 0.45);
  }
  const plank = new THREE.BoxGeometry(2.6, 0.12, 0.2);
  const timberStack = (p) => {
    const yaw = faceCentre(p.x, p.z) + Math.PI / 2;
    const y = gy(p.x, p.z);
    for (let layer = 0; layer < 5; layer++) {
      for (let k = 0; k < 4; k++) {
        const along = layer % 2 === 0;
        const off = (k - 1.5) * 0.3;
        const m = along ? mat(0, 0.08 + layer * 0.13, off, 0) : mat(off * 2.2, 0.08 + layer * 0.13, 0, Math.PI / 2, 0, 0, 1, 1, 1);
        if (!along && Math.abs(off) > 0.5) continue;
        batch.add(plank, mat(p.x, y, p.z, yaw).multiply(m), M.paleWood, { uvScale: 1 });
      }
    }
    col.box(p.x, p.z, yaw, 1.3, 0.55);
  };
  timberStack(P(30, 11.4, 1.6));
  timberStack(P(-104, 13.2, 1.6));
  const crate = (x, z, s, yaw, yOff = 0) => {
    const y = gy(x, z) + yOff;
    const base = mat(x, y, z, yaw);
    batch.add(new THREE.BoxGeometry(s, s * 0.8, s), base.clone().multiply(mat(0, s * 0.4, 0)), M.wood, { uvScale: 0.7 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) batch.add(new THREE.BoxGeometry(0.05, s * 0.8, 0.05), base.clone().multiply(mat(sx * s * 0.49, s * 0.4, sz * s * 0.49)), M.paleWood, { uvScale: 0 });
    if (!yOff) col.circle(x, z, s * 0.7);
  };
  {
    const c1 = P(-34, 11.0, 1.4); const y0 = Math.atan2(c1.z - cz, c1.x - cx);
    crate(c1.x, c1.z, 0.9, y0); crate(c1.x + Math.cos(y0 + 1.57) * 1.0, c1.z + Math.sin(y0 + 1.57) * 1.0, 0.8, y0 + 0.2);
    crate(c1.x + 0.05, c1.z + 0.05, 0.75, y0 + 0.5, 0.72);
    const c2 = P(140, 9.0, 1.2);
    crate(c2.x, c2.z, 0.85, 0.4); crate(c2.x + 0.95, c2.z - 0.3, 0.7, 1.0);
  }

  batch.build(group, targets, { layers: [CAMP_SHADOW_LAYER] });

  // ================================================================ powered visuals
  // Lenses (instanced, per-lamp colour = level), cones, glow halos, string bulbs + halos, glow dome.
  const lensGeo = new THREE.BoxGeometry(1, 1, 0.02);
  const lensMesh = new THREE.InstancedMesh(lensGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), lamps.length);
  lamps.forEach((l, i) => {
    lensMesh.setMatrixAt(i, l.basis.clone().multiply(mat(0, 0, -0.105, 0, 0, 0, l.w - 0.06, l.h - 0.06, 1)));
    lensMesh.setColorAt(i, DEAD_GLASS);
  });
  lensMesh.name = 'floodLenses';
  lensMesh.computeBoundingSphere();
  group.add(lensMesh);

  let cones = null;
  if (settings.lightShafts) {
    const L = 11, R = 3.6;
    cones = new THREE.InstancedMesh(coneGeometry(L, R, 0.2), coneMaterial(FLOOD_TINT, 0.07, fog), lamps.length);
    const down = new THREE.Vector3(0, -1, 0);
    lamps.forEach((l, i) => {
      const q = new THREE.Quaternion().setFromUnitVectors(down, l.dir);
      const p = l.pos.clone().addScaledVector(l.dir, 0.12);
      cones.setMatrixAt(i, new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)));
      cones.setColorAt(i, new THREE.Color(0, 0, 0));
    });
    cones.frustumCulled = false;
    cones.renderOrder = 12;
    cones.name = 'floodShafts';
    group.add(cones);
  }
  const floodGlow = createGlowSprites({
    scene: group, fog, name: 'floodGlow', flicker: 0.02,
    items: lamps.map((l, i) => ({ pos: l.pos.clone().addScaledVector(l.dir, 0.16), size: 1.5, color: [0.85, 0.9, 1.0], seed: i * 0.21, fogScale: 0.5 })),
  });
  // a big faint cool dome over the clearing (reads as "light in the fog" from far down the trail)
  const dome = createGlowSprites({
    scene, fog, name: 'genCampDome', flicker: 0.0,      // in the scene, not the camp group: seen from afar
    items: [
      // high + wide: catches the eye between the treetops from far down the trail
      { pos: centre.clone().add(new THREE.Vector3(0, 15, 0)), size: 70, color: [0.28, 0.31, 0.37], seed: 0.1, fogScale: 0.06, nearFade: 38 },
      { pos: centre.clone().add(new THREE.Vector3(0, 7, 0)), size: 40, color: [0.22, 0.24, 0.28], seed: 0.4, fogScale: 0.1, nearFade: 26 },
      { pos: centre.clone().add(new THREE.Vector3(0, 3, 0)), size: 24, color: [0.12, 0.11, 0.1], seed: 0.7, fogScale: 0.2, nearFade: 16 },
    ],
  });
  const bulbMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.04, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), bulbs.length);
  const bulbVar = new Float32Array(bulbs.length);
  bulbs.forEach((p, i) => {
    bulbMesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z));
    bulbVar[i] = 0.75 + ((i * 0.618) % 1) * 0.35;
    bulbMesh.setColorAt(i, DEAD_GLASS);
  });
  bulbMesh.name = 'stringBulbs';
  bulbMesh.computeBoundingSphere();
  group.add(bulbMesh);
  const bulbGlow = createGlowSprites({
    scene: group, fog, name: 'stringGlow', flicker: 0.05,
    items: bulbs.filter((_, i) => i % 2 === 0).map((p, i) => ({ pos: p, size: 0.55, color: [0.6, 0.32, 0.1], seed: i * 0.37, fogScale: 0.7 })),
  });
  const statusGlow = createGlowSprites({
    scene: group, fog, name: 'statusGlow', flicker: 0.0,
    items: [{ pos: statusWorld.clone().add(new THREE.Vector3(0, 0, 0)), size: 0.4, color: [1, 1, 1], seed: 0.5, fogScale: 0.6 }],
  });
  const statusCol = statusGlow.mesh.geometry.attributes.aColor;
  const puffs = createPuffs({ parent: group, base: exhaustWorld, fog, count: 8 });

  // ================================================================ light rig (shared pool)
  const lampLight = (li, kind, intensity, extra = {}) => {
    const l = lamps[li];
    return { kind, lamp: li, position: l.pos.clone().addScaledVector(l.dir, 0.2), target: l.aim.clone(), color: FLOOD_TINT, intensity, distance: 42, angle: 0.62, penumbra: 0.55, decay: 1.25, ...extra };
  };
  const mainLamp = tMain.lamps[1];
  const westLamp = tWest.lamps[1];
  const outLamp = towers[2].lamps[1] ?? tMain.lamps[3];
  const rig = pool.register({
    id: 'generator', centre, range: 110,
    slots: [
      lampLight(mainLamp, 'main', 820, { target: centre.clone().add(new THREE.Vector3(0, 0, 0)), angle: 0.78 }),
      lampLight(westLamp, 'spot', 600, { angle: 0.72 }),
      lampLight(outLamp, 'spot', 380, { angle: 0.6, distance: 34 }),
      { kind: 'spot', lamp: tWest.lamps[3], ...lampLight(tWest.lamps[3], 'spot', 360, { angle: 0.6, distance: 34 }) },
      { kind: 'point', position: centre.clone().add(new THREE.Vector3(0, 3.6, 0)), color: 0xffb877, intensity: 34, distance: 26, decay: 1.6 },
    ],
    levels: () => slotLevels,
  });
  const slotLevels = rig.slots.map(() => 0);

  // ================================================================ power state machine
  const towerDelay = towers.map((_, i) => i * 0.11 + rng() * 0.08);
  const st = { running: true, changedAt: -10, t: 0, power: 1 };
  const listeners = [];
  const UP = [[0, 0], [0.09, 1], [0.15, 0], [0.32, 0.75], [0.39, 0.06], [0.55, 1], [0.63, 0.35], [0.74, 1], [0.86, 0.82], [0.95, 1]];
  const step = (tab, t) => { let v = tab[0][1]; for (const [k, val] of tab) if (t >= k) v = val; return v; };
  /** Light level (0..1) for a fixture whose power-up is delayed by `delay` seconds. */
  const level = (delay = 0) => {
    const dt = st.t - st.changedAt;
    if (st.running) {
      const u = dt - delay;
      if (u < 0) return 0;
      if (u < 1.0) return step(UP, u);
      return 0.97 + 0.03 * Math.sin(st.t * 37.0) * Math.sin(st.t * 11.3);   // engine hum
    }
    // failure: hard cut, one stutter, dark
    if (dt < 0.09) return 0;
    if (dt < 0.17) return 0.85;
    return 0;
  };
  const generator = {
    position: new THREE.Vector3(genPos.x, genY, genPos.z),
    object3d: genGroup, halfAxis,
    get running() { return st.running; },
    get power() { return st.power; },
    interactPoint: panelWorld,
    interactRadius: 1.6,
    setRunning(v) {
      v = !!v;
      if (v === st.running) return;
      st.running = v;
      st.changedAt = st.t;
      for (const fn of listeners) fn(v);
    },
    onChange(fn) { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); },
  };
  const lightsFeature = [
    ...lamps.map((l, i) => ({ position: l.pos.clone(), kind: 'flood', get light() { return rig.slots.find((s) => s.lamp === i)?.light ?? null; } })),
    ...strings.map((s) => ({ position: s.mid.clone(), kind: 'string', get light() { return rig.slots.find((k) => k.kind === 'point')?.light ?? null; } })),
  ];

  scene.add(group);
  group.updateMatrixWorld(true);

  const tmpC = new THREE.Color();
  const glowCols = floodGlow.mesh.geometry.attributes.aColor;
  const glowBase = Float32Array.from(glowCols.array);
  const bulbGlowCols = bulbGlow.mesh.geometry.attributes.aColor;
  const bulbGlowBase = Float32Array.from(bulbGlowCols.array);
  // Per-frame state without allocations. Levels are quantised to 0.01: only a change re-applies them
  // (dome, light rig, lamp visuals), always with the exact levels of the frame the change happened.
  const tl = new Float64Array(towers.length);
  const heldTl = new Float64Array(towers.length);
  let heldString = 0;
  const lampTower = lamps.map((l) => towers.indexOf(l.tower));
  const slotTower = rig.slots.map((s) => towers.indexOf(lamps[s.lamp]?.tower));
  const levelQ = new Int32Array(towers.length + 1).fill(-1);
  let levelVer = 0, shownVer = -1;
  let shownMode = '';
  const statusShown = [NaN, NaN, NaN];
  const q = (v) => Math.round(v * 100);
  const CONE_I = cones ? cones.material.uniforms.uIntensity.value : 0;
  /**
   * Write the lamp visuals for the held levels. When every fixture sits at the same lit level (the
   * running engine hum — nearly always) the instance buffers hold the full-power colours (written once)
   * and the level is applied as one uniform / material-colour scale: no buffer uploads per frame.
   * Otherwise (power-up sequence, failure stutter, dark) each instance gets its own colour as before.
   */
  const applyVisuals = () => {
    const sL = heldString;
    let hum = sL > 0.01;
    for (let i = 0; i < heldTl.length && hum; i++) if (heldTl[i] !== sL) hum = false;
    if (hum) {
      if (shownMode !== 'hum') {
        shownMode = 'hum';
        for (let i = 0; i < lamps.length; i++) {
          lensMesh.setColorAt(i, FLOOD_LENS);
          cones?.setColorAt(i, tmpC.setScalar(1));
        }
        glowCols.array.set(glowBase);
        for (let i = 0; i < bulbs.length; i++) bulbMesh.setColorAt(i, tmpC.copy(BULB).multiplyScalar(bulbVar[i]));
        bulbGlowCols.array.set(bulbGlowBase);
        lensMesh.instanceColor.needsUpdate = true;
        if (cones) cones.instanceColor.needsUpdate = true;
        glowCols.needsUpdate = true;
        bulbMesh.instanceColor.needsUpdate = true;
        bulbGlowCols.needsUpdate = true;
      }
      lensMesh.material.color.setScalar(sL);
      if (cones) cones.material.uniforms.uIntensity.value = CONE_I * sL;
      floodGlow.uniforms.uIntensity.value = sL;
      bulbMesh.material.color.setScalar(sL);
      bulbGlow.uniforms.uIntensity.value = sL;
      return;
    }
    if (shownMode !== 'each') {
      shownMode = 'each';
      lensMesh.material.color.setScalar(1);
      if (cones) cones.material.uniforms.uIntensity.value = CONE_I;
      floodGlow.uniforms.uIntensity.value = 1;
      bulbMesh.material.color.setScalar(1);
      bulbGlow.uniforms.uIntensity.value = 1;
    }
    for (let i = 0; i < lamps.length; i++) {
      const lv = heldTl[lampTower[i]];
      lensMesh.setColorAt(i, lv > 0.01 ? tmpC.copy(FLOOD_LENS).multiplyScalar(lv) : DEAD_GLASS);
      cones?.setColorAt(i, tmpC.setScalar(lv));
      for (let k = 0; k < 3; k++) glowCols.array[i * 3 + k] = glowBase[i * 3 + k] * lv;
    }
    lensMesh.instanceColor.needsUpdate = true;
    if (cones) cones.instanceColor.needsUpdate = true;
    glowCols.needsUpdate = true;
    for (let i = 0; i < bulbs.length; i++) bulbMesh.setColorAt(i, sL > 0.01 ? tmpC.copy(BULB).multiplyScalar(sL * bulbVar[i]) : DEAD_GLASS);
    bulbMesh.instanceColor.needsUpdate = true;
    for (let k = 0; k < bulbGlowBase.length; k++) bulbGlowCols.array[k] = bulbGlowBase[k] * sL;
    bulbGlowCols.needsUpdate = true;
  };
  return {
    id: C.id, group, centre,
    features: { generator, lights: lightsFeature },
    stats: { lamps: lamps.length, bulbs: bulbs.length, towers: towers.length, colliders: col.count, tris: Math.round(batch.tris) },
    lamps,
    update(dt, t, camPos, near) {
      st.t = t;
      // Always (cheap): power state, the far glow dome (in the scene, seen from afar) and the rig levels.
      let maxTl = 0;
      for (let i = 0; i < tl.length; i++) { tl[i] = level(towerDelay[i]); if (tl[i] > maxTl) maxTl = tl[i]; }
      const stringL = level(0.2);
      st.power = Math.max(maxTl, stringL);
      dome.update();
      let changed = q(stringL) !== levelQ[tl.length];
      for (let i = 0; i < tl.length && !changed; i++) if (q(tl[i]) !== levelQ[i]) changed = true;
      if (changed) {
        for (let i = 0; i < tl.length; i++) levelQ[i] = q(tl[i]);
        levelQ[tl.length] = q(stringL);
        heldTl.set(tl); heldString = stringL; levelVer++;
        dome.uniforms.uIntensity.value = maxTl;
        for (let i = 0; i < slotLevels.length; i++) slotLevels[i] = rig.slots[i].kind === 'point' ? stringL : tl[slotTower[i]] ?? 0;
      }
      puffs.uniforms.uRate.value += ((st.running ? 1 : 0) - puffs.uniforms.uRate.value) * Math.min(1, dt * 1.5);
      // The rest only matters while the camp geometry is drawn (campSites hides it when far away);
      // whatever changed meanwhile is applied on the first visible frame.
      if (!group.visible) return;
      floodGlow.update(); bulbGlow.update(); statusGlow.update(); puffs.update();
      if (shownVer !== levelVer) { shownVer = levelVer; applyVisuals(); }
      // status lamp: steady green when running, blinking red when stopped
      let r, g, b;
      if (st.running) { r = 0.2; g = 1.6; b = 0.35; }
      else if ((t * 1.25) % 1 < 0.45) { r = 3.2; g = 0.12; b = 0.06; }
      else { r = 0.05; g = 0; b = 0; }
      if (r !== statusShown[0] || g !== statusShown[1] || b !== statusShown[2]) {
        statusShown[0] = r; statusShown[1] = g; statusShown[2] = b;
        statusMat.color.setRGB(r, g, b);
        statusCol.array[0] = r * 0.35; statusCol.array[1] = g * 0.35; statusCol.array[2] = b * 0.35;
        statusCol.needsUpdate = true;
      }
      // engine: a little vibration
      if (st.running && near) {
        genGroup.position.set(genPos.x + Math.sin(t * 61) * 0.0035, genY + Math.sin(t * 83) * 0.003, genPos.z + Math.cos(t * 57) * 0.003);
      } else genGroup.position.set(genPos.x, genY, genPos.z);
    },
  };
}
