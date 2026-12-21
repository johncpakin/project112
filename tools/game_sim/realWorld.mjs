import { ROOT } from './shim.mjs';
import * as THREE from 'three';
globalThis.window ??= { location: { search: '' }, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
globalThis.location ??= window.location;
globalThis.Path2D ??= class { addPath() {} };
// Loaders build Requests from site-relative paths. Give them an origin so the shim can map them to public/.
const NodeRequest = globalThis.Request;
globalThis.Request = class extends NodeRequest {
  constructor(url, o) { super(typeof url === 'string' && url.startsWith('/') ? 'http://local' + url : url, o); }
};
const fetchFile = globalThis.fetch;
globalThis.fetch = url => fetchFile(typeof url === 'string' ? url : url.url);
// Any canvas call the world makes for a texture is a no-op here. Only layout and colliders matter.
const createElement = document.createElement;
document.createElement = tag => {
  const el = createElement(tag), get = el.getContext;
  if (tag === 'canvas') el.getContext = type => {
    const base = get.call(el, type);
    return base && new Proxy(base, {
      get: (t, k) => k in t ? t[k] : k === 'measureText' ? () => ({ width: 10 })
        : k === 'getImageData' ? (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : () => {},
    });
  };
  return el;
};

/** The game's actual world (terrain, forest, all camps and bunkers) with the same collider list as the browser. */
export async function realWorld() {
  const { createWorld } = await import(`${ROOT}/src/world/index.js`);
  const renderer = {
    setPixelRatio() {}, setClearColor() {}, capabilities: { getMaxAnisotropy: () => 1, maxTextureSize: 4096 }, shadowMap: {},
    domElement: {}, getDrawingBufferSize: v => v.set(1, 1), getSize: v => v.set(1, 1), initTexture() {},
  };
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(70, 1, 0.05, 600);
  const world = await createWorld({ renderer, scene, camera });
  return { world, scene, camera };
}
