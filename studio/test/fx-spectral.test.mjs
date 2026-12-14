// fx-spectral.test.mjs — plain node script: `node studio/test/fx-spectral.test.mjs`
// Generic robustness checks for every effect + numeric checks of the important claims.
import { FX } from '../public/dsp/fx-spectral.js';

const FS = 48000;
let failures = 0;
const fail = (msg) => { failures++; console.log(`  FAIL ${msg}`); };
const ok = (cond, msg) => { if (!cond) fail(msg); return cond; };

// ───────────────────────────── utilities
function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ctxOf = (seed = 1, extra = {}) => ({ fs: FS, rand: mulberry(seed), mod: {}, ...extra });
const cloneBuf = (b) => ({ L: Float32Array.from(b.L), R: Float32Array.from(b.R) });
function defaults(def) {
  const p = {};
  for (const pd of def.params) p[pd.id] = pd.def;
  return p;
}
const peak = (b) => { let m = 0; for (const a of [b.L, b.R]) for (const x of a) { const v = Math.abs(x); if (v > m) m = v; } return m; };
const rms = (a, s = 0, e = a.length) => { let q = 0; for (let i = s; i < e; i++) q += a[i] * a[i]; return Math.sqrt(q / Math.max(1, e - s)); };
const finite = (b) => { for (const a of [b.L, b.R]) for (const x of a) if (!Number.isFinite(x)) return false; return true; };
const same = (a, b) => { if (a.L.length !== b.L.length) return false; for (let i = 0; i < a.L.length; i++) if (a.L[i] !== b.L[i] || a.R[i] !== b.R[i]) return false; return true; };
const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));

function bandpass(x, f, q) {
  const w = (2 * Math.PI * f) / FS, al = Math.sin(w) / (2 * q), a0 = 1 + al;
  const b0 = al / a0, b2 = -al / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - al) / a0;
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
/** Voice-like test signal: jittery glottal pulse train through 3 formants + breath noise, shaped envelope. */
function voice(seconds = 1.5, seed = 7, f0 = 110, vib = 1) {
  const n = Math.round(seconds * FS), r = mulberry(seed);
  const src = new Float64Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const f = f0 * (1 + vib * 0.03 * Math.sin((2 * Math.PI * 5 * i) / FS)) * (1 + vib * 0.01 * (r() - 0.5));
    ph += f / FS;
    if (ph >= 1) { ph -= 1; src[i] += 1; }
    src[i] += 0.04 * (r() * 2 - 1);
  }
  const a = bandpass(src, 700, 6), b = bandpass(src, 1200, 8), c = bandpass(src, 2600, 10);
  const L = new Float32Array(n), R = new Float32Array(n);
  let m = 0;
  const tmp = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / n, env = Math.min(1, t * 20) * Math.min(1, (1 - t) * 8);
    tmp[i] = (a[i] + 0.6 * b[i] + 0.3 * c[i]) * env;
    if (Math.abs(tmp[i]) > m) m = Math.abs(tmp[i]);
  }
  for (let i = 0; i < n; i++) { L[i] = (0.5 * tmp[i]) / m; R[i] = (0.45 * tmp[i]) / m; }
  return { L, R };
}
function harmonicTone(f0, seconds = 1.5, parts = 12) {
  const n = Math.round(seconds * FS), L = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let h = 1; h <= parts; h++) if (f0 * h < 20000) s += Math.sin((2 * Math.PI * f0 * h * i) / FS + h * 0.7) / h;
    L[i] = 0.25 * s;
  }
  return { L, R: Float32Array.from(L) };
}
function sine(f, seconds = 1, amp = 0.5) {
  const n = Math.round(seconds * FS), L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = amp * Math.sin((2 * Math.PI * f * i) / FS);
  return { L, R: Float32Array.from(L) };
}

// FFT for analysis
function fftInPlace(re, im) {
  const N = re.length;
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const a = i + j, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
/** Magnitude spectrum of x[s..s+len) (Hann), zero-padded to Nfft. Returns { mag, hz } */
function spectrum(x, s, len, Nfft = 65536) {
  const re = new Float64Array(Nfft), im = new Float64Array(Nfft);
  for (let i = 0; i < len && s + i < x.length; i++) re[i] = x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / len));
  fftInPlace(re, im);
  const mag = new Float64Array(Nfft / 2);
  for (let k = 0; k < Nfft / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
  return { mag, hz: FS / Nfft };
}
function peakHz(x, lo, hi, s = 0, len = x.length - s) {
  const { mag, hz } = spectrum(x, s, Math.min(len, 65536));
  let bk = 0, bm = -1;
  for (let k = Math.ceil(lo / hz); k <= Math.floor(hi / hz); k++) if (mag[k] > bm) { bm = mag[k]; bk = k; }
  const a = mag[bk - 1], b = mag[bk], c = mag[bk + 1];
  const d = 0.5 * (a - c) / (a - 2 * b + c);
  return { f: (bk + (Number.isFinite(d) ? d : 0)) * hz, m: bm };
}
function magAt(x, f, s = 0, len = x.length - s) {
  const { mag, hz } = spectrum(x, s, Math.min(len, 65536));
  const k = Math.round(f / hz);
  let m = 0;
  for (let i = k - 3; i <= k + 3; i++) m = Math.max(m, mag[i]);
  return m;
}
function centroid(x, s = 0, len = x.length - s) {
  const { mag, hz } = spectrum(x, s, Math.min(len, 65536));
  let a = 0, b = 0;
  for (let k = 1; k < mag.length; k++) { const p = mag[k] * mag[k]; a += p * k * hz; b += p; }
  return a / b;
}
/** f0 by subharmonic summation over a zero-padded spectrum (robust to a weak fundamental). */
function acfF0(x, s, len, fmin = 40, fmax = 400) {
  const { mag, hz } = spectrum(x, s, Math.min(len, 65536));
  const at = (f) => { const k = Math.round(f / hz); let m = 0; for (let i = k - 2; i <= k + 2; i++) if (i > 0 && i < mag.length && mag[i] > m) m = mag[i]; return m; };
  let best = 0, bf = 0;
  for (let f = fmin; f <= fmax; f += 0.25) {
    let sc = 0;
    for (let h = 1; h <= 12 && h * f < 6000; h++) sc += at(h * f) * Math.pow(0.9, h);
    if (sc > best) { best = sc; bf = f; }
  }
  return bf;
}
/** Single-frequency Hann DFT magnitude of x[s..s+len). */
function dftMag(x, s, len, f) {
  let re = 0, im = 0;
  for (let i = 0; i < len; i++) {
    const w = (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / len)) * x[s + i], a = (2 * Math.PI * f * i) / FS;
    re += w * Math.cos(a); im -= w * Math.sin(a);
  }
  return Math.hypot(re, im);
}
/**
 * Harmonic-comb contrast (dB): mean level at the given multiples of f0 minus the mean level halfway
 * between harmonics. A large value at ODD multiples proves the fundamental really is f0 (not 2·f0).
 */
function combContrast(x, f0, hs, s = 20000, len = 24000) {
  let on = 0, off = 0;
  for (const h of hs) { on += db(dftMag(x, s, len, h * f0)); off += db(dftMag(x, s, len, (h + 0.5) * f0)); }
  return (on - off) / hs.length;
}
const ODD = [1, 3, 5, 7, 9, 11, 13, 15];

/** Envelope (block RMS) onset times, for time-alignment checks. */
function onsets(x, block = 128, thr = 0.05) {
  const out = [];
  let prev = 0;
  for (let i = 0; i + block <= x.length; i += block) {
    const v = rms(x, i, i + block);
    if (v > thr && prev <= thr) out.push(i);
    prev = v;
  }
  return out;
}

function run(id, buf, p, seed = 1, extra = {}) {
  const def = FX[id];
  return def.process(cloneBuf(buf), { ...defaults(def), ...p }, ctxOf(seed, extra));
}

// ───────────────────────────── contract shape
const EXPECTED = {
  pitch: { semitones: [-24, 24, 0], lock: true },
  formant: { shift: [-12, 12, 0] },
  varispeed: { semitones: [-24, 24, 0] },
  stretch: { factor: [0.25, 4, 1] },
  granular: { grainMs: [10, 250, 50], density: [0.5, 8, 2], jitter: [0, 1, 0.3], pitchSpread: [0, 12, 0], stretch: [0.5, 4, 1], reverseProb: [0, 1, 0] },
  harmonizer: { v1: [-24, 24, -12], v2: [-24, 24, 0], v3: [-24, 24, 0], level: [0, 1, 0.7], detune: [0, 50, 8], spread: [0, 1, 0.5] },
  freqshift: { hz: [-1000, 1000, 0], feedback: [0, 0.9, 0] },
  spectral: { smear: [0, 1, 0], scale: [0.5, 2, 1], gate: [0, 1, 0], whisper: [0, 1, 0] },
  freeze: { position: [0, 1, 0.5], length: [0.2, 8, 2], blur: [0, 1, 0.5] },
  vocoder: { carrier: ['saw', 'pulse', 'noise', 'chord', 'sidechain'], pitch: [30, 400, 80], bands: [8, 40, 24], shift: [-12, 12, 0], breath: [0, 1, 0.2] },
  pitchDelay: { timeMs: [20, 800, 180], feedback: [0, 0.9, 0.45], semitones: [-12, 12, -3], tone: [500, 16000, 5000] },
  reverse: {},
};
const MOD = { pitch: ['semitones'], formant: ['shift'], freqshift: ['hz'], vocoder: ['pitch'] };
const CHANGES_TIME = ['varispeed', 'stretch', 'granular', 'freeze', 'reverse'];

console.log('contract shape');
for (const [id, params] of Object.entries(EXPECTED)) {
  const def = FX[id];
  if (!ok(def && typeof def.process === 'function', `${id}: missing`)) continue;
  ok(typeof def.name === 'string' && typeof def.blurb === 'string' && def.blurb.length > 20, `${id}: name/blurb`);
  ok(['Pitch & Time', 'Spectral'].includes(def.category), `${id}: category ${def.category}`);
  ok(!!def.changesTime === CHANGES_TIME.includes(id), `${id}: changesTime`);
  ok(!def.space, `${id}: space must be false`);
  for (const [pid, spec] of Object.entries(params)) {
    const pd = def.params.find((x) => x.id === pid);
    if (!ok(pd, `${id}.${pid}: missing param`)) continue;
    if (spec === true || spec === false) ok(pd.type === 'toggle' && pd.def === spec, `${id}.${pid}: toggle`);
    else if (typeof spec[0] === 'string') ok(pd.type === 'choice' && JSON.stringify(pd.options) === JSON.stringify(spec) && pd.def === spec[0], `${id}.${pid}: choice`);
    else ok(pd.min === spec[0] && pd.max === spec[1] && pd.def === spec[2], `${id}.${pid}: range ${pd.min},${pd.max},${pd.def}`);
  }
  for (const pid of MOD[id] || []) ok(def.params.find((x) => x.id === pid)?.mod === true, `${id}.${pid}: mod:true`);
}
ok(FX.pitchDelay.tail && FX.pitchDelay.tail(defaults(FX.pitchDelay), FS) > 0, 'pitchDelay: tail');

// ───────────────────────────── generic robustness for every effect
const V = voice(1.5);
const n = V.L.length;
const SILENCE = { L: new Float32Array(n), R: new Float32Array(n) };
const VS = voice(1.5, 7, 110, 0); // steady pitch, for f0 measurements
const SHORT = { L: V.L.slice(20000, 20100), R: V.R.slice(20000, 20100) };

/** Parameter sets per effect: defaults + every numeric param at min and at max + a "typical" setting. */
function paramSets(id) {
  const def = FX[id], sets = [{}];
  const typical = {
    pitch: { semitones: -12 }, formant: { shift: -5 }, varispeed: { semitones: -7 }, stretch: { factor: 1.7 },
    harmonizer: { v2: 7, v3: -5 }, freqshift: { hz: -120, feedback: 0.4 }, spectral: { smear: 0.4, scale: 1.3, gate: 0.3, whisper: 0.5 },
    vocoder: { carrier: 'chord' }, granular: { pitchSpread: 4, reverseProb: 0.3, stretch: 2 },
  };
  if (typical[id]) sets.push(typical[id]);
  for (const pd of def.params) {
    if (pd.type === 'choice') { for (const o of pd.options) sets.push({ [pd.id]: o }); continue; }
    if (pd.type === 'toggle') { sets.push({ [pd.id]: !pd.def }); continue; }
    sets.push({ [pd.id]: pd.min }, { [pd.id]: pd.max });
  }
  return sets;
}
function expectLen(id, p, inLen, outLen) {
  const def = FX[id], full = { ...defaults(def), ...p };
  if (def.changesTime) return outLen >= 1;
  const tail = def.tail ? Math.ceil(def.tail(full, FS) * FS) : 0;
  return outLen >= inLen && outLen <= inLen + tail + 1;
}

console.log('robustness (all effects, all param extremes, silence, 100-sample input)');
for (const id of Object.keys(EXPECTED)) {
  for (const p of paramSets(id)) {
    const tag = `${id} ${JSON.stringify(p)}`;
    for (const [name, input] of [['voice', V], ['silence', SILENCE], ['short', SHORT]]) {
      let out;
      try { out = run(id, input, p, 3); } catch (e) { fail(`${tag} ${name}: threw ${e.stack}`); continue; }
      if (!ok(out && out.L instanceof Float32Array && out.R instanceof Float32Array && out.L.length === out.R.length, `${tag} ${name}: bad buffer`)) continue;
      ok(finite(out), `${tag} ${name}: NaN/Inf`);
      ok(peak(out) < 3.98, `${tag} ${name}: peak ${db(peak(out)).toFixed(1)} dBFS`);
      ok(expectLen(id, p, input.L.length, out.L.length), `${tag} ${name}: length ${out.L.length} vs in ${input.L.length}`);
      if (name === 'silence') ok(peak(out) < 1e-3 || (id === 'vocoder' && false), `${tag} silence: output not silent (${peak(out)})`);
    }
  }
}

console.log('determinism + loudness at defaults');
for (const id of Object.keys(EXPECTED)) {
  const p = id === 'pitch' ? { semitones: -5 } : id === 'freqshift' ? { hz: 60 } : id === 'spectral' ? { whisper: 0.6, smear: 0.3 } : {};
  const a = run(id, V, p, 42), b = run(id, V, p, 42);
  ok(same(a, b), `${id}: not deterministic for the same seed`);
  if (!FX[id].changesTime || id === 'granular' || id === 'reverse' || id === 'stretch') {
    const d = db(rms(a.L) / rms(V.L));
    ok(Math.abs(d) < 6, `${id}: loudness change ${d.toFixed(1)} dB`);
  }
}
{
  const a = run('freeze', V, {}, 5);
  const d = db(rms(a.L, 4800, a.L.length - 4800) / rms(V.L, 12000, n - 12000));
  ok(Math.abs(d) < 6, `freeze: loudness ${d.toFixed(1)} dB`);
}

console.log('ctx.mod');
for (const [id, pids] of Object.entries(MOD)) {
  for (const pid of pids) {
    const pd = FX[id].params.find((x) => x.id === pid);
    const m = new Float32Array(n);
    for (let i = 0; i < n; i++) m[i] = pd.min + (pd.max - pd.min) * (0.25 + 0.5 * (i / n));
    const base = run(id, V, {}, 9);
    const out = run(id, V, {}, 9, { mod: { [pid]: m } });
    ok(finite(out) && out.L.length === n, `${id}.${pid}: mod output invalid`);
    let diff = 0;
    for (let i = 0; i < n; i++) diff += Math.abs(out.L[i] - base.L[i]);
    ok(diff / n > 1e-4, `${id}.${pid}: mod ignored`);
  }
}

// ───────────────────────────── numeric claims
console.log('numeric checks');
const T200 = harmonicTone(200, 1.5);
const MIDDLE = [24000, 48000];
for (const lock of [true, false]) {
  const out = run('pitch', T200, { semitones: 7, lock });
  const f = peakHz(out.L, 100, 1000, ...MIDDLE).f, want = 200 * Math.pow(2, 7 / 12);
  ok(Math.abs(f / want - 1) < 0.02, `pitch +7 lock=${lock}: f0 ${f.toFixed(2)} Hz, want ${want.toFixed(2)}`);
  console.log(`  pitch +7 (lock ${lock}): ${f.toFixed(2)} Hz (want ${want.toFixed(2)})`);
}
{
  const out = run('pitch', T200, { semitones: -12 });
  const f = peakHz(out.L, 50, 400, ...MIDDLE).f;
  ok(Math.abs(f / 100 - 1) < 0.02, `pitch -12: f0 ${f.toFixed(2)}`);
  console.log(`  pitch -12: ${f.toFixed(2)} Hz (want 100)`);
  const d = db(rms(out.L) / rms(T200.L));
  ok(Math.abs(d) < 6, `pitch -12 loudness ${d.toFixed(1)} dB`);
}
{
  // formants kept: the voice's envelope (centroid) should stay roughly put when pitched down with lock
  const lockOn = run('pitch', V, { semitones: -12, lock: true }), lockOff = run('pitch', V, { semitones: -12, lock: false });
  const c0 = centroid(V.L, 12000, 48000), c1 = centroid(lockOn.L, 12000, 48000), c2 = centroid(lockOff.L, 12000, 48000);
  console.log(`  pitch -12 centroid: in ${c0.toFixed(0)} Hz, lock ${c1.toFixed(0)} Hz, no-lock ${c2.toFixed(0)} Hz`);
  ok(Math.abs(Math.log2(c1 / c0)) < 0.35, 'pitch -12 lock: envelope moved too much');
  ok(c2 < c0 * 0.7, 'pitch -12 no-lock: envelope should drop');
  const o = run('pitch', VS, { semitones: -12 }).L;
  const cOdd = combContrast(o, 55, ODD), cIn = combContrast(VS.L, 55, ODD);
  console.log(`  pitch -12 on voice: odd-harmonic contrast at 55 Hz ${cOdd.toFixed(1)} dB (input ${cIn.toFixed(1)} dB)`);
  ok(cOdd > 10, `pitch -12 voice: no 55 Hz fundamental comb (${cOdd.toFixed(1)} dB)`);
}
{
  const out = run('stretch', T200, { factor: 2 });
  ok(out.L.length === 2 * T200.L.length, `stretch 2: length ${out.L.length}`);
  const f = peakHz(out.L, 100, 400, 48000, 48000).f;
  ok(Math.abs(f / 200 - 1) < 0.02, `stretch 2: f0 ${f.toFixed(2)}`);
  console.log(`  stretch x2: len ${out.L.length / T200.L.length}x, f0 ${f.toFixed(2)} Hz`);
  const half = run('stretch', T200, { factor: 0.5 });
  ok(half.L.length === T200.L.length / 2, 'stretch 0.5: length');
  const f2 = peakHz(half.L, 100, 400, 12000, 24000).f;
  ok(Math.abs(f2 / 200 - 1) < 0.02, `stretch 0.5: f0 ${f2.toFixed(2)}`);
}
for (const hz of [250, -330]) {
  const out = run('freqshift', sine(1000, 1), { hz });
  const want = 1000 + hz, img = 1000 - hz;
  const f = peakHz(out.L, 100, 3000, 12000, 32768).f;
  const rej = db(magAt(out.L, want, 12000, 32768) / magAt(out.L, img, 12000, 32768));
  ok(Math.abs(f / want - 1) < 0.01, `freqshift ${hz}: ${f.toFixed(1)} Hz want ${want}`);
  ok(rej > 25, `freqshift ${hz}: image rejection ${rej.toFixed(1)} dB`);
  console.log(`  freqshift ${hz} Hz: 1000 → ${f.toFixed(1)} Hz, image -${rej.toFixed(0)} dB`);
}
{
  const c0 = centroid(V.L, 12000, 48000);
  const up = run('formant', V, { shift: 6 }), dn = run('formant', V, { shift: -6 });
  const cu = centroid(up.L, 12000, 48000), cd = centroid(dn.L, 12000, 48000);
  console.log(`  formant centroid: in ${c0.toFixed(0)}, +6 st ${cu.toFixed(0)}, -6 st ${cd.toFixed(0)} Hz`);
  ok(cu > c0 * 1.15, 'formant +6: centroid should rise');
  ok(cd < c0 * 0.87, 'formant -6: centroid should fall');
  const fu = run('formant', VS, { shift: 6 }).L, fd = run('formant', VS, { shift: -6 }).L;
  const k0 = combContrast(VS.L, 110, ODD), ku = combContrast(fu, 110, ODD), kd = combContrast(fd, 110, ODD);
  const su = combContrast(fu, 55, ODD), sd = combContrast(fd, 55, ODD);
  console.log(`  formant 110 Hz comb (odd harmonics): in ${k0.toFixed(1)}, +6 ${ku.toFixed(1)}, -6 ${kd.toFixed(1)} dB; sub-harmonic 55 Hz comb +6 ${su.toFixed(1)}, -6 ${sd.toFixed(1)} dB`);
  ok(ku > 12 && kd > 12, 'formant: 110 Hz fundamental comb lost');
  ok(su < 4 && sd < 4, 'formant: spurious sub-harmonics');
  // first formant peak (envelope) direction, on a smoothed spectrum
  const fp = (x) => { const s = spectrum(x, 12000, 48000); let bk = 0, bm = 0; const w = Math.round(80 / s.hz); for (let k = Math.round(300 / s.hz); k < Math.round(1600 / s.hz); k++) { let a = 0; for (let i = -w; i <= w; i++) a += s.mag[k + i]; if (a > bm) { bm = a; bk = k; } } return bk * s.hz; };
  const p0 = fp(V.L), pu = fp(up.L), pd = fp(dn.L);
  console.log(`  formant envelope peak: in ${p0.toFixed(0)}, +6 ${pu.toFixed(0)}, -6 ${pd.toFixed(0)} Hz`);
  ok(pu > p0 && pd < p0, 'formant: envelope peak direction');
}
{
  const r1 = run('reverse', V, {}), r2 = FX.reverse.process(r1, {}, ctxOf());
  ok(same(r2, V), 'reverse twice is not identity');
}
{
  const out = run('varispeed', T200, { semitones: 12 });
  ok(Math.abs(out.L.length - T200.L.length / 2) <= 1, 'varispeed +12: length');
  const f = peakHz(out.L, 200, 800, 6000, 24000).f;
  ok(Math.abs(f / 400 - 1) < 0.01, `varispeed +12: f0 ${f.toFixed(2)}`);
  const dn = run('varispeed', T200, { semitones: -12 });
  ok(Math.abs(dn.L.length - T200.L.length * 2) <= 1, 'varispeed -12: length');
  const f2 = peakHz(dn.L, 50, 300, 24000, 65536).f;
  ok(Math.abs(f2 / 100 - 1) < 0.01, `varispeed -12: f0 ${f2.toFixed(2)}`);
  console.log(`  varispeed +12: ${f.toFixed(2)} Hz, -12: ${f2.toFixed(2)} Hz`);
}
{
  // harmonizer: a -12 voice adds a sub-octave partial
  const out = run('harmonizer', T200, { v1: -12, detune: 0, spread: 0 });
  const sub = magAt(out.L, 100, 24000, 24000), fund = magAt(out.L, 200, 24000, 24000);
  ok(db(sub / fund) > -12, `harmonizer: sub-octave voice too weak (${db(sub / fund).toFixed(1)} dB)`);
  const three = run('harmonizer', T200, { v1: -12, v2: 7, v3: 12 });
  ok(db(magAt(three.L, 300, 24000, 24000) / fund) > -18, 'harmonizer: +7 voice missing');
}
{
  // vocoder carrier pitch shows up as the output fundamental; output follows the voice's loudness
  const out = run('vocoder', V, { pitch: 150, breath: 0 });
  const f = acfF0(out.L, 20000, 24000, 60, 400);
  ok(Math.abs(f / 150 - 1) < 0.03, `vocoder pitch 150: f0 ${f.toFixed(1)}`);
  console.log(`  vocoder pitch 150: ${f.toFixed(1)} Hz`);
  const sc = run('vocoder', V, { carrier: 'sidechain' }, 1, { sidechain: sine(330, 0.4) });
  ok(finite(sc) && rms(sc.L) > 1e-3, 'vocoder sidechain carrier');
}
{
  // freeze length and pitch: frozen 200 Hz tone stays at 200 Hz
  const out = run('freeze', T200, { length: 3, blur: 0 });
  ok(out.L.length === 3 * FS, 'freeze: length');
  const f = peakHz(out.L, 100, 400, 48000, 65536).f;
  ok(Math.abs(f / 200 - 1) < 0.02, `freeze: f0 ${f.toFixed(2)}`);
  console.log(`  freeze: ${f.toFixed(2)} Hz over ${out.L.length / FS}s`);
}
{
  // pitchDelay: first echo arrives at timeMs and is shifted down
  const burst = sine(800, 0.1, 0.5);
  const pad = { L: new Float32Array(FS), R: new Float32Array(FS) };
  pad.L.set(burst.L); pad.R.set(burst.R);
  const out = run('pitchDelay', pad, { timeMs: 300, feedback: 0, semitones: -12, tone: 16000 });
  const e = peakHz(out.L, 200, 1200, Math.round(0.31 * FS), Math.round(0.08 * FS)).f;
  ok(Math.abs(e / 400 - 1) < 0.04, `pitchDelay echo ${e.toFixed(1)} Hz want 400`);
  const on = onsets(out.L.subarray(Math.round(0.15 * FS)), 64, 0.02).map((i) => (i + Math.round(0.15 * FS)) / FS);
  ok(on.length && Math.abs(on[0] - 0.3) < 0.03, `pitchDelay echo time ${on[0]}`);
  console.log(`  pitchDelay: echo at ${on[0]?.toFixed(3)} s, ${e.toFixed(1)} Hz`);
}
{
  // time alignment: bursts keep their onset times through the same-length spectral effects
  const nB = FS * 2, L = new Float32Array(nB), r = mulberry(3);
  const times = [0.3, 0.9, 1.5];
  for (const t of times) for (let i = 0; i < 4800; i++) { const k = Math.round(t * FS) + i; L[k] = (r() * 2 - 1) * 0.5 * Math.exp(-i / 1500) + 0.3 * Math.sin((2 * Math.PI * 180 * i) / FS); }
  const B = { L, R: Float32Array.from(L) };
  const ref = onsets(B.L, 128, 0.03);
  for (const [id, p] of [['pitch', { semitones: -7 }], ['pitch', { semitones: 7 }], ['formant', { shift: 5 }], ['spectral', { scale: 1.4, gate: 0.4 }], ['vocoder', {}], ['harmonizer', {}], ['freqshift', { hz: 100 }]]) {
    const o = onsets(run(id, B, p).L, 128, 0.03);
    const okAlign = ref.every((t) => o.some((x) => Math.abs(x - t) <= 1024)) && o[0] >= ref[0] - 1024;
    ok(okAlign, `${id} ${JSON.stringify(p)}: onsets ${o} vs ${ref}`);
  }
  // transient sharpness: pitch shift should not smear onsets by more than ~15 ms
  const o = run('pitch', B, { semitones: -12 });
  const rise = (x, t) => { const s = Math.round(t * FS); const pk = Math.max(...Array.from(x.subarray(s, s + 2400), Math.abs)); for (let i = s - 2400; i < s + 2400; i++) if (Math.abs(x[i]) > 0.2 * pk) return (i - s) / FS; return 1; };
  const pre = rise(o.L, 0.9);
  ok(pre > -0.015, `pitch -12: pre-echo ${(pre * 1000).toFixed(1)} ms before the onset`);
  console.log(`  pitch -12 onset at ${(pre * 1000).toFixed(1)} ms relative to the input onset`);
}

// ───────────────────────────── timing: 3 s stereo clip
console.log('timing (3 s stereo voice, typical heavy settings)');
const V3 = voice(3, 11);
const TIMING = {
  pitch: { semitones: -12 }, formant: { shift: -4 }, varispeed: { semitones: -12 }, stretch: { factor: 2 },
  granular: { density: 8, pitchSpread: 5 }, harmonizer: { v1: -12, v2: 7, v3: -5 }, freqshift: { hz: 80, feedback: 0.5 },
  spectral: { smear: 0.5, scale: 1.3, gate: 0.3, whisper: 0.5 }, freeze: { length: 8 }, vocoder: { bands: 40, carrier: 'chord' },
  pitchDelay: { feedback: 0.9, timeMs: 800 }, reverse: {},
};
for (const [id, p] of Object.entries(TIMING)) run(id, SHORT, p); // warm-up
for (const [id, p] of Object.entries(TIMING)) {
  const t0 = performance.now();
  const out = run(id, V3, p);
  const ms = performance.now() - t0;
  console.log(`  ${id.padEnd(11)} ${ms.toFixed(0).padStart(5)} ms  (out ${(out.L.length / FS).toFixed(2)} s)`);
  ok(ms < 1500, `${id}: too slow (${ms.toFixed(0)} ms)`);
}

if (failures) { console.log(`\n${failures} failure(s)`); process.exit(1); }
console.log('\nfx-spectral: all tests passed');
