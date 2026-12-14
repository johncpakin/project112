// fx-spectral.js — Creature Lab pitch / time / spectral effects.
// Pure JS, offline, whole-buffer. Runs unchanged in a Web Worker and in Node.
//
// Core machinery:
//  • radix-2 complex FFT; two real channels are packed into one complex FFT (L + iR) and separated.
//  • zero-phase (frame-centred) Hann STFT with 75–87.5 % overlap and exact COLA normalisation.
//  • Laroche–Dolson peak-region phase vocoder: spectral peaks are found, every peak's region of
//    influence is moved / rotated as one block (identity phase locking → far less phasiness), the
//    peak keeps an exact phase-coherent target frequency, and regions whose energy jumps are
//    phase-reset to the input (keeps growl transients crisp).
//  • spectral envelope by cepstral liftering of a harmonic-gap-filled log spectrum, with the
//    lifter order chosen per frame from the cepstral pitch peak (formant preservation / shifting).
//  • Kaiser-windowed sinc resampler for varispeed.
// All randomness comes from ctx.rand(). Every output is sanitised (no NaN/Infinity).

import { Biquad } from '../vendor/dsp-core.js';

const FS = 48000;
const TWO_PI = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrap = (x) => x - TWO_PI * Math.round(x / TWO_PI);

// ───────────────────────────────────────────── small helpers
function getRand(ctx) {
  if (ctx && typeof ctx.rand === 'function') return ctx.rand;
  let s = 0x2545f491; // deterministic fallback (the engine always passes ctx.rand)
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function getMod(ctx, id) {
  const m = ctx && ctx.mod ? ctx.mod[id] : null;
  return m && m.length ? m : null;
}
const copyBuf = (buf) => ({ L: Float32Array.from(buf.L), R: Float32Array.from(buf.R) });

/** Convert float64 accumulators to a clean Float32 stereo buffer (NaN/Inf → 0, hard safety at ±4). */
function finish(L, R) {
  const n = L.length, oL = new Float32Array(n), oR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let a = L[i], b = R[i];
    if (!(a === a) || a === Infinity || a === -Infinity) a = 0; // eslint-disable-line no-self-compare
    if (!(b === b) || b === Infinity || b === -Infinity) b = 0; // eslint-disable-line no-self-compare
    oL[i] = a > 4 ? 4 : a < -4 ? -4 : a;
    oR[i] = b > 4 ? 4 : b < -4 ? -4 : b;
  }
  return { L: oL, R: oR };
}

/** Linear fades at the ends (in place). */
function fadeEnds(arrs, inS, outS) {
  for (const a of arrs) {
    const n = a.length;
    const fi = Math.min(inS, n >> 1), fo = Math.min(outS, n >> 1);
    for (let i = 0; i < fi; i++) a[i] *= i / fi;
    for (let i = 0; i < fo; i++) a[n - 1 - i] *= i / fo;
  }
}

/** Cubic (Catmull-Rom/Hermite) read with zeros outside [0, n). */
function cubicAt(x, pos, n) {
  const i = Math.floor(pos), f = pos - i;
  const xm1 = i - 1 >= 0 && i - 1 < n ? x[i - 1] : 0;
  const x0 = i >= 0 && i < n ? x[i] : 0;
  const x1 = i + 1 >= 0 && i + 1 < n ? x[i + 1] : 0;
  const x2 = i + 2 >= 0 && i + 2 < n ? x[i + 2] : 0;
  const c1 = 0.5 * (x1 - xm1);
  const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
  const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
  return ((c3 * f + c2) * f + c1) * f + x0;
}

// ───────────────────────────────────────────── FFT (radix-2, in place, forward)
const TABLES = new Map();
function tables(N) {
  let t = TABLES.get(N);
  if (t) return t;
  const bits = Math.round(Math.log2(N));
  const rev = new Uint32Array(N);
  for (let i = 0; i < N; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  const half = N >> 1;
  const cos = new Float64Array(half), sin = new Float64Array(half);
  for (let k = 0; k < half; k++) { cos[k] = Math.cos((TWO_PI * k) / N); sin[k] = Math.sin((TWO_PI * k) / N); }
  const win = new Float64Array(N); // periodic Hann
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((TWO_PI * i) / N);
  t = { N, rev, cos, sin, win };
  TABLES.set(N, t);
  return t;
}

function fft(re, im, t) {
  const { N, rev, cos, sin } = t;
  for (let i = 0; i < N; i++) {
    const j = rev[i];
    if (j > i) {
      let x = re[i]; re[i] = re[j]; re[j] = x;
      x = im[i]; im[i] = im[j]; im[j] = x;
    }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half;
        const wr = cos[k], wi = -sin[k];
        const xr = re[b], xi = im[b];
        const tr = xr * wr - xi * wi, ti = xr * wi + xi * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

const spec = (H) => ({ re: new Float64Array(H), im: new Float64Array(H) });

/** Window + FFT two real signals at once; write centred-phase half spectra into A (and B). */
function analyzePair(x0, x1, len, start, t, zr, zi, A, B) {
  const { N, win } = t;
  for (let i = 0; i < N; i++) {
    const idx = start + i;
    if (idx >= 0 && idx < len) {
      zr[i] = x0[idx] * win[i];
      zi[i] = x1 ? x1[idx] * win[i] : 0;
    } else { zr[i] = 0; zi[i] = 0; }
  }
  fft(zr, zi, t);
  const H = (N >> 1) + 1, mask = N - 1;
  for (let k = 0; k < H; k++) {
    const nk = (N - k) & mask, s = k & 1 ? -0.5 : 0.5; // (-1)^k moves the phase reference to the frame centre
    A.re[k] = (zr[k] + zr[nk]) * s; A.im[k] = (zi[k] - zi[nk]) * s;
    if (B) { B.re[k] = (zi[k] + zi[nk]) * s; B.im[k] = (zr[nk] - zr[k]) * s; }
  }
}

/** Inverse FFT of two half spectra (real outputs), synthesis window, overlap-add. */
function synthPair(A, B, t, zr, zi, out0, out1, start, outLen, gain) {
  const { N, win } = t;
  const half = N >> 1;
  for (let k = 0; k <= half; k++) {
    const s = k & 1 ? -1 : 1;
    const ar = A.re[k] * s, ai = A.im[k] * s;
    const br = B ? B.re[k] * s : 0, bi = B ? B.im[k] * s : 0;
    if (k === 0 || k === half) { zr[k] = ar; zi[k] = br; continue; }
    zr[k] = ar - bi; zi[k] = ai + br;
    zr[N - k] = ar + bi; zi[N - k] = br - ai;
  }
  for (let i = 0; i < N; i++) zi[i] = -zi[i];
  fft(zr, zi, t);
  const g = gain / N;
  const i0 = Math.max(0, -start), i1 = Math.min(N, outLen - start);
  for (let i = i0; i < i1; i++) {
    const w = win[i] * g, idx = start + i;
    out0[idx] += zr[i] * w;
    if (out1) out1[idx] -= zi[i] * w;
  }
}

/**
 * Generic STFT driver. Synthesis frames are centred at j*hs and cover [0, outLen) with full overlap.
 * anaPos(j) → analysis centre (sample, may be fractional) or null to skip analysis.
 * frame(inSpecs, outSpecs, info) reads/writes half spectra (H = N/2+1 bins, centred phase).
 */
function stft({ inputs, inLen, nOut, outLen, N, hs, anaPos, frame }) {
  const t = tables(N), H = (N >> 1) + 1;
  const zr = new Float64Array(N), zi = new Float64Array(N);
  const nIn = inputs.length;
  const inS = Array.from({ length: Math.max(nIn, 1) }, () => spec(H));
  const outS = Array.from({ length: nOut }, () => spec(H));
  const acc = Array.from({ length: nOut }, () => new Float64Array(outLen));
  const gain = hs / (0.375 * N); // Σ hann² over hops = 0.375 N / hs
  const j0 = 1 - Math.floor(N / (2 * hs)), j1 = Math.floor((outLen - 1 + N / 2) / hs);
  const info = { j: 0, s: 0, a: 0, ha: hs, hs, first: true };
  let prevA = null;
  for (let j = j0; j <= j1; j++) {
    const s = j * hs;
    const ap = anaPos ? anaPos(j) : s;
    if (ap !== null && nIn) {
      const a = Math.round(ap);
      for (let c = 0; c < nIn; c += 2) {
        analyzePair(inputs[c], c + 1 < nIn ? inputs[c + 1] : null, inLen, a - N / 2, t, zr, zi, inS[c], c + 1 < nIn ? inS[c + 1] : null);
      }
      info.first = prevA === null;
      info.ha = prevA === null ? hs : Math.max(1, a - prevA);
      prevA = a; info.a = a;
    }
    info.j = j; info.s = s;
    frame(inS, outS, info);
    for (let c = 0; c < nOut; c += 2) {
      synthPair(outS[c], c + 1 < nOut ? outS[c + 1] : null, t, zr, zi, acc[c], c + 1 < nOut ? acc[c + 1] : null, s - N / 2, outLen, gain);
    }
  }
  return acc;
}

/**
 * Gain that restores level when overlap-added frames are only partly coherent (random phases):
 * rho = expected correlation between frames (1 = coherent → gain 1, 0 = independent).
 */
function olaRandomGain(N, hs, rho) {
  const s2 = (0.375 * N) / hs, s4 = ((35 / 128) * N) / hs;
  return s2 / Math.sqrt(rho * s2 * s2 + (1 - rho) * s4);
}

// ───────────────────────────────────────────── spectral envelope (adaptive cepstral)
function maxFilter(src, dst, H, h) {
  for (let k = 0; k < H; k++) {
    const a = k - h < 0 ? 0 : k - h, b = k + h >= H ? H - 1 : k + h;
    let m = -1e300;
    for (let i = a; i <= b; i++) if (src[i] > m) m = src[i];
    dst[k] = m;
  }
}

// Lifter order as a fraction of the detected pitch period (in samples), and its ceiling. Tuned on a
// synthetic vocal tract: 0.6·P keeps the harmonic ripple out while resolving close formants.
const ENV_ORDER = 0.6, ENV_QMAX = 300;

class EnvCalc {
  constructor(N, fs = FS) {
    this.N = N; this.t = tables(N); this.H = (N >> 1) + 1;
    this.cr = new Float64Array(N); this.ci = new Float64Array(N);
    this.mfA = new Float64Array(this.H); this.mfB = new Float64Array(this.H);
    this.qLo = Math.max(8, Math.round(fs / 1200));
    this.qHi = Math.min((N >> 1) - 2, Math.round(fs / 45));
    this.P = [0, 0];
  }
  _load(a, b) {
    const { N, H, cr, ci } = this;
    for (let k = 0; k < H; k++) { cr[k] = a[k]; ci[k] = b ? b[k] : 0; }
    for (let k = 1; k < N / 2; k++) { cr[N - k] = cr[k]; ci[N - k] = ci[k]; }
  }
  _pick(c) {
    let best = 0, bq = 0;
    for (let q = this.qLo; q <= this.qHi; q++) if (c[q] > best) { best = c[q]; bq = q; }
    if (best / this.N <= 0.06) return 0;
    // octave check: prefer the shorter period when the half-period peak is nearly as strong
    for (;;) {
      const h = Math.round(bq / 2);
      if (h < this.qLo) break;
      let m = 0;
      for (let q = h - 2; q <= h + 2; q++) if (c[q] > m) m = c[q];
      if (m > 0.5 * best) bq = h; else break;
    }
    return bq;
  }
  _lifter(c, Q) {
    const N = this.N, half = N >> 1;
    c[0] /= N;
    for (let q = 1; q <= half; q++) {
      const w = q < Q ? (0.5 + 0.5 * Math.cos((Math.PI * q) / Q)) / N : 0;
      c[q] *= w;
      if (q < half) c[N - q] = c[q];
    }
  }
  /** Log-magnitude in (natural log) → smooth log envelope out. Second channel optional. */
  compute(logA, envA, logB, envB) {
    const { N, H, cr, ci, t, mfA, mfB } = this;
    this._load(logA, logB);
    fft(cr, ci, t);
    const PA = this._pick(cr), PB = logB ? this._pick(ci) : 0;
    this.P[0] = PA; this.P[1] = PB;
    // fill the gaps between harmonics, then cepstrally smooth with an order matched to the pitch
    maxFilter(logA, mfA, H, PA ? clamp(Math.round((0.5 * N) / PA), 1, 16) : 2);
    if (logB) maxFilter(logB, mfB, H, PB ? clamp(Math.round((0.5 * N) / PB), 1, 16) : 2);
    const QA = PA ? clamp(Math.round(ENV_ORDER * PA), 24, ENV_QMAX) : 40;
    const QB = PB ? clamp(Math.round(ENV_ORDER * PB), 24, ENV_QMAX) : 40;
    this._load(mfA, logB ? mfB : null);
    fft(cr, ci, t);
    this._lifter(cr, QA);
    this._lifter(ci, QB);
    fft(cr, ci, t);
    for (let k = 0; k < H; k++) { envA[k] = cr[k]; if (envB) envB[k] = ci[k]; }
  }
}

// ───────────────────────────────────────────── peak analysis + region shifting (Laroche–Dolson)
class PeakAnalyzer {
  constructor(N, fs = FS) {
    const H = (N >> 1) + 1;
    this.N = N; this.H = H;
    this.mag = new Float64Array(H); this.prevMag = new Float64Array(H);
    this.magL = new Float64Array(H); this.magR = new Float64Array(H);
    this.phL = new Float64Array(H); this.phR = new Float64Array(H);
    this.prevPhL = new Float64Array(H); this.prevPhR = new Float64Array(H);
    this.peaks = new Int32Array(H); this.lo = new Int32Array(H); this.hi = new Int32Array(H);
    this.fin = new Float64Array(H); this.onset = new Uint8Array(H);
    this.npk = 0; this.first = true; this.started = false; this.max = 0;
    this.logm = new Float64Array(H); this.env = new Float64Array(H);
    this.envCalc = new EnvCalc(N, fs);
  }
  analyze(A, B, ha) {
    const { N, H } = this;
    let t = this.prevPhL; this.prevPhL = this.phL; this.phL = t;
    t = this.prevPhR; this.prevPhR = this.phR; this.phR = t;
    t = this.prevMag; this.prevMag = this.mag; this.mag = t;
    const { mag, magL, magR, phL, phR, prevPhL, prevPhR, prevMag, peaks, lo, hi, fin, onset } = this;
    let max = 0;
    for (let k = 0; k < H; k++) {
      const lr = A.re[k], li = A.im[k];
      const mL = Math.sqrt(lr * lr + li * li);
      phL[k] = Math.atan2(li, lr); magL[k] = mL;
      let mR = 0;
      if (B) {
        const rr = B.re[k], ri = B.im[k];
        mR = Math.sqrt(rr * rr + ri * ri);
        phR[k] = Math.atan2(ri, rr);
      }
      magR[k] = mR;
      const m = mL + mR;
      mag[k] = m;
      if (m > max) max = m;
    }
    this.max = max;
    this.first = !this.started;
    this.started = true;
    let np = 0;
    if (max > 1e-9) {
      const thr = max * 1e-4;
      for (let k = 1; k < H - 1; k++) {
        const m = mag[k];
        if (m > thr && m >= mag[k - 1] && m > mag[k + 1] && (k < 2 || m >= mag[k - 2]) && (k > H - 3 || m > mag[k + 2])) peaks[np++] = k;
      }
    }
    this.npk = np;
    if (!np) return;
    lo[0] = 0;
    for (let p = 1; p < np; p++) {
      let b = peaks[p], mn = Infinity;
      for (let k = peaks[p - 1] + 1; k < peaks[p]; k++) if (mag[k] < mn) { mn = mag[k]; b = k; }
      hi[p - 1] = b - 1; lo[p] = b;
    }
    hi[np - 1] = H - 1;
    const w = TWO_PI / N;
    for (let p = 0; p < np; p++) {
      const k = peaks[p];
      onset[p] = 0;
      if (this.first) { fin[p] = k; continue; }
      const useL = magL[k] >= magR[k];
      const d = wrap((useL ? phL[k] - prevPhL[k] : phR[k] - prevPhR[k]) - ha * w * k);
      fin[p] = clamp(k + d / (w * ha), k - 1, k + 1);
      const pm = Math.max(prevMag[k - 1], prevMag[k], k + 1 < H ? prevMag[k + 1] : 0);
      if (mag[k] > 3 * pm + 1e-9 && mag[k] > 0.02 * max) onset[p] = 1;
    }
  }
  computeEnv() {
    const { mag, logm, H } = this;
    for (let k = 0; k < H; k++) logm[k] = Math.log(mag[k] + 1e-9);
    const env = this.env;
    this.envCalc.compute(logm, env, null, null);
    const P = this.envCalc.P[0];
    // Below the first harmonic the envelope is undefined (it just falls away). Hold it flat there so a
    // pitched-down voice keeps the weight of its new, lower fundamental instead of losing it.
    if (P) {
      const k0 = Math.min(H - 1, Math.round(this.N / P));
      for (let k = 0; k < k0; k++) if (env[k] < env[k0]) env[k] = env[k0];
    }
    return P;
  }
}

class Shifter {
  constructor(H) {
    this.H = H;
    this.rot = new Float64Array(H); this.prev = new Float64Array(H);
    this.fo = new Float64Array(H); this.m = new Int32Array(H); this.oc = new Int32Array(H);
  }
  /**
   * Move every peak region so the peak lands on map(fin) (in bins), with phase-coherent rotation.
   * srcs/dsts: arrays of {re,im} half spectra sharing the same analysis (e.g. [L,R] → [L',R']).
   */
  render(an, map, hs, ha, lock, srcs, dsts) {
    const H = this.H, N = an.N, w = TWO_PI / N;
    for (const d of dsts) { d.re.fill(0); d.im.fill(0); }
    const rot = this.rot, prev = this.prev;
    rot.fill(0);
    const np = an.npk;
    const { peaks, lo, hi, fin, onset, env } = an;
    const { fo, m, oc } = this;
    for (let p = 0; p < np; p++) {
      const f = map(fin[p]);
      fo[p] = f;
      m[p] = Math.round(f - fin[p]);
      oc[p] = peaks[p] + m[p];
    }
    const nS = srcs.length;
    for (let p = 0; p < np; p++) {
      const k = peaks[p], mp = m[p], f = fo[p];
      const th = an.first || onset[p] ? 0 : wrap(prev[k] + w * (hs * f - ha * fin[p]));
      for (let b = lo[p]; b <= hi[p]; b++) rot[b] = th;
      if (!(f > 0) || f >= H - 1) continue;
      let oLo = p === 0 ? lo[p] + mp : Math.ceil((oc[p - 1] + oc[p]) / 2);
      let oHi = p === np - 1 ? hi[p] + mp : Math.ceil((oc[p] + oc[p + 1]) / 2) - 1;
      if (oLo < lo[p] + mp) oLo = lo[p] + mp;
      if (oHi > hi[p] + mp) oHi = hi[p] + mp;
      if (oLo < 0) oLo = 0;
      if (oHi > H - 1) oHi = H - 1;
      const c = Math.cos(th), s = Math.sin(th);
      for (let j = oLo; j <= oHi; j++) {
        const kk = j - mp;
        let cc = c, ss = s;
        if (lock) {
          const g = Math.exp(clamp(env[j] - env[kk], -6.9, 2.8));
          cc *= g; ss *= g;
        }
        for (let q = 0; q < nS; q++) {
          const sr = srcs[q].re[kk], si = srcs[q].im[kk];
          dsts[q].re[j] = sr * cc - si * ss;
          dsts[q].im[j] = sr * ss + si * cc;
        }
      }
    }
    this.rot = prev; this.prev = rot;
  }
}

// ───────────────────────────────────────────── Kaiser-windowed sinc resampler
const RS_Z = 16, RS_OS = 512;
const RS_TABLE = (() => {
  const bI0 = (x) => { let s = 1, t = 1; const q = (x * x) / 4; for (let k = 1; k < 60; k++) { t *= q / (k * k); s += t; if (t < 1e-14 * s) break; } return s; };
  const beta = 8.6, n = RS_Z * RS_OS + 2, tab = new Float64Array(n), d = bI0(beta);
  for (let i = 0; i < n; i++) {
    const u = i / RS_OS;
    if (u >= RS_Z) { tab[i] = 0; continue; }
    const r = u / RS_Z;
    tab[i] = (u === 0 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u)) * (bI0(beta * Math.sqrt(1 - r * r)) / d);
  }
  return tab;
})();
/** out[i] = src(i * ratio), band-limited when ratio > 1. */
function resample(src, ratio, outLen) {
  const n = src.length, out = new Float64Array(outLen);
  const sc = ratio > 1 ? 1 / ratio : 1;
  const reach = Math.ceil(RS_Z / sc);
  for (let i = 0; i < outLen; i++) {
    const x = i * ratio, c = Math.floor(x);
    let acc = 0, ws = 0;
    for (let k = c - reach + 1; k <= c + reach; k++) {
      const u = Math.abs(x - k) * sc * RS_OS;
      const iu = u | 0;
      if (iu >= RS_Z * RS_OS) continue;
      const fr = u - iu;
      const wgt = RS_TABLE[iu] + (RS_TABLE[iu + 1] - RS_TABLE[iu]) * fr;
      ws += wgt;
      if (k >= 0 && k < n) acc += src[k] * wgt;
    }
    out[i] = ws > 0 ? acc / ws : 0;
  }
  return out;
}

// ───────────────────────────────────────────── carrier oscillators (vocoder)
function polyBlep(t, dt) {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

// ═════════════════════════════════════════════ effects
const PV_N = 2048, PV_HOP = 256;

function pvShift(buf, ratioAt, lock) {
  const n = buf.L.length;
  const an = new PeakAnalyzer(PV_N), sh = new Shifter((PV_N >> 1) + 1);
  let r = 1;
  const map = (f) => f * r;
  const acc = stft({
    inputs: [buf.L, buf.R], inLen: n, nOut: 2, outLen: n, N: PV_N, hs: PV_HOP, anaPos: null,
    frame(inS, outS, info) {
      r = ratioAt(clamp(info.s, 0, n - 1));
      an.analyze(inS[0], inS[1], info.ha);
      if (lock) an.computeEnv();
      sh.render(an, map, PV_HOP, info.ha, lock, [inS[0], inS[1]], [outS[0], outS[1]]);
    },
  });
  return finish(acc[0], acc[1]);
}

const pitch = {
  name: 'Pitch Shift',
  category: 'Pitch & Time',
  blurb: 'Moves the voice up or down without changing its length; with formants kept, a drop sounds like a bigger throat singing lower, not slowed tape.',
  changesTime: false,
  space: false,
  params: [
    { id: 'semitones', name: 'Semitones', min: -24, max: 24, def: 0, step: 0.1, unit: 'st', mod: true, curve: 'lin' },
    { id: 'lock', name: 'Keep formants', type: 'toggle', def: true },
  ],
  process(buf, p, ctx) {
    const mod = getMod(ctx, 'semitones');
    if (!mod && Math.abs(p.semitones) < 1e-3) return copyBuf(buf);
    const st = p.semitones;
    return pvShift(buf, (i) => Math.pow(2, (mod ? mod[Math.min(i, mod.length - 1)] : st) / 12), !!p.lock);
  },
};

const formant = {
  name: 'Formant Shift',
  category: 'Pitch & Time',
  blurb: 'Changes the apparent throat size without touching the pitch: down for a cavernous giant chest, up for a small, tight, goblin-like mouth.',
  changesTime: false,
  space: false,
  params: [
    { id: 'shift', name: 'Shift', min: -12, max: 12, def: 0, step: 0.1, unit: 'st', mod: true, curve: 'lin' },
  ],
  process(buf, p, ctx) {
    const mod = getMod(ctx, 'shift');
    if (!mod && Math.abs(p.shift) < 1e-3) return copyBuf(buf);
    const n = buf.L.length, N = PV_N, H = (N >> 1) + 1, hs = 512;
    const ec = new EnvCalc(N);
    const logL = new Float64Array(H), logR = new Float64Array(H), envL = new Float64Array(H), envR = new Float64Array(H);
    const acc = stft({
      inputs: [buf.L, buf.R], inLen: n, nOut: 2, outLen: n, N, hs, anaPos: null,
      frame(inS, outS, info) {
        const sh = mod ? mod[clamp(info.s, 0, mod.length - 1)] : p.shift;
        const inv = Math.pow(2, -sh / 12); // read the envelope at k / alpha
        const A = inS[0], B = inS[1];
        let ein = 0;
        for (let k = 0; k < H; k++) {
          const a = A.re[k] * A.re[k] + A.im[k] * A.im[k], b = B.re[k] * B.re[k] + B.im[k] * B.im[k];
          ein += a + b;
          logL[k] = 0.5 * Math.log(a + 1e-18); logR[k] = 0.5 * Math.log(b + 1e-18);
        }
        if (ein < 1e-16) { for (const o of outS) { o.re.fill(0); o.im.fill(0); } return; }
        ec.compute(logL, envL, logR, envR);
        let eout = 0;
        for (let c = 0; c < 2; c++) {
          const src = inS[c], dst = outS[c], env = c ? envR : envL;
          for (let k = 0; k < H; k++) {
            const x = k * inv, i0 = Math.floor(x);
            const e2 = i0 >= H - 1 ? env[H - 1] : env[i0] + (env[i0 + 1] - env[i0]) * (x - i0);
            const g = Math.exp(clamp(e2 - env[k], -6.9, 2.8));
            const yr = src.re[k] * g, yi = src.im[k] * g;
            dst.re[k] = yr; dst.im[k] = yi;
            eout += yr * yr + yi * yi;
          }
        }
        const g = eout > 1e-18 ? clamp(Math.sqrt(ein / eout), 0.3, 3) : 1;
        if (g !== 1) for (const d of outS) for (let k = 0; k < H; k++) { d.re[k] *= g; d.im[k] *= g; }
      },
    });
    return finish(acc[0], acc[1]);
  },
};

const varispeed = {
  name: 'Varispeed',
  category: 'Pitch & Time',
  blurb: 'Tape-speed change: slower and deeper or faster and higher together, the classic slowed-down monster moan.',
  changesTime: true,
  space: false,
  params: [
    { id: 'semitones', name: 'Semitones', min: -24, max: 24, def: 0, step: 0.1, unit: 'st', curve: 'lin' },
  ],
  process(buf, p) {
    if (Math.abs(p.semitones) < 1e-3) return copyBuf(buf);
    const r = Math.pow(2, p.semitones / 12);
    const outLen = Math.max(1, Math.round(buf.L.length / r));
    return finish(resample(buf.L, r, outLen), resample(buf.R, r, outLen));
  },
};

const stretch = {
  name: 'Time Stretch',
  category: 'Pitch & Time',
  blurb: 'Drags a sound out or squeezes it without changing pitch, turning a short snarl into a long, slow exhale.',
  changesTime: true,
  space: false,
  params: [
    { id: 'factor', name: 'Factor', min: 0.25, max: 4, def: 1, step: 0.01, unit: 'x', curve: 'log' },
  ],
  process(buf, p) {
    const f = p.factor;
    if (Math.abs(f - 1) < 1e-3) return copyBuf(buf);
    const n = buf.L.length, outLen = Math.max(1, Math.round(n * f));
    const an = new PeakAnalyzer(PV_N), sh = new Shifter((PV_N >> 1) + 1);
    const map = (x) => x;
    const acc = stft({
      inputs: [buf.L, buf.R], inLen: n, nOut: 2, outLen, N: PV_N, hs: PV_HOP,
      anaPos: (j) => (j * PV_HOP) / f,
      frame(inS, outS, info) {
        an.analyze(inS[0], inS[1], info.ha);
        sh.render(an, map, PV_HOP, info.ha, false, [inS[0], inS[1]], [outS[0], outS[1]]);
      },
    });
    return finish(acc[0], acc[1]);
  },
};

const granular = {
  name: 'Granular',
  category: 'Pitch & Time',
  blurb: 'Chops the voice into tiny overlapping grains and scatters them, for stuttering, swarming, glitchy or many-mouthed textures.',
  changesTime: true,
  space: false,
  params: [
    { id: 'grainMs', name: 'Grain', min: 10, max: 250, def: 50, step: 1, unit: 'ms', curve: 'log' },
    { id: 'density', name: 'Density', min: 0.5, max: 8, def: 2, step: 0.1, unit: 'x', curve: 'log' },
    { id: 'jitter', name: 'Jitter', min: 0, max: 1, def: 0.3, step: 0.01, curve: 'lin' },
    { id: 'pitchSpread', name: 'Pitch spread', min: 0, max: 12, def: 0, step: 0.1, unit: 'st', curve: 'lin' },
    { id: 'stretch', name: 'Stretch', min: 0.5, max: 4, def: 1, step: 0.01, unit: 'x', curve: 'log' },
    { id: 'reverseProb', name: 'Reverse', min: 0, max: 1, def: 0, step: 0.01, curve: 'lin' },
  ],
  process(buf, p, ctx) {
    const rand = getRand(ctx);
    const n = buf.L.length, L = buf.L, R = buf.R;
    const G = Math.max(16, Math.round((p.grainMs / 1000) * FS));
    const outLen = Math.max(1, Math.round(n * p.stretch));
    const interval = G / p.density;
    const win = new Float64Array(G);
    for (let i = 0; i < G; i++) win[i] = 0.5 - 0.5 * Math.cos((TWO_PI * (i + 0.5)) / G);
    const aL = new Float64Array(outLen), aR = new Float64Array(outLen);
    const ws = new Float64Array(outLen), w2 = new Float64Array(outLen);
    const jit = p.jitter, spread = p.pitchSpread, revP = p.reverseProb, st = p.stretch;
    for (let o = -G; o < outLen; o += interval) {
      const onset = Math.round(o + jit * interval * (rand() - 0.5));
      const cOut = onset + G / 2;
      const cSrc = cOut / st + jit * G * (rand() * 2 - 1);
      const r = Math.pow(2, (spread * (rand() * 2 - 1)) / 12);
      const rev = rand() < revP;
      const span = r * G;
      const s0 = rev ? cSrc + span / 2 : cSrc - span / 2, dir = rev ? -r : r;
      const i0 = Math.max(0, -onset), i1 = Math.min(G, outLen - onset);
      for (let i = i0; i < i1; i++) {
        const pos = s0 + i * dir, w = win[i], idx = onset + i;
        if (pos > -2 && pos < n + 1) {
          aL[idx] += cubicAt(L, pos, n) * w;
          aR[idx] += cubicAt(R, pos, n) * w;
        }
        ws[idx] += w; w2[idx] += w * w;
      }
    }
    for (let i = 0; i < outLen; i++) {
      const nm = Math.max(0.6, Math.sqrt(ws[i] * Math.sqrt(w2[i])));
      aL[i] /= nm; aR[i] /= nm;
    }
    return finish(aL, aR);
  },
};

const harmonizer = {
  name: 'Harmonizer',
  category: 'Pitch & Time',
  blurb: 'Adds up to three pitch-shifted copies of the voice from the same throat, so one growl becomes a choir of creatures in one mouth.',
  changesTime: false,
  space: false,
  params: [
    { id: 'v1', name: 'Voice 1', min: -24, max: 24, def: -12, step: 1, unit: 'st', curve: 'lin' },
    { id: 'v2', name: 'Voice 2', min: -24, max: 24, def: 0, step: 1, unit: 'st', curve: 'lin' },
    { id: 'v3', name: 'Voice 3', min: -24, max: 24, def: 0, step: 1, unit: 'st', curve: 'lin' },
    { id: 'level', name: 'Level', min: 0, max: 1, def: 0.7, step: 0.01, curve: 'lin' },
    { id: 'detune', name: 'Detune', min: 0, max: 50, def: 8, step: 0.1, unit: 'ct', curve: 'lin' },
    { id: 'spread', name: 'Spread', min: 0, max: 1, def: 0.5, step: 0.01, curve: 'lin' },
  ],
  process(buf, p, ctx) {
    const rand = getRand(ctx);
    const voices = [p.v1, p.v2, p.v3].map((v, i) => ({ st: v, i })).filter((v) => Math.abs(v.st) >= 0.05);
    const n = buf.L.length;
    if (!voices.length || p.level <= 0) return copyBuf(buf);
    const nv = voices.length, sp = p.spread, det = p.detune;
    const centres = nv === 1 ? [0] : nv === 2 ? [-0.6, 0.6] : [-0.8, 0, 0.8];
    // two sub-voices per voice, detuned against each other and panned apart by `spread`
    const subs = [];
    voices.forEach((v, vi) => {
      for (let s = 0; s < 2; s++) {
        const sign = s ? 1 : -1;
        subs.push({
          st: v.st,
          cents: sign * det * 0.5 + (v.i - 1) * det * 0.25,
          pan: clamp(centres[vi] * sp + sign * 0.5 * sp, -1, 1),
          f1: 0.15 + 0.35 * rand(), f2: 0.6 + 0.9 * rand(),
          p1: TWO_PI * rand(), p2: TWO_PI * rand(),
          delay: Math.round((0.001 + 0.009 * rand()) * FS),
          r: 1,
        });
      }
    });
    const ns = subs.length;
    const an = new PeakAnalyzer(PV_N), H = (PV_N >> 1) + 1;
    const shs = subs.map(() => new Shifter(H));
    const maps = subs.map((sv) => (f) => f * sv.r);
    const mid = spec(H);
    const acc = stft({
      inputs: [buf.L, buf.R], inLen: n, nOut: ns, outLen: n, N: PV_N, hs: PV_HOP, anaPos: null,
      frame(inS, outS, info) {
        const A = inS[0], B = inS[1];
        for (let k = 0; k < H; k++) { mid.re[k] = 0.5 * (A.re[k] + B.re[k]); mid.im[k] = 0.5 * (A.im[k] + B.im[k]); }
        an.analyze(mid, null, info.ha);
        an.computeEnv();
        const tt = info.s / FS;
        for (let s = 0; s < ns; s++) {
          const sv = subs[s];
          const drift = det * 0.35 * (Math.sin(TWO_PI * sv.f1 * tt + sv.p1) + 0.5 * Math.sin(TWO_PI * sv.f2 * tt + sv.p2));
          sv.r = Math.pow(2, (sv.st + (sv.cents + drift) / 100) / 12);
          shs[s].render(an, maps[s], PV_HOP, info.ha, true, [mid], [outS[s]]);
        }
      },
    });
    const oL = Float64Array.from(buf.L), oR = Float64Array.from(buf.R);
    const g = p.level / Math.sqrt(nv);
    for (let s = 0; s < ns; s++) {
      const sv = subs[s], v = acc[s], d = sv.delay;
      const ang = ((sv.pan + 1) * Math.PI) / 4;
      const gl = Math.cos(ang) * g, gr = Math.sin(ang) * g;
      for (let i = d; i < n; i++) { const x = v[i - d]; oL[i] += x * gl; oR[i] += x * gr; }
    }
    return finish(oL, oR);
  },
};

// Olli Niemitalo's 90° allpass pair (two 4-section cascades in z^-2).
const HIL_A = [0.6923878, 0.9360654322959, 0.988229522686, 0.9987488452737].map((a) => a * a);
const HIL_B = [0.4021921162426, 0.856171088242, 0.9722909545651, 0.9952884791278].map((a) => a * a);
const FS_FB_DELAY = 0.01; // s, feedback loop delay → spiralling repeats
function freqshiftTail(p) {
  const fb = p && p.feedback > 0.001 ? p.feedback : 0;
  return fb ? Math.min(1, (FS_FB_DELAY * Math.log(1e-3)) / Math.log(fb)) : 0;
}

const freqshift = {
  name: 'Frequency Shifter',
  category: 'Spectral',
  blurb: 'Slides every frequency by the same number of hertz, breaking the harmonics into a metallic, alien, not-quite-animal voice.',
  changesTime: false,
  space: false,
  tail(p) { return freqshiftTail(p); },
  params: [
    { id: 'hz', name: 'Shift', min: -1000, max: 1000, def: 0, step: 0.1, unit: 'Hz', mod: true, curve: 'lin' },
    { id: 'feedback', name: 'Feedback', min: 0, max: 0.9, def: 0, step: 0.01, curve: 'lin' },
  ],
  process(buf, p, ctx) {
    const mod = getMod(ctx, 'hz');
    const fb = p.feedback;
    if (!mod && Math.abs(p.hz) < 1e-3 && fb <= 0.001) return copyBuf(buf);
    const n = buf.L.length;
    const tailN = Math.round(freqshiftTail(p) * FS);
    const total = n + tailN;
    const D = Math.round(FS_FB_DELAY * FS);
    const outs = [new Float64Array(total), new Float64Array(total)];
    const srcs = [buf.L, buf.R];
    for (let c = 0; c < 2; c++) {
      const x = srcs[c], y = outs[c];
      const sa = new Float64Array(16), sb = new Float64Array(16); // per section: x1,x2,y1,y2
      let prevA = 0, ph = 0;
      for (let i = 0; i < total; i++) {
        const hz = mod ? mod[i < mod.length ? i : mod.length - 1] : p.hz;
        let v = (i < n ? x[i] : 0) + (fb > 0 && i >= D ? fb * y[i - D] : 0);
        let a = v, b = v;
        for (let s = 0; s < 4; s++) {
          const o = s * 4;
          const ya = HIL_A[s] * (a + sa[o + 3]) - sa[o + 1];
          sa[o + 1] = sa[o]; sa[o] = a; sa[o + 3] = sa[o + 2]; sa[o + 2] = ya; a = ya;
          const yb = HIL_B[s] * (b + sb[o + 3]) - sb[o + 1];
          sb[o + 1] = sb[o]; sb[o] = b; sb[o + 3] = sb[o + 2]; sb[o + 2] = yb; b = yb;
        }
        const I = prevA; prevA = a;
        y[i] = I * Math.cos(ph) + b * Math.sin(ph);
        ph += (TWO_PI * hz) / FS;
        if (ph > Math.PI) ph -= TWO_PI; else if (ph < -Math.PI) ph += TWO_PI;
      }
    }
    if (tailN > 0) fadeEnds(outs, 0, Math.min(tailN, 2400));
    return finish(outs[0], outs[1]);
  },
};

const spectralTail = (p) => (p && p.smear > 0.001 ? 1.2 * p.smear : 0);

const spectral = {
  name: 'Spectral Warp',
  category: 'Spectral',
  blurb: 'Reshapes the voice in the frequency domain: smear it into a ghostly blur, stretch its harmonics into a bell-like or crushed metallic tone, gate it to a skeletal whistle, or turn it into a breathy whisper.',
  changesTime: false,
  space: false,
  tail(p) { return spectralTail(p); },
  params: [
    { id: 'smear', name: 'Smear', min: 0, max: 1, def: 0, step: 0.01, curve: 'lin' },
    { id: 'scale', name: 'Partial scale', min: 0.5, max: 2, def: 1, step: 0.01, unit: 'x', curve: 'log' },
    { id: 'gate', name: 'Gate', min: 0, max: 1, def: 0, step: 0.01, curve: 'lin' },
    { id: 'whisper', name: 'Whisper', min: 0, max: 1, def: 0, step: 0.01, curve: 'lin' },
  ],
  process(buf, p, ctx) {
    const doScale = Math.abs(p.scale - 1) > 1e-3, doGate = p.gate > 1e-3, doSmear = p.smear > 1e-3, doWh = p.whisper > 1e-3;
    if (!doScale && !doGate && !doSmear && !doWh) return copyBuf(buf);
    const rand = getRand(ctx);
    const n = buf.L.length, N = PV_N, H = (N >> 1) + 1, hs = PV_HOP;
    const tailN = doSmear ? Math.round(spectralTail(p) * FS) : 0;
    const outLen = n + tailN;
    const an = doScale ? new PeakAnalyzer(N) : null, sh = doScale ? new Shifter(H) : null;
    const ec = doWh ? new EnvCalc(N) : null;
    const scale = p.scale;
    let f0 = 0; // tracked fundamental (bins)
    const map = (f) => (f <= f0 ? f : f0 + (f - f0) * scale);
    const smL = new Float64Array(H), smR = new Float64Array(H), gs = new Float64Array(H);
    const tL = new Float64Array(H), tR = new Float64Array(H);
    const mL = new Float64Array(H), mR = new Float64Array(H);
    const lgL = new Float64Array(H), lgR = new Float64Array(H), enL = new Float64Array(H), enR = new Float64Array(H);
    const aSm = doSmear ? Math.exp(-hs / (FS * 0.35 * Math.pow(p.smear, 1.5))) : 0;
    const fr = Math.round(p.smear * 3);
    const gateDb = -60 + 55 * p.gate;
    const thrRel = Math.pow(10, gateDb / 20);
    const w = p.whisper;
    // Overlap-added frames with randomised phases add in power, not amplitude: compensate.
    const gFull = olaRandomGain(N, hs, 0);
    const sincW = w > 0 ? Math.sin(Math.PI * w) / (Math.PI * w) : 1;
    const gWh = olaRandomGain(N, hs, sincW * sincW);
    const acc = stft({
      inputs: [buf.L, buf.R], inLen: n, nOut: 2, outLen, N, hs, anaPos: null,
      frame(inS, outS, info) {
        const SL = outS[0], SR = outS[1];
        if (doScale) {
          an.analyze(inS[0], inS[1], info.ha);
          const P = an.computeEnv();
          if (P) { const f = N / P; f0 = f0 ? f0 * 0.8 + f * 0.2 : f; } else if (!f0) f0 = (120 * N) / FS;
          sh.render(an, map, hs, info.ha, true, [inS[0], inS[1]], [SL, SR]);
        } else {
          SL.re.set(inS[0].re); SL.im.set(inS[0].im); SR.re.set(inS[1].re); SR.im.set(inS[1].im);
        }
        let max = 0;
        for (let k = 0; k < H; k++) {
          mL[k] = Math.hypot(SL.re[k], SL.im[k]); mR[k] = Math.hypot(SR.re[k], SR.im[k]);
          if (mL[k] + mR[k] > max) max = mL[k] + mR[k];
        }
        if (doGate) {
          const thr = max * thrRel + 1e-12;
          for (let k = 0; k < H; k++) {
            const m = mL[k] + mR[k];
            let g = m >= thr ? 1 : (m / thr) * (m / thr);
            g = Math.max(g, gs[k] * 0.8);
            gs[k] = g;
            mL[k] *= g; mR[k] *= g;
          }
        }
        // target magnitudes in tL/tR; phases from S unless replaced
        if (doSmear) {
          for (let k = 0; k < H; k++) { smL[k] = aSm * smL[k] + (1 - aSm) * mL[k]; smR[k] = aSm * smR[k] + (1 - aSm) * mR[k]; }
          for (let k = 0; k < H; k++) {
            let sl = 0, sr = 0, c = 0;
            for (let i = Math.max(0, k - fr); i <= Math.min(H - 1, k + fr); i++) { sl += smL[i]; sr += smR[i]; c++; }
            tL[k] = sl / c; tR[k] = sr / c;
          }
        } else { tL.set(mL); tR.set(mR); }
        if (doWh) {
          for (let k = 0; k < H; k++) { lgL[k] = Math.log(tL[k] + 1e-12); lgR[k] = Math.log(tR[k] + 1e-12); }
          ec.compute(lgL, enL, lgR, enR);
          let e0 = 0, e1 = 0, f0L = 0, f1L = 0;
          for (let k = 0; k < H; k++) {
            const a = Math.exp((1 - w) * lgL[k] + w * enL[k]), b = Math.exp((1 - w) * lgR[k] + w * enR[k]);
            e0 += tL[k] * tL[k]; f0L += a * a; e1 += tR[k] * tR[k]; f1L += b * b;
            tL[k] = a; tR[k] = b;
          }
          const gl = f0L > 1e-24 ? clamp(Math.sqrt(e0 / f0L), 0.05, 20) : 0, gr = f1L > 1e-24 ? clamp(Math.sqrt(e1 / f1L), 0.05, 20) : 0;
          for (let k = 0; k < H; k++) { tL[k] *= gl; tR[k] *= gr; }
        }
        // rebuild complex bins (shared random phase for L and R keeps the stereo image)
        for (let k = 0; k < H; k++) {
          const ol = Math.hypot(SL.re[k], SL.im[k]), or = Math.hypot(SR.re[k], SR.im[k]);
          let rot = 0, gc = 1;
          if (doWh) { rot = w * Math.PI * (2 * rand() - 1); gc = gWh; }
          if (doSmear && (mL[k] + mR[k]) < 0.5 * (tL[k] + tR[k])) { rot = TWO_PI * rand(); gc = gFull; }
          const c = Math.cos(rot) * gc, s = Math.sin(rot) * gc;
          // L
          let ur, ui;
          if (ol > 1e-15) { ur = SL.re[k] / ol; ui = SL.im[k] / ol; } else { ur = 1; ui = 0; }
          SL.re[k] = tL[k] * (ur * c - ui * s); SL.im[k] = tL[k] * (ur * s + ui * c);
          if (or > 1e-15) { ur = SR.re[k] / or; ui = SR.im[k] / or; } else { ur = 1; ui = 0; }
          SR.re[k] = tR[k] * (ur * c - ui * s); SR.im[k] = tR[k] * (ur * s + ui * c);
        }
      },
    });
    if (tailN > 0) fadeEnds(acc, 0, Math.round(tailN * 0.4));
    return finish(acc[0], acc[1]);
  },
};

const freeze = {
  name: 'Spectral Freeze',
  category: 'Spectral',
  blurb: 'Grabs one instant of the voice and holds it as an endless sustained drone, from a steady buzzing throat to a slowly churning, breathing cloud.',
  changesTime: true,
  space: false,
  params: [
    { id: 'position', name: 'Position', min: 0, max: 1, def: 0.5, step: 0.001, curve: 'lin' },
    { id: 'length', name: 'Length', min: 0.2, max: 8, def: 2, step: 0.01, unit: 's', curve: 'log' },
    { id: 'blur', name: 'Blur', min: 0, max: 1, def: 0.5, step: 0.01, curve: 'lin' },
  ],
  process(buf, p, ctx) {
    const rand = getRand(ctx);
    const n = buf.L.length, L = buf.L, R = buf.R;
    const N = PV_N, H = (N >> 1) + 1, hs = PV_HOP, t = tables(N), win = t.win;
    const outLen = Math.max(1, Math.round(p.length * FS));
    const b = p.blur;
    // loudest frame within ±50 ms of the chosen position
    const pos = Math.round(p.position * (n - 1));
    let c = pos, bestE = -1;
    for (let cc = pos - 2400; cc <= pos + 2400; cc += 240) {
      const c2 = clamp(cc, 0, n - 1);
      let e = 0;
      for (let i = 0; i < N; i += 2) { const idx = c2 - N / 2 + i; if (idx >= 0 && idx < n) e += win[i] * (L[idx] * L[idx] + R[idx] * R[idx]); }
      if (e > bestE) { bestE = e; c = c2; }
    }
    const zr = new Float64Array(N), zi = new Float64Array(N);
    const A = spec(H), B = spec(H);
    const navg = 1 + Math.round(b * 16);
    const pwL = new Float64Array(H), pwR = new Float64Array(H);
    for (let f = 0; f < navg; f++) {
      const cf = c + Math.round((f - (navg - 1) / 2) * hs);
      analyzePair(L, R, n, cf - N / 2, t, zr, zi, A, B);
      for (let k = 0; k < H; k++) {
        pwL[k] += A.re[k] * A.re[k] + A.im[k] * A.im[k];
        pwR[k] += B.re[k] * B.re[k] + B.im[k] * B.im[k];
      }
    }
    const an = new PeakAnalyzer(N);
    analyzePair(L, R, n, c - hs - N / 2, t, zr, zi, A, B);
    an.analyze(A, B, hs);
    analyzePair(L, R, n, c - N / 2, t, zr, zi, A, B);
    an.analyze(A, B, hs);
    const capL = spec(H), capR = spec(H);
    for (let k = 0; k < H; k++) {
      const mL = Math.sqrt(pwL[k] / navg), mR = Math.sqrt(pwR[k] / navg);
      const oL = Math.hypot(A.re[k], A.im[k]), oR = Math.hypot(B.re[k], B.im[k]);
      if (oL > 1e-15) { capL.re[k] = (A.re[k] / oL) * mL; capL.im[k] = (A.im[k] / oL) * mL; } else capL.re[k] = mL;
      if (oR > 1e-15) { capR.re[k] = (B.re[k] / oR) * mR; capR.im[k] = (B.im[k] / oR) * mR; } else capR.re[k] = mR;
    }
    const np = an.npk;
    const th = new Float64Array(np), v = new Float64Array(np), u = new Float64Array(np);
    const nw = 0.55 * b, tw = Math.sqrt(1 - nw * nw), nwG = nw * olaRandomGain(N, hs, 0);
    const wb = TWO_PI / N;
    let frameIdx = 0;
    const acc = stft({
      inputs: [], inLen: 0, nOut: 2, outLen, N, hs, anaPos: () => null,
      frame(inS, outS) {
        const OL = outS[0], OR = outS[1];
        OL.re.fill(0); OL.im.fill(0); OR.re.fill(0); OR.im.fill(0);
        for (let q = 0; q < np; q++) {
          if (b > 0) {
            v[q] = v[q] * 0.985 + (rand() - 0.5) * 0.12;
            u[q] = u[q] * 0.97 + (rand() - 0.5) * 0.15;
          }
          if (frameIdx > 0) th[q] = wrap(th[q] + wb * hs * (an.fin[q] + b * 0.5 * v[q]));
          const g = tw * Math.exp(b * 0.9 * u[q]);
          const cs = Math.cos(th[q]) * g, sn = Math.sin(th[q]) * g;
          for (let k = an.lo[q]; k <= an.hi[q]; k++) {
            OL.re[k] = capL.re[k] * cs - capL.im[k] * sn; OL.im[k] = capL.re[k] * sn + capL.im[k] * cs;
            OR.re[k] = capR.re[k] * cs - capR.im[k] * sn; OR.im[k] = capR.re[k] * sn + capR.im[k] * cs;
          }
        }
        if (nw > 0) {
          for (let k = 1; k < H - 1; k++) {
            const ph = TWO_PI * rand();
            const cs = Math.cos(ph) * nwG, sn = Math.sin(ph) * nwG;
            OL.re[k] += capL.re[k] * cs - capL.im[k] * sn; OL.im[k] += capL.re[k] * sn + capL.im[k] * cs;
            OR.re[k] += capR.re[k] * cs - capR.im[k] * sn; OR.im[k] += capR.re[k] * sn + capR.im[k] * cs;
          }
        }
        frameIdx++;
      },
    });
    fadeEnds(acc, Math.round(0.01 * FS), Math.min(Math.round(0.08 * FS), outLen >> 2));
    return finish(acc[0], acc[1]);
  },
};

const vocoder = {
  name: 'Vocoder',
  category: 'Spectral',
  blurb: 'Speaks the voice through a synthetic buzz, noise, chord or another recording, for robotic, droning or possessed-machine creatures.',
  changesTime: false,
  space: false,
  params: [
    { id: 'carrier', name: 'Carrier', type: 'choice', options: ['saw', 'pulse', 'noise', 'chord', 'sidechain'], def: 'saw' },
    { id: 'pitch', name: 'Pitch', min: 30, max: 400, def: 80, step: 0.1, unit: 'Hz', mod: true, curve: 'log' },
    { id: 'bands', name: 'Bands', min: 8, max: 40, def: 24, step: 1, curve: 'lin' },
    { id: 'shift', name: 'Shift', min: -12, max: 12, def: 0, step: 0.1, unit: 'st', curve: 'lin' },
    { id: 'breath', name: 'Breath', min: 0, max: 1, def: 0.2, step: 0.01, curve: 'lin' },
  ],
  process(buf, p, ctx) {
    const rand = getRand(ctx);
    const n = buf.L.length;
    const mod = getMod(ctx, 'pitch');
    // ── carriers
    const tone = new Float32Array(n), noise = new Float32Array(n);
    for (let i = 0; i < n; i++) noise[i] = rand() * 2 - 1;
    let kind = p.carrier;
    const sc = ctx && ctx.sidechain;
    if (kind === 'sidechain') {
      let ok = false;
      if (sc && sc.L && sc.L.length) {
        const m = sc.L.length, sR = sc.R || sc.L;
        let e = 0;
        for (let i = 0; i < n; i++) { const x = 0.5 * (sc.L[i % m] + sR[i % m]); tone[i] = x; e += x * x; }
        ok = e > 1e-9;
      }
      if (!ok) kind = 'saw';
    }
    if (kind === 'noise') {
      for (let i = 0; i < n; i++) tone[i] = rand() * 2 - 1;
    } else if (kind !== 'sidechain') {
      const mults = kind === 'chord' ? [1, Math.pow(2, 7 / 12) * 1.003, 0.5 * 0.997, Math.pow(2, 3 / 12) * 1.002] : [1];
      const ph = mults.map(() => rand());
      const pulse = kind === 'pulse';
      for (let i = 0; i < n; i++) {
        const f0 = mod ? mod[i < mod.length ? i : mod.length - 1] : p.pitch;
        let s = 0;
        for (let v = 0; v < mults.length; v++) {
          const dt = Math.min(0.45, (f0 * mults[v]) / FS);
          let t0 = ph[v];
          let x = 2 * t0 - 1 - polyBlep(t0, dt);
          if (pulse) {
            let t1 = t0 + 0.75; if (t1 >= 1) t1 -= 1;
            x -= 2 * t1 - 1 - polyBlep(t1, dt);
          }
          s += x;
          t0 += dt; if (t0 >= 1) t0 -= 1;
          ph[v] = t0;
        }
        tone[i] = s;
      }
    }
    // ── bands
    const N = 1024, H = (N >> 1) + 1, hs = 256, binHz = FS / N;
    const nb = Math.round(p.bands);
    const fLo = 60, fHi = Math.min(14000, 0.45 * FS);
    const kLo = new Int32Array(nb), kHi = new Int32Array(nb), cen = new Float64Array(nb);
    for (let i = 0; i < nb; i++) {
      const e0 = fLo * Math.pow(fHi / fLo, i / nb), e1 = fLo * Math.pow(fHi / fLo, (i + 1) / nb);
      cen[i] = Math.sqrt(e0 * e1) / binHz;
      kLo[i] = clamp(Math.round(e0 / binHz), 1, H - 2);
      kHi[i] = clamp(Math.max(kLo[i], Math.round(e1 / binHz) - 1), 1, H - 2);
    }
    const alpha = Math.pow(2, p.shift / 12);
    const mkInterp = (scaleX) => {
      const idx = new Int32Array(H), fr = new Float64Array(H);
      for (let k = 0; k < H; k++) {
        if (nb === 1 || k <= cen[0] * scaleX) { idx[k] = 0; fr[k] = 0; continue; }
        if (k >= cen[nb - 1] * scaleX) { idx[k] = nb - 2; fr[k] = 1; continue; }
        let i = 0;
        while (i < nb - 2 && cen[i + 1] * scaleX <= k) i++;
        idx[k] = i; fr[k] = (k - cen[i] * scaleX) / ((cen[i + 1] - cen[i]) * scaleX);
      }
      return { idx, fr };
    };
    const im = mkInterp(alpha), ic = mkInterp(1);
    const bandRms = (S, out) => {
      for (let i = 0; i < nb; i++) {
        let s = 0;
        for (let k = kLo[i]; k <= kHi[i]; k++) s += S.re[k] * S.re[k] + S.im[k] * S.im[k];
        out[i] = Math.sqrt(s / (kHi[i] - kLo[i] + 1));
      }
    };
    const at = (arr, it, k) => { const i = it.idx[k], f = it.fr[k]; return arr[i] + (arr[i + 1 < nb ? i + 1 : i] - arr[i]) * f; };
    const bL = new Float64Array(nb), bR = new Float64Array(nb), bT = new Float64Array(nb), bZ = new Float64Array(nb);
    const nwt = p.breath, twt = Math.sqrt(Math.max(0, 1 - nwt * nwt));
    const acc = stft({
      inputs: [buf.L, buf.R, tone, noise], inLen: n, nOut: 2, outLen: n, N, hs, anaPos: null,
      frame(inS, outS) {
        const ML = inS[0], MR = inS[1], T = inS[2], Z = inS[3], OL = outS[0], OR = outS[1];
        bandRms(ML, bL); bandRms(MR, bR); bandRms(T, bT); bandRms(Z, bZ);
        let mxT = 0, mxZ = 0;
        for (let i = 0; i < nb; i++) { if (bT[i] > mxT) mxT = bT[i]; if (bZ[i] > mxZ) mxZ = bZ[i]; }
        const flT = mxT * 1e-3 + 1e-12, flZ = mxZ * 1e-3 + 1e-12;
        OL.re[0] = OL.im[0] = OR.re[0] = OR.im[0] = 0;
        for (let k = 1; k < H; k++) {
          const gT = twt / Math.max(at(bT, ic, k), flT), gZ = nwt / Math.max(at(bZ, ic, k), flZ);
          const cr = T.re[k] * gT + Z.re[k] * gZ, ci = T.im[k] * gT + Z.im[k] * gZ;
          const ml = at(bL, im, k), mr = at(bR, im, k);
          OL.re[k] = cr * ml; OL.im[k] = ci * ml;
          OR.re[k] = cr * mr; OR.im[k] = ci * mr;
        }
      },
    });
    return finish(acc[0], acc[1]);
  },
};

function pitchDelayTail(p) {
  const fb = p.feedback, T = p.timeMs / 1000;
  const k = fb > 0.001 ? Math.ceil(Math.log(1e-3) / Math.log(fb)) : 1;
  return Math.min(8, (k + 1) * T + 0.06);
}

const pitchDelay = {
  name: 'Pitch Delay',
  category: 'Pitch & Time',
  blurb: 'Echoes that drop (or climb) in pitch with every repeat, so a roar trails off into deeper and deeper answering growls.',
  changesTime: false,
  space: false,
  tail(p) { return pitchDelayTail(p); },
  params: [
    { id: 'timeMs', name: 'Time', min: 20, max: 800, def: 180, step: 1, unit: 'ms', curve: 'log' },
    { id: 'feedback', name: 'Feedback', min: 0, max: 0.9, def: 0.45, step: 0.01, curve: 'lin' },
    { id: 'semitones', name: 'Shift / repeat', min: -12, max: 12, def: -3, step: 0.1, unit: 'st', curve: 'lin' },
    { id: 'tone', name: 'Tone', min: 500, max: 16000, def: 5000, step: 1, unit: 'Hz', curve: 'log' },
  ],
  process(buf, p) {
    const n = buf.L.length;
    const T = (p.timeMs / 1000) * FS;
    const W = clamp(T, 960, 2400);
    const base = Math.max(4, T - W / 2);
    const r = Math.pow(2, p.semitones / 12), dO = 1 - r;
    const total = n + Math.ceil(pitchDelayTail(p) * FS);
    const fb = p.feedback, wet = 0.8;
    const outs = [], srcs = [buf.L, buf.R];
    for (let c = 0; c < 2; c++) {
      const x = srcs[c], dl = new Float64Array(total), out = new Float64Array(total);
      const lp = new Biquad().lp(FS, p.tone), hp = new Biquad().hp(FS, 40);
      let o = 0;
      for (let i = 0; i < total; i++) {
        let o2 = o + W / 2; if (o2 >= W) o2 -= W;
        const s1 = Math.sin((Math.PI * o) / W), s2 = Math.sin((Math.PI * o2) / W);
        let e = s1 * s1 * cubicAt(dl, i - base - o, i) + s2 * s2 * cubicAt(dl, i - base - o2, i);
        e = hp.run(lp.run(e));
        if (Math.abs(e) < 1e-25) e = 0;
        const xi = i < n ? x[i] : 0;
        dl[i] = xi + fb * e;
        out[i] = xi + wet * e;
        o += dO;
        if (o >= W) o -= W; else if (o < 0) o += W;
      }
      outs.push(out);
    }
    // trim the decayed tail (keeps renders short when the echoes die out early)
    let last = n - 1;
    for (let i = total - 1; i >= n; i--) if (Math.abs(outs[0][i]) > 1e-4 || Math.abs(outs[1][i]) > 1e-4) { last = i; break; }
    const len = Math.min(total, Math.max(n, last + 1 + 480));
    const res = outs.map((a) => a.subarray(0, len));
    if (len > n) fadeEnds(res, 0, Math.min(len - n, 1200));
    return finish(res[0], res[1]);
  },
};

const reverse = {
  name: 'Reverse',
  category: 'Pitch & Time',
  blurb: 'Plays the sound backwards, so breaths suck inward and roars swell up out of nothing.',
  changesTime: true,
  space: false,
  params: [],
  process(buf) {
    const n = buf.L.length, L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) { L[i] = buf.L[n - 1 - i]; R[i] = buf.R[n - 1 - i]; }
    return { L, R };
  },
};

export const FX = {
  pitch, formant, varispeed, stretch, granular, harmonizer,
  freqshift, spectral, freeze, vocoder, pitchDelay, reverse,
};
