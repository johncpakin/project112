// Shared view-model helpers: the "always in front, own FOV, own near plane" material patch,
// the apparent-position helper, and ADS alignment maths.
import * as THREE from 'three';

/** Shared uniforms for every view-model material. uVmFovScale = tan(camFov/2) / tan(vmFov/2). */
export const vmUniforms = {
  uVmFovScale: { value: 1 },
  uVmFill: { value: new THREE.Color(0, 0, 0) }, // flat fill light on the view-model only (lit materials)
};

/**
 * Patch a material so it renders as a view-model inside the main scene:
 *  - clip-space xy scaled by uVmFovScale (fixed view-model FOV),
 *  - depth remapped with its own near/far into the front `slice` of NDC depth, so it is never
 *    clipped by camera.near and never intersects world geometry (trees, terrain).
 * Depth stays of the form A + B/w so it interpolates correctly across triangles.
 */
export function patchViewModelMaterial(mat, { near, far, depthSlice }, softKey = false) {
  if (mat.userData.vmPatched) return mat;
  mat.userData.vmPatched = true;
  const A = (far + near) / (far - near);
  const B = (2 * far * near) / (far - near);
  const f = (x) => x.toFixed(8);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    shader.uniforms.uVmFovScale = vmUniforms.uVmFovScale;
    shader.uniforms.uVmFill = vmUniforms.uVmFill;
    if (shader.fragmentShader.includes('#include <emissivemap_fragment>')) {
      shader.fragmentShader = 'uniform vec3 uVmFill;\n' + shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * uVmFill;',
      );
    }
    // A broad, cool bounce on the gloves and prop. Keeps dark edges legible
    // against the trees without another scene light, shadow map or draw call.
    if (softKey && mat.isMeshStandardMaterial) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
        float vmLight = max(dot(normal, vec3(-0.65, 0.70, 0.29)), 0.0);
        float vmEdge = 1.0 - abs(dot(normal, normalize(vViewPosition)));
        outgoingLight += diffuseColor.rgb * (0.055 + 0.13 * vmLight)
          + vec3(0.009,0.013,0.019) * vmLight * (0.32 + vmEdge * vmEdge);
        #include <opaque_fragment>
      `);
    }
    shader.vertexShader = 'uniform float uVmFovScale;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      gl_Position.xy *= uVmFovScale;
      {
        float vmW = max(gl_Position.w, 1e-6);
        float vmNdc = ${f(A)} - ${f(B)} / vmW;
        gl_Position.z = (-1.0 + ${f(depthSlice)} * (vmNdc + 1.0)) * vmW;
      }`,
    );
  };
  const key = `vm:${near}:${far}:${depthSlice}:${softKey}`;
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => (prevKey ? prevKey() : '') + key;
  mat.fog = false;
  mat.needsUpdate = true;
  return mat;
}

/** Apply view-model render settings to every mesh under root. */
export function prepareViewModel(root, vmSettings, softKey = false) {
  root.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    o.castShadow = false;
    o.receiveShadow = !!vmSettings.receiveShadow;
    o.frustumCulled = false;
    o.renderOrder = 10;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) patchViewModelMaterial(m, vmSettings, softKey);
  });
}

const _v = new THREE.Vector3();
/**
 * World position where a view-model point APPEARS (accounts for the view-model FOV scale), so
 * world-space effects (tracers, casings, lights) line up with what is drawn.
 */
export function apparentWorldPosition(camera, worldPos, target) {
  _v.copy(worldPos).applyMatrix4(camera.matrixWorldInverse);
  const s = vmUniforms.uVmFovScale.value;
  _v.x *= s; _v.y *= s;
  return target.copy(_v).applyMatrix4(camera.matrixWorld);
}

const _q = new THREE.Quaternion();
const _up = new THREE.Vector3();
const AXIS = new THREE.Vector3(0, 0, -1);
/**
 * ADS alignment, in the procedural root's space (= camera space when the root is identity).
 * rear/front: sight points; up: the gun's up direction. Returns { q, t } such that applying
 * (q, t) puts the rear sight at (0, 0, -dist), the sight line along -Z and the gun upright
 * (`level` = fraction of the roll removed).
 */
export function solveAds(rear, front, up, dist, level = 1) {
  const dir = _v.copy(front).sub(rear).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(dir, AXIS);
  // level the roll: rotate about the view axis so the gun's up projects onto +Y
  _up.copy(up).applyQuaternion(q);
  const roll = Math.atan2(_up.x, _up.y) * level; // level < 1 keeps some of the hip cant
  _q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll);
  q.premultiply(_q);
  const t = new THREE.Vector3(0, 0, -dist).sub(rear.clone().applyQuaternion(q));
  return { q, t };
}
