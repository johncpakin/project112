// Checkpoint Echo: an abandoned field checkpoint. A sandbag horseshoe emplacement on the north rim
// holds a tripod heavy machine gun covering a long fan-shaped killing field (cleared by scatter.js to
// stumps, felled logs, drag marks and brush, with wrecks + a few trunks left as cover). Around it:
// olive frame tents, ammo crates, a wrecked truck, jersey barriers, concertina wire along both flanks
// with a gap in each, a radio mast with a blinking red light, a flag pole, dead floodlight stands.
// Lighting is dim and cold: one flickering work light, red emergency lamps, green chem lights — the
// field itself reads by moonlight (and muzzle flash).
//
// features.gun = {
//   position,              Vector3: where the player stands to use it (behind the grips, on the ground)
//   yawPivot, pitchPivot,  Object3D: rotate yawPivot.rotation.y (absolute, world-aligned parent) and
//                          pitchPivot.rotation.x (+ = barrel up). Barrel points along pitchPivot's local -Z.
//   muzzle,                Object3D at the muzzle tip (child of pitchPivot; its -Z is the firing direction)
//   eye,                   Object3D: mounted camera (child of pitchPivot, 1.62 m above the ground at rest,
//                          behind the grips; looks along its local -Z = parallel to the barrel)
//   yawCenter, yawRange,   radians: allowed yaw is yawCenter ± yawRange (the killing field)
//   pitchRange,            radians: ± limit; pitchMin / pitchMax give the exact asymmetric limits
//   rig,                   the whole gun Object3D (tripod + pivots)
// }
// features.ammoCrates = [{ position, object3d }]      belt crates near the gun (object3d can be hidden)
// features.field = { apex, dirX, dirZ, bearing, halfAngle, depth, sample(u, v) }   the killing field
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './noise.js';
import { createGlowSprites } from './glow.js';
import { StaticBatch, pbr, mat, makeColliders, coneGeometry, coneMaterial, CAMP_SHADOW_LAYER } from './campKit.js';

const D2R = Math.PI / 180;

export function createMilitaryCamp(o) {
  const { scene, settings, camp: C, getHeightAt, fog, tex, pool } = o;
  const rng = mulberry32(settings.look.seed + 6200);
  const group = new THREE.Group();
  group.name = 'militaryCamp';
  const col = makeColliders(o.colliders);
  const targets = o.raycastTargets;
  const cx = C.x, cz = C.z;
  const gy = (x, z) => getHeightAt(x, z);
  const centre = new THREE.Vector3(cx, gy(cx, cz), cz);
  const F = C.fieldShape;
  const fb = F ? F.bearing : Math.PI / 2;           // field bearing (rad, atan2(z,x))
  const fdx = Math.cos(fb), fdz = Math.sin(fb);

  const gapB = C.gaps.map((g) => Math.atan2(g.dirZ, g.dirX));
  const nudge = (bDeg, r, hw = 2.2) => {
    let b = bDeg * D2R;
    for (let it = 0; it < 8; it++) {
      let moved = false;
      for (const g of gapB) {
        const d = Math.atan2(Math.sin(b - g), Math.cos(b - g));
        const need = Math.atan2(hw + 2.6, Math.max(r, 3));
        if (r > 5 && Math.abs(d) < need) { b = g + Math.sign(d || 1) * need; moved = true; }
      }
      if (!moved) break;
    }
    return b;
  };
  // Bearings in this file are relative to the field direction (0 = straight down the field, + = left/CCW).
  const P = (relDeg, r, hw) => { const b = nudge(fb / D2R + relDeg, r, hw); return { x: cx + Math.cos(b) * r, z: cz + Math.sin(b) * r, b }; };
  const faceCentre = (x, z) => Math.atan2(cx - x, cz - z);

  // ---- materials ----
  const M = {
    olive: pbr(tex.greenMetal, { color: 0x9aa58a, roughness: 0.8, metalness: 0.35 }),
    oliveDark: pbr(tex.greenMetal, { color: 0x5f6a52, roughness: 0.85, metalness: 0.3 }),
    canvas: pbr(tex.linen, { color: 0x4e5534, roughness: 0.97, useMap: false, normalScale: 1.2, side: THREE.DoubleSide }),
    sandbag: pbr(tex.hessian, { color: 0xb4a47f, roughness: 1, normalScale: 1.3 }),
    concrete: pbr(tex.concrete, { color: 0xb9b8b2, roughness: 1 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x24272a, roughness: 0.55, metalness: 0.7, name: 'gunSteel' }),
    wire: new THREE.MeshStandardMaterial({ color: 0x4a4b4c, roughness: 0.45, metalness: 0.8, name: 'wire', side: THREE.DoubleSide }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x0e0e0f, roughness: 0.75, name: 'rubber' }),
    wood: new THREE.MeshStandardMaterial({ color: 0x5a4a34, roughness: 0.92, name: 'wood', normalMap: tex.linen.normal }),
    glass: new THREE.MeshStandardMaterial({ color: 0x0b0d0e, roughness: 0.15, metalness: 0.4, name: 'darkGlass' }),
    rust: pbr(tex.rustyPaint, { color: 0x6a5a50, roughness: 0.95, metalness: 0.3 }),
  };
  for (const [k, m] of Object.entries(M)) m.name ||= k;
  const batch = new StaticBatch('milCamp');
  const I = new THREE.Matrix4();

  // ================================================================ emplacement (sandbag horseshoe)
  const apex = F ? F.apex : { x: cx + fdx * 13, z: cz + fdz * 13 };
  const gunX = apex.x, gunZ = apex.z, gunY = gy(gunX, gunZ);
  const bagGeo = (() => {
    const g = new THREE.BoxGeometry(0.62, 0.17, 0.36, 4, 2, 3);
    const p = g.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const ex = Math.abs(v.x) / 0.31, ez = Math.abs(v.z) / 0.18, ey = Math.abs(v.y) / 0.085;
      const puff = (1 - ex * ex * 0.35) * (1 - ez * ez * 0.25);
      v.y *= 0.75 + 0.35 * puff;
      v.x *= 1 - 0.12 * ey * ey; v.z *= 1 - 0.18 * ey * ey;
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return g;
  })();
  const bags = [];
  const bagRing = (cxr, czr, rIn, arcFrom, arcTo, layers, thick = 2) => {
    for (let layer = 0; layer < layers; layer++) {
      for (let ring = 0; ring < thick; ring++) {
        const r = rIn + ring * 0.37 + 0.18;
        const span = arcTo - arcFrom;
        const n = Math.max(2, Math.round(Math.abs(span) * r / 0.58));
        const off = (layer % 2) * 0.5;
        for (let k = 0; k < n; k++) {
          const t = (k + off) / n;
          if (t > 1) continue;
          const a = arcFrom + span * t;
          const x = cxr + Math.cos(a) * r, z = czr + Math.sin(a) * r;
          const y = gy(x, z) + 0.06 + layer * 0.15 - (layer === 0 ? 0.03 : 0);
          // long axis tangential
          bags.push(mat(x, y, z, -a + Math.PI / 2 + (rng() - 0.5) * 0.12, (rng() - 0.5) * 0.05, (rng() - 0.5) * 0.06));
        }
      }
    }
  };
  // horseshoe: open at the rear (toward the camp centre)
  const halfOpen = 52 * D2R;
  const rearB = fb + Math.PI;
  bagRing(gunX, gunZ, 1.75, rearB + halfOpen, rearB + 2 * Math.PI - halfOpen, 5, 2);
  for (let k = 0; k < 26; k++) {
    const a = rearB + halfOpen + (2 * Math.PI - 2 * halfOpen) * (k / 25);
    col.circle(gunX + Math.cos(a) * 2.3, gunZ + Math.sin(a) * 2.3, 0.42);
  }

  // ================================================================ the gun rig
  const rig = new THREE.Group();
  rig.name = 'hmgRig';
  rig.position.set(gunX, gunY, gunZ);
  group.add(rig);
  const yawCenter = Math.atan2(-fdx, -fdz);       // yaw that points local -Z down the field
  const yawPivot = new THREE.Group(); yawPivot.name = 'hmgYaw';
  yawPivot.position.set(0, 1.0, 0);
  yawPivot.rotation.y = yawCenter;
  rig.add(yawPivot);
  const pitchPivot = new THREE.Group(); pitchPivot.name = 'hmgPitch';
  pitchPivot.position.set(0, 0.13, 0);
  yawPivot.add(pitchPivot);
  // tripod (static): front leg down the field, two rear legs splayed
  {
    const tb = new StaticBatch('hmgTripod');
    const head = new THREE.Vector3(0, 0.97, 0);
    const legEnds = [[0, -1.05], [0.72, 0.62], [-0.72, 0.62]].map(([lx, lz]) => {
      // tripod local frame aligned to the gun's rest yaw
      const cs = Math.cos(yawCenter), sn = Math.sin(yawCenter);
      const x = lx * cs + lz * sn, z = -lx * sn + lz * cs;
      return new THREE.Vector3(x, gy(gunX + x, gunZ + z) - gunY + 0.02, z);
    });
    for (const E of legEnds) {
      const d = new THREE.Vector3().subVectors(E, head); const L = d.length();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      tb.add(new THREE.CylinderGeometry(0.022, 0.028, L, 6), new THREE.Matrix4().compose(head.clone().lerp(E, 0.5), q, new THREE.Vector3(1, 1, 1)), M.steel, { uvScale: 0 });
      tb.add(new THREE.BoxGeometry(0.1, 0.02, 0.14), mat(E.x, E.y + 0.01, E.z), M.steel, { uvScale: 0 });   // feet
    }
    tb.add(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 10), mat(0, 0.95, 0), M.steel, { uvScale: 0 });
    tb.build(rig, targets, { layers: [CAMP_SHADOW_LAYER] });
  }
  // cradle (yaws)
  {
    const cb = new StaticBatch('hmgCradle');
    cb.add(new THREE.CylinderGeometry(0.045, 0.05, 0.12, 10), mat(0, 0.03, 0), M.steel, { uvScale: 0 });
    for (const s of [-1, 1]) cb.add(new THREE.BoxGeometry(0.02, 0.16, 0.1), mat(s * 0.085, 0.1, 0), M.steel, { uvScale: 0 });
    // traverse bar + T&E mechanism toward the rear
    cb.add(new THREE.BoxGeometry(0.03, 0.03, 0.42), mat(0, 0.02, 0.24), M.steel, { uvScale: 0 });
    cb.add(new THREE.CylinderGeometry(0.018, 0.018, 0.16, 6), mat(0, 0.09, 0.42), M.steel, { uvScale: 0 });
    cb.build(yawPivot, targets, { layers: [CAMP_SHADOW_LAYER] });
  }
  // gun body (pitches): receiver, barrel + jacket, grips, ammo box + belt
  const MUZZLE_Z = -1.56;
  {
    const gb = new StaticBatch('hmgBody');
    gb.add(new THREE.BoxGeometry(0.2, 0.2, 0.78), mat(0, 0.0, 0.02), M.steel, { uvScale: 0 });          // receiver
    gb.add(new THREE.BoxGeometry(0.21, 0.05, 0.5), mat(0, 0.12, -0.05), M.steel, { uvScale: 0 });       // top cover
    gb.add(new THREE.BoxGeometry(0.16, 0.08, 0.2), mat(0, -0.13, 0.08), M.steel, { uvScale: 0 });       // trigger housing
    // barrel jacket (perforated look: rings) + barrel
    gb.add(new THREE.CylinderGeometry(0.048, 0.048, 0.56, 12).rotateX(Math.PI / 2), mat(0, 0.0, -0.64), M.steel, { uvScale: 0 });
    for (let i = 0; i < 6; i++) gb.add(new THREE.CylinderGeometry(0.052, 0.052, 0.018, 12).rotateX(Math.PI / 2), mat(0, 0, -0.42 - i * 0.09), M.steel, { uvScale: 0 });
    gb.add(new THREE.CylinderGeometry(0.024, 0.026, 0.68, 10).rotateX(Math.PI / 2), mat(0, 0, -1.2), M.steel, { uvScale: 0 });
    gb.add(new THREE.CylinderGeometry(0.034, 0.03, 0.12, 10).rotateX(Math.PI / 2), mat(0, 0, MUZZLE_Z + 0.06), M.steel, { uvScale: 0 });  // flash hider
    gb.add(new THREE.BoxGeometry(0.012, 0.07, 0.02), mat(0, 0.06, -0.92), M.steel, { uvScale: 0 });     // front sight
    gb.add(new THREE.BoxGeometry(0.05, 0.06, 0.03), mat(0, 0.16, 0.18), M.steel, { uvScale: 0 });       // rear sight
    gb.add(new THREE.BoxGeometry(0.03, 0.03, 0.26), mat(0, 0.2, -0.12), M.steel, { uvScale: 0 });       // carry handle
    // spade grips + butterfly trigger
    for (const s of [-1, 1]) gb.add(new THREE.CylinderGeometry(0.02, 0.02, 0.16, 8), mat(s * 0.09, -0.02, 0.48), M.rubber, { uvScale: 0 });
    gb.add(new THREE.BoxGeometry(0.22, 0.025, 0.025), mat(0, 0.06, 0.48), M.steel, { uvScale: 0 });
    gb.add(new THREE.BoxGeometry(0.22, 0.025, 0.025), mat(0, -0.1, 0.48), M.steel, { uvScale: 0 });
    gb.add(new THREE.BoxGeometry(0.06, 0.03, 0.04), mat(0, -0.02, 0.44), M.steel, { uvScale: 0 });
    // ammo can on the left + a belt feeding into the receiver
    gb.add(new THREE.BoxGeometry(0.15, 0.24, 0.3), mat(-0.24, -0.1, -0.02), M.olive, { uvScale: 0.5 });
    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      gb.add(new THREE.BoxGeometry(0.035, 0.012, 0.1), mat(-0.22 + t * 0.12, 0.03 + Math.sin(t * Math.PI) * 0.06, -0.02, 0, 0, -0.6 + t * 1.0), M.wire, { uvScale: 0 });
    }
    gb.build(pitchPivot, targets, { layers: [CAMP_SHADOW_LAYER] });
  }
  const muzzle = new THREE.Object3D(); muzzle.name = 'hmgMuzzle';
  muzzle.position.set(0, 0, MUZZLE_Z);
  pitchPivot.add(muzzle);
  const eye = new THREE.Object3D(); eye.name = 'hmgEye';
  // pivot at 1.13 m; the eye 0.49 above the bore and 0.92 behind the pivot -> ~1.62 m standing eye
  eye.position.set(0, 0.49, 0.92);
  pitchPivot.add(eye);
  rig.updateMatrixWorld(true);
  const standAt = new THREE.Vector3(gunX - fdx * 1.05, 0, gunZ - fdz * 1.05);
  standAt.y = gy(standAt.x, standAt.z);
  col.circle(gunX + fdx * 0.2, gunZ + fdz * 0.2, 0.45);   // the tripod itself
  const fieldHalf = F ? F.halfAngle : 50 * D2R;
  const gun = {
    position: standAt,
    yawPivot, pitchPivot, muzzle, eye, rig,
    yawCenter, yawRange: fieldHalf + 8 * D2R, // a little travel past each edge of the clearing
    pitchRange: 0.26, pitchMin: -0.26, pitchMax: 0.2,
  };

  // ================================================================ ammo crates (features) + crate stacks
  const ammoCrateGeo = (() => {
    const parts = [new THREE.BoxGeometry(0.46, 0.3, 0.26).translate(0, 0.15, 0), new THREE.BoxGeometry(0.48, 0.03, 0.28).translate(0, 0.31, 0),
      new THREE.BoxGeometry(0.12, 0.025, 0.04).translate(0, 0.335, 0), new THREE.BoxGeometry(0.03, 0.06, 0.27).translate(0.2, 0.22, 0)];
    return mergeGeometries(parts.map((g) => g.toNonIndexed()));
  })();
  const ammoMat = M.olive;
  const ammoCrates = [];
  {
    // two each side of the rear opening, just inside the horseshoe
    const sx = Math.cos(fb + Math.PI / 2), sz = Math.sin(fb + Math.PI / 2);   // left of the field direction
    const spots = [[-1.25, -1.1], [-1.25, -0.6], [1.25, -1.1], [1.3, -0.55]];
    spots.forEach(([side, back], i) => {
      const x = gunX + sx * side + fdx * back, z = gunZ + sz * side + fdz * back;
      const m = new THREE.Mesh(ammoCrateGeo, ammoMat);
      m.position.set(x, gy(x, z) - 0.005, z);
      m.rotation.y = yawCenter + (rng() - 0.5) * 0.5 + (i % 2) * 0.1;
      m.castShadow = true; m.receiveShadow = true;
      m.name = `ammoCrate${i}`;
      m.layers.enable(CAMP_SHADOW_LAYER);
      group.add(m);
      targets.push(m);
      ammoCrates.push({ position: m.position.clone(), object3d: m });
    });
  }
  const woodCrate = (x, z, yaw, w = 1.1, h = 0.55, d = 0.55, yOff = 0, collide = true) => {
    const y = gy(x, z) + yOff;
    const base = mat(x, y, z, yaw);
    batch.add(new THREE.BoxGeometry(w, h, d), base.clone().multiply(mat(0, h / 2, 0)), M.oliveDark, { uvScale: 0.8 });
    for (const s of [-1, 1]) batch.add(new THREE.BoxGeometry(0.04, h + 0.01, d + 0.02), base.clone().multiply(mat(s * w * 0.38, h / 2, 0)), M.wood, { uvScale: 0 });
    if (collide) col.box(x, z, yaw, w / 2, d / 2);
  };
  const crateStack = (p, yaw) => {
    woodCrate(p.x, p.z, yaw);
    const ox = Math.cos(-yaw) * 0.0 + Math.sin(yaw) * 0.6, oz = Math.cos(yaw) * 0.6;
    woodCrate(p.x + ox, p.z + oz, yaw + 0.05);
    woodCrate(p.x + ox * 0.5, p.z + oz * 0.5, yaw - 0.1, 1.1, 0.55, 0.55, 0.55, false);
  };
  crateStack(P(-32, 9.5, 1.2), 0.3);
  crateStack(P(25, 8.0, 1.2), 0.9);
  crateStack(P(-150, 8.0, 1.2), 2.2);

  // ================================================================ military frame tents
  const tent = (p, yaw, L = 5.2, W = 3.6, wallH = 1.5, ridgeH = 2.7) => {
    const y = gy(p.x, p.z);
    const base = mat(p.x, y, p.z, yaw);
    const hw = W / 2, hl = L / 2;
    // walls slightly battered, roof two panels; door end (+Z local) rolled half open
    const v = [];
    const quad = (a, b, c, d) => v.push(...a, ...b, ...c, ...a, ...c, ...d);
    const lean = 0.12;
    quad([-hw, 0, -hl], [-hw + lean, wallH, -hl], [-hw + lean, wallH, hl], [-hw, 0, hl]);         // left wall
    quad([hw, 0, hl], [hw - lean, wallH, hl], [hw - lean, wallH, -hl], [hw, 0, -hl]);            // right wall
    quad([-hw + lean, wallH, -hl], [0, ridgeH, -hl], [0, ridgeH, hl], [-hw + lean, wallH, hl]);   // roof L
    quad([hw - lean, wallH, hl], [0, ridgeH, hl], [0, ridgeH, -hl], [hw - lean, wallH, -hl]);      // roof R
    // back end wall (pentagon)
    v.push(-hw, 0, -hl, hw, 0, -hl, hw - lean, wallH, -hl, -hw, 0, -hl, hw - lean, wallH, -hl, -hw + lean, wallH, -hl,
      -hw + lean, wallH, -hl, hw - lean, wallH, -hl, 0, ridgeH, -hl);
    // front: two half-height flaps either side of the open door + gable
    quad([-hw, 0, hl], [-hw + lean, wallH, hl], [-0.55, wallH, hl + 0.02], [-0.7, 0, hl + 0.05]);
    quad([0.7, 0, hl + 0.05], [0.55, wallH, hl + 0.02], [hw - lean, wallH, hl], [hw, 0, hl]);
    v.push(-hw + lean, wallH, hl, 0, ridgeH, hl, hw - lean, wallH, hl);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.computeVertexNormals();
    batch.add(g, base, M.canvas, { uvScale: 1.4 });
    // rolled door flap + ridge pole + guy stakes
    batch.add(new THREE.CylinderGeometry(0.09, 0.09, 1.1, 8).rotateZ(Math.PI / 2), base.clone().multiply(mat(0, wallH + 0.05, hl + 0.05)), M.canvas, { uvScale: 0.6 });
    batch.add(new THREE.CylinderGeometry(0.035, 0.035, ridgeH, 6), base.clone().multiply(mat(0, ridgeH / 2, hl - 0.05)), M.wood, { uvScale: 0 });
    batch.add(new THREE.CylinderGeometry(0.035, 0.035, ridgeH, 6), base.clone().multiply(mat(0, ridgeH / 2, -hl + 0.05)), M.wood, { uvScale: 0 });
    for (const s of [-1, 1]) for (const zz of [-hl + 0.4, 0, hl - 0.4]) {
      const gx = s * (hw + 0.9), gz = zz;
      const pts = [new THREE.Vector3(s * (hw - lean * 0.5), wallH - 0.05, zz), new THREE.Vector3(gx, 0.05, gz)];
      batch.add(new THREE.TubeGeometry(new THREE.LineCurve3(pts[0], pts[1]), 1, 0.006, 3), base, M.rubber, { uvScale: 0, shadow: false, solid: false });
      batch.add(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 4), base.clone().multiply(mat(gx, 0.08, gz, 0, 0, s * 0.4)), M.wood, { uvScale: 0, shadow: false });
    }
    // colliders: side walls + back wall (door end open)
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const w2 = (lx, lz) => ({ x: p.x + lx * cs + lz * sn, z: p.z - lx * sn + lz * cs });
    for (const s of [-1, 1]) { const a = w2(s * (hw - 0.25), -hl + 0.3), b = w2(s * (hw - 0.25), hl - 0.3); col.chain(a.x, a.z, b.x, b.z, 0.35); }
    { const a = w2(-hw + 0.3, -hl + 0.25), b = w2(hw - 0.3, -hl + 0.25); col.chain(a.x, a.z, b.x, b.z, 0.35); }
    // cot inside
    batch.add(new THREE.BoxGeometry(0.75, 0.06, 1.9), base.clone().multiply(mat(-hw + 0.75, 0.42, -0.3)), M.canvas, { uvScale: 0.8 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) batch.add(new THREE.BoxGeometry(0.03, 0.42, 0.03), base.clone().multiply(mat(-hw + 0.75 + sx * 0.33, 0.21, -0.3 + sz * 0.9)), M.steel, { uvScale: 0 });
    return { p, yaw, top: new THREE.Vector3(p.x, y + ridgeH, p.z), doorX: p.x + sn * (hl + 0.3), doorZ: p.z + cs * (hl + 0.3), corner: w2(hw - lean, hl) };
  };
  const tents = [];
  for (const [rel, r] of [[95, 11.5], [-95, 11.5], [180, 12.5]]) {
    const p = P(rel, r, 3.0);
    tents.push(tent(p, faceCentre(p.x, p.z)));
  }

  // ================================================================ vehicles: truck in camp, wrecks in the field
  const wheel = new THREE.CylinderGeometry(0.48, 0.48, 0.32, 14).rotateZ(Math.PI / 2);
  const truck = (x, z, yaw, { roll = 0, pitch = 0, canvas = true, missingWheel = -1 } = {}) => {
    const y = gy(x, z);
    const base = mat(x, y, z, yaw, pitch, roll);
    const B = (geo, lx, ly, lz, m, ry = 0, rx = 0, rz = 0, uv = 1) => batch.add(geo, base.clone().multiply(mat(lx, ly, lz, ry, rx, rz)), m, { uvScale: uv });
    // chassis + cab + hood (front = +Z local)
    B(new THREE.BoxGeometry(1.0, 0.25, 6.2), 0, 0.72, 0, M.steel, 0, 0, 0, 0);
    B(new THREE.BoxGeometry(2.25, 1.55, 1.7), 0, 1.75, 1.55, M.olive);
    B(new THREE.BoxGeometry(2.0, 1.0, 1.4), 0, 1.35, 3.05, M.olive);
    B(new THREE.BoxGeometry(1.9, 0.55, 0.05), 0, 2.15, 2.41, M.glass, 0, -0.15, 0, 0);    // windscreen (broken = dark)
    B(new THREE.BoxGeometry(2.3, 0.22, 0.18), 0, 0.95, 3.82, M.steel, 0, 0, 0, 0);          // bumper
    B(new THREE.BoxGeometry(1.4, 0.6, 0.06), 0, 1.45, 3.77, M.oliveDark, 0, 0, 0, 0.5);     // grille
    // bed
    B(new THREE.BoxGeometry(2.4, 0.12, 3.9), 0, 1.0, -1.65, M.oliveDark);
    for (const s of [-1, 1]) B(new THREE.BoxGeometry(0.06, 0.55, 3.9), s * 1.18, 1.32, -1.65, M.oliveDark);
    B(new THREE.BoxGeometry(2.4, 0.55, 0.06), 0, 1.32, -3.58, M.oliveDark);
    if (canvas) {
      // hoops + a torn canvas (two panels only)
      for (let i = 0; i < 4; i++) {
        const zz = -0.05 - i * 1.15;
        const hoop = new THREE.TorusGeometry(1.15, 0.025, 4, 12, Math.PI);
        B(hoop, 0, 1.55, zz, M.steel, 0, 0, 0, 0);
      }
      const cv = new THREE.CylinderGeometry(1.17, 1.17, 2.2, 12, 1, true, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2);
      B(cv, 0, 1.56, -0.9, M.canvas, Math.PI, 0, Math.PI / 2 - Math.PI / 2, 1.2);
    }
    // wheels (6)
    [[1.12, 2.9], [-1.12, 2.9], [1.12, -1.0], [-1.12, -1.0], [1.12, -2.4], [-1.12, -2.4]].forEach(([wx, wz], i) => {
      if (i === missingWheel) return;
      B(wheel, wx, 0.48, wz, M.rubber, 0, 0, 0, 0);
    });
    // footprint colliders
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const fwdX = sn, fwdZ = cs;
    col.chain(x - fwdX * 3.3, z - fwdZ * 3.3, x + fwdX * 3.6, z + fwdZ * 3.6, 1.2);
  };
  const jeep = (x, z, yaw, rollOver = true) => {
    const y = gy(x, z);
    // rolled onto its side: roll 82 deg about the long axis, lifted so the side rests on the ground
    const base = mat(x, y + (rollOver ? 0.85 : 0), z, yaw, 0, rollOver ? 1.43 : 0);
    const B = (geo, lx, ly, lz, m, uv = 1, ry = 0, rx = 0, rz = 0) => batch.add(geo, base.clone().multiply(mat(lx, ly - (rollOver ? 0.85 : 0), lz, ry, rx, rz)), m, { uvScale: uv });
    B(new THREE.BoxGeometry(1.65, 0.75, 3.4), 0, 0.85, 0, M.olive);
    B(new THREE.BoxGeometry(1.5, 0.35, 1.1), 0, 1.35, 1.0, M.olive);
    B(new THREE.BoxGeometry(1.55, 0.5, 0.05), 0, 1.5, 0.35, M.steel, 0, 0, -0.25, 0);
    B(new THREE.BoxGeometry(1.2, 0.08, 0.6), 0, 1.25, -0.6, M.canvas, 0.6);
    for (const [wx, wz] of [[0.85, 1.1], [-0.85, 1.1], [0.85, -1.1], [-0.85, -1.1]]) B(new THREE.CylinderGeometry(0.38, 0.38, 0.26, 12).rotateZ(Math.PI / 2), wx, 0.38, wz, M.rubber, 0);
    const fwdX = Math.sin(yaw), fwdZ = Math.cos(yaw);
    col.chain(x - fwdX * 1.5, z - fwdZ * 1.5, x + fwdX * 1.5, z + fwdZ * 1.5, 1.0);
  };
  {
    const t = P(60, 13.5, 1.5);
    truck(t.x, t.z, -t.b + 0.15, { missingWheel: 2, roll: -0.05, pitch: 0.02 });
    if (F) {
      const fp = (relDeg, d) => ({ x: F.apex.x + Math.cos(fb + relDeg * D2R) * d, z: F.apex.z + Math.sin(fb + relDeg * D2R) * d });
      const w1 = fp(-24, 36);
      truck(w1.x, w1.z, 2.3, { missingWheel: 0, roll: 0.12, pitch: -0.04, canvas: false });
      const w2 = fp(21, 52);
      jeep(w2.x, w2.z, 0.7, true);
      const w3 = fp(-6, 66);
      jeep(w3.x, w3.z, 2.6, false);
      gun.coverWrecks = [w1, w2, w3];
    }
  }

  // ================================================================ jersey barriers
  const jerseyGeo = (() => {
    const s = new THREE.Shape();
    s.moveTo(-0.3, 0); s.lineTo(0.3, 0); s.lineTo(0.3, 0.08); s.lineTo(0.17, 0.3); s.lineTo(0.08, 0.81); s.lineTo(-0.08, 0.81); s.lineTo(-0.17, 0.3); s.lineTo(-0.3, 0.08); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 3.0, bevelEnabled: false });
    g.translate(0, 0, -1.5);
    return g;
  })();
  const jersey = (x, z, yaw) => {
    batch.add(jerseyGeo, mat(x, gy(x, z) - 0.02, z, yaw), M.concrete, { uvScale: 1.4 });
    const ax = Math.sin(yaw), az = Math.cos(yaw);
    col.chain(x - ax * 1.25, z - az * 1.25, x + ax * 1.25, z + az * 1.25, 0.38);
  };
  // chicanes either side of each trail gap
  for (const g of C.gaps) {
    const b = Math.atan2(g.dirZ, g.dirX);
    for (const s of [-1, 1]) {
      const a = b + s * Math.atan2(3.6, C.radius - 2);
      const r = C.radius - 2.2;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      jersey(x, z, -a);   // long axis tangential
    }
  }
  // staggered cover in front of the emplacement (zombie side) + one knocked askew
  if (F) {
    for (const [rel, d, ry] of [[-28, 9, 0.3], [30, 10.5, -0.4], [4, 15, 1.2]]) {
      const x = F.apex.x + Math.cos(fb + rel * D2R) * d, z = F.apex.z + Math.sin(fb + rel * D2R) * d;
      jersey(x, z, -fb + ry);
    }
  }

  // ================================================================ concertina wire along both flanks (one gap each)
  const extraEntrances = [];
  const coilR = 0.42;
  const wireRun = (pts) => {
    // pts: polyline on the ground; coil follows it, pickets every ~3 m
    for (let i = 0; i < pts.length - 1; i++) {
      const A = pts[i], B = pts[i + 1];
      const L = Math.hypot(B.x - A.x, B.z - A.z);
      const ux = (B.x - A.x) / L, uz = (B.z - A.z) / L;
      const turns = Math.round(L / 0.22);
      const seg = turns * 9;
      for (const ph of [0, 0.6]) {
        const hp = [];
        for (let k = 0; k <= seg; k++) {
          const t = k / seg;
          const a = t * turns * Math.PI * 2 + ph;
          const x = A.x + ux * L * t, z = A.z + uz * L * t;
          const r = coilR * (ph ? 0.92 : 1);
          const g = gy(x, z);
          hp.push(new THREE.Vector3(x + -uz * Math.cos(a) * r, g + coilR + Math.sin(a) * r * 0.95, z + ux * Math.cos(a) * r));
        }
        batch.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hp), seg, 0.008, 3), I, M.wire, { uvScale: 0, solid: false, shadow: true });
      }
      const nP = Math.max(1, Math.round(L / 3));
      for (let k = 0; k <= nP; k++) {
        const t = k / nP;
        const x = A.x + ux * L * t, z = A.z + uz * L * t;
        batch.add(new THREE.BoxGeometry(0.04, 1.1, 0.04), mat(x, gy(x, z) + 0.45, z, rng(), 0.08 * (rng() - 0.5)), M.steel, { uvScale: 0 });
      }
      col.chain(A.x, A.z, B.x, B.z, 0.5);
    }
  };
  const arcPts = (fromRel, toRel, r) => {
    const out = [];
    const n = Math.max(2, Math.ceil(Math.abs(toRel - fromRel) * D2R * r / 4));
    for (let i = 0; i <= n; i++) {
      const b = fb + (fromRel + (toRel - fromRel) * (i / n)) * D2R;
      out.push({ x: cx + Math.cos(b) * r, z: cz + Math.sin(b) * r });
    }
    return out;
  };
  const wireR = C.radius - 0.8;
  const gapHalf = 7.5;   // degrees either side of the flank gap centre (~5 m at r 19)
  for (const s of [-1, 1]) {
    const gapRel = s * 62;                   // flank gaps, just inside the field edges
    const from = s * 44, to = s * 118;       // wire from the field edge back along the flank
    wireRun(arcPts(from, gapRel - s * gapHalf, wireR));
    wireRun(arcPts(gapRel + s * gapHalf, to, wireR));
    const gb = fb + gapRel * D2R;
    extraEntrances.push({ x: +(cx + Math.cos(gb) * C.radius).toFixed(3), z: +(cz + Math.sin(gb) * C.radius).toFixed(3), flank: true, side: s > 0 ? 'left' : 'right' });
  }

  // ================================================================ radio mast + red beacon, flag pole, dead floods
  let beaconPos;
  {
    const p = P(125, 15.0, 1.2);
    const y0 = gy(p.x, p.z), H = 9.0;
    const legs = [0, 1, 2].map((k) => { const a = k * 2.094; return (t) => new THREE.Vector3(p.x + Math.cos(a) * (0.38 - 0.3 * t), y0 + t * H, p.z + Math.sin(a) * (0.38 - 0.3 * t)); });
    const strut = (A, B, r) => {
      const d = new THREE.Vector3().subVectors(B, A); const L = d.length();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      batch.add(new THREE.CylinderGeometry(r, r, L, 4), new THREE.Matrix4().compose(A.clone().lerp(B, 0.5), q, new THREE.Vector3(1, 1, 1)), M.steel, { uvScale: 0 });
    };
    for (const L of legs) strut(L(0), L(1), 0.025);
    for (let i = 1; i <= 10; i++) for (let k = 0; k < 3; k++) { strut(legs[k](i / 10), legs[(k + 1) % 3](i / 10), 0.01); strut(legs[k]((i - 1) / 10), legs[(k + 1) % 3](i / 10), 0.008); }
    strut(new THREE.Vector3(p.x, y0 + H, p.z), new THREE.Vector3(p.x, y0 + H + 2.2, p.z), 0.012);   // whip antenna
    // guy wires
    for (let k = 0; k < 3; k++) {
      const a = k * 2.094 + 0.5;
      const A = new THREE.Vector3(p.x, y0 + H * 0.8, p.z), B = new THREE.Vector3(p.x + Math.cos(a) * 5, 0, p.z + Math.sin(a) * 5);
      B.y = gy(B.x, B.z);
      batch.add(new THREE.TubeGeometry(new THREE.LineCurve3(A, B), 1, 0.006, 3), I, M.wire, { uvScale: 0, shadow: false, solid: false });
    }
    // radio box at the base
    batch.add(new THREE.BoxGeometry(0.6, 0.45, 0.4), mat(p.x + 0.8, y0 + 0.22, p.z + 0.3, 0.4), M.oliveDark, { uvScale: 0.5 });
    col.circle(p.x, p.z, 0.6);
    col.circle(p.x + 0.8, p.z + 0.3, 0.4);
    beaconPos = new THREE.Vector3(p.x, y0 + H + 0.1, p.z);
  }
  const flagP = P(-120, 6.5, 1.0);
  let flagMesh;
  {
    const y0 = gy(flagP.x, flagP.z);
    batch.add(new THREE.CylinderGeometry(0.035, 0.045, 6.2, 8), mat(flagP.x, y0 + 3.1, flagP.z), M.steel, { uvScale: 0 });
    batch.add(new THREE.SphereGeometry(0.06, 8, 6), mat(flagP.x, y0 + 6.22, flagP.z), M.steel, { uvScale: 0 });
    col.circle(flagP.x, flagP.z, 0.2);
    const fg = new THREE.PlaneGeometry(1.4, 0.85, 14, 6);
    fg.translate(0.7, 0, 0);
    const pp = fg.attributes.position;
    for (let i = 0; i < pp.count; i++) {
      const x = pp.getX(i);
      pp.setZ(i, Math.sin(x * 4.2) * 0.08 * x + Math.sin(x * 9 + pp.getY(i) * 3) * 0.02);
      pp.setY(i, pp.getY(i) - x * x * 0.12);     // droops (no wind tonight)
    }
    fg.computeVertexNormals();
    const c = document.createElement('canvas'); c.width = 256; c.height = 160;
    const g2 = c.getContext('2d');
    g2.fillStyle = '#4b5136'; g2.fillRect(0, 0, 256, 160);
    g2.fillStyle = '#2c2f20'; g2.fillRect(0, 0, 256, 34); g2.fillRect(0, 126, 256, 34);
    g2.fillStyle = '#8c8a6c'; g2.font = 'bold 54px "Courier New", monospace'; g2.fillText('E', 32, 102);
    g2.globalCompositeOperation = 'destination-out';
    const r2 = mulberry32(77);
    for (let k = 0; k < 26; k++) { g2.beginPath(); g2.arc(200 + r2() * 70, r2() * 160, 6 + r2() * 16, 0, 6.28); g2.fill(); }
    for (let k = 0; k < 30; k++) { g2.fillRect(r2() * 256, r2() * 160, 2 + r2() * 4, 2 + r2() * 4); }
    const ft = new THREE.CanvasTexture(c); ft.colorSpace = THREE.SRGBColorSpace;
    flagMesh = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ map: ft, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1 }));
    flagMesh.position.set(flagP.x + 0.04, y0 + 5.75, flagP.z);
    flagMesh.rotation.y = rng() * 6.28;
    flagMesh.castShadow = true;
    flagMesh.layers.enable(CAMP_SHADOW_LAYER);
    flagMesh.name = 'flag';
    group.add(flagMesh);
  }
  // dead floodlight stands: one upright facing the field, one knocked over
  const deadFlood = (p, fallen) => {
    const y0 = gy(p.x, p.z);
    const yaw = Math.atan2(-fdx, -fdz) + (rng() - 0.5) * 0.6;
    const base = fallen ? mat(p.x, y0 + 0.2, p.z, yaw, 0, 1.45) : mat(p.x, y0, p.z, yaw);
    const B = (geo, x, y, z, m, rx = 0) => batch.add(geo, base.clone().multiply(mat(x, y, z, 0, rx)), m, { uvScale: 0 });
    B(new THREE.CylinderGeometry(0.035, 0.035, 3.0, 6), 0, 1.5, 0, M.steel);
    for (let k = 0; k < 3; k++) { const a = k * 2.094; batch.add(new THREE.CylinderGeometry(0.02, 0.02, 1.3, 4), base.clone().multiply(mat(Math.cos(a) * 0.4, 0.45, Math.sin(a) * 0.4, -a, 0, 0.0)).multiply(new THREE.Matrix4().makeRotationZ(0.7)), M.steel, { uvScale: 0 }); }
    B(new THREE.BoxGeometry(0.7, 0.06, 0.06), 0, 3.0, 0, M.steel);
    for (const s of [-1, 1]) {
      B(new THREE.BoxGeometry(0.32, 0.26, 0.16), s * 0.25, 3.12, 0, M.oliveDark, -0.25);
      B(new THREE.BoxGeometry(0.27, 0.21, 0.01), s * 0.25, 3.1, -0.085, M.glass, -0.25);
    }
    col.circle(p.x, p.z, fallen ? 0.5 : 0.45);
  };
  deadFlood(P(40, 16.0, 1.0), false);
  deadFlood(P(-40, 15.5, 1.0), true);

  // ================================================================ chem lights, red emergency lamps, work light
  const chemPos = [];
  for (const [rel, r] of [[150, 3.5], [-160, 5.0], [100, 7.5], [-70, 9.0], [10, 4.0]]) {
    const p = P(rel, r, 0.3);
    chemPos.push(new THREE.Vector3(p.x, gy(p.x, p.z) + 0.03, p.z));
  }
  const chemMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.012, 0.012, 0.15, 6).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff }), chemPos.length);
  chemPos.forEach((p, i) => { chemMesh.setMatrixAt(i, mat(p.x, p.y, p.z, i * 1.7)); chemMesh.setColorAt(i, new THREE.Color(0.6, 3.2, 0.9)); });
  chemMesh.name = 'chemLights';
  chemMesh.computeBoundingSphere();
  group.add(chemMesh);
  // red lamps: on the corner of the left tent + on a short post by the ammo area
  const redPos = [];
  {
    const t0 = tents[0];
    redPos.push(new THREE.Vector3(t0.corner.x, gy(t0.corner.x, t0.corner.z) + 1.55, t0.corner.z));
    const p = P(-20, 8.0, 0.4);
    const y0 = gy(p.x, p.z);
    batch.add(new THREE.CylinderGeometry(0.04, 0.05, 1.7, 6), mat(p.x, y0 + 0.85, p.z), M.wood, { uvScale: 0 });
    col.circle(p.x, p.z, 0.15);
    redPos.push(new THREE.Vector3(p.x, y0 + 1.75, p.z));
  }
  const redMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.14, 0.12), new THREE.MeshBasicMaterial({ color: 0xffffff }), redPos.length);
  redPos.forEach((p, i) => { redMesh.setMatrixAt(i, mat(p.x, p.y, p.z, i)); redMesh.setColorAt(i, new THREE.Color(4.0, 0.25, 0.12)); });
  redMesh.name = 'redLamps';
  redMesh.computeBoundingSphere();
  group.add(redMesh);
  // work light: a stand behind the left crate stack, aimed across the camp at the emplacement
  const wl = P(165, 8.0, 1.0);
  const wlY = gy(wl.x, wl.z);
  const wlPos = new THREE.Vector3(wl.x, wlY + 2.7, wl.z);
  const wlAim = new THREE.Vector3(cx + fdx * 6, centre.y, cz + fdz * 6);
  const wlDir = new THREE.Vector3().subVectors(wlAim, wlPos).normalize();
  {
    batch.add(new THREE.CylinderGeometry(0.035, 0.035, 2.6, 6), mat(wl.x, wlY + 1.3, wl.z), M.steel, { uvScale: 0 });
    for (let k = 0; k < 3; k++) { const a = k * 2.094; batch.add(new THREE.CylinderGeometry(0.02, 0.02, 1.2, 4), mat(wl.x + Math.cos(a) * 0.38, wlY + 0.42, wl.z + Math.sin(a) * 0.38, -a).multiply(new THREE.Matrix4().makeRotationZ(0.7)), M.steel, { uvScale: 0 }); }
    const zAx = wlDir.clone().negate(), xAx = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), zAx).normalize(), yAx = new THREE.Vector3().crossVectors(zAx, xAx);
    const basis = new THREE.Matrix4().makeBasis(xAx, yAx, zAx).setPosition(wlPos);
    batch.add(new THREE.BoxGeometry(0.36, 0.28, 0.18), basis, M.oliveDark, { uvScale: 0 });
    col.circle(wl.x, wl.z, 0.4);
  }
  const wlLens = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.22, 0.01), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  {
    const zAx = wlDir.clone().negate(), xAx = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), zAx).normalize(), yAx = new THREE.Vector3().crossVectors(zAx, xAx);
    wlLens.matrix.makeBasis(xAx, yAx, zAx).setPosition(wlPos.clone().addScaledVector(wlDir, 0.095));
    wlLens.matrixAutoUpdate = false;
    wlLens.name = 'workLightLens';
    group.add(wlLens);
  }
  let wlCone = null;
  if (settings.lightShafts) {
    wlCone = new THREE.Mesh(coneGeometry(8, 2.6, 0.14), coneMaterial(0xcfe0ff, 0.05, fog));
    wlCone.position.copy(wlPos).addScaledVector(wlDir, 0.1);
    wlCone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), wlDir);
    wlCone.renderOrder = 12;
    wlCone.frustumCulled = false;
    wlCone.name = 'workLightShaft';
    group.add(wlCone);
  }

  batch.build(group, targets, { layers: [CAMP_SHADOW_LAYER] });
  const sandbags = new THREE.InstancedMesh(bagGeo, M.sandbag, bags.length);
  bags.forEach((m, i) => { sandbags.setMatrixAt(i, m); sandbags.setColorAt(i, new THREE.Color().setScalar(0.82 + rng() * 0.3)); });
  sandbags.castShadow = true; sandbags.receiveShadow = true;
  sandbags.name = 'sandbags';
  sandbags.computeBoundingSphere();
  sandbags.layers.enable(CAMP_SHADOW_LAYER);
  group.add(sandbags);
  targets.push(sandbags);

  // glows: chem (green), red lamps, work light, beacon (separate so it can blink)
  const chemGlow = createGlowSprites({ scene: group, fog, name: 'chemGlow', flicker: 0.03, items: chemPos.map((p, i) => ({ pos: p.clone().add(new THREE.Vector3(0, 0.05, 0)), size: 0.9, color: [0.08, 0.5, 0.15], seed: i * 0.3, fogScale: 0.8 })) });
  const redGlow = createGlowSprites({ scene: group, fog, name: 'redLampGlow', flicker: 0.06, items: redPos.map((p, i) => ({ pos: p, size: 1.6, color: [0.75, 0.05, 0.03], seed: 0.2 + i * 0.4, fogScale: 0.6 })) });
  const wlGlow = createGlowSprites({ scene: group, fog, name: 'workLightGlow', flicker: 0.0, items: [{ pos: wlPos.clone().addScaledVector(wlDir, 0.2), size: 0.75, color: [0.45, 0.5, 0.58], seed: 0.1, fogScale: 0.5 }] });
  const beacon = createGlowSprites({ scene, fog, name: 'mastBeacon', flicker: 0.0, items: [{ pos: beaconPos, size: 3.4, color: [1.0, 0.06, 0.03], seed: 0.7, fogScale: 0.12 }] });
  const beaconLamp = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  beaconLamp.position.copy(beaconPos);
  beaconLamp.name = 'mastBeaconLamp';
  group.add(beaconLamp);

  // ================================================================ light rig (shared pool)
  const rig2 = pool.register({
    id: 'military', centre, range: 110,
    slots: [
      { kind: 'main', position: wlPos.clone().addScaledVector(wlDir, 0.2), target: wlAim, color: 0xcfe0ff, intensity: 150, distance: 36, angle: 0.62, penumbra: 0.6, decay: 1.3 },
      { kind: 'point', position: redPos[1].clone().add(new THREE.Vector3(0, -0.1, 0)), color: 0xff2a14, intensity: 7, distance: 12, decay: 1.8 },
    ],
    levels: () => wLevels,
  });
  const wLevels = [1, 1];

  // flicker state for the work light: mostly on with a buzz, random dropouts
  const fl = { until: 0, off: false, next: 2 };
  scene.add(group);
  group.updateMatrixWorld(true);

  const field = F ? {
    apex: new THREE.Vector3(F.apex.x, gy(F.apex.x, F.apex.z), F.apex.z),
    dirX: fdx, dirZ: fdz, bearing: fb, halfAngle: F.halfAngle, depth: F.depth,
    /** u in [0,1] across the arc (0 = right edge looking down the field, 1 = left), v in [0,1] depth fraction. */
    sample(u, v) {
      const a = fb + (u * 2 - 1) * F.halfAngle;
      const d = Math.max(4, v * F.depth);
      const x = F.apex.x + Math.cos(a) * d, z = F.apex.z + Math.sin(a) * d;
      return { x, y: gy(x, z), z };
    },
  } : null;

  const wlBase = new THREE.Color(5.5, 5.9, 6.6);
  return {
    id: C.id, group, centre, extraEntrances,
    features: { gun, ammoCrates, field },
    stats: { sandbags: bags.length, colliders: col.count, tris: Math.round(batch.tris), tents: tents.length },
    update(dt, t) {
      chemGlow.update(); redGlow.update(); wlGlow.update(); beacon.update();
      // work light flicker
      if (t > fl.next) {
        fl.off = !fl.off;
        fl.next = t + (fl.off ? 0.04 + rng() * 0.18 : 0.6 + rng() * 4.5);
      }
      const buzz = 0.86 + 0.14 * Math.sin(t * 120.0) * Math.sin(t * 7.1);
      const lv = fl.off ? 0.08 : buzz;
      wLevels[0] = lv;
      wLevels[1] = 0.85 + 0.15 * Math.sin(t * 2.1);
      wlLens.material.color.copy(wlBase).multiplyScalar(lv);
      wlGlow.uniforms.uIntensity.value = lv;
      if (wlCone) wlCone.material.uniforms.uIntensity.value = 0.05 * lv;
      // beacon: short red blink once a second
      const on = (t % 1.4) < 0.22;
      beacon.uniforms.uIntensity.value = on ? 1 : 0;
      beaconLamp.material.color.setRGB(on ? 5 : 0.08, on ? 0.2 : 0, on ? 0.1 : 0);
    },
  };
}
