// fx-color.js — distortion, modulation, filter/EQ and texture effects for Creature Lab.
// Pure JS, offline, whole-buffer. Every effect returns a time-aligned buffer of the same length
// (resonator appends a declared ringing tail). All randomness comes from ctx.rand().

import { Biquad, dbToLin } from '../vendor/dsp-core.js';

const TAU = Math.PI * 2;
const LN2 = Math.LN2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const modOf = (ctx, id) => (ctx && ctx.mod && ctx.mod[id]) || null;

// ───────────────────────────────────────────── small helpers

function newBuf(n) { return { L: new Float32Array(n), R: new Float32Array(n) }; }

function rmsOf(buf) {
  const { L, R } = buf, n = L.length;
  let s = 0;
  for (let i = 0; i < n; i++) s += L[i] * L[i] + R[i] * R[i];
  return n ? Math.sqrt(s / (2 * n)) : 0;
}

/** Amplitude reference that ignores single-sample spikes: loudest 10 ms window RMS × √2. */
function levelRef(buf) {
  const { L, R } = buf, n = L.length;
  const W = Math.max(1, Math.min(480, n));
  let s = 0, best = 0;
  for (let i = 0; i < n; i++) {
    s += L[i] * L[i] + R[i] * R[i];
    if (i >= W) { const j = i - W; s -= L[j] * L[j] + R[j] * R[j]; }
    if (i >= W - 1 && s > best) best = s;
  }
  if (n < W) best = s;
  return Math.sqrt(Math.max(0, best) / (2 * W)) * Math.SQRT2;
}

/** Scale `out` so its RMS matches `target` (gain clamped to [lo, hi]). */
function matchRms(out, target, lo = 0, hi = 16) {
  const r = rmsOf(out);
  if (!(r > 1e-12) || !(target > 1e-12)) return out;
  const g = clamp(target / r, lo, hi);
  const { L, R } = out, n = L.length;
  for (let i = 0; i < n; i++) { L[i] *= g; R[i] *= g; }
  return out;
}

/** Final safety: kill non-finite values and softly bound peaks below +12 dBFS. */
function finish(buf) {
  for (const a of [buf.L, buf.R]) {
    for (let i = 0, n = a.length; i < n; i++) {
      let v = a[i];
      if (v !== v || v === Infinity || v === -Infinity) { a[i] = 0; continue; }
      if (v > 3) a[i] = 3 + Math.tanh(v - 3) * 0.9;
      else if (v < -3) a[i] = -3 - Math.tanh(-v - 3) * 0.9;
    }
  }
  return buf;
}

/** Topology-preserving-transform state-variable filter (Simper). Stable under fast modulation. */
class SVF {
  constructor() { this.a1 = 1; this.a2 = 0; this.a3 = 0; this.k = 1.414; this.s1 = 0; this.s2 = 0; }
  set(fs, f, q) {
    const g = Math.tan((Math.PI * clamp(f, 5, fs * 0.49)) / fs);
    const k = 1 / Math.max(0.05, q);
    this.k = k;
    this.a1 = 1 / (1 + g * (g + k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
    return this;
  }
  reset() { this.s1 = 0; this.s2 = 0; return this; }
  lp(x) {
    const v3 = x - this.s2, v1 = this.a1 * this.s1 + this.a2 * v3, v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.s1 = 2 * v1 - this.s1; this.s2 = 2 * v2 - this.s2;
    return v2;
  }
  hp(x) {
    const v3 = x - this.s2, v1 = this.a1 * this.s1 + this.a2 * v3, v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.s1 = 2 * v1 - this.s1; this.s2 = 2 * v2 - this.s2;
    return x - this.k * v1 - v2;
  }
  bp(x) { // unity gain at the centre frequency
    const v3 = x - this.s2, v1 = this.a1 * this.s1 + this.a2 * v3, v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.s1 = 2 * v1 - this.s1; this.s2 = 2 * v2 - this.s2;
    return this.k * v1;
  }
  notch(x) {
    const v3 = x - this.s2, v1 = this.a1 * this.s1 + this.a2 * v3, v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.s1 = 2 * v1 - this.s1; this.s2 = 2 * v2 - this.s2;
    return x - this.k * v1;
  }
}

/** Zero-phase (forward + backward) SVF filter, in place. Magnitude is squared, phase is zero. */
function filtfilt(a, fs, f, q, kind) {
  const n = a.length, s = new SVF().set(fs, f, q);
  for (let i = 0; i < n; i++) a[i] = s[kind](a[i]);
  s.reset();
  for (let i = n - 1; i >= 0; i--) a[i] = s[kind](a[i]);
  return a;
}

// RBJ shelving / peaking biquads on dsp-core's Biquad.
function lowShelf(bq, fs, f, db) {
  const A = Math.pow(10, db / 40), w = (TAU * clamp(f, 5, fs * 0.49)) / fs, c = Math.cos(w);
  const al = (Math.sin(w) / 2) * Math.SQRT2, sA = 2 * Math.sqrt(A) * al;
  bq._set(A * (A + 1 - (A - 1) * c + sA), 2 * A * (A - 1 - (A + 1) * c), A * (A + 1 - (A - 1) * c - sA),
    A + 1 + (A - 1) * c + sA, -2 * (A - 1 + (A + 1) * c), A + 1 + (A - 1) * c - sA);
  return bq;
}
function highShelf(bq, fs, f, db) {
  const A = Math.pow(10, db / 40), w = (TAU * clamp(f, 5, fs * 0.49)) / fs, c = Math.cos(w);
  const al = (Math.sin(w) / 2) * Math.SQRT2, sA = 2 * Math.sqrt(A) * al;
  bq._set(A * (A + 1 + (A - 1) * c + sA), -2 * A * (A - 1 + (A + 1) * c), A * (A + 1 + (A - 1) * c - sA),
    A + 1 - (A - 1) * c + sA, 2 * (A - 1 - (A + 1) * c), A + 1 - (A - 1) * c - sA);
  return bq;
}
function peaking(bq, fs, f, q, db) {
  const A = Math.pow(10, db / 40), w = (TAU * clamp(f, 5, fs * 0.49)) / fs, c = Math.cos(w);
  const al = Math.sin(w) / (2 * Math.max(0.05, q));
  bq._set(1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A);
  return bq;
}
function runBq(bq, a) { for (let i = 0, n = a.length; i < n; i++) a[i] = bq.run(a[i]); bq.flush(); }

/** DC group delay (samples) of a 2-pole low-pass: (1/Q)/ω, with ω pre-warped like the TPT/bilinear filter. */
function lpDelay(fs, f, q) { return 1 / (q * 2 * Math.tan((Math.PI * clamp(f, 5, fs * 0.49)) / fs)); }

/** One-pole DC blocker (~10 Hz), in place. */
function dcBlock(a, fs) {
  const R = 1 - (TAU * 10) / fs;
  let x1 = 0, y1 = 0;
  for (let i = 0, n = a.length; i < n; i++) {
    const x = a[i], y = x - x1 + R * y1;
    x1 = x; y1 = Math.abs(y) < 1e-30 ? 0 : y; a[i] = y;
  }
}

/** 4-point cubic Hermite read of `x` at fractional position `pos` (zeros outside the buffer). */
function readCubic(x, n, pos) {
  const i = Math.floor(pos), t = pos - i;
  if (i >= 1 && i < n - 2) {
    const xm1 = x[i - 1], x0 = x[i], x1 = x[i + 1], x2 = x[i + 2];
    const c1 = 0.5 * (x1 - xm1), c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2, c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
    return ((c3 * t + c2) * t + c1) * t + x0;
  }
  if (i < -2 || i > n) return 0;
  const g = (k) => (k >= 0 && k < n ? x[k] : 0);
  const xm1 = g(i - 1), x0 = g(i), x1 = g(i + 1), x2 = g(i + 2);
  const c1 = 0.5 * (x1 - xm1), c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2, c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
  return ((c3 * t + c2) * t + c1) * t + x0;
}

/** Smooth seeded random curve in roughly [-1, 1], with new targets `rate` times per second (Catmull-Rom). */
function smoothNoise(n, fs, rate, rand) {
  const out = new Float32Array(n);
  const K = Math.max(2, fs / Math.max(0.01, rate));
  const nk = Math.ceil(n / K) + 4;
  const k = new Float64Array(nk);
  for (let j = 0; j < nk; j++) k[j] = rand() * 2 - 1;
  for (let i = 0; i < n; i++) {
    const u = i / K, j = Math.floor(u) + 1, t = u - (j - 1);
    const p0 = k[j - 1], p1 = k[j], p2 = k[j + 1], p3 = k[j + 2];
    out[i] = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
  }
  return out;
}

/** Per-sample array of a numeric param (from ctx.mod when present), mapped through fn. */
function paramCurve(n, p, ctx, id, fn) {
  const m = modOf(ctx, id), out = new Float32Array(n);
  if (m) for (let i = 0; i < n; i++) out[i] = fn(m[i]);
  else out.fill(fn(p[id]));
  return out;
}

// ───────────────────────────────────────────── 4x oversampling (linear-phase, zero latency offline)

const OS_N = 95, OS_C = 47, OS_PAD = 64;
const OS_H = (() => {
  const h = new Float64Array(OS_N);
  const fc = (0.4375 * 0.5) / 4; // ~21 kHz at 48 kHz, in cycles per oversampled sample
  const beta = 7.5;
  const i0 = (x) => { let s = 1, t = 1; const q = (x * x) / 4; for (let k = 1; k < 50; k++) { t *= q / (k * k); s += t; if (t < 1e-14 * s) break; } return s; };
  let sum = 0;
  for (let k = 0; k < OS_N; k++) {
    const t = k - OS_C, r = (2 * k) / (OS_N - 1) - 1;
    const sinc = t === 0 ? 2 * fc : Math.sin(TAU * fc * t) / (Math.PI * t);
    h[k] = sinc * (i0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / i0(beta));
    sum += h[k];
  }
  for (let k = 0; k < OS_N; k++) h[k] /= sum;
  return h;
})();
const OS_PH = [0, 1, 2, 3].map((p) => {
  const r0 = (p + OS_C) % 4, base = (p + OS_C - r0) / 4, taps = [];
  for (let k = r0; k < OS_N; k += 4) taps.push(4 * OS_H[k]);
  return { base, taps: Float64Array.from(taps) };
});

/** Upsample x (length n) by 4. Returns a padded Float64Array; signal lives at [OS_PAD, OS_PAD + 4n). */
function upsample4(x, n) {
  const P = 32, xp = new Float64Array(n + 2 * P);
  xp.set(x, P);
  const y = new Float64Array(4 * n + 2 * OS_PAD);
  for (let p = 0; p < 4; p++) {
    const { base, taps } = OS_PH[p], T = taps.length;
    for (let m = 0; m < n; m++) {
      const c = P + m + base;
      let acc = 0;
      for (let t = 0; t < T; t++) acc += taps[t] * xp[c - t];
      y[OS_PAD + 4 * m + p] = acc;
    }
  }
  return y;
}

/** Low-pass and decimate a padded 4x signal back to n samples. */
function downsample4(y, n) {
  const out = new Float32Array(n), h = OS_H;
  for (let m = 0; m < n; m++) {
    const c = OS_PAD + 4 * m + OS_C;
    let acc = 0;
    for (let k = 0; k < OS_N; k++) acc += h[k] * y[c - k];
    out[m] = acc;
  }
  return out;
}

/**
 * Shared engine for the three drive effects: level-normalise, 4x-oversampled waveshaper,
 * post-processing per channel, then loudness-match to the input.
 *   shape(y, gain)      — in-place shaper over the padded 4x array; gain[i] is per base sample
 *   post(chan)          — per-channel post filter at the base rate (in place); returns its low-frequency
 *                         group delay in samples, which is removed so the output stays time-aligned
 */
function driveFx(buf, gainDb, shape, post, ctx) {
  const n = buf.L.length, fs = ctx.fs || 48000;
  const out = newBuf(n);
  if (!n) return out;
  const ref = levelRef(buf);
  if (!(ref > 1e-7)) { out.L.set(buf.L); out.R.set(buf.R); return finish(out); }
  const pre = 0.5 / ref; // loudest passage lands at ~0.5 before the drive gain
  const gain = new Float32Array(n);
  for (let i = 0; i < n; i++) gain[i] = pre * gainDb(i);
  const inRms = rmsOf(buf);
  for (const ch of ['L', 'R']) {
    const y = upsample4(buf[ch], n);
    shape(y, gain, n);
    const d = downsample4(y, n);
    const lag = Math.round(post(d, fs) || 0);
    dcBlock(d, fs);
    if (lag > 0 && lag < n) { d.copyWithin(0, lag); d.fill(0, n - lag); }
    out[ch] = d;
  }
  return matchRms(out, inRms, 0, 64);
}

function dbCurve(p, ctx, id, n, scale = 1) {
  const m = modOf(ctx, id);
  if (!m) { const g = dbToLin(p[id] * scale); return () => g; }
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = dbToLin(m[i] * scale);
  return (i) => c[i];
}

// ───────────────────────────────────────────── vowel formant table (bass voice: F1..F5, dB, bandwidth)
const VOWELS = [
  { f: [650, 1080, 2650, 2900, 3250], a: [0, -6, -7, -8, -22], b: [80, 90, 120, 130, 140] },   // a
  { f: [400, 1700, 2600, 3200, 3580], a: [0, -14, -12, -14, -20], b: [70, 80, 100, 120, 120] }, // e
  { f: [290, 1870, 2800, 3250, 3540], a: [0, -15, -18, -20, -30], b: [40, 90, 100, 120, 120] }, // i
  { f: [400, 800, 2600, 2800, 3000], a: [0, -10, -12, -12, -26], b: [40, 80, 100, 120, 120] },  // o
  { f: [350, 600, 2700, 2900, 3300], a: [0, -20, -17, -14, -26], b: [40, 80, 100, 120, 120] },  // u
];

const RES_RATIOS = {
  harmonic: [1, 2, 3, 4, 5, 6, 7, 8],
  metallic: [1, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501, 4.06],
  throat: [1, 2.31, 3.87, 5.12, 6.64, 8.2, 9.9, 12.1],
  pipe: [1, 1.498, 2.0, 2.997, 4.0, 5.04, 6.0, 7.13],
};
const resT60 = (decay) => 0.03 * Math.pow(100, clamp(decay, 0, 1)); // 30 ms .. 3 s
const resTail = (p) => Math.min(4, resT60(p.decay ?? 0.6) * (p.mode === 'metallic' ? 1.5 : 1));

// ───────────────────────────────────────────── effects

export const FX = {
  // ═══════════════════════════════ Distortion
  distortion: {
    name: 'Distortion',
    category: 'Distortion',
    blurb: 'Tears the voice apart with hard clipping, wavefolding, fuzz or rectification for a snarling, shredded throat, without just getting louder.',
    changesTime: false, space: false,
    params: [
      { id: 'drive', name: 'Drive', min: 0, max: 48, def: 18, step: 0.5, unit: 'dB', mod: true, curve: 'lin' },
      { id: 'type', name: 'Type', type: 'choice', options: ['hard', 'fold', 'fuzz', 'rectify'], def: 'hard' },
      { id: 'tone', name: 'Tone', min: 500, max: 12000, def: 5000, step: 10, unit: 'Hz', curve: 'log' },
      { id: 'output', name: 'Output', min: -24, max: 6, def: -6, step: 0.5, unit: 'dB', curve: 'lin' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length;
      const type = p.type;
      const g = dbCurve(p, ctx, 'drive', n, type === 'fold' ? 0.6 : 1);
      const shape = (y, gain, nn) => {
        const end = OS_PAD + 4 * nn;
        for (let j = OS_PAD; j < end; j++) {
          const u = y[j] * gain[(j - OS_PAD) >> 2];
          let v;
          if (type === 'fold') v = Math.sin(1.5707963 * u);
          else if (type === 'fuzz') {
            v = Math.tanh(2 * u + 0.3) - 0.29131261;
            if (v > 0.55) v = 0.55 + (v - 0.55) * 0.25; // squashed top half → asymmetric buzz
          } else if (type === 'rectify') { const t = Math.tanh(1.5 * u); v = 0.8 * Math.abs(t) + 0.2 * t; }
          else v = u > 1 ? 1 : u < -1 ? -1 : u;
          y[j] = v;
        }
      };
      const tone = p.tone;
      const post = (d, fs) => {
        const s = new SVF().set(fs, tone, 0.707);
        for (let i = 0; i < d.length; i++) d[i] = s.lp(d[i]);
        return lpDelay(fs, tone, 0.707);
      };
      const out = driveFx(buf, g, shape, post, ctx);
      const og = dbToLin(p.output);
      for (let i = 0; i < n; i++) { out.L[i] *= og; out.R[i] *= og; }
      return finish(out);
    },
  },

  saturation: {
    name: 'Saturation',
    category: 'Distortion',
    blurb: 'Thickens and warms the voice like hot tape or a tube preamp, adding weight and growl long before it sounds broken.',
    changesTime: false, space: false,
    params: [
      { id: 'drive', name: 'Drive', min: 0, max: 30, def: 9, step: 0.5, unit: 'dB', mod: true, curve: 'lin' },
      { id: 'warmth', name: 'Warmth', min: 0, max: 1, def: 0.5, step: 0.01, unit: '', curve: 'lin' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, w = clamp(p.warmth, 0, 1);
      const g = dbCurve(p, ctx, 'drive', n);
      const kn = 1 - 0.45 * w, bias = 0.12 * w, tb = Math.tanh(bias);
      const shape = (y, gain, nn) => {
        const end = OS_PAD + 4 * nn;
        for (let j = OS_PAD; j < end; j++) {
          const u = y[j] * gain[(j - OS_PAD) >> 2] + bias;
          // softer knee on the negative half → even harmonics (tube-like warmth)
          y[j] = (u >= 0 ? Math.tanh(u) : Math.tanh(u * kn) / kn) - tb;
        }
      };
      const post = (d, fs) => {
        const fl = 20000 * Math.pow(0.35, w);
        const lp = new SVF().set(fs, fl, 0.6);
        const ls = lowShelf(new Biquad(), fs, 160, 3 * w);
        for (let i = 0; i < d.length; i++) d[i] = ls.run(lp.lp(d[i]));
        return lpDelay(fs, fl, 0.6);
      };
      return finish(driveFx(buf, g, shape, post, ctx));
    },
  },

  overdrive: {
    name: 'Overdrive',
    category: 'Distortion',
    blurb: 'Mid-forward amp crunch that makes a growl bark and rasp; asymmetry pushes it toward a dirtier, lopsided snarl.',
    changesTime: false, space: false,
    params: [
      { id: 'drive', name: 'Drive', min: 0, max: 40, def: 14, step: 0.5, unit: 'dB', mod: true, curve: 'lin' },
      { id: 'tone', name: 'Tone', min: 0, max: 1, def: 0.5, step: 0.01, unit: '', curve: 'lin' },
      { id: 'asym', name: 'Asymmetry', min: 0, max: 1, def: 0.3, step: 0.01, unit: '', curve: 'lin' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      // mid-hump pre-emphasis into the clipper (screamer-style), done once on a copy
      const src = newBuf(n);
      for (const ch of ['L', 'R']) {
        const a = src[ch]; a.set(buf[ch]);
        runBq(new Biquad().hp(fs, 110, 0.6), a);
        runBq(peaking(new Biquad(), fs, 850, 0.7, 6), a);
      }
      const g = dbCurve(p, ctx, 'drive', n);
      const k = 1 + 1.5 * clamp(p.asym, 0, 1);
      const shape = (y, gain, nn) => {
        const end = OS_PAD + 4 * nn;
        for (let j = OS_PAD; j < end; j++) {
          const u = y[j] * gain[(j - OS_PAD) >> 2];
          y[j] = u >= 0 ? Math.tanh(u) : Math.tanh(u * k) / k;
        }
      };
      const fT = 1200 * Math.pow(2, 3.2 * clamp(p.tone, 0, 1));
      const post = (d, fsr) => {
        const a = new SVF().set(fsr, fT, 0.707), b = new SVF().set(fsr, Math.min(fT * 1.6, 20000), 0.6);
        const ls = lowShelf(new Biquad(), fsr, 140, 4); // give back chest the pre-emphasis removed
        for (let i = 0; i < d.length; i++) d[i] = ls.run(b.lp(a.lp(d[i])));
        return lpDelay(fsr, fT, 0.707) + lpDelay(fsr, Math.min(fT * 1.6, 20000), 0.6);
      };
      const ref = rmsOf(buf);
      const out = driveFx(src, g, shape, post, ctx);
      return finish(matchRms(out, ref, 0, 64));
    },
  },

  bitcrush: {
    name: 'Bitcrush',
    category: 'Distortion',
    blurb: 'Drops bit depth and sample rate so the voice turns crunchy, digital and broken, like a corrupted radio transmission.',
    changesTime: false, space: false,
    params: [
      { id: 'bits', name: 'Bits', min: 1, max: 16, def: 8, step: 0.1, unit: 'bit', mod: true, curve: 'lin' },
      { id: 'rate', name: 'Rate', min: 500, max: 48000, def: 8000, step: 1, unit: 'Hz', mod: true, curve: 'log' },
      { id: 'jitter', name: 'Jitter', min: 0, max: 1, def: 0, step: 0.01, unit: '', curve: 'lin' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000, rand = ctx.rand;
      const out = newBuf(n);
      if (!n) return out;
      const mb = modOf(ctx, 'bits'), mr = modOf(ctx, 'rate');
      let peak = 0;
      for (let i = 0; i < n; i++) { const a = Math.max(Math.abs(buf.L[i]), Math.abs(buf.R[i])); if (a > peak) peak = a; }
      if (!(peak > 1e-9)) return finish(out);
      const norm = 0.999 / peak, inv = peak / 0.999; // quantise relative to the take's own peak
      const jit = clamp(p.jitter, 0, 1);
      const { L, R } = buf, oL = out.L, oR = out.R;
      let phase = 1, jf = 1, hl = 0, hr = 0;
      for (let i = 0; i < n; i++) {
        const r = clamp(mr ? mr[i] : p.rate, 1, fs);
        phase += (r / fs) * jf;
        if (phase >= 1) {
          phase -= Math.floor(phase);
          if (jit > 0) jf = 1 + jit * 0.8 * (rand() * 2 - 1);
          const idx = Math.min(n - 1, i + Math.floor((0.5 * fs) / r)); // sample mid-hold → no lag
          hl = L[idx] * norm; hr = R[idx] * norm;
        }
        const b = clamp(mb ? mb[i] : p.bits, 1, 16);
        const q = Math.pow(2, b - 1), iq = 1 / q;
        oL[i] = Math.round(hl * q) * iq * inv;
        oR[i] = Math.round(hr * q) * iq * inv;
      }
      return finish(out);
    },
  },

  // ═══════════════════════════════ Modulation
  ringmod: {
    name: 'Ring Mod',
    category: 'Modulation',
    blurb: 'Multiplies the voice with a tone so it turns metallic, robotic and inhuman; low settings throb, high settings clang.',
    changesTime: false, space: false,
    params: [
      { id: 'freq', name: 'Frequency', min: 1, max: 2000, def: 40, step: 0.1, unit: 'Hz', mod: true, curve: 'log' },
      { id: 'shape', name: 'Shape', type: 'choice', options: ['sine', 'tri', 'square'], def: 'sine' },
      { id: 'drift', name: 'Drift', min: 0, max: 1, def: 0, step: 0.01, unit: '', curve: 'lin' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      const out = newBuf(n);
      const m = modOf(ctx, 'freq'), shape = p.shape, dr = clamp(p.drift, 0, 1);
      const wan = dr > 0 ? smoothNoise(n, fs, 0.9, ctx.rand) : null;
      const norm = shape === 'square' ? 0.9 : shape === 'tri' ? 1.4 : 1.2;
      let ph = 0;
      for (let i = 0; i < n; i++) {
        let f = m ? m[i] : p.freq;
        if (wan) f *= Math.exp(dr * 0.5 * LN2 * wan[i]); // up to ± half an octave of wander
        const dt = clamp(f / fs, 0, 0.45);
        let c;
        if (shape === 'tri') c = 4 * Math.abs(ph - 0.5) - 1;
        else if (shape === 'square') {
          c = ph < 0.5 ? 1 : -1;
          // polyBLEP at both edges
          if (ph < dt) { const t = ph / dt; c += -(t + t - t * t - 1); }
          else if (ph > 1 - dt) { const t = (ph - 1) / dt; c += -(t * t + t + t + 1); }
          const h = ph - 0.5 < 0 ? ph + 0.5 : ph - 0.5;
          if (h < dt) { const t = h / dt; c -= -(t + t - t * t - 1); }
          else if (h > 1 - dt) { const t = (h - 1) / dt; c -= -(t * t + t + t + 1); }
        } else c = Math.sin(TAU * ph);
        c *= norm;
        out.L[i] = buf.L[i] * c; out.R[i] = buf.R[i] * c;
        ph += dt; if (ph >= 1) ph -= 1;
      }
      return finish(out);
    },
  },

  chorus: {
    name: 'Chorus',
    category: 'Modulation',
    blurb: 'Stacks drifting, slightly detuned copies so one creature sounds like a doubled, unstable throat or a small swarm.',
    changesTime: false, space: false,
    params: [
      { id: 'rate', name: 'Rate', min: 0.05, max: 5, def: 0.6, step: 0.01, unit: 'Hz', curve: 'log' },
      { id: 'depth', name: 'Depth', min: 0, max: 15, def: 4, step: 0.1, unit: 'ms', curve: 'lin' },
      { id: 'voices', name: 'Voices', min: 1, max: 6, def: 3, step: 1, unit: '', curve: 'lin' },
      { id: 'spread', name: 'Spread', min: 0, max: 1, def: 0.8, step: 0.01, unit: '', curve: 'lin' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000, rand = ctx.rand;
      const out = newBuf(n);
      const V = Math.round(clamp(p.voices, 1, 6)), sp = clamp(p.spread, 0, 1);
      const depthS = (clamp(p.depth, 0, 15) * fs) / 1000;
      const amp = depthS * 0.5;
      const wd = 0.72, wv = 0.72 / Math.sqrt(V);
      const { L, R } = buf, oL = out.L, oR = out.R;
      for (let i = 0; i < n; i++) { oL[i] = L[i] * wd; oR[i] = R[i] * wd; }
      for (let v = 0; v < V; v++) {
        // offsets are centred on zero (voices both lead and lag the dry) so there is no static comb vs. dry
        const centre = V > 1 ? ((v - (V - 1) / 2) / (V - 1)) * depthS * 0.35 : 0;
        const rate = p.rate * (1 + 0.15 * (rand() * 2 - 1));
        const ph0 = v / V + 0.1 * rand();
        const pan = V > 1 ? sp * ((2 * v) / (V - 1) - 1) : 0;
        const gl = Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * wv;
        const gr = Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2 * wv;
        const dph = rate / fs, rOff = 0.25 * sp;
        for (let i = 0; i < n; i++) {
          const ph = ph0 + i * dph;
          const dl = centre + amp * Math.sin(TAU * ph);
          const drr = centre + amp * Math.sin(TAU * (ph + rOff));
          oL[i] += gl * readCubic(L, n, i - dl);
          oR[i] += gr * readCubic(R, n, i - drr);
        }
      }
      return finish(out);
    },
  },

  flanger: {
    name: 'Flanger',
    category: 'Modulation',
    blurb: 'A sweeping comb-filter whoosh that makes the voice hollow and jet-like, as if it were breathing through a metal tube.',
    changesTime: false, space: false,
    params: [
      { id: 'rate', name: 'Rate', min: 0.02, max: 5, def: 0.25, step: 0.01, unit: 'Hz', curve: 'log' },
      { id: 'depth', name: 'Depth', min: 0, max: 8, def: 2.5, step: 0.05, unit: 'ms', curve: 'lin' },
      { id: 'feedback', name: 'Feedback', min: -0.95, max: 0.95, def: 0.6, step: 0.01, unit: '', curve: 'lin' },
      { id: 'base', name: 'Base delay', min: 0.2, max: 10, def: 1.5, step: 0.05, unit: 'ms', curve: 'log' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      const out = newBuf(n);
      const fb = clamp(p.feedback, -0.95, 0.95);
      const base = (clamp(p.base, 0.2, 10) * fs) / 1000, dep = (clamp(p.depth, 0, 8) * fs) / 1000;
      const sIn = 1 - 0.5 * Math.abs(fb);
      const dph = p.rate / fs;
      const inRms = rmsOf(buf);
      const v = new Float64Array(n);
      let c = 0;
      for (const ch of ['L', 'R']) {
        const x = buf[ch], o = out[ch], off = c++ * 0.25;
        v.fill(0);
        for (let i = 0; i < n; i++) {
          const d = base + dep * (0.5 - 0.5 * Math.cos(TAU * (off + i * dph)));
          const w = readCubic(v, i, i - d); // only reads the already-written past
          v[i] = x[i] * sIn + fb * w;
          if (Math.abs(v[i]) < 1e-30) v[i] = 0;
          o[i] = 0.5 * (x[i] + w);
        }
      }
      return finish(matchRms(out, inRms, 0.25, 2));
    },
  },

  phaser: {
    name: 'Phaser',
    category: 'Modulation',
    blurb: 'Swirling notches slide through the voice for a woozy, otherworldly shimmer on moans and breaths.',
    changesTime: false, space: false,
    params: [
      { id: 'rate', name: 'Rate', min: 0.02, max: 8, def: 0.4, step: 0.01, unit: 'Hz', curve: 'log' },
      { id: 'depth', name: 'Depth', min: 0, max: 1, def: 0.8, step: 0.01, unit: '', curve: 'lin' },
      { id: 'stages', name: 'Stages', min: 2, max: 12, def: 6, step: 1, unit: '', curve: 'lin' },
      { id: 'feedback', name: 'Feedback', min: 0, max: 0.95, def: 0.5, step: 0.01, unit: '', curve: 'lin' },
      { id: 'center', name: 'Center', min: 100, max: 4000, def: 800, step: 1, unit: 'Hz', curve: 'log' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      const out = newBuf(n);
      const S = Math.round(clamp(p.stages, 2, 12)), fb = clamp(p.feedback, 0, 0.95);
      const depth = clamp(p.depth, 0, 1), fc = p.center, dph = p.rate / fs;
      const sIn = Math.pow(1 - fb, 0.5);
      const z = new Float64Array(S);
      const inRms = rmsOf(buf);
      let c = 0;
      for (const ch of ['L', 'R']) {
        const x = buf[ch], o = out[ch], off = c++ * 0.25;
        z.fill(0);
        let last = 0, a = 0;
        for (let i = 0; i < n; i++) {
          if ((i & 7) === 0) {
            const f = clamp(fc * Math.pow(2, 2.5 * depth * Math.sin(TAU * (off + i * dph))), 20, fs * 0.45);
            const t = Math.tan((Math.PI * f) / fs);
            a = (t - 1) / (t + 1);
          }
          let u = x[i] * sIn + fb * last;
          for (let s = 0; s < S; s++) {
            const y = a * u + z[s];
            z[s] = u - a * y;
            u = y;
          }
          last = Math.abs(u) < 1e-30 ? 0 : u;
          o[i] = 0.5 * (x[i] + u);
        }
      }
      return finish(matchRms(out, inRms, 0.25, 2));
    },
  },

  tremolo: {
    name: 'Tremolo',
    category: 'Modulation',
    blurb: 'Chops the loudness up and down, from a slow sickly throb to a fast rattling flutter in the throat.',
    changesTime: false, space: false,
    params: [
      { id: 'rate', name: 'Rate', min: 0.5, max: 60, def: 12, step: 0.1, unit: 'Hz', mod: true, curve: 'log' },
      { id: 'depth', name: 'Depth', min: 0, max: 1, def: 0.7, step: 0.01, unit: '', curve: 'lin' },
      { id: 'shape', name: 'Shape', type: 'choice', options: ['sine', 'square', 'saw', 'random'], def: 'sine' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000, rand = ctx.rand;
      const out = newBuf(n);
      const m = modOf(ctx, 'rate'), depth = clamp(p.depth, 0, 1), shape = p.shape;
      const sm = shape === 'sine' ? 0 : Math.exp(-1 / (fs * 0.0015)); // de-click edges of hard shapes
      let ph = 0, ra = 1, rb = rand(), g = 1;
      for (let i = 0; i < n; i++) {
        const r = m ? m[i] : p.rate;
        let l;
        if (shape === 'square') l = ph < 0.5 ? 1 : 0;
        else if (shape === 'saw') l = 1 - ph;
        else if (shape === 'random') l = ra + (rb - ra) * (0.5 - 0.5 * Math.cos(Math.PI * ph));
        else l = 0.5 + 0.5 * Math.cos(TAU * ph);
        const gt = 1 - depth * (1 - l);
        g = sm ? gt + (g - gt) * sm : gt;
        out.L[i] = buf.L[i] * g; out.R[i] = buf.R[i] * g;
        ph += r / fs;
        if (ph >= 1) { ph -= Math.floor(ph); if (shape === 'random') { ra = rb; rb = rand(); } }
      }
      return finish(out);
    },
  },

  vibrato: {
    name: 'Vibrato',
    category: 'Modulation',
    blurb: 'Wobbles the pitch up and down for a quavering, sickly or warbling voice, without shifting its overall pitch.',
    changesTime: false, space: false,
    params: [
      { id: 'rate', name: 'Rate', min: 0.5, max: 20, def: 7, step: 0.1, unit: 'Hz', mod: true, curve: 'log' },
      { id: 'depth', name: 'Depth', min: 0, max: 400, def: 60, step: 1, unit: 'cents', mod: true, curve: 'lin' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      const out = newBuf(n);
      const mr = modOf(ctx, 'rate'), md = modOf(ctx, 'depth');
      const { L, R } = buf;
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const r = clamp(mr ? mr[i] : p.rate, 0.05, 100), c = clamp(md ? md[i] : p.depth, 0, 1200);
        // delay d = A·sin(ωt) centred on zero: pitch ratio 1 − A·ω·cos(ωt) peaks at ±c cents, mean ratio is exactly 1
        const A = Math.min(fs * 0.2, (Math.sinh((c * LN2) / 1200) * fs) / (TAU * r));
        const d = A * Math.sin(TAU * ph);
        out.L[i] = readCubic(L, n, i - d);
        out.R[i] = readCubic(R, n, i - d);
        ph += r / fs; if (ph >= 1) ph -= 1;
      }
      return finish(out);
    },
  },

  drift: {
    name: 'Drift',
    category: 'Modulation',
    blurb: 'Lets the pitch wander slowly and unpredictably, like a dying throat that can no longer hold a steady note.',
    changesTime: false, space: false,
    params: [
      { id: 'amount', name: 'Amount', min: 0, max: 600, def: 80, step: 1, unit: 'cents', curve: 'lin' },
      { id: 'speed', name: 'Speed', min: 0.1, max: 10, def: 1.5, step: 0.01, unit: 'Hz', curve: 'log' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      const out = newBuf(n);
      const amt = clamp(p.amount, 0, 1200), sp = clamp(p.speed, 0.01, 50);
      const s1 = smoothNoise(n, fs, sp, ctx.rand), s2 = smoothNoise(n, fs, sp * 2.37, ctx.rand);
      // A gentle leak pulls the read head back to zero offset so the voice stays time-aligned on average.
      const kLeak = 1 / (clamp(1 / sp, 0.2, 2) * fs);
      const maxOff = 0.5 * fs;
      const { L, R } = buf;
      let e = 0; // read offset in samples (positive = behind)
      for (let i = 0; i < n; i++) {
        out.L[i] = readCubic(L, n, i - e);
        out.R[i] = readCubic(R, n, i - e);
        const cents = amt * (0.8 * s1[i] + 0.3 * s2[i]);
        const r = Math.exp((cents * LN2) / 1200);
        e = clamp(e + (1 - r) - kLeak * e, -maxOff, maxOff);
      }
      return finish(out);
    },
  },

  // ═══════════════════════════════ Filter & EQ
  filter: {
    name: 'Filter',
    category: 'Filter & EQ',
    blurb: 'A resonant filter to darken, thin out or focus the voice; sweep it to make the sound open and close like a mouth.',
    changesTime: false, space: false,
    params: [
      { id: 'type', name: 'Type', type: 'choice', options: ['lowpass', 'highpass', 'bandpass', 'notch'], def: 'lowpass' },
      { id: 'freq', name: 'Frequency', min: 20, max: 20000, def: 5000, step: 1, unit: 'Hz', mod: true, curve: 'log' },
      { id: 'q', name: 'Q', min: 0.3, max: 20, def: 0.9, step: 0.01, unit: '', curve: 'log' },
      { id: 'slope', name: 'Slope', type: 'choice', options: ['12', '24'], def: '12' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      const out = newBuf(n);
      const m = modOf(ctx, 'freq'), type = p.type, q = clamp(p.q, 0.3, 20), two = String(p.slope) === '24';
      const kind = type === 'highpass' ? 'hp' : type === 'bandpass' ? 'bp' : type === 'notch' ? 'notch' : 'lp';
      // 24 dB: lp/hp = Butterworth-style pair (fixed 0.54 + resonant stage scaled so q 0.707 is Butterworth)
      const pole = kind === 'lp' || kind === 'hp';
      const q1 = two ? (pole ? 0.5412 : q) : q;
      const q2 = pole ? Math.min(q * 1.8478, 30) : q;
      for (const ch of ['L', 'R']) {
        const x = buf[ch], o = out[ch];
        const a = new SVF(), b = new SVF();
        for (let i = 0; i < n; i += 16) {
          const f = clamp(m ? m[i] : p.freq, 10, fs * 0.49);
          if (two) { a.set(fs, f, q1); b.set(fs, f, q2); } else a.set(fs, f, q);
          const e = Math.min(n, i + 16);
          if (two) for (let j = i; j < e; j++) o[j] = b[kind](a[kind](x[j]));
          else for (let j = i; j < e; j++) o[j] = a[kind](x[j]);
        }
      }
      return finish(out);
    },
  },

  eq: {
    name: 'EQ',
    category: 'Filter & EQ',
    blurb: 'Three-band tone shaping to add chest, scoop out mud or bring out bite and air in the voice.',
    changesTime: false, space: false,
    params: [
      { id: 'lowGain', name: 'Low gain', min: -18, max: 18, def: 0, step: 0.1, unit: 'dB', curve: 'lin' },
      { id: 'lowFreq', name: 'Low freq', min: 40, max: 400, def: 120, step: 1, unit: 'Hz', curve: 'log' },
      { id: 'midGain', name: 'Mid gain', min: -18, max: 18, def: 0, step: 0.1, unit: 'dB', curve: 'lin' },
      { id: 'midFreq', name: 'Mid freq', min: 200, max: 5000, def: 900, step: 1, unit: 'Hz', curve: 'log' },
      { id: 'midQ', name: 'Mid Q', min: 0.3, max: 8, def: 1, step: 0.01, unit: '', curve: 'log' },
      { id: 'highGain', name: 'High gain', min: -18, max: 18, def: 0, step: 0.1, unit: 'dB', curve: 'lin' },
      { id: 'highFreq', name: 'High freq', min: 2000, max: 16000, def: 6000, step: 10, unit: 'Hz', curve: 'log' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      const out = newBuf(n);
      for (const ch of ['L', 'R']) {
        const o = out[ch]; o.set(buf[ch]);
        if (p.lowGain) runBq(lowShelf(new Biquad(), fs, p.lowFreq, p.lowGain), o);
        if (p.midGain) runBq(peaking(new Biquad(), fs, p.midFreq, p.midQ, p.midGain), o);
        if (p.highGain) runBq(highShelf(new Biquad(), fs, p.highFreq, p.highGain), o);
      }
      return finish(out);
    },
  },

  vowel: {
    name: 'Vowel',
    category: 'Filter & EQ',
    blurb: "Imposes mouth shapes from 'ah' through 'ee' to 'oo'; move Vowel to make the jaw seem to work, and Size for a bigger or smaller throat.",
    changesTime: false, space: false,
    params: [
      { id: 'vowel', name: 'Vowel', min: 0, max: 4, def: 0, step: 0.01, unit: 'a-e-i-o-u', mod: true, curve: 'lin' },
      { id: 'size', name: 'Size', min: 0.5, max: 2, def: 1, step: 0.01, unit: 'x', curve: 'log' },
      { id: 'resonance', name: 'Resonance', min: 0, max: 1, def: 0.6, step: 0.01, unit: '', curve: 'lin' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      const out = newBuf(n);
      const m = modOf(ctx, 'vowel'), size = clamp(p.size, 0.25, 4), res = clamp(p.resonance, 0, 1);
      const bwScale = 2.6 - 2.1 * res; // wide & subtle .. narrow & vocal
      const inRms = rmsOf(buf);
      const fl = [0, 0, 0, 0, 0].map(() => new SVF()), fr = [0, 0, 0, 0, 0].map(() => new SVF());
      const amp = new Float64Array(5);
      for (let i = 0; i < n; i += 32) {
        const v = clamp(m ? m[i] : p.vowel, 0, 4);
        const k = Math.min(3, Math.floor(v)), t = v - k, A = VOWELS[k], B = VOWELS[k + 1];
        for (let j = 0; j < 5; j++) {
          // bigger throat → lower formants
          const f = clamp(Math.exp(Math.log(A.f[j]) * (1 - t) + Math.log(B.f[j]) * t) / size, 60, fs * 0.45);
          const bw = (A.b[j] * (1 - t) + B.b[j] * t) * bwScale * Math.sqrt(1 / size);
          const q = clamp(f / bw, 0.5, 60);
          fl[j].set(fs, f, q); fr[j].set(fs, f, q);
          amp[j] = dbToLin(A.a[j] * (1 - t) + B.a[j] * t);
        }
        const e = Math.min(n, i + 32);
        for (let s = i; s < e; s++) {
          const xl = buf.L[s], xr = buf.R[s];
          let yl = 0, yr = 0;
          for (let j = 0; j < 5; j++) { yl += amp[j] * fl[j].bp(xl); yr += amp[j] * fr[j].bp(xr); }
          out.L[s] = yl; out.R[s] = yr;
        }
      }
      return finish(matchRms(out, inRms, 0, 24));
    },
  },

  resonator: {
    name: 'Resonator',
    category: 'Filter & EQ',
    blurb: 'Rings the voice through tuned resonances so it seems to come from inside a metal pipe, a hollow ribcage or a bell-like cavity.',
    changesTime: false, space: false,
    tail(p) { return resTail(p); },
    params: [
      { id: 'freq', name: 'Frequency', min: 40, max: 4000, def: 220, step: 0.1, unit: 'Hz', mod: true, curve: 'log' },
      { id: 'decay', name: 'Decay', min: 0, max: 1, def: 0.6, step: 0.01, unit: '', curve: 'lin' },
      { id: 'mode', name: 'Mode', type: 'choice', options: ['harmonic', 'metallic', 'throat', 'pipe'], def: 'harmonic' },
      { id: 'count', name: 'Count', min: 1, max: 8, def: 4, step: 1, unit: '', curve: 'lin' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      const mode = RES_RATIOS[p.mode] ? p.mode : 'harmonic';
      const N = Math.round(clamp(p.count, 1, 8)), ratios = RES_RATIOS[mode];
      let T60 = resT60(p.decay);
      if (mode === 'metallic') T60 *= 1.5;
      if (mode === 'throat') T60 *= 0.35;
      const tailN = n ? Math.round(resTail(p) * fs) : 0;
      const tot = n + tailN;
      const out = newBuf(tot);
      if (!n) return out;
      const m = modOf(ctx, 'freq');
      const inRms = rmsOf(buf);
      const freqAt = (i) => clamp(m ? m[Math.min(i, n - 1)] : p.freq, 20, 8000);
      const amps = new Float64Array(N);
      for (let k = 0; k < N; k++) amps[k] = mode === 'throat' ? 1 / (k + 1) : mode === 'metallic' ? 1 / Math.sqrt(k + 1) : 1 / Math.sqrt(k + 1);
      for (const ch of ['L', 'R']) {
        const x = buf[ch], o = out[ch];
        if (mode === 'pipe') {
          // negative-feedback combs (closed pipes: odd harmonics) with a damped loop
          const size = 2048, mask = size - 1;
          const lines = Array.from({ length: N }, () => new Float64Array(size));
          const lp = new Float64Array(N);
          const D = new Float64Array(N), G = new Float64Array(N), on = new Uint8Array(N);
          let w = 0;
          for (let i = 0; i < tot; i += 32) {
            const f0 = freqAt(i);
            for (let k = 0; k < N; k++) {
              const f = f0 * ratios[k];
              on[k] = f < fs * 0.4 ? 1 : 0;
              D[k] = clamp(fs / (2 * f), 2, size - 4);
              G[k] = Math.min(0.9995, Math.pow(10, (-3 * D[k]) / (T60 * fs)));
            }
            const e = Math.min(tot, i + 32);
            for (let s = i; s < e; s++) {
              const xi = s < n ? x[s] : 0;
              let y = 0;
              for (let k = 0; k < N; k++) {
                if (!on[k]) continue;
                const L = lines[k], rp = w - D[k], ri = Math.floor(rp), fr = rp - ri;
                const d = L[ri & mask] * (1 - fr) + L[(ri + 1) & mask] * fr;
                lp[k] = d + (lp[k] - d) * 0.25; // loop damping
                const v = xi * (1 - G[k]) - G[k] * lp[k];
                L[w & mask] = Math.abs(v) < 1e-30 ? 0 : v;
                y += amps[k] * v;
              }
              o[s] = y;
              w++;
            }
          }
        } else {
          const bank = Array.from({ length: N }, () => new SVF());
          const on = new Uint8Array(N);
          for (let i = 0; i < tot; i += 32) {
            const f0 = freqAt(i);
            for (let k = 0; k < N; k++) {
              const f = f0 * ratios[k];
              on[k] = f < fs * 0.45 ? 1 : 0;
              if (on[k]) bank[k].set(fs, f, clamp(f * T60 * 0.4548, 0.5, 4000));
            }
            const e = Math.min(tot, i + 32);
            for (let s = i; s < e; s++) {
              const xi = s < n ? x[s] : 0;
              let y = 0;
              for (let k = 0; k < N; k++) if (on[k]) y += amps[k] * bank[k].bp(xi);
              o[s] = y;
            }
          }
          for (const b of bank) { if (Math.abs(b.s1) < 1e-30) b.s1 = 0; if (Math.abs(b.s2) < 1e-30) b.s2 = 0; }
        }
      }
      // loudness-match over the input span so the ring sits at the voice's level
      let s = 0;
      for (let i = 0; i < n; i++) s += out.L[i] * out.L[i] + out.R[i] * out.R[i];
      const r = Math.sqrt(s / (2 * n));
      if (r > 1e-12 && inRms > 1e-12) {
        const g = clamp(inRms / r, 0, 200);
        for (let i = 0; i < tot; i++) { out.L[i] *= g; out.R[i] *= g; }
      }
      // fade the very end of the tail so truncation never clicks
      const fade = Math.min(tailN, Math.round(0.05 * fs));
      for (let i = 0; i < fade; i++) { const g = i / fade; out.L[tot - 1 - i] *= g; out.R[tot - 1 - i] *= g; }
      return finish(out);
    },
  },

  // ═══════════════════════════════ Texture
  subharm: {
    name: 'Sub Harmonic',
    category: 'Texture',
    blurb: 'Tracks the voice and adds a real octave (or two) below it, for huge chest weight and a much bigger body.',
    changesTime: false, space: false,
    params: [
      { id: 'amount', name: 'Amount', min: 0, max: 1, def: 0.5, step: 0.01, unit: '', curve: 'lin' },
      { id: 'octaves', name: 'Octaves', type: 'choice', options: ['-1', '-2', 'both'], def: '-1' },
      { id: 'cutoff', name: 'Cutoff', min: 40, max: 300, def: 140, step: 1, unit: 'Hz', curve: 'log' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000;
      const out = newBuf(n);
      out.L.set(buf.L); out.R.set(buf.R);
      const amount = clamp(p.amount, 0, 1);
      if (n < 4 || amount <= 0) return finish(out);
      // 1. detector: zero-phase band-limited mono (keeps crossings time-aligned with the dry voice)
      const det = new Float32Array(n);
      for (let i = 0; i < n; i++) det[i] = 0.5 * (buf.L[i] + buf.R[i]);
      filtfilt(det, fs, 45, 0.707, 'hp');
      filtfilt(det, fs, 260, 0.707, 'lp');
      // amplitude envelope (zero-phase)
      const env = new Float32Array(n);
      for (let i = 0; i < n; i++) env[i] = Math.abs(det[i]) * 1.5708;
      filtfilt(env, fs, 18, 0.707, 'lp');
      // 2. rising zero crossings with hysteresis → per-sample fundamental-cycle increment and voicing confidence
      const inc = new Float32Array(n), conf = new Float32Array(n);
      const minP = fs / 1000, maxP = fs / 35;
      let armed = false, lastT = -1, prevI = 0, curInc = 1 / (fs / 110), curConf = 0, filled = 0;
      for (let i = 1; i < n; i++) {
        const th = 0.15 * Math.max(env[i], 1e-9);
        if (det[i] < -th) armed = true;
        if (armed && det[i - 1] < 0 && det[i] >= 0) {
          armed = false;
          const t = i - 1 + -det[i - 1] / (det[i] - det[i - 1] || 1);
          if (lastT >= 0) {
            const I = t - lastT;
            if (I >= minP && I <= maxP) {
              curInc = 1 / I;
              curConf = prevI > 0 && Math.abs(Math.log(I / prevI)) < 0.2 ? 1 : 0;
              prevI = I;
            } else { curConf = 0; prevI = 0; }
            // back-fill the interval just measured
            const a = Math.max(filled, Math.ceil(lastT)), b = Math.min(n, Math.ceil(t));
            for (let k = a; k < b; k++) { inc[k] = curInc; conf[k] = curConf; }
            filled = Math.max(filled, b);
          }
          lastT = t;
        }
      }
      for (let k = filled; k < n; k++) { inc[k] = curInc; conf[k] = lastT >= 0 && k - lastT < maxP ? curConf : 0; }
      // the region before the first measured interval borrows the first increment
      let firstInc = 1 / (fs / 110);
      for (let k = 0; k < n; k++) if (inc[k] > 0) { firstInc = inc[k]; break; }
      for (let k = 0; k < n; k++) { if (inc[k] > 0) break; inc[k] = firstInc; }
      filtfilt(conf, fs, 12, 0.707, 'lp');
      // 3. synthesise phase-locked sub-octaves: half (and quarter) of the fundamental phase
      const o = p.octaves;
      const a1 = o === '-2' ? 0 : o === 'both' ? 0.75 : 1;
      const a2 = o === '-1' ? 0 : o === 'both' ? 0.6 : 1;
      const sub = new Float32Array(n);
      let cyc = 0;
      for (let i = 0; i < n; i++) {
        const c = conf[i] < 0 ? 0 : conf[i] > 1 ? 1 : conf[i];
        sub[i] = (a1 * Math.sin(Math.PI * cyc) + a2 * Math.sin(Math.PI * 0.5 * cyc)) * env[i] * c;
        cyc += inc[i];
        if (cyc >= 8) cyc -= 8; // keeps phase exact for both octaves
      }
      // 4. keep only the weight below the cutoff (zero-phase), then add under the dry voice (mono sub)
      filtfilt(sub, fs, clamp(p.cutoff, 20, 1000), 0.707, 'lp');
      filtfilt(sub, fs, 22, 0.707, 'hp');
      const g = amount * 1.4;
      for (let i = 0; i < n; i++) { const v = sub[i] * g; out.L[i] += v; out.R[i] += v; }
      return finish(out);
    },
  },

  noise: {
    name: 'Noise',
    category: 'Texture',
    blurb: "Adds breath, hiss, rumble or a gritty vocal-fry rasp that rides the voice's loudness, for wheezing, rattling throats.",
    changesTime: false, space: false,
    params: [
      { id: 'level', name: 'Level', min: 0, max: 1, def: 0.3, step: 0.01, unit: '', curve: 'lin' },
      { id: 'color', name: 'Color', type: 'choice', options: ['white', 'pink', 'brown', 'rasp'], def: 'white' },
      { id: 'follow', name: 'Follow', min: 0, max: 1, def: 1, step: 0.01, unit: '', curve: 'lin' },
      { id: 'tone', name: 'Tone', min: 200, max: 12000, def: 3000, step: 10, unit: 'Hz', curve: 'log' },
    ],
    process(buf, p, ctx) {
      const n = buf.L.length, fs = ctx.fs || 48000, rand = ctx.rand;
      const out = newBuf(n);
      out.L.set(buf.L); out.R.set(buf.R);
      if (!n) return out;
      const color = p.color, level = clamp(p.level, 0, 1), follow = clamp(p.follow, 0, 1);
      // noise source (mono: breath comes from the same throat as the voice)
      const z = new Float32Array(n);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, br = 0;
      for (let i = 0; i < n; i++) {
        const w = rand() * 2 - 1;
        if (color === 'pink') {
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
          z[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
        } else if (color === 'brown') { br = (br + 0.02 * w) * 0.998; z[i] = br; }
        else z[i] = w;
      }
      if (color === 'rasp') {
        // gritty band-limited noise, amplitude-modulated at a rough, jittered glottal (vocal-fry) rate
        const hp = new SVF().set(fs, 350, 0.7);
        let ph = 0, rate = 30 + 35 * rand(), a = 0.5 + 0.5 * rand();
        for (let i = 0; i < n; i++) {
          const pulse = 0.5 - 0.5 * Math.cos(TAU * ph);
          z[i] = hp.hp(z[i]) * pulse * pulse * pulse * a * 2.2;
          ph += rate / fs;
          if (ph >= 1) { ph -= 1; rate = 30 + 35 * rand(); a = 0.4 + 0.6 * rand(); }
        }
      }
      { const s = new SVF().set(fs, p.tone, 0.707); for (let i = 0; i < n; i++) z[i] = s.lp(z[i]); }
      dcBlock(z, fs);
      let zs = 0;
      for (let i = 0; i < n; i++) zs += z[i] * z[i];
      const zr = Math.sqrt(zs / n);
      if (!(zr > 1e-12)) return finish(out);
      // zero-phase envelope of the voice
      const env = new Float32Array(n);
      for (let i = 0; i < n; i++) env[i] = Math.max(Math.abs(buf.L[i]), Math.abs(buf.R[i]));
      const cA = Math.exp(-1 / (fs * 0.003)), cR = Math.exp(-1 / (fs * 0.045));
      let e = 0;
      for (let i = 0; i < n; i++) { const x = env[i]; e = x > e ? x + (e - x) * cA : x + (e - x) * cR; env[i] = e; }
      e = 0;
      for (let i = n - 1; i >= 0; i--) { const x = env[i]; e = x > e ? x + (e - x) * cA : x + (e - x) * cR; env[i] = e; }
      const flat = rmsOf(buf) * 1.6;
      const g = (level * 0.38) / zr;
      for (let i = 0; i < n; i++) {
        const v = z[i] * g * (follow * env[i] + (1 - follow) * flat);
        out.L[i] += v; out.R[i] += v;
      }
      return finish(out);
    },
  },

  width: {
    name: 'Width',
    category: 'Texture',
    blurb: 'Collapses the voice to a focused mono point or spreads it wider across the stereo field.',
    changesTime: false, space: false,
    params: [
      { id: 'width', name: 'Width', min: 0, max: 2, def: 1, step: 0.01, unit: 'x', curve: 'lin' },
    ],
    process(buf, p) {
      const n = buf.L.length, w = clamp(p.width, 0, 2);
      const out = newBuf(n);
      for (let i = 0; i < n; i++) {
        const m = (buf.L[i] + buf.R[i]) * 0.5, s = (buf.L[i] - buf.R[i]) * 0.5 * w;
        out.L[i] = m + s; out.R[i] = m - s;
      }
      return finish(out);
    },
  },
};
