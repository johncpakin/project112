// Multi-camp world layout: a small graph of camps (nodes) joined by winding trails (edges), defined
// by the data table below. Pure 2D planning that runs BEFORE the terrain is built:
//   - trail 1 (spawn -> camp 1) is planned by the ORIGINAL planner in trail.js with the ORIGINAL
//     300 m square, so spawn, trail 1 and camp 1 never move, whatever the map size is now;
//   - every other trail is planned here (same steered-walk + scoring approach, generalised: it leaves
//     a camp through one of its gaps and homes in on another camp, arriving from a chosen side);
//   - terrain shaping (flattened clearings + levelled paths) and the dirt/trampled mask cover every
//     trail and clearing, and are built so trail 1 / camp 1 come out bit-identical to before.
//
// Layout contract consumed by terrain.js / scatter.js / trailProps.js / camps:
//   net.trails[]  trail layouts (trail.js shape: xs, zs, s, n, length, width, curv, index, halfWidthAt,
//                 strengthAt, nearest) + { id, from, to, bidirectional }
//   net.camps[]   { id, name, kind, x, z, radius, gaps: [{ x, z, dirX, dirZ, trail }] , ... }
//   net.legacy    trail 1 layout exactly as createTrailLayout returns it (has .camp / .spawn)
//   net.field     military killing field (fan) or null
//   net.intrudes(x, z, R)      any trail strip / camp clearing (scatter guard)
//   net.intrudesNew(x, z, R)   only the features added after trail 1 / camp 1
//   net.nearest(x, z)          nearest trail centreline over all trails -> { dist, s, trail }
import * as THREE from 'three';
import { planLandmarks } from './landmarkLayout.js';
import { routes, links } from './routes.js';
import { mulberry32, smoothstep, lerp } from './noise.js';
import { createTrailLayout, TrailIndex, TRAIL_DEFAULTS } from './trail.js';

/** The square trail 1 was planned in (do not change: camp 1's position depends on it). */
export const LEGACY_SIZE = 300;
/** Terrain extent the per-preset terrainSegments were authored for (LEGACY_SIZE + 2 * margin). */
export const LEGACY_EXTENT = 440;

const D2R = Math.PI / 180;

// ---------------------------------------------------------------- the layout table
// Bearings are atan2(z, x) in degrees (0 = +X / east, 90 = +Z). Positions in metres.
export const WORLD_LAYOUT = {
  camps: [
    { id: 'survivor', name: 'Survivor Camp', kind: 'survivor', legacy: true },
    { id: 'generator', name: 'Blackwood Generator Camp', kind: 'generator', x: 150, z: 2, radius: 19 },
    {
      id: 'military', name: 'Checkpoint Echo', kind: 'military', x: 52, z: 80, radius: 20,
      // Killing field: a fan from the gun emplacement on the north rim. Cleared to stumps/brush.
      field: { bearing: 90, halfAngle: 50, depth: 86, apexOffset: 13 },
    },
    { id: 'watchtower', name: 'Fire Watchtower', kind: 'watchtower', x: 158, z: 130, radius: 19 },
  ],
  trails: [
    { id: 'spawn-survivor', from: 'spawn', to: 'survivor', legacy: true },
    // exitGap: which of camp 1's free gaps the trail leaves through ('east' / 'north' = the gap whose
    // world bearing is nearest). arrive: bearing (from the target camp centre) the trail must arrive at.
    { id: 'survivor-generator', from: 'survivor', to: 'generator', exitGap: 'east', seed: 11,
      lengthRange: [128, 175], targetLength: 150, arrive: { bearing: -150, tol: 40 } },
    { id: 'survivor-military', from: 'survivor', to: 'military', exitGap: 'north', seed: 23,
      lengthRange: [150, 192], targetLength: 172, arrive: { bearing: -100, tol: 30 } },
    { id: 'generator-military', from: 'generator', to: 'military', exitBearing: 122, seed: 37,
      lengthRange: [140, 190], targetLength: 162, arrive: { bearing: -28, tol: 26 }, bidirectional: true },
    { id: 'military-watchtower', from: 'military', to: 'watchtower', exitBearing: 7, seed: 63,
      lengthRange: [83, 160], targetLength: 108, arrive: { bearing: -160, tol: 50 } },
    { id: 'generator-watchtower', from: 'generator', to: 'watchtower', exitBearing: 70, seed: 76,
      lengthRange: [90, 165], targetLength: 120, arrive: { bearing: -75, tol: 45 } },
  ],
};

// ---------------------------------------------------------------- small helpers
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

const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** Point-in-fan test for the killing field (margin grows the fan outward, metres). */
export function makeField(spec, camp) {
  if (!spec) return null;
  const b = spec.bearing * D2R;
  const dx = Math.cos(b), dz = Math.sin(b);
  const apex = { x: camp.x + dx * spec.apexOffset, z: camp.z + dz * spec.apexOffset };
  const half = spec.halfAngle * D2R;
  return {
    apex, bearing: b, dirX: dx, dirZ: dz, halfAngle: half, depth: spec.depth,
    /** 0 outside, 1 well inside; margin (m) widens it. Returns normalised depth too via .depthAt. */
    contains(x, z, margin = 0) {
      const rx = x - apex.x, rz = z - apex.z;
      const d = Math.hypot(rx, rz);
      if (d > spec.depth + margin) return false;
      if (d < 1e-3) return true;
      const a = angDiff(Math.atan2(rz, rx), b);
      if (a <= half) return true;
      // lateral distance outside the edge ray
      return d * Math.sin(Math.min(a - half, Math.PI / 2)) < margin;
    },
    /** Depth along the field (0 at the gun) and |angle| from the axis, for density falloffs. */
    polar(x, z) {
      const rx = x - apex.x, rz = z - apex.z;
      return { d: Math.hypot(rx, rz), a: angDiff(Math.atan2(rz, rx), b) };
    },
  };
}

// ---------------------------------------------------------------- link trail planner
function buildLinkCandidate(rng, start, heading0, C, campR, maxSteps, maxK = 1 / 9) {
  let heading = heading0 + (rng() * 2 - 1) * 0.1;
  const A1 = 1 / (9 + rng() * 9), L1 = 55 + rng() * 45, p1 = rng() * Math.PI * 2;
  const A2 = A1 * (0.2 + rng() * 0.4), L2 = L1 / (2.1 + rng() * 0.8), p2 = rng() * Math.PI * 2;
  const straight = 9 + rng() * 5;    // leave the camp fairly straight (the trailhead reads as a gap)
  let x = start.x, z = start.z;
  const xs = [x], zs = [z];
  for (let s = 1; s < maxSteps; s++) {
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

function evaluateLink(cand, o) {
  const { xs, zs, length: L } = cand;
  const n = xs.length;
  const no = (r) => { o.why[r] = (o.why[r] || 0) + 1; return null; };
  if (L < o.lengthRange[0] || L > o.lengthRange[1]) return no('length');
  if (Math.hypot(xs[n - 1] - o.C.x, zs[n - 1] - o.C.z) > o.campR + 0.6) return no('arrive');
  if (o.arrive && angDiff(Math.atan2(cand.approach.z, cand.approach.x), o.arrive.bearing * D2R) > o.arrive.tol * D2R) return no('side');
  let minR = Infinity;
  for (let i = 3; i < n - 3; i++) {
    const k = Math.abs(curvatureAt(xs, zs, i, 3));
    if (k > 1e-6 && 1 / k < minR) minR = 1 / k;
  }
  if (minR < o.minRadius) return no('radius');
  for (let i = 0; i < n; i++) {
    const x = xs[i], z = zs[i];
    if (Math.max(Math.abs(x), Math.abs(z)) > o.playHalf - 26) return no('bounds');
    if (Math.hypot(x - o.spawn.x, z - o.spawn.z) < o.clearR + 12) return no('spawn');
    if (i >= 22 && Math.hypot(x - o.S.x, z - o.S.z) < o.startR + 6) return no('start');
    if (i < n - 14 && Math.hypot(x - o.C.x, z - o.C.z) < o.campR + 7) return no('camp');
    for (const c of o.otherCamps) if (Math.hypot(x - c.x, z - c.z) < c.radius + 14) return no('othercamp');
    for (const f of o.fields) if (f.contains(x, z, 14)) return no('field');
  }
  // Keep a band of forest between the switchbacks, and between this and every other trail
  // (except close to a camp both trails touch, where they converge on the gaps).
  for (let i = 0; i < n; i += 2) {
    for (let j = i + 30; j < n; j += 2) {
      if (Math.hypot(xs[i] - xs[j], zs[i] - zs[j]) < 17) return no('proximity');
    }
  }
  for (const t of o.others) {
    const q = { seg: 0, t: 0, dist: 0, cx: 0, cz: 0 };
    for (let i = 0; i < n; i += 2) {
      const x = xs[i], z = zs[i];
      let shared = false;
      for (const c of t.sharedCamps) if (Math.hypot(x - c.x, z - c.z) < c.radius + 22) shared = true;
      if (shared) continue;
      t.index.query(x, z, q, false);
      if (q.dist < 22) return no('crowd');
    }
  }
  let lobes = 0, cur = 0;
  for (let i = 6; i < n - 6; i++) {
    const k = curvatureAt(xs, zs, i, 6);
    if (Math.abs(k) > 1 / 38) {
      const s = Math.sign(k);
      if (s !== cur) { lobes++; cur = s; }
    }
  }
  if (lobes < 4) return no('lobes');
  const score = -Math.abs(L - o.targetLength) * 0.6 + Math.min(lobes, 7) * 3 + Math.min(minR, 14) * 0.4;
  return { score, lobes, minR };
}

/** Turns a resampled polyline into a trail layout object (same fields trail.js layouts have). */
function finishTrail(cand, meta) {
  const xs = Float64Array.from(cand.xs), zs = Float64Array.from(cand.zs);
  const n = xs.length;
  const sArr = new Float64Array(n);
  for (let i = 1; i < n; i++) sArr[i] = sArr[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  const length = sArr[n - 1];
  const index = new TrailIndex(xs, zs);
  const width = TRAIL_DEFAULTS.width;
  const halfW = width / 2;
  const curv = new Float64Array(n);
  for (let i = 0; i < n; i++) curv[i] = curvatureAt(xs, zs, i, 4);
  const q = { seg: 0, t: 0, dist: 0, cx: 0, cz: 0 };
  const t = {
    ...meta, xs, zs, s: sArr, n, length, width, halfW, curv, index,
    // Full width + full dirt strength from the first metre: these start at a camp rim, not in a meadow.
    halfWidthAt() { return halfW; },
    strengthAt() { return 1; },
    nearest(x, z, limited = false) {
      index.query(x, z, q, limited);
      if (q.seg < 0) return { dist: Infinity, s: 0 };
      return { dist: q.dist, s: sArr[q.seg] + (sArr[q.seg + 1] - sArr[q.seg]) * q.t };
    },
  };
  return t;
}

/** Wraps trail 1's legacy layout object with the link-trail metadata (object identity kept). */
function adoptLegacy(layout, meta) {
  Object.assign(layout, meta);
  return layout;
}

// ---------------------------------------------------------------- public: plan the network
/**
 * @param {object} look      LOOK (seed, size, clearingRadius)
 * @param {object} o
 * @param {number} o.campRadius   camp 1 cleared radius (from camp.json)
 * @param {object|null} o.campJson
 * @param {(json, approach) => number} o.campYaw  camp 1 yaw for its json + approach (camp.js)
 */
export function createNetwork(look, { campRadius, campJson, campYaw, table = WORLD_LAYOUT } = {}) {
  const t0 = performance.now();
  // ---- trail 1 + camp 1: the original planner in the original square (bit-identical) ----
  const legacy = createTrailLayout({ ...look, size: LEGACY_SIZE }, { campRadius });
  const playHalf = look.size / 2;
  const spawn = { x: legacy.spawn.x, z: legacy.spawn.z };

  const camps = [];
  const byId = {};
  for (const spec of table.camps) {
    let c;
    if (spec.legacy) {
      const L = legacy.camp;
      const approach = { x: L.approachX, z: L.approachZ };
      const yaw = campYaw(campJson, approach);
      // Camp 1's three gaps in world space (json entrances rotated like camp.js does it).
      const ents = campJson?.entrances?.length ? campJson.entrances : [{ x: 0, z: 1 }, { x: -0.87, z: -0.5 }, { x: 0.87, z: -0.5 }];
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      const gaps = ents.map((e) => {
        const wx = e.x * cs + e.z * sn, wz = -e.x * sn + e.z * cs;
        const l = Math.hypot(wx, wz) || 1;
        return { x: L.x + wx, z: L.z + wz, dirX: wx / l, dirZ: wz / l, rim: l, trail: null };
      });
      // the gap the incoming trail uses
      let gi = 0, best = -2;
      gaps.forEach((g, i) => { const d = g.dirX * approach.x + g.dirZ * approach.z; if (d > best) { best = d; gi = i; } });
      gaps[gi].trail = 'spawn-survivor';
      c = { ...spec, x: L.x, z: L.z, radius: L.radius, yaw, gaps, legacy: true };
    } else {
      c = { ...spec, gaps: [], legacy: false };
    }
    camps.push(c);
    byId[c.id] = c;
  }
  // Killing fields.
  const fields = [];
  for (const c of camps) {
    if (c.field) { c.fieldShape = makeField(c.field, c); fields.push(c.fieldShape); }
  }

  const trails = [];
  const why = {};
  for (const spec of table.trails) {
    if (spec.legacy) {
      trails.push(adoptLegacy(legacy, { id: spec.id, from: spec.from, to: spec.to, bidirectional: !!spec.bidirectional, legacy: true }));
      continue;
    }
    const S = byId[spec.from], C = byId[spec.to];
    // Start point + heading: through a free gap of the start camp, or at a chosen bearing.
    let dirX, dirZ, gap = null;
    if (spec.exitGap && S.legacy) {
      const want = { east: 0, north: 90, west: 180, south: -90 }[spec.exitGap] * D2R;
      let bd = Infinity;
      for (const g of S.gaps) {
        if (g.trail) continue;
        const d = angDiff(Math.atan2(g.dirZ, g.dirX), want);
        if (d < bd) { bd = d; gap = g; }
      }
      dirX = gap.dirX; dirZ = gap.dirZ;
    } else {
      const b = (spec.exitBearing ?? Math.atan2(C.z - S.z, C.x - S.x) / D2R) * D2R;
      dirX = Math.cos(b); dirZ = Math.sin(b);
    }
    const startR = S.radius;
    const start = { x: S.x + dirX * startR, z: S.z + dirZ * startR };
    const heading0 = Math.atan2(dirZ, dirX);
    const others = trails.map((t) => ({
      index: t.index,
      sharedCamps: [S, C].filter((k) => k.id === t.from || k.id === t.to),
    }));
    const otherCamps = camps.filter((k) => k !== S && k !== C);
    const opts = {
      C, campR: C.radius, S, startR, playHalf, spawn, clearR: look.clearingRadius,
      lengthRange: spec.lengthRange, targetLength: spec.targetLength, minRadius: TRAIL_DEFAULTS.minRadius,
      arrive: spec.arrive, others, otherCamps, fields, why: (why[spec.id] = {}),
    };
    const rng = mulberry32(look.seed + 9000 + spec.seed * 131);
    let best = null;
    for (let i = 0; i < 2500 && !(best && i > 900); i++) {
      const cand = buildLinkCandidate(rng, start, heading0, C, C.radius, spec.lengthRange[1] + 60);
      const ev = evaluateLink(cand, opts);
      if (ev && (!best || ev.score > best.ev.score)) best = { cand, ev };
    }
    if (!best) {
      console.warn(`[world/network] no valid layout for trail ${spec.id}`, why[spec.id]);
      throw new Error(`[world/network] no valid layout for trail ${spec.id}`);
    }
    const t = finishTrail(best.cand, {
      id: spec.id, from: spec.from, to: spec.to, bidirectional: !!spec.bidirectional, legacy: false,
      lobes: best.ev.lobes, minR: best.ev.minR,
    });
    trails.push(t);
    // Register the gaps this trail uses on both camps.
    const ax = best.cand.approach.x, az = best.cand.approach.z;
    if (gap) gap.trail = spec.id;
    else S.gaps.push({ x: start.x, z: start.z, dirX, dirZ, rim: startR, trail: spec.id });
    C.gaps.push({ x: C.x + ax * C.radius, z: C.z + az * C.radius, dirX: ax, dirZ: az, rim: C.radius, trail: spec.id });
  }

  return assembleNetwork({ legacy, trails, camps, byId, spawn, fields, playHalf, t0 });
}

// One continuous, winding trail per route. The two optional junctions use
// the same stop coordinates as the main paths, including terrain and signage.
export function createSpiderNetwork(look, { campRadius = 17 } = {}) {
  const t0 = performance.now(), spawn = { x: 0, z: 0 };
  const camps = [], trails = [], fields = [];
  const stops = routes.flatMap(r => r.stops);
  const byStop = Object.fromEntries(stops.map(s => [s.id, s]));
  function path(anchors, from, to, side) {
    const points = [];
    for (let i = 1; i < anchors.length; i++) {
      const a = anchors[i - 1], b = anchors[i];
      points.push(new THREE.Vector3(a.x, 0, a.z));
      const dx = b.x - a.x, dz = b.z - a.z;
      const k = (i % 2 ? side : -side) * 0.11;
      points.push(new THREE.Vector3(a.x + dx * 0.52 - dz * k, 0, a.z + dz * 0.52 + dx * k));
    }
    points.push(new THREE.Vector3(anchors.at(-1).x, 0, anchors.at(-1).z));
    const samples = new THREE.CatmullRomCurve3(points).getPoints(points.length * 32);
    const t = finishTrail(resample(samples.map(p => p.x), samples.map(p => p.z), 1),
      { id: from + '-' + to, from, to, bidirectional: true, lobes: points.length - 2 });
    t.minR = 1 / Math.max(0.001, ...t.curv.map(Math.abs));
    if (from === 'spawn') {
      t.strengthAt = s => smoothstep(4, 13, s);
      t.halfWidthAt = s => t.halfW * (0.5 + 0.5 * smoothstep(0, 14, s));
    }
    trails.push(t);
    return t;
  }
  for (const [i, r] of routes.entries()) {
    const { id, name, x, z } = r;
    const radius = [campRadius, 19, 20, 22, 22, 22, 19][i];
    const last = r.stops[1];
    const d = Math.hypot(last.x - x, last.z - z);
    const dirX = (last.x - x) / d, dirZ = (last.z - z) / d;
    const gap = { x: x + radius * dirX, z: z + radius * dirZ, dirX, dirZ, rim: radius, trail: 'spawn-' + id };
    const camp = { id, kind: id, name, x, z, radius, legacy: i === 0, gaps: [gap] };
    const t = path([spawn, ...r.stops, gap], 'spawn', id, i % 2 ? 1 : -1);
    if (i === 0) {
      t.legacy = true;
      t.camp = { x, z, radius, approachX: dirX, approachZ: dirZ, entranceX: gap.x, entranceZ: gap.z };
      t.spawn = { ...spawn, yaw: Math.atan2(-t.xs[14], -t.zs[14]) };
      t.stats = { length: t.length, lobes: t.lobes, minRadius: t.minR, camp: [x, z], crowFlies: Math.hypot(x, z) };
      t.distToCamp = (px, pz) => Math.hypot(px - x, pz - z);
    }
    if (id === 'military') {
      camp.field = { bearing: 65, halfAngle: 50, depth: 86, apexOffset: 13 };
      camp.fieldShape = makeField(camp.field, camp);
      fields.push(camp.fieldShape);
    }
    camps.push(camp);
  }
  for (const { from, to } of links) path([byStop[from], byStop[to]], from, to, 1);
  const byId = Object.fromEntries([...camps, ...stops].map(s => [s.id, s]));
  const net = assembleNetwork({ legacy: trails[0], trails, camps, byId, spawn, fields, playHalf: look.size / 2, t0, stops });
  net.spider = { routes, links };
  net.landmarks = planLandmarks(camps);
  const reserved = (x, z, r) => net.landmarks.some(p =>
    Math.abs(x - p.x) < 25 + r && Math.abs(z - p.z) < 25 + r && p.distance(x, z) < r);
  for (const method of ['intrudes', 'intrudesNew']) {
    const test = net[method];
    net[method] = (x, z, r) => reserved(x, z, r) || test(x, z, r);
  }
  net.legacy.intrudes = net.intrudes;
  return net;
}

function assembleNetwork({ legacy, trails, camps, byId, spawn, fields, playHalf, t0, stops = [] }) {
  const newTrails = trails.filter((t) => !t.legacy);
  const newCamps = camps.filter((c) => !c.legacy);
  const qn = { seg: 0, t: 0, dist: 0, cx: 0, cz: 0 };
  const intrudesTrail = (t, x, z, R) => {
    t.index.query(x, z, qn, true);
    if (qn.seg < 0) return false;
    const s = t.s[qn.seg] + (t.s[qn.seg + 1] - t.s[qn.seg]) * qn.t;
    return (t.legacy ? s > 3 : true) && qn.dist < t.halfWidthAt(s) + R;
  };
  const net = {
    legacy, trails, camps, byId, spawn, fields,
    field: fields[0] ?? null,
    playHalf,
    stats: {
      trails: trails.map((t) => ({ id: t.id, length: +t.length.toFixed(1), lobes: t.lobes ?? legacy.stats.lobes, minRadius: +(t.minR ?? legacy.stats.minRadius).toFixed(1) })),
      camps: camps.map((c) => ({ id: c.id, x: +c.x.toFixed(1), z: +c.z.toFixed(1), radius: +c.radius.toFixed(2) })),
      planMs: 0,
    },
    /** Any trail strip / camp clearing (R includes the caller's clearance). */
    intrudes(x, z, R) {
      if (stops.some(s => Math.hypot(x - s.x, z - s.z) < 7 + R)) return true;
      for (const c of camps) if (Math.hypot(x - c.x, z - c.z) < c.radius + R) return true;
      for (const t of trails) if (intrudesTrail(t, x, z, R)) return true;
      return false;
    },
    /** Only the features added after trail 1 / camp 1. */
    intrudesNew(x, z, R) {
      if (stops.some(s => Math.hypot(x - s.x, z - s.z) < 7 + R)) return true;
      for (const c of newCamps) if (Math.hypot(x - c.x, z - c.z) < c.radius + R) return true;
      for (const t of newTrails) if (intrudesTrail(t, x, z, R)) return true;
      return false;
    },
    /** Nearest centreline over every trail. */
    nearest(x, z) {
      let best = { dist: Infinity, s: 0, trail: null };
      for (const t of trails) {
        const r = t.nearest(x, z);
        if (r.dist < best.dist) best = { dist: r.dist, s: r.s, trail: t };
      }
      return best;
    },
  };
  net.stats.planMs = +(performance.now() - t0).toFixed(1);
  return net;
}

// ---------------------------------------------------------------- terrain shaping (all trails + camps)
/**
 * Flattens every camp clearing, then levels the ground across every trail in table order.
 * For trail 1 / camp 1 this is exactly trail.js shapeTerrainHeight (same math, same order); the
 * other features only touch heights within a few metres of themselves.
 */
export function shapeNetworkHeight(net, baseFn) {
  const levels = net.camps.map((c) => {
    let sum = 0, cnt = 0;
    for (let r = 0; r <= c.radius; r += 3) {
      const m = r === 0 ? 1 : Math.round((2 * Math.PI * r) / 3);
      for (let k = 0; k < m; k++) {
        const a = (k / m) * Math.PI * 2;
        sum += baseFn(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r); cnt++;
      }
    }
    c.level = sum / cnt;
    return c.level;
  });
  if (net.legacy) net.legacy.campLevel = net.camps.find((c) => c.legacy)?.level;
  const camps = net.camps;
  const campsFn = (x, z) => {
    let h = baseFn(x, z);
    for (let i = 0; i < camps.length; i++) {
      const c = camps[i];
      const w = 1 - smoothstep(c.radius * 0.88, c.radius + 9, Math.hypot(x - c.x, z - c.z));
      h = lerp(h, levels[i], w);
    }
    return h;
  };
  let fn = campsFn;
  for (const t of net.trails) {
    const prev = fn;
    const { xs, zs, n, s: sArr } = t;
    const raw = new Float64Array(n);
    for (let i = 0; i < n; i++) raw[i] = prev(xs[i], zs[i]);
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
    const q = { seg: 0, t: 0, dist: 0, cx: 0, cz: 0 };
    fn = (x, z) => {
      let h = prev(x, z);
      t.index.query(x, z, q, true);
      if (q.seg >= 0) {
        const s = sArr[q.seg] + q.t;
        const hw = t.halfWidthAt(s);
        const k = smoothstep(hw * 0.75, hw + 3.2, q.dist);
        if (k < 1) h = lerp(centre[q.seg] + (centre[q.seg + 1] - centre[q.seg]) * q.t, h, k);
      }
      return h;
    };
  }
  if (!net.landmarks) return fn;
  const pads = net.landmarks.map(p => ({ p, level: fn(p.x, p.z) }));
  return (x, z) => {
    let y = fn(x, z);
    for (const { p, level } of pads) {
      if (Math.abs(x - p.x) > 24 || Math.abs(z - p.z) > 24) continue;
      const d = p.distance(x, z);
      if (d < 6) {
        // Feather the approach into the clearing instead of terracing the path.
        const edge = Math.max(d, p.exit ? Math.hypot(x - p.x, z - p.z) - 12 : d);
        y = lerp(level, y, smoothstep(0, 6, edge));
      }
    }
    return y;
  };
}

// ---------------------------------------------------------------- dirt mask (all trails + camps)
/**
 * Same encoding as trail.js bakeTrailMask (R: signed distance to the dirt edge, G: distance to the
 * centreline, B: dirt strength), over the union of every trail + clearing (+ drag marks in the
 * killing field). The texel grid is the legacy grid extended by whole texels, so every texel trail 1
 * and camp 1 had keeps its exact position and value.
 */
export function bakeNetworkMask(net, texel = 0.15) {
  const legacy = net.legacy;
  const pad = 10;
  // ---- legacy box (identical arithmetic to bakeTrailMask) ----
  const lc = legacy.camp;
  let x0 = lc.x - lc.radius - pad, x1 = lc.x + lc.radius + pad;
  let z0 = lc.z - lc.radius - pad, z1 = lc.z + lc.radius + pad;
  for (let i = 0; i < legacy.n; i++) {
    x0 = Math.min(x0, legacy.xs[i] - pad); x1 = Math.max(x1, legacy.xs[i] + pad);
    z0 = Math.min(z0, legacy.zs[i] - pad); z1 = Math.max(z1, legacy.zs[i] + pad);
  }
  const W0 = Math.min(2048, Math.ceil((x1 - x0) / texel));
  const D0 = Math.min(2048, Math.ceil((z1 - z0) / texel));
  const sx = (x1 - x0) / W0, sz = (z1 - z0) / D0;
  // ---- union box, extended by whole legacy texels ----
  let ux0 = x0, ux1 = x1, uz0 = z0, uz1 = z1;
  for (const t of net.trails) {
    for (let i = 0; i < t.n; i++) {
      ux0 = Math.min(ux0, t.xs[i] - pad); ux1 = Math.max(ux1, t.xs[i] + pad);
      uz0 = Math.min(uz0, t.zs[i] - pad); uz1 = Math.max(uz1, t.zs[i] + pad);
    }
  }
  for (const c of net.camps) {
    ux0 = Math.min(ux0, c.x - c.radius - pad); ux1 = Math.max(ux1, c.x + c.radius + pad);
    uz0 = Math.min(uz0, c.z - c.radius - pad); uz1 = Math.max(uz1, c.z + c.radius + pad);
  }
  for (const p of net.landmarks ?? []) {
    ux0 = Math.min(ux0, p.x - 18); ux1 = Math.max(ux1, p.x + 18);
    uz0 = Math.min(uz0, p.z - 18); uz1 = Math.max(uz1, p.z + 18);
  }
  const drags = buildDragMarks(net);
  for (const d of drags) for (const p of d.pts) {
    ux0 = Math.min(ux0, p.x - 3); ux1 = Math.max(ux1, p.x + 3);
    uz0 = Math.min(uz0, p.z - 3); uz1 = Math.max(uz1, p.z + 3);
  }
  const kx0 = Math.max(0, Math.ceil((x0 - ux0) / sx)), kx1 = Math.max(0, Math.ceil((ux1 - x1) / sx));
  const kz0 = Math.max(0, Math.ceil((z0 - uz0) / sz)), kz1 = Math.max(0, Math.ceil((uz1 - z1) / sz));
  let W = W0 + kx0 + kx1, D = D0 + kz0 + kz1;
  if (W > 2048 || D > 2048) console.warn(`[world/network] dirt mask ${W}x${D} exceeds 2048 — clamped (edges lose dirt)`);
  W = Math.min(W, 2048); D = Math.min(D, 2048);
  const bx0 = x0 - kx0 * sx, bz0 = z0 - kz0 * sz;
  const bx1 = bx0 + W * sx, bz1 = bz0 + D * sz;

  const sd = new Float32Array(W * D).fill(6);
  const cd = new Float32Array(W * D).fill(4);
  const st = new Float32Array(W * D).fill(0);
  const reach = 6;
  // Texel centre coordinates must match the legacy ones bit-for-bit for legacy texels:
  // legacy x = x0 + (gi_legacy + 0.5) * sx with gi_legacy = gi - kx0. (bx0 + kx0*sx is not always
  // exactly x0 in floating point, so the formula above re-derives from x0.)
  const cx = (gi) => x0 + (gi - kx0 + 0.5) * sx;
  const cz = (gj) => z0 + (gj - kz0 + 0.5) * sz;
  const stamp = (t) => {
    const { xs, zs, s: sArr, n } = t;
    for (let i = 0; i < n - 1; i++) {
      const ax = xs[i], az = zs[i], ex = xs[i + 1] - ax, ez = zs[i + 1] - az;
      const l2 = ex * ex + ez * ez;
      const s0 = sArr[i], s1 = sArr[i + 1];
      const gi0 = Math.max(0, Math.floor((Math.min(ax, ax + ex) - reach - x0) / sx) + kx0);
      const gi1 = Math.min(W - 1, Math.ceil((Math.max(ax, ax + ex) + reach - x0) / sx) + kx0);
      const gj0 = Math.max(0, Math.floor((Math.min(az, az + ez) - reach - z0) / sz) + kz0);
      const gj1 = Math.min(D - 1, Math.ceil((Math.max(az, az + ez) + reach - z0) / sz) + kz0);
      for (let gj = gj0; gj <= gj1; gj++) {
        const z = cz(gj);
        for (let gi = gi0; gi <= gi1; gi++) {
          const x = cx(gi);
          let tt = l2 > 0 ? ((x - ax) * ex + (z - az) * ez) / l2 : 0;
          tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
          const d = Math.hypot(ax + ex * tt - x, az + ez * tt - z);
          const o = gj * W + gi;
          if (d < cd[o]) {
            const s = s0 + (s1 - s0) * tt;
            cd[o] = d;
            const v = d - t.halfWidthAt(s);
            if (v < sd[o]) sd[o] = v;
            st[o] = t.strengthAt(s);
          }
        }
      }
    }
  };
  for (const t of net.trails) stamp(t);

  // Trampled-earth camp patches with wobbly edges (camp 1: the legacy seed and shape).
  net.camps.forEach((c, ci) => {
    const rng = mulberry32(c.legacy ? 4242 : 4242 + 97 * (ci + 1));
    const ph = [rng() * 6.28, rng() * 6.28, rng() * 6.28];
    const scale = c.legacy ? 0.8 : 0.86;
    const patchR = (a) => c.radius * scale + 1.1 * Math.sin(3 * a + ph[0]) + 0.7 * Math.sin(5 * a + ph[1]) + 0.4 * Math.sin(9 * a + ph[2]);
    const cr = c.radius + 4;
    const ci0 = Math.max(0, Math.floor((c.x - cr - x0) / sx) + kx0), ci1 = Math.min(W - 1, Math.ceil((c.x + cr - x0) / sx) + kx0);
    const cj0 = Math.max(0, Math.floor((c.z - cr - z0) / sz) + kz0), cj1 = Math.min(D - 1, Math.ceil((c.z + cr - z0) / sz) + kz0);
    for (let gj = cj0; gj <= cj1; gj++) {
      const z = cz(gj);
      for (let gi = ci0; gi <= ci1; gi++) {
        const x = cx(gi);
        const dx = x - c.x, dz = z - c.z;
        const v = Math.hypot(dx, dz) - patchR(Math.atan2(dz, dx));
        const o = gj * W + gi;
        if (v < sd[o]) sd[o] = v;
        if (v < 2) { st[o] = 1; cd[o] = Math.max(cd[o], smoothstep(2, -3, v) * 4); }
      }
    }
  });

  // Worn earth under the outbuildings, bunker aprons and access paths.
  for (const p of net.landmarks ?? []) {
    const i0 = Math.max(0, Math.floor((p.x - 26 - bx0) / sx)), j0 = Math.max(0, Math.floor((p.z - 26 - bz0) / sz));
    for (let j = j0; j < D && cz(j) < p.z + 26; j++) {
      for (let i = i0; i < W && cx(i) < p.x + 26; i++) {
        const v = p.distance(cx(i), cz(j)) + 0.6;
        if (v >= 2) continue;
        const o = j * W + i;
        sd[o] = Math.min(sd[o], v);
        st[o] = 1;
      }
    }
  }

  // Drag marks in the killing field: faint, narrow scuffs where felled trunks were hauled to camp.
  for (const dm of drags) {
    const pts = dm.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i].x, az = pts[i].z, ex = pts[i + 1].x - ax, ez = pts[i + 1].z - az;
      const l2 = ex * ex + ez * ez;
      const r = 1.6;
      const gi0 = Math.max(0, Math.floor((Math.min(ax, ax + ex) - r - x0) / sx) + kx0);
      const gi1 = Math.min(W - 1, Math.ceil((Math.max(ax, ax + ex) + r - x0) / sx) + kx0);
      const gj0 = Math.max(0, Math.floor((Math.min(az, az + ez) - r - z0) / sz) + kz0);
      const gj1 = Math.min(D - 1, Math.ceil((Math.max(az, az + ez) + r - z0) / sz) + kz0);
      for (let gj = gj0; gj <= gj1; gj++) {
        const z = cz(gj);
        for (let gi = gi0; gi <= gi1; gi++) {
          const x = cx(gi);
          let tt = l2 > 0 ? ((x - ax) * ex + (z - az) * ez) / l2 : 0;
          tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
          const d = Math.hypot(ax + ex * tt - x, az + ez * tt - z);
          const o = gj * W + gi;
          const v = d - dm.halfW;
          if (v < sd[o] && st[o] < 0.5) {
            sd[o] = v;
            const fade = dm.strength * (0.55 + 0.45 * Math.sin((i + tt) * 0.9 + dm.phase));
            st[o] = Math.max(st[o], fade);
            cd[o] = Math.min(cd[o], 4);
          }
        }
      }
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
  // Legacy shader mapping: uv = (xz - min) / (max - min). Keep the same expression so legacy texels map
  // identically: max - min = W * sx exactly enough (float32 in the shader anyway).
  const box = new THREE.Vector4(bx0, bz0, 1 / (bx1 - bx0), 1 / (bz1 - bz0));
  return {
    texture, box, width: W, depth: D, drags,
    legacyGrid: { x0, z0, sx, sz, kx0, kz0, W0, D0 },
    sdAt(x, z) {
      const gi = Math.floor((x - x0) / sx) + kx0, gj = Math.floor((z - z0) / sz) + kz0;
      if (gi < 0 || gj < 0 || gi >= W || gj >= D) return 6;
      return sd[gj * W + gi];
    },
  };
}

/** Drag-mark polylines: from inside the killing field back toward the emplacement. */
function buildDragMarks(net) {
  const out = [];
  for (const c of net.camps) {
    const f = c.fieldShape;
    if (!f) continue;
    const rng = mulberry32(5150 + Math.round(c.x * 7 + c.z * 13));
    for (let k = 0; k < 9; k++) {
      const a = f.bearing + (rng() * 2 - 1) * f.halfAngle * 0.8;
      const d0 = 14 + rng() * 10, d1 = d0 + 22 + rng() * 30;
      const pts = [];
      const wob = (rng() - 0.5) * 0.25, ph = rng() * 6;
      for (let d = d0; d <= d1; d += 1.5) {
        const aa = a + wob * Math.sin(d * 0.08 + ph);
        pts.push({ x: f.apex.x + Math.cos(aa) * d, z: f.apex.z + Math.sin(aa) * d });
      }
      out.push({ pts, halfW: 0.28 + rng() * 0.18, strength: 0.45 + rng() * 0.25, phase: rng() * 6 });
    }
  }
  return out;
}

// ---------------------------------------------------------------- runtime trail views
/** A reversed read-only view of a trail API object (for bidirectional connectors). */
export function reverseTrailView(t, getHeightAt) {
  const L = t.length;
  return {
    id: t.id, from: t.to, to: t.from, reversed: true, of: t,
    lanterns: (t.lanterns ?? []).map(p => ({ ...p, s: L - p.s })).reverse(),
    points: [...t.points].reverse(), length: L, width: t.width,
    sample(s) {
      const p = t.sample(L - s);
      return { x: p.x, y: p.y ?? getHeightAt(p.x, p.z), z: p.z, dirX: -p.dirX, dirZ: -p.dirZ };
    },
    closest(x, z) { const c = t.closest(x, z); return { s: L - c.s, dist: c.dist }; },
  };
}
