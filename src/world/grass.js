// Dense grass blades around the camera. One InstancedBufferGeometry: every blade has a fixed offset
// inside a (2R x 2R) tile that wraps toroidally around the camera, so blades are world-anchored and
// never pop — they recycle at the far edge where they are already faded to zero height. Height comes
// from the exact terrain heightfield (texelFetch), density from the terrain splat map.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { sharedUniforms, WIND_GLSL, TERRAIN_HEIGHT_GLSL, NO_BACKFACE_FLIP, patchMaterial } from './shaderlib.js';

export function createGrass({ scene, settings, terrain }) {
  const R = settings.grassRadius;
  const count = settings.grassBlades;
  const rng = mulberry32(settings.look.seed + 55);

  // Blade template: 4 segments, tapering to a tip (9 verts, 7 tris).
  const SEG = 4;
  const pos = [], idx = [];
  for (let i = 0; i < SEG; i++) {
    const t = i / SEG;
    const w = 0.5 * (1 - Math.pow(t, 1.4));
    pos.push(-w, t, 0, w, t, 0);
  }
  pos.push(0, 1, 0);
  for (let i = 0; i < SEG - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, d, a, d, c);
  }
  const tip = SEG * 2;
  idx.push((SEG - 1) * 2, (SEG - 1) * 2 + 1, tip);

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  geo.setIndex(idx);
  // Blades are grouped into tufts: blades share the tuft's density threshold (so patches thin out
  // tuft-by-tuft, not blade-by-blade) and lean outward from the tuft centre like a fountain.
  const offsets = new Float32Array(count * 2);
  const params = new Float32Array(count * 4);
  for (let i = 0; i < count;) {
    const cx = (rng() * 2 - 1) * R, cz = (rng() * 2 - 1) * R;
    const tuftH = 0.22 + Math.pow(rng(), 1.4) * 0.45;
    const tuftR = rng();
    const spread = 0.07 + rng() * 0.16;
    const n = Math.min(count - i, 6 + Math.floor(rng() * 9));
    for (let k = 0; k < n; k++, i++) {
      const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * spread;
      offsets[i * 2] = cx + Math.cos(a) * r;
      offsets[i * 2 + 1] = cz + Math.sin(a) * r;
      params[i * 4] = tuftH * (0.55 + rng() * 0.65);      // height
      params[i * 4 + 1] = 0.016 + rng() * 0.02;           // width
      params[i * 4 + 2] = a + (rng() - 0.5) * 0.8;         // lean direction (outward)
      params[i * 4 + 3] = tuftR;                           // tuft random (density threshold / colour)
    }
  }
  geo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 2));
  geo.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 4));
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const sides = [new THREE.Vector3(), new THREE.Vector3()];
  const uniforms = {
    uGrassSides: { value: sides },
    uCamPos: { value: new THREE.Vector3() },
    uGrassR: { value: R },
    uSplat: { value: terrain.splatTex },
    uHeightTex: { value: terrain.heightTex },
    uTerrainExtent: { value: terrain.extent },
    uTerrainCell: { value: terrain.cell },
    uTerrainN: { value: terrain.N },
  };
  const trail = terrain.trailMask;
  if (trail) Object.assign(uniforms, { uTrail: { value: trail.texture }, uTrailBox: { value: trail.box } });

  const material = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  patchMaterial(material, trail ? 'zf-grass-v2-trail' : 'zf-grass-v1', (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uWindDir = sharedUniforms.uWindDir;
    shader.uniforms.uWindStrength = sharedUniforms.uWindStrength;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */`#include <common>
attribute vec2 aOffset;
attribute vec4 aParams;
uniform vec3 uCamPos;
uniform vec3 uGrassSides[2];
uniform float uGrassR;
uniform sampler2D uSplat;
varying vec3 vGrassCol;
${trail ? '#define GRASS_TRAIL\nuniform sampler2D uTrail;\nuniform vec4 uTrailBox;' : ''}
${WIND_GLSL}
${TERRAIN_HEIGHT_GLSL}
`)
      .replace('#include <beginnormal_vertex>', /* glsl */`
vec2 gRel = mod(aOffset - uCamPos.xz + uGrassR, 2.0 * uGrassR) - uGrassR;
vec2 gW = uCamPos.xz + gRel;
float gDist = length(gRel);
// Same test for all nine vertices, before the splat, trail and height samples.
vec3 gRoot = vec3(gW, 1.0);
if (gDist >= uGrassR * 0.97 || dot(uGrassSides[0], gRoot) < 0.0 || dot(uGrassSides[1], gRoot) < 0.0) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
float gDens = texture2D(uSplat, gW / uTerrainExtent + 0.5).g;
#ifdef GRASS_TRAIL
{
  // Bare packed dirt on the trail / camp; short sparse tufts along its edges.
  vec2 tUV = (gW - uTrailBox.xy) * uTrailBox.zw;
  if (all(greaterThan(tUV, vec2(0.0))) && all(lessThan(tUV, vec2(1.0)))) {
    vec4 tm = textureLod(uTrail, tUV, 0.0);
    float sd = tm.r * 9.0 - 3.0;
    gDens *= mix(1.0, smoothstep(-0.1, 1.3, sd) * mix(0.55, 1.0, smoothstep(0.6, 2.2, sd)), tm.b);
  }
}
#endif
float gKeep = step(aParams.w, gDens);
float gFade = 1.0 - smoothstep(uGrassR * 0.55, uGrassR * 0.97, gDist);
float gH = aParams.x * gKeep * gFade * (0.6 + 0.6 * gDens);
if (gH <= 0.0) {
  // Culled / faded-out blade: it would collapse to a zero-area sliver (every vertex on one line), so it
  // never covers a pixel. Emit it outside the clip volume and skip the height, wind and light setup.
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
float gAng = aParams.z;
vec2 gFace = vec2(cos(gAng), sin(gAng));
vec2 gSide = vec2(-gFace.y, gFace.x);
float gGust = windGust(gW);
vec3 objectNormal = normalize(vec3(gFace.x * 0.35, 1.0, gFace.y * 0.35));
`)
      .replace('#include <begin_vertex>', /* glsl */`
float gT = position.y;
float gBr = fract(sin(dot(aOffset, vec2(12.9898, 78.233))) * 43758.5453);
float gBend = (0.2 + 0.45 * gBr) * gT * gT;
vec2 gWind = uWindDir * (0.18 + 0.32 * gGust) * uWindStrength * gT * gT;
vec3 transformed;
transformed.xz = gW + gSide * position.x * aParams.y * 2.0 + gFace * gBend * gH + gWind * gH;
transformed.y = terrainHeight(gW) - 0.02 + gT * gH * (1.0 - 0.25 * length(gWind));
float gr = fract(aParams.w * 7.13 + gBr * 0.35);
vec3 gBase = mix(vec3(0.05, 0.07, 0.022), vec3(0.08, 0.07, 0.03), gr);
vec3 gTip = mix(vec3(0.17, 0.23, 0.07), vec3(0.26, 0.23, 0.11), gr);
vGrassCol = mix(gBase * 0.5, gTip, smoothstep(0.0, 1.0, gT));
`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrassCol;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vGrassCol;')
      .replace('#include <normal_fragment_begin>', NO_BACKFACE_FLIP);
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.name = 'grass';

  // Project the left and right frustum planes onto XZ at the most permissive
  // terrain height. Use the final camera (after bob, recoil and FOV changes).
  const bounds = new THREE.Box3();
  for (const tile of terrain.tiles) bounds.union(tile.geometry.boundingBox);
  const frustum = new THREE.Frustum(), vp = new THREE.Matrix4();
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    // Height < 1 m, lean <= .65 m, width + root offset < .06 m.
    // Wind can add .5 m horizontally and .125 m vertically per unit.
    const reach = 1.75 + 0.63 * Math.abs(sharedUniforms.uWindStrength.value) * sharedUniforms.uWindDir.value.length();
    for (let i = 0; i < 2; i++) {
      const { normal: n, constant } = frustum.planes[i];
      const y = n.y > 0 ? bounds.max.y : bounds.min.y;
      sides[i].set(n.x, n.z, constant + n.y * y + reach);
    }
  };
  scene.add(mesh);

  return {
    mesh,
    update(camPos) { uniforms.uCamPos.value.copy(camPos); },
  };
}
