// Heightfield terrain: seeded rolling hills, flat spawn clearing, raised rim beyond the playable
// square. Rendered as a grid of tiles (for frustum culling + cheap raycasts). getHeightAt() uses the
// exact same triangulation as the mesh, so feet/zombies sit precisely on the rendered surface.
import * as THREE from 'three';
import { createNoise2D, fbm, smoothstep, lerp } from './noise.js';
import { loadPBRSet } from './textures.js';
import { patchMaterial } from './shaderlib.js';
import { shapeTerrainHeight } from './trail.js';
import { shapeNetworkHeight, LEGACY_EXTENT } from './network.js';

const TILE_CELLS = 64;

/**
 * @param {object} o
 * @param {object} [o.layout]     trail/camp layout (trail.js) — levels the path + flattens the camp
 * @param {object} [o.network]    multi-camp network (network.js) — levels every trail, flattens every camp
 *                                (takes precedence over layout)
 * @param {object} [o.trailMask]  baked dirt mask (trail.js bakeTrailMask / network.js bakeNetworkMask)
 */
export async function createTerrain({ scene, settings, layout = null, network = null, trailMask = null }) {
  const { look } = settings;
  const extent = look.size + look.margin * 2;
  const half = extent / 2;
  // settings.terrainSegments is authored for the original 440 m terrain: scale it so the cell size
  // stays identical (same vertex spacing = same look, and — because the map only grows by whole cells
  // on each side — the grid vertices under spawn / trail 1 / camp 1 sit at the same world positions,
  // so getHeightAt returns identical values there).
  const N = Math.round(settings.terrainSegments * extent / LEGACY_EXTENT);
  const cell = extent / N;
  {
    const legacyCell = LEGACY_EXTENT / settings.terrainSegments;
    const shift = (half - LEGACY_EXTENT / 2) / legacyCell;
    if (Math.abs(cell - legacyCell) > 1e-9 || Math.abs(shift - Math.round(shift)) > 1e-6) {
      console.warn(`[world/terrain] terrain grid no longer aligned with the original (cell ${cell} vs ${legacyCell}, shift ${shift}) — heights under trail 1 will shift slightly. Use a size of 300 + k * 13.75 m.`);
    }
  }
  const noise = createNoise2D(look.seed);
  const noise2 = createNoise2D(look.seed + 101);

  // ---- height function (analytic; sampled onto the grid once) ----
  const clearR = look.clearingRadius;
  const playHalf = look.size / 2;
  const rawHeight = (x, z) => {
    let h = fbm(noise, x * 0.0075, z * 0.0075, 4) * 9.0;      // big rolling hills
    h += fbm(noise2, x * 0.028, z * 0.028, 3) * 1.5;            // medium undulation
    h += noise(x * 0.11 + 31.7, z * 0.11 - 12.3) * 0.22;        // small bumps
    return h;
  };
  const clearLevel = rawHeight(0, 0) * 0.6;
  const baseHeightFn = (x, z) => {
    const r = Math.hypot(x, z);
    let h = rawHeight(x, z);
    // Flat-ish clearing with a soft shoulder.
    const c = smoothstep(clearR * 0.75, clearR * 1.9, r);
    const flat = clearLevel + noise(x * 0.07, z * 0.07) * 0.18;
    h = lerp(flat, h, c);
    // Raised rim outside the playable square so the world feels enclosed.
    const edge = Math.max(Math.abs(x), Math.abs(z));
    h += smoothstep(playHalf - 10, playHalf + look.margin, edge) * 14.0;
    return h;
  };
  // Trail levelling + camp clearing (the grid below is sampled from this, so getHeightAt stays exact).
  const heightFn = network ? shapeNetworkHeight(network, baseHeightFn) : layout ? shapeTerrainHeight(layout, baseHeightFn) : baseHeightFn;

  const V = N + 1;
  const heights = new Float32Array(V * V);
  for (let j = 0; j < V; j++) {
    const z = -half + j * cell;
    for (let i = 0; i < V; i++) heights[j * V + i] = heightFn(-half + i * cell, z);
  }

  // Exact surface height: triangle split matches the index buffer below
  // (tri A: (i,j),(i,j+1),(i+1,j)   tri B: (i,j+1),(i+1,j+1),(i+1,j)).
  function getHeightAt(x, z) {
    let gx = (x + half) / cell;
    let gz = (z + half) / cell;
    gx = Math.min(Math.max(gx, 0), N - 1e-4);
    gz = Math.min(Math.max(gz, 0), N - 1e-4);
    const i = Math.floor(gx), j = Math.floor(gz);
    const fx = gx - i, fz = gz - j;
    const k = j * V + i;
    const h00 = heights[k], h10 = heights[k + 1], h01 = heights[k + V], h11 = heights[k + V + 1];
    if (fx + fz <= 1) return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
    return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  }

  // Smooth per-vertex normals from the global grid (seamless across tiles).
  const normals = new Float32Array(V * V * 3);
  for (let j = 0; j < V; j++) {
    for (let i = 0; i < V; i++) {
      const hl = heights[j * V + Math.max(i - 1, 0)];
      const hr = heights[j * V + Math.min(i + 1, N)];
      const hd = heights[Math.max(j - 1, 0) * V + i];
      const hu = heights[Math.min(j + 1, N) * V + i];
      const nx = (hl - hr), nz = (hd - hu), ny = 2 * cell;
      const l = Math.hypot(nx, ny, nz);
      const o = (j * V + i) * 3;
      normals[o] = nx / l; normals[o + 1] = ny / l; normals[o + 2] = nz / l;
    }
  }

  // ---- splat / macro map (RGBA8 over the whole terrain) ----
  // R: moss-layer weight, G: grass density, B: anti-tiling selector, A: macro brightness.
  // 256 texels over the original 440 m terrain; scaled with the extent so texel size + centres stay put.
  const S = Math.round(256 * extent / LEGACY_EXTENT);
  const splatData = new Uint8Array(S * S * 4);
  const grassDensity = (x, z) => {
    const r = Math.hypot(x, z);
    const n = fbm(noise2, x * 0.045 + 50, z * 0.045 - 20, 3);
    let g = smoothstep(-0.15, 0.45, n) * 0.55;                 // patchy forest-floor grass
    g = Math.max(g, 1 - smoothstep(clearR * 0.8, clearR * 1.6, r)); // lush clearing
    return g;
  };
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const x = -half + (i + 0.5) / S * extent;
      const z = -half + (j + 0.5) / S * extent;
      const moss = smoothstep(-0.25, 0.35, fbm(noise, x * 0.02 + 200, z * 0.02 + 77, 3));
      const r = Math.hypot(x, z);
      const clearingMoss = 1 - smoothstep(clearR * 0.6, clearR * 1.4, r);
      const g = grassDensity(x, z);
      const tile = smoothstep(-0.2, 0.2, noise2(x * 0.05 - 300, z * 0.05 + 300)) ;
      const bright = 0.5 + 0.5 * fbm(noise2, x * 0.012, z * 0.012, 2);
      const o = (j * S + i) * 4;
      splatData[o] = Math.round(Math.max(moss * 0.85, clearingMoss * 0.9) * 255);
      splatData[o + 1] = Math.round(g * 255);
      splatData[o + 2] = Math.round(tile * 255);
      splatData[o + 3] = Math.round(bright * 255);
    }
  }
  const splatTex = new THREE.DataTexture(splatData, S, S, THREE.RGBAFormat);
  splatTex.magFilter = THREE.LinearFilter;
  splatTex.minFilter = THREE.LinearFilter;
  splatTex.wrapS = splatTex.wrapT = THREE.ClampToEdgeWrapping;
  splatTex.needsUpdate = true;

  // Float height texture for GPU-side exact height lookups (grass).
  const heightTex = new THREE.DataTexture(heights, V, V, THREE.RedFormat, THREE.FloatType);
  heightTex.magFilter = heightTex.minFilter = THREE.NearestFilter;
  heightTex.generateMipmaps = false;
  heightTex.needsUpdate = true;

  // ---- material ----
  const [A, B, Dt] = await Promise.all([
    loadPBRSet('/textures/ground/forest_leaves_04', '2k'),
    loadPBRSet('/textures/ground/forrest_ground_01', '1k'),
    trailMask ? loadPBRSet('/textures/ground/dirt', '1k') : null,
  ]);
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, color: 0xffffff });
  const groundUniforms = {
    tgMapA: { value: A.map }, tgNorA: { value: A.normal }, tgArmA: { value: A.arm },
    tgMapB: { value: B.map }, tgNorB: { value: B.normal }, tgArmB: { value: B.arm },
    tgSplat: { value: splatTex },
    tgExtent: { value: extent },
  };
  if (trailMask) {
    Object.assign(groundUniforms, {
      tgMapD: { value: Dt.map }, tgNorD: { value: Dt.normal }, tgArmD: { value: Dt.arm },
      tgTrail: { value: trailMask.texture }, tgTrailBox: { value: trailMask.box },
    });
  }
  // Packed-dirt trail + trampled camp earth, blended in by the baked distance mask with noisy edges,
  // a darker/wetter worn groove down the middle, leaf litter breaking through, and a slightly lighter,
  // smoother surface than the forest floor so moonlight and the flashlight pick it out.
  const TRAIL_PARS = trailMask ? /* glsl */`
#define TG_TRAIL
uniform sampler2D tgMapD, tgNorD, tgArmD, tgTrail;
uniform vec4 tgTrailBox;
float tgHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float tgVNoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(tgHash(i), tgHash(i + vec2(1, 0)), u.x), mix(tgHash(i + vec2(0, 1)), tgHash(i + vec2(1, 1)), u.x), u.y); }
` : '';
  const TRAIL_BLEND = trailMask ? /* glsl */`
vec3 nD = vec3(0.0, 0.0, 1.0);
float trDirt = 0.0;
{
  vec2 trUV = (vTgXZ - tgTrailBox.xy) * tgTrailBox.zw;
  vec2 uvD = tgRot(tgUV / 2.6, 0.35);
  vec2 dDx = dFdx(uvD), dDy = dFdy(uvD);
  if (all(greaterThan(trUV, vec2(0.0))) && all(lessThan(trUV, vec2(1.0)))) {
    vec4 tm = texture2D(tgTrail, trUV);
    float sd = tm.r * 9.0 - 3.0;
    float en = tgVNoise(vTgXZ * 1.3) * 0.6 + tgVNoise(vTgXZ * 4.1 + 17.0) * 0.3 + tgVNoise(vTgXZ * 11.0 - 5.0) * 0.1;
    trDirt = (1.0 - smoothstep(-0.55, 0.25, sd + (en - 0.5) * 1.1)) * tm.b;
    if (trDirt > 0.002) {
      vec3 cD = textureGrad(tgMapD, uvD, dDx, dDy).rgb;
      vec3 aD = textureGrad(tgArmD, uvD, dDx, dDy).rgb;
      nD = textureGrad(tgNorD, uvD, dDx, dDy).xyz * 2.0 - 1.0;
      nD.xy = tgRot(nD.xy, -0.35);
      // Worn groove down the middle: darker, damp, smoother.
      float cdist = tm.g * 4.0;
      float groove = (1.0 - smoothstep(0.1, 0.75, cdist + (en - 0.5) * 0.5)) * smoothstep(0.98, 0.9, tm.g);
      // Leaf litter breaking through in patches (mostly toward the edges).
      float litter = smoothstep(0.58, 0.8, tgVNoise(vTgXZ * 0.8 + 31.0) * 0.7 + tgVNoise(vTgXZ * 3.3) * 0.3 + smoothstep(-1.2, 0.2, sd) * 0.25);
      cD *= vec3(1.1, 1.0, 0.88) * 1.08;
      cD = mix(cD, cD * vec3(0.5, 0.47, 0.45), groove * 0.75);
      float w = trDirt * (1.0 - litter * 0.65);
      tgCol = mix(tgCol, cD, w);
      tgArm.r = mix(tgArm.r, max(aD.r, 0.82), w);
      tgArm.g = mix(tgArm.g, aD.g * mix(0.78, 0.5, groove), w);
      trDirt = w;
    }
  }
}
` : '';
  // Ground texture taps. Layer A blends two rotations of the leaf-litter set by tgSel; layer B (forest
  // ground) is mixed in by tgW. Taps whose blend weight is exactly 0 are skipped (branches), sampling
  // with textureGrad and derivatives taken OUTSIDE the branches so mip/aniso selection is unchanged.
  // Layer B: tgW = smoothstep(0.42, 0.58, tgS.r + (aB.r - aA.r) * 0.35) and aB.r <= 1, so when
  // tgS.r + (1 - aA.r) * 0.35 <= 0.42 the weight is exactly 0 whatever B holds (tiny margin kept).
  const TAPS_GATED = /* glsl */`
vec2 tgA1x = dFdx(uvA1), tgA1y = dFdy(uvA1);
vec2 tgA2x = dFdx(uvA2), tgA2y = dFdy(uvA2);
vec2 tgBx = dFdx(uvB), tgBy = dFdy(uvB);
vec3 cA1 = vec3(0.0), aA1 = vec3(0.0), nA1 = vec3(0.0);
vec3 cA2 = vec3(0.0), aA2 = vec3(0.0), nA2 = vec3(0.0);
if (tgSel < 1.0) {
  cA1 = textureGrad(tgMapA, uvA1, tgA1x, tgA1y).rgb;
  aA1 = textureGrad(tgArmA, uvA1, tgA1x, tgA1y).rgb;
  nA1 = textureGrad(tgNorA, uvA1, tgA1x, tgA1y).xyz * 2.0 - 1.0;
}
if (tgSel > 0.0) {
  cA2 = textureGrad(tgMapA, uvA2, tgA2x, tgA2y).rgb;
  aA2 = textureGrad(tgArmA, uvA2, tgA2x, tgA2y).rgb;
  nA2 = textureGrad(tgNorA, uvA2, tgA2x, tgA2y).xyz * 2.0 - 1.0;
  nA2.xy = tgRot(nA2.xy, -1.9);
}
vec3 cA = mix(cA1, cA2, tgSel);
vec3 aA = mix(aA1, aA2, tgSel);
vec3 nA = mix(nA1, nA2, tgSel);
vec3 cB = vec3(0.0), aB = vec3(0.0), nB = vec3(0.0);
if (tgS.r + (1.0 - aA.r) * 0.35 > 0.419) {
  cB = textureGrad(tgMapB, uvB, tgBx, tgBy).rgb;
  aB = textureGrad(tgArmB, uvB, tgBx, tgBy).rgb;
  nB = textureGrad(tgNorB, uvB, tgBx, tgBy).xyz * 2.0 - 1.0;
  nB.xy = tgRot(nB.xy, -0.6);
}
`;
  patchMaterial(material, trailMask ? 'zf-ground-v2-trail' : 'zf-ground-v1', (shader) => {
    Object.assign(shader.uniforms, groundUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTgXZ;\nvarying vec3 vTgN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTgXZ = position.xz;\nvTgN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
uniform sampler2D tgMapA, tgNorA, tgArmA, tgMapB, tgNorB, tgArmB, tgSplat;
uniform float tgExtent;
varying vec2 vTgXZ;
varying vec3 vTgN;
vec2 tgRot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
${TRAIL_PARS}`)
      .replace('#include <map_fragment>', /* glsl */`
vec4 tgS = texture2D(tgSplat, vTgXZ / tgExtent + 0.5);
vec2 tgUV = vec2(vTgXZ.x, -vTgXZ.y);
vec2 uvA1 = tgUV / 4.5;
vec2 uvA2 = tgRot(tgUV / 7.3, 1.9) + vec2(0.37, 0.71);
vec2 uvB = tgRot(tgUV / 3.6, 0.6);
float tgSel = smoothstep(0.3, 0.7, tgS.b);
${TAPS_GATED}
// Height-ish blend using AO as a cavity proxy so the layers interlock instead of cross-fading.
float tgW = smoothstep(0.42, 0.58, tgS.r + (aB.r - aA.r) * 0.35);
vec3 tgCol = mix(cA, cB, tgW);
vec3 tgArm = mix(aA, aB, tgW);
tgCol *= mix(0.72, 1.12, tgS.a);
${TRAIL_BLEND}
diffuseColor.rgb *= tgCol * mix(0.7, 1.0, tgArm.r) * 0.8;
`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * clamp(tgArm.g * 1.05, 0.35, 1.0);')
      .replace('#include <normal_fragment_maps>', /* glsl */`
{
  vec3 tgNTS = mix(nA, nB, tgW);
  #ifdef TG_TRAIL
  tgNTS = mix(tgNTS, nD, trDirt);
  #endif
  tgNTS.xy *= 1.15;
  vec3 tgNw = normalize(vTgN);
  vec3 tgT = normalize(vec3(1.0, 0.0, 0.0) - tgNw * tgNw.x);
  vec3 tgB = cross(tgNw, tgT);
  vec3 tgPN = normalize(tgT * tgNTS.x + tgB * tgNTS.y + tgNw * tgNTS.z);
  normal = normalize((viewMatrix * vec4(tgPN, 0.0)).xyz);
}
`)
      .replace('#include <aomap_fragment>', /* glsl */`
reflectedLight.indirectDiffuse *= tgArm.r;
reflectedLight.indirectSpecular *= tgArm.r;
`);
  });

  // ---- tiled mesh ----
  const group = new THREE.Group();
  group.name = 'terrain';
  const tiles = [];
  const tilesPerSide = Math.ceil(N / TILE_CELLS);
  for (let tj = 0; tj < tilesPerSide; tj++) {
    for (let ti = 0; ti < tilesPerSide; ti++) {
      const i0 = ti * TILE_CELLS, j0 = tj * TILE_CELLS;
      const i1 = Math.min(i0 + TILE_CELLS, N), j1 = Math.min(j0 + TILE_CELLS, N);
      const w = i1 - i0 + 1, d = j1 - j0 + 1;
      const pos = new Float32Array(w * d * 3);
      const nor = new Float32Array(w * d * 3);
      const uv = new Float32Array(w * d * 2);
      for (let j = 0; j < d; j++) {
        for (let i = 0; i < w; i++) {
          const gi = i0 + i, gj = j0 + j;
          const o = j * w + i, go = gj * V + gi;
          pos[o * 3] = -half + gi * cell;
          pos[o * 3 + 1] = heights[go];
          pos[o * 3 + 2] = -half + gj * cell;
          nor[o * 3] = normals[go * 3]; nor[o * 3 + 1] = normals[go * 3 + 1]; nor[o * 3 + 2] = normals[go * 3 + 2];
          uv[o * 2] = gi / N; uv[o * 2 + 1] = gj / N;
        }
      }
      const idx = [];
      for (let j = 0; j < d - 1; j++) {
        for (let i = 0; i < w - 1; i++) {
          const a = j * w + i, b = (j + 1) * w + i, c = j * w + i + 1, e = (j + 1) * w + i + 1;
          idx.push(a, b, c, b, e, c);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.matrixAutoUpdate = false;
      mesh.name = `terrain_${ti}_${tj}`;
      group.add(mesh);
      tiles.push(mesh);
    }
  }
  scene.add(group);

  const tileInfo = tiles.map((m) => ({ mesh: m, c: m.geometry.boundingSphere.center, r: m.geometry.boundingSphere.radius }));
  return {
    extent, half, cell, N, heights, getHeightAt, heightFn, clearLevel,
    grassDensity, splatTex, heightTex, tiles, group, material, trailMask,
    /** Hide tiles that are entirely beyond the fog. Raycasts still hit hidden tiles. */
    update(camPos, maxDist) {
      for (const t of tileInfo) {
        t.mesh.visible = Math.hypot(t.c.x - camPos.x, t.c.z - camPos.z) - t.r < maxDist;
      }
    },
  };
}
