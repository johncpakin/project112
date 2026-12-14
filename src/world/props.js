// Ground clutter: rocks/boulders (triplanar mossy rock), fallen logs, stumps, ferns.
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createNoise2D, mulberry32 } from './noise.js';
import { GeoBuilder, addTube } from './geom.js';
import { loadPBRSet, loadTexture } from './textures.js';
import { NO_BACKFACE_FLIP, patchMaterial, windVertexPatch } from './shaderlib.js';
import { COVERAGE_ALPHATEST, FOLIAGE_TINT } from './trees.js';

// ---------- rocks ----------
function buildRock(seed, detail) {
  const n = createNoise2D(seed);
  const n3 = (x, y, z) => (n(x, y) + n(y + 7.1, z - 3.3) + n(z - 11.7, x + 5.9)) / 3;
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  const rng = mulberry32(seed);
  const sx = 0.8 + rng() * 0.5, sy = 0.5 + rng() * 0.25, sz = 0.7 + rng() * 0.4;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let d = 1 + 0.32 * n3(v.x * 1.1, v.y * 1.1, v.z * 1.1) + 0.12 * n3(v.x * 2.7 + 9, v.y * 2.7, v.z * 2.7) + 0.04 * n3(v.x * 6, v.y * 6, v.z * 6);
    // Facet-y: quantise a little for a fractured look.
    d = Math.round(d * 9) / 9 * 0.4 + d * 0.6;
    v.multiplyScalar(d);
    if (v.y < -0.25) v.y = -0.25 + (v.y + 0.25) * 0.35; // flattened, buried base
    v.x *= sx; v.y *= sy; v.z *= sz;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

function triplanarPatch(material, uniforms, key, scale = 1.6) {
  patchMaterial(material, key, (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTpPos;\nvarying vec3 vTpN;')
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
{
  vec4 tpW = vec4(transformed, 1.0);
  vec3 tpN = objectNormal;
  #ifdef USE_INSTANCING
    tpW = instanceMatrix * tpW;
    tpN = mat3(instanceMatrix) * tpN;
  #endif
  tpW = modelMatrix * tpW;
  vTpPos = tpW.xyz;
  vTpN = normalize(mat3(modelMatrix) * tpN);
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
uniform sampler2D tpMap, tpNor, tpArm;
varying vec3 vTpPos;
varying vec3 vTpN;
`)
      .replace('#include <map_fragment>', /* glsl */`
vec3 tpNw = normalize(vTpN);
vec3 tpBw = pow(abs(tpNw), vec3(4.0));
tpBw /= dot(tpBw, vec3(1.0));
vec2 tpUX = vTpPos.zy / ${scale.toFixed(3)}, tpUY = vTpPos.xz / ${scale.toFixed(3)}, tpUZ = vTpPos.xy / ${scale.toFixed(3)};
vec3 tpCol = texture2D(tpMap, tpUX).rgb * tpBw.x + texture2D(tpMap, tpUY).rgb * tpBw.y + texture2D(tpMap, tpUZ).rgb * tpBw.z;
vec3 tpA = texture2D(tpArm, tpUX).rgb * tpBw.x + texture2D(tpArm, tpUY).rgb * tpBw.y + texture2D(tpArm, tpUZ).rgb * tpBw.z;
diffuseColor.rgb *= tpCol * mix(0.65, 1.0, tpA.r);
`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * tpA.g;')
      .replace('#include <normal_fragment_maps>', /* glsl */`
{
  // Whiteout-blended triplanar normal mapping (world space).
  vec3 tnX = texture2D(tpNor, tpUX).xyz * 2.0 - 1.0;
  vec3 tnY = texture2D(tpNor, tpUY).xyz * 2.0 - 1.0;
  vec3 tnZ = texture2D(tpNor, tpUZ).xyz * 2.0 - 1.0;
  vec3 sgn = sign(tpNw);
  tnX = vec3(tnX.xy * vec2(sgn.x, 1.0) + tpNw.zy, abs(tnX.z) * tpNw.x);
  tnY = vec3(tnY.xy * vec2(sgn.y, 1.0) + tpNw.xz, abs(tnY.z) * tpNw.y);
  tnZ = vec3(tnZ.xy * vec2(-sgn.z, 1.0) + tpNw.xy, abs(tnZ.z) * tpNw.z);
  vec3 tpPN = normalize(tnX.zyx * tpBw.x + tnY.xzy * tpBw.y + tnZ.xyz * tpBw.z);
  normal = normalize((viewMatrix * vec4(tpPN, 0.0)).xyz);
}
`)
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= tpA.r;');
  });
}

// ---------- logs & stumps ----------
function endWoodGeometryGroups(tubeBuilder, capBuilder) {
  return mergeGeometries([tubeBuilder.build(), capBuilder.build()], true);
}

function buildLog(seed) {
  const rng = mulberry32(seed);
  const L = 6, r = 0.3;
  const pts = [], radii = [];
  const segs = 6;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    pts.push(new THREE.Vector3(-L / 2 + L * t, Math.sin(t * Math.PI) * 0.06, (rng() - 0.5) * 0.08));
    radii.push(r * (1.12 - 0.3 * t) * (0.95 + rng() * 0.1));
  }
  const tb = new GeoBuilder();
  const rings = addTube(tb, pts, radii, { radial: 9, uRepeat: 2, vScale: 1 / 1.8 });
  // A couple of broken branch stubs.
  for (let k = 0; k < 3; k++) {
    const t = 0.2 + rng() * 0.6;
    const base = new THREE.Vector3(-L / 2 + L * t, 0, 0);
    const a = rng() * Math.PI * 2;
    const dir = new THREE.Vector3(0.3, Math.cos(a), Math.sin(a)).normalize();
    addTube(tb, [base, base.clone().addScaledVector(dir, 0.35 + rng() * 0.5)], [0.07, 0.02], { radial: 4, uRepeat: 0.5 });
  }
  // End caps (separate group -> end-grain material).
  const cb = new GeoBuilder();
  const cap = (i, dirSign) => {
    const n = new THREE.Vector3(dirSign, 0, 0);
    const c = cb.vertex(pts[i], n, 0.5, 0.5);
    const ring = rings[i];
    const ids = [];
    for (let j = 0; j < ring.length; j++) {
      const o = ring[j] * 3;
      const p = new THREE.Vector3(tb.pos[o], tb.pos[o + 1], tb.pos[o + 2]);
      const a = (j / (ring.length - 1)) * Math.PI * 2;
      ids.push(cb.vertex(p, n, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5));
    }
    for (let j = 0; j < ids.length - 1; j++) {
      if (dirSign > 0) cb.tri(c, ids[j], ids[j + 1]); else cb.tri(c, ids[j + 1], ids[j]);
    }
  };
  cap(0, -1);
  cap(pts.length - 1, 1);
  const g = endWoodGeometryGroups(tb, cb);
  return { geometry: g, length: L, radius: r * 1.12 };
}

function buildStump(seed) {
  const rng = mulberry32(seed);
  const h = 0.75, r = 0.36;
  const pts = [], radii = [];
  const ys = [-0.4, 0, 0.12, 0.3, h];
  for (const y of ys) {
    pts.push(new THREE.Vector3(0, y, 0));
    radii.push(r * (1 + 0.6 * Math.pow(Math.max(0, 0.35 - y) / 0.35, 2)));
  }
  const tb = new GeoBuilder();
  const rings = addTube(tb, pts, radii, { radial: 10, uRepeat: 2, vScale: 1 / 1.8 });
  // Jagged top cap.
  const cb = new GeoBuilder();
  const top = rings[rings.length - 1];
  const centre = cb.vertex(new THREE.Vector3(0, h + 0.03, 0), new THREE.Vector3(0, 1, 0), 0.5, 0.5);
  const ids = [];
  for (let j = 0; j < top.length; j++) {
    const o = top[j] * 3;
    const p = new THREE.Vector3(tb.pos[o], tb.pos[o + 1] + (rng() - 0.5) * 0.12, tb.pos[o + 2]);
    tb.pos[o + 1] = p.y;
    const a = (j / (top.length - 1)) * Math.PI * 2;
    ids.push(cb.vertex(p, new THREE.Vector3(0, 1, 0), 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5));
  }
  // keep seam vertices identical
  const last = top[top.length - 1] * 3, first = top[0] * 3;
  tb.pos[last + 1] = tb.pos[first + 1];
  cb.pos[ids[ids.length - 1] * 3 + 1] = cb.pos[ids[0] * 3 + 1];
  for (let j = 0; j < ids.length - 1; j++) cb.tri(centre, ids[j], ids[j + 1]);
  return { geometry: endWoodGeometryGroups(tb, cb), radius: r };
}

function makeEndGrainTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  g.fillStyle = '#6b5238';
  g.fillRect(0, 0, s, s);
  const rng = mulberry32(99);
  for (let r = 4; r < s / 2; r += 3 + rng() * 5) {
    g.strokeStyle = `rgba(${40 + rng() * 20},${28 + rng() * 14},${18 + rng() * 10},${0.35 + rng() * 0.4})`;
    g.lineWidth = 1 + rng() * 1.5;
    g.beginPath();
    g.arc(s / 2 + (rng() - 0.5) * 3, s / 2 + (rng() - 0.5) * 3, r, 0, Math.PI * 2);
    g.stroke();
  }
  // radial cracks
  g.strokeStyle = 'rgba(25,18,12,0.7)';
  for (let k = 0; k < 7; k++) {
    const a = rng() * Math.PI * 2, l = s * (0.15 + rng() * 0.3);
    g.lineWidth = 1 + rng() * 2;
    g.beginPath();
    g.moveTo(s / 2 + Math.cos(a) * s * 0.48, s / 2 + Math.sin(a) * s * 0.48);
    g.lineTo(s / 2 + Math.cos(a) * (s * 0.48 - l), s / 2 + Math.sin(a) * (s * 0.48 - l));
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- ferns ----------
const FRONDS = [
  { u0: 0.085, u1: 0.237, v0: 0.050, v1: 0.893 },
  { u0: 0.310, u1: 0.456, v0: 0.236, v1: 0.976 },
  { u0: 0.540, u1: 0.661, v0: 0.500, v1: 0.976 },
  { u0: 0.511, u1: 0.632, v0: 0.031, v1: 0.492 },
  { u0: 0.711, u1: 0.842, v0: 0.098, v1: 0.893 },
];

function buildFern(seed, fronds = 9) {
  const rng = mulberry32(seed);
  const b = new GeoBuilder();
  const rows = 5;
  const up = new THREE.Vector3(0, 1, 0);
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + rng() * 0.5;
    const dh = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const side = new THREE.Vector3().crossVectors(up, dh).normalize();
    const L = 0.75 + rng() * 0.45;
    const elev = 0.85 + rng() * 0.35;
    const grav = L * (0.7 + rng() * 0.25);
    const rect = FRONDS[Math.floor(rng() * FRONDS.length)];
    const W = L * (rect.u1 - rect.u0) / (rect.v1 - rect.v0) * 1.15;
    const ids = [];
    for (let r = 0; r <= rows; r++) {
      const s = r / rows;
      const p = dh.clone().multiplyScalar(L * s * Math.cos(elev));
      p.y = L * s * Math.sin(elev) - grav * s * s;
      const twist = (rng() - 0.5) * 0.25;
      const sd = side.clone().applyAxisAngle(dh, twist + 0.25 * s);
      const n = new THREE.Vector3(dh.x * 0.5, 1, dh.z * 0.5).normalize();
      const v = rect.v0 + (rect.v1 - rect.v0) * s;
      ids.push(b.vertex(p.clone().addScaledVector(sd, -W / 2), n, rect.u0, v, s));
      ids.push(b.vertex(p.clone().addScaledVector(sd, W / 2), n, rect.u1, v, s));
    }
    for (let r = 0; r < rows; r++) {
      const A = ids[r * 2], B = ids[r * 2 + 1], C = ids[r * 2 + 2], D = ids[r * 2 + 3];
      b.tri(A, B, D); b.tri(A, D, C);
    }
  }
  return b.build();
}

export async function createPropAssets() {
  const [rock, bark, fern] = await Promise.all([
    loadPBRSet('/textures/rock/mossy_rock', '1k'),
    loadPBRSet('/textures/bark/pine_bark', '1k'),
    loadTexture('/textures/foliage/fern_02_1k.png', { srgb: true, repeat: false }),
  ]);

  const rockMat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  triplanarPatch(rockMat, { tpMap: { value: rock.map }, tpNor: { value: rock.normal }, tpArm: { value: rock.arm } }, 'zf-rock-v1', 1.8);

  const logBark = new THREE.MeshStandardMaterial({
    map: bark.map, normalMap: bark.normal, roughnessMap: bark.arm, aoMap: bark.arm,
    roughness: 1, metalness: 0, color: 0x9a8f86, normalScale: new THREE.Vector2(1.4, 1.4),
  });
  const endGrain = new THREE.MeshStandardMaterial({ map: makeEndGrainTexture(), roughness: 0.95, metalness: 0 });

  const fernMat = new THREE.MeshLambertMaterial({ map: fern, alphaTest: 0.45, side: THREE.DoubleSide });
  patchMaterial(fernMat, 'zf-fern-v1', (shader) => {
    windVertexPatch(shader, { heightRef: 0.6, sway: 0.5, flutter: 0.8 });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <normal_fragment_begin>', NO_BACKFACE_FLIP)
      .replace('#include <map_fragment>', FOLIAGE_TINT)
      .replace('#include <alphatest_fragment>', COVERAGE_ALPHATEST);
  });

  return {
    rockMat, logMats: [logBark, endGrain], fernMat,
    rocks: [buildRock(3, 2), buildRock(8, 2), buildRock(21, 2), buildRock(42, 2)],
    log: buildLog(4),
    stump: buildStump(6),
    fern: buildFern(12),
    fernLod: buildFern(12, 5),
  };
}
