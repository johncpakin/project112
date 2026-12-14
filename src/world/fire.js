// Campfire FX: shader flames (cylindrical billboards, additive HDR so they bloom), rising embers
// (GPU-animated points), a few soft smoke puffs, glow halos (incl. a big faint orange dome that reads
// as firelight scattering in the fog from far down the trail) and a flickering warm PointLight.
// Everything animates from uTime on the GPU; per-frame CPU cost is a few uniform writes.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { sharedUniforms } from './shaderlib.js';
import { createGlowSprites } from './glow.js';

const NOISE_GLSL = /* glsl */`
float fxHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float fxNoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fxHash(i), fxHash(i + vec2(1, 0)), u.x), mix(fxHash(i + vec2(0, 1)), fxHash(i + vec2(1, 1)), u.x), u.y); }
float fxFbm(vec2 p) { return fxNoise(p) * 0.55 + fxNoise(p * 2.07 + 3.1) * 0.3 + fxNoise(p * 4.13 - 1.7) * 0.15; }
`;

// ---------------- flames ----------------
const flameVert = /* glsl */`
attribute vec2 aCorner;      // x in [-0.5,0.5], y in [0,1]
attribute vec4 aFlame;       // offset.x, offset.z, width, height
attribute float aSeed;
uniform vec3 uBase;
uniform float uFogDensity;
varying vec2 vUv;
varying float vSeed;
varying float vAtt;
void main() {
  vec3 base = uBase + vec3(aFlame.x, 0.0, aFlame.y);
  vec3 toCam = cameraPosition - base; toCam.y = 0.0;
  vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x) + 1e-5);
  vec3 p = base + right * aCorner.x * aFlame.z + vec3(0.0, aCorner.y * aFlame.w, 0.0);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vUv = vec2(aCorner.x * 2.0, aCorner.y);
  vSeed = aSeed;
  float od = uFogDensity * -mv.z; vAtt = exp(-od * od * 0.8);
}`;
const flameFrag = /* glsl */`
uniform float uTime;
uniform float uIntensity;
varying vec2 vUv;
varying float vSeed;
varying float vAtt;
${NOISE_GLSL}
void main() {
  float t = uTime * (1.0 + vSeed * 0.4) + vSeed * 17.0;
  float y = vUv.y;
  float n1 = fxFbm(vec2(vUv.x * 2.2 + vSeed * 5.0, y * 2.6 - t * 2.3));
  float n2 = fxFbm(vec2(vUv.x * 4.5 - vSeed * 3.0, y * 5.0 - t * 3.4));
  float x = vUv.x + (n1 - 0.5) * 0.75 * y + sin(t * 2.1 + y * 3.0) * 0.08 * y;
  float width = 0.62 * pow(1.0 - y, 0.85) * smoothstep(0.0, 0.18, y) + 0.12 * (1.0 - y);
  float shape = 1.0 - smoothstep(width * 0.35, width, abs(x));
  float top = smoothstep(1.0, 0.3, y + (n2 - 0.45) * 0.55);
  float body = shape * top;
  if (body < 0.01) discard;
  float heat = body * (1.15 - y * 0.75) * (0.75 + n2 * 0.5);
  vec3 col = mix(vec3(0.5, 0.04, 0.005), vec3(1.0, 0.28, 0.02), smoothstep(0.05, 0.45, heat));
  col = mix(col, vec3(1.0, 0.55, 0.12), smoothstep(0.5, 0.85, heat));
  col = mix(col, vec3(1.0, 0.82, 0.45), smoothstep(0.9, 1.1, heat));
  gl_FragColor = vec4(col * body * uIntensity * vAtt, 1.0);
}`;

// ---------------- embers ----------------
const emberVert = /* glsl */`
attribute vec4 aEmber;   // phase, speed, radius, angle
uniform vec3 uBase;
uniform float uTime;
uniform float uPxScale;
uniform vec2 uWindDir;
uniform float uFogDensity;
varying float vGlow;
varying float vHue;
void main() {
  float life = 1.6 + aEmber.y * 2.4;
  float t = fract(uTime / life + aEmber.x);
  float cyc = floor(uTime / life + aEmber.x);
  float a = aEmber.w * 6.2831 + cyc * 2.39;
  float h = t * (2.2 + aEmber.y * 4.0);
  vec2 swirl = vec2(sin(uTime * 1.7 + a * 3.0 + h * 1.9), cos(uTime * 1.3 + a * 2.0 + h * 1.4)) * (0.06 + h * 0.13);
  vec3 p = uBase + vec3(cos(a) * aEmber.z * 0.45 + swirl.x + uWindDir.x * h * h * 0.06,
                        0.25 + h,
                        sin(a) * aEmber.z * 0.45 + swirl.y + uWindDir.y * h * h * 0.06);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float tw = 0.6 + 0.4 * sin(uTime * 17.0 + aEmber.x * 40.0);
  float od = uFogDensity * -mv.z;
  vGlow = pow(1.0 - t, 1.6) * smoothstep(0.0, 0.06, t) * tw * exp(-od * od * 0.7);
  vHue = aEmber.y;
  gl_PointSize = max(1.5, uPxScale * (0.018 + aEmber.z * 0.012) / max(-mv.z, 0.1));
}`;
const emberFrag = /* glsl */`
uniform float uIntensity;
varying float vGlow;
varying float vHue;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.0, length(c));
  if (a * vGlow < 0.004) discard;
  vec3 col = mix(vec3(1.0, 0.32, 0.05), vec3(1.0, 0.75, 0.3), vHue);
  gl_FragColor = vec4(col * a * vGlow * uIntensity, 1.0);
}`;

// ---------------- smoke ----------------
const smokeVert = /* glsl */`
attribute vec2 aCorner;
attribute vec4 aSmoke;   // phase, life, drift, size
uniform vec3 uBase;
uniform float uTime;
uniform vec2 uWindDir;
varying vec2 vUv;
varying float vAlpha;
varying float vT;
varying float vSeed;
varying float vFogDepth2;
void main() {
  float t = fract(uTime / aSmoke.y + aSmoke.x);
  float cyc = floor(uTime / aSmoke.y + aSmoke.x);
  float a = aSmoke.x * 31.0 + cyc * 1.7;
  vec3 c = uBase + vec3(cos(a) * 0.2, 0.9 + t * 5.5, sin(a) * 0.2);
  c.xz += uWindDir * t * t * (2.0 + aSmoke.z * 2.0) + vec2(sin(t * 3.0 + a), cos(t * 2.3 + a)) * 0.35 * t;
  float size = aSmoke.w * (0.5 + t * 2.4);
  vec4 mv = modelViewMatrix * vec4(c, 1.0);
  float rot = a + t * 0.8;
  vec2 cr = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * aCorner;
  mv.xy += cr * size;
  gl_Position = projectionMatrix * mv;
  vUv = aCorner * 2.0;
  vT = t;
  vSeed = aSmoke.x;
  vAlpha = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.45, 1.0, t));
  vFogDepth2 = mv.z * mv.z;
}`;
const smokeFrag = /* glsl */`
uniform float uTime;
uniform vec3 uColor;
uniform vec3 uFireTint;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uOpacity;
varying vec2 vUv;
varying float vAlpha;
varying float vT;
varying float vSeed;
varying float vFogDepth2;
${NOISE_GLSL}
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float n = fxFbm(vUv * 1.6 + vec2(vSeed * 9.0, vSeed * 4.0 - uTime * 0.12));
  float a = smoothstep(1.0, 0.2, r) * smoothstep(0.25, 0.75, n) * vAlpha * uOpacity;
  if (a < 0.003) discard;
  vec3 col = mix(uColor, uFireTint, (1.0 - smoothstep(0.0, 0.35, vT)) * 0.8);
  float f = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth2);
  gl_FragColor = vec4(mix(col, uFogColor, f), a);
}`;

/**
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {THREE.Vector3} o.position   fire base (centre of the ring, on the ground)
 * @param {object} o.settings
 * @param {THREE.FogExp2} o.fog
 * @param {number} [o.scale]           overall flame size
 * @param {THREE.Object3D[]} [o.shadowCasters]  objects that should cast the fire's shadow
 */
export function createFireFX({ scene, position, settings, fog, scale = 1, flameY = 0.12 }) {
  const rng = mulberry32(settings.look.seed + 909);
  const group = new THREE.Group();
  group.name = 'campfireFX';
  const base = position.clone().add(new THREE.Vector3(0, flameY, 0));
  const fogU = { value: fog.density };

  // Flames.
  const NF = 9;
  const fg = new THREE.InstancedBufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
  fg.setAttribute('aCorner', new THREE.Float32BufferAttribute([-0.5, 0, 0.5, 0, 0.5, 1, -0.5, 1], 2));
  fg.setIndex([0, 1, 2, 0, 2, 3]);
  const fa = new Float32Array(NF * 4), fs = new Float32Array(NF);
  for (let i = 0; i < NF; i++) {
    const a = rng() * Math.PI * 2, r = i === 0 ? 0 : Math.sqrt(rng()) * 0.28 * scale;
    const big = i < 3;
    fa[i * 4] = Math.cos(a) * r; fa[i * 4 + 1] = Math.sin(a) * r;
    fa[i * 4 + 2] = (big ? 0.75 + rng() * 0.25 : 0.4 + rng() * 0.25) * scale;
    fa[i * 4 + 3] = (big ? 1.05 + rng() * 0.35 : 0.55 + rng() * 0.4) * scale;
    fs[i] = rng();
  }
  fg.setAttribute('aFlame', new THREE.InstancedBufferAttribute(fa, 4));
  fg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(fs, 1));
  fg.instanceCount = NF;
  const flameU = { uBase: { value: base }, uTime: sharedUniforms.uTime, uIntensity: { value: 0.72 }, uFogDensity: fogU };
  const flames = new THREE.Mesh(fg, new THREE.ShaderMaterial({
    uniforms: flameU, vertexShader: flameVert, fragmentShader: flameFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  }));
  flames.frustumCulled = false;
  flames.renderOrder = 13;
  flames.name = 'flames';
  group.add(flames);

  // Embers.
  let embers = null, emberU = null;
  if (settings.embers > 0) {
    const ne = settings.embers;
    const eg = new THREE.BufferGeometry();
    const ea = new Float32Array(ne * 4);
    for (let i = 0; i < ne; i++) { ea[i * 4] = rng(); ea[i * 4 + 1] = rng(); ea[i * 4 + 2] = rng(); ea[i * 4 + 3] = rng(); }
    eg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(ne * 3), 3));
    eg.setAttribute('aEmber', new THREE.Float32BufferAttribute(ea, 4));
    emberU = {
      uBase: { value: base }, uTime: sharedUniforms.uTime, uWindDir: sharedUniforms.uWindDir,
      uPxScale: { value: 600 }, uIntensity: { value: 5.0 }, uFogDensity: fogU,
    };
    embers = new THREE.Points(eg, new THREE.ShaderMaterial({
      uniforms: emberU, vertexShader: emberVert, fragmentShader: emberFrag,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }));
    embers.frustumCulled = false;
    embers.renderOrder = 14;
    embers.name = 'embers';
    group.add(embers);
  }

  // Smoke.
  if (settings.fireSmoke) {
    const NS = 10;
    const sg = new THREE.InstancedBufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
    sg.setAttribute('aCorner', new THREE.Float32BufferAttribute([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5], 2));
    sg.setIndex([0, 1, 2, 0, 2, 3]);
    const sa = new Float32Array(NS * 4);
    for (let i = 0; i < NS; i++) { sa[i * 4] = i / NS + rng() * 0.05; sa[i * 4 + 1] = 7 + rng() * 3; sa[i * 4 + 2] = rng(); sa[i * 4 + 3] = 0.9 + rng() * 0.6; }
    sg.setAttribute('aSmoke', new THREE.InstancedBufferAttribute(sa, 4));
    sg.instanceCount = NS;
    const smoke = new THREE.Mesh(sg, new THREE.ShaderMaterial({
      uniforms: {
        uBase: { value: base }, uTime: sharedUniforms.uTime, uWindDir: sharedUniforms.uWindDir,
        uColor: { value: new THREE.Color(0.05, 0.055, 0.065) }, uFireTint: { value: new THREE.Color(0.5, 0.2, 0.06) },
        uFogColor: { value: fog.color }, uFogDensity: fogU, uOpacity: { value: 0.55 },
      },
      vertexShader: smokeVert, fragmentShader: smokeFrag, transparent: true, depthWrite: false, fog: false,
    }));
    smoke.frustumCulled = false;
    smoke.renderOrder = 11;
    smoke.name = 'smoke';
    group.add(smoke);
  }

  // Halos: hot core, warm bloom around the flames, and a big faint dome in the fog above the camp.
  const glow = createGlowSprites({
    scene: group, fog, name: 'fireGlow', flicker: 0.18,
    items: [
      { pos: base.clone().add(new THREE.Vector3(0, 0.45 * scale, 0)), size: 2.0 * scale, color: [0.42, 0.12, 0.02], seed: 0.31, fogScale: 0.8 },
      { pos: base.clone().add(new THREE.Vector3(0, 0.8 * scale, 0)), size: 6.0, color: [0.22, 0.07, 0.015], seed: 0.57, fogScale: 0.45, nearFade: 5 },
      { pos: base.clone().add(new THREE.Vector3(0, 5.0, 0)), size: 30.0, color: [0.2, 0.06, 0.012], seed: 0.83, fogScale: 0.15, nearFade: 40 },
    ],
  });

  // Light.
  const light = new THREE.PointLight(0xff8a3c, 0, 34, 1.7);
  light.name = 'campfireLight';
  const lightBase = base.clone().add(new THREE.Vector3(0, 0.75, 0));
  light.position.copy(lightBase);
  if (settings.campfireShadow) {
    light.castShadow = true;
    const sz = settings.campfireShadowSize;
    light.shadow.mapSize.set(sz, sz);
    light.shadow.camera.near = 0.3;
    light.shadow.camera.far = 30;
    light.shadow.bias = -0.004;
    light.shadow.normalBias = 0.06;
    light.shadow.radius = 2;
    // Only objects on layer 5 (the camp meshes) cast this shadow — trees/grass would be far too costly.
    light.shadow.camera.layers.set(5);
  }
  group.add(light);
  scene.add(group);

  const BASE_I = 20;
  // The cube shadow (6 faces) is the fire's big cost: when near, re-render it at SHADOW_HZ instead of
  // every frame (throttled by time, so the frame pacer / refresh rate doesn't matter). The light's
  // position wobble (< 1.1 Hz, +-5 cm) — which is what moves the shadows — advances on those same
  // updates so light and shadow always agree; the intensity flicker still runs every frame.
  const SHADOW_HZ = 20;
  let shadowT = -Infinity;
  if (light.castShadow) light.shadow.autoUpdate = false;
  const wobble = (t) => light.position.set(lightBase.x + Math.sin(t * 5.1) * 0.05, lightBase.y + Math.sin(t * 6.7) * 0.04, lightBase.z + Math.cos(t * 4.3) * 0.05);
  return {
    group, light, base,
    update(t, camera, renderer) {
      fogU.value = fog.density;
      glow.update();
      const fl = 0.8 + 0.12 * Math.sin(t * 7.3) * Math.sin(t * 2.9 + 1.3) + 0.08 * Math.sin(t * 17.1 + Math.sin(t * 5.3)) + 0.05 * Math.sin(t * 31.0);
      light.intensity = BASE_I * fl;
      if (emberU) emberU.uPxScale.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      // Re-render the cube shadow only when the camera is near enough to see it change.
      const near = light.castShadow && camera.position.distanceTo(lightBase) < 45;
      if (!near) wobble(t);
      else if (Math.abs(t - shadowT) >= 1 / SHADOW_HZ) {
        shadowT = t;
        wobble(t);
        light.shadow.needsUpdate = true;
      }
    },
  };
}
