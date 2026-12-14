// Trail + camp layout. Pure 2D planning that runs BEFORE the terrain is built (the terrain levels
// itself across the path and flattens the camp clearing; scatter keeps the corridor clear).
//
//  - The camp centre is picked ~110 m from spawn, >= 45 m inside the playable square.
//  - The path is a centripetal Catmull-Rom spline through seeded control points that zig-zag across
//    the spawn->camp line. Hundreds of candidates are generated deterministically and the best one
//    that satisfies the constraints wins: arc length, minimum turn radius (no hairpins), several
//    S-bends, no section running close to another, stays out of the clearing/camp until it arrives.
//  - The result is resampled at 1 m and indexed with a bucket grid for fast nearest-point queries.
import * as THREE from 'three';
import { mulberry32, smoothstep, lerp } from './noise.js';

export const TRAIL_DEFAULTS = {
  width: 2.9,            // m, packed-dirt strip
  campRadius: 17,        // m, cleared camp area (overridden by camp.json radius when present)
  campDistance: [104, 116],
  targetLength: 166,     // m, spawn -> camp entrance (polyline length)
  lengthRange: [150, 180],
  minRadius: 7.5,        // m, tightest allowed bend (checked over a 6 m chord)
};

// ---------------------------------------------------------------- geometry helpers
function resample(xs, zs, step) {
  const n = xs.length;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  const L = cum[n - 1];
  const count = Math.floor(L / step) + 1;
  const ox = [], oz = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const s = k * step;
    while (j < n - 2 && cum[j + 1] < s) j++;
    const t = (s - cum[j]) / Math.max(cum[j + 1] - cum[j], 1e-9);
    ox.push(lerp(xs[j], xs[j + 1], t)); oz.push(lerp(zs[j], zs[j + 1], t));
  }
  if (L - (count - 1) * step > step * 0.3) { ox.push(xs[n - 1]); oz.push(zs[n - 1]); }
  return { xs: ox, zs: oz, length: L };
}

/** Signed curvature at i using the chord i-h, i, i+h (1/m, + = turning left in x/z). */
function curvatureAt(xs, zs, i, h) {
  const a = Math.max(0, i - h), c = Math.min(xs.length - 1, i + h);
  if (a === i || c === i) return 0;
  const abx = xs[i] - xs[a], abz = zs[i] - zs[a];
  const bcx = xs[c] - xs[i], bcz = zs[c] - zs[i];
  const cax = xs[a] - xs[c], caz = zs[a] - zs[c];
  const cross = abx * bcz - abz * bcx;
  const den = Math.hypot(abx, abz) * Math.hypot(bcx, bcz) * Math.hypot(cax, caz);
  return den > 1e-9 ? (2 * cross) / den : 0;
}

// ---------------------------------------------------------------- candidate generation
// A steered walk in 1 m steps: heading changes by a curvature that is the sum of two slow sinusoids
// (the S-bends) plus a homing term toward the camp that strengthens as the walk closes in. The
// curvature is clamped, so no bend is ever tighter than maxK allows.
function buildCandidate(rng, C, campR, spawn, maxK = 1 / 9) {
  const toC = Math.atan2(C.z - spawn.z, C.x - spawn.x);
  // Leave the clearing roughly along -Z (the view the spawn has always had, toward the moon).
  let heading = -Math.PI / 2 - 0.3 + (rng() * 2 - 1) * 0.5;
  const A1 = 1 / (9 + rng() * 9), L1 = 55 + rng() * 45, p1 = rng() * Math.PI * 2;
  const A2 = A1 * (0.2 + rng() * 0.4), L2 = L1 / (2.1 + rng() * 0.8), p2 = rng() * Math.PI * 2;
  const straight = 16 + rng() * 4;    // leave the clearing fairly straight
  let x = spawn.x, z = spawn.z;
  const xs = [x], zs = [z];
  for (let s = 1; s < 260; s++) {
    const dC = Math.hypot(C.x - x, C.z - z);
    let err = Math.atan2(C.z - z, C.x - x) - heading;
    err = Math.atan2(Math.sin(err), Math.cos(err));
    const home = 1 / 70 + (1 / 7) * smoothstep(campR + 30, campR + 8, dC);
    const wander = (A1 * Math.sin((2 * Math.PI * s) / L1 + p1) + A2 * Math.sin((2 * Math.PI * s) / L2 + p2))
      * smoothstep(straight - 4, straight + 8, s) * (1 - smoothstep(campR + 34, campR + 14, dC));
    let k = wander + home * err * smoothstep(straight - 6, straight + 10, s);
    k = Math.max(-maxK, Math.min(maxK, k));
    heading += k;
    x += Math.cos(heading); z += Math.sin(heading);
    xs.push(x); zs.push(z);
    if (s > 30 && Math.hypot(C.x - x, C.z - z) <= campR) break;
  }
  const n = xs.length;
  const ax = xs[n - 1] - C.x, az = zs[n - 1] - C.z, al = Math.hypot(ax, az) || 1;
  return { ...resample(xs, zs, 1.0), approach: { x: ax / al, z: az / al } };
}

function evaluate(cand, { C, campR, spawn, playHalf, clearR, cfg, why }) {
  const no = (r) => { if (why) why[r] = (why[r] || 0) + 1; return null; };
  const { xs, zs, length: L } = cand;
  const n = xs.length;
  if (L < cfg.lengthRange[0] || L > cfg.lengthRange[1]) return no('length');
  // Must actually arrive at the camp edge.
  if (Math.hypot(xs[n - 1] - C.x, zs[n - 1] - C.z) > campR + 0.6) return no('arrive');
  let minR = Infinity;
  for (let i = 3; i < n - 3; i++) {
    const k = Math.abs(curvatureAt(xs, zs, i, 3));
    if (k > 1e-6 && 1 / k < minR) minR = 1 / k;
  }
  if (minR < cfg.minRadius) return no('radius');
  for (let i = 0; i < n; i++) {
    const x = xs[i], z = zs[i];
    if (Math.max(Math.abs(x), Math.abs(z)) > playHalf - 24) return no('bounds');
    if (i >= 32 && Math.hypot(x - spawn.x, z - spawn.z) < clearR + 3) return no('clearing');
    if (i < n - 14 && Math.hypot(x - C.x, z - C.z) < campR + 7) return no('camp');
  }
  // No two sections of trail closer than 17 m (keeps a band of forest between the switchbacks).
  for (let i = 0; i < n; i += 2) {
    for (let j = i + 30; j < n; j += 2) {
      if (Math.hypot(xs[i] - xs[j], zs[i] - zs[j]) < 17) return no('proximity');
    }
  }
  // Count alternating bend lobes (S-bends).
  let lobes = 0, cur = 0;
  for (let i = 6; i < n - 6; i++) {
    const k = curvatureAt(xs, zs, i, 6);
    if (Math.abs(k) > 1 / 38) {
      const s = Math.sign(k);
      if (s !== cur) { lobes++; cur = s; }
    }
  }
  if (lobes < 4) return no('lobes');
  const score = -Math.abs(L - cfg.targetLength) * 0.6 + Math.min(lobes, 7) * 3 + Math.min(minR, 14) * 0.4;
  return { score, lobes, minR };
}

// ---------------------------------------------------------------- nearest-point index
export class TrailIndex {
  constructor(xs, zs, cell = 6, pad = 12) {
    this.xs = xs; this.zs = zs;
    const n = xs.length;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      x0 = Math.min(x0, xs[i]); x1 = Math.max(x1, xs[i]);
      z0 = Math.min(z0, zs[i]); z1 = Math.max(z1, zs[i]);
    }
    this.cell = cell;
    this.pad = pad;
    this.x0 = x0 - pad; this.z0 = z0 - pad;
    this.nx = Math.ceil((x1 - x0 + 2 * pad) / cell) + 1;
    this.nz = Math.ceil((z1 - z0 + 2 * pad) / cell) + 1;
    const lists = Array.from({ length: this.nx * this.nz }, () => []);
    for (let i = 0; i < n - 1; i++) {
      const ax = Math.min(xs[i], xs[i + 1]) - pad, bx = Math.max(xs[i], xs[i + 1]) + pad;
      const az = Math.min(zs[i], zs[i + 1]) - pad, bz = Math.max(zs[i], zs[i + 1]) + pad;
      const i0 = Math.floor((ax - this.x0) / cell), i1 = Math.floor((bx - this.x0) / cell);
      const j0 = Math.floor((az - this.z0) / cell), j1 = Math.floor((bz - this.z0) / cell);
      for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) lists[j * this.nx + k].push(i);
    }
    this.lists = lists.map((a) => Int32Array.from(a));
    this.all = Int32Array.from({ length: n - 1 }, (_, i) => i);
  }
  /** Nearest point on the polyline. Writes {seg, t, dist, cx, cz} into out. maxDist: give up (dist=Infinity) beyond bucket coverage. */
  query(x, z, out, limited = false) {
    const k = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell);
    let segs = null;
    if (k >= 0 && j >= 0 && k < this.nx && j < this.nz) segs = this.lists[j * this.nx + k];
    if (!segs || segs.length === 0) {
      if (limited) { out.dist = Infinity; out.seg = -1; return out; }
      segs = this.all;
    }
    const { xs, zs } = this;
    let best = Infinity, bs = 0, bt = 0;
    for (let q = 0; q < segs.length; q++) {
      const i = segs[q];
      const ax = xs[i], az = zs[i];
      const ex = xs[i + 1] - ax, ez = zs[i + 1] - az;
      const l2 = ex * ex + ez * ez;
      let t = l2 > 0 ? ((x - ax) * ex + (z - az) * ez) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = ax + ex * t - x, dz = az + ez * t - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) { best = d2; bs = i; bt = t; }
    }
    out.seg = bs; out.t = bt; out.dist = Math.sqrt(best);
    out.cx = xs[bs] + (xs[bs + 1] - xs[bs]) * bt;
    out.cz = zs[bs] + (zs[bs + 1] - zs[bs]) * bt;
    return out;
  }
}

// ---------------------------------------------------------------- public: layout
/**
 * @param {object} look  LOOK settings (seed, size, clearingRadius)
 * @param {{campRadius?: number}} [opts]
 */
export function createTrailLayout(look, opts = {}) {
  const cfg = { ...TRAIL_DEFAULTS, ...opts };
  const rng = mulberry32(look.seed + 501);
  const playHalf = look.size / 2;
  const clearR = look.clearingRadius;
  const campR = cfg.campRadius;
  const spawn = { x: 0, z: 0 };

  let best = null;
  for (let attempt = 0; attempt < 40 && !best; attempt++) {
    // Camp centre: ~110 m out, >= 45 m inside the playable square, biased to the -Z half
    // (the side the spawn view has always faced).
    let C;
    for (let k = 0; k < 200; k++) {
      const a = -Math.PI / 2 + (rng() * 2 - 1) * 1.1;
      const d = cfg.campDistance[0] + rng() * (cfg.campDistance[1] - cfg.campDistance[0]);
      C = { x: Math.cos(a) * d, z: Math.sin(a) * d };
      if (Math.max(Math.abs(C.x), Math.abs(C.z)) <= playHalf - 45) break;
    }
    for (let i = 0; i < 500; i++) {
      const cand = buildCandidate(rng, C, campR, spawn);
      const ev = evaluate(cand, { C, campR, spawn, playHalf, clearR, cfg, why: opts.why });
      if (ev && (!best || ev.score > best.ev.score)) best = { cand, ev, C };
    }
  }
  if (!best) throw new Error('[world/trail] no valid trail layout found');

  const { cand, C } = best;
  const xs = Float64Array.from(cand.xs), zs = Float64Array.from(cand.zs);
  const n = xs.length;
  const sArr = new Float64Array(n);
  for (let i = 1; i < n; i++) sArr[i] = sArr[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  const length = sArr[n - 1];
  const index = new TrailIndex(xs, zs);
  const halfW = cfg.width / 2;
  const curv = new Float64Array(n);
  for (let i = 0; i < n; i++) curv[i] = curvatureAt(xs, zs, i, 4);

  // Spawn faces the trail head (a point ~14 m along the trail).
  const hi = Math.min(n - 1, 14);
  const spawnYaw = Math.atan2(-(xs[hi] - spawn.x), -(zs[hi] - spawn.z));

  const q = { seg: 0, t: 0, dist: 0, cx: 0, cz: 0 };
  const layout = {
    xs, zs, s: sArr, n, length, width: cfg.width, halfW, curv, index,
    camp: { x: C.x, z: C.z, radius: campR, approachX: cand.approach.x, approachZ: cand.approach.z,
      entranceX: xs[n - 1], entranceZ: zs[n - 1] },
    spawn: { x: spawn.x, z: spawn.z, yaw: spawnYaw },
    stats: { length: +length.toFixed(1), lobes: best.ev.lobes, minRadius: +best.ev.minR.toFixed(1),
      camp: [+C.x.toFixed(1), +C.z.toFixed(1)], crowFlies: +Math.hypot(C.x, C.z).toFixed(1) },

    /** Half-width of the dirt strip at arc length s (narrower where it starts at the spawn). */
    halfWidthAt(s) { return halfW * (0.55 + 0.45 * smoothstep(0, 14, s)); },
    /** Dirt strength at arc length s (fades in from the spawn point). */
    strengthAt(s) { return smoothstep(2, 11, s); },
    /** Lateral distance to the centreline + arc length. limited=true: Infinity when far (fast). */
    nearest(x, z, limited = false) {
      index.query(x, z, q, limited);
      if (q.seg < 0) return { dist: Infinity, s: 0 };
      return { dist: q.dist, s: sArr[q.seg] + (sArr[q.seg + 1] - sArr[q.seg]) * q.t };
    },
    distToCamp(x, z) { return Math.hypot(x - C.x, z - C.z); },
    /**
     * Scatter guard: true if a circle (x,z,R) would intrude into the trail strip or the camp clearing.
     * R already includes the caller's clearance gap.
     */
    intrudes(x, z, R) {
      if (Math.hypot(x - C.x, z - C.z) < campR + R) return true;
      index.query(x, z, q, true);
      if (q.seg < 0) return false;
      const s = sArr[q.seg] + (sArr[q.seg + 1] - sArr[q.seg]) * q.t;
      return s > 3 && q.dist < layout.halfWidthAt(s) + R;
    },
  };
  return layout;
}

// ---------------------------------------------------------------- public: terrain shaping
/**
 * Wraps the terrain height function: flattens the camp clearing and levels the ground across the
 * path (blends toward a smoothed centreline height) so it isn't side-sloped.
 */
export function shapeTerrainHeight(layout, baseFn) {
  const { camp, xs, zs, n, s: sArr } = layout;
  // Camp level: mean of the base surface over the clearing (minimises cut/fill).
  let sum = 0, cnt = 0;
  for (let r = 0; r <= camp.radius; r += 3) {
    const m = r === 0 ? 1 : Math.round((2 * Math.PI * r) / 3);
    for (let k = 0; k < m; k++) {
      const a = (k / m) * Math.PI * 2;
      sum += baseFn(camp.x + Math.cos(a) * r, camp.z + Math.sin(a) * r); cnt++;
    }
  }
  const campLevel = sum / cnt;
  const campFn = (x, z) => {
    const h = baseFn(x, z);
    const w = 1 - smoothstep(camp.radius * 0.88, camp.radius + 9, Math.hypot(x - camp.x, z - camp.z));
    return lerp(h, campLevel, w);
  };
  // Smoothed centreline heights (gaussian, sigma ~4 m along the path).
  const raw = new Float64Array(n);
  for (let i = 0; i < n; i++) raw[i] = campFn(xs[i], zs[i]);
  const centre = new Float64Array(n);
  const sig = 4, rad = 10;
  for (let i = 0; i < n; i++) {
    let a = 0, wsum = 0;
    for (let k = -rad; k <= rad; k++) {
      const j = Math.min(n - 1, Math.max(0, i + k));
      const w = Math.exp(-(k * k) / (2 * sig * sig));
      a += raw[j] * w; wsum += w;
    }
    centre[i] = a / wsum;
  }
  layout.campLevel = campLevel;
  const q = { seg: 0, t: 0, dist: 0, cx: 0, cz: 0 };
  return (x, z) => {
    let h = campFn(x, z);
    layout.index.query(x, z, q, true);
    if (q.seg >= 0) {
      const s = sArr[q.seg] + q.t;
      const hw = layout.halfWidthAt(s);
      const t = smoothstep(hw * 0.75, hw + 3.2, q.dist);
      if (t < 1) h = lerp(centre[q.seg] + (centre[q.seg + 1] - centre[q.seg]) * q.t, h, t);
    }
    return h;
  };
}

// ---------------------------------------------------------------- public: dirt mask texture
/**
 * Bakes the trail/camp dirt mask over the trail's bounding box.
 *   R: signed distance to the dirt edge, (sd + 3) / 9   (negative = on the dirt)
 *   G: distance to the centreline / 4 (worn, wetter groove down the middle; 1 inside the camp)
 *   B: dirt strength (fades in near the spawn)
 * Returns { texture, box: Vector4(minX, minZ, 1/w, 1/d), sdAt(x,z) }.
 */
export function bakeTrailMask(layout, texel = 0.15) {
  const { xs, zs, n, camp } = layout;
  const pad = 10;
  let x0 = camp.x - camp.radius - pad, x1 = camp.x + camp.radius + pad;
  let z0 = camp.z - camp.radius - pad, z1 = camp.z + camp.radius + pad;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, xs[i] - pad); x1 = Math.max(x1, xs[i] + pad);
    z0 = Math.min(z0, zs[i] - pad); z1 = Math.max(z1, zs[i] + pad);
  }
  const W = Math.min(2048, Math.ceil((x1 - x0) / texel));
  const D = Math.min(2048, Math.ceil((z1 - z0) / texel));
  const sx = (x1 - x0) / W, sz = (z1 - z0) / D;
  const sd = new Float32Array(W * D).fill(6);
  const cd = new Float32Array(W * D).fill(4);
  const st = new Float32Array(W * D).fill(0);
  const reach = 6;
  for (let i = 0; i < n - 1; i++) {
    const ax = xs[i], az = zs[i], ex = xs[i + 1] - ax, ez = zs[i + 1] - az;
    const l2 = ex * ex + ez * ez;
    const s0 = layout.s[i], s1 = layout.s[i + 1];
    const gi0 = Math.max(0, Math.floor((Math.min(ax, ax + ex) - reach - x0) / sx));
    const gi1 = Math.min(W - 1, Math.ceil((Math.max(ax, ax + ex) + reach - x0) / sx));
    const gj0 = Math.max(0, Math.floor((Math.min(az, az + ez) - reach - z0) / sz));
    const gj1 = Math.min(D - 1, Math.ceil((Math.max(az, az + ez) + reach - z0) / sz));
    for (let gj = gj0; gj <= gj1; gj++) {
      const z = z0 + (gj + 0.5) * sz;
      for (let gi = gi0; gi <= gi1; gi++) {
        const x = x0 + (gi + 0.5) * sx;
        let t = l2 > 0 ? ((x - ax) * ex + (z - az) * ez) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(ax + ex * t - x, az + ez * t - z);
        const o = gj * W + gi;
        if (d < cd[o]) {
          const s = s0 + (s1 - s0) * t;
          cd[o] = d;
          const v = d - layout.halfWidthAt(s);
          if (v < sd[o]) sd[o] = v;
          st[o] = layout.strengthAt(s); // strength follows the nearest trail point
        }
      }
    }
  }
  // Trampled-earth camp patch with a wobbly edge.
  const rng = mulberry32(4242);
  const ph = [rng() * 6.28, rng() * 6.28, rng() * 6.28];
  const patchR = (a) => camp.radius * 0.8 + 1.1 * Math.sin(3 * a + ph[0]) + 0.7 * Math.sin(5 * a + ph[1]) + 0.4 * Math.sin(9 * a + ph[2]);
  const cr = camp.radius + 4;
  const ci0 = Math.max(0, Math.floor((camp.x - cr - x0) / sx)), ci1 = Math.min(W - 1, Math.ceil((camp.x + cr - x0) / sx));
  const cj0 = Math.max(0, Math.floor((camp.z - cr - z0) / sz)), cj1 = Math.min(D - 1, Math.ceil((camp.z + cr - z0) / sz));
  for (let gj = cj0; gj <= cj1; gj++) {
    const z = z0 + (gj + 0.5) * sz;
    for (let gi = ci0; gi <= ci1; gi++) {
      const x = x0 + (gi + 0.5) * sx;
      const dx = x - camp.x, dz = z - camp.z;
      const v = Math.hypot(dx, dz) - patchR(Math.atan2(dz, dx));
      const o = gj * W + gi;
      if (v < sd[o]) sd[o] = v;
      if (v < 2) { st[o] = 1; cd[o] = Math.max(cd[o], smoothstep(2, -3, v) * 4); }
    }
  }
  const data = new Uint8Array(W * D * 4);
  for (let o = 0; o < W * D; o++) {
    data[o * 4] = Math.round(Math.min(1, Math.max(0, (sd[o] + 3) / 9)) * 255);
    data[o * 4 + 1] = Math.round(Math.min(1, cd[o] / 4) * 255);
    data[o * 4 + 2] = Math.round(st[o] * 255);
    data[o * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, W, D, THREE.RGBAFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  const box = new THREE.Vector4(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0));
  return {
    texture, box, width: W, depth: D,
    /** CPU lookup of the baked signed distance (nearest texel). */
    sdAt(x, z) {
      const gi = Math.floor((x - x0) / sx), gj = Math.floor((z - z0) / sz);
      if (gi < 0 || gj < 0 || gi >= W || gj >= D) return 6;
      return sd[gj * W + gi];
    },
  };
}

// ---------------------------------------------------------------- public: runtime API (contract)
/** Builds world.trail once the terrain exists (points sit on the ground). */
export function createTrailAPI(layout, getHeightAt) {
  const { xs, zs, n, s: sArr, length, index } = layout;
  const points = [];
  for (let i = 0; i < n; i++) points.push(new THREE.Vector3(xs[i], getHeightAt(xs[i], zs[i]), zs[i]));
  const q = { seg: 0, t: 0, dist: 0, cx: 0, cz: 0 };
  return {
    points, length, width: layout.width,
    /** arc length (m) -> { x, y, z, dirX, dirZ } on the centreline. */
    sample(s) {
      s = Math.min(Math.max(s, 0), length);
      // Points are 1 m apart except possibly the last segment.
      let i = Math.min(Math.floor(s), n - 2);
      while (i < n - 2 && sArr[i + 1] < s) i++;
      while (i > 0 && sArr[i] > s) i--;
      const segL = Math.max(sArr[i + 1] - sArr[i], 1e-9);
      const t = (s - sArr[i]) / segL;
      const x = xs[i] + (xs[i + 1] - xs[i]) * t, z = zs[i] + (zs[i + 1] - zs[i]) * t;
      return { x, y: getHeightAt(x, z), z, dirX: (xs[i + 1] - xs[i]) / segL, dirZ: (zs[i + 1] - zs[i]) / segL };
    },
    /** (x, z) -> { s, dist } nearest centreline point; dist = lateral distance (m). Bucket lookup, O(1) near the trail. */
    closest(x, z) {
      index.query(x, z, q, false);
      return { s: sArr[q.seg] + (sArr[q.seg + 1] - sArr[q.seg]) * q.t, dist: q.dist };
    },
  };
}
