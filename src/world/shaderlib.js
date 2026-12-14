// Shared GLSL snippets + uniforms used by several world materials (wind, terrain height lookup).
import * as THREE from 'three';

// One set of uniform objects shared by every patched material, updated once per frame.
export const sharedUniforms = {
  uTime: { value: 0 },
  uWindDir: { value: new THREE.Vector2(0.8, 0.6).normalize() },
  uWindStrength: { value: 1 },
};

// Undo three's back-face normal flip for double-sided foliage: we author "volumetric" normals
// (pointing away from the plant centre), so both faces of a card should light the same way.
export const NO_BACKFACE_FLIP = /* glsl */`
#include <normal_fragment_begin>
#ifdef DOUBLE_SIDED
  normal *= faceDirection;
  nonPerturbedNormal = normal;
#endif
`;

// Cheap gust field: two travelling sine waves modulated in space. Returns ~[-1, 1].
export const WIND_GLSL = /* glsl */`
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindStrength;
float windGust(vec2 p) {
  float t = uTime;
  float a = sin(dot(p, uWindDir) * 0.11 - t * 1.3);
  float b = sin(dot(p, vec2(-uWindDir.y, uWindDir.x)) * 0.07 + t * 0.71);
  float c = sin(p.x * 0.31 + p.y * 0.27 + t * 2.3);
  return (a * 0.55 + b * 0.3 + c * 0.15);
}
`;

/** Exact terrain height lookup in GLSL — same triangulation as terrain.getHeightAt(). */
export const TERRAIN_HEIGHT_GLSL = /* glsl */`
uniform sampler2D uHeightTex;   // R32F, (N+1)x(N+1), x along width, z along height
uniform float uTerrainExtent;
uniform float uTerrainCell;
uniform float uTerrainN;
float terrainHeight(vec2 p) {
  vec2 g = (p + 0.5 * uTerrainExtent) / uTerrainCell;
  g = clamp(g, vec2(0.0), vec2(uTerrainN - 0.0001));
  vec2 c = floor(g);
  vec2 f = g - c;
  ivec2 i = ivec2(c);
  // Each cell is two triangles; only the corner of the triangle we're in is needed (h00 or h11),
  // so fetch 3 texels instead of 4. Same expressions as before -> bit-identical heights.
  bool lo = f.x + f.y <= 1.0;
  float hc = texelFetch(uHeightTex, i + (lo ? ivec2(0) : ivec2(1)), 0).r;
  float h10 = texelFetch(uHeightTex, i + ivec2(1, 0), 0).r;
  float h01 = texelFetch(uHeightTex, i + ivec2(0, 1), 0).r;
  return lo ? hc + (h10 - hc) * f.x + (h01 - hc) * f.y
            : hc + (h01 - hc) * (1.0 - f.x) + (h10 - hc) * (1.0 - f.y);
}
`;

/**
 * Vertex wind sway for instanced vegetation. Uses the `aWind` attribute (0 = rigid, 1 = tip) and
 * the instance position as phase. heightRef: object-space height at which sway reaches full scale.
 */
export function windVertexPatch(shader, { heightRef = 18, sway = 1, flutter = 1 } = {}) {
  shader.uniforms.uTime = sharedUniforms.uTime;
  shader.uniforms.uWindDir = sharedUniforms.uWindDir;
  shader.uniforms.uWindStrength = sharedUniforms.uWindStrength;
  const f = (x) => x.toFixed(4);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\nattribute float aWind;\n${WIND_GLSL}`)
    .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
{
  vec2 iPos = vec2(0.0);
  #ifdef USE_INSTANCING
    iPos = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
  #endif
  float g = windGust(iPos);
  float hgt = clamp(position.y / ${f(heightRef)}, 0.0, 1.0);
  float sw = (0.10 + 0.18 * g) * uWindStrength * ${f(sway)};
  float fl = sin(uTime * 3.1 + position.x * 1.7 + position.z * 1.3 + iPos.x) * 0.035 * uWindStrength * ${f(flutter)};
  transformed.xz += uWindDir * (sw * hgt * hgt * 1.6 + fl) * aWind;
  transformed.y += fl * 0.6 * aWind;
}`);
}

/** Tiny helper to give every patched material a stable, unique program cache key. */
export function patchMaterial(material, key, fn) {
  material.onBeforeCompile = fn;
  material.customProgramCacheKey = () => key;
  return material;
}
