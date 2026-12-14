// Atmosphere: drifting low ground-mist billboards and fireflies, both wrapped around the camera
// (world-anchored, recycled at the far edge like the grass) and seated on the exact terrain height.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { sharedUniforms, TERRAIN_HEIGHT_GLSL } from './shaderlib.js';

function terrainUniforms(terrain) {
  return {
    uHeightTex: { value: terrain.heightTex },
    uTerrainExtent: { value: terrain.extent },
    uTerrainCell: { value: terrain.cell },
    uTerrainN: { value: terrain.N },
  };
}

// ---------------- ground mist ----------------
const mistVert = /* glsl */`
attribute vec2 aCorner;
attribute vec4 aMist;   // offset.xz, size, phase
uniform vec3 uCamPos;
uniform float uWrapR;
uniform float uTime;
uniform vec2 uWindDir;
varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
${TERRAIN_HEIGHT_GLSL}
void main() {
  vec2 drift = uWindDir * uTime * 0.35;
  vec2 rel = mod(aMist.xy + drift - uCamPos.xz + uWrapR, 2.0 * uWrapR) - uWrapR;
  vec2 wxz = uCamPos.xz + rel;
  float dist = length(rel);
  float size = aMist.z;
  vec3 centre = vec3(wxz.x, terrainHeight(wxz) - 0.6, wxz.y);
  vec3 toCam = uCamPos - centre; toCam.y = 0.0;
  vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x) + 1e-5);
  vec3 p = centre + right * aCorner.x * size + vec3(0.0, (aCorner.y + 0.5) * size * 0.2, 0.0);
  vUv = aCorner + 0.5;
  vSeed = aMist.w;
  // fade in from the wrap edge, fade out when we walk into it
  vAlpha = (1.0 - smoothstep(uWrapR * 0.6, uWrapR * 0.95, dist)) * smoothstep(3.0, 12.0, dist);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
}`;

const mistFrag = /* glsl */`
uniform vec3 uColor;
uniform float uOpacity;
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
varying float vSeed;
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y); }
void main() {
  vec2 q = vUv * vec2(3.0, 1.2) + vec2(vSeed * 17.0 + uTime * 0.03, vSeed * 5.0);
  float n = vnoise(q) * 0.6 + vnoise(q * 2.3 + 4.1) * 0.3 + vnoise(q * 5.1 - 2.7) * 0.1;
  float edgeX = smoothstep(0.0, 0.35, vUv.x) * smoothstep(1.0, 0.65, vUv.x);
  float edgeY = smoothstep(0.0, 0.45, vUv.y) * smoothstep(1.0, 0.4, vUv.y);
  float a = smoothstep(0.25, 0.85, n) * edgeX * edgeY * vAlpha * uOpacity;
  if (a < 0.002) discard;
  gl_FragColor = vec4(uColor, a);
}`;

function createMist({ scene, terrain, fogColor, moonColor, seed, count = 64, wrapR = 46 }) {
  const rng = mulberry32(seed);
  const corners = [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5];
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
  geo.setAttribute('aCorner', new THREE.Float32BufferAttribute(corners, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const data = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    data[i * 4] = (rng() * 2 - 1) * wrapR;
    data[i * 4 + 1] = (rng() * 2 - 1) * wrapR;
    data[i * 4 + 2] = 14 + rng() * 14;
    data[i * 4 + 3] = rng();
  }
  geo.setAttribute('aMist', new THREE.InstancedBufferAttribute(data, 4));
  geo.instanceCount = count;
  const color = new THREE.Color(fogColor).multiplyScalar(3.2).add(new THREE.Color(moonColor).multiplyScalar(0.012));
  const uniforms = {
    ...terrainUniforms(terrain),
    uCamPos: { value: new THREE.Vector3() },
    uWrapR: { value: wrapR },
    uTime: sharedUniforms.uTime,
    uWindDir: sharedUniforms.uWindDir,
    uColor: { value: color },
    uOpacity: { value: 0.36 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: mistVert, fragmentShader: mistFrag,
    transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.name = 'groundMist';
  scene.add(mesh);
  return { mesh, uniforms, update(camPos) { uniforms.uCamPos.value.copy(camPos); } };
}

// ---------------- fireflies ----------------
const ffVert = /* glsl */`
attribute vec4 aFly;   // offset.xz, height, phase
uniform vec3 uCamPos;
uniform float uWrapR;
uniform float uTime;
uniform float uPxScale;
varying float vGlow;
${TERRAIN_HEIGHT_GLSL}
void main() {
  float ph = aFly.w * 6.2831;
  vec2 wander = vec2(sin(uTime * 0.31 + ph * 3.0), cos(uTime * 0.23 + ph * 5.0)) * 2.5;
  vec2 rel = mod(aFly.xy + wander - uCamPos.xz + uWrapR, 2.0 * uWrapR) - uWrapR;
  vec2 wxz = uCamPos.xz + rel;
  float y = terrainHeight(wxz) + aFly.z + sin(uTime * 0.9 + ph) * 0.35;
  vec4 mv = modelViewMatrix * vec4(wxz.x, y, wxz.y, 1.0);
  gl_Position = projectionMatrix * mv;
  // slow pulse with long dark gaps, like real fireflies
  float pulse = pow(max(0.0, sin(uTime * (0.6 + aFly.w * 0.7) + ph * 7.0)), 6.0);
  float fade = 1.0 - smoothstep(uWrapR * 0.6, uWrapR * 0.95, length(rel));
  vGlow = pulse * fade;
  gl_PointSize = max(1.5, uPxScale * 0.06 / max(-mv.z, 0.1)) * (0.4 + 0.6 * pulse);
}`;
const ffFrag = /* glsl */`
uniform vec3 uColor;
varying float vGlow;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.0, d);
  a = a * a;
  if (vGlow * a < 0.003) discard;
  gl_FragColor = vec4(uColor * vGlow * a, 1.0);
}`;

function createFireflies({ scene, terrain, seed, count, wrapR = 40 }) {
  const rng = mulberry32(seed);
  const geo = new THREE.BufferGeometry();
  const data = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    data[i * 4] = (rng() * 2 - 1) * wrapR;
    data[i * 4 + 1] = (rng() * 2 - 1) * wrapR;
    data[i * 4 + 2] = 0.4 + Math.pow(rng(), 1.5) * 2.4;
    data[i * 4 + 3] = rng();
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aFly', new THREE.Float32BufferAttribute(data, 4));
  const uniforms = {
    ...terrainUniforms(terrain),
    uCamPos: { value: new THREE.Vector3() },
    uWrapR: { value: wrapR },
    uTime: sharedUniforms.uTime,
    uPxScale: { value: 800 },
    uColor: { value: new THREE.Color(2.6, 3.2, 0.9) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: ffVert, fragmentShader: ffFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 11;
  pts.name = 'fireflies';
  scene.add(pts);
  return {
    points: pts, uniforms,
    update(camPos, camera, renderer) {
      uniforms.uCamPos.value.copy(camPos);
      const h = renderer.domElement.height;
      uniforms.uPxScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    },
  };
}

export function createAtmosphere({ scene, settings, terrain, fogColor, moonColor }) {
  const seed = settings.look.seed;
  const mist = settings.mist ? createMist({ scene, terrain, fogColor, moonColor, seed: seed + 91 }) : null;
  const flies = settings.fireflies > 0 ? createFireflies({ scene, terrain, seed: seed + 92, count: settings.fireflies }) : null;
  return {
    mist, flies,
    update(camera, renderer) {
      mist?.update(camera.position);
      flies?.update(camera.position, camera, renderer);
    },
  };
}
