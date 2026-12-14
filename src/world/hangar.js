import * as T from 'three';
import { mat, pbr, StaticBatch } from './campKit.js';
import { mulberry32 } from './noise.js';

// A single distressed decal shared by both long walls. Each stroke has a
// shadow, a chalk keyline and an uneven spray of paint below it.
function paint() {
  const canvas = document.createElement('canvas');
  canvas.width = 1536; canvas.height = 224;
  const g = canvas.getContext('2d'), rng = mulberry32(112);
  g.lineJoin = g.lineCap = 'round';
  const marks = [
    'M135 52L55 68L42 166L124 151M54 112L115 105',
    'M288 76Q275 38 208 72 Q167 101 181 143 Q191 176 264 139',
    'M357 50L324 159M443 55L418 157M340 112L434 95',
    'M554 51 C473 64 450 180 549 154 C665 111 627 25 554 51',
    'M718 142L753 96L779 141L828 76 M723 62L762 83L787 49L804 81L842 41',
    'M1001 51L1079 140L1117 54M1050 119L1062 69',
    'M1168 42L1141 149M1211 37L1184 159M1261 44L1229 150',
    'M1309 71L1422 53L1331 132L1463 119L1515 142',
  ];
  for (let i = 0; i < marks.length; i++) {
    const path = new Path2D(marks[i]), color = ['#f79d45','#f07550','#36bfb2','#7ee4c4','#ffcb39','#cb5688','#eea5ac','#6ccfd3'][i];
    for (const [width, ink] of [[77,'#ece1cf'],[67,'#190f1f'],[45,color],[13,'#ffffff53']]) {
      g.lineWidth = width; g.strokeStyle = ink; g.stroke(path);
    }
    g.fillStyle = color;
    for (let k = 0; k < 10; k++) {
      const x = 58 + 194 * i + rng() * 75;
      g.fillRect(x, 141 + rng() * 20, 1 + rng() * 4, rng() * 68);
    }
  }
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 11000; i++) g.fillRect(rng()*1536,rng()*224,1+rng()*4,1+rng()*3);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 1 });
}

export function buildHangar(group, tex) {
  const batch = new StaticBatch('Motor pool');
  const unit = new T.BoxGeometry(), rng = mulberry32(318);
  const dark = pbr(tex.greenMetal, { color: 0x433d37, side: T.DoubleSide });
  const rust = pbr(tex.rustyPaint, { color: 0xb29577, side: T.DoubleSide });
  const zinc = pbr(tex.concrete, { color: 0xadbcc0, side: T.DoubleSide });
  const concrete = pbr(tex.concrete, { color: 0x837565 });
  const amber = new T.MeshBasicMaterial({ color: new T.Color(3.8, 1.3, 0.26) });
  const decal = paint();
  // Old bay number stencilled on the curved gable.
  const c = document.createElement('canvas');
  c.width = 512; c.height = 240;
  const g = c.getContext('2d');
  g.font = '900 204px Helvetica, sans-serif';
  g.fillStyle = '#e2d3a2'; g.fillText('02', 143, 196);
  g.fillRect(8, 104, 104, 19); g.fillRect(400, 104, 104, 19);
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 2700; i++) g.fillRect((i * 139) % 512, (i * i * 7 + i * 11) % 239, 3, 2);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  const stencil = new T.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0x333230, alphaTest: 0.4 });
  zinc.emissive.setHex(0x14181d);
  decal.emissiveMap = decal.map;
  decal.emissive.setHex(0x34363a);
  const box = (m, x, y, z, w, h, d, roll = 0, pitch = 0) =>
    batch.add(unit, mat(x, y, z, 0, pitch, roll, w, h, d), m, { uvScale: 2.5 });

  // Corrugations are in the silhouette and catch the flashlight at grazing angles.
  const radius = 5, spring = 2.45;
  function sheet(x, width, a, b, corrugated, material) {
    const geo = new T.PlaneGeometry(1, 1, corrugated ? 20 : 1, 9);
    const { position: p, uv } = geo.attributes;
    for (let i = 0; i < p.count; i++) {
      const u = uv.getX(i), v = uv.getY(i), theta = a + (b - a) * v;
      const r = corrugated ? radius + (i % 21 % 2) * 0.036 : radius + 0.085;
      p.setXYZ(i, x + width * u, spring + r * Math.sin(theta), r * Math.cos(theta));
      uv.setXY(i, u * width / 2.8, v * 1.6);
    }
    geo.computeVertexNormals();
    batch.add(geo, mat(0, 0, 0), material, { uvScale: 0 });
    geo.dispose();
  }
  for (let i = 0; i < 12; i++) {
    const x = -9 + i * 1.5;
    for (let j = 0; j < 4; j++) {
      if ((i === 8 && j === 1) || (i === 2 && j === 3)) continue;
      sheet(x, 1.5, j * Math.PI / 4, (j + 1) * Math.PI / 4, true, rng() < 0.15 ? rust : zinc);
    }
  }
  for (let i = -9; i <= 9; i += 3) {
    sheet(i - 0.066, 0.132, 0, Math.PI, false, dark);
    box(dark, i, spring - 0.07, 0, 0.16, 0.14, 10.2);
  }
  for (const s of [-1, 1]) {
    box(concrete, 0, 0.45, s * 5, 18, 1.35, 0.24);
    box(dark, 0, 1.15, s * 5, 18, 0.09, 0.31);
    box(dark, 0, 2.36, s * 5, 18, 0.16, 0.31);
    batch.add(new T.PlaneGeometry(7.3, 1.06), mat(-s * 2.3, 0.59, s * 5.13, s === 1 ? 0 : Math.PI), decal, { uvScale: 0 });
    for (let i = -9; i <= 9; i++) {
      if (i % 3 && rng() < 0.22) continue;
      box(rust, i, 1.73, s * 5, i % 3 ? 0.055 : 0.18, 1.34, 0.16, i % 3 ? (rng() - 0.5) * 0.13 : 0);
    }
    for (const x of [-7.4, 5.8, 6.9]) box(dark, x, 1.73, s * 5.13, 1.9, 0.16, 0.08, rng() - 0.5);
    // Weathered end panels and a closed sliding bay.
    const cap = new T.CircleGeometry(5, 32, 0, Math.PI);
    batch.add(cap, mat(s * 9, spring, 0, Math.PI / 2), zinc, { uvScale: 2.4 });
    box(zinc, s * 9, 1.1, 0, 0.16, 2.75, 10);
    for (let k = -4; k <= 4; k++) box(dark, s * 9.11, 2.45, k, 0.09, 4.9, 0.035);
    batch.add(new T.PlaneGeometry(5.8, 2.72), mat(s * 9.17, 5.68, 0, s * Math.PI / 2), stencil, { uvScale: 0 });
    box(dark, s * 9.2, 2.04, 0, 0.22, 4.27, 5.5);
    for (let j = 0; j < 20; j++) box(j < 4 ? rust : zinc, s * 9.36, 0.1 + j * 0.19, 0, 0.09, 0.165, 5.04);
    box(dark, s * 9.42, 4.12, 0, 0.36, 0.35, 5.89);
    box(amber, s * 9.61, 4.1, 0, 0.03, 0.09, 1.24);
    for (const z of [-3.6, 3.6]) batch.add(new T.PlaneGeometry(2.25, 0.84, 1, 1),
      mat(s * 9.2, 1.04, z, s * Math.PI / 2), decal, { uvScale: 0 });
  }
  batch.build(group);
}
