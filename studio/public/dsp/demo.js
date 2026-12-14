// demo.js — synthetic vocal takes so the studio can be auditioned and tested with no microphone.
// A glottal pulse train (with jitter, shimmer and vocal-fry subharmonics) plus breath noise is run
// through a cascade of formant resonators, with pitch/amplitude/vowel contours per kind of sound.
import { hashStr, mulberry32 } from './modulation.js';

const FS = 48000;
export const DEMO_KINDS = ['growl', 'moan', 'scream', 'breath', 'clicks'];

// piecewise-linear contour through [[u, value], …], u in 0..1, eased between points
function contour(pts, u) {
  if (typeof pts === 'number') return pts;
  if (u <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (u <= pts[i][0]) {
      const [u0, v0] = pts[i - 1], [u1, v1] = pts[i];
      let t = (u - u0) / (u1 - u0 || 1);
      t = t * t * (3 - 2 * t);
      return v0 + (v1 - v0) * t;
    }
  }
  return pts[pts.length - 1][1];
}

// two-pole resonator with unity gain at DC (Klatt), retunable while running
class Formant {
  constructor() { this.a = 1; this.b = 0; this.c = 0; this.y1 = 0; this.y2 = 0; }
  set(f, bw) {
    const r = Math.exp((-Math.PI * bw) / FS);
    this.c = -r * r;
    this.b = 2 * r * Math.cos((2 * Math.PI * f) / FS);
    this.a = 1 - this.b - this.c;
  }
  run(x) {
    const y = this.a * x + this.b * this.y1 + this.c * this.y2;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

function smoothNoise(rand, rate) {
  // slow random wander in -1..1 (linear segments are enough at these rates)
  let a = rand() * 2 - 1, b = rand() * 2 - 1, t = rand();
  const inc = rate / FS;
  return () => {
    t += inc;
    if (t >= 1) { t -= 1; a = b; b = rand() * 2 - 1; }
    const s = t * t * (3 - 2 * t);
    return a + (b - a) * s;
  };
}

/**
 * Voiced/breathy source through four formants.
 * spec: dur, f0, amp, F1..F4 (contours), bw [4], jitter, shimmer, fry (contour 0..1: every other
 * pulse weakened → subharmonic roughness), breath (contour), voiced (contour), tense (0..1),
 * rough { hz, depth } (amplitude roughness of screams), tremor { hz, depth }.
 */
function voice(spec, rand) {
  const n = Math.round(spec.dur * FS);
  const out = new Float32Array(n);
  const fm = [new Formant(), new Formant(), new Formant(), new Formant()];
  const nasal = new Formant();
  // "air" path: the upper spectrum a real close-miked throat has (breath turbulence, fry clicks) that a
  // four-formant cascade alone rolls off far too steeply
  const air1 = new Formant(), air2 = new Formant();
  air1.set(3600 * (spec.throat || 1), 1400); air2.set(7200, 3800);
  const airAmt = spec.air === undefined ? 1 : spec.air;
  let airLp = 0;
  const wander = smoothNoise(rand, 3.2), wander2 = smoothNoise(rand, 0.9), roughW = smoothNoise(rand, 5);
  const te = 0.62 - 0.16 * (spec.tense || 0);   // closing instant: later/softer for lax voices
  const tp = te - (0.2 - 0.12 * (spec.tense || 0));
  let ph = rand(), cyc = 0, jit = 1, shim = 1, prevFlow = 0, lp = 0, hpx = 0, hpy = 0, f0 = 100;
  let roughPh = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    if ((i & 31) === 0) {
      const w = 1 + 0.02 * wander2();
      for (let k = 0; k < 4; k++) fm[k].set(contour(spec.F[k], u) * w * (spec.throat || 1), spec.bw[k]);
      nasal.set(270 * (spec.throat || 1), 120);
      f0 = contour(spec.f0, u) * (1 + (spec.wobble || 0.03) * wander());
    }
    ph += (f0 * jit) / FS;
    if (ph >= 1) {
      ph -= 1; cyc++;
      jit = 1 + (spec.jitter || 0) * (rand() * 2 - 1);
      const fry = contour(spec.fry || 0, u);
      shim = (1 + (spec.shimmer || 0) * (rand() * 2 - 1)) * (cyc & 1 ? 1 - fry * (0.55 + 0.4 * rand()) : 1);
    }
    // glottal flow: raised-cosine opening, quick closing, closed phase
    const flow = ph < tp ? 0.5 - 0.5 * Math.cos((Math.PI * ph) / tp) : ph < te ? Math.cos((0.5 * Math.PI * (ph - tp)) / (te - tp)) : 0;
    const dFlow = ((flow - prevFlow) * FS) / (f0 * 9);   // flow derivative ≈ lip radiation, roughly level-normalised
    prevFlow = flow;
    const white = rand() * 2 - 1;
    lp += 0.35 * (white - lp);                           // slightly darkened aspiration noise
    const voiced = contour(spec.voiced === undefined ? 1 : spec.voiced, u);
    const breath = contour(spec.breath || 0, u);
    let x = dFlow * shim * voiced + (white - lp * 0.6) * breath * (0.35 + 0.65 * flow * voiced + (1 - voiced) * 0.65) * 0.5;
    // formant cascade + a little parallel nasal murmur
    let y = fm[3].run(fm[2].run(fm[1].run(fm[0].run(x))));
    y += 0.12 * nasal.run(x);
    airLp += 0.2 * (x - airLp);
    const xh = x - airLp;                                 // excitation above ~1.5 kHz
    y += airAmt * (1.0 * (air1.run(xh) - xh * air1.a) + 0.5 * (air2.run(xh) - xh * air2.a));
    let a = contour(spec.amp, u);
    if (spec.tremor) a *= 1 - spec.tremor.depth * (0.5 + 0.5 * wander());
    if (spec.rough) {
      roughPh += (spec.rough.hz * (1 + 0.25 * roughW())) / FS;
      if (roughPh >= 1) roughPh -= 1;
      a *= 1 - contour(spec.rough.depth, u) * (0.5 + 0.5 * Math.sin(2 * Math.PI * roughPh));
    }
    y *= a;
    // 40 Hz DC/rumble blocker
    const hy = y - hpx + 0.9948 * hpy;
    hpx = y; hpy = hy;
    out[i] = hy;
  }
  return out;
}

function clicks(spec, rand) {
  const n = Math.round(spec.dur * FS);
  const exc = new Float32Array(n);
  const out = new Float32Array(n);
  // click times: a burst that accelerates, hesitates, then trails off
  const times = [];
  let t = 0.03 + 0.03 * rand(), gap = 0.11 + 0.04 * rand();
  while (t < spec.dur - 0.12) {
    times.push(t);
    const u = t / spec.dur;
    gap *= u < 0.45 ? 0.8 : 1.22;
    gap = Math.min(0.2, Math.max(0.022, gap));
    t += gap * (0.75 + 0.5 * rand()) + (rand() < 0.12 ? 0.09 : 0);
  }
  const res = [new Formant(), new Formant(), new Formant()];
  const pop = new Formant();
  let next = 0, f1 = 1500;
  const starts = times.map((s) => Math.round(s * FS));
  for (let k = 0; k < starts.length; k++) {
    // each click: a 0.4–1.5 ms noise burst, alternating polarity, random strength
    const len = Math.round((0.0004 + 0.0011 * rand()) * FS);
    const amp = (0.45 + 0.55 * rand()) * (k & 1 ? -1 : 1);
    for (let j = 0; j < len && starts[k] + j < n; j++) exc[starts[k] + j] += amp * (0.6 + 0.4 * (rand() * 2 - 1)) * (1 - j / len);
  }
  for (let i = 0; i < n; i++) {
    if (next < starts.length && i === starts[next]) {
      f1 = 1000 + 1300 * rand();
      res[0].set(f1, 150 + 200 * rand());
      res[1].set(f1 * (1.9 + 0.5 * rand()), 260);
      res[2].set(4200 + 1200 * rand(), 420);
      pop.set(170 + 190 * rand(), 55);
      next++;
    }
    const x = exc[i];
    out[i] = 0.9 * res[0].run(x) * 1 + 0.55 * res[1].run(x) + 0.3 * res[2].run(x) + 0.5 * pop.run(x);
  }
  return out;
}

function specFor(kind, rand) {
  const tune = Math.pow(2, ((rand() * 2 - 1) * 1.5) / 12);       // each seed is a slightly different throat
  const len = 0.92 + 0.16 * rand();
  const throat = 0.96 + 0.08 * rand();
  const sc = (pts) => pts.map(([u, v]) => [u, v * tune]);
  switch (kind) {
    case 'moan':
      return {
        dur: 2.6 * len, throat, f0: sc([[0, 104], [0.3, 128], [0.7, 113], [1, 86]]), wobble: 0.02,
        amp: [[0, 0], [0.12, 0.7], [0.4, 1], [0.75, 0.82], [0.93, 0.3], [1, 0]],
        F: [[[0, 450], [0.5, 380], [1, 620]], [[0, 800], [0.5, 740], [1, 1080]], 2500, 3400], bw: [80, 100, 150, 220],
        jitter: 0.014, shimmer: 0.08, fry: [[0, 0.1], [0.7, 0.08], [0.88, 0.55], [1, 0.7]], breath: [[0, 0.35], [0.3, 0.18], [0.8, 0.22], [1, 0.5]],
        tense: 0.2, tremor: { hz: 5, depth: 0.12 }, air: 0.6,
      };
    case 'scream':
      return {
        dur: 1.5 * len, throat, f0: sc([[0, 250], [0.12, 430], [0.6, 468], [0.85, 400], [1, 290]]), wobble: 0.025,
        amp: [[0, 0], [0.04, 1], [0.7, 0.95], [0.9, 0.5], [1, 0]],
        F: [[[0, 780], [0.2, 920], [1, 860]], [[0, 1350], [0.2, 1520], [1, 1450]], 2900, 3900], bw: [130, 150, 220, 320],
        jitter: 0.035, shimmer: 0.2, fry: [[0, 0.25], [0.5, 0.15], [1, 0.5]], breath: 0.4,
        tense: 1, rough: { hz: 68, depth: [[0, 0.2], [0.3, 0.5], [0.8, 0.45], [1, 0.2]] },
      };
    case 'breath':
      return {
        dur: 2.2 * len, throat, f0: sc([[0, 78], [1, 66]]), wobble: 0.05,
        // inhale (thin, bright) → pause → exhale (wide, darker, a touch of fry at the end)
        amp: [[0, 0], [0.1, 0.5], [0.3, 0.6], [0.4, 0.04], [0.47, 0.05], [0.56, 1], [0.8, 0.6], [1, 0]],
        F: [[[0, 520], [0.4, 560], [0.5, 640], [1, 560]], [[0, 1750], [0.4, 1650], [0.5, 1200], [1, 1050]], [[0, 2800], [1, 2500]], 3700],
        bw: [260, 300, 380, 500], jitter: 0.09, shimmer: 0.3, fry: 0.6,
        breath: 2.4, voiced: [[0, 0], [0.6, 0], [0.75, 0.16], [1, 0.22]], tense: 0, air: 0.3,
      };
    case 'clicks':
      return { dur: 1.3 * len, clicks: true };
    case 'growl':
    default:
      return {
        dur: 2.0 * len, throat, f0: sc([[0, 86], [0.2, 80], [0.75, 73], [1, 64]]), wobble: 0.045,
        amp: [[0, 0], [0.06, 0.8], [0.25, 1], [0.7, 0.85], [0.9, 0.4], [1, 0]],
        F: [[[0, 600], [0.3, 680], [1, 540]], [[0, 1000], [0.3, 1080], [1, 880]], 2450, 3350], bw: [95, 115, 170, 240],
        jitter: 0.055, shimmer: 0.25, fry: [[0, 0.45], [0.4, 0.6], [1, 0.75]], breath: [[0, 0.3], [0.2, 0.14], [1, 0.3]],
        tense: 0.55, tremor: { hz: 6, depth: 0.18 }, rough: { hz: 31, depth: 0.22 },
      };
  }
}

/**
 * @param kind 'growl' | 'moan' | 'scream' | 'breath' | 'clicks'
 * @param seed any number/string; same seed → identical samples
 * @returns buf { L, R } at 48 kHz, 1–3 s, peak ≈ −3 dBFS, with a little silence either side
 */
export function demoTake(kind = 'growl', seed = 1) {
  if (!DEMO_KINDS.includes(kind)) kind = 'growl';
  const rand = mulberry32(hashStr(`demo|${kind}|${seed}`));
  const spec = specFor(kind, rand);
  const body = spec.clicks ? clicks(spec, rand) : voice(spec, rand);
  let peak = 0;
  for (let i = 0; i < body.length; i++) { const a = Math.abs(body[i]); if (a > peak) peak = a; }
  const g = peak > 1e-9 ? 0.7 / peak : 1;
  const lead = Math.round(0.06 * FS), tail = Math.round(0.09 * FS);
  const L = new Float32Array(lead + body.length + tail);
  const fade = Math.min(240, body.length >> 1);
  for (let i = 0; i < body.length; i++) {
    let v = body[i] * g;
    if (i < fade) v *= i / fade;
    if (i >= body.length - fade) v *= (body.length - 1 - i) / fade;
    L[lead + i] = v;
  }
  // a whisper of room tone so "silence" is not digital zero, like a real recording
  for (let i = 0; i < L.length; i++) L[i] += (rand() * 2 - 1) * 0.0004;
  return { L, R: L.slice() };
}
