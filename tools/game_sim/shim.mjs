// Node shims: fetch from <repo>/public, fake <img> so GLTFLoader can "decode" embedded textures.
import fs from 'fs'; import path from 'path';
export const ROOT = path.resolve(import.meta.dirname, '../..');
export const overrides = new Map(); // url path -> Buffer | null (null = 404)
globalThis.fetch = async (url) => {
  let p = (typeof url === 'string' ? url : url.url ?? String(url)).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  if (overrides.has(p)) { const b = overrides.get(p); return b ? new Response(b, { headers: { 'content-type': 'model/gltf-binary' } }) : new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }); }
  const f = path.join(ROOT, 'public', p);
  if (!fs.existsSync(f)) return new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }); // like Vite's SPA fallback
  const type = f.endsWith('.json') ? 'application/json' : 'model/gltf-binary';
  return new Response(fs.readFileSync(f), { headers: { 'content-type': type } });
};
class FakeImg { constructor() { this.l = {}; this.width = 4; this.height = 4; }
  addEventListener(t, fn) { this.l[t] = fn; } removeEventListener() {}
  set src(v) { this._s = v; setTimeout(() => this.l.load?.({}), 0); } get src() { return this._s; } }
globalThis.document = { createElementNS: () => new FakeImg(), createElement: () => new FakeImg() };
globalThis.self = globalThis;
if (!globalThis.performance) globalThis.performance = { now: () => Date.now() };
globalThis.ProgressEvent ??= class ProgressEvent { constructor(t, o = {}) { this.type = t; Object.assign(this, o); } };
// minimal DOM for src/ui/bossBar.js
class El {
  constructor(tag) { this.tag = tag; this.children = []; this.style = {}; this.textContent = ''; this.id = ''; this.offsetWidth = 1; this.parent = null;
    const set = new Set(); this.classList = { add: (...c) => c.forEach((x) => set.add(x)), remove: (...c) => c.forEach((x) => set.delete(x)),
      toggle: (c, v) => { if (v ?? !set.has(c)) set.add(c); else set.delete(c); }, contains: (c) => set.has(c), _set: set }; }
  set className(v) { this.classList._set.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classList._set.add(c)); }
  // The mounted checkpoint builds procedural textures even without a GPU.
  // Exercise texture setup in simulations. Chrome tests cover the actual pixels.
  getContext(type) {
    if (this.tag !== 'canvas' || type !== '2d') return null;
    const gradient = () => ({ addColorStop() {} });
    return {
      createLinearGradient: gradient, createRadialGradient: gradient,
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      stroke() {}, lineTo() {}, fillText() {}, strokeRect() {}, fillRect() {}, clearRect() {}, save() {}, restore() {}, translate() {}, rotate() {},
      beginPath() {}, moveTo() {}, quadraticCurveTo() {}, closePath() {}, fill() {}, arc() {}, putImageData() {},
    };
  }
  appendChild(c) { this.children.push(c); c.parent = this; return c; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; }
  addEventListener(t, fn) { if (this.tag === 'img') { this.l ??= {}; this.l[t] = fn; } } removeEventListener() {}
  set src(v) { this._s = v; setTimeout(() => this.l?.load?.({}), 0); } get src() { return this._s; }
}
const ids = new Map();
globalThis.document = {
  createElementNS: (ns, t) => new El(t), createElement: (t) => new El(t),
  getElementById: (id) => ids.get(id) ?? null,
  head: { appendChild: (e) => { if (e.id) ids.set(e.id, e); return e; } },
  body: new El('body'),
};
