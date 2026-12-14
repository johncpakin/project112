// Minimal procedural geometry builder: tubes (trunks, branches, logs) and bent alpha cards
// (conifer sprays, fern fronds). Every vertex also carries a scalar `aWind` sway weight.
import * as THREE from 'three';

const _t = new THREE.Vector3();
const _n = new THREE.Vector3();
const _b = new THREE.Vector3();
const _ref = new THREE.Vector3();
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();

export class GeoBuilder {
  constructor() {
    this.pos = []; this.nor = []; this.uv = []; this.wind = []; this.idx = [];
  }
  get vertexCount() { return this.pos.length / 3; }
  vertex(p, n, u, v, w = 0) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.wind.push(w);
    return this.vertexCount - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aWind', new THREE.Float32BufferAttribute(this.wind, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/**
 * Tapered tube along a polyline.
 * @param {GeoBuilder} b
 * @param {THREE.Vector3[]} pts
 * @param {number[]} radii
 * @param {object} o
 */
export function addTube(b, pts, radii, { radial = 8, uRepeat = 1, vScale = 1 / 1.6, capEnd = false, capStart = false, wind = null, v0 = 0 } = {}) {
  const rings = [];
  let vAcc = v0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
    _t.subVectors(next, prev).normalize();
    _ref.set(0, 1, 0);
    if (Math.abs(_t.y) > 0.9) _ref.set(1, 0, 0);
    _n.crossVectors(_ref, _t).normalize();
    _b.crossVectors(_t, _n).normalize();
    if (i > 0) vAcc += p.distanceTo(pts[i - 1]) * vScale;
    const ring = [];
    const w = wind ? wind(i / (pts.length - 1)) : 0;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      _d.copy(_n).multiplyScalar(Math.cos(a)).addScaledVector(_b, Math.sin(a));
      _p.copy(p).addScaledVector(_d, radii[i]);
      ring.push(b.vertex(_p, _d, (j / radial) * uRepeat, vAcc, w));
    }
    rings.push(ring);
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const A = rings[i][j], B = rings[i][j + 1], C = rings[i + 1][j], D = rings[i + 1][j + 1];
      b.tri(A, B, D); b.tri(A, D, C);
    }
  }
  const cap = (i, flip) => {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
    _t.subVectors(next, prev).normalize();
    if (flip) _t.negate();
    const c = b.vertex(p, _t, 0.5, 0.5, wind ? wind(i / (pts.length - 1)) : 0);
    const ring = rings[i];
    for (let j = 0; j < radial; j++) {
      if (flip) b.tri(c, ring[j + 1], ring[j]); else b.tri(c, ring[j], ring[j + 1]);
    }
  };
  if (capEnd) cap(pts.length - 1, false);
  if (capStart) cap(0, true);
  return rings;
}

/**
 * A bent, textured card from `start` along `dir` (unit) with length L and width W.
 * `side` is the unit width axis. `bend` drops the tip along -Y by bend*L (quadratic).
 * `normalFn(pos, out)` supplies the (volumetric) normal; `rect` = {u0,u1,v0,v1}; base maps to v0.
 */
export function addCard(b, start, dir, side, L, W, rect, { rows = 2, bend = 0, normalFn, windBase = 0, windTip = 1, baseWidth = 1 } = {}) {
  const idx = [];
  for (let r = 0; r <= rows; r++) {
    const s = r / rows;
    _p.copy(start).addScaledVector(dir, L * s);
    _p.y -= bend * L * s * s;
    const halfW = W * 0.5 * (baseWidth + (1 - baseWidth) * s);
    const v = rect.v0 + (rect.v1 - rect.v0) * s;
    const w = windBase + (windTip - windBase) * s;
    for (let k = 0; k < 2; k++) {
      const sign = k === 0 ? -1 : 1;
      const q = _d.copy(_p).addScaledVector(side, sign * halfW);
      const n = normalFn(q, _n);
      idx.push(b.vertex(q, n, k === 0 ? rect.u0 : rect.u1, v, w));
    }
  }
  for (let r = 0; r < rows; r++) {
    const a = idx[r * 2], c = idx[r * 2 + 1], d = idx[r * 2 + 2], e = idx[r * 2 + 3];
    b.tri(a, c, e); b.tri(a, e, d);
  }
}
