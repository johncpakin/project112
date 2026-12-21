/** Free ground a zombie may rise from: nothing solid, not in a tent or behind a bunker, with a way to the squad. */
export const openGround = (zombies, x, z, r) => !zombies.isBlocked?.(x, z, r) && zombies.canSpawn?.(x, z, r) !== false;

// A small walkability grid for the cluttered clearing. Most chases have a
// straight approach. Only search when a tent, drum or the machine blocks it.
// Each route search reuses the same queue and parent array.
export function createCampRoutes(camp, zombies, step = 0.75) {
  const half = Math.ceil(camp.radius / step) + 2, side = 2 * half + 1;
  const count = side * side, cx = camp.position.x, cz = camp.position.z;
  const walk = new Uint8Array(count), parent = new Int32Array(count), queue = new Int32Array(count);
  const X = i => cx + (i % side - half) * step;
  const Z = i => cz + (Math.floor(i / side) - half) * step;
  // Keep a blocked border so the four neighbour offsets cannot wrap.
  for (let i = side; i < count - side; i++) {
    if (i % side && i % side !== side - 1) walk[i] = !zombies.isBlocked(X(i), Z(i), 0.46);
  }
  const offsets = [1, -1, side, -side];
  return function route(pos, tx, tz, radius, range, out) {
    const dx = tx - pos.x, dz = tz - pos.z, d = Math.hypot(dx, dz);
    // Stop short of the target's own collider. A zombie touching a wall
    // can still walk away from it (allow for contact rounding at the start).
    const clear = (x, z) => zombies.pathClear(pos.x, pos.z, x, z, radius - 0.01);
    const k = Math.max(0, 1 - (range - 0.12) / (d || 1));
    if (clear(pos.x + dx * k, pos.z + dz * k)) {
      out.x = tx; out.z = tz;
      return true;
    }
    const col = half + Math.round((pos.x - cx) / step), row = half + Math.round((pos.z - cz) / step);
    if (col < 1 || col >= side - 1 || row < 1 || row >= side - 1) return false;
    const start = row * side + col;
    parent.fill(-1);
    parent[start] = start; queue[0] = start;
    let tail = 1, best = start, distance = d * d;
    for (let head = 0; head < tail; head++) {
      const i = queue[head];
      const dist = (X(i) - tx) ** 2 + (Z(i) - tz) ** 2;
      if (dist < distance) { best = i; distance = dist; }
      if (distance < range * range) break;
      for (const delta of offsets) {
        const j = i + delta;
        if (!walk[j] || parent[j] !== -1) continue;
        parent[j] = i;
        queue[tail++] = j;
      }
    }
    // Look as far along the path as the body can actually travel.
    for (let i = best; i !== start; i = parent[i]) {
      if (!clear(X(i), Z(i))) continue;
      out.x = X(i); out.z = Z(i);
      return true;
    }
    return false;
  };
}
