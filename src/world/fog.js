// Exponential fog + analytic height fog (thicker near the ground, pooling in hollows).
// The height term is patched into three's global fog ShaderChunks, so EVERY fogged material —
// including zombies/weapons built by other modules — gets identical fog. Constants are baked at
// install time (must run before the first render). FogExp2 density stays live (scene.fog.density).
import * as THREE from 'three';

let installed = false;

export function installHeightFog({ density, falloff, base }) {
  if (installed) return;
  installed = true;
  const f = (x) => x.toFixed(5);
  THREE.ShaderChunk.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
#endif
`;
  THREE.ShaderChunk.fog_vertex = /* glsl */`
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // world position from view space (works for every material, incl. sprites/points)
  vFogWorldPos = transpose(mat3(viewMatrix)) * (mvPosition.xyz - viewMatrix[3].xyz);
#endif
`;
  THREE.ShaderChunk.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif
`;
  THREE.ShaderChunk.fog_fragment = /* glsl */`
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogOD = fogDensity * fogDensity * vFogDepth * vFogDepth;
  #else
    float fogOD = -log(max(1.0 - smoothstep(fogNear, fogFar, vFogDepth), 1e-4));
  #endif
  {
    // Integral of  a * exp(-k * (y - base))  along the camera -> fragment ray.
    vec3 fRay = vFogWorldPos - cameraPosition;
    float fLen = length(fRay);
    float fk = ${f(falloff)};
    float fA = ${f(density)} * exp(-fk * (cameraPosition.y - (${f(base)})));
    float fDy = fk * fRay.y;
    float fInt = abs(fDy) > 1e-3 ? (1.0 - exp(-fDy)) / fDy : 1.0 - 0.5 * fDy;
    fogOD += fA * fLen * max(fInt, 0.0);
  }
  float fogFactor = 1.0 - exp(-fogOD);
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;
}

export function createFog({ scene, settings }) {
  const { look } = settings;
  installHeightFog(look.heightFog);
  const fog = new THREE.FogExp2(look.fogColor, look.fogDensity);
  scene.fog = fog;
  const playHalf = look.size / 2;
  return {
    fog,
    baseDensity: look.fogDensity,
    edgeDensity: look.fogDensityEdge,
    update(camPos) {
      // Thicken towards the playable boundary so the world edge dissolves into murk.
      const toEdge = playHalf - Math.max(Math.abs(camPos.x), Math.abs(camPos.z));
      const k = THREE.MathUtils.smoothstep(30 - toEdge, 0, 30);
      fog.density = this.baseDensity + (this.edgeDensity - this.baseDensity) * k;
    },
  };
}
