import * as THREE from 'three';
import { StaticBatch, pbr, mat, makeColliders, CAMP_SHADOW_LAYER } from './campKit.js';
import { createGlowSprites } from './glow.js';

// The staircase mesh and its travel path use the same flights and landings.
export function createWatchtower({ scene, camp, getHeightAt, tex, pool, fog, colliders, raycastTargets }) {
  const stories = 6, rise = 3, H = stories * rise, edge = 3.5, foot = 4.55;
  const rim = 6.35; // walk past the flared feet and look back under the deck
  const well = 2, run = 1.8, rungSpacing = 0.255;
  const centre = new THREE.Vector3(camp.x, getHeightAt(camp.x, camp.z), camp.z);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const at = (x, y, z) => V(x, y, z).add(centre);
  const group = new THREE.Group(), frame = new THREE.Group();
  group.name = 'fireWatchtower';
  group.position.copy(centre);
  group.add(frame);
  scene.add(group);
  const col = makeColliders(colliders);
  const wood = pbr(tex.linen, { color: 0x71452a, useMap: false, normalScale: 0.5 });
  const board = pbr(tex.linen, { color: 0x896640, useMap: false, normalScale: 0.45 });
  const roof = pbr(tex.greenMetal, { color: 0x84a59e, metalness: 0.32 });
  const iron = pbr(tex.greenMetal, { color: 0x384349, useMap: false, metalness: 0.5 });
  const yellow = pbr(tex.rustyPaint, { color: 0xe99a32, useMap: false, metalness: 0.2 });
  const steel = pbr(tex.greenMetal, { color: 0x889797, useMap: false, metalness: 0.45 });
  const siding = pbr(tex.concrete, { color: 0xffebc0 });
  const stone = pbr(tex.concrete);
  const warning = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.75, 0.38) });
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 2.7, 0.9) });
  const beacon = new THREE.MeshBasicMaterial();
  const cube = new THREE.BoxGeometry();
  const stages = ['footings', 'trestle', 'platform', 'lookout'].map(name => new StaticBatch(name));
  const [base, legs, deck, top] = stages;
  const box = (batch, m, x, y, z, w, h, d, yaw = 0, roll = 0) =>
    batch.add(cube, mat(x, y, z, yaw, 0, roll, w, h, d), m, { solid: batch === base, shadow: m !== lamp });
  function beam(batch, m, a, b, w, d = w) {
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize());
    const matrix = new THREE.Matrix4().compose(a.clone().lerp(b, 0.5), q, V(w, a.distanceTo(b), d));
    batch.add(cube, matrix, m, { solid: false });
  }
  const signs = [-1, 1], supports = [], ladders = [];
  const lamps = [], posts = [];
  const upper = makeColliders(posts);
  const width = y => THREE.MathUtils.lerp(foot, 3.05, (y - 1.7) / (H - 1.7));
  for (const i of signs) for (const j of signs) {
    const x = i * foot, z = j * foot;
    const p = at(x, 0, z);
    supports.push(p);
    col.circle(p.x, p.z, 0.55);
    box(base, stone, x, 0.22, z, 0.86, 0.58, 0.86);
    box(base, iron, x, 0.57, z, 0.55, 0.19, 0.55);
    box(base, wood, x, 1.18, z, 0.41, 1.25, 0.41);
    for (const y of [0.78, 1.55]) box(base, yellow, x, y, z, 0.44, 0.12, 0.44);
    box(base, warning, x, 1.72, z, 0.42, 0.045, 0.42);
    lamps.push({ pos: V(x, 1.72, z), size: 1.6, color: [0.8, 0.32, 0.05] });
    // Splayed steel uprights, gussets and six tiers of diagonal bracing.
    // The central spine is inset to leave both ladder lanes unobstructed.
    beam(legs, steel, V(x, 1.7, z), V(i * 3.05, H, j * 3.05), 0.22);
    for (let level = 0; level < stories; level++) {
      const y0 = level ? level * rise : 1.78, y1 = (level + 1) * rise;
      const a = width(y0), b = width(y1);
      const lo = V(i * a, y0, j * a), hi = V(i * b, y1, j * b);
      box(legs, iron, hi.x, y1 - 0.1, hi.z, 0.29, 0.38, 0.29);
      box(legs, yellow, hi.x, y1, hi.z, 0.3, 0.065, 0.3);
      beam(legs, steel, hi, V(0, y1, j * 3.06), 0.12);
      if (j === 1) box(legs, steel, i * b, y1, 0, 0.13, 0.16, 2 * b);
      if (!level) continue;
      beam(legs, steel, lo, V(i * b, y1, -j * b), 0.082);
      beam(legs, steel, lo, V(0, y1, j * 3.06), 0.085);
      beam(legs, steel, hi, V(0, y0, j * 3.06), 0.085);
    }
    // Corner sightlines remain open above the feet.
    for (let k = 0; k < 4; k++) {
      box(deck, yellow, i * (2.78 + k * 0.16), H + 0.004, j * 3.34, 0.07, 0.008, 0.28, i * j * 0.47);
    }
  }

  // The final flight rises into a notch on the east side of the catwalk.
  const steps = 16, path = [], lane = 0.68;
  const stairStart = at(well - lane, 0, -run - lane);
  path.push(stairStart);
  for (let level = 0; level < stories; level++) {
    const dir = level % 2 ? -1 : 1, x = well - dir * lane, y = level * rise;
    const batch = level === stories - 1 ? deck : legs;
    // Carry the landing loads into the outer frame.
    if (level) {
      box(legs, steel, 0, y - 0.17, -dir * (run + lane), 2 * width(y), 0.19, 0.13);
    }
    const startZ = -dir * run, endZ = dir * run;
    path.push(at(x, y, startZ), at(x, y + rise, endZ));
    for (let k = 1; k <= steps; k++) {
      const z = startZ + dir * (k - 0.5) * run * 2 / steps;
      box(batch, k % 4 ? steel : yellow, x, y + k * rise / steps - 0.025, z, 1.22, 0.05, 0.24);
    }
    for (const sign of signs) {
      const railX = x + sign * 0.59;
      for (const h of [0, 0.96]) {
        beam(batch, h ? steel : iron, V(railX, y + h, startZ), V(railX, y + rise + h, endZ), h ? 0.045 : 0.115);
      }
      for (let k = 0; k <= 4; k++) box(batch, steel, railX, y + rise * k / 4 + 0.48, startZ + dir * run * k / 2, 0.04, 1, 0.04);
    }
    if (level < stories - 1) {
      const landingZ = endZ + dir * lane;
      box(legs, iron, well, y + rise - 0.07, landingZ, 2.74, 0.14, 1.42);
      box(legs, lamp, well, y + rise - 0.085, landingZ + dir * 0.72, 0.46, 0.046, 0.04);
      for (const sign of signs) {
        box(legs, steel, well + sign * 1.33, y + rise + 0.45, landingZ + dir * lane, 0.055, 1, 0.055);
        box(legs, steel, well + sign * 1.33, y + rise + 0.94, landingZ, 0.05, 0.05, 1.42);
      }
      box(legs, yellow, well, y + rise + 0.94, landingZ + dir * lane, 2.72, 0.05, 0.05);
      // Half circle between flights so feet and camera turn together.
      for (let j = 1; j < 8; j++) {
        const a = Math.PI * j / 8;
        path.push(at(well - dir * lane * Math.cos(a), y + rise, endZ + dir * lane * Math.sin(a)));
      }
    }
  }
  path.push(at(well + lane, H, -run - lane));
  const spline = new THREE.CurvePath();
  for (let k = 1; k < path.length; k++) spline.add(new THREE.LineCurve3(path[k - 1], path[k]));
  const stairs = {
    kind: 'stairs', bottom: stairStart, top: path.at(-1), length: spline.getLength(),
    sample(t, out) { return spline.getPoint(THREE.MathUtils.clamp(t, 0, 1), out); },
  };

  for (let k = 0; k < 35; k++) {
    const z = -3.4 + k * 0.2, end = Math.abs(z) < run - 0.01 ? well : edge;
    box(deck, k % 3 ? wood : board, (end - edge) / 2, H - 0.062, z, edge + end, 0.124, 0.193);
  }
  for (const i of signs) {
    const side = edge * i;
    ladders.push({ kind: 'ladder', side: i, bottom: at(0, 0, side + i * 0.55), top: at(0, H, side - i * 0.65) });
    box(deck, iron, 0, H - 0.28, i * 3.08, 7, 0.33, 0.25);
    box(deck, iron, i * 3.38, H - 0.28, 0, 0.16, 0.32, 7);
    for (const j of signs) {
      box(deck, iron, j * 0.47, H / 2 + 0.4, side + 0.12 * i, 0.085, H + 0.8, 0.1);
      box(deck, yellow, j * 0.47, H + 0.48, side + 0.12 * i, 0.09, 0.7, 0.105);
      for (let k = 1; k < stories; k++) {
        box(deck, iron, j * 0.47, k * rise, 3.39 * i, 0.085, 0.11, 0.52);
      }
    }
    for (let k = 1; k * rungSpacing < H; k++) box(deck, k % 4 ? iron : yellow, 0, k * rungSpacing, side + 0.12 * i, 0.91, 0.055, 0.075);
    // Border the open stairwell on both long sides.
    const railX = i > 0 ? well : edge;
    for (const h of [0.46, 0.98]) box(top, steel, railX, H + h, 0, 0.055, 0.05, run * 2);
    for (const z of [-run, 0, run]) box(top, steel, railX, H + 0.5, z, 0.055, 1, 0.055);
    // Open lookout cabin, pale fascia and shallow corrugated metal roof.
    const cx = -0.56;
    for (const j of signs) {
      box(top, iron, cx + j * 2, H + 1.4, i * 2.05, 0.115, 2.8, 0.115);
      beam(top, steel, V(cx + j * 2, H + 2, i * 2.05), V(cx + j * 1.32, H + 2.7, i * 2.05), 0.095);
      box(top, siding, cx + j * 1.64, H + 1.37, i * 2.05, 0.61, 2.7, 0.07);
      const a = at(cx + j * 1.4, H, i * 2.05), b = at(cx + j * 2, H, i * 2.05);
      upper.chain(a.x, a.z, b.x, b.z, 0.11);
    }
    box(top, siding, cx, H + 2.52, i * 2.05, 4.1, 0.45, 0.11);
    box(top, siding, cx + i * 2, H + 2.52, 0, 0.11, 0.45, 4.1);
    box(top, lamp, cx, H + 2.32, i * 2.12, 2.73, 0.035, 0.045);
    box(top, iron, cx + i * 2.48, H + 2.9 - i * 0.14, 0, 0.09, 0.16, 5.05);
    box(deck, iron, i * 3.4, H - 0.22, 0, 0.36, 0.17, 1.26);
    box(deck, lamp, i * 3.4, H - 0.32, 0, 0.16, 0.08, 1.1);
    // Side floods illuminate the feet, well below the deck.
    box(legs, iron, i * 4.1, H * 0.52, 0, 0.92, 0.16, 0.48);
    box(legs, lamp, i * 4.4, H * 0.52 - 0.1, 0, 0.27, 0.06, 0.43);
    // Paired stacks of cut lumber at the build point.
    for (let k = 0; k < 6; k++) box(base, k % 2 ? wood : board, 2.1 * i, 0.09 + k * 0.14, -5.35, 1.85 - k * 0.055, 0.13, 0.68);
    for (const dx of [-0.49, 0.49]) box(base, iron, 2.1 * i + dx, 0.43, -5.35, 0.06, 0.87, 0.7);
    col.box(centre.x + 2.1 * i, centre.z - 5.35, 0, 0.92, 0.34);
  }
  // Observation catwalk. The clear panels are unlit so the flashlight
  // cannot wash out enemies below. Keep a separate opening at each ladder.
  const glass = new THREE.MeshBasicMaterial({
    color: 0x78acb6, transparent: true, opacity: 0.075, depthWrite: false, side: THREE.DoubleSide,
  });
  const pane = (x, z, w, d) => deck.add(new THREE.PlaneGeometry(w, d),
    mat(x, H, z, 0, -Math.PI / 2), glass, { solid: false, shadow: false });
  const hatch = 0.72, hatchEnd = edge + 1.12, mid = (edge + rim) / 2;
  const openings = [{ x0: well, x1: edge, z0: -run, z1: run }];
  for (const i of signs) {
    pane(i * mid, 0, rim - edge, rim * 2);
    pane(0, i * (rim + hatchEnd) / 2, hatch * 2, rim - hatchEnd);
    openings.push({ x0: -hatch, x1: hatch, z0: i < 0 ? -hatchEnd : edge, z1: i < 0 ? -edge : hatchEnd });
    box(deck, yellow, 0, H - 0.03, i * hatchEnd, hatch * 2, 0.084, 0.09);
    for (const j of signs) {
      pane(j * (edge + hatch) / 2, i * mid, edge - hatch, rim - edge);
      box(deck, yellow, j * hatch, H - 0.03, i * (hatchEnd + edge) / 2, 0.085, 0.084, hatchEnd - edge);
      box(deck, iron, j * edge, H - 0.09, i * mid, 0.09, 0.18, rim - edge);
      box(deck, iron, j * mid, H - 0.09, i * edge, rim - edge, 0.18, 0.09);
      beam(deck, steel, V(i * 3.18, H - 2, j * 3.18), V(i * 3.5, H - 0.12, j * rim), 0.095);
      beam(deck, steel, V(i * 3.18, H - 2, j * 3.18), V(i * rim, H - 0.12, j * 3.5), 0.095);
    }
    for (const eastWest of [false, true]) {
      const strip = (m, along, y, w, h, d) => box(deck, m,
        eastWest ? i * rim : along, H + y, eastWest ? along : i * rim, eastWest ? d : w, h, eastWest ? w : d);
      strip(iron, 0, -0.12, 2 * rim, 0.24, 0.14);
      strip(yellow, 0, 0.006, 2 * rim, 0.014, 0.13);
      for (const y of [0.42, 0.85]) strip(steel, 0, y, 2 * rim, 0.032, 0.032);
      for (const k of [-rim, -edge, 0, edge]) {
        strip(iron, k, 0.44, 0.075, 0.91, 0.075);
        strip(lamp, k, 0.91, 0.077, 0.065, 0.077);
      }
    }
  }
  // Emergency repair box attached to the inside of the stair railing.
  const repairPoint = at(well - 0.17, H, 0);
  box(deck, yellow, well - 0.17, H + 0.72, 0, 0.32, 0.56, 0.84);
  box(deck, iron, well - 0.34, H + 0.73, 0, 0.04, 0.38, 0.66);
  box(deck, lamp, well - 0.37, H + 0.74, 0, 0.03, 0.045, 0.23);
  box(deck, lamp, well - 0.37, H + 0.74, 0, 0.03, 0.23, 0.045);

  box(top, roof, -0.56, H + 2.93, 0, 5.05, 0.12, 5.1, 0, -0.055);
  for (let k = -12; k <= 12; k++) box(top, roof, -0.56, H + 3.01, k * 0.21, 5.05, 0.05, 0.04, 0, -0.055);
  box(top, iron, 0, H + 4.25, 0, 0.075, 2.8, 0.075);
  box(top, steel, -2.55, H + 4.52, 1.9, 0.045, 3.3, 0.045);
  for (const y of [4, 4.5, 5]) box(top, iron, 0, H + y, 0, 5.5 - y, 0.04, 0.045);
  box(top, beacon, 0, H + 5.58, 0, 0.23, 0.3, 0.23);
  box(top, lamp, -0.56, H + 2.64, 0, 1.1, 0.09, 0.2);
  // A field notice on the lumber rack and a matching lookout number on
  // the fascia. Both use the same weathered enamel sign.
  const sign = document.createElement('canvas');
  sign.width = 768; sign.height = 224;
  const ink = sign.getContext?.('2d');
  if (ink) {
    ink.fillStyle = '#1c342e'; ink.fillRect(0, 0, 768, 224);
    ink.strokeStyle = '#f0dbac'; ink.lineWidth = 5; ink.strokeRect(12, 12, 744, 200);
    ink.fillStyle = '#f0dbac'; ink.textAlign = 'center';
    ink.font = 'bold 39px sans-serif'; ink.fillText('B L A C K W O O D', 445, 79);
    ink.font = 'bold 82px sans-serif'; ink.fillText('LOOKOUT 04', 445, 167);
    ink.lineWidth = 8;
    ink.beginPath();
    ink.moveTo(39, 85); ink.lineTo(97, 44); ink.lineTo(155, 85);
    ink.moveTo(52, 90); ink.lineTo(142, 90); ink.moveTo(47, 110); ink.lineTo(147, 110);
    ink.moveTo(72, 86); ink.lineTo(60, 181); ink.lineTo(123, 111);
    ink.moveTo(122, 86); ink.lineTo(134, 181); ink.lineTo(71, 111); ink.stroke();
    const map = new THREE.CanvasTexture(sign);
    map.colorSpace = THREE.SRGBColorSpace;
    const enamel = new THREE.MeshStandardMaterial({ map, roughness: 0.63, emissiveMap: map, emissive: 0x8d8874 });
    for (const [batch, x, y, z, width] of [[base, 2.1, 1.5, -5.38, 1.84], [top, -0.56, H + 2.56, -2.14, 1.65]]) {
      box(batch, wood, x, y, z, width + 0.04, width * 0.3, 0.1);
      batch.add(new THREE.PlaneGeometry(width, width * 224 / 768), mat(x, y, z - 0.053, Math.PI), enamel, { uvScale: 0, solid: false });
    }
    for (const x of [1.48, 2.72]) box(base, wood, x, 1.1, -5.3, 0.09, 1.3, 0.1);
  }

  const parts = stages.map((batch, i) => {
    const part = new THREE.Group();
    (i ? frame : group).add(part);
    batch.build(part, raycastTargets, { layers: [CAMP_SHADOW_LAYER] });
    return part;
  });
  const halos = createGlowSprites({ scene: group, fog, items: lamps });
  const signal = createGlowSprites({ scene: parts[3], fog, items: [
    { pos: V(0, H + 5.58, 0), size: 7, color: [2.4, 0.08, 0.015], fogScale: 0.15 },
    { pos: V(0, H + 4, 0), size: 38, color: [0.3, 0.035, 0.01], fogScale: 0.1, nearFade: 25 },
  ] });
  const floor = {
    y: centre.y + H,
    posts, edge: rim,
    outside(x, z, r) {
      const dx = x - centre.x, dz = z - centre.z;
      if (Math.max(Math.abs(dx), Math.abs(dz)) > rim - r) return true;
      for (const h of openings) {
        if (dx > h.x0 - r && dx < h.x1 + r && dz > h.z0 - r && dz < h.z1 + r) return true;
      }
      return false;
    },
    constrain(p, inset = 0.06) {
      // Keep the camera and bodies clear of the upright cabin panels.
      const pad = Math.max(inset, 0.18);
      for (const c of posts) {
        const dx = p.x - c.x, dz = p.z - c.z, min = c.radius + pad;
        if (dx * dx + dz * dz >= min * min) continue;
        const d = Math.hypot(dx, dz);
        if (d < 1e-5) p.z += min;
        else { p.x += dx * (min / d - 1); p.z += dz * (min / d - 1); }
      }
      const r = rim - inset;
      p.x = THREE.MathUtils.clamp(p.x, centre.x - r, centre.x + r);
      p.z = THREE.MathUtils.clamp(p.z, centre.z - r, centre.z + r);
      for (const h of openings) {
        const x = p.x - centre.x, z = p.z - centre.z;
        const left = x - h.x0 + inset, right = h.x1 - x + inset;
        const front = z - h.z0 + inset, back = h.z1 - z + inset;
        const depth = Math.min(left, right, front, back);
        if (depth <= 0) continue;
        if (depth === left) p.x -= depth;
        else if (depth === right) p.x += depth;
        else if (depth === front) p.z -= depth;
        else p.z += depth;
      }
    },
  };
  const tower = {
    buildPoint: at(0, 0, -5.25), repairPoint, supports, ladders, stairs, floor, height: H, stories, rungSpacing,
    supplies: { position: at(-3.12, H, 0), parent: parts[2] },
    setIntegrity(value) {
      warning.color.setRGB(4, 1.75 * value, 0.38 * value);
      const colours = halos.mesh.geometry.attributes.aColor;
      for (let i = 0; i < supports.length; i++) {
        colours.setXYZ(i, 0.8 + (1 - value), 0.32 * value, 0.05 * value);
      }
      colours.needsUpdate = true;
    },
    build(progress) {
      frame.scale.y = 1;
      frame.rotation.z = 0;
      parts[1].visible = progress >= 0.2;
      parts[2].visible = progress >= 0.58;
      parts[3].visible = progress >= 0.9;
    },
    collapse(t) {
      frame.scale.y = 1 - t * t * 0.9;
      frame.rotation.z = -0.32 * t;
      if (t >= 1) tower.build(0);
    },
  };
  tower.build(0);
  const slots = [
    { kind: 'main', position: at(0, H + 2.4, 0), target: at(0, H, 0), color: 0xffdb96, angle: 1.28, intensity: 29, distance: 8 },
    ...signs.map(i => ({ kind: 'spot', position: at(4.4 * i, H * 0.52, 0), target: at(6 * i, 0, 0), color: 0xd6e9ff, intensity: 410, angle: 1.04, distance: 24 })),
    { kind: 'point', position: at(0, 3.2, -4.7), color: 0xffb35a, intensity: 66, distance: 19 },
  ];
  const lit = [1, 1, 1, 1], workLight = [0, 0, 0, 1];
  pool.register({ centre, slots, levels: () => parts[3].visible ? lit : workLight });
  return {
    id: camp.id, group, centre, features: { tower }, stats: { tris: stages.reduce((n, s) => n + s.tris, 0) },
    update(dt, t) {
      if (!group.visible) return;
      const flash = 0.1 + Math.max(0, Math.cos(t * 3.4)) ** 8;
      signal.uniforms.uIntensity.value = flash;
      beacon.color.setRGB(8 * flash, 0.06, 0.01);
      halos.update(); signal.update();
    },
  };
}
