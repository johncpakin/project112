// Spatial hash over world.colliders ({x, z, radius}) for zombie steering + collision.
// Same idea as the player's grid, but with a larger padding so one cell lookup returns every
// collider within `padding` of the query point (used for look-ahead avoidance).
// Rebuilt automatically if world.colliders is replaced or changes length (streamed worlds).

/** Low rocks and logs are walked over like the player does (src/player/collision.js). Taller tops are walls. */
export const STEP_HEIGHT = 0.65;
export const canStep = c => c.walkTop != null && c.walkTop - c.base <= STEP_HEIGHT;

export function createZombieColliderGrid(getColliders, { cellSize = 4, padding = 2.6 } = {}) {
  let cells = new Map();
  let builtFrom = null;
  let builtLength = -1;
  const empty = [];
  // (kept inside V8's small-integer range: a key above 2^30 is a heap-allocated number on every lookup)
  const key = (ix, iz) => (ix + 8192) * 16384 + (iz + 8192);

  function build(list) {
    cells = new Map();
    for (const c of list) {
      if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const r = (c.radius || 0) + padding;
      const x0 = Math.floor((c.x - r) / cellSize), x1 = Math.floor((c.x + r) / cellSize);
      const z0 = Math.floor((c.z - r) / cellSize), z1 = Math.floor((c.z + r) / cellSize);
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          const k = key(ix, iz);
          let cell = cells.get(k);
          if (!cell) cells.set(k, (cell = []));
          cell.push(c);
        }
      }
    }
    builtFrom = list;
    builtLength = list.length;
  }

  function ensure() {
    const list = getColliders() || empty;
    if (list !== builtFrom || list.length !== builtLength) build(list);
  }

  /** Colliders whose (radius + padding) circle covers the cell of (x, z). */
  function query(x, z) {
    ensure();
    return cells.get(key(Math.floor(x / cellSize), Math.floor(z / cellSize))) || empty;
  }

  /**
   * Push circle (pos.x/pos.z, r) out of colliders. Mutates pos. Returns true on contact.
   * Anything low enough to step on is ignored unless `all` (placing a spawn).
   */
  function resolve(pos, r, iterations = 2, all = false) {
    let hit = false;
    for (let it = 0; it < iterations; it++) {
      let moved = false;
      const list = query(pos.x, pos.z);
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.disabled || (!all && canStep(c))) continue;
        const dx = pos.x - c.x, dz = pos.z - c.z;
        const min = c.radius + r;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2);
        const nx = d > 1e-5 ? dx / d : 1, nz = d > 1e-5 ? dz / d : 0;
        pos.x += nx * (min - d);
        pos.z += nz * (min - d);
        moved = hit = true;
      }
      if (!moved) break;
    }
    return hit;
  }

  /** Ground height for a body of radius r at (x, z): `terrain`, or the rounded top of a low rock or log. */
  function support(x, z, r, terrain) {
    let height = terrain;
    const list = query(x, z);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.walkTop == null || c.disabled || !canStep(c)) continue;
      const reach = c.radius + r;
      const d2 = (x - c.x) ** 2 + (z - c.z) ** 2;
      if (d2 >= reach * reach) continue;
      height = Math.max(height, c.walkTop + (terrain - c.walkTop) * d2 / (reach * reach));
    }
    return height;
  }

  /** True if a circle at (x, z) of radius r overlaps any collider, low ones included. */
  function blocked(x, z, r) {
    const list = query(x, z);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.disabled) continue;
      const dx = x - c.x, dz = z - c.z, m = c.radius + r;
      if (dx * dx + dz * dz < m * m) return true;
    }
    return false;
  }

  /** True if a circle of radius r can sweep from (ax, az) to (bx, bz) without touching a wall (low rocks and logs are stepped over). */
  function segmentClear(ax, az, bx, bz, r) {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(len / Math.max(0.5, padding - r)));
    const l2 = len * len || 1e-9;
    for (let s = 0; s <= steps; s++) {
      const list = query(ax + (dx * s) / steps, az + (dz * s) / steps);
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.disabled || canStep(c)) continue;
        const t = Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.z - az) * dz) / l2));
        const ex = ax + dx * t - c.x, ez = az + dz * t - c.z;
        const m = c.radius + r;
        if (ex * ex + ez * ez < m * m) return false;
      }
    }
    return true;
  }

  return { query, resolve, support, blocked, segmentClear, padding, rebuild: () => { builtFrom = null; } };
}
