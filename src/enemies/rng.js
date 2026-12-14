// Seedable RNG owned by the enemies module. Every behaviour decision of the regular zombies (personality,
// beats, knockdowns, attack picks, skins, spawn variation) and the wave director goes through rng(), so a
// future multiplayer host can drive the horde from one seed: zombies.reseed(n) / settings.rngSeed.
// (The boss fight in boss.js keeps Math.random on purpose: it is unchanged tonight.)

let state = (Math.random() * 2 ** 32) >>> 0;
let seedUsed = state;

/** mulberry32: fast, 32-bit state, good enough for gameplay. Returns [0, 1). */
export function rng() {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Reseed. null / undefined = a fresh random seed. Returns the seed in use. */
export function reseed(seed) {
  if (seed === null || seed === undefined || !Number.isFinite(+seed)) seed = (Math.random() * 2 ** 32) >>> 0;
  state = seedUsed = (+seed >>> 0);
  return seedUsed;
}
export const currentSeed = () => seedUsed;

export const rand = (a, b) => a + rng() * (b - a);
export const randIn = (r) => (Array.isArray(r) ? rand(r[0], r[1]) : r);
export const chance = (p) => rng() < p;

/** Weighted pick from [{ weight, ... }] (missing weight = 1). */
export function pickWeighted(list) {
  let total = 0;
  for (const it of list) total += Math.max(0, it.weight ?? 1);
  let r = rng() * total;
  for (const it of list) { r -= Math.max(0, it.weight ?? 1); if (r <= 0 && (it.weight ?? 1) > 0) return it; }
  return list[list.length - 1];
}

/** Weighted pick of a key from { key: weight }. */
export function pickKey(weights, fallback = null) {
  let total = 0;
  for (const k in weights) total += Math.max(0, weights[k]);
  if (!(total > 0)) return fallback;
  let r = rng() * total;
  for (const k in weights) { const w = Math.max(0, weights[k]); r -= w; if (r <= 0 && w > 0) return k; }
  return fallback;
}
