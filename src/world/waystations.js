// Trail-side radio desks and ambush sites. The campaign owns their interactions.
// No dynamic lights or path colliders. Draw nearby scenery in static batches.
import * as THREE from 'three';
import { StaticBatch, mat, loadCampTextures } from './campKit.js';
import { createGlowSprites } from './glow.js';

const dim = (color, metalness = 0) => new THREE.MeshStandardMaterial({
  color, roughness: 0.82, metalness, emissive: color, emissiveIntensity: 0.055,
});

function signTexture(stop, relay) {
  const c = document.createElement('canvas');
  c.width = 768; c.height = 192;
  const g = c.getContext('2d');
  const accent = relay ? '#f7c187' : '#ff8966';
  g.fillStyle = '#17231f'; g.fillRect(0, 0, 768, 192);
  g.strokeStyle = '#cabf97'; g.lineWidth = 5; g.strokeRect(9, 9, 750, 174);
  g.fillStyle = accent; g.fillRect(24, 24, 147, 144);
  g.fillStyle = '#18221d'; g.font = 'bold 90px Menlo, monospace';
  g.textAlign = 'center'; g.fillText(stop.id, 97, 125);
  g.textAlign = 'left'; g.fillStyle = '#fff3d3';
  g.font = 'bold 66px Arial, sans-serif';
  g.fillText(stop.name.toUpperCase(), 200, 97, 525);
  g.fillStyle = accent; g.font = 'bold 30px Menlo, monospace';
  g.fillText(relay ? 'FIELD RADIO  //  RELAY' : 'DANGER  //  AMBUSH', 201, 147);
  // Horizontal scars in the enamel.
  g.fillStyle = '#0a120f38';
  for (let i = 1; i < 125; i++) g.fillRect((i * 211) % 760, (i * 73) % 190, 5 + i % 53, 2);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Prefer opposite banks. At junctions scan around the stop to stay clear of BOTH trails.
function bank(ctx, stop, bearing, minRadius) {
  const { world, inventory, zombies } = ctx;
  let best = null, score = -Infinity;
  for (const r of [minRadius, minRadius + 0.38, minRadius + 0.76]) {
    for (let i = 0; i < 24; i++) {
      const offset = i * Math.PI / 12;
      const a = bearing + offset;
      const x = stop.x + Math.sin(a) * r, z = stop.z + Math.cos(a) * r;
      const clearance = world.network.nearest(x, z).dist;
      if (clearance < 2.75 || inventory.pickups.some(p => Math.hypot(p.position.x - x, p.position.z - z) < 2.2)) continue;
      const value = 3 * Math.cos(offset) - r + Math.min(clearance, 3.4) - (zombies.isBlocked(x, z, 1.3) ? 5 : 0);
      if (value > score) { best = { x, z, yaw: a + Math.PI }; score = value; }
    }
  }
  return best;
}

export function createWaystations(ctx) {
  const { world, scene, camera } = ctx;
  const stations = [], halos = [];
  const timber = dim(0x765036), iron = dim(0x353b39, 0.5), trim = dim(0xb29e72, 0.25);
  const rust = dim(0xa44d2e), olive = dim(0x535b40), cloth = dim(0x45615c);
  // Reuse the existing camps' texture sets. All are loaded before world creation finishes.
  loadCampTextures().then(({ greenMetal, rustyPaint, hessian, linen }) => {
    for (const [material, set] of [[timber, linen], [iron, greenMetal], [rust, rustyPaint], [olive, greenMetal], [cloth, hessian]]) {
      material.normalMap = set.normal;
      material.roughnessMap = set.arm;
      material.needsUpdate = true;
    }
  });
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const round = new THREE.CylinderGeometry(1, 1, 1, 12);
  const amber = new THREE.Color(4.8, 2.5, 0.84), red = new THREE.Color(4.7, 0.61, 0.22);
  const mint = new THREE.Color(0.58, 3.8, 2.2);

  function decorate(stop, base, relay, signal, primary) {
    const group = new THREE.Group();
    group.name = stop.id + (primary ? ' · ' + stop.name : ' · Supplies');
    group.position.set(base.x, world.getHeightAt(base.x, base.z), base.z);
    group.rotation.y = base.yaw;
    group.updateMatrix();
    const batch = new StaticBatch(stop.id);
    const add = (geo, material, matrix) => batch.add(geo, matrix, material, { shadow: false, solid: false, uvScale: material.map ? 0 : 1.6 });
    const box = (m, x, y, z, w, h, d, rz = 0, rx = 0, ry = 0) => add(unit, m, mat(x, y, z, ry, rx, rz, w, h, d));
    const tube = (m, x, y, z, radius, h, rz = 0) => add(round, m, mat(x, y, z, 0, 0, rz, radius, h, radius));
    function lantern(x, y, z) {
      tube(signal, x, y, z, 0.092, 0.225);
      for (const s of [-1, 1]) {
        tube(iron, x, y + s * 0.135, z, 0.126, 0.061);
        tube(trim, x + s * 0.105, y, z, 0.012, 0.27);
      }
      tube(trim, x, y + 0.19, z, 0.05, 0.065);
      halos.push({ pos: new THREE.Vector3(x, y, z).applyMatrix4(group.matrix), size: 2.3,
        seed: halos.length * 0.31, color: signal.color.clone().multiplyScalar(0.18), fogScale: 0.9 });
    }
    function crate(x, y, z) {
      box(timber, x, y + 0.23, z, 0.83, 0.48, 0.58);
      for (const side of [-1, 1]) box(iron, x, y + 0.23 + side * 0.20, z, 0.84, 0.048, 0.595);
      for (const side of [-1, 1]) box(trim, x + side * 0.3, y + 0.23, z, 0.055, 0.50, 0.60);
      box(iron, x, y + 0.35, z + 0.30, 0.15, 0.1, 0.025);
    }
    function mast(x, height) {
      tube(iron, x, height / 2, -0.45, 0.033, height);
      for (let n = 0; n < 3; n++) box(trim, x, height - n * 0.16, -0.45, 0.42 + n * 0.17, 0.028, 0.035);
      tube(signal, x, height + 0.065, -0.45, 0.041, 0.12);
    }

    if (primary) {
      // The board and lamp frame are readable from the centre of the clearing.
      for (const side of [-1, 1]) {
        box(timber, side * 1.04, 0.97, 0, 0.13, 3.05, 0.13);
        box(trim, side * 1.04, 1.67, 0, 0.145, 0.09, 0.145);
      }
      box(timber, 0, 2.06, 0.08, 2.32, 0.60, 0.09);
      const board = new THREE.MeshBasicMaterial({ map: signTexture(stop, relay), color: 0xd1c6ae });
      add(new THREE.PlaneGeometry(2.24, 0.56), board, mat(0, 2.06, 0.131));
      box(iron, 0, 2.43, 0, 2.65, 0.1, 0.24);
      box(iron, 1.05, 1.54, 0.29, 0.08, 0.08, 0.66);
      lantern(1.05, 1.28, 0.51);
      if (relay) {
        box(cloth, 0, 2.39, -0.32, 2.72, 0.064, 1.65, 0, -0.17);
        for (const s of [-1, 1]) {
          box(timber, 1.04 * s, 0.82, -1.03, 0.095, 2.87, 0.095);
          box(timber, s * 0.74, 0.22, 0.17, 0.14, 1.12, 0.61);
          box(trim, s * 1.27, 2.43, -0.32, 0.038, 0.072, 1.69, 0, -0.17);
        }
        box(timber, 0, 0.81, 0.17, 1.95, 0.12, 0.77);
        // Field receiver, dials, lit scale, speaker grille and rooftop antenna.
        box(iron, -0.18, 1.12, 0.15, 0.90, 0.50, 0.53);
        box(olive, -0.18, 1.12, 0.43, 0.84, 0.42, 0.04);
        box(signal, -0.33, 1.21, 0.46, 0.40, 0.083, 0.02);
        for (let i = 0; i < 3; i++) add(round, trim, mat(-0.47 + i * 0.15, 1.03, 0.48, 0, Math.PI / 2, 0, 0.05, 0.075, 0.05));
        for (let i = 0; i < 5; i++) box(iron, 0.085, 1 + i * 0.061, 0.46, 0.16, 0.025, 0.015);
        box(trim, 0.54, 0.902, 0.26, 0.35, 0.04, 0.31, 0, 0, 0.27);
        mast(-0.83, 3.6);
        crate(0, 0, 0.1);
      } else {
        // Abandoned warning gate, broken diagonal slats and stacked cargo.
        box(rust, 0, 1.03, 0.10, 2.34, 0.26, 0.1, 0.11);
        for (let n = -3; n <= 3; n++) box(trim, n * 0.31, 1.03 + n * 0.034, 0.157, 0.12, 0.26, 0.016, -0.44);
        box(timber, 0.48, 0.72, -0.13, 1.72, 0.12, 0.10, 0.86);
        crate(-0.52, -0.06, 0.45);
        crate(0.38, -0.09, 0.36);
        crate(-0.60, 0.42, 0.45);
      }
    } else {
      // A second bank of props identifies each route, even on the return trip.
      crate(0.50, -0.04, 0);
      lantern(0.50, 0.61, 0);
      switch (stop.id[0]) {
        case 'A': case 'F':
          for (let i = 0; i < 5; i++) tube(i % 2 ? timber : trim, -0.47, i * 0.18 + 0.08, i % 2 ? 0.12 : 0, 0.135, 1.04, Math.PI / 2);
          if (stop.id[0] === 'F') box(olive, -0.44, 0.87, 0, 1.18, 0.08, 0.73, -0.10);
          break;
        case 'B': case 'C':
          for (let i = 0; i < 2; i++) {
            const x = -0.27 - i * 0.68;
            tube(stop.id[0] === 'B' ? rust : olive, x, 0.40, -0.2 * i, 0.31, 0.93);
            for (const y of [0.18, 0.64, 0.87]) tube(iron, x, y, -0.2 * i, 0.327, 0.035);
          }
          break;
        case 'D':
          box(timber, -0.46, 0.67, 0, 0.1, 2.06, 0.14);
          add(new THREE.TorusGeometry(0.35, 0.115, 8, 24), rust, mat(-0.46, 1.04, 0.15));
          for (let i = 0; i < 4; i++) add(new THREE.TorusGeometry(0.35, 0.12, 8, 4, 0.31), trim, mat(-0.46, 1.04, 0.15, 0, 0, i * Math.PI / 2));
          break;
        case 'E':
          for (const side of [-1, 1]) box(trim, -0.55 + side * 0.28, 0.65, 0, 0.05, 1.62, 0.055, side * 0.36);
          tube(iron, -0.55, 1.5, 0, 0.13, 0.32);
          box(rust, -0.55, 1.69, 0, 0.36, 0.13, 0.15);
          break;
        case 'G': mast(-0.5, 4.7); crate(-0.48, -0.06, 0); break;
      }
    }
    batch.build(group);
    scene.add(group);
    return group;
  }

  for (const route of world.network.spider?.routes ?? []) {
    const trail = world.trails.find(t => t.from === 'spawn' && t.to === route.id);
    for (const [i, stop] of route.stops.entries()) {
      const relay = i === 0;
      const p = trail.sample(trail.closest(stop.x, stop.z).s);
      const bearing = Math.atan2(-p.dirZ, p.dirX) + i * Math.PI;
      const main = bank(ctx, stop, bearing, 3.15);
      if (!main) continue;
      const prop = bank(ctx, stop, main.yaw, 4.25);
      const signal = new THREE.MeshBasicMaterial({ color: relay ? amber : red, toneMapped: false });
      const halo = halos.length;
      const groups = [decorate(stop, main, relay, signal, true)];
      if (prop) groups.push(decorate(stop, prop, relay, signal, false));
      stations.push({ stop, relay, groups, halo, signal, done: false });
    }
  }
  const glow = createGlowSprites({ scene, fog: world.fog, items: halos, name: 'Station lanterns' });

  function setVisited(ids) {
    const colors = glow.mesh.geometry.attributes.aColor;
    for (const station of stations) {
      const done = ids.includes(station.stop.id);
      if (done === station.done) continue;
      station.done = done;
      const color = done ? mint : station.relay ? amber : red;
      station.signal.color.copy(color);
      for (let i = 0; i < station.groups.length; i++) colors.setXYZ(station.halo + i, color.r * 0.18, color.g * 0.18, color.b * 0.18);
      colors.needsUpdate = true;
    }
  }
  function update() {
    glow.update();
    const p = camera.position;
    for (const { stop, groups } of stations) {
      const visible = (p.x - stop.x) ** 2 + (p.z - stop.z) ** 2 < 65 ** 2;
      for (const g of groups) g.visible = visible;
    }
  }
  return { setVisited, update, stations };
}
