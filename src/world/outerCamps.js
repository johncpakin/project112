// End clearings of routes D–F. Local +Z points toward the entrance, so the
// return trail, centre and paths from the three breach points stay accessible.
import * as T from 'three';
import { StaticBatch, CAMP_SHADOW_LAYER, mat, makeColliders, pbr } from './campKit.js';
import { createGlowSprites } from './glow.js';
import { mulberry32 } from './noise.js';
import { sharedUniforms } from './shaderlib.js';

const V = T.Vector3;
const cube = new T.BoxGeometry();
const log = new T.CylinderGeometry(1, 1, 1, 9);
const rock = new T.DodecahedronGeometry(1);

export function createOuterCamp({ scene, camp, getHeightAt, colliders, raycastTargets, tex, pool, fog }) {
  const { id, x, z } = camp;
  const gap = camp.gaps[0];
  const centre = new V(x, getHeightAt(x, z), z);
  const group = new T.Group();
  group.name = id;
  group.position.copy(centre);
  group.rotation.y = Math.atan2(gap.x - x, gap.z - z);
  group.updateMatrix();
  const world = (x, y, z) => new V(x, y, z).applyMatrix4(group.matrix);
  const ground = (x, z) => {
    const p = world(x, 0, z);
    p.y = getHeightAt(p.x, p.z);
    return p;
  };
  const col = makeColliders(colliders);
  const solid = (x, z, w, d) => {
    const p = world(x, 0, z);
    col.box(p.x, p.z, group.rotation.y, w / 2, d / 2);
  };
  const wood = color => pbr(tex.linen, { color, useMap: false, normalScale: 0.55 });
  const dark = wood(0x563926), pale = wood(0xb48f65), board = wood(0x917053);
  const metal = pbr(tex.greenMetal, { color: 0x73796f, metalness: 0.38 });
  const rust = pbr(tex.rustyPaint, { color: 0xd37246, metalness: 0.25 });
  const stone = pbr(tex.concrete, { color: 0x797b75 });
  const amber = new T.MeshBasicMaterial({ color: new T.Color(4.5, 1.8, 0.47) });
  const red = new T.MeshBasicMaterial({ color: new T.Color(2, 0.12, 0.035) });
  const rng = mulberry32(id === 'bridge' ? 62 : id === 'lodge' ? 63 : 61);
  const batch = new StaticBatch(id);
  const box = (m, x, y, z, w, h, d, roll = 0, pitch = 0) =>
    batch.add(cube, mat(x, y, z, 0, pitch, roll, w, h, d), m, { uvScale: 1.8 });
  const beam = (m, a, b, r, round = false) => {
    const vec = b.clone().sub(a);
    const q = new T.Quaternion().setFromUnitVectors(new V(0, 1, 0), vec.clone().normalize());
    const transform = new T.Matrix4().compose(a.clone().lerp(b, 0.5), q, new V(r, vec.length(), r));
    batch.add(round ? log : cube, transform, m);
  };
  const bulbs = [], slots = [], lanes = [];
  function lamp(x, y, z, target, intensity, kind = 'spot') {
    box(metal, x, y + 0.19, z, 0.46, 0.11, 0.46);
    box(metal, x, y - 0.16, z, 0.29, 0.07, 0.29);
    batch.add(log, mat(x, y, z, 0, 0, 0, 0.12, 0.31, 0.12), amber, { shadow: false });
    bulbs.push({ pos: new V(x, y, z), size: 2.6, color: [1.5, 0.55, 0.18], seed: rng() });
    slots.push({ kind, position: world(x, y - 0.23, z), target: target.applyMatrix4(group.matrix),
      color: 0xffc588, intensity, distance: 32, decay: 1.55, angle: 1.08, penumbra: 0.68 });
  }

  // Reuse the same pieces on every repair. The outer braces come off first,
  // then the horizontal planks from top to bottom.
  const falling = new Set();
  function lane(x, back, at, width = 0, sill = 0) {
    const pieces = [];
    const start = colliders.length;
    function plank(material, y, depth, roll, length, height, thickness) {
      const mesh = new T.Mesh(cube, material);
      mesh.name = id + '_board_' + lanes.length + '_' + pieces.length;
      mesh.position.set(x, y, at + 0.14 + depth);
      mesh.rotation.z = roll;
      mesh.scale.set(length, height, thickness);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.layers.enable(CAMP_SHADOW_LAYER);
      group.add(mesh);
      pieces.push({ mesh, y, z: mesh.position.z, roll, time: 0 });
    }
    if (width) {
      solid(x, at + 0.14, width, 0.22);
      for (let i = 0; i < 4; i++) {
        plank(board, sill + 0.23 + i * 0.35, 0, (rng() - 0.5) * 0.14, width, 0.25, 0.075);
      }
      for (const s of [-1, 1]) {
        plank(pale, sill + 0.78, 0.10 + 0.032 * s, s * Math.atan2(1.32, width),
          Math.hypot(width, 1.32), 0.14, 0.055);
      }
    }
    // Keep the footprints in the spatial hashes so a breach needs no world rebuild.
    const footprint = colliders.slice(start);
    let intact = pieces.length;
    function setBoards(count, defending) {
      for (const c of footprint) c.disabled = !defending || !count;
      for (let i = count; i < intact; i++) {
        pieces[i].time = 0;
        falling.add(pieces[i]);
      }
      for (let i = intact; i < count; i++) {
        const piece = pieces[i];
        falling.delete(piece);
        piece.mesh.position.set(x, piece.y, piece.z);
        piece.mesh.rotation.set(0, 0, piece.roll);
        piece.mesh.visible = true;
      }
      intact = count;
    }
    setBoards(intact, false);
    lanes.push({ spawn: ground(x, back), barrier: ground(x, at), capacity: pieces.length, setBoards });
  }

  function water(lake) {
    const geo = new T.PlaneGeometry(2, 2, 80, 24);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), v = p.getY(i);
      const k = Math.max(0, 1 - u*u);
      const edge = Math.min(k, 1 - v*v);
      const bank = lake ? 7.2 * Math.sqrt(k) + 0.28 * Math.sin(u * 17) : 3.6 * Math.min(1, k * 5);
      const z = (lake ? -10.9 : -9.1 + 0.9 * Math.sin(5 * u)) - v * bank;
      const y = (lake ? 0.19 : 0.052) * Math.min(1, edge * 7) - 0.012;
      p.setXYZ(i, u * (lake ? 13.4 : 17.3), y, z);
    }
    geo.computeVertexNormals();
    const material = new T.MeshStandardMaterial({
      color: 0x245161, emissive: 0x071823, roughness: 0.26, metalness: 0.14,
    });
    material.onBeforeCompile = shader => {
      shader.uniforms.rippleTime = sharedUniforms.uTime;
      shader.vertexShader = 'varying vec2 waterXZ;\n' + shader.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nwaterXZ = position.xz;');
      shader.fragmentShader = 'varying vec2 waterXZ;\nuniform float rippleTime;\n' + shader.fragmentShader
        .replace('#include <normal_fragment_maps>', `
          #include <normal_fragment_maps>
          float a = sin(waterXZ.x * 4. + waterXZ.y * 13. + rippleTime);
          float b = sin(waterXZ.y * 21. - rippleTime * 1.6);
          normal = normalize(normal + vec3(0.05 * b, 0., 0.08 * a));
          totalEmissiveRadiance += vec3(0.08, 0.17, 0.2) * pow(max(0., (a+b)*0.5), 16.);
        `);
    };
    const surface = new T.Mesh(geo, material);
    surface.receiveShadow = true;
    surface.name = lake ? 'Reed Lake' : 'Creek';
    group.add(surface);
    // Low reed beds and exposed shoreline rock, well away from the attack lanes.
    for (let i = 0; i < 110; i++) {
      const s = i % 2 ? 1 : -1, u = s * (0.48 + 0.48 * rng());
      const x = u * (lake ? 13.4 : 17.3);
      const z = (lake ? -10.9 : -9.1 + 0.9 * Math.sin(5 * u)) + (i % 4 < 2 ? 1 : -1)
        * (lake ? 7.2 * Math.sqrt(1-u*u) : 3.65) + rng() * 0.85 - 0.42;
      if (lake && x < -7 && x > -11) continue;
      const r = 0.15 + rng() * 0.37;
      batch.add(rock, mat(x, 0.02, z, rng() * 6, 0, 0, r * 1.4, r * 0.66, r), stone);
      if (i % 3 === 0) for (let j = 0; j < 5; j++) {
        const h = 0.4 + 0.58 * rng();
        box(board, x + rng() * 0.33, h * 0.5, z, 0.028, h, 0.025, rng() - 0.5);
      }
    }
  }

  if (id === 'lakeside') {
    water(true);
    for (const x of [-5.2, 0, 5.2]) lane(x, x ? -13.4 : -15.9, -5.1);
    // Pier with mooring lines and a rescue float.
    for (let i = 0; i < 36; i++) box(i % 4 ? board : pale, -9, 0.21, -1.5 - i * 0.31, 2.68, 0.13, 0.29);
    for (const x of [-10.25, -7.75]) {
      let prev;
      for (let i = 0; i < 5; i++) {
        const z = -1.5 - i * 2.7;
        batch.add(log, mat(x, 0.61, z, 0, 0, 0, 0.14, 1.3, 0.14), dark);
        const post = new V(x, 1.1, z);
        if (prev) {
          const mid = prev.clone().lerp(post, 0.5); mid.y -= 0.22;
          beam(pale, prev, mid, 0.032, true);
          beam(pale, mid, post, 0.032, true);
        }
        prev = post;
      }
      solid(x, -6.9, 0.28, 10.9);
    }
    batch.add(new T.TorusGeometry(0.39, 0.11, 8, 24), mat(-10.25, 1.14, -1.29), rust);
    for (const x of [-10.25, 7.4]) {
      const z = x < 0 ? -12.3 : -3.5;
      box(dark, x, 1.97, z, 0.25, 4, 0.25);
      box(pale, x - 0.5, 3.87, z, 1.4, 0.15, 0.21);
      solid(x, z, 0.28, 0.28);
      lamp(x - 1, 3.57, z, new V(0, 0, -9), 475, x > 0 ? 'main' : 'spot');
    }
    // Beached skiff with wooden benches.
    for (const s of [-1, 1]) {
      box(rust, 10 + s * 0.72, 0.43, -4.1, 0.12, 0.72, 3.15, s * 0.22);
      beam(pale, new V(10 + s * 0.77, 0.77, -5.68), new V(10, 0.96, -7.02), 0.15);
    }
    for (let j = 0; j < 4; j++) box(pale, 10, 0.65, -2.8-j*0.85, 1.5, 0.11, 0.29);
    box(dark, 10, 0.19, -4.1, 1.4, 0.16, 3.14);
    box(rust, 10, 0.46, -2.55, 1.48, 0.72, 0.12);
    solid(10, -4.5, 1.55, 4.1);
  } else if (id === 'bridge') {
    water(false);
    for (let i = 0; i < 40; i++) box(i % 3 ? board : dark, 0, 0.034, -3.7 - i * 0.31, 9.4, 0.09, 0.3);
    // Paired riveted trusses, diagonal braces and overhead hazard lights.
    for (const s of [-1, 1]) {
      const x = 4.63 * s;
      solid(x, -9.73, 0.36, 12.4);
      for (const y of [0.2, 1.07, 4.32]) box(metal, x, y, -9.73, 0.28, 0.24, 12.4);
      for (let i = 0; i <= 4; i++) {
        const z = -3.72 - i * 3;
        box(metal, x, 2.2, z, 0.3, 4.4, 0.29);
        box(rust, x, 1, z, 0.4, 0.5, 0.38);
        if (i < 4) beam(metal, new V(x, i%2 ? 4.2 : 0.25, z), new V(x, i%2 ? 0.25 : 4.2, z - 3), 0.22);
        if (s === 1 && i%2 === 0) box(metal, 0, 4.3, z, 9.6, 0.24, 0.25);
        if (i === 0 || i === 4) box(red, x, 4.55, z, 0.15, 0.3, 0.15);
      }
      for (let i = 0; i < 5; i++) box(pale, x, 0.42 + i * 0.35, -3.52, 0.44, 0.18, 0.05, 0.65 * s);
      lamp(2.7 * s, 3.98, s > 0 ? -3.7 : -9.7, new V(0, 0, -8), 280, s > 0 ? 'main' : 'spot');
    }
    for (const x of [-4.3, -1.45, 1.45, 4.3]) {
      box(dark, x, 0.96, -5.2, 0.18, 1.94, 0.25);
      solid(x, -5.2, 0.2, 0.24);
    }
    for (const x of [-2.9, 0, 2.9]) lane(x, -15.3, -5.2, 3);
  } else {
    // Timber lodge. The back of the building is the spawn room. Three large
    // openings lead out to the clearing and have independently falling boards.
    for (let i = 0; i < 14; i++) {
      const y = 0.125 + i * 0.25, m = i % 3 ? board : dark;
      box(m, 0, y, -14.4, 16.3, 0.244, 0.3);
      for (const s of [-1, 1]) {
        box(m, 8 * s, y, -10.7, 0.3, 0.244, 7.95);
        if (i < 10) {
          box(m, 7 * s, y, -7, 2, 0.244, 0.3);
          box(m, 2.45 * s, y, -7, 2.3, 0.244, 0.3);
        }
      }
      if (i >= 10) box(m, 0, y, -7, 16, 0.244, 0.3);
    }
    solid(0, -14.4, 16.3, 0.35);
    for (const s of [-1, 1]) {
      solid(8 * s, -10.7, 0.35, 7.8);
      solid(7 * s, -7, 2, 0.35);
      solid(2.45 * s, -7, 2.3, 0.35);
      for (const x of [1.3, 3.6, 6, 8]) box(pale, x * s, 1.7, -6.78, 0.2, 3.4, 0.21);
      box(pale, 4.8 * s, 0.15, -6.94, 2.55, 0.22, 0.32);
      box(metal, 4.3 * s, 5.07, -10.55, 9.39, 0.21, 9.75, -s * 0.36);
      beam(pale, new V(0, 6.65, -5.57), new V(s * 8.7, 3.35, -5.57), 0.24);
      beam(dark, new V(0, 3.36, -5.62), new V(s * 4.4, 4.97, -5.62), 0.22);
      box(dark, 7.67 * s, 1.74, -5.73, 0.29, 3.48, 0.29);
      solid(7.67 * s, -5.73, 0.35, 0.35);
      lamp(s * 2.5, 2.78, -6.48, new V(0, 0, -3.6), 120, s > 0 ? 'main' : 'spot');
    }
    for (let i = 0; i < 13; i++) {
      const w = 16.4 - i * 1.27;
      for (const z of [-7, -14.4]) box(i%2 ? dark : board, 0, 3.6 + i * 0.24, z, w, 0.237, 0.22);
    }
    box(pale, 0, 3.45, -5.6, 17.4, 0.28, 0.29);
    box(dark, 0, 4.91, -5.63, 0.22, 3.06, 0.21);
    box(stone, -6.9, 3.15, -11.8, 1.4, 6.3, 1.29);
    box(stone, -6.9, 6.3, -11.8, 1.65, 0.24, 1.52);
    solid(-6.9, -11.8, 1.4, 1.29);
    // Antler crest beneath the gable.
    for (const s of [-1, 1]) {
      beam(pale, new V(0, 4.17, -5.31), new V(s * 1.26, 4.67, -5.31), 0.06, true);
      for (let i = 1; i <= 4; i++) beam(pale, new V(s*i*0.29, 4.17+i*0.12, -5.31),
        new V(s*(i*0.31+0.17), 5.25-i*0.06, -5.31), 0.042, true);
    }
    for (const x of [-4.8, 0, 4.8]) lane(x, -12.5, -7, 2.78, x ? 0.21 : 0);
  }

  batch.build(group, raycastTargets, { layers: [CAMP_SHADOW_LAYER] });
  scene.add(group);
  group.updateMatrixWorld(true);
  const glow = createGlowSprites({ scene: group, fog, items: bulbs, name: id + 'Glow' });
  slots.push({ kind: 'point', position: world(0, 2.6, id === 'lodge' ? -10 : -6), color: 0xffae63,
    intensity: 38, distance: 18, decay: 1.6 });
  const levels = slots.map(() => 1);
  pool.register({ id, centre, slots, levels: () => levels });
  return {
    id, centre, group, features: { assault: { lanes } },
    stats: { tris: batch.tris, colliders: col.count, lanes: lanes.length },
    update(dt, t, camPos, near) {
      if (!near) return;
      glow.update();
      for (const piece of falling) {
        const { mesh, y, z, roll } = piece;
        const t = piece.time += dt;
        mesh.position.z = z + 0.9 * t;
        mesh.position.y = y + 0.45 * t - 4.9 * t * t;
        mesh.rotation.x = Math.min(Math.PI / 2, t * 5);
        mesh.rotation.z = roll * Math.max(0, 1 - t * 4);
        if (mesh.position.y <= 0.04) {
          mesh.visible = false;
          falling.delete(piece);
        }
      }
    },
  };
}
