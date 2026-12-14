// Additive camera-facing glow halos (lantern glass, campfire, the orange "light in the fog" dome over
// the camp). Instanced quads, GPU-flickered, with their own exponential fog attenuation (additive
// sprites must fade to black — not to fog colour — with distance). Each quad is pulled toward the
// camera by up to half its size so it doesn't slice into the geometry it surrounds.
import * as THREE from 'three';
import { sharedUniforms } from './shaderlib.js';

const vert = /* glsl */`
attribute vec2 aCorner;
attribute vec3 aPos;
attribute vec4 aParams;   // size (m), flicker seed, fog scale, near-fade distance (0 = none)
attribute vec3 aColor;
uniform float uTime;
uniform float uFogDensity;
uniform float uFlicker;
uniform float uIntensity;
varying vec2 vUv;
varying vec3 vCol;
void main() {
  vec4 mv = modelViewMatrix * vec4(aPos, 1.0);
  float dist = max(-mv.z, 0.01);
  float size = aParams.x;
  float pull = min(size * 0.5, dist * 0.6);
  vec3 toCam = normalize(-mv.xyz);
  mv.xyz += toCam * pull;
  float k = (dist - pull) / dist;               // keep apparent size after the pull
  mv.xy += aCorner * size * k;
  gl_Position = projectionMatrix * mv;
  float s = aParams.y * 37.0;
  float fl = 1.0 - uFlicker * (0.5 + 0.5 * sin(uTime * 11.0 + s) * sin(uTime * 4.3 + s * 1.7));
  fl *= 1.0 - uFlicker * 0.6 * max(0.0, sin(uTime * 23.0 + s * 3.1) - 0.6);
  float od = uFogDensity * dist; od *= od * aParams.z;
  float nearFade = aParams.w > 0.0 ? smoothstep(aParams.w * 0.45, aParams.w, dist) : 1.0;
  vCol = aColor * fl * exp(-od) * nearFade * uIntensity;
  vUv = aCorner * 2.0;
}`;

const frag = /* glsl */`
varying vec2 vUv;
varying vec3 vCol;
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
  float a = exp(-r2 * 5.0) * (1.0 - r2) + exp(-r2 * 28.0) * 0.6;
  gl_FragColor = vec4(vCol * a, 1.0);
}`;

/**
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {THREE.FogExp2} o.fog
 * @param {Array<{pos: THREE.Vector3, size: number, color: THREE.Color|number[], seed?: number, fogScale?: number, nearFade?: number}>} o.items
 * @param {number} [o.flicker] 0..1 flicker depth
 */
export function createGlowSprites({ scene, fog, items, flicker = 0.12, name = 'glow' }) {
  const n = items.length;
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
  geo.setAttribute('aCorner', new THREE.Float32BufferAttribute([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5], 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const pos = new Float32Array(n * 3), par = new Float32Array(n * 4), col = new Float32Array(n * 3);
  items.forEach((it, i) => {
    pos[i * 3] = it.pos.x; pos[i * 3 + 1] = it.pos.y; pos[i * 3 + 2] = it.pos.z;
    par[i * 4] = it.size; par[i * 4 + 1] = it.seed ?? Math.random(); par[i * 4 + 2] = it.fogScale ?? 1; par[i * 4 + 3] = it.nearFade ?? 0;
    const c = Array.isArray(it.color) ? it.color : [it.color.r, it.color.g, it.color.b];
    col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
  });
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(pos, 3));
  geo.setAttribute('aParams', new THREE.InstancedBufferAttribute(par, 4));
  geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(col, 3));
  geo.instanceCount = n;
  // uIntensity: group multiplier (0 = off) — used by powered camp lights.
  const uniforms = { uTime: sharedUniforms.uTime, uFogDensity: { value: fog ? fog.density : 0 }, uFlicker: { value: flicker }, uIntensity: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: vert, fragmentShader: frag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 12;
  mesh.name = name;
  scene.add(mesh);
  return {
    mesh, uniforms,
    update() { if (fog) uniforms.uFogDensity.value = fog.density; },
  };
}
