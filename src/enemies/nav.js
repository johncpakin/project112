// Shared path finding for the horde. One flow field per hunted player: a cost-to-player map of the 128 m
// around them on 0.5 m cells, so any number of zombies route around tents, bunkers and fences for one search.
// The search is sliced over frames and swapped in when complete. Nothing is allocated after a field exists.
// Low rocks and logs (grid.js canStep) are walkable at a surcharge. Everything taller is a wall.
// The same cells answer "can something standing here walk to the players?" for spawn placement.
import { canStep } from './grid.js';

export const NAV = {
  cell: 0.5,
  clearance: 0.36,      // m between a wall and a cell centre: the regular zombie's radius
  popsPerFrame: 9000,   // cells settled per frame while a field refreshes (a full field is 65,536)
  refresh: 0.2,         // s between refreshes for a moving player
  stepCost: 25,         // extra cost of entering a cell that has to be climbed over (10 = one plain cell)
  lookCells: [14, 9, 5, 2],
};
const W = 256, CELLS = W * W, FAR = 65535, BUCKETS = 64;
const STEP = [1, -1, W, -W, W + 1, W - 1, -W + 1, -W - 1];
const COST = [10, 10, 10, 10, 14, 14, 14, 14];
const DX = [1, -1, 0, 0, 1, -1, 1, -1], DZ = [0, 0, 1, -1, 1, 1, -1, -1];

export function createNav(world, grid) {
  const { cell } = NAV;
  const n = Math.ceil((world.size ?? 400) / cell), half = n * cell / 2;
  const walls = new Uint8Array(n * n), low = new Uint8Array(n * n);
  let source = null, length = -1, version = 0, land = null;
  let gates = [], gateState = [];
  const fields = [];
  // Scratch for the one search in progress: bucket queue as intrusive doubly linked lists.
  const next = new Int32Array(CELLS), prev = new Int32Array(CELLS), head = new Int32Array(BUCKETS);
  let job = null, cost = 0, left = 0;
  const trailI = new Int32Array(32), trailJ = new Int32Array(32);   // cells down the slope from the asking zombie

  const cellOf = v => Math.floor((v + half) / cell);
  const centre = i => (i + 0.5) * cell - half;
  const inside = (i, j) => i >= 0 && j >= 0 && i < n && j < n;

  function stamp(c, add) {
    const map = canStep(c) ? low : walls;
    const r = c.radius + NAV.clearance;
    const i0 = Math.max(0, cellOf(c.x - r)), i1 = Math.min(n - 1, cellOf(c.x + r));
    const j0 = Math.max(0, cellOf(c.z - r)), j1 = Math.min(n - 1, cellOf(c.z + r));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if ((centre(i) - c.x) ** 2 + (centre(j) - c.z) ** 2 < r * r) map[j * n + i] += add;
    }
  }

  function refresh() {
    const list = world.colliders ?? [];
    if (list !== source || list.length !== length) {
      source = list; length = list.length;
      walls.fill(0); low.fill(0);
      gates = []; gateState = [];
      for (const c of list) {
        if (!Number.isFinite(c?.x) || !Number.isFinite(c.z)) continue;
        if (c.disabled !== undefined) { gates.push(c); gateState.push(!c.disabled); }
        if (!c.disabled) stamp(c, 1);
      }
      land = null;
      version++;
      return;
    }
    // Barricades keep their collider and flip `disabled`.
    let changed = false;
    for (let k = 0; k < gates.length; k++) {
      if (gateState[k] === !gates[k].disabled) continue;
      gateState[k] = !gates[k].disabled;
      stamp(gates[k], gateState[k] ? 1 : -1);
      changed = true;
    }
    if (changed) version++;
  }

  // ------------------------------------------------------------------ search
  function push(k, d) {
    const b = d % BUCKETS, h = head[b];
    next[k] = h; prev[k] = -1;
    if (h >= 0) prev[h] = k;
    head[b] = k;
    left++;
  }
  function pull(k, d) {
    const a = prev[k], b = next[k];
    if (a >= 0) next[a] = b; else head[d % BUCKETS] = b;
    if (b >= 0) prev[b] = a;
    left--;
  }

  function begin(f) {
    const p = f.target.position;
    f.age = 0; f.version = version;
    f.px = p.x; f.pz = p.z;
    f.bi = cellOf(p.x) - W / 2; f.bj = cellOf(p.z) - W / 2;
    const dist = f.back;
    dist.fill(FAR);
    head.fill(-1);
    cost = left = 0;
    job = f;
    // Hugging a wall can put the player's own cell inside it. Start only from cells that see them, so the
    // far side of a tent wall never counts as beside them.
    for (let reach = 0; reach <= 3 && !left; reach++) {
      for (let dj = -reach; dj <= reach; dj++) for (let di = -reach; di <= reach; di++) {
        const i = W / 2 + di, j = W / 2 + dj, wi = f.bi + i, wj = f.bj + j;
        if (!inside(wi, wj) || walls[wj * n + wi]) continue;
        if (reach && !grid.segmentClear(p.x, p.z, centre(wi), centre(wj), 0.05)) continue;
        const k = j * W + i, d = Math.round(Math.hypot(di, dj) * 10);
        if (dist[k] !== FAR) continue;
        dist[k] = d;
        push(k, d);
      }
    }
  }

  /** Settle up to `pops` cells. Swaps the field in and returns true once it is complete. */
  function advance(pops) {
    const f = job, dist = f.back, { bi, bj } = f;
    while (left && pops > 0) {
      let k = head[cost % BUCKETS];
      if (k < 0) { cost++; continue; }
      pull(k, cost);
      pops--;
      const i = k % W, j = (k - i) / W;
      if (i < 1 || j < 1 || i > W - 2 || j > W - 2) continue;
      const base = (bj + j) * n + bi + i;
      for (let e = 0; e < 8; e++) {
        const wi = bi + i + DX[e], wj = bj + j + DZ[e];
        if (wi < 0 || wj < 0 || wi >= n || wj >= n) continue;
        const w = wj * n + wi;
        // Never cut the corner of a wall.
        if (walls[w] || (e > 3 && (walls[base + DX[e]] || walls[base + DZ[e] * n]))) continue;
        const q = k + STEP[e], d = cost + COST[e] + (low[w] ? NAV.stepCost : 0), old = dist[q];
        if (d >= old) continue;
        if (old !== FAR) pull(q, old);
        dist[q] = d;
        push(q, d);
      }
    }
    if (left) return false;
    f.back = f.front; f.front = dist;
    f.i = bi; f.j = bj;
    f.ready = true;
    job = null;
    return true;
  }

  function fieldFor(target) {
    let f = null;
    for (const x of fields) if (x.target === target) { f = x; break; }
    if (!f) {
      // Reuse the field of a player who left before growing the pool.
      f = fields.find(x => x.idle > 5 && x !== job);
      if (!f) fields.push(f = { front: new Uint16Array(CELLS), back: new Uint16Array(CELLS) });
      Object.assign(f, { target, ready: false, idle: 0, age: 1e9, version: -1, i: 0, j: 0, bi: 0, bj: 0, px: 0, pz: 0 });
    }
    f.idle = 0;
    return f;
  }

  function update(dt) {
    let stale = null;
    for (const f of fields) {
      f.idle += dt; f.age += dt;
      if (f === job || f.idle > 1) continue;
      const p = f.target.position;
      if (f.ready && f.age < NAV.refresh) continue;
      if (f.ready && f.version === version && Math.hypot(p.x - f.px, p.z - f.pz) < cell && f.age < 1) continue;
      if (!stale || f.age > stale.age) stale = f;
    }
    if (!job && stale) {
      refresh();
      begin(stale);
    }
    if (job) advance(NAV.popsPerFrame);
  }

  // ------------------------------------------------------------------ queries
  const at = (f, i, j) => {
    i -= f.i; j -= f.j;
    return i < 1 || j < 1 || i > W - 2 || j > W - 2 ? FAR : f.front[j * W + i];
  };

  /**
   * Next point for a body at pos walking to `target` (a player). Writes out.x / out.z, sets out.direct when the
   * way is straight. False while no field covers pos, or no path exists: steer as before.
   */
  function toward(target, pos, radius, out) {
    const f = fieldFor(target), p = target.position;
    if (!f.ready) return false;
    const r = radius - 0.03;
    const d = Math.hypot(p.x - pos.x, p.z - pos.z);
    // Stop the sweep short of the player, who may be touching a wall.
    const k = Math.max(0, 1 - 0.7 / (d || 1));
    if (d < 12 && grid.segmentClear(pos.x, pos.z, pos.x + (p.x - pos.x) * k, pos.z + (p.z - pos.z) * k, r)) {
      out.x = p.x; out.z = p.z; out.direct = true;
      return true;
    }
    let i = cellOf(pos.x), j = cellOf(pos.z), best = at(f, i, j);
    out.direct = false;
    if (best === FAR) {
      // Touching a wall: its margin covers this cell. Take the best open cell beside us.
      let bi = i, bj = j;
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const v = at(f, i + di, j + dj);
        if (v === FAR || v + 12 * Math.hypot(di, dj) >= best) continue;
        if (!grid.segmentClear(pos.x, pos.z, centre(i + di), centre(j + dj), 0.08)) continue;
        best = v + 12 * Math.hypot(di, dj); bi = i + di; bj = j + dj;
      }
      if (best === FAR) return false;
      i = bi; j = bj;
      out.x = centre(i); out.z = centre(j);
      best = at(f, i, j);
    }
    // Follow the slope, then aim for the furthest cell along it with a clear sweep.
    let steps = NAV.lookCells[0];
    for (let s = 1; s <= steps; s++) {
      let e = -1;
      for (let q = 0; q < 8; q++) {
        const v = at(f, i + DX[q], j + DZ[q]);
        if (v >= best || (q > 3 && (at(f, i + DX[q], j) === FAR || at(f, i, j + DZ[q]) === FAR))) continue;
        best = v; e = q;
      }
      if (e < 0) { steps = s - 1; break; }
      i += DX[e]; j += DZ[e];
      trailI[s] = i; trailJ[s] = j;
    }
    if (!steps) { out.x = p.x; out.z = p.z; return d < 1.5; }
    for (let look = 0; look < NAV.lookCells.length; look++) {
      const s = Math.min(steps, NAV.lookCells[look]);
      const x = centre(trailI[s]), z = centre(trailJ[s]);
      if (!grid.segmentClear(pos.x, pos.z, x, z, r)) continue;
      out.x = x; out.z = z;
      return true;
    }
    out.x = centre(trailI[1]); out.z = centre(trailJ[1]);
    return true;
  }

  /** Flood the walkable land once from where the squad starts (barricades count as open: they break). */
  function mapLand() {
    refresh();
    for (let k = 0; k < gates.length; k++) if (gateState[k]) stamp(gates[k], -1);
    land = new Uint8Array(n * n);
    const queue = new Int32Array(n * n);
    const s = world.spawn ?? { x: 0, z: 0 };
    const si = cellOf(s.x), sj = cellOf(s.z);
    let tail = 0;
    for (let r = 0; r < 20 && !tail; r++) for (let j = sj - r; j <= sj + r && !tail; j++) for (let i = si - r; i <= si + r; i++) {
      if (!inside(i, j) || walls[j * n + i]) continue;
      land[j * n + i] = 1; queue[tail++] = j * n + i;
      break;
    }
    for (let h = 0; h < tail; h++) {
      const k = queue[h], i = k % n;
      for (const q of [i ? k - 1 : -1, i < n - 1 ? k + 1 : -1, k - n, k + n]) {
        if (q < 0 || q >= n * n || land[q] || walls[q]) continue;
        land[q] = 1; queue[tail++] = q;
      }
    }
    for (let k = 0; k < gates.length; k++) if (gateState[k]) stamp(gates[k], 1);
  }

  /** Could a zombie standing here walk to the squad? */
  function reachable(x, z) {
    refresh();
    if (!land) mapLand();
    const i = cellOf(x), j = cellOf(z);
    return inside(i, j) && !!land[j * n + i];
  }

  /** Walls close on most sides: a tent, a cabin, the gap behind stacked crates. */
  function enclosed(x, z, reach = 2.4) {
    let hits = 0;
    for (let a = 0; a < 8; a++) {
      if (!grid.segmentClear(x, z, x + Math.sin(a * Math.PI / 4) * reach, z + Math.cos(a * Math.PI / 4) * reach, 0.05)) hits++;
    }
    return hits >= 5;
  }

  return {
    update, toward, reachable, enclosed,
    /** Walking distance (m) to a player whose field is ready, or Infinity. */
    distance(target, x, z) {
      const f = fieldFor(target), v = f.ready ? at(f, cellOf(x), cellOf(z)) : FAR;
      return v === FAR ? Infinity : v / 10 * cell;
    },
    /** Finish the pending search now (tests, first frame of an encounter). */
    settle(target) { refresh(); const f = fieldFor(target); if (job) advance(Infinity); begin(f); advance(Infinity); },
    stats: () => ({ fields: fields.length, cells: n * n, building: !!job }),
  };
}
