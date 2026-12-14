// Small canvas-generated textures for weapon effects (no asset downloads needed).
import * as THREE from 'three';

function canvasTex(size, draw, { srgb = false, w = size, h = size } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

// deterministic PRNG so textures look the same every load
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

let cache = null;

export function getTextures() {
  if (cache) return cache;

  const softDot = canvasTex(64, (g, w) => {
    const r = w / 2;
    const gr = g.createRadialGradient(r, r, 0, r, r, r);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.65)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, w);
  });

  // lumpy soft puff (dust / blood mist / smoke)
  const puff = canvasTex(128, (g, w) => {
    const rand = rng(7);
    g.clearRect(0, 0, w, w);
    for (let i = 0; i < 26; i++) {
      const a = rand() * Math.PI * 2, d = rand() * w * 0.2;
      const x = w / 2 + Math.cos(a) * d, y = w / 2 + Math.sin(a) * d;
      const r = w * (0.14 + rand() * 0.2);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.22)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
    }
  });

  // muzzle-flash star: hot core + irregular spikes
  const flashStar = canvasTex(256, (g, w) => {
    const rand = rng(31);
    const c = w / 2;
    g.translate(c, c);
    g.globalCompositeOperation = 'lighter';
    const spikes = 7;
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * Math.PI * 2 + rand() * 0.4;
      const len = c * (0.55 + rand() * 0.45), wid = c * (0.07 + rand() * 0.07);
      g.save(); g.rotate(a);
      const gr = g.createLinearGradient(0, 0, len, 0);
      gr.addColorStop(0, 'rgba(255,255,255,0.9)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.beginPath(); g.moveTo(0, -wid); g.quadraticCurveTo(len * 0.5, -wid * 0.5, len, 0);
      g.quadraticCurveTo(len * 0.5, wid * 0.5, 0, wid); g.closePath(); g.fill();
      g.restore();
    }
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, c * 0.5);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.4, 'rgba(255,255,255,0.6)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(-c, -c, w, w);
  });

  // bullet hole decal (sRGB colour + alpha)
  const decal = canvasTex(64, (g, w) => {
    const rand = rng(99);
    const c = w / 2;
    let gr = g.createRadialGradient(c, c, 0, c, c, c);
    gr.addColorStop(0, 'rgba(20,14,10,0.95)');
    gr.addColorStop(0.5, 'rgba(40,30,22,0.55)');
    gr.addColorStop(1, 'rgba(40,30,22,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, w);
    // ragged scorch
    g.fillStyle = 'rgba(15,10,8,0.5)';
    for (let i = 0; i < 14; i++) {
      const a = rand() * Math.PI * 2, d = c * (0.15 + rand() * 0.35);
      g.beginPath(); g.arc(c + Math.cos(a) * d, c + Math.sin(a) * d, 1 + rand() * 3, 0, Math.PI * 2); g.fill();
    }
    gr = g.createRadialGradient(c, c, 0, c, c, c * 0.22);
    gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, w);
  }, { srgb: true });

  // tracer streak: bright head at u=1, fading tail, soft across
  const tracer = canvasTex(0, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const v = 1 - Math.abs((y + 0.5) / h * 2 - 1);
      for (let x = 0; x < w; x++) {
        const u = (x + 0.5) / w;
        const a = Math.pow(u, 1.6) * Math.pow(v, 1.5) * (u > 0.94 ? 1 - (u - 0.94) / 0.06 * 0.5 : 1);
        const i = (y * w + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(a * 255);
      }
    }
    g.putImageData(img, 0, 0);
  }, { w: 128, h: 16 });

  cache = { softDot, puff, flashStar, decal, tracer };
  return cache;
}
