// GPU warm-up helpers: upload textures, compile shader programs and create the GPU pipeline state of
// objects that first appear later in play (weapons, zombie characters, effects) while the "Click to play"
// overlay is still up, so their first appearance doesn't freeze the game (ANGLE/Metal compiles pipelines at
// the first draw: 150-500 ms stalls otherwise).
//
// Notes (three r187):
//  - renderer.compile()/compileAsync() pick program defines from the CURRENT render target: with no target
//    bound the program gets the screen's output colour space, but the game renders the scene into the
//    composer's (half-float) target, so those programs never get used and the real one compiles at the first
//    draw. compileAsync() below binds a render target for the compile.
//  - compile() neither uploads textures/geometry nor creates the Metal pipeline: only a real draw does.
//    drawHidden() makes an object part of the next real frame(s) where every vertex is clipped (behind the
//    eye / far below it), so nothing shows but programs, textures, buffers and pipelines are all created
//    with the exact lights / fog / shadow / render-target state of a real frame.
import * as THREE from 'three';

let rt = null;
/** renderer.compileAsync with a render target bound (matches the composer pass the game renders with). */
export function compileAsync(renderer, object, camera, scene) {
  if (!renderer?.compileAsync) return Promise.resolve();
  rt ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true });
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  try { return renderer.compileAsync(object, camera, scene).catch(() => {}); }
  catch (e) { console.warn('[warm] compile failed', e); return Promise.resolve(); }
  finally { renderer.setRenderTarget(prev); }
}

/** Every material under root (Set). */
export function materialsOf(root, out = new Set()) {
  root.traverse((o) => {
    const m = o.material;
    if (!m) return;
    if (Array.isArray(m)) for (const x of m) out.add(x); else out.add(m);
  });
  return out;
}

/** Every texture referenced by the materials (own properties + ShaderMaterial uniforms). */
export function texturesOf(materials, out = new Set()) {
  for (const m of materials) {
    for (const k of Object.keys(m)) { const v = m[k]; if (v && v.isTexture) out.add(v); }
    // getters (e.g. map on some materials are plain fields, but be safe for the common ones)
    for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap']) if (m[k]?.isTexture) out.add(m[k]);
    if (m.uniforms) for (const k of Object.keys(m.uniforms)) { const v = m.uniforms[k]?.value; if (v && v.isTexture) out.add(v); }
  }
  return out;
}

/** Synchronous texture upload of everything under root (skips render-target textures / not-yet-loaded images). */
export function uploadTextures(renderer, root) {
  if (!renderer?.initTexture) return 0;
  let n = 0;
  for (const t of texturesOf(materialsOf(root))) {
    if (t.isRenderTargetTexture || t.version === 0) continue;
    const img = t.image;
    if (!img || (img.complete === false)) continue;
    try { renderer.initTexture(t); n++; } catch (e) { console.warn('[warm] texture upload failed', e); }
  }
  return n;
}

/** Resolves on the next animation frame. */
export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

/**
 * Resolves once `root` has actually been drawn by a real render (not just after N animation frames: the game
 * loop may not have started yet, and the frame pacer skips refreshes). Watches the first mesh / sprite /
 * points under root (all of root is drawn in the same render). Gives up after `maxFrames`.
 */
export async function drawnOnce(root, maxFrames = 180) {
  let probe = null;
  root.traverse((o) => { if (!probe && (o.isMesh || o.isSprite || o.isPoints)) probe = o; });
  if (!probe) return false;
  let drawn = false;
  const own = Object.prototype.hasOwnProperty.call(probe, 'onBeforeRender');
  const prev = probe.onBeforeRender;
  probe.onBeforeRender = function (...a) { drawn = true; return prev.apply(this, a); };
  try {
    for (let i = 0; i < maxFrames && !drawn; i++) await nextFrame();
  } finally {
    if (own) probe.onBeforeRender = prev; else delete probe.onBeforeRender;
  }
  return drawn;
}

/**
 * Make `root` render in the next real frames without showing: every object under it is forced visible and
 * frustumCulled = false (so it is drawn wherever it is); the caller places root where all vertices clip.
 * Returns restore() that puts visible / frustumCulled back.
 */
export function forceDraw(root, { includeInvisible = true } = {}) {
  const saved = [];
  root.traverse((o) => {
    saved.push([o, o.visible, o.frustumCulled]);
    if (includeInvisible) o.visible = true;
    if (o.isMesh || o.isPoints || o.isSprite || o.isLine) o.frustumCulled = false;
  });
  return () => { for (const [o, v, f] of saved) { o.visible = v; o.frustumCulled = f; } };
}

/**
 * Warm objects where they stand (e.g. camp props off-screen at boot): forced visible + unculled for one real
 * draw (clipped away if out of view), textures uploaded and programs compiled first. Restores everything.
 */
export async function warmInPlace(renderer, roots, camera, scene) {
  roots = roots.filter(Boolean);
  if (!roots.length || !renderer?.compileAsync) return;
  const restores = roots.map((r) => forceDraw(r));
  try {
    for (const r of roots) uploadTextures(renderer, r);
    await Promise.all(roots.map((r) => compileAsync(renderer, r, camera, scene)));
    await drawnOnce(roots[0]);
  } finally {
    for (const undo of restores) undo();
  }
}
