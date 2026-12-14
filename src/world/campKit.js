// Shared building blocks for the procedural camps (generator camp, military checkpoint):
//   - CC0 texture sets + a few tinted PBR materials (public/textures/camp, see CREDITS.md)
//   - StaticBatch: collect transformed geometries per material, merge to ONE mesh per material
//     (a whole camp costs a handful of draw calls), world-projected UVs so textures keep scale
//   - collider helpers (circles <= 1.2 m, chains of circles for long things)
//   - additive light-shaft cones, a tiny smoke-puff emitter
//   - the shared camp-light pool: a FIXED set of lights created once (fixed light count = no shader
//     recompiles, bounded per-pixel cost everywhere), handed to whichever camp the camera is nearest.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadPBRSet } from './textures.js';
import { sharedUniforms } from './shaderlib.js';

/**
 * Object layer of everything that casts the camps' floodlight shadow (campPool_main). The pool light's
 * shadow camera renders ONLY this layer, so a mesh must `layers.enable(CAMP_SHADOW_LAYER)` (in addition
 * to castShadow) to cast it — camp props do this here; zombies opt in from src/enemies.
 */
export const CAMP_SHADOW_LAYER = 6;

// ---------------------------------------------------------------- textures + materials
let texP = null;
export function loadCampTextures() {
  texP ??= Promise.all(['hessian_230', 'rough_linen', 'green_metal_rust', 'dirty_concrete', 'rusty_painted_metal']
    .map((id) => loadPBRSet(`/textures/camp/${id}`, '512')))
    .then(([hessian, linen, greenMetal, concrete, rustyPaint]) => ({ hessian, linen, greenMetal, concrete, rustyPaint }));
  return texP;
}

/** PBR material from a texture set: diffuse tinted by color, roughness from arm.g. */
export function pbr(set, { color = 0xffffff, roughness = 1, metalness = 0, normalScale = 1, useMap = true, side } = {}) {
  const m = new THREE.MeshStandardMaterial({
    color, roughness, metalness,
    map: useMap ? set.map : null, normalMap: set.normal, roughnessMap: set.arm,
    normalScale: new THREE.Vector2(normalScale, normalScale),
  });
  if (side !== undefined) m.side = side;
  return m;
}

// ---------------------------------------------------------------- geometry helpers
/** Box-projected UVs in WORLD space (call after the geometry is transformed). scale = metres per tile. */
export function worldUV(geo, scale = 1) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else if (ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u / scale; uv[i * 2 + 1] = v / scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

function normalise(geo) {
  let g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  g.clearGroups();
  return g;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
/** Matrix from position / Euler (YXZ order: yaw then pitch then roll) / scale. */
export function mat(x, y, z, ry = 0, rx = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _e.set(rx, ry, rz, 'YXZ');
  _q.setFromEuler(_e);
  return new THREE.Matrix4().compose(_v.set(x, y, z), _q, _s.set(sx, sy, sz));
}

/** Collects geometry per material; build() merges each bucket into one mesh. */
export class StaticBatch {
  constructor(name) { this.name = name; this.buckets = new Map(); this.tris = 0; }
  /** @param uvScale metres per texture tile for world-projected UVs (0 = keep the geometry's UVs) */
  add(geometry, matrix, material, { uvScale = 1, shadow = true, solid = true } = {}) {
    const g = normalise(geometry);
    g.applyMatrix4(matrix);
    if (uvScale) worldUV(g, uvScale);
    const key = `${material.uuid}|${shadow}|${solid}`;
    let b = this.buckets.get(key);
    if (!b) { b = { material, shadow, solid, geos: [] }; this.buckets.set(key, b); }
    b.geos.push(g);
    this.tris += g.attributes.position.count / 3;
    return this;
  }
  build(parent, raycastTargets, { layers = [] } = {}) {
    const meshes = [];
    for (const b of this.buckets.values()) {
      const geo = mergeGeometries(b.geos, false);
      geo.computeBoundingSphere(); geo.computeBoundingBox();
      const mesh = new THREE.Mesh(geo, b.material);
      mesh.name = `${this.name}_${b.material.name || meshes.length}`;
      mesh.castShadow = b.shadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      for (const l of layers) if (b.shadow) mesh.layers.enable(l);
      parent.add(mesh);
      if (b.solid && raycastTargets) raycastTargets.push(mesh);
      meshes.push(mesh);
    }
    this.buckets.clear();
    return meshes;
  }
}

// ---------------------------------------------------------------- colliders
export function makeColliders(list) {
  const api = {
    list,
    count: 0,
    circle(x, z, r) {
      list.push({ x: +x.toFixed(3), z: +z.toFixed(3), radius: +Math.min(1.2, r).toFixed(3) });
      api.count++;
    },
    /** Circles along a segment, radius r, overlapping. */
    chain(ax, az, bx, bz, r) {
      const L = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.ceil(L / (r * 1.4)));
      for (let i = 0; i <= n; i++) api.circle(ax + (bx - ax) * (i / n), az + (bz - az) * (i / n), r);
    },
    /** Oriented box footprint (centre, yaw, half sizes) covered by circles. */
    box(cx, cz, yaw, hx, hz) {
      const ux = Math.cos(yaw), uz = -Math.sin(yaw);       // local +X in world (three rotation about Y)
      const vx = Math.sin(yaw), vz = Math.cos(yaw);         // local +Z
      const r = Math.min(1.2, Math.min(hx, hz) * 1.05 + 0.05);
      if (hx >= hz) api.chain(cx - ux * (hx - r * 0.7), cz - uz * (hx - r * 0.7), cx + ux * (hx - r * 0.7), cz + uz * (hx - r * 0.7), Math.max(r, hz));
      else api.chain(cx - vx * (hz - r * 0.7), cz - vz * (hz - r * 0.7), cx + vx * (hz - r * 0.7), cz + vz * (hz - r * 0.7), Math.max(r, hx));
    },
  };
  return api;
}

// ---------------------------------------------------------------- light shafts
const coneVert = /* glsl */`
varying float vT;
varying vec3 vN;
varying vec3 vView;
varying float vDepth;
varying vec3 vCol;
void main() {
  vT = uv.y;                       // 0 at the lamp, 1 at the far end
  vec4 p = vec4(position, 1.0);
  vec3 n = normal;
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
    n = mat3(instanceMatrix) * n;
  #endif
  vCol = vec3(1.0);
  #ifdef USE_INSTANCING_COLOR
    vCol = instanceColor;
  #endif
  vec4 mv = modelViewMatrix * p;
  vN = normalize(normalMatrix * n);
  vView = normalize(-mv.xyz);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const coneFrag = /* glsl */`
uniform vec3 uColor;
uniform float uIntensity;
uniform float uFogDensity;
uniform float uTime;
varying float vT;
varying vec3 vN;
varying vec3 vView;
varying float vDepth;
varying vec3 vCol;
void main() {
  float rim = abs(dot(normalize(vN), normalize(vView)));     // 1 facing us (centre of the cone), 0 at the silhouette
  float body = pow(rim, 1.6) * (1.0 - smoothstep(0.35, 1.0, vT)) * smoothstep(0.0, 0.06, vT);
  float dust = 0.85 + 0.15 * sin(vT * 23.0 - uTime * 0.7 + rim * 5.0);
  float od = uFogDensity * vDepth;
  float fogK = exp(-od * od * 0.35);
  float nearK = smoothstep(0.6, 3.0, vDepth);
  gl_FragColor = vec4(uColor * vCol * body * dust * uIntensity * fogK * nearK, 1.0);
}`;

/** Additive light-shaft cone with its apex at the origin pointing down local -Y (length L, end radius R). */
export function coneGeometry(L, R, apexR = 0.12) {
  const g = new THREE.CylinderGeometry(apexR, R, L, 20, 1, true);
  g.translate(0, -L / 2, 0);
  // uv.y: 0 at the top (lamp), 1 at the bottom — Cylinder uv.y is 1 at the top.
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  return g;
}
export function coneMaterial(color, intensity, fog) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) }, uIntensity: { value: intensity },
      uFogDensity: { value: fog?.density ?? 0.03 }, uTime: sharedUniforms.uTime,
    },
    vertexShader: coneVert, fragmentShader: coneFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
}

// ---------------------------------------------------------------- smoke puffs (generator exhaust etc.)
const puffVert = /* glsl */`
attribute vec2 aCorner;
attribute vec4 aPuff;      // phase, life, drift, size
uniform vec3 uBase;
uniform float uTime;
uniform float uRate;       // 0..1 emission (fades puffs out when the engine stops)
uniform vec2 uWindDir;
varying vec2 vUv;
varying float vAlpha;
varying float vFogDepth2;
void main() {
  float t = fract(uTime / aPuff.y + aPuff.x);
  float cyc = floor(uTime / aPuff.y + aPuff.x);
  float a = aPuff.x * 29.0 + cyc * 1.9;
  vec3 c = uBase + vec3(cos(a) * 0.04, t * 2.4, sin(a) * 0.04);
  c.xz += uWindDir * t * t * (1.2 + aPuff.z * 1.5);
  float size = aPuff.w * (0.18 + t * 1.3);
  vec4 mv = modelViewMatrix * vec4(c, 1.0);
  mv.xy += aCorner * size;
  gl_Position = projectionMatrix * mv;
  vUv = aCorner * 2.0;
  vAlpha = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.3, 1.0, t)) * uRate;
  vFogDepth2 = mv.z * mv.z;
}`;
const puffFrag = /* glsl */`
uniform vec3 uColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec2 vUv;
varying float vAlpha;
varying float vFogDepth2;
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float a = smoothstep(1.0, 0.1, r) * vAlpha * 0.5;
  if (a < 0.003) discard;
  float f = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth2);
  gl_FragColor = vec4(mix(uColor, uFogColor, f), a);
}`;
export function createPuffs({ parent, base, fog, count = 8, color = 0x2a2a2c }) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
  g.setAttribute('aCorner', new THREE.Float32BufferAttribute([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const a = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) { a[i * 4] = i / count; a[i * 4 + 1] = 1.6 + (i % 3) * 0.35; a[i * 4 + 2] = (i * 0.37) % 1; a[i * 4 + 3] = 0.8 + (i % 4) * 0.12; }
  g.setAttribute('aPuff', new THREE.InstancedBufferAttribute(a, 4));
  g.instanceCount = count;
  const uniforms = {
    uBase: { value: base.clone() }, uTime: sharedUniforms.uTime, uWindDir: sharedUniforms.uWindDir, uRate: { value: 1 },
    uColor: { value: new THREE.Color(color) }, uFogColor: { value: fog.color }, uFogDensity: { value: fog.density },
  };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms, vertexShader: puffVert, fragmentShader: puffFrag, transparent: true, depthWrite: false, fog: false }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 11;
  mesh.name = 'exhaustPuffs';
  parent.add(mesh);
  return { mesh, uniforms, update() { uniforms.uFogDensity.value = fog.density; } };
}

// ---------------------------------------------------------------- shared camp-light pool
/**
 * Fixed lights shared by camps 2+3 (only one camp is ever close enough to need them):
 *   main  : SpotLight, casts a shadow when settings.campSpotShadow (shadow camera far 34 m)
 *   spots : settings.campLights extra non-shadow SpotLights
 *   point : one PointLight
 * Camps register a rig { centre, slots: [{ kind: 'main'|'spot'|'point', position, target, color,
 * intensity, distance, angle, penumbra, decay }], levels(t) -> number[] per slot }. Each frame the
 * pool goes to the registered rig nearest the camera (within `range`); every other rig gets nothing.
 */
export function createCampLightPool({ scene, settings }) {
  const group = new THREE.Group();
  group.name = 'campLightPool';
  const mk = (kind, shadow) => {
    let l;
    if (kind === 'point') l = new THREE.PointLight(0xffffff, 0, 20, 2);
    else {
      l = new THREE.SpotLight(0xffffff, 0, 40, 0.6, 0.5, 1.6);
      group.add(l.target);
    }
    l.castShadow = !!shadow;
    if (shadow) {
      const sz = settings.campShadowSize ?? 1024;
      l.shadow.mapSize.set(sz, sz);
      l.shadow.camera.near = 0.5;
      l.shadow.camera.far = 28;
      l.shadow.bias = -0.0008;
      l.shadow.normalBias = 0.05;
      l.shadow.radius = 2;
      l.shadow.autoUpdate = false;
      // Only camp meshes (and whatever else opts in, e.g. zombies) cast this shadow — without this the
      // floodlight re-rendered every forest chunk / prop in its frustum into its map each frame.
      l.shadow.camera.layers.set(CAMP_SHADOW_LAYER);
    }
    l.name = `campPool_${kind}`;
    group.add(l);
    return { kind, light: l, slot: null };
  };
  const lights = [mk('main', !!settings.campSpotShadow)];
  for (let i = 0; i < (settings.campLights ?? 2); i++) lights.push(mk('spot', false));
  lights.push(mk('point', false));
  scene.add(group);

  const rigs = [];
  let owner = null;
  const assign = (rig) => {
    owner = rig;
    for (const p of lights) { p.slot = null; p.light.intensity = 0; }
    if (!rig) return;
    // main slot -> main light; spots -> spot lights in order; point -> point light. Extra slots get nothing.
    const free = { main: lights.filter((p) => p.kind === 'main'), spot: lights.filter((p) => p.kind === 'spot'), point: lights.filter((p) => p.kind === 'point') };
    rig.slots.forEach((s, i) => {
      const pool = s.kind === 'main' ? free.main : s.kind === 'point' ? free.point : (free.spot.length ? free.spot : []);
      const p = pool.shift();
      if (!p) { s.light = null; return; }
      p.slot = i;
      s.light = p.light;
      const l = p.light;
      l.color.set(s.color);
      l.position.copy(s.position);
      l.distance = s.distance ?? l.distance;
      l.decay = s.decay ?? l.decay;
      if (l.isSpotLight) {
        l.angle = s.angle ?? 0.6; l.penumbra = s.penumbra ?? 0.5;
        l.target.position.copy(s.target);
        l.target.updateMatrixWorld();
      }
      l.updateMatrixWorld();
      if (l.castShadow) l.shadow.needsUpdate = true;
    });
    for (const r of rigs) if (r !== rig) for (const s of r.slots) s.light = null;
  };
  return {
    group, lights,
    register(rig) { rigs.push(rig); for (const s of rig.slots) s.light = null; return rig; },
    get owner() { return owner; },
    update(camPos, t) {
      let best = null, bd = Infinity;
      for (const r of rigs) {
        const d = Math.hypot(camPos.x - r.centre.x, camPos.z - r.centre.z) - (r === owner ? 10 : 0);   // hysteresis
        if (d < (r.range ?? 110) && d < bd) { bd = d; best = r; }
      }
      if (best !== owner) assign(best);
      if (!owner) return;
      const lv = owner.levels(t);
      for (const p of lights) {
        if (p.slot === null) continue;
        const s = owner.slots[p.slot];
        p.light.intensity = (s.intensity ?? 1) * (lv[p.slot] ?? 0);
        if (p.light.castShadow) {
          // Re-render the shadow only when it can be seen changing (zombies move through it).
          p.light.shadow.autoUpdate = p.light.intensity > 0.01 && Math.hypot(camPos.x - s.position.x, camPos.z - s.position.z) < 70;
        }
      }
    },
  };
}
