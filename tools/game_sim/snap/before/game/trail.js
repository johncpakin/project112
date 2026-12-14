// Trail + camp access. Uses world.trail / world.camp (docs/PLAN.md "Stage 5") when the world
// provides them; otherwise builds a DEV FALLBACK (a winding polyline from the spawn ~110 m away with
// the same interface) so the game flow can be developed and tested without the real trail.
// The fallback is bypassed automatically as soon as world.trail / world.camp exist.
import * as THREE from 'three';

/** Polyline helper with the world.trail interface: { points, length, width, sample(s), closest(x, z) }. */
export function createPolyTrail(points, width = 3) {
  const n = points.length;
  const cum = new Float32Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  const length = cum[n - 1];

  function sample(s) {
    s = Math.max(0, Math.min(length, s));
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const a = points[lo], b = points[hi];
    const seg = cum[hi] - cum[lo] || 1;
    const t = (s - cum[lo]) / seg;
    const dx = b.x - a.x, dz = b.z - a.z, dl = Math.hypot(dx, dz) || 1;
    return { x: a.x + dx * t, y: a.y + (b.y - a.y) * t, z: a.z + dz * t, dirX: dx / dl, dirZ: dz / dl };
  }

  function closest(x, z) {
    let best = Infinity, bs = 0;
    for (let i = 0; i < n - 1; i++) {
      const a = points[i], b = points[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const l2 = dx * dx + dz * dz || 1e-9;
      let t = ((x - a.x) * dx + (z - a.z) * dz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = a.x + dx * t - x, pz = a.z + dz * t - z;
      const d2 = px * px + pz * pz;
      if (d2 < best) { best = d2; bs = cum[i] + (cum[i + 1] - cum[i]) * t; }
    }
    return { s: bs, dist: Math.sqrt(best) };
  }

  return { points, length, width, sample, closest };
}

// ------------------------------------------------------------------ DEV FALLBACK (bypassed once world.trail/camp ship)
const heightFn = (world) => (x, z) => { const h = world.getHeightAt?.(x, z); return Number.isFinite(h) ? h : 0; };

function buildFallbackTrail(world) {
  const sp = world.spawn ?? world.spawnPoint ?? { x: 0, z: 0, yaw: 0 };
  const yaw = sp.yaw ?? 0;
  // forward = camera forward at spawn yaw: (-sin yaw, -cos yaw); right = (cos yaw, -sin yaw)
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const H = heightFn(world);
  const L = 110, pts = [];
  for (let s = 0; s <= L; s += 1) {
    const lat = 9 * Math.sin(s / 17) + 4 * Math.sin(s / 7.3 + 1.1) * Math.min(1, s / 20);
    const x = (sp.x ?? 0) + fx * s + rx * lat, z = (sp.z ?? 0) + fz * s + rz * lat;
    pts.push(new THREE.Vector3(x, H(x, z), z));
  }
  return createPolyTrail(pts, 3);
}

function buildFallbackCamp(world, trail) {
  const H = heightFn(world);
  const end = trail.sample(trail.length);
  const cx = end.x + end.dirX * 12, cz = end.z + end.dirZ * 12;
  return {
    position: new THREE.Vector3(cx, H(cx, cz), cz),
    radius: 11,
    triggerRadius: 14,
    fire: new THREE.Vector3(cx, H(cx, cz), cz),
  };
}

/**
 * Returns { trail, camp, fallback } — the world's real ones when present, else the dev fallback.
 * Getters re-check the world every access, so the real ones win automatically once they exist.
 */
export function resolveTrailAndCamp(world) {
  let fbTrail = null, fbCamp = null;
  const api = {
    get trail() { return world.trail ?? (fbTrail ??= buildFallbackTrail(world)); },
    get camp() { return world.camp ?? (fbCamp ??= buildFallbackCamp(world, api.trail)); },
    get fallback() { return !world.trail || !world.camp; },
  };
  return api;
}
