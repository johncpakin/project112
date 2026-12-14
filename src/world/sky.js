// Night sky dome: fog-coloured horizon -> deep navy zenith, hashed twinkling stars, a moon disc
// (HDR, so bloom catches it) with an aureole, and slow drifting cloud wisps. Follows the camera.
import * as THREE from 'three';

const vert = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pin to the far plane
}`;

const frag = /* glsl */`
uniform vec3 uMoonDir;
uniform vec3 uMoonColor;
uniform vec3 uFogColor;
uniform vec3 uZenith;
uniform float uTime;
varying vec3 vDir;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += vnoise(p) * a; p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float md = dot(d, uMoonDir);

  // Base gradient: exactly the fog colour at/below the horizon so distant fog blends seamlessly.
  float t = smoothstep(0.0, 0.5, h);
  vec3 col = mix(uFogColor, uZenith, pow(t, 0.65));
  // Moonlit haze: brighter sky around the moon (aureole), broad + tight lobes.
  float mdp = max(md, 0.0);
  col += uMoonColor * (pow(mdp, 6.0) * 0.035 + pow(mdp, 60.0) * 0.12 + pow(mdp, 900.0) * 0.9);

  // Clouds: planar projection, slow drift.
  float clouds = 0.0;
  if (h > 0.0) {
    vec2 cp = d.xz / (h + 0.18) * 1.6 + vec2(uTime * 0.006, uTime * 0.0025);
    float c = fbm(cp);
    clouds = smoothstep(0.48, 0.82, c) * smoothstep(0.02, 0.3, h);
    vec3 cloudCol = uFogColor * 0.75 + uMoonColor * (0.02 + pow(mdp, 5.0) * 0.18);
    col = mix(col, cloudCol, clouds * 0.85);
  }

  // Stars: one candidate per cell of a 3D grid on the unit sphere.
  vec3 sp = d * 190.0;
  vec3 cell = floor(sp);
  float r = hash13(cell);
  if (r > 0.965) {
    vec3 jitter = vec3(hash13(cell + 17.1), hash13(cell + 41.7), hash13(cell + 73.3)) * 0.6 + 0.2;
    float dist = length(fract(sp) - jitter);
    float mag = pow((r - 0.965) / 0.035, 3.0);
    float tw = 0.75 + 0.25 * sin(uTime * (1.5 + r * 5.0) + r * 100.0);
    float star = smoothstep(0.16, 0.0, dist) * (0.25 + 3.5 * mag) * tw;
    vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.75), hash13(cell + 5.0));
    float vis = smoothstep(0.03, 0.3, h) * (1.0 - clouds) * (1.0 - smoothstep(0.96, 0.995, md));
    col += star * tint * vis * 0.6;
  }

  // Moon disc with limb darkening and subtle maria.
  float moonR = 0.022;               // ~1.3 degrees (exaggerated for drama)
  float cosR = cos(moonR);
  float disc = smoothstep(cosR - 0.00004, cosR + 0.00004, md);
  if (disc > 0.0) {
    vec3 up = abs(uMoonDir.y) > 0.99 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 mx = normalize(cross(up, uMoonDir)), my = cross(uMoonDir, mx);
    vec2 mp = vec2(dot(d, mx), dot(d, my)) / sin(moonR);
    float limb = sqrt(max(0.0, 1.0 - dot(mp, mp)));
    float maria = 0.75 + 0.25 * smoothstep(0.35, 0.7, fbm(mp * 2.2 + 3.0));
    vec3 moon = uMoonColor * 9.0 * (0.55 + 0.45 * limb) * maria;
    col = mix(col, moon, disc * (1.0 - clouds * 0.75));
  }

  gl_FragColor = vec4(col, 1.0);
}`;

export function createSky({ scene, moonDir, moonColor, fogColor, zenith }) {
  const uniforms = {
    uMoonDir: { value: moonDir.clone() },
    uMoonColor: { value: new THREE.Color(moonColor) },
    uFogColor: { value: fogColor },        // shared Color instance with scene.fog
    uZenith: { value: new THREE.Color(zenith) },
    uTime: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: vert, fragmentShader: frag,
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 24), material);
  mesh.name = 'sky';
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return {
    mesh, uniforms,
    update(camPos, t) {
      mesh.position.copy(camPos);
      uniforms.uTime.value = t;
    },
  };
}
