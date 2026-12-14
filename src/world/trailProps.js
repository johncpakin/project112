// Trail dressing: what makes the path obvious at night.
//  lineTrail()          (called from scatter, before the forest) places edge rocks on both sides at
//                       irregular spacing (denser on the outside of bends), stacked-stone cairns at
//                       the sharpest bends, fallen logs lying parallel, stumps, leaning wooden stakes,
//                       and picks lantern-post spots. Rocks/logs/stumps reuse scatter's instanced sets.
//  createTrailDressing() builds the stakes + lantern posts (3 InstancedMeshes), the lantern halos,
//                       and a small fixed pool of flickering PointLights that follow the nearest
//                       lanterns (fixed light count = no shader recompiles, bounded per-pixel cost).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, smoothstep } from './noise.js';
import { createGlowSprites } from './glow.js';
import { sharedUniforms, patchMaterial } from './shaderlib.js';

export const LANTERN_COLOR = new THREE.Color(5.2, 2.7, 0.95);   // HDR glass emission (blooms)
const LIGHT_COLOR = 0xffa24c;

// ---------------------------------------------------------------- placement
/**
 * Lines one trail. Defaults reproduce trail 1 exactly. Extra options for the camp-to-camp trails:
 *   seed       RNG seed (default look.seed + 77 = trail 1)
 *   clearOf    (x, z, r) -> bool: clearance against EVERY trail (default: this trail only)
 *   lanterns   lantern-post count (default settings.trailLanterns)
 *   trailhead  true: the trail starts at a camp rim — a lantern-lit pair of posts + a signpost at the
 *              start (and at the end too for bidirectional trails) instead of trail 1's stakes
 *   signs      { start: text, end: text } painted on the trailhead signposts
 */
export function lineTrail({ layout, settings, getHeightAt, hash, colliders, placeRockAt, placeLogAt, placeStumpAt, logInfo,
  seed = settings.look.seed + 77, clearOf = null, lanterns: lanternCount = settings.trailLanterns, trailhead = false, signs: signText = {} }) {
  const rng = mulberry32(seed);
  const { xs, zs, n, curv, length: L } = layout;
  const stats = { trail: layout.id ?? 'trail', rocks: 0, cairns: 0, logs: 0, stumps: 0, stakes: 0, lanterns: 0, signs: 0 };
  const posts = [];     // wooden stakes
  const lanterns = [];  // lantern posts
  const signs = [];     // trailhead signposts

  const at = (s) => {
    const i = Math.min(Math.max(Math.floor(s), 0), n - 2);
    const t = Math.min(Math.max(s - i, 0), 1);
    let tx = xs[i + 1] - xs[i], tz = zs[i + 1] - zs[i];
    const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    return { x: xs[i] + (xs[i + 1] - xs[i]) * t, z: zs[i] + (zs[i + 1] - zs[i]) * t, tx, tz, k: curv[i], hw: layout.halfWidthAt(s) };
  };
  // side = +1 / -1; inside of a bend is the side whose normal matches the curvature sign.
  const sideVec = (f, side) => ({ x: -f.tz * side, z: f.tx * side });
  const clearOfTrail = clearOf ?? ((x, z, r) => layout.nearest(x, z).dist >= layout.halfWidthAt(layout.nearest(x, z).s) + r);
  const sEnd = L - 0.5;     // line right up to the camp clearing edge
  const sStart = trailhead ? 3 : 13;   // trail head (clearing edge / camp rim)

  if (!trailhead) {
    // ---- trail head: a stake on each side + a cairn, so the entrance reads from the spawn ----
    const head = at(sStart + 1.5);
    for (const side of [-1, 1]) {
      const v = sideVec(head, side);
      addStake(head.x + v.x * (head.hw + 0.45), head.z + v.z * (head.hw + 0.45), 1.25, 0.06, side, head);
    }
  } else {
    // ---- lantern-lit trailhead: a lantern post each side + a signpost, so the choice reads at a glance ----
    const heads = [{ s: layout.from === 'spawn' ? 13 : 2.2, text: signText.start, back: false }];
    if (layout.bidirectional) heads.push({ s: L - 2.2, text: signText.end, back: true });
    for (const h of heads) {
      const f = at(h.s);
      for (const side of [-1, 1]) {
        const v = sideVec(f, side);
        const off = f.hw + 0.7;
        const x = f.x + v.x * off, z = f.z + v.z * off;
        hash.insert({ x, z, r: 0.2 });
        colliders.push({ x: +x.toFixed(3), z: +z.toFixed(3), radius: 0.16 });
        lanterns.push({ x, y: getHeightAt(x, z), z, dirX: -v.x, dirZ: -v.z, s: h.s, head: true });
        stats.lanterns++;
      }
      if (h.text) {
        // Signpost just outside the right-hand lantern, facing whoever is about to take the trail.
        const g = at(h.back ? h.s - 2.4 : h.s + 2.4);
        const side = h.back ? -1 : 1;
        const v = sideVec(g, side);
        const off = g.hw + 1.15;
        const x = g.x + v.x * off, z = g.z + v.z * off;
        hash.insert({ x, z, r: 0.25 });
        colliders.push({ x: +x.toFixed(3), z: +z.toFixed(3), radius: 0.14 });
        // Finger board points along the trail, away from the camp it starts at.
        signs.push({ x, y: getHeightAt(x, z), z, alongX: h.back ? -g.tx : g.tx, alongZ: h.back ? -g.tz : g.tz, text: h.text });
        stats.signs++;
      }
    }
  }

  // ---- cairns at the sharpest bends (outer side) ----
  const bendS = [];
  for (let i = 20; i < n - 10; i++) {
    const k = Math.abs(curv[i]);
    if (k < 1 / 17) continue;
    if (k >= Math.abs(curv[i - 1]) && k >= Math.abs(curv[i + 1]) && !bendS.some((b) => Math.abs(b - i) < 22)) bendS.push(i);
  }
  for (const s of bendS) {
    const f = at(s);
    const side = -Math.sign(f.k);
    const v = sideVec(f, side);
    buildCairn(f.x + v.x * (f.hw + 0.75), f.z + v.z * (f.hw + 0.75));
  }

  // ---- lantern posts: evenly spaced, on the outside of the local bend ----
  const nl = lanternCount;
  const s0 = 17, s1 = L - 11;
  for (let k = 0; k < nl; k++) {
    let s = s0 + (k * (s1 - s0)) / Math.max(1, nl - 1);
    for (let tries = 0; tries < 6; tries++, s += 1.3) {
      const f = at(s);
      const side = Math.abs(f.k) > 1 / 60 ? -Math.sign(f.k) : (k % 2 ? 1 : -1);
      const v = sideVec(f, side);
      const off = f.hw + 0.55;
      const x = f.x + v.x * off, z = f.z + v.z * off;
      if (!clearOfTrail(x, z, 0.35) || !hash.free(x, z, 0.15, 0.25, true)) continue;
      hash.insert({ x, z, r: 0.2 });
      colliders.push({ x: +x.toFixed(3), z: +z.toFixed(3), radius: 0.16 });
      // Arm points back over the path.
      lanterns.push({ x, y: getHeightAt(x, z), z, dirX: -v.x, dirZ: -v.z, s });
      stats.lanterns++;
      break;
    }
  }

  // ---- fallen logs lying parallel to the path on straight-ish stretches ----
  for (let s = sStart + 10 + rng() * 8; s < sEnd - 8; s += 15 + rng() * 14) {
    const f = at(s);
    let straight = true;
    for (let d = -3; d <= 3; d++) if (Math.abs(curv[Math.min(n - 1, Math.max(0, Math.floor(s) + d))]) > 1 / 18) straight = false;
    if (!straight) continue;
    const side = rng() < 0.5 ? -1 : 1;
    const v = sideVec(f, side);
    const sL = 0.5 + rng() * 0.3, sR = 0.8 + rng() * 0.35;
    const len = logInfo.length * sL, rad = logInfo.radius * sR;
    const off = f.hw + 0.55 + rad + rng() * 0.5;
    const x = f.x + v.x * off, z = f.z + v.z * off;
    let ok = true;
    for (let t = -0.5; t <= 0.5; t += 0.25) {
      if (!clearOfTrail(x + f.tx * len * t, z + f.tz * len * t, rad + 0.3)) ok = false;
    }
    if (!ok) continue;
    const yaw = Math.atan2(-f.tz, f.tx) + (rng() - 0.5) * 0.25;
    if (placeLogAt(x, z, yaw, sL, sR, { rand: rng, force: true, gap: 0.2 })) stats.logs++;
  }

  // ---- stumps + leaning stakes, irregular ----
  for (let s = sStart + 6 + rng() * 8; s < sEnd - 3; s += 17 + rng() * 16) {
    const f = at(s);
    const side = rng() < 0.5 ? -1 : 1;
    const v = sideVec(f, side);
    const sc = 0.65 + rng() * 0.45;
    const off = f.hw + 0.6 + sc * 0.4 + rng() * 0.6;
    const x = f.x + v.x * off, z = f.z + v.z * off;
    if (clearOfTrail(x, z, 0.5) && placeStumpAt(x, z, sc, { rand: rng, force: true, gap: 0.2 })) stats.stumps++;
  }
  for (let s = sStart + 9 + rng() * 6; s < sEnd - 4; s += 14 + rng() * 14) {
    const f = at(s);
    const side = rng() < 0.5 ? -1 : 1;
    const v = sideVec(f, side);
    const off = f.hw + 0.3 + rng() * 0.35;
    addStake(f.x + v.x * off, f.z + v.z * off, 0.85 + rng() * 0.5, 0.05 + rng() * 0.02, side, f);
  }

  // ---- edge rocks, both sides ----
  for (const side of [-1, 1]) {
    let s = sStart + rng() * 2;
    while (s < sEnd) {
      const f = at(s);
      const bend = Math.abs(f.k);
      const outer = bend > 1 / 35 && side === -Math.sign(f.k);
      const inner = bend > 1 / 25 && side === Math.sign(f.k);
      const roll = rng();
      let scale = roll < 0.55 ? 0.24 + rng() * 0.2 : roll < 0.9 ? 0.45 + rng() * 0.35 : 0.85 + rng() * 0.45;
      if (inner && scale > 0.6) scale *= 0.6;
      const v = sideVec(f, side);
      const footR = scale * 1.05;
      const off = f.hw + 0.12 + footR * 0.85 + rng() * (scale > 0.7 ? 0.9 : 0.35);
      const x = f.x + v.x * off + f.tx * (rng() - 0.5) * 0.6, z = f.z + v.z * off + f.tz * (rng() - 0.5) * 0.6;
      if (clearOfTrail(x, z, footR * 0.45)) {
        const r = placeRockAt(x, z, scale, { rand: rng, force: true, gap: 0.05, collider: scale >= 0.3 });
        if (r) stats.rocks++;
      }
      // Gaps: irregular, tighter on the outside of bends, occasional longer breaks.
      let step = 1.1 + rng() * 2.1;
      if (outer) step *= 0.5;
      if (inner) step *= 1.4;
      if (rng() < 0.08) step += 3 + rng() * 4;
      s += step;
    }
  }

  function addStake(x, z, h, r, side, f) {
    if (!clearOfTrail(x, z, 0.1) || !hash.free(x, z, 0.1, 0.15, true)) return;
    // Lean mostly away from the path, a little along it.
    const v = sideVec(f, side);
    const lean = 0.06 + rng() * 0.28;
    const along = (rng() - 0.5) * 0.6;
    posts.push({ x, y: getHeightAt(x, z), z, h, r, leanX: v.x * lean + f.tx * along * lean, leanZ: v.z * lean + f.tz * along * lean, yaw: rng() * 6.28 });
    hash.insert({ x, z, r: 0.12 });
    colliders.push({ x: +x.toFixed(3), z: +z.toFixed(3), radius: +(r + 0.05).toFixed(3) });
    stats.stakes++;
  }

  function buildCairn(x, z) {
    if (!clearOfTrail(x, z, 0.4)) return;
    const base = 0.42 + rng() * 0.12;
    const first = placeRockAt(x, z, base, { rand: rng, force: true, gap: 0.05, tilt: 0.05, syMul: 0.8, collider: true });
    if (!first) return;
    let top = first.top - base * 0.08;
    let sc = base;
    const levels = 3 + Math.floor(rng() * 2);
    for (let l = 1; l < levels; l++) {
      sc *= 0.62 + rng() * 0.12;
      const vi = Math.floor(rng() * 4);
      const jx = (rng() - 0.5) * sc * 0.25, jz = (rng() - 0.5) * sc * 0.25;
      const r = placeRockAt(x + jx, z + jz, sc, { rand: rng, vi, y: top + sc * 0.17, tilt: 0.06, syMul: 0.8, collider: false });
      top = r.top - sc * 0.06;
    }
    stats.cairns++;
  }

  return { posts, lanterns, signs, stats };
}

// ---------------------------------------------------------------- geometry
/** Painted finger-board face: weathered planks, off-white stencil text, arrow at the +X (tip) end. */
function signTexture(text) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 120;
  const g = c.getContext('2d');
  g.fillStyle = '#3b2f24'; g.fillRect(0, 0, 512, 120);
  const rng = mulberry32(text.length * 131 + text.charCodeAt(0));
  for (let i = 0; i < 40; i++) {           // grain streaks
    g.fillStyle = `rgba(${20 + rng() * 30},${14 + rng() * 20},${8 + rng() * 14},${0.25 + rng() * 0.3})`;
    g.fillRect(0, rng() * 120, 512, 1 + rng() * 2);
  }
  g.fillStyle = '#d8d0bc';
  g.beginPath(); g.moveTo(452, 22); g.lineTo(500, 60); g.lineTo(452, 98); g.lineTo(452, 76); g.lineTo(420, 76); g.lineTo(420, 44); g.lineTo(452, 44); g.closePath(); g.fill();
  g.font = 'bold 46px "Courier New", monospace';
  g.textBaseline = 'middle';
  let size = 46;
  while (g.measureText(text).width > 392 && size > 22) { size -= 2; g.font = `bold ${size}px "Courier New", monospace`; }
  g.fillText(text, 18, 62);
  // scuffs
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(0,0,0,${rng() * 0.5})`; g.fillRect(rng() * 512, rng() * 120, 2 + rng() * 6, 1 + rng() * 3); }
  g.globalCompositeOperation = 'destination-over';
  g.fillStyle = '#3b2f24'; g.fillRect(0, 0, 512, 120);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function stakeGeometry() {
  const shaft = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).translate(0, 0.5, 0);
  const tip = new THREE.ConeGeometry(1, 0.14, 6, 1, true).translate(0, 1.07, 0);
  return mergeGeometries([shaft, tip].map((g) => g.toNonIndexed()));
}

/** Lantern post: post + arm (+X). Hangs the lantern at local (armLen, hangY, 0). */
export function lanternPostGeometry({ height = 2.15, armLen = 0.55 } = {}) {
  const post = new THREE.CylinderGeometry(0.06, 0.08, height, 7).translate(0, height / 2, 0);
  const arm = new THREE.BoxGeometry(armLen + 0.08, 0.07, 0.07).translate((armLen + 0.08) / 2 - 0.04, height - 0.12, 0);
  const brace = new THREE.BoxGeometry(0.05, 0.38, 0.05).rotateZ(-0.78).translate(0.13, height - 0.27, 0);
  return mergeGeometries([post, arm, brace].map((g) => g.toNonIndexed()));
}

/** Lantern body (metal frame + hook) and glass, origin at the hook point, hanging down. */
export function lanternGeometries() {
  const parts = [];
  parts.push(new THREE.BoxGeometry(0.02, 0.12, 0.02).translate(0, -0.06, 0));                // hook
  parts.push(new THREE.ConeGeometry(0.115, 0.1, 6).translate(0, -0.17, 0));                  // roof
  parts.push(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 6).translate(0, -0.44, 0));         // base
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    parts.push(new THREE.BoxGeometry(0.014, 0.24, 0.014).translate(Math.cos(a) * 0.085, -0.32, Math.sin(a) * 0.085));
  }
  const frame = mergeGeometries(parts.map((g) => { g.deleteAttribute('uv'); return g.toNonIndexed(); }));
  const glass = new THREE.CylinderGeometry(0.07, 0.075, 0.22, 8).translate(0, -0.32, 0);
  return { frame, glass, glassCentreY: -0.32 };
}

export function lanternMaterials() {
  return {
    metal: new THREE.MeshStandardMaterial({ color: 0x2b2722, roughness: 0.55, metalness: 0.6 }),
    glass: new THREE.MeshBasicMaterial({ color: 0xffffff }),
  };
}

// ---------------------------------------------------------------- build + runtime
export function createTrailDressing({ scene, settings, props, lining, fog }) {
  const group = new THREE.Group();
  group.name = 'trailDressing';
  const raycastTargets = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
  const barkMat = props.logMats[0];
  // Plain (non-instanced) users get their own copy: one material drawn by both InstancedMesh and Mesh
  // objects makes three re-resolve its program (instancing on/off) on every switch, twice a frame.
  let signPostMat = null;

  // Stakes.
  if (lining.posts.length) {
    const mesh = new THREE.InstancedMesh(stakeGeometry(), barkMat, lining.posts.length);
    lining.posts.forEach((o, i) => {
      // Lean = rotate the up axis toward (leanX, leanZ).
      const up = new THREE.Vector3(o.leanX, 1, o.leanZ).normalize();
      q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), o.yaw));
      m.compose(p.set(o.x, o.y - 0.2, o.z), q, sc.set(o.r, o.h + 0.2, o.r));
      mesh.setMatrixAt(i, m);
      const g = 0.75 + (i * 0.37 % 1) * 0.3;
      mesh.setColorAt(i, new THREE.Color(g, g * 0.93, g * 0.85));
    });
    finish(mesh, 'trailStakes');
  }

  // Lanterns.
  const lan = lining.lanterns;
  let lights = [], glow = null, glassMesh = null;
  const glassPos = [];
  if (lan.length) {
    const armLen = 0.55, height = 2.15, hangY = height - 0.15;
    const postMesh = new THREE.InstancedMesh(lanternPostGeometry({ height, armLen }), barkMat, lan.length);
    const { frame, glass, glassCentreY } = lanternGeometries();
    const mats = lanternMaterials();
    const frameMesh = new THREE.InstancedMesh(frame, mats.metal, lan.length);
    glassMesh = new THREE.InstancedMesh(glass, mats.glass, lan.length);
    lan.forEach((o, i) => {
      const yaw = Math.atan2(-o.dirZ, o.dirX);
      q.setFromEuler(e.set(0, yaw, 0));
      m.compose(p.set(o.x, o.y - 0.15, o.z), q, sc.set(1, 1, 1));
      postMesh.setMatrixAt(i, m);
      postMesh.setColorAt(i, new THREE.Color(0.85, 0.8, 0.74));
      const hx = o.x + Math.cos(yaw) * armLen, hz = o.z - Math.sin(yaw) * armLen;
      const hy = o.y - 0.15 + hangY;
      // A slight tilt so they don't look machine-placed.
      q.setFromEuler(e.set((i % 3 - 1) * 0.05, yaw + i, (i % 2 - 0.5) * 0.06));
      m.compose(p.set(hx, hy, hz), q, sc.set(1, 1, 1));
      frameMesh.setMatrixAt(i, m);
      glassMesh.setMatrixAt(i, m);
      glassMesh.setColorAt(i, LANTERN_COLOR);
      glassPos.push(new THREE.Vector3(hx, hy + glassCentreY, hz));
    });
    finish(postMesh, 'lanternPosts');
    finish(frameMesh, 'lanternFrames');
    finish(glassMesh, 'lanternGlass', false);
    // Glass flicker on the GPU (same formula the CPU used to upload into instanceColor every frame):
    // instance i flickers with phase s = i * 6.1, driven by the shared world time (= elapsed).
    patchMaterial(glassMesh.material, 'zf-lantern-glass-v1', (shader) => {
      shader.uniforms.uTime = sharedUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <color_vertex>', /* glsl */`#include <color_vertex>
{
  float s = float(gl_InstanceID) * 6.1;
  vColor.xyz *= 0.85 + 0.12 * sin(uTime * 9.0 + s) * sin(uTime * 3.7 + s * 1.3);
}`);
    });
    glow = createGlowSprites({
      scene, fog, name: 'lanternGlow', flicker: 0.1,
      items: glassPos.map((v, i) => ({ pos: v, size: 1.4, color: [0.95, 0.45, 0.13], seed: i * 0.173 + 0.05, fogScale: 0.75 })),
    });
    for (let i = 0; i < Math.min(settings.lanternLights, lan.length); i++) {
      const l = new THREE.PointLight(LIGHT_COLOR, 0, 11, 2);
      l.castShadow = false;
      l.name = `lanternLight${i}`;
      group.add(l);
      lights.push(l);
    }
  }
  // Trailhead signposts (one draw call per board face texture; there are only a handful).
  for (const sg of lining.signs ?? []) buildSign(sg);
  scene.add(group);

  function buildSign(sg) {
    // Board axis: along the trail, angled 42 deg out toward the sign's side so it reads from the camp.
    const ax0 = sg.alongX * 0.75 + -sg.alongZ * 0.66, az0 = sg.alongZ * 0.75 + sg.alongX * 0.66;
    const al = Math.hypot(ax0, az0) || 1;
    const X = new THREE.Vector3(ax0 / al, 0, az0 / al);
    const Y = new THREE.Vector3(0, 1, 0);
    const Z = new THREE.Vector3().crossVectors(X, Y);
    const postH = 1.75;
    signPostMat ??= barkMat.clone();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, postH + 0.25, 7).translate(0, (postH + 0.25) / 2 - 0.25, 0), signPostMat);
    post.position.set(sg.x, sg.y, sg.z);
    post.rotation.set(0.03, sg.x, -0.025);
    const tex = signTexture(sg.text);
    const face = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });
    // One material / one draw call: every face except the front samples the plain plank edge of the texture.
    const bg = new THREE.BoxGeometry(1.15, 0.27, 0.035);
    const uv = bg.attributes.uv;
    for (let i = 0; i < uv.count; i++) if (i < 16 || i > 19) uv.setXY(i, 0.012, 0.5);
    bg.clearGroups();
    const board = new THREE.Mesh(bg, face);
    board.matrix.makeBasis(X, Y, Z);
    board.matrix.setPosition(sg.x + X.x * 0.42, sg.y + postH - 0.18, sg.z + X.z * 0.42);
    board.matrixAutoUpdate = false;
    for (const m of [post, board]) { m.castShadow = true; m.receiveShadow = true; group.add(m); raycastTargets.push(m); }
  }

  function finish(mesh, name, shadow = true) {
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.computeBoundingBox();
    group.add(mesh);
    if (shadow) raycastTargets.push(mesh);
  }

  const order = glassPos.map((_, i) => i);
  const dist = new Float32Array(glassPos.length);
  const BASE_I = 5.0;
  return {
    group, raycastTargets, glassPos,
    update(camPos, t) {
      glow?.update();
      if (!glassPos.length) return;
      for (let i = 0; i < glassPos.length; i++) dist[i] = glassPos[i].distanceTo(camPos);
      order.sort((a, b) => dist[a] - dist[b]);
      for (let k = 0; k < lights.length; k++) {
        const i = order[k];
        const l = lights[k];
        const s = i * 6.1;
        const fl = 0.86 + 0.1 * Math.sin(t * 9.0 + s) * Math.sin(t * 3.7 + s * 1.3) + 0.04 * Math.sin(t * 23 + s);
        l.position.set(glassPos[i].x, glassPos[i].y - 0.05, glassPos[i].z);
        l.intensity = BASE_I * fl * (1 - smoothstep(16, 30, dist[i]));
      }
    },
  };
}
