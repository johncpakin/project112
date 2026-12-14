// One-off warm-up render so world content that is hidden / off-screen at boot (camps 2 + 3 are hidden
// beyond ~128 m, camp 1 and its fire FX are frustum-culled until approached, the campfire cube shadow
// and the camp floodlight shadow only render near their camps) gets its shader programs compiled, its
// Metal pipeline states built and its textures uploaded during boot instead of as a 150–480 ms freeze
// mid-walk.
//
// It must run once the FINAL light set exists (player flashlight, weapon lights...: programs are keyed
// by the light counts), into the composer's real input buffer (programs also depend on the target's
// colour space; pipeline states on its formats). So world.update() calls it on the first game frame.
// Nothing about the look changes: visibility / culling flags are restored, and the frame's normal
// render overwrites the input buffer right after.
import * as THREE from 'three';

/**
 * @param {object} o
 * @param {THREE.WebGLRenderer} o.renderer
 * @param {THREE.Scene} o.scene
 * @param {THREE.Camera} o.camera
 * @param {THREE.WebGLRenderTarget|null} o.target   the render target the scene is normally drawn into
 * @param {THREE.Object3D[]} o.roots                groups to force visible + unculled for this render
 * @param {THREE.Light[]} o.shadowLights            lights whose shadow map should render once now
 */
export function prewarmWorld({ renderer, scene, camera, target, roots, shadowLights }) {
  const t0 = performance.now();
  const p0 = renderer.info.programs?.length ?? 0;
  const vis = roots.map((r) => r.visible);
  const culled = [];
  for (const r of roots) {
    r.visible = true;
    r.traverse((o) => { culled.push(o, o.frustumCulled); o.frustumCulled = false; });
  }
  for (const l of shadowLights) if (l?.castShadow) l.shadow.needsUpdate = true;
  const prev = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(target ?? null);
    renderer.render(scene, camera);
  } catch (e) {
    console.warn('[world/prewarm] warm-up render failed (harmless, content compiles on first sight instead):', e);
  } finally {
    renderer.setRenderTarget(prev);
    roots.forEach((r, i) => { r.visible = vis[i]; });
    for (let i = 0; i < culled.length; i += 2) culled[i].frustumCulled = culled[i + 1];
  }
  return { ms: +(performance.now() - t0).toFixed(1), programs: (renderer.info.programs?.length ?? 0) - p0 };
}
