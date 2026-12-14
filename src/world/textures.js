// Texture loading helpers. All paths are under /public (served at the site root).
import * as THREE from 'three';

const loader = new THREE.TextureLoader();
let maxAniso = 8;

export function setMaxAnisotropy(renderer) {
  maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
}

/**
 * @param {string} url
 * @param {{srgb?: boolean, repeat?: boolean, aniso?: number}} [opts]
 */
export function loadTexture(url, { srgb = false, repeat = true, aniso = maxAniso } = {}) {
  return new Promise((resolve) => {
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = aniso;
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      () => {
        console.warn('[world] texture failed to load:', url);
        // 1x1 neutral fallback so the scene still renders.
        const data = srgb ? new Uint8Array([90, 80, 70, 255]) : new Uint8Array([128, 128, 255, 255]);
        const t = new THREE.DataTexture(data, 1, 1);
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.needsUpdate = true;
        resolve(t);
      },
    );
  });
}

/** Loads a Poly Haven style PBR set: diff (sRGB), nor_gl, arm (AO/Rough/Metal). */
export async function loadPBRSet(base, res) {
  const [map, normal, arm] = await Promise.all([
    loadTexture(`${base}_diff_${res}.jpg`, { srgb: true }),
    loadTexture(`${base}_nor_gl_${res}.jpg`),
    loadTexture(`${base}_arm_${res}.jpg`),
  ]);
  return { map, normal, arm };
}
