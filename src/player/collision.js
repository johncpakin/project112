// Static circle colliders ({x, z, radius}) in a uniform spatial hash.
// Built lazily on first query and rebuilt only if the colliders array changes
// (new reference or different length), so thousands of trees cost one build.

import { PLAYER as P } from './config.js';

// Only scatter rocks and fallen logs supply tops. Buildings, barricades,
// trees and the lodge's passAbove rules keep their original collision.
const canStep = (c, y) => c.walkTop != null &&
  (c.walkTop - c.base <= P.stepHeight || y >= c.walkTop - P.mantleReach);

export function createColliderGrid(getColliders, { cellSize = 4, padding = 0.5 } = {}) {
  let cells = new Map();
  let builtFrom = null;
  let builtLength = -1;
  const empty = [];

  // (kept inside V8's small-integer range: a key above 2^30 is a heap-allocated number on every lookup)
  const key = (ix, iz) => (ix + 8192) * 16384 + (iz + 8192);

  function build(list) {
    cells = new Map();
    for (const c of list) {
      const r = c.radius + padding;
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

  // Colliders whose (radius + padding) overlaps the cell containing (x, z).
  // Valid for query circles with radius <= padding.
  function query(x, z) {
    ensure();
    return cells.get(key(Math.floor(x / cellSize), Math.floor(z / cellSize))) || empty;
  }

  function support(pos, r, terrain, footY) {
    let height = terrain;
    for (const c of query(pos.x, pos.z)) {
      if (c.disabled || !canStep(c, footY)) continue;
      const reach = c.radius + r;
      const d2 = (pos.x - c.x) ** 2 + (pos.z - c.z) ** 2;
      if (d2 >= reach ** 2) continue;
      // Round over the crown. Keep the lip of a tall rock within reach
      // until the feet leave it so the next substep can't eject the player.
      const edge = c.walkTop - c.base <= P.stepHeight ? terrain : c.walkTop - P.mantleReach;
      height = Math.max(height, c.walkTop + (edge - c.walkTop) * d2 / (reach ** 2));
    }
    return height;
  }

  /**
   * Push a circle at pos (x/z) of radius r out of all colliders, sliding velocity
   * along their surfaces. Mutates pos and vel (THREE.Vector3-like). Returns true on contact.
   */
  function resolve(pos, vel, r, iterations = 2) {
    let hit = false;
    for (let it = 0; it < iterations; it++) {
      let moved = false;
      const list = query(pos.x, pos.z);
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (c.disabled || (vel && canStep(c, pos.y)) || (c.passAbove != null && pos.y >= c.passAbove)) continue;
        const dx = pos.x - c.x, dz = pos.z - c.z;
        const min = c.radius + r;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        let d = Math.sqrt(d2), nx, nz;
        if (d < 1e-5) { nx = 1; nz = 0; d = 0; } else { nx = dx / d; nz = dz / d; }
        const push = min - d;
        pos.x += nx * push;
        pos.z += nz * push;
        if (vel) {
          const vn = vel.x * nx + vel.z * nz;
          if (vn < 0) { vel.x -= vn * nx; vel.z -= vn * nz; }
        }
        moved = hit = true;
      }
      if (!moved) break;
    }
    return hit;
  }

  return { query, support, resolve, rebuild: () => { builtFrom = null; } };
}
