// End clearings of routes D–F. Local +Z points toward the entrance, so the
// return trail, centre and paths from the three breach points stay accessible.
import { buildLodge } from './lodge.js';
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
  let lodge;
  const bulbs = [], slots = [], lamps = [], lanes = [];
  function lamp(x, y, z, target, intensity, kind = 'spot') {
    box(metal, x, y + 0.19, z, 0.46, 0.11, 0.46);
    box(metal, x, y - 0.16, z, 0.29, 0.07, 0.29);
    // Keep the glass separate from the static frame so hits affect one fixture.
    const i = lamps.length;
    const glass = new T.Mesh(log, amber.clone());
    glass.name = id + '_lamp_' + i;
    glass.position.set(x, y, z);
    glass.scale.set(0.14, 0.31, 0.14);
    glass.userData.lampId = glass.name;
    group.add(glass);
    raycastTargets.push(glass);
    lamps.push({
      glass,
      get lit() { return !!levels[i]; },
      setLit(on) {
        if (!!levels[i] === on) return;
        levels[i] = on ? 1 : 0;
        if (on) glass.material.color.copy(amber.color);
        else glass.material.color.setHex(0x191719);
        const colors = glow.mesh.geometry.attributes.aColor;
        colors.setXYZ(i, ...(on ? bulbs[i].color : [0, 0, 0]));
        colors.needsUpdate = true;
      },
    });
    bulbs.push({ pos: new V(x, y, z), size: 2.6, color: [1.5, 0.55, 0.18], seed: rng() });
    slots.push({ kind, position: world(x, y - 0.23, z), target: target.applyMatrix4(group.matrix),
      color: 0xffc588, intensity, distance: 32, decay: 1.55, angle: 1.08, penumbra: 0.68 });
  }

  // Reuse the same pieces on every repair. The outer braces come off first,
  // then the horizontal planks from top to bottom.
  const falling = new Set();
  function lane(x, back, at, width = 0, sill = 0, side = 0) {
    // Side windows face along local X. The bridge and porch face along Z.
    const axis = side ? new V(side, 0, 0) : new V(0, 0, 1);
    const pieces = [];
    const start = colliders.length;
    function plank(material, y, depth, roll, length, height, thickness) {
      const mesh = new T.Mesh(cube, material);
      mesh.name = id + '_board_' + lanes.length + '_' + pieces.length;
      mesh.position.set(x, y, at).addScaledVector(axis, 0.14 + (id === 'lodge' ? -depth : depth));
      mesh.rotation.order = 'YXZ';
      mesh.rotation.y = side * Math.PI / 2;
      mesh.rotation.z = roll;
      mesh.scale.set(length, height, thickness);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.layers.enable(CAMP_SHADOW_LAYER);
      group.add(mesh);
      pieces.push({ mesh, rest: mesh.position.clone(), axis, roll, time: 0 });
    }
    if (width) {
      if (side) solid(x + side * 0.14, at, 0.22, width);
      else solid(x, at + 0.14, width, 0.22);
      for (let i = 0; i < 4; i++) {
        const spacing = id === 'lodge' ? 0.45 : 0.35;
        plank(board, sill + 0.23 + i * spacing, 0, (rng() - 0.5) * 0.14, width, 0.25, 0.075);
      }
      for (const s of [-1, 1]) {
        plank(pale, sill + (id === 'lodge' ? 0.93 : 0.78), 0.10 + 0.032 * s, s * Math.atan2(1.32, width),
          Math.hypot(width, 1.32), 0.14, 0.055);
      }
    }
    // Keep the footprints in the spatial hashes so a breach needs no world rebuild.
    const footprint = colliders.slice(start);
    let intact = pieces.length;
    function setBoards(count, defending) {
      for (const c of footprint) c.disabled = !defending || !count;
      if (id === 'lodge' && !defending) {
        for (const piece of pieces) {
          falling.delete(piece);
          piece.mesh.visible = false;
        }
        intact = 0;
        return;
      }
      for (let i = count; i < intact; i++) {
        pieces[i].time = 0;
        falling.add(pieces[i]);
      }
      for (let i = intact; i < count; i++) {
        const piece = pieces[i];
        falling.delete(piece);
        piece.mesh.position.copy(piece.rest);
        piece.mesh.rotation.set(0, side * Math.PI / 2, piece.roll);
        piece.mesh.visible = true;
      }
      intact = count;
    }
    setBoards(intact, false);
    lanes.push({ spawn: side ? ground(back, at) : ground(x, back), barrier: ground(x, at), capacity: pieces.length, setBoards });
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
      color: 0x183b47, emissive: 0x05131a, roughness: 0.52, metalness: 0.025,
    });
    material.onBeforeCompile = shader => {
      shader.uniforms.rippleTime = sharedUniforms.uTime;
      shader.vertexShader = 'varying vec2 waterXZ;\n' + shader.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nwaterXZ = position.xz;');
      shader.fragmentShader = 'varying vec2 waterXZ;\nuniform float rippleTime;\n' + shader.fragmentShader
        .replace('#include <normal_fragment_maps>', `
          #include <normal_fragment_maps>
          float swell = sin(dot(waterXZ, vec2(1.7, 2.1)) - rippleTime * 0.67);
          float a = sin(dot(waterXZ, vec2(3.2, 12.)) + rippleTime + swell * 2.);
          float b = sin(dot(waterXZ, vec2(-1.5, 21.)) - rippleTime * 1.6 + 1.8 * a);
          normal = normalize(normal + mat3(viewMatrix) * vec3(0.035 * b, 0., 0.055 * a));
          totalEmissiveRadiance += vec3(0.015, 0.035, 0.04) * pow(max(0., (a+b)*0.5), 8.);
        `)
        .replace('#include <opaque_fragment>', `
          // Compress the bright reflection below bloom while retaining its hue.
          float peak = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b));
          outgoingLight /= 1.0 + 3.2 * peak;
          #include <opaque_fragment>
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
      if (lake && ((x < -7 && x > -11) || (x > 8.7 && x < 11.3 && z > -7.3))) continue;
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
      lamp(x - 1, 3.57, z, new V(0, 0, -9), 160, x > 0 ? 'main' : 'spot');
    }
    // A lapstrake skiff. Each cross section narrows toward the keel,
    // and the sheer rises at the bow. Close both the bottom and stern.
    const hull = wood(0x336160);
    hull.side = T.DoubleSide;
    const sections = [
      [-2.55, 0.59, 0.75], [-3.18, 0.75, 0.70], [-4.26, 0.82, 0.69],
      [-5.15, 0.77, 0.74], [-5.92, 0.59, 0.84], [-6.56, 0.32, 0.96], [-7, 0.015, 1.06],
    ];
    const point = ([z, width, top], side, t) => new V(10 + side * width * (0.65 + t * 0.35),
      0.13 + (top - 0.13) * t, z + (1 - t) * (top - 0.7));
    const panels = [];
    const quad = (a, b, c, d) => {
      for (const p of [a, b, c, a, c, d]) panels.push(p.x, p.y, p.z);
    };
    for (let i = 1; i < sections.length; i++) {
      const a = sections[i-1], b = sections[i];
      for (const side of [-1, 1]) {
        quad(point(a, side, 0), point(a, side, 1), point(b, side, 1), point(b, side, 0));
        for (const t of [0.32, 0.65, 1])
          beam(t === 1 ? pale : dark, point(a, side, t), point(b, side, t), t === 1 ? 0.075 : 0.03);
      }
      quad(point(a, -1, 0), point(a, 1, 0), point(b, 1, 0), point(b, -1, 0));
    }
    for (const end of [sections[0], sections.at(-1)]) {
      quad(point(end, -1, 0), point(end, 1, 0), point(end, 1, 1), point(end, -1, 1));
      beam(pale, point(end, -1, 1), point(end, 1, 1), 0.075);
    }
    const skin = new T.BufferGeometry();
    skin.setAttribute('position', new T.Float32BufferAttribute(panels, 3));
    skin.computeVertexNormals();
    batch.add(skin, new T.Matrix4(), hull);
    for (const [z, width] of [sections[1], sections[2], sections[4]])
      box(board, 10, 0.57, z, width * 1.77, 0.085, 0.34);
    for (const side of [-1, 1]) {
      beam(pale, new V(10 + side * 0.42, 0.67, -3.1), new V(10 - side * 0.18, 0.72, -5.32), 0.045, true);
      box(pale, 10 - side * 0.25, 0.73, -5.55, 0.15, 0.045, 0.55);
    }
    batch.add(new T.TorusGeometry(0.23, 0.077, 8, 24), mat(10.78, 0.57, -4.84, Math.PI / 2), rust);
    solid(10, -4.36, 1.51, 3.62);
    solid(10, -6.45, 0.70, 0.83);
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
    lodge = buildLodge({ group, world, box, solid, beam, lamp, lane, col, rng,
      dark, board, pale, metal, stone, rust, amber, red });
  }

  batch.build(group, raycastTargets, { layers: [CAMP_SHADOW_LAYER] });
  scene.add(group);
  group.updateMatrixWorld(true);
  const glow = createGlowSprites({ scene: group, fog, items: bulbs, name: id + 'Glow' });
  slots.push({ kind: 'point', position: lodge ? world(0, 3.4, -1.5) : world(0, 2.6, -6), color: 0xffae63,
    intensity: lodge ? 34 : 38, distance: 18, decay: 1.6 });
  const levels = slots.map(() => 1);
  pool.register({ id, centre, slots, levels: () => levels });
  return {
    id, centre, group, features: { assault: { lanes }, lodge, lamps },
    stats: { tris: batch.tris, colliders: col.count, lanes: lanes.length },
    update(dt, t, camPos, near) {
      if (!near) return;
      glow.update();
      for (const piece of falling) {
        const { mesh, rest, axis, roll } = piece;
        const t = piece.time += dt;
        mesh.position.copy(rest).addScaledVector(axis, 0.9 * t);
        mesh.position.y = rest.y + 0.45 * t - 4.9 * t * t;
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
