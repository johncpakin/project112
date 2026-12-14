// Small, static additions to the existing camps. All bunker instances share
// the wall asset, moving leaves, frame and materials. Only the cliff varies.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { StaticBatch, mat, loadCampTextures, makeColliders, pbr } from './campKit.js';
import { mulberry32 } from './noise.js';
import { buildHangar } from './hangar.js';

const cube = new T.BoxGeometry();
const plane = new T.PlaneGeometry();
const bright = (r, g, b) => new T.MeshBasicMaterial({ color: new T.Color(r, g, b) });

export function loadLandmarks() {
  const loader = new GLTFLoader();
  return Promise.all(['bunker', 'ash-house', 'relay-station', 'hornet'].map(async id => {
    try {
      const { scene } = await loader.loadAsync('/models/landmarks/' + id + '.glb');
      scene.traverse(m => {
        if (!m.isMesh) return;
        m.receiveShadow = true;
        if (id === 'bunker') m.material.color.multiplyScalar(0.49);
      });
      return [id, scene];
    } catch (e) {
      console.warn('[landmarks] Failed to load ' + id, e);
      return [id, null];
    }
  })).then(Object.fromEntries);
}

function sign(letter) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 96;
  const g = canvas.getContext('2d');
  g.fillStyle = '#10191a'; g.fillRect(0, 0, 512, 96);
  g.fillStyle = '#eaad51'; g.fillRect(6, 6, 84, 84);
  g.font = '900 64px Helvetica, sans-serif'; g.fillStyle = '#121a19'; g.fillText(letter, 26, 71);
  g.fillStyle = '#d8e0d7'; g.font = '700 44px Menlo, monospace'; g.fillText('RETURN', 128, 63);
  for (const x of [356, 402, 448]) {
    g.beginPath(); g.moveTo(x, 59); g.lineTo(x + 18, 37); g.lineTo(x + 36, 59);
    g.strokeStyle = '#eaad51'; g.lineWidth = 9; g.stroke();
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshBasicMaterial({ map });
}

function doorKit(tex) {
  const frame = new T.Group(), leaf = new T.Group();
  const dark = pbr(tex.greenMetal, { color: 0x434b50 });
  const steel = pbr(tex.greenMetal, { color: 0x9ea9ab });
  const rim = pbr(tex.rustyPaint, { color: 0xc0b49e });
  const yellow = new T.MeshStandardMaterial({ color: 0xef9e2c });
  const concrete = pbr(tex.concrete, { color: 0x818583 });
  const batch = new StaticBatch('Return airlock');
  const box = (m, x, y, z, w, h, d, roll = 0) =>
    batch.add(cube, mat(x, y, z, 0, 0, roll, w, h, d), m, { uvScale: 2.4 });
  // An inset white surface behind two steel leaves. Closed jambs mask the
  // pockets into which the doors slide.
  box(concrete, 0, 2.84, -0.36, 13.1, 6.25, 0.85);
  box(concrete, 0, 0, 3.4, 8.3, 0.11, 5.8);
  box(dark, 0, 2.04, 2.62, 8.9, 4.38, 0.22);
  box(rim, 0, 4.17, 3.17, 9.2, 0.43, 1.29);
  box(dark, 0, 4.79, 3.65, 4.65, 0.9, 0.58);
  for (const side of [-1, 1]) {
    box(steel, side * 3.3, 2, 3.37, 2.45, 4.1, 0.33);
    box(dark, side * 3.47, 2, 3.58, 1.58, 3.35, 0.1);
    for (let i = 0; i < 8; i++) box(steel, side * 3.47, 1.47 + i * 0.16, 3.65, 1.23, 0.072, 0.15);
    box(rim, side * 2.17, 1.98, 3.58, 0.28, 4.08, 0.35);
    box(rim, side * 4.53, 2.04, 3.07, 0.32, 4.24, 1.38);
    for (let i = 0; i < 6; i++) box(yellow, side * 2.17, 0.27 + i * 0.23, 3.768, 0.27, 0.105, 0.03, side * 0.48);
    box(dark, side * 3.46, 0.5, 5.39, 0.24, 1.12, 0.24);
    box(yellow, side * 3.46, 0.8, 5.39, 0.25, 0.18, 0.25);
  }
  batch.build(frame);
  box(steel, 0, 2.0, 0, 2.06, 4.05, 0.16);
  for (const y of [0.7, 2.08, 3.42]) {
    box(dark, 0, y, 0.09, 1.8, 1.18, 0.09);
    box(rim, 0, y, 0.15, 1.65, 1.02, 0.06);
    box(steel, 0, y, 0.22, 1.79, 0.13, 0.1, 0.45);
  }
  batch.build(leaf);
  return { frame, leaf, white: bright(2.55, 2.8, 3.05), red: bright(3, 0.08, 0.015), green: bright(0.16, 3, 1.5) };
}

function cliff(group, props, seed) {
  const batch = new StaticBatch('Cliff');
  const rng = mulberry32(seed);
  function rock(x, y, z, w, h, d) {
    const geo = props.rocks[Math.floor(rng() * props.rocks.length)];
    geo.computeBoundingBox();
    const fit = geo.boundingBox.getSize(new T.Vector3());
    const centre = geo.boundingBox.getCenter(new T.Vector3());
    const transform = mat(x, y, z, (rng() - 0.5) * 0.26, 0, (rng() - 0.5) * 0.28, w/fit.x, h/fit.y, d/fit.z);
    transform.multiply(new T.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z));
    batch.add(geo, transform, props.rockMat);
  }
  for (let i = -2; i <= 2; i++) {
    const h = 11 + rng() * 4 - Math.abs(i) * 2;
    rock(i * 4.35, h * 0.44, -4.7, 8 + 3 * rng(), h * 1.35, 8.7);
    rock(i * 3.6, 6.9, -0.6, 8, 3.5 + rng() * 1.7, 6.5);
  }
  for (const s of [-1, 1]) {
    rock(s * 8.55, 3.5, -0.6, 6.6, 10, 8.6);
    rock(s * 7.2, 1.36, 2.1, 4.8, 5.2, 5.2);
    rock(s * 10.4, 0.52, 3.4, 4.5, 3.9, 4.5);
    for (let n = 0; n < 10; n++) rock(s * (4.8 + rng() * 7), 0.1, 4 + rng() * 2, 1.8, rng() * 2 + 0.5, 2);
  }
  batch.build(group);
}

function makeExit(group, pad, letter, kit, wall, props, box) {
  cliff(group, props, letter.charCodeAt(0) * 135);
  if (wall) {
    const shell = wall.clone();
    shell.rotation.y = Math.PI / 2;
    shell.scale.setScalar(0.0086);
    shell.position.y = 0.026;
    group.add(shell);
  }
  group.add(kit.frame.clone());
  const panel = new T.Mesh(plane, sign(letter));
  panel.position.set(0, 4.80, 3.955); panel.scale.set(4.38, 0.82, 1);
  const light = new T.Mesh(cube, kit.red);
  light.position.set(0, 3.99, 3.84); light.scale.set(3.9, 0.09, 0.12);
  const portal = new T.Mesh(plane, kit.white);
  portal.scale.set(4.08, 3.93, 1);
  portal.position.set(0, 2.01, 2.78);
  portal.visible = false;
  const left = kit.leaf.clone(), right = kit.leaf.clone();
  group.add(panel, light, portal, left, right);
  // A fixed threshold prevents players and AI slipping behind the portal.
  box(0, -2.25, 20, 11.8);
  for (const s of [-1, 1]) {
    box(s * 9.4, 0.1, 4.9, 9.6);
    box(s * 6.7, 4.1, 4.6, 2.1);
    box(s * 3.46, 5.39, 0.32, 0.32);
  }
  const position = group.localToWorld(new T.Vector3(0, 0, 5.7));
  const aim = group.localToWorld(new T.Vector3(0, 2, 2.78));
  const normal = new T.Vector3(Math.sin(pad.yaw), 0, Math.cos(pad.yaw));
  function set(ready, f) {
    light.material = ready ? kit.green : kit.red;
    const x = 1.025 + T.MathUtils.smoothstep(f, 0, 1) * 2.03;
    left.position.set(-x, 0, 3.01);
    right.position.set(x, 0, 3.01);
    portal.visible = f > 0;
  }
  set(false, 0);
  return { position, aim, normal, set, portal, left, right };
}

export async function createLandmarks({ scene, network, props, terrain, colliders, targets, assets }) {
  const tex = await loadCampTextures();
  const kit = doorKit(tex);
  const sites = new Map(), exits = new Map();
  const shapes = makeColliders(colliders);
  for (const pad of network.landmarks) {
    const group = new T.Group();
    group.name = (pad.exit ? 'Bunker ' : '') + pad.id;
    group.position.set(pad.x, terrain.getHeightAt(pad.x, pad.z), pad.z);
    group.rotation.y = pad.yaw;
    scene.add(group);
    sites.set(pad.id, group);
    // Cover the full footprint, including the interior, for spawn queries.
    function box(x, z, w, d, angle = 0) {
      const n = Math.ceil(d / 1.65), step = d / n;
      for (let i = 0; i < n; i++) {
        const offset = (i + 0.5) * step - d / 2;
        const p = pad.point(x + offset * Math.sin(angle), z + offset * Math.cos(angle));
        shapes.box(p.x, p.z, pad.yaw + angle, w / 2, step / 2);
      }
    }
    if (pad.exit) {
      const letter = network.spider.routes.find(r => r.id === pad.id).letter;
      exits.set(pad.id, makeExit(group, pad, letter, kit, assets.bunker, props, box));
    } else if (pad.id === 'motor-pool') {
      buildHangar(group, tex);
      box(0, 0, 17.8, 10.2);
    } else if (pad.id === 'ash-house' && assets[pad.id]) {
      const house = assets[pad.id];
      house.scale.setScalar(1.23);
      group.add(house);
      box(0, -1.15, 5.9, 6.6);
      for (const s of [-1, 1]) box(2.42 * s, 3.45, 0.65, 2.7);
    } else if (pad.id === 'relay-station') {
      if (assets[pad.id]) {
        const station = assets[pad.id];
        station.position.set(-2, 0.02, -1);
        group.add(station);
        box(-2.5, -0.25, 4.05, 7.5);
        box(-1.9, 4.3, 2, 1.7);
        for (const z of [-2.45, 1.48]) box(3.48, z, 1.08, 1.14);
      }
      if (assets.hornet) {
        const car = assets.hornet;
        car.position.set(5.53, 0.02, 0.05);
        car.rotation.y = -0.15;
        car.scale.setScalar(0.001);
        group.add(car);
        box(5.53, 0, 2, 5.1, -0.15);
      }
    }
    group.traverse(o => { if (o.isMesh) targets.push(o); });
    group.updateMatrixWorld(true);
  }
  function update(cameraPos) {
    for (const group of sites.values()) group.visible = group.position.distanceToSquared(cameraPos) < 88 * 88;
  }
  return { sites, exits, update };
}
