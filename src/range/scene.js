// The range yard: Blender props (tools/range/build_range.py), ground, banks, trees and colliders.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadPBRSet } from '../world/textures.js';
import { CAMP_SHADOW_LAYER, makeColliders } from '../world/campKit.js';
import { mulberry32 } from '../world/noise.js';
import { layout, bankHeight } from './rules.js';

const BASE = import.meta.env?.BASE_URL ?? '/';

export async function loadRangeScene(ctx, origin) {
  const [gltf, soil] = await Promise.all([
    new GLTFLoader().loadAsync(BASE + 'models/range/range.glb'),
    loadPBRSet('/textures/ground/forrest_ground_01', '1k'),
  ]);
  const root = new THREE.Group();
  root.name = 'shootingRange';
  root.position.copy(origin);
  root.rotation.y = Math.PI; // downrange is world +Z, so moonlight falls on the target faces
  root.updateMatrixWorld();

  // ---- ground: the bank function is also world.getHeightAt while the range is open ----
  const w = 76, l = 132, back = -26;
  const geo = new THREE.PlaneGeometry(w, l, 52, 88).rotateX(-Math.PI / 2).translate(0, 0, -(back + l / 2));
  const p = geo.attributes.position, uv = geo.attributes.uv, tint = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), d = -p.getZ(i), h = bankHeight(x, d);
    p.setY(i, h);
    uv.setXY(i, x / 2.6, d / 2.6);
    // Trodden earth along the lanes, darker and greener on the banks.
    const lane = Math.max(0, 1 - Math.abs(x) / 8), k = Math.min(1, h / 2);
    const patch = 0.07 * Math.sin(x * 1.7 + d * 0.6) * Math.sin(d * 0.43 - x);
    tint.set([0.78 + lane * 0.2 - k * 0.32 + patch, 0.75 + lane * 0.14 - k * 0.2 + patch, 0.7 + lane * 0.1 - k * 0.3 + patch], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(tint, 3));
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    map: soil.map, normalMap: soil.normal, roughnessMap: soil.arm, metalness: 0, vertexColors: true,
  }));
  ground.name = 'terrainRange'; // weapons trace terrain against getHeightAt, not triangles
  ground.receiveShadow = true;
  root.add(ground);

  // ---- props: merge by finish to draw, keep the separate parts to shoot at ----
  const buckets = new Map(), solids = [], live = {};
  const toRoot = new THREE.Matrix4();
  gltf.scene.updateMatrixWorld(true);
  for (const node of [...gltf.scene.children]) {
    if (node.name.startsWith('Live_')) {
      live[node.name.slice(5)] = node;
      node.position.set(0, 0, 0);
      continue;
    }
    node.traverse(mesh => {
      if (!mesh.isMesh) return;
      const { material } = mesh;
      if (!buckets.has(material)) buckets.set(material, []);
      const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      if (mesh.matrixWorld.determinant() < 0) flip(g);
      buckets.get(material).push(g);
      const solid = new THREE.Mesh(mesh.geometry, material);
      // The surface name picks dust, splinters or sparks (src/weapons surfaceOf).
      solid.name = /steel|enamel/.test(material.name) ? 'stone-hard ' + node.name : node.name;
      solid.matrixAutoUpdate = false;
      solid.matrixWorld.multiplyMatrices(root.matrixWorld, toRoot.copy(mesh.matrixWorld));
      solids.push(solid);
    });
  }
  let triangles = 0;
  for (const [material, parts] of buckets) {
    material.name = 'range ' + material.name;
    const lamp = /lamp/.test(material.name);
    if (lamp) material.emissiveIntensity = 4;
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    for (const g of parts) g.dispose();
    mesh.name = material.name;
    mesh.castShadow = !lamp;
    mesh.receiveShadow = !lamp;
    mesh.layers.enable(CAMP_SHADOW_LAYER);
    triangles += mesh.geometry.index.count / 3;
    root.add(mesh);
  }
  for (const node of Object.values(live)) node.traverse(m => {
    if (!m.isMesh) return;
    m.castShadow = m.receiveShadow = true;
    m.layers.enable(CAMP_SHADOW_LAYER);
  });

  addTrees(ctx, root);

  // ---- colliders, in world space ----
  const colliders = [], c = makeColliders(colliders);
  const at = (x, d) => [origin.x - x, origin.z + d];
  const chain = (ax, ad, bx, bd, r) => c.chain(...at(ax, ad), ...at(bx, bd), r);
  const post = (x, d, r) => c.circle(...at(x, d), r);
  for (const x of layout.bays) chain(x - 0.62, 1, x + 0.62, 1, 0.26);
  for (const x of [-1.7, 1.7]) chain(x, -0.62, x, 0.68, 0.09);
  for (const x of [-5.6, 5.6]) { post(x, 3.4, 0.24); chain(x, 3.2, x, 2.3, 0.08); }
  for (const s of [-1, 1]) chain(s * 5.8, 1, s * 7.5, 1, 0.2);
  chain(-7.3, -1.6, -7.3, -0.2, 0.2);
  for (const [x, d, r] of [[5, -1.2, 0.38], [-5.2, -1.1, 0.38], [-6.3, -2.2, 0.3], [-6.9, -2.75, 0.3], [7.1, 3.6, 0.3],
    [-7.2, 9, 0.36], [-6.55, 9.5, 0.36], [7.1, 20.6, 0.36]]) post(x, d, r);
  for (const [x, d] of [[-7.6, 14], [7.6, 15.5], [-7.6, 44], [7.6, 45.5]]) post(x, d, 0.13);
  for (const t of layout.targets) post(t.x, t.d, 0.38);
  chain(-6, -5.4, 6, -5.4, 0.12);
  for (const s of [-1, 1]) chain(s * 8.35, -5.3, s * 8.35, 2.7, 0.12);
  // The banks close the yard.
  const { half, back: rear, end } = layout.yard;
  for (const s of [-1, 1]) chain(s * (half + 1.6), -rear - 1, s * (half + 1.6), end + 1, 1.1);
  chain(-half - 1, -rear - 1.2, half + 1, -rear - 1.2, 1.1);
  chain(-half - 1, 79.4, half + 1, 79.4, 0.5);

  const local = (x, z) => bankHeight(origin.x - x, z - origin.z);
  return {
    root, live, colliders, triangles,
    raycastTargets: [ground, ...solids],
    getHeightAt: (x, z) => origin.y + local(x, z),
  };
}

/** Mirrored instances need their winding turned back before a merge. */
function flip(g) {
  const { array } = g.index;
  for (let i = 0; i < array.length; i += 3) [array[i], array[i + 1]] = [array[i + 1], array[i]];
}

/** Borrow the forest's own spruce so the banks end in the same tree line. */
function addTrees(ctx, root) {
  const forest = ctx.scene.getObjectByName('vegetation');
  const random = mulberry32(4112);
  const spots = [];
  for (let i = 0; i < 74; i++) {
    const s = i % 2 ? 1 : -1, d = -14 + 108 * (i / 74) + random() * 4;
    spots.push([s * (15.5 + random() * 12), d]);
  }
  for (let i = 0; i < 20; i++) spots.push([(i / 19 - 0.5) * 44, 89 + random() * 9]);
  for (let i = 0; i < 12; i++) spots.push([(i / 11 - 0.5) * 36, -13 - random() * 8]);
  const kinds = ['spruce', 'spruce2', 'pine'].map(name => {
    const parts = new Map();
    // Each chunk holds the full mesh and a lighter one. Keep the lighter.
    forest?.getObjectByName(name)?.traverse(o => {
      if (!o.isInstancedMesh) return;
      const old = parts.get(o.material);
      if (!old || o.geometry.index.count < old.geometry.index.count) parts.set(o.material, o);
    });
    return [...parts.values()];
  }).filter(parts => parts.length);
  if (!kinds.length) return;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3(), scale = new THREE.Vector3(), color = new THREE.Color();
  kinds.forEach((parts, k) => {
    const mine = spots.filter((_, i) => i % kinds.length === k);
    const matrices = mine.map(([x, d]) => m.clone().compose(v.set(x, bankHeight(x, d) - 0.15, -d),
      q.setFromAxisAngle(up, random() * 6.28), scale.setScalar(0.75 + random() * 0.4)));
    const shades = mine.map(() => 0.75 + random() * 0.4);
    for (const part of parts) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, mine.length);
      matrices.forEach((matrix, i) => { mesh.setMatrixAt(i, matrix); mesh.setColorAt(i, color.setScalar(shades[i])); });
      if (part.customDepthMaterial) mesh.customDepthMaterial = part.customDepthMaterial;
      mesh.name = 'range ' + part.name;
      mesh.castShadow = false; // the line stays clear of tree shadows
      root.add(mesh);
    }
  });
}
