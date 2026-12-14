// modulation.js — turns a slot's `mods` into per-sample absolute parameter arrays (ctx.mod),
// plus the seeded PRNG helpers shared by the engine, variations and the demo synth.

// ───────────────────────────────────────────── seeded randomness
export function hashStr(s) {
  s = String(s);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // final avalanche so nearby strings give unrelated seeds
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Independent PRNG stream for (render seed, slot id, purpose). */
export function seededRand(seed, id, salt = '') {
  return mulberry32(hashStr(`${seed}|${id}|${salt}`));
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

// ───────────────────────────────────────────── sources (each ADDS depth·s(t) into `acc`)

/** Peak envelope of a buffer, attack/release in ms, normalised to 0..1 over the clip. */
export function envelopeFollower(buf, fs, attackMs = 10, releaseMs = 120) {
  const { L, R } = buf, n = L.length;
  const env = new Float32Array(n);
  const cA = Math.exp(-1 / (fs * Math.max(0.0001, attackMs / 1000)));
  const cR = Math.exp(-1 / (fs * Math.max(0.001, releaseMs / 1000)));
  let e = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const l = L[i] < 0 ? -L[i] : L[i], r = R[i] < 0 ? -R[i] : R[i];
    const x = l > r ? l : r;
    e = x + (e - x) * (x > e ? cA : cR);
    env[i] = e;
    if (e > peak) peak = e;
  }
  if (peak > 1e-9) {
    const k = 1 / peak;
    for (let i = 0; i < n; i++) env[i] *= k;
  }
  return env;
}

function addLfo(acc, m, depth, fs, rand) {
  const n = acc.length;
  const rate = clamp(num(m.rate, 1), 0.01, 200);
  const inc = rate / fs;
  let ph = num(m.phase, 0) % 1;
  if (ph < 0) ph += 1;
  const shape = m.shape || 'sine';
  if (shape === 'sh') {
    // sample-and-hold: a new random level every cycle, 1.5 ms slew so steps do not click
    const slew = Math.exp(-1 / (fs * 0.0015));
    let target = rand() * 2 - 1, v = target;
    for (let i = 0; i < n; i++) {
      v = target + (v - target) * slew;
      acc[i] += depth * v;
      ph += inc;
      if (ph >= 1) { ph -= 1; target = rand() * 2 - 1; }
    }
    return;
  }
  const TWO_PI = 2 * Math.PI;
  for (let i = 0; i < n; i++) {
    let s;
    switch (shape) {
      case 'tri': s = ph < 0.25 ? 4 * ph : ph < 0.75 ? 2 - 4 * ph : 4 * ph - 4; break;
      case 'square': s = ph < 0.5 ? 1 : -1; break;
      case 'saw': s = 2 * ph - 1; break;
      default: s = Math.sin(TWO_PI * ph);
    }
    acc[i] += depth * s;
    ph += inc;
    if (ph >= 1) ph -= 1;
  }
}

function addRand(acc, m, depth, fs, rand) {
  // smooth seeded random: Catmull-Rom through random points, one point per 1/rate seconds
  const n = acc.length;
  const rate = clamp(num(m.rate, 2), 0.01, 200);
  const inc = rate / fs;
  let p0 = rand() * 2 - 1, p1 = rand() * 2 - 1, p2 = rand() * 2 - 1, p3 = rand() * 2 - 1;
  let t = rand(); // random start phase so two mods at the same rate are not in step
  for (let i = 0; i < n; i++) {
    const t2 = t * t, t3 = t2 * t;
    let s = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
    if (s > 1) s = 1; else if (s < -1) s = -1;
    acc[i] += depth * s;
    t += inc;
    if (t >= 1) { t -= 1; p0 = p1; p1 = p2; p2 = p3; p3 = rand() * 2 - 1; }
  }
}

function addRamp(acc, depth) {
  const n = acc.length, k = n > 1 ? 1 / (n - 1) : 0;
  for (let i = 0; i < n; i++) acc[i] += depth * i * k;
}

/**
 * Build ctx.mod for one slot.
 * @param def    effect definition (for param ranges / curves)
 * @param p      filled + clamped params (the base values)
 * @param mods   slot.mods
 * @param input  the slot's input buffer (envelope source)
 * @param rand   PRNG dedicated to this slot's modulation
 * @returns { paramId: Float32Array } — absolute values, clamped to [min,max]; {} when nothing applies
 */
export function buildMods(def, p, mods, input, fs, rand) {
  const out = {};
  if (!Array.isArray(mods) || !mods.length || !def || !Array.isArray(def.params)) return out;
  const n = input.L.length;
  if (!n) return out;
  const accs = new Map();
  const envCache = new Map();
  for (const m of mods) {
    // one draw per mod, taken before any skip, so each mod keeps its own stream when others change
    const sub = mulberry32(Math.floor(rand() * 4294967296));
    if (!m || typeof m !== 'object') continue;
    const pd = def.params.find((q) => q.id === m.param);
    if (!pd || pd.type === 'choice' || pd.type === 'toggle' || !pd.mod) continue;
    const depth = clamp(num(m.depth, 0), -1, 1);
    if (!depth) continue;
    let acc = accs.get(pd.id);
    if (!acc) { acc = new Float32Array(n); accs.set(pd.id, acc); }
    switch (m.source) {
      case 'lfo': addLfo(acc, m, depth, fs, sub); break;
      case 'rand': addRand(acc, m, depth, fs, sub); break;
      case 'ramp': addRamp(acc, depth); break;
      case 'env': {
        const a = clamp(num(m.attack, 10), 0.1, 2000), r = clamp(num(m.release, 120), 1, 5000);
        const key = `${a}/${r}`;
        let env = envCache.get(key);
        if (!env) { env = envelopeFollower(input, fs, a, r); envCache.set(key, env); }
        for (let i = 0; i < n; i++) acc[i] += depth * env[i];
        break;
      }
      default: break;
    }
  }
  for (const [id, acc] of accs) {
    const pd = def.params.find((q) => q.id === id);
    const min = pd.min, max = pd.max;
    const base = clamp(num(p[id], num(pd.def, min)), min, max);
    if (pd.curve === 'log' && min > 0 && max > min) {
      // depth is a fraction of the range measured in octaves/decades, not Hz
      const span = Math.log(max / min), lb = Math.log(base > min ? base : min);
      for (let i = 0; i < n; i++) {
        const v = Math.exp(lb + acc[i] * span);
        acc[i] = v < min ? min : v > max ? max : v;
      }
    } else {
      const span = max - min;
      for (let i = 0; i < n; i++) {
        const v = base + acc[i] * span;
        acc[i] = v < min ? min : v > max ? max : v;
      }
    }
    out[id] = acc;
  }
  return out;
}
