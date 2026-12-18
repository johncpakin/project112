import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, Vector3 as V } from 'three';

// Tileable grain for the planks, using the camp batch's projected UVs.
function timberGrain(rng) {
  const n = 256, pixels = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x * Math.PI * 2 / n, v = y * Math.PI * 2 / n;
      const bend = Math.sin(2 * u + Math.sin(v * 4)) + 0.32 * Math.cos(5 * u - v);
      const grain = Math.sin(34 * v + bend) + 0.65 * Math.cos(71 * v + bend * 2);
      const value = 137 + 31 * grain + 20 * Math.sin(9 * v + bend) + 46 * rng();
      const i = (y * n + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
      pixels[i + 3] = 255;
    }
  }
  const texture = new DataTexture(pixels, n, n);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.generateMipmaps = true;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Local +Z faces the trail. The wood store fills the space under the loft,
// so actors, loot and bodies can all use the same single-valued floor.
export function buildLodge({ group, world, box, solid, beam, lamp, lane, col, rng,
  dark, board, pale, metal, stone, rust, amber, red }) {
  const grain = timberGrain(rng);
  for (const m of [board, pale, dark]) m.map = grain;
  const front = 4, back = -9, wall = 7, lip = -6, rail = -4.2, rise = 2.6;
  const left = 2, right = -3.3;
  const origin = group.position, yaw = group.rotation.y;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const localX = (x, z) => cos * (x - origin.x) - sin * (z - origin.z);
  const localZ = (x, z) => sin * (x - origin.x) + cos * (z - origin.z);
  function inside(p, margin = 0) {
    const z = localZ(p.x, p.z);
    return z < front - margin && z > back + margin && Math.abs(localX(p.x, p.z)) < wall - margin;
  }
  function heightAt(x, z) {
    const v = localZ(x, z);
    if (v >= front || v <= back) return;
    const u = localX(x, z);
    if (Math.abs(u) >= wall) return;
    const ramp = u < rail ? Math.max(0, v / lip) : 0;
    return origin.y + 0.05 + rise * (v <= lip ? 1 : ramp);
  }

  // Lap siding, stone footings, recessed headers and low broken-out sills.
  function facade(side, at, start, end, opening, width, sill, top) {
    function span(a, b, y, h, depth, m, offset = 0) {
      if (side) box(m, at + offset, y, (a + b) / 2, depth, h, b - a);
      else box(m, (a + b) / 2, y, at + offset, b - a, h, depth);
    }
    const lo = opening - width / 2, hi = opening + width / 2;
    for (const [a, b] of [[start, lo], [hi, end]]) {
      if (side) solid(at, (a + b) / 2, 0.32, b - a);
      else solid((a + b) / 2, at, b - a, 0.32);
      span(a, b, 0.19, 0.42, 0.42, stone);
    }
    for (let i = 1; i < 24; i++) {
      const y = 0.12 + 0.25 * i, m = i % 6 === 0 ? dark : board;
      const d = 0.29 + 0.04 * rng();
      if (y < top) {
        span(start, lo, y, 0.246, d, m);
        span(hi, end, y, 0.246, d, m);
      } else span(start, end, y, 0.246, d, m);
    }
    for (const x of [lo, hi]) span(x - 0.11, x + 0.11, 1.52, 3.04, 0.51, pale);
    span(lo - 0.33, hi + 0.33, top, 0.22, 0.58, dark);
    if (sill) {
      span(lo, hi, sill / 2, sill, 0.52, pale);
      // Opposing shutters distinguish the approaches at a glance.
      for (const x of [lo - 0.54, hi + 0.54]) {
        span(x - 0.36, x + 0.36, 1.29, 1.96, 0.09, side < 0 ? rust : metal, -side * 0.21);
        for (const y of [0.6, 1.95]) span(x - 0.37, x + 0.37, y, 0.1, 0.12, dark, -side * 0.26);
      }
    }
  }
  facade(-1, -wall, back, front, left, 2.2, 0.24, 2.25);
  facade(0, front, -wall, wall, 0, 3, 0, 2.75);
  facade(1, wall, back, front, right, 2.6, 0.18, 2.5);
  lane(-wall, -17, left, 2.2, 0.24, -1);
  lane(0, 16, front, 3);
  lane(wall, 17, right, 2.6, 0.18, 1);
  solid(0, back, 14, 0.34);
  for (let i = 0; i < 24; i++) box(i % 6 ? board : dark, 0, 0.125 + i * 0.25, back, 14, 0.246, 0.32);
  for (let i = 0; i < 40; i++) {
    const x = -6.825 + i * 0.35;
    box(i % 5 ? dark : board, x, -0.026, -1, 0.346, 0.15, 10);
    box(i % 4 ? board : pale, x, rise - 0.05, -7.5, 0.346, 0.2, 3);
  }

  // Full-width gables and trusses, with a lower lean-to over the porch.
  for (const z of [back, front]) {
    for (let i = 0; i < 12; i++) box(board, 0, 6.125 + i * 0.25, z, 14 - i * 1.17, 0.246, 0.24);
  }
  for (const s of [-1, 1]) {
    box(metal, s * 3.85, 7.38, -2.5, 8.48, 0.2, 14.9, -s * 0.405);
    for (const z of [-9, -6, -1, 4.72]) {
      box(dark, s * 6.84, 3, Math.min(z, front), 0.38, 6, 0.48);
      beam(pale, new V(0, 9, z), new V(s * 7.76, 5.68, z), 0.28);
      beam(dark, new V(s * 6.8, 4.1, z), new V(s * 4.8, 6, z), 0.24);
    }
    for (const x of [2.7, 6.42]) {
      box(stone, s * x, 0.48, 6, 0.55, 0.96, 0.55);
      box(dark, s * x, 2, 6, 0.32, 2.8, 0.32);
      solid(s * x, 6, 0.5, 0.5);
      beam(pale, new V(s * x, 2.35, 6), new V(s * (x - 0.86), 3.24, 6), 0.17);
    }
    for (const y of [0.45, 1]) box(board, s * 4.55, y, 6, 3.8, 0.17, 0.18);
    solid(s * 4.55, 6, 3.8, 0.18);
    box(dark, s * 2.7, 2.85, 6.24, 0.09, 0.09, 0.55);
    lamp(s * 2.7, 2.55, 6.44, new V(0, 0, 7), 95);
  }
  box(metal, 0, 3.62, 5.32, 14.9, 0.18, 3.1, 0, 0.25);
  box(pale, 0, 3.23, 6, 14.6, 0.21, 0.23);
  for (const z of [-6, -1, 4.72]) box(dark, 0, 5.94, z, 14.4, 0.28, 0.3);
  box(stone, 5.55, 3.97, -9.43, 1.2, 7.95, 1.05);
  box(stone, 5.55, 8.02, -9.43, 1.53, 0.21, 1.3);
  solid(5.55, -9.43, 1.2, 1.05);

  // A handrail divides the ramp from the room. The front edge of the loft
  // blocks path searches and ground-level players. Players above can drop.
  solid(rail, -3, 0.15, 6);
  const start = col.list.length;
  solid((wall + rail) / 2, lip, wall - rail, 0.17);
  for (const c of col.list.slice(start)) c.passAbove = origin.y + rise - 0.1;
  for (let i = 0; i < 16; i++) {
    const z = -(i + 0.5) * 6 / 16, h = (i + 1) * rise / 16;
    box(dark, -5.6, h / 2, z, 2.8, h, 0.375);
    box(i % 4 ? board : pale, -5.6, h + 0.012, z, 2.84, 0.085, 0.4);
    if (i % 3 === 0) box(pale, rail, h + 0.45, z, 0.12, 1, 0.12);
  }
  beam(pale, new V(rail, 1, 0), new V(rail, rise + 1, lip), 0.14);
  box(dark, 1.4, 1.26, -7.54, 11.2, 2.5, 2.92);
  box(pale, 1.4, 2.51, lip, 11.2, 0.24, 0.18);
  for (const x of [-4.1, -1.6, 1, 3.5, 6.8]) box(board, x, 1.26, lip, 0.22, 2.52, 0.3);
  // Log ends, cupboard doors and a glowing cast-iron stove under the landing.
  for (const offset of [-2.85, 2.25]) {
    for (let row = 0; row < 7; row++) for (let j = 0; j < 7; j++) {
      const x = offset + (j - 3) * 0.295 + (row % 2) * 0.1;
      const y = 0.23 + row * 0.26, z = -5.87 + rng() * 0.06;
      beam(j % 3 ? board : pale, new V(x, y, z - 0.4), new V(x, y, z), 0.14, true);
    }
  }
  for (const x of [-0.9, 0.3]) {
    box(metal, x, 1.16, -6, 1.14, 2.17, 0.13);
    box(pale, x < 0 ? -0.48 : -0.12, 1, -5.9, 0.06, 0.26, 0.08);
  }
  box(stone, 5.15, 1.2, -6, 3.1, 2.4, 0.3);
  box(dark, 5.15, 0.86, -5.82, 1.95, 1.48, 0.13);
  box(amber, 5.15, 0.78, -5.74, 1.51, 0.9, 0.025);
  for (let i = 0; i < 9; i++) box(metal, 4.43 + i * 0.18, 0.78, -5.71, 0.055, 1, 0.045);

  // Low map table with a folded survey, compass and two marked routes.
  solid(1.25, -2, 3, 1.48);
  for (const x of [0, 2.5]) for (const z of [-2.55, -1.45]) box(dark, x, 0.47, z, 0.17, 0.94, 0.17);
  box(board, 1.25, 0.94, -2, 3, 0.16, 1.48);
  box(pale, 1.25, 1.034, -2, 1.86, 0.02, 1.13);
  for (const x of [0.76, 1.56]) {
    beam(rust, new V(x, 1.05, -1.56), new V(x + 0.4, 1.05, -2.38), 0.022);
    box(red, x + 0.4, 1.09, -2.38, 0.05, 0.1, 0.05);
  }
  beam(metal, new V(2.46, 1.02, -1.74), new V(2.46, 1.09, -1.74), 0.13, true);
  for (const z of [4.26, -8.73]) {
    box(dark, 0, 4.97, z, 1.1, 1.44, 0.16);
    for (const s of [-1, 1]) {
      beam(pale, new V(0, 4.61, z + 0.19), new V(s * 1.55, 5.26, z + 0.19), 0.065, true);
      for (let i = 1; i <= 4; i++) beam(pale, new V(s * i * 0.33, 4.61 + i * 0.14, z + 0.19),
        new V(s * (i * 0.4 + 0.11), 5.72 - i * 0.06, z + 0.19), 0.04, true);
    }
  }
  // Iron straps on the log racks and timber braces on the loft.
  for (const x of [-4.09, -1.6, 1, 3.5, 6.75]) {
    for (const y of [0.32, 2.26]) box(metal, x, y, -5.84, 0.27, 0.18, 0.07);
  }
  for (const x of [-5.2, -2.9, 2.9, 5.2]) {
    box(dark, x, 4.3, -8.81, 0.23, 3.5, 0.22);
    beam(pale, new V(x, 4.4, -8.71), new V(x + (x > 0 ? -1.3 : 1.3), 5.9, -8.71), 0.18);
  }
  // A striped wool runner frames the table without narrowing either aisle.
  box(rust, 1.25, 0.062, -2, 4.7, 0.018, 3.2);
  for (const s of [-1, 1]) {
    for (const d of [0, 0.13]) {
      box(pale, 1.25, 0.075, -2 + s * (1.46 - d), 4.58, 0.008, 0.046);
      box(pale, 1.25 + s * (2.18 - d), 0.075, -2, 0.046, 0.008, 3.08);
    }
  }
  box(metal, 0, 5, -1, 0.05, 2, 0.05);
  lamp(0, 3.93, -1, new V(-2, 0, -3), 112, 'main');
  const supplies = { weapon: world(5.75, 0, 1.5), bandage: world(-2.6, rise, -8.1) };
  return { inside, heightAt, supplies, entry: world(0, 0, front - 1.2), yaw };
}
