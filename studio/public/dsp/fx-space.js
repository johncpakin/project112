// fx-space.js — Dynamics / Space / Texture effects for Creature Lab.
// Pure JS, offline, whole-buffer. No DOM / Web Audio. See studio/CONTRACT.md ("Effect contract").
//
//   compressor · gate · limiter · transient          (Dynamics)
//   reverb · reverseReverb · delay                   (Space)
//   convolution · feedback                           (Texture)
//
// Conventions used throughout this file:
//   - process() never mutates the input buffer; it always returns fresh Float32Arrays.
//   - Because everything is offline, look-ahead is free: detectors read ahead of the audio
//     they control and the output stays sample-aligned with the input (zero latency).
//   - Output length is exactly  n + round(tail(p, fs) * fs)  for effects that declare a tail.
//   - All randomness comes from ctx.rand() (drawn a fixed number of times per call).

import { Biquad, Limiter } from '../vendor/dsp-core.js';

const TWO_PI = 2 * Math.PI;
const LN10_20 = Math.LN10 / 20;          // dB → natural-log amplitude
const DB_PER_NEPER = 20 / Math.LN10;     // natural-log amplitude → dB
const db2lin = (d) => Math.exp(d * LN10_20);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ───────────────────────────────────────────── param helpers
function num(id, name, min, max, def, step, unit, extra) {
  return Object.assign({ id, name, min, max, def, step, unit: unit || '', mod: false, curve: 'lin' }, extra || {});
}
const choice = (id, name, options, def) => ({ id, name, type: 'choice', options, def });
const toggle = (id, name, def) => ({ id, name, type: 'toggle', def });

/** Sanitise a params object against a spec (the engine already fills/clamps; this is the belt to its braces). */
function readParams(spec, p) {
  const o = {};
  for (const s of spec) {
    const v = p ? p[s.id] : undefined;
    if (s.type === 'choice') o[s.id] = s.options.includes(v) ? v : s.def;
    else if (s.type === 'toggle') o[s.id] = v === undefined || v === null ? s.def : !!v;
    else {
      const x = typeof v === 'number' ? v : Number(v);
      o[s.id] = v !== undefined && v !== null && x - x === 0 ? clamp(x, s.min, s.max) : s.def;
    }
  }
  return o;
}

function open(buf, ctx) {
  const L = buf && buf.L ? buf.L : new Float32Array(0);
  const R = buf && buf.R && buf.R.length ? buf.R : L;
  const n = Math.min(L.length, R.length);
  const fs = ctx && ctx.fs > 0 ? ctx.fs : 48000;
  return { L, R, n, fs };
}
function modArr(ctx, id) {
  const m = ctx && ctx.mod ? ctx.mod[id] : null;
  return m && m.length > 0 ? m : null;
}
/** Read a modulation array at sample i (holds the last value past its end; falls back on non-finite). */
function modAt(m, i, lo, hi, fallback) {
  const v = m[i < m.length ? i : m.length - 1];
  return v - v === 0 ? (v < lo ? lo : v > hi ? hi : v) : fallback;
}
function peakOf(L, R, n) {
  let pk = 0;
  for (let i = 0; i < n; i++) {
    const a = L[i] < 0 ? -L[i] : L[i], b = R[i] < 0 ? -R[i] : R[i];
    if (a > pk) pk = a;
    if (b > pk) pk = b;
  }
  return pk;
}

/** Small fast seeded PRNG (mulberry32). Seeds for it are drawn from ctx.rand(). */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function getRand(ctx) {
  return ctx && typeof ctx.rand === 'function' ? ctx.rand : prng(1);
}
function drawSeed(rand) {
  const v = rand();
  return v - v === 0 ? (v * 4294967296) >>> 0 : 0x1234567;
}

/** Raised-cosine fade to zero over [from, to). */
function fadeOut(L, R, from, to) {
  if (from < 0) from = 0;
  const len = to - from;
  if (len <= 0) return;
  for (let i = from; i < to; i++) {
    const g = 0.5 + 0.5 * Math.cos((Math.PI * (i - from + 1)) / len);
    L[i] *= g; R[i] *= g;
  }
}

/**
 * Look-ahead true-peak limiting in place (vendor Limiter, latency compensated).
 * Guarantees |sample| <= ceilLin on return.
 */
function limitStereo(L, R, n, ceilLin, relMs, fs) {
  if (n <= 0) return;
  const lim = new Limiter(fs);
  lim.set({ on: true, gain: 0, ceiling: Math.min(0, DB_PER_NEPER * Math.log(ceilLin)), release: relMs });
  const d = lim.delay, m = n + d;
  const tl = new Float64Array(m), tr = new Float64Array(m);
  for (let i = 0; i < n; i++) { tl[i] = L[i]; tr[i] = R[i]; }
  lim.process(tl, tr, m);
  const c = ceilLin * 0.999999; // float32 rounding can never push a sample above the ceiling
  for (let i = 0; i < n; i++) {
    let a = tl[i + d], b = tr[i + d];
    if (a > c) a = c; else if (a < -c) a = -c;
    if (b > c) b = c; else if (b < -c) b = -c;
    L[i] = a; R[i] = b;
  }
}

// ═════════════════════════════════════════════ COMPRESSOR
const COMP_PARAMS = [
  num('threshold', 'Threshold', -60, 0, -24, 0.5, 'dB', { mod: true }),
  num('ratio', 'Ratio', 1, 20, 4, 0.1, ':1', { mod: true, curve: 'log' }),
  num('attack', 'Attack', 0.1, 100, 5, 0.1, 'ms', { curve: 'log' }),
  num('release', 'Release', 10, 1000, 120, 1, 'ms', { curve: 'log' }),
  num('makeup', 'Makeup', 0, 24, 6, 0.1, 'dB', { mod: true }),
  num('knee', 'Knee', 0, 24, 6, 0.5, 'dB'),
];

const compressor = {
  name: 'Compressor',
  category: 'Dynamics',
  blurb: 'Evens out the performance so quiet gurgles come up and loud barks stay in check, making the voice denser and more relentless.',
  changesTime: false,
  space: false,
  params: COMP_PARAMS,
  process(buf, p0, ctx) {
    const { L, R, n, fs } = open(buf, ctx);
    const p = readParams(COMP_PARAMS, p0);
    const oL = new Float32Array(n), oR = new Float32Array(n);
    if (!n) return { L: oL, R: oR };
    const mT = modArr(ctx, 'threshold'), mR = modArr(ctx, 'ratio'), mM = modArr(ctx, 'makeup');
    // Level detector: stereo-linked RMS over a 20 ms triangular window (two cascaded 10 ms averages),
    // calibrated so a sine reads its peak level. It follows how loud the voice is rather than chasing
    // every glottal pulse, so a low growl is not distorted by gain ripple, and it is centred on the
    // sample it controls (offline look-ahead), so there is no detector lag to add to the attack time.
    const W = Math.max(1, Math.round(fs * 0.010)), la = W - 1;
    const lev = new Float32Array(n);
    {
      const qL = new Float64Array(W), qR = new Float64Array(W), q2 = new Float64Array(W);
      let sL = 0, sR = 0, s2 = 0, w = 0;
      const inv = 2 / (W * W);
      for (let j = 0; j < n + la; j++) {
        let a = 0, b = 0;
        if (j < n) { a = L[j] * L[j]; b = R[j] * R[j]; }
        sL += a - qL[w]; qL[w] = a;
        sR += b - qR[w]; qR[w] = b;
        const m = sL > sR ? sL : sR;
        s2 += m - q2[w]; q2[w] = m;
        if (++w === W) w = 0;
        if (j >= la) lev[j - la] = s2 > 0 ? s2 * inv : 0; // = 2 × mean square
      }
    }
    const aA = Math.exp(-1 / (fs * p.attack / 1000)), aR = Math.exp(-1 / (fs * p.release / 1000));
    const knee = p.knee, halfK = knee / 2, HALF_DB = DB_PER_NEPER / 2;
    let thr = p.threshold, slope = 1 - 1 / p.ratio, mk = p.makeup, gr = 0;
    for (let i = 0; i < n; i++) {
      if (mT) thr = modAt(mT, i, -60, 0, p.threshold);
      if (mR) slope = 1 - 1 / modAt(mR, i, 1, 20, p.ratio);
      if (mM) mk = modAt(mM, i, 0, 24, p.makeup);
      const pw = lev[i];
      let red = 0;
      if (pw > 1e-14) {
        const over = Math.log(pw) * HALF_DB - thr;
        if (over > halfK) red = slope * over;
        else if (over > -halfK) { const t = over + halfK; red = (slope * t * t) / (2 * knee); } // soft knee
      }
      gr = red + (gr - red) * (red > gr ? aA : aR);
      const g = Math.exp((mk - gr) * LN10_20);
      oL[i] = L[i] * g; oR[i] = R[i] * g;
    }
    return { L: oL, R: oR };
  },
};

// ═════════════════════════════════════════════ GATE
const GATE_PARAMS = [
  num('threshold', 'Threshold', -80, 0, -45, 0.5, 'dB', { mod: true }),
  num('attack', 'Attack', 0.1, 50, 1, 0.1, 'ms', { curve: 'log' }),
  num('hold', 'Hold', 0, 500, 40, 1, 'ms'),
  num('release', 'Release', 5, 500, 80, 1, 'ms', { curve: 'log' }),
  num('range', 'Range', -90, 0, -90, 1, 'dB'),
];
const GATE_HYST_DB = 5; // closes this far below the opening threshold

const gate = {
  name: 'Gate',
  category: 'Dynamics',
  blurb: 'Mutes the room noise and mouth clicks between sounds so growls start and stop cleanly, without chattering on breaths.',
  changesTime: false,
  space: false,
  params: GATE_PARAMS,
  process(buf, p0, ctx) {
    const { L, R, n, fs } = open(buf, ctx);
    const p = readParams(GATE_PARAMS, p0);
    const oL = new Float32Array(n), oR = new Float32Array(n);
    if (!n) return { L: oL, R: oR };
    const mT = modArr(ctx, 'threshold');
    // Look ahead by the attack time (max 3 ms) so the gate is already open when the sound arrives.
    const la = Math.min(Math.round(fs * p.attack / 1000), Math.round(fs * 0.003));
    const envRel = Math.exp(-1 / (fs * 0.008));
    const cA = 1 - Math.exp(-4 / (fs * p.attack / 1000));
    const cR = 1 - Math.exp(-2.5 / (fs * p.release / 1000));
    const holdN = Math.round(fs * p.hold / 1000);
    const floor = p.range <= -89.5 ? 0 : db2lin(p.range);
    let openLin = db2lin(p.threshold), closeLin = db2lin(p.threshold - GATE_HYST_DB);
    let env = 0, isOpen = false, holdC = 0;
    // If the clip starts in the middle of a sound, start open instead of fading in.
    for (let j = 0; j <= la && j < n; j++) {
      if (Math.abs(L[j]) >= openLin || Math.abs(R[j]) >= openLin) { isOpen = true; holdC = holdN; break; }
    }
    let g = isOpen ? 1 : floor;
    for (let i = 0; i < n; i++) {
      if (mT && (i & 15) === 0) {
        const t = modAt(mT, i, -80, 0, p.threshold);
        openLin = db2lin(t); closeLin = db2lin(t - GATE_HYST_DB);
      }
      const j = i + la;
      let a = 0;
      if (j < n) { const x = L[j] < 0 ? -L[j] : L[j], y = R[j] < 0 ? -R[j] : R[j]; a = x > y ? x : y; }
      env = a > env ? a : a + (env - a) * envRel;
      if (env >= openLin) { isOpen = true; holdC = holdN; }
      else if (env < closeLin) { if (holdC > 0) holdC--; else isOpen = false; }
      else if (isOpen) holdC = holdN; // inside the hysteresis band: stay as we are
      const tg = isOpen ? 1 : floor;
      g += (tg - g) * (tg > g ? cA : cR);
      if (g < 1e-7 && tg === 0) g = 0;
      oL[i] = L[i] * g; oR[i] = R[i] * g;
    }
    return { L: oL, R: oR };
  },
};

// ═════════════════════════════════════════════ LIMITER
const LIM_PARAMS = [
  num('ceiling', 'Ceiling', -12, 0, -1, 0.1, 'dB'),
  num('release', 'Release', 10, 500, 80, 1, 'ms', { curve: 'log' }),
  num('gain', 'Input gain', 0, 24, 0, 0.1, 'dB'),
];

const limiter = {
  name: 'Limiter',
  category: 'Dynamics',
  blurb: 'Catches the loudest peaks before they happen, so a scream can be pushed hard and still never clip.',
  changesTime: false,
  space: false,
  params: LIM_PARAMS,
  process(buf, p0, ctx) {
    const { L, R, n, fs } = open(buf, ctx);
    const p = readParams(LIM_PARAMS, p0);
    const oL = new Float32Array(n), oR = new Float32Array(n);
    if (!n) return { L: oL, R: oR };
    const g = db2lin(p.gain);
    for (let i = 0; i < n; i++) { oL[i] = L[i] * g; oR[i] = R[i] * g; }
    limitStereo(oL, oR, n, db2lin(p.ceiling), p.release, fs);
    return { L: oL, R: oR };
  },
};

// ═════════════════════════════════════════════ TRANSIENT SHAPER
const TRANS_PARAMS = [
  num('attack', 'Attack', -1, 1, 0, 0.01, '', { mod: true }),
  num('sustain', 'Sustain', -1, 1, 0, 0.01, '', { mod: true }),
];

function medianOfActive(d, env, n, gateLevel) {
  const step = Math.max(1, Math.floor(n / 8192));
  const tmp = [];
  for (let i = 0; i < n; i += step) if (env[i] > gateLevel) tmp.push(d[i]);
  if (!tmp.length) return 0;
  const a = Float32Array.from(tmp).sort();
  return a[a.length >> 1];
}

const transient = {
  name: 'Transient Shaper',
  category: 'Dynamics',
  blurb: 'Sharpens or softens the bite at the start of each sound, and stretches or chokes the body that follows it.',
  changesTime: false,
  space: false,
  params: TRANS_PARAMS,
  process(buf, p0, ctx) {
    const { L, R, n, fs } = open(buf, ctx);
    const p = readParams(TRANS_PARAMS, p0);
    const oL = new Float32Array(n), oR = new Float32Array(n);
    if (!n) return { L: oL, R: oR };
    const mA = modArr(ctx, 'attack'), mS = modArr(ctx, 'sustain');
    if (!mA && !mS && p.attack === 0 && p.sustain === 0) {
      oL.set(L.subarray(0, n)); oR.set(R.subarray(0, n));
      return { L: oL, R: oR };
    }
    const c = (ms) => Math.exp(-1 / (fs * ms / 1000));
    const cA1 = c(0.7), cA2 = c(25), cRa = c(120), cA3 = c(5), cR3 = c(600), cR4 = c(80), cS = c(1);
    const FLOOR = 1e-5;
    // Pass 1: level-independent detectors. dA = how much faster than the body the level is rising
    // (fast vs slow attack follower); dS = how far into a decay we are (slow vs fast release follower).
    const dA = new Float32Array(n), dS = new Float32Array(n), ev = new Float32Array(n);
    let e1 = FLOOR, e2 = FLOOR, e3 = FLOOR, e4 = FLOOR, pk = 0;
    for (let i = 0; i < n; i++) {
      const al = L[i] < 0 ? -L[i] : L[i], ar = R[i] < 0 ? -R[i] : R[i];
      const x = (al > ar ? al : ar) + FLOOR;
      e1 = x + (e1 - x) * (x > e1 ? cA1 : cRa);
      e2 = x + (e2 - x) * (x > e2 ? cA2 : cRa);
      e3 = x + (e3 - x) * (x > e3 ? cA3 : cR3);
      e4 = x + (e4 - x) * (x > e4 ? cA3 : cR4);
      dA[i] = Math.log(e1 / e2) * DB_PER_NEPER;
      dS[i] = Math.log(e3 / e4) * DB_PER_NEPER;
      ev[i] = e3;
      if (x > pk) pk = x;
    }
    // A pulsing growl keeps both detectors a few dB above zero even when nothing is "happening".
    // Subtract that resting value (the median over the sounding part) so steady sound is left alone.
    const bA = medianOfActive(dA, ev, n, pk * 0.03);
    const bS = medianOfActive(dS, ev, n, pk * 0.03);
    // Pass 2: apply, reading the detectors 2 ms ahead so the very first cycle of an onset is shaped.
    const la = Math.round(fs * 0.002);
    let gs = 0, a = p.attack, s = p.sustain;
    for (let i = 0; i < n; i++) {
      if (mA) a = modAt(mA, i, -1, 1, p.attack);
      if (mS) s = modAt(mS, i, -1, 1, p.sustain);
      const j = i + la < n ? i + la : n - 1;
      let g = 0;
      if (a !== 0) g += clamp((dA[j] - bA) * a * 1.5, -12, 12);
      if (s !== 0) g += clamp((dS[j] - bS) * s * 1.2, -12, 12);
      gs = g + (gs - g) * cS;
      const k = Math.exp(gs * LN10_20);
      oL[i] = L[i] * k; oR[i] = R[i] * k;
    }
    return { L: oL, R: oR };
  },
};

// ═════════════════════════════════════════════ REVERB CORE (shared by reverb + reverseReverb)
// Feedback delay network: N delay lines of mutually prime length, mixed by a Hadamard matrix (lossless,
// maximally diffusing), each with a three-band absorption filter so low / mid / high decay times are set
// independently, half of the lines slowly modulated (12–18 samples of travel) so no standing mode can
// settle: measured, the late tail's spectrum is then within a few dB of pure noise — no metallic ring. In front of it: a band
// limited pre-delay, a tapped early-reflection pattern, and four series allpass diffusers per channel.
// Left and right take orthogonal sign patterns in and out of the network, so the tail is decorrelated.
//
// Times are given at size 0.5; `size` scales every length by 0.55x … 1.8x. `tMul` trims the loop gains so
// the measured mid-band RT60 lands on the Decay knob (the absorption filters shave a little off).
const REV_CHAR = {
  room: { // small, dominated by early reflections, short dense tail
    N: 16, dMin: 8, dMax: 43, warp: 1.0, diff: 0.62, apMs: [2.1, 3.3, 5.2, 7.9], mod: 12, rate: 1.2,
    lf: 0.85, fLo: 200, hfMul: 1.0, fMul: 1.0, tMul: 1.15, inHP: 90, inLP: 17000,
    erShare: 0.5, er: { n: 14, t0: 1.7, t1: 34, slope: 0.9, neg: 0.3, seed: 11 },
  },
  hall: { // large, smooth, slow build
    N: 16, dMin: 22, dMax: 96, warp: 1.0, diff: 0.74, apMs: [4.8, 7.1, 10.9, 15.3], mod: 16, rate: 0.7,
    lf: 1.15, fLo: 240, hfMul: 1.0, fMul: 1.0, tMul: 1.12, inHP: 70, inLP: 18000,
    erShare: 0.14, er: { n: 10, t0: 9, t1: 88, slope: 0.7, neg: 0.3, seed: 23 },
  },
  cave: { // long, dark, uneven: widely spread lines, distinct slap echoes, heavy air absorption
    N: 16, dMin: 29, dMax: 171, warp: 1.7, diff: 0.5, apMs: [6.3, 9.7, 14.9, 22.1], mod: 18, rate: 0.35,
    lf: 1.3, fLo: 190, hfMul: 0.6, fMul: 0.5, tMul: 1.3, inHP: 55, inLP: 6000,
    erShare: 0.22, er: { n: 7, t0: 38, t1: 270, slope: 0.45, neg: 0.15, seed: 37 },
  },
  crypt: { // stone: hard close reflections, then lows that hang and bloom
    N: 16, dMin: 12, dMax: 67, warp: 1.0, diff: 0.55, apMs: [2.9, 4.3, 6.7, 9.1], mod: 12, rate: 0.85,
    lf: 1.6, fLo: 360, hfMul: 0.9, fMul: 0.8, tMul: 1.12, inHP: 45, inLP: 12000,
    erShare: 0.38, er: { n: 12, t0: 3.1, t1: 39, slope: 0.35, neg: 0.2, seed: 53 },
  },
  metal: { // tank / pipe: few short undiffused lines → sparse, pitched, ringing modes
    N: 8, dMin: 1.37, dMax: 11.3, warp: 0.8, diff: 0, apMs: [], mod: 0, rate: 0,
    lf: 0.55, fLo: 320, hfMul: 2.4, fMul: 1.6, tMul: 1.1, inHP: 140, inLP: 18000,
    erShare: 0.06, er: { n: 6, t0: 0.7, t1: 6.5, slope: 0.5, neg: 0.5, seed: 71 },
  },
  swell: { // reverse-reverb tank: very smooth, no discrete reflections
    N: 16, dMin: 19, dMax: 83, warp: 1.0, diff: 0.76, apMs: [4.8, 7.1, 10.9, 15.3], mod: 14, rate: 0.7,
    lf: 1.0, fLo: 240, hfMul: 1.0, fMul: 1.0, tMul: 1.12, inHP: 80, inLP: 18000,
    erShare: 0, er: null,
  },
};
const JIT16 = [0.12, -0.27, 0.31, -0.08, 0.22, -0.33, 0.05, 0.28, -0.19, 0.09, -0.3, 0.17, -0.04, 0.26, -0.22, 0.02];

function isPrime(v) {
  if (v < 2) return false;
  if (v % 2 === 0) return v === 2;
  for (let d = 3; d * d <= v; d += 2) if (v % d === 0) return false;
  return true;
}
function nextPrime(v) { while (!isPrime(v)) v++; return v; }
const hadSign = (r, k) => { let x = r & k, s = 1; while (x) { s = -s; x &= x - 1; } return s; };

function buildReverb(name, size, decay, damping, fs) {
  const ch = REV_CHAR[name] || REV_CHAR.hall;
  const T = clamp(decay, 0.05, 30);
  // A space cannot die away faster than sound crosses it: for very short decays the lines shrink so the
  // longest one still recirculates about six times within the decay (keeps short settings dense).
  const sizeScale = 0.55 * Math.pow(1.8 / 0.55, clamp(size, 0, 1));
  const scale = Math.min(sizeScale, (170 * T) / ch.dMax);
  const N = ch.N, perm = N === 16 ? 7 : 3;
  const len = new Int32Array(N);
  const used = new Set();
  let sumLen = 0, maxLen = 0;
  for (let i = 0; i < N; i++) {
    const u = clamp((i + JIT16[i]) / (N - 1), 0, 1);
    const ms = ch.dMin * Math.pow(ch.dMax / ch.dMin, Math.pow(u, ch.warp)) * scale;
    let l = nextPrime(Math.max(11, Math.round((ms * fs) / 1000)));
    while (used.has(l)) l = nextPrime(l + 1);
    used.add(l);
    len[(i * perm) % N] = l;
    sumLen += l;
    if (l > maxLen) maxLen = l;
  }
  // Decay per band: `decay` is the mid-band RT60; highs die faster with damping; lows per character.
  const rH = clamp(0.9 * Math.pow(0.078, damping) * ch.hfMul, 0.03, 1);
  const fHi = clamp(10000 * Math.pow(0.12, damping) * ch.fMul, 400, 16000);
  const kH = new Float64Array(N), k1 = new Float64Array(N), k2 = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    const e = (-3 * len[k]) / (fs * T * ch.tMul);
    const gM = Math.pow(10, e), gH = Math.pow(10, e / rH), gL = Math.pow(10, e / ch.lf);
    kH[k] = gH; k1[k] = gM - gH; k2[k] = gL - gM;
  }
  // Slow modulation on every other line.
  const modDepth = new Float64Array(N), modEps = new Float64Array(N), modPh = new Float64Array(N);
  let maxDepth = 0;
  if (ch.mod > 0) {
    for (let k = 1; k < N; k += 2) {
      const d = Math.min(ch.mod * (0.6 + (0.4 * k) / N), len[k] * 0.2);
      modDepth[k] = d;
      const hz = ch.rate * (0.7 + 0.6 * ((k * 0.618034) % 1));
      modEps[k] = 2 * Math.sin((Math.PI * hz) / fs);
      modPh[k] = TWO_PI * ((k * 0.381966) % 1);
      if (d > maxDepth) maxDepth = d;
    }
  }
  // In / out vectors: orthogonal Hadamard rows.
  const bL = new Float64Array(N), bR = new Float64Array(N), cL = new Float64Array(N), cR = new Float64Array(N);
  const lvl = Math.pow(T / 1.8, 0.15); // longer spaces get a little louder, not sqrt(T) louder
  const meanLenS = sumLen / N / fs;
  // Unit-energy tail: a steady sound comes out of the reverb about as loud as it went in.
  const lateG = lvl * Math.sqrt(1 - ch.erShare) * Math.sqrt((13.8155 * meanLenS) / T);
  const inG = 1 / Math.sqrt(2 * N);
  for (let k = 0; k < N; k++) {
    bL[k] = hadSign(5 % N, k) * inG; bR[k] = hadSign(10 % N, k) * inG;
    cL[k] = hadSign(3 % N, k) * lateG; cR[k] = hadSign(12 % N, k) * lateG;
  }
  // Early reflections.
  let er = null;
  if (ch.er && ch.erShare > 0) {
    const r = prng(ch.er.seed), e = ch.er;
    er = { g: lvl * Math.sqrt(ch.erShare), t: [new Int32Array(e.n), new Int32Array(e.n)], a: [new Float64Array(e.n), new Float64Array(e.n)] };
    for (let c = 0; c < 2; c++) {
      let ss = 0;
      for (let k = 0; k < e.n; k++) {
        const u = clamp((k + 0.7 * (r() - 0.5)) / (e.n - 1), 0, 1);
        const ms = e.t0 * Math.pow(e.t1 / e.t0, u) * scale;
        let a = Math.pow(e.t0 * scale / ms, e.slope) * (0.75 + 0.5 * r());
        if (k > 0 && r() < e.neg) a = -a;
        er.t[c][k] = Math.max(1, Math.round((ms * fs) / 1000));
        er.a[c][k] = a; ss += a * a;
      }
      const nrm = 1 / Math.sqrt(ss);
      for (let k = 0; k < e.n; k++) er.a[c][k] *= nrm;
    }
  }
  // Input diffusers (slightly different lengths left/right).
  const apL = [], apR = [];
  const apScale = (0.7 + 0.6 * clamp(size, 0, 1)) * (scale / sizeScale);
  for (let k = 0; k < ch.apMs.length; k++) {
    apL.push(nextPrime(Math.max(7, Math.round((ch.apMs[k] * apScale * fs) / 1000))));
    apR.push(nextPrime(Math.max(7, Math.round((ch.apMs[k] * apScale * 1.071 * fs) / 1000)) + 2));
  }
  return {
    N, len, maxLen, maxDepth, kH, k1, k2, bL, bR, cL, cR, er, apL, apR, apG: ch.diff,
    a1: 1 - Math.exp((-TWO_PI * fHi) / fs), a2: 1 - Math.exp((-TWO_PI * ch.fLo) / fs),
    modDepth, modEps, modPh, inHP: ch.inHP, inLP: ch.inLP,
  };
}

function allpassInPlace(x, start, end, D, g) {
  const buf = new Float32Array(D);
  let w = 0;
  for (let i = start; i < end; i++) {
    const d = buf[w], v = x[i] + g * d;
    x[i] = d - g * v;
    buf[w] = v;
    if (++w === D) w = 0;
  }
}

/** 100 % wet reverb of in[0..n) into new buffers of length outLen; `pd` = pre-delay in samples. */
function runReverb(inL, inR, n, outLen, pd, c, fs) {
  const oL = new Float32Array(outLen), oR = new Float32Array(outLen);
  if (n <= 0 || outLen <= pd) return { L: oL, R: oR };
  // 1. band-limit + pre-delay
  const xL = new Float32Array(outLen), xR = new Float32Array(outLen);
  const xEnd = Math.min(outLen, pd + n + Math.round(0.06 * fs));
  {
    const hL = new Biquad().hp(fs, c.inHP), hR = new Biquad().hp(fs, c.inHP);
    const lL = new Biquad().lp(fs, c.inLP), lR = new Biquad().lp(fs, c.inLP);
    for (let i = pd; i < xEnd; i++) {
      const j = i - pd;
      xL[i] = lL.run(hL.run(j < n ? inL[j] : 0));
      xR[i] = lR.run(hR.run(j < n ? inR[j] : 0));
    }
  }
  // 2. early reflections (taken before diffusion so they stay crisp)
  if (c.er) {
    for (let chn = 0; chn < 2; chn++) {
      const x = chn ? xR : xL, o = chn ? oR : oL, tt = c.er.t[chn], aa = c.er.a[chn];
      for (let k = 0; k < tt.length; k++) {
        const off = tt[k], g = aa[k] * c.er.g, end = Math.min(xEnd, outLen - off);
        for (let i = pd; i < end; i++) o[i + off] += g * x[i];
      }
    }
  }
  // 3. input diffusion
  for (let k = 0; k < c.apL.length; k++) {
    allpassInPlace(xL, pd, outLen, c.apL[k], c.apG);
    allpassInPlace(xR, pd, outLen, c.apR[k], c.apG);
  }
  // 4. the network
  const N = c.N;
  let CAP = 64;
  while (CAP < c.maxLen + c.maxDepth + 8) CAP <<= 1;
  const mask = CAP - 1;
  const dl = new Float32Array(N * CAP);
  const len = c.len, md = c.modDepth, me = c.modEps;
  const ls = new Float64Array(N), lc = new Float64Array(N);
  for (let k = 0; k < N; k++) { ls[k] = Math.sin(c.modPh[k]); lc[k] = Math.cos(c.modPh[k]); }
  const lp1 = new Float64Array(N), lp2 = new Float64Array(N), t = new Float64Array(N);
  const { kH, k1, k2, bL, bR, cL, cR, a1, a2 } = c;
  const hs = 1 / Math.sqrt(N);
  let w = 0;
  for (let i = pd; i < outLen; i++) {
    const xl = xL[i], xr = xR[i];
    let sl = 0, sr = 0;
    for (let k = 0; k < N; k++) {
      const off = k * CAP;
      let v;
      const d = md[k];
      if (d !== 0) {
        const s = ls[k] + me[k] * lc[k];
        lc[k] -= me[k] * s; ls[k] = s;
        const pos = w + CAP - len[k] - d * s;
        const ip = pos | 0, fr = pos - ip;
        const a = dl[off + (ip & mask)];
        v = a + (dl[off + ((ip + 1) & mask)] - a) * fr;
      } else v = dl[off + ((w - len[k]) & mask)];
      sl += cL[k] * v; sr += cR[k] * v;
      const q1 = lp1[k] + a1 * (v - lp1[k]); lp1[k] = q1;
      const q2 = lp2[k] + a2 * (v - lp2[k]); lp2[k] = q2;
      t[k] = kH[k] * v + k1[k] * q1 + k2[k] * q2;
    }
    for (let h = 1; h < N; h <<= 1) { // fast Walsh–Hadamard transform
      for (let b = 0; b < N; b += h << 1) {
        for (let j = b; j < b + h; j++) { const p = t[j], q = t[j + h]; t[j] = p + q; t[j + h] = p - q; }
      }
    }
    for (let k = 0; k < N; k++) dl[k * CAP + w] = t[k] * hs + bL[k] * xl + bR[k] * xr;
    w = (w + 1) & mask;
    oL[i] += sl; oR[i] += sr;
  }
  return { L: oL, R: oR };
}

// ═════════════════════════════════════════════ REVERB
const REV_PARAMS = [
  choice('character', 'Character', ['room', 'hall', 'cave', 'crypt', 'metal'], 'hall'),
  num('size', 'Size', 0, 1, 0.5, 0.01, ''),
  num('decay', 'Decay', 0.1, 10, 1.8, 0.01, 's', { curve: 'log' }),
  num('damping', 'Damping', 0, 1, 0.5, 0.01, ''),
  num('predelay', 'Pre-delay', 0, 200, 10, 1, 'ms'),
];
const reverbTailS = (p) => p.predelay / 1000 + 1.25 * p.decay + 0.2;

const reverb = {
  name: 'Reverb',
  category: 'Space',
  blurb: 'Puts the creature in a place: a tight room, a wide hall, a long dark cave, a stone crypt or a ringing metal tank.',
  changesTime: false,
  space: true,
  tail(p) { return reverbTailS(readParams(REV_PARAMS, p)); },
  params: REV_PARAMS,
  process(buf, p0, ctx) {
    const { L, R, n, fs } = open(buf, ctx);
    const p = readParams(REV_PARAMS, p0);
    const tailN = Math.round(reverbTailS(p) * fs), outLen = n + tailN;
    if (!n || !(peakOf(L, R, n) > 0)) return { L: new Float32Array(outLen), R: new Float32Array(outLen) };
    const cfg = buildReverb(p.character, p.size, p.decay, p.damping, fs);
    const out = runReverb(L, R, n, outLen, Math.round((p.predelay * fs) / 1000), cfg, fs);
    fadeOut(out.L, out.R, outLen - Math.round((0.2 * p.decay + 0.1) * fs), outLen);
    return out;
  },
};

// ═════════════════════════════════════════════ REVERSE REVERB
const RREV_PARAMS = [
  num('decay', 'Decay', 0.2, 6, 1.5, 0.01, 's', { curve: 'log' }),
  num('size', 'Size', 0, 1, 0.6, 0.01, ''),
  num('damping', 'Damping', 0, 1, 0.5, 0.01, ''),
  num('swell', 'Swell level', 0, 1, 0.7, 0.01, ''),
  toggle('keepDry', 'Keep voice', true),
];
const rrevPrerollS = (p) => 1.15 * p.decay + 0.15;

const reverseReverb = {
  name: 'Reverse Reverb',
  category: 'Space',
  blurb: 'A ghostly swell that rises out of silence and is sucked into the voice just before it sounds.',
  changesTime: true, // prepends a pre-roll of (1.15 × decay + 0.15) seconds
  space: true,
  preroll(p) { return rrevPrerollS(readParams(RREV_PARAMS, p)); },
  params: RREV_PARAMS,
  process(buf, p0, ctx) {
    const { L, R, n, fs } = open(buf, ctx);
    const p = readParams(RREV_PARAMS, p0);
    const P = Math.round(rrevPrerollS(p) * fs), outLen = n + P;
    const oL = new Float32Array(outLen), oR = new Float32Array(outLen);
    if (!n) return { L: oL, R: oR };
    if (p.swell > 0 && peakOf(L, R, n) > 0) {
      // reverse → reverb → reverse back: every sound is preceded by its own tail played backwards
      const rL = new Float32Array(n), rR = new Float32Array(n);
      for (let i = 0, j = n - 1; i < n; i++, j--) { rL[i] = L[j]; rR[i] = R[j]; }
      const cfg = buildReverb('swell', p.size, p.decay, p.damping, fs);
      const wet = runReverb(rL, rR, n, outLen, 0, cfg, fs);
      fadeOut(wet.L, wet.R, outLen - Math.round((0.2 * p.decay + 0.1) * fs), outLen);
      const g = p.swell / 0.7;
      for (let i = 0, j = outLen - 1; i < outLen; i++, j--) { oL[i] = wet.L[j] * g; oR[i] = wet.R[j] * g; }
    }
    if (p.keepDry) for (let i = 0; i < n; i++) { oL[P + i] += L[i]; oR[P + i] += R[i]; }
    return { L: oL, R: oR };
  },
};

// ═════════════════════════════════════════════ DELAY
const DELAY_PARAMS = [
  num('timeMs', 'Time', 1, 1500, 250, 1, 'ms', { mod: true, curve: 'log' }),
  num('feedback', 'Feedback', 0, 0.95, 0.4, 0.01, '', { mod: true }),
  num('tone', 'Tone', 500, 16000, 4000, 10, 'Hz', { curve: 'log' }),
  toggle('pingpong', 'Ping-pong', false),
];
const DELAY_MAX_TAIL = 8;
function delayTailS(p) {
  const t = p.timeMs / 1000;
  const reps = p.feedback > 0.001 ? Math.ceil(Math.log(0.001) / Math.log(p.feedback)) : 0; // repeats down to -60 dB
  return Math.min(DELAY_MAX_TAIL, t * (1 + reps) + 0.05);
}
/** Transparent below full scale, then squashes smoothly toward ±2: keeps the echo loop from building up. */
function softClip(x) {
  if (x > 1) return 1 + Math.tanh(x - 1);
  if (x < -1) return -1 - Math.tanh(-x - 1);
  return x;
}
function hermite(b, mask, pos) {
  const i = pos | 0, f = pos - i;
  const xm = b[(i - 1) & mask], x0 = b[i & mask], x1 = b[(i + 1) & mask], x2 = b[(i + 2) & mask];
  const c = (x1 - xm) * 0.5, v = x0 - x1, w = c + v, a = w + v + (x2 - x0) * 0.5;
  return ((a * f - (w + a)) * f + c) * f + x0;
}

const delay = {
  name: 'Delay',
  category: 'Space',
  blurb: 'Repeats the voice as echoes that fade and darken, from a metallic slap to a long canyon call, optionally bouncing left and right.',
  changesTime: false,
  space: true,
  tail(p) { return delayTailS(readParams(DELAY_PARAMS, p)); },
  params: DELAY_PARAMS,
  process(buf, p0, ctx) {
    const { L, R, n, fs } = open(buf, ctx);
    const p = readParams(DELAY_PARAMS, p0);
    const tailS = delayTailS(p), tailN = Math.round(tailS * fs), outLen = n + tailN;
    const oL = new Float32Array(outLen), oR = new Float32Array(outLen);
    if (!n || !(peakOf(L, R, n) > 0)) return { L: oL, R: oR };
    const mT = modArr(ctx, 'timeMs'), mF = modArr(ctx, 'feedback');
    let maxMs = p.timeMs;
    if (mT) for (let i = 0; i < mT.length; i++) if (mT[i] > maxMs) maxMs = mT[i];
    maxMs = clamp(maxMs, 1, 1500);
    let cap = 16;
    const need = Math.ceil((maxMs * fs) / 1000) + 8;
    while (cap < need) cap <<= 1;
    const mask = cap - 1;
    const bl = new Float32Array(cap), br = new Float32Array(cap);
    const lpL = new Biquad().lp(fs, p.tone), lpR = new Biquad().lp(fs, p.tone);
    const hpA = 1 - Math.exp((-TWO_PI * 45) / fs); // keeps rumble from piling up in the loop
    let hL = 0, hR = 0;
    let dSm = ((mT ? modAt(mT, 0, 1, 1500, p.timeMs) : p.timeMs) * fs) / 1000;
    const dInt = Math.max(1, Math.round(dSm));
    let fb = p.feedback, w = 0;
    const ping = p.pingpong;
    for (let i = 0; i < outLen; i++) {
      const xl = i < n ? L[i] : 0, xr = i < n ? R[i] : 0;
      if (mF) fb = modAt(mF, i, 0, 0.95, p.feedback);
      let dL, dR;
      if (mT) { // moving delay time: glide it and read between samples (tape-style pitch bend)
        dSm += ((modAt(mT, i, 1, 1500, p.timeMs) * fs) / 1000 - dSm) * 0.0015;
        const pos = w - dSm + cap;
        dL = hermite(bl, mask, pos); dR = hermite(br, mask, pos);
      } else {
        const rp = (w - dInt) & mask;
        dL = bl[rp]; dR = br[rp];
      }
      let fl = lpL.run(dL), fr = lpR.run(dR);
      hL += hpA * (fl - hL); fl -= hL;
      hR += hpA * (fr - hR); fr -= hR;
      oL[i] = fl; oR[i] = fr;
      if (ping) { bl[w] = 0.5 * (xl + xr) + softClip(fb * fr); br[w] = softClip(fb * fl); }
      else { bl[w] = xl + softClip(fb * fl); br[w] = xr + softClip(fb * fr); }
      w = (w + 1) & mask;
      if ((i & 1023) === 0) {
        lpL.flush(); lpR.flush();
        if (Math.abs(hL) < 1e-25) hL = 0;
        if (Math.abs(hR) < 1e-25) hR = 0;
      }
    }
    fadeOut(oL, oR, outLen - Math.max(Math.round(0.03 * fs), Math.round(tailN * (tailS >= DELAY_MAX_TAIL ? 0.3 : 0.1))), outLen);
    return { L: oL, R: oR };
  },
};

// ═════════════════════════════════════════════ FFT (radix-2, in place)
const FFT_PLANS = new Map();
function fftPlan(N) {
  let pl = FFT_PLANS.get(N);
  if (pl) return pl;
  const half = N >> 1;
  const cos = new Float64Array(half), sin = new Float64Array(half);
  for (let i = 0; i < half; i++) { const a = (TWO_PI * i) / N; cos[i] = Math.cos(a); sin[i] = Math.sin(a); }
  const rev = new Uint32Array(N);
  let bits = 0;
  while ((1 << bits) < N) bits++;
  for (let i = 1; i < N; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  pl = { cos, sin, rev };
  if (FFT_PLANS.size >= 6) FFT_PLANS.clear();
  FFT_PLANS.set(N, pl);
  return pl;
}
/** In-place complex FFT of length re.length (a power of two). Inverse is unscaled. */
function fft(re, im, inverse) {
  const N = re.length;
  if (N < 2) return;
  const { cos, sin, rev } = fftPlan(N);
  for (let i = 0; i < N; i++) {
    const j = rev[i];
    if (j > i) { const a = re[i]; re[i] = re[j]; re[j] = a; const b = im[i]; im[i] = im[j]; im[j] = b; }
  }
  const sg = inverse ? 1 : -1;
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = i, k = 0; j < i + half; j++, k += step) {
        const wr = cos[k], wi = sg * sin[k];
        const m = j + half;
        const xr = re[m], xi = im[m];
        const tr = wr * xr - wi * xi, ti = wr * xi + wi * xr;
        re[m] = re[j] - tr; im[m] = im[j] - ti;
        re[j] += tr; im[j] += ti;
      }
    }
  }
}

// ═════════════════════════════════════════════ CONVOLUTION — impulse-response generators
// Every generator works in "filter gain" units: a direct impulse of 1 is a flat gain of 1, and a mode
// with peak gain g boosts its frequency by g. `T` (the Length knob) scales how long everything rings.
// `s` = structure PRNG (same sequence for both channels: where the resonances and grains are),
// `d` = detail PRNG (differs per channel: small level differences and noise, which give width).

/** Damped sinusoid y[n] = A·r^n·sin(ωn + φ), scaled so the resonance has peak gain `gain`. */
function addMode(h, M, f, t60, gain, phase, fs) {
  if (!(f > 10) || f >= fs * 0.46 || !(t60 > 0)) return;
  const w = (TWO_PI * f) / fs, r = Math.exp(-6.9078 / (t60 * fs));
  const amp = gain * 2 * (1 - r);
  const c1 = 2 * r * Math.cos(w), c2 = -r * r;
  let y1 = (amp * Math.sin(phase - w)) / r, y2 = (amp * Math.sin(phase - 2 * w)) / (r * r);
  const len = Math.min(M, Math.ceil(t60 * fs * 1.6));
  for (let i = 0; i < len; i++) {
    const y = c1 * y1 + c2 * y2;
    h[i] += y; y2 = y1; y1 = y;
  }
}
function addModes(h, M, T, fs, list, sc, jit, s, d) {
  for (let k = 0; k < list.length; k++) {
    const m = list[k];
    const f = m[0] * sc * (1 - jit + 2 * jit * s());
    addMode(h, M, f, Math.max(0.002, T * m[1]), m[2] * (0.75 + 0.5 * d()), 0, fs);
  }
}
/** Band-limited noise burst with exponential decay, scaled to roughly `gain` in its pass band. */
function addNoise(h, M, start, t60, gain, rng, lpHz, hpHz, fs) {
  const len = Math.min(M - start, Math.ceil(t60 * fs * 1.4));
  if (len <= 0) return;
  const f1 = new Biquad().lp(fs, lpHz), f2 = new Biquad().hp(fs, hpHz);
  const dec = Math.exp(-6.9078 / (t60 * fs));
  let e = gain / Math.sqrt(Math.max(1, (t60 * fs) / 41.4));
  for (let i = 0; i < len; i++) {
    h[start + i] += f2.run(f1.run(rng() * 2 - 1)) * e;
    e *= dec;
  }
}
/** Impulse response of a feedback comb y[n] = x[n] + sign·r·LP(y[n−D]); optionally without the direct hit. */
function addComb(h, M, D, r, lpCoef, sign, gain, direct) {
  const b = new Float64Array(D);
  let w = 0, lp = 0;
  for (let i = 0; i < M; i++) {
    lp += lpCoef * (b[w] - lp);
    const y = (i === 0 ? gain : 0) + sign * r * lp;
    b[w] = y;
    if (++w === D) w = 0;
    if (i > 0 || direct) h[i] += y;
    if (i > D && Math.abs(lp) < 1e-12 && Math.abs(y) < 1e-12) break;
  }
}

const IR_GEN = {
  // Short formant-like resonances of a big wet throat.
  throat(h, M, T, fs, s, d) {
    h[0] += 0.12;
    addModes(h, M, T, fs, [[380, 0.16, 1], [930, 0.13, 0.9], [2150, 0.10, 0.7], [3150, 0.08, 0.55], [4300, 0.06, 0.4]],
      0.88 + 0.24 * s(), 0.05, s, d);
    addNoise(h, M, 0, Math.max(0.003, 0.03 * T), 0.1, d, 7000, 1800, fs);
  },
  // Tiny bony cavity: close hard reflections plus thin, high resonances.
  skull(h, M, T, fs, s, d) {
    h[0] += 0.2;
    for (let k = 0; k < 5; k++) {
      const at = Math.round((0.00015 + 0.0015 * s()) * fs), sign = s() < 0.5 ? -1 : 1;
      if (at < M) h[at] += sign * (0.1 + 0.12 * d());
    }
    addModes(h, M, T, fs, [[1150, 0.07, 0.7], [1780, 0.06, 1], [2600, 0.05, 0.9], [3500, 0.045, 0.7], [4700, 0.04, 0.5], [6100, 0.03, 0.35]],
      0.9 + 0.2 * s(), 0.06, s, d);
  },
  // Narrow tube closed at one end: a hollow, pitched "honk" on odd harmonics, plus the wall ringing.
  pipe(h, M, T, fs, s, d) {
    const D = Math.max(8, Math.round(((3.2 + 1.8 * s()) * fs) / 1000) + Math.round(d() * 2 - 1));
    const r = Math.pow(10, (-3 * D) / (fs * Math.max(0.01, T * 0.9)));
    addComb(h, M, D, r, 0.42, -1, 1, true);
    addModes(h, M, T, fs, [[1270, 0.25, 2.2], [2930, 0.2, 1.7], [4410, 0.15, 1.2]], 0.9 + 0.2 * s(), 0.05, s, d);
  },
  // Big concrete drain: slow flutter between the walls and a dark wash behind it.
  culvert(h, M, T, fs, s, d) {
    h[0] += 0.5;
    const D1 = Math.max(16, Math.round(((11 + 5 * s()) * fs) / 1000) + Math.round(d() * 4 - 2));
    const D2 = Math.max(16, Math.round(((19 + 8 * s()) * fs) / 1000) + Math.round(d() * 4 - 2));
    const Tc = Math.max(0.02, T);
    addComb(h, M, D1, Math.pow(10, (-3 * D1) / (fs * Tc)), 0.28, 1, 0.55, false);
    addComb(h, M, D2, Math.pow(10, (-3 * D2) / (fs * Tc)), 0.22, 1, 0.5, false);
    addNoise(h, M, Math.min(M - 1, Math.round(0.002 * fs)), Math.max(0.01, 0.8 * T), 0.9, d, 2200, 90, fs);
  },
  // Sparse gritty impulses: the voice breaks up into a rattle of small stones.
  gravel(h, M, T, fs, s, d) {
    h[0] += 1;
    let t = 0;
    for (;;) {
      const rate = 90 + 420 * Math.exp(-t / (0.25 * M)); // grains per second, thinning out
      t += (-Math.log(1 - 0.999 * s()) * fs) / rate + 3;
      const at = Math.floor(t);
      if (at >= M - 64) break;
      const u = s(), amp = Math.exp((-5.9 * t) / M) * (0.25 + 0.75 * u * u) * (s() < 0.5 ? -1 : 1) * (0.6 + 0.8 * d());
      const pebble = s() < 0.25, glen = 12 + Math.floor(40 * s());
      if (pebble) for (let j = 0; j < glen; j++) h[at + j] += amp * 0.6 * (d() * 2 - 1) * (1 - j / glen);
      else { h[at] += amp; h[at + 1] -= amp * (0.1 + 0.3 * d()); }
    }
  },
  // Damped, wet low-mid thuds: meat and fluid, nothing rings.
  flesh(h, M, T, fs, s, d) {
    h[0] += 0.08;
    addModes(h, M, T, fs, [[85, 0.22, 1], [150, 0.18, 0.9], [235, 0.14, 0.8], [360, 0.10, 0.6], [520, 0.08, 0.4]],
      0.9 + 0.2 * s(), 0.12, s, d);
    addNoise(h, M, 0, Math.max(0.004, 0.03 * T), 0.6, d, 900, 60, fs); // the splat
    const slaps = 3 + Math.floor(3 * s());
    for (let k = 0; k < slaps; k++) {
      const u = s(), at = Math.round((0.015 + 0.12 * u * u) * T * fs), lp = 600 + 400 * s(), dec = Math.max(0.004, (0.03 + 0.04 * s()) * T);
      if (at < M - 8) addNoise(h, M, at, dec, 0.4 * (1 - 0.7 * u) * (0.5 + d()), d, lp, 60, fs);
    }
  },
  // Thin steel sheet: a dense cloud of inharmonic modes that clangs and shimmers.
  'sheet-metal'(h, M, T, fs, s, d) {
    const f0 = 78 * (0.85 + 0.3 * s());
    const modes = [];
    for (let m = 1; m <= 9; m++) for (let q = 1; q <= 9; q++) {
      const f = f0 * Math.pow(m * m + 1.7 * q * q, 0.9), u1 = s(), u2 = s(), u3 = s();
      if (f > 120 && f < 11000) modes.push([f, u1, u2, u3]);
    }
    modes.sort((a, b) => a[0] - b[0]);
    const keep = Math.min(modes.length, 60), stride = modes.length / keep;
    for (let k = 0; k < keep; k++) {
      const m = modes[Math.floor(k * stride)];
      const t60 = Math.max(0.004, (T * 1.3 * (0.55 + 0.7 * m[1])) / (1 + m[0] / 4000));
      addMode(h, M, m[0], t60, ((0.35 + 0.65 * m[2]) / (1 + m[0] / 6000)) * (0.7 + 0.6 * d()), TWO_PI * m[3], fs);
    }
    addNoise(h, M, 0, 0.004, 0.5, d, 9000, 1500, fs);
  },
  // Hollow wooden body: a dull knock with short warm resonances.
  wood(h, M, T, fs, s, d) {
    h[0] += 0.1;
    addModes(h, M, T, fs, [[165, 0.14, 0.8], [290, 0.12, 1], [455, 0.09, 0.9], [730, 0.07, 0.7], [1120, 0.05, 0.5], [1750, 0.035, 0.35], [2600, 0.025, 0.25]],
      0.9 + 0.2 * s(), 0.05, s, d);
    addNoise(h, M, 0, Math.max(0.004, 0.012 * T), 0.25, d, 2500, 120, fs);
  },
};
const IR_POST = { // [high-pass Hz, low-pass Hz] applied to the finished response (0 = none)
  throat: [0, 0], skull: [400, 0], pipe: [0, 0], culvert: [0, 5000], gravel: [150, 0], flesh: [0, 1500], 'sheet-metal': [0, 0], wood: [0, 6000],
};

function filterInPlace(h, M, bq) { for (let i = 0; i < M; i++) h[i] = bq.run(h[i]); }
/** Brightness: 0 = muffled (low-pass down to 700 Hz), 0.5 = as generated, 1 = +14 dB of top end. */
function tiltIR(h, M, b, fs) {
  if (b < 0.49) {
    filterInPlace(h, M, new Biquad().lp(fs, 18000 * Math.pow(700 / 18000, (0.5 - b) / 0.5)));
  } else if (b > 0.51) {
    const g = db2lin((14 * (b - 0.5)) / 0.5) - 1, hp = new Biquad().hp(fs, 2500);
    for (let i = 0; i < M; i++) h[i] += g * hp.run(h[i]);
  }
}
function finishIR(h, M, bright, fs, post, fadeFrac) {
  filterInPlace(h, M, new Biquad().hp(fs, 25)); // no DC / sub-rumble
  if (post && post[0]) filterInPlace(h, M, new Biquad().hp(fs, post[0]));
  if (post && post[1]) filterInPlace(h, M, new Biquad().lp(fs, post[1]));
  tiltIR(h, M, bright, fs);
  const fl = Math.min(M, Math.max(8, Math.floor(M * fadeFrac)));
  for (let i = 0; i < fl; i++) h[M - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / fl);
}
function makeIR(kind, M, T, bright, seedA, seedB, fs) {
  const gen = IR_GEN[kind] || IR_GEN.throat;
  const hL = new Float64Array(M), hR = new Float64Array(M);
  gen(hL, M, T, fs, prng(seedA), prng(seedB));
  gen(hR, M, T, fs, prng(seedA), prng(seedB ^ 0x9E3779B9));
  finishIR(hL, M, bright, fs, IR_POST[kind], 0.1);
  finishIR(hR, M, bright, fs, IR_POST[kind], 0.1);
  return { L: hL, R: hR, len: M };
}
/** Turn another recording into an impulse response: trim to its onset, window, de-muddy. */
function sidechainIR(sc, M, bright, fs) {
  if (!sc || !sc.L || !sc.L.length) return null;
  const sL = sc.L, sR = sc.R && sc.R.length === sL.length ? sc.R : sL, len = sL.length;
  let pk = 0;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(sL[i]), b = Math.abs(sR[i]);
    if (a > pk && a < Infinity) pk = a;
    if (b > pk && b < Infinity) pk = b;
  }
  if (!(pk > 1e-6)) return null;
  let start = 0;
  while (start < len && Math.abs(sL[start]) < 0.05 * pk && Math.abs(sR[start]) < 0.05 * pk) start++;
  start = Math.max(0, start - 24);
  const m = Math.min(M, len - start);
  if (m < 8) return null;
  const hL = new Float64Array(m), hR = new Float64Array(m);
  const fin = start > 0 ? Math.min(24, m) : 0;
  let pl = 0, pr = 0;
  for (let i = 0; i < m; i++) {
    let a = sL[start + i], b = sR[start + i];
    if (a - a !== 0) a = 0;
    if (b - b !== 0) b = 0;
    const g = i < fin ? (i + 0.5) / fin : 1;
    // Voice × recording multiplies two bass-heavy spectra; pre-emphasis keeps the result from turning to mud.
    hL[i] = (a - 0.9 * pl) * g; hR[i] = (b - 0.9 * pr) * g;
    pl = a; pr = b;
  }
  finishIR(hL, m, bright, fs, null, 0.35);
  finishIR(hR, m, bright, fs, null, 0.35);
  return { L: hL, R: hR, len: m };
}

// ═════════════════════════════════════════════ CONVOLUTION
const IR_NAMES = ['throat', 'skull', 'pipe', 'culvert', 'gravel', 'flesh', 'sheet-metal', 'wood', 'sidechain'];
const CONV_PARAMS = [
  choice('ir', 'Body', IR_NAMES, 'throat'),
  num('length', 'Length', 0.05, 2, 0.4, 0.01, 's', { curve: 'log' }),
  num('brightness', 'Brightness', 0, 1, 0.5, 0.01, ''),
];

const CONV_GAIN_SLACK = 3.1623; // energy-matching gain may move ±10 dB around the typical-voice gain
const CONV_PEAK_CAP = 2.8184;   // +9 dB

const convolution = {
  name: 'Convolution',
  category: 'Texture',
  blurb: 'Makes the voice sound as if it comes from inside something: a throat, a skull, a pipe, gravel, flesh, sheet metal, wood, or any recording you pick.',
  changesTime: false,
  space: false,
  tail(p) { return readParams(CONV_PARAMS, p).length; },
  params: CONV_PARAMS,
  process(buf, p0, ctx) {
    const { L, R, n, fs } = open(buf, ctx);
    const p = readParams(CONV_PARAMS, p0);
    const M = Math.max(16, Math.round(p.length * fs));
    const outLen = n + Math.round(p.length * fs);
    const oL = new Float32Array(outLen), oR = new Float32Array(outLen);
    const rand = getRand(ctx);
    const seedA = drawSeed(rand), seedB = drawSeed(rand); // always two draws, whatever the body
    if (!n || !(peakOf(L, R, n) > 0)) return { L: oL, R: oR };
    let ir = p.ir === 'sidechain' ? sidechainIR(ctx && ctx.sidechain, M, p.brightness, fs) : null;
    if (!ir) ir = makeIR(p.ir === 'sidechain' ? 'throat' : p.ir, M, p.length, p.brightness, seedA, seedB, fs);
    let N = 2;
    while (N < n + ir.len) N <<= 1;
    // One complex FFT carries both channels: z = L + iR. Same for the stereo impulse response.
    const aRe = new Float64Array(N), aIm = new Float64Array(N), hRe = new Float64Array(N), hIm = new Float64Array(N);
    for (let i = 0; i < n; i++) { aRe[i] = L[i]; aIm[i] = R[i]; }
    hRe.set(ir.L); hIm.set(ir.R);
    fft(aRe, aIm, false);
    fft(hRe, hIm, false);
    // Multiply per channel; meanwhile add up the energy going in and coming out, so the response can be
    // normalised against this very voice: whatever the body, the result carries the energy of the input.
    // A second, input-independent measure (the response's gain for a typical voice spectrum: flat
    // 100–600 Hz, falling above) bounds that gain, so a sound the body barely passes (rumble into
    // 'skull', say) comes out quiet instead of being amplified without limit.
    const half = N >> 1, df = fs / N;
    let sX = 0, sY = 0, sW = 0, sH = 0;
    for (let k = 0; k <= half; k++) {
      const m = (N - k) & (N - 1);
      const ar = aRe[k], ai = aIm[k], br = aRe[m], bi = aIm[m];
      const lr = 0.5 * (ar + br), li = 0.5 * (ai - bi);   // L̂[k]
      const rr = 0.5 * (ai + bi), ri = 0.5 * (br - ar);   // R̂[k]
      const cr = hRe[k], ci = hIm[k], dr = hRe[m], di = hIm[m];
      const pr = 0.5 * (cr + dr), pi = 0.5 * (ci - di);   // ĤL[k]
      const qr = 0.5 * (ci + di), qi = 0.5 * (dr - cr);   // ĤR[k]
      const ylr = lr * pr - li * pi, yli = lr * pi + li * pr;
      const yrr = rr * qr - ri * qi, yri = rr * qi + ri * qr;
      aRe[k] = ylr - yri; aIm[k] = yli + yrr;             // Y[k]   = ŶL + iŶR
      aRe[m] = ylr + yri; aIm[m] = yrr - yli;             // Y[N−k] = conj(ŶL) + i·conj(ŶR)
      sX += lr * lr + li * li + rr * rr + ri * ri;
      sY += ylr * ylr + yli * yli + yrr * yrr + yri * yri;
      const f = k * df, f4 = f * f * f * f, u = f / 600;
      const wgt = (f4 / (f4 + 2.4e7)) / (1 + u * u * u);
      sW += wgt; sH += wgt * 0.5 * (pr * pr + pi * pi + qr * qr + qi * qi);
    }
    fft(aRe, aIm, true);
    const gTyp = sH > 1e-300 ? Math.sqrt(sW / sH) : 1;
    let g = sY > 1e-300 ? Math.sqrt(sX / sY) : gTyp * CONV_GAIN_SLACK;
    g = clamp(g, gTyp / CONV_GAIN_SLACK, gTyp * CONV_GAIN_SLACK) / N;
    const m = Math.min(outLen, n + ir.len - 1);
    let pk = 0;
    for (let i = 0; i < m; i++) {
      const a = aRe[i] < 0 ? -aRe[i] : aRe[i], b = aIm[i] < 0 ? -aIm[i] : aIm[i];
      if (a > pk) pk = a;
      if (b > pk) pk = b;
    }
    const cap = CONV_PEAK_CAP * peakOf(L, R, n); // never more than +9 dB over the input's own peak
    if (pk * g > cap) g = cap / pk;
    for (let i = 0; i < m; i++) { oL[i] = aRe[i] * g; oR[i] = aIm[i] * g; }
    return { L: oL, R: oR };
  },
};

// ═════════════════════════════════════════════ FEEDBACK
const FB_PARAMS = [
  num('amount', 'Amount', 0, 0.98, 0.6, 0.01, '', { mod: true }),
  num('delayMs', 'Delay', 1, 50, 8, 0.1, 'ms', { mod: true, curve: 'log' }),
  num('tone', 'Tone', 200, 12000, 2500, 10, 'Hz', { mod: true, curve: 'log' }),
  num('drive', 'Drive', 0, 24, 6, 0.1, 'dB', { mod: true }),
];
const FB_MAX_TAIL = 2.5;
function feedbackTailS(p) {
  // ring-out of the loop once the voice has stopped (loop gain falls back to `amount`)
  const ring = p.amount > 0.001 ? (p.delayMs / 1000) * (-3 / Math.log10(p.amount)) : 0;
  return clamp(ring + 0.3, 0.3, FB_MAX_TAIL);
}
const FB_REF = 0.18;  // internal level the sounding part of the input (RMS) is normalised to
const FB_SAT = 0.35;  // the saturator's ceiling: the loop can never carry more than amount × this
const FB_CEIL = 1.2;  // safety limiter ceiling, as a multiple of the input peak
const FB_Q = 1.4;

const feedback = {
  name: 'Feedback',
  category: 'Texture',
  blurb: 'Lets the voice ring back on itself until it howls and squeals like an overloaded speaker, swelling on loud notes without ever running away.',
  changesTime: false,
  space: false,
  tail(p) { return feedbackTailS(readParams(FB_PARAMS, p)); },
  params: FB_PARAMS,
  process(buf, p0, ctx) {
    const { L, R, n, fs } = open(buf, ctx);
    const p = readParams(FB_PARAMS, p0);
    const tailN = Math.round(feedbackTailS(p) * fs), outLen = n + tailN;
    const oL = new Float32Array(outLen), oR = new Float32Array(outLen);
    const peak = n ? peakOf(L, R, n) : 0;
    if (!(peak > 1e-9)) return { L: oL, R: oR };
    const mA = modArr(ctx, 'amount'), mD = modArr(ctx, 'delayMs'), mT = modArr(ctx, 'tone'), mG = modArr(ctx, 'drive');
    // The loop is run at a fixed internal loudness so it howls the same on a quiet take as on a hot one.
    let sq = 0, cnt = 0;
    for (let i = 0; i < n; i++) {
      const a = L[i] < 0 ? -L[i] : L[i], b = R[i] < 0 ? -R[i] : R[i], m = a > b ? a : b;
      if (m > 0.02 * peak) { sq += m * m; cnt++; }
    }
    const pre = FB_REF / Math.max(Math.sqrt(sq / Math.max(1, cnt)), peak * 0.05);
    const cap = 4096, mask = cap - 1; // 50 ms = 2400 samples
    const bl = new Float32Array(cap), br = new Float32Array(cap);
    let amount = p.amount, g = db2lin(p.drive);
    let dSm = ((mD ? modAt(mD, 0, 1, 50, p.delayMs) : p.delayMs) * fs) / 1000, dTgt = dSm;
    const dInt = Math.max(4, Math.round(dSm));
    // loop tone: band-pass with 0 dB peak, so `tone` picks which resonance wins
    let b0 = 0, b2 = 0, a1 = 0, a2 = 0;
    const setTone = (fc) => {
      const w = (TWO_PI * clamp(fc, 40, fs * 0.45)) / fs, al = Math.sin(w) / (2 * FB_Q), a0 = 1 + al;
      b0 = al / a0; b2 = -al / a0; a1 = (-2 * Math.cos(w)) / a0; a2 = (1 - al) / a0;
    };
    setTone(mT ? modAt(mT, 0, 200, 12000, p.tone) : p.tone);
    let zl1 = 0, zl2 = 0, zr1 = 0, zr2 = 0;
    // The extra drive only bites while the voice is sounding (within ~12 dB of its level): the howl swells
    // with the performance and rings out afterwards instead of screaming forever.
    const eA = Math.exp(-1 / (fs * 0.005)), eR = Math.exp(-1 / (fs * 0.05));
    let env = 0, w = 0;
    for (let i = 0; i < outLen; i++) {
      if ((i & 31) === 0) {
        if (mA) amount = modAt(mA, i, 0, 0.98, p.amount);
        if (mG) g = db2lin(modAt(mG, i, 0, 24, p.drive));
        if (mT) setTone(modAt(mT, i, 200, 12000, p.tone));
        if (mD) dTgt = (modAt(mD, i, 1, 50, p.delayMs) * fs) / 1000;
        if (Math.abs(zl1) < 1e-25) zl1 = 0;
        if (Math.abs(zl2) < 1e-25) zl2 = 0;
        if (Math.abs(zr1) < 1e-25) zr1 = 0;
        if (Math.abs(zr2) < 1e-25) zr2 = 0;
      }
      let xl = 0, xr = 0;
      if (i < n) { xl = L[i] * pre; xr = R[i] * pre; }
      const ax = Math.max(xl < 0 ? -xl : xl, xr < 0 ? -xr : xr);
      env = ax + (env - ax) * (ax > env ? eA : eR);
      const e = env >= 0.045 ? 1 : env * 22.2222;
      const gEff = (1 + (g - 1) * e) / FB_SAT;
      let dL, dR;
      if (mD) {
        dSm += (dTgt - dSm) * 0.001;
        const pos = w - (dSm < 4 ? 4 : dSm) + cap;
        dL = hermite(bl, mask, pos); dR = hermite(br, mask, pos);
      } else {
        const rp = (w - dInt) & mask;
        dL = bl[rp]; dR = br[rp];
      }
      const fl = b0 * dL + zl1; zl1 = -a1 * fl + zl2; zl2 = b2 * dL - a2 * fl;
      const fr = b0 * dR + zr1; zr1 = -a1 * fr + zr2; zr2 = b2 * dR - a2 * fr;
      const yl = xl + amount * FB_SAT * Math.tanh(gEff * fl);
      const yr = xr + amount * FB_SAT * Math.tanh(gEff * fr);
      bl[w] = yl; br[w] = yr;
      w = (w + 1) & mask;
      oL[i] = yl; oR[i] = yr;
    }
    // safety limiter, run with the input peak at 0.5 so the ceiling sits at 1.2 × the input peak
    const toLim = 0.5 / (peak * pre), post = peak / 0.5;
    for (let i = 0; i < outLen; i++) { oL[i] *= toLim; oR[i] *= toLim; }
    limitStereo(oL, oR, outLen, 0.5 * FB_CEIL, 60, fs);
    for (let i = 0; i < outLen; i++) { oL[i] *= post; oR[i] *= post; }
    fadeOut(oL, oR, outLen - Math.round(tailN * 0.4), outLen);
    return { L: oL, R: oR };
  },
};

// ═════════════════════════════════════════════ export
export const FX = { compressor, gate, limiter, transient, reverb, reverseReverb, delay, convolution, feedback };

/** Internals exposed for the test-suite only. */
export const _internals = { fft, makeIR, buildReverb, runReverb, IR_NAMES, REV_CHAR };
