// fx-color.test.mjs — plain node test for public/dsp/fx-color.js. Exit code 1 on any failure.
import { FX } from '../public/dsp/fx-color.js';

const FS = 48000;
let failures = 0;
const fail = (msg) => { failures++; console.log('  FAIL ' + msg); };
const ok = (cond, msg) => { if (!cond) fail(msg); return cond; };

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ctxOf = (seed = 1, mod = {}) => ({ fs: FS, rand: mulberry32(seed), mod, sidechain: undefined });
const clone = (b) => ({ L: Float32Array.from(b.L), R: Float32Array.from(b.R) });
const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));

// ───────────── signals
function bp(fs, f, q) { // RBJ band-pass (0 dB peak), returns tick fn
  const w = (2 * Math.PI * f) / fs, a = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + a;
  const b0 = a / a0, b2 = -a / a0, a1 = (-2 * c) / a0, a2 = (1 - a) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => { const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
}
/** Synthetic growl: wobbling pulse train → formant filters + breath noise, with an attack/decay envelope. */
function voice(sec = 1.5, seed = 7) {
  const n = Math.round(sec * FS), r = mulberry32(seed);
  const L = new Float32Array(n), R = new Float32Array(n);
  const f1 = bp(FS, 650, 6), f2 = bp(FS, 1100, 8), f3 = bp(FS, 2600, 10), f0lp = bp(FS, 140, 1);
  let ph = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const t = i / FS;
    const f0 = 110 * (1 + 0.06 * Math.sin(2 * Math.PI * 3.1 * t) + 0.02 * (r() - 0.5));
    ph += f0 / FS;
    let pulse = 0;
    if (ph >= 1) { ph -= 1; pulse = 1; }
    const nz = (r() * 2 - 1) * 0.05;
    const src = pulse + nz;
    const env = Math.min(1, t / 0.05) * Math.min(1, (sec - t) / 0.2);
    const v = (f1(src) * 1.0 + f2(src) * 0.5 + f3(src) * 0.25 + f0lp(src) * 0.6) * env;
    L[i] = v; R[i] = v * 0.92 + nz * 0.01 * env;
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  const g = 0.5 / peak;
  for (let i = 0; i < n; i++) { L[i] *= g; R[i] *= g; }
  return { L, R };
}
function sine(f, sec, amp = 0.5) {
  const n = Math.round(sec * FS), a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = amp * Math.sin((2 * Math.PI * f * i) / FS);
  return { L: a, R: Float32Array.from(a) };
}
function pulseTrain(f, sec, amp = 0.5) {
  const n = Math.round(sec * FS), a = new Float32Array(n), P = FS / f;
  for (let i = 0; i < n; i++) { const k = i % P; a[i] = k < 1 ? amp : 0; }
  // remove DC
  let m = 0; for (let i = 0; i < n; i++) m += a[i]; m /= n;
  for (let i = 0; i < n; i++) a[i] -= m;
  return { L: a, R: Float32Array.from(a) };
}
const silence = (n) => ({ L: new Float32Array(n), R: new Float32Array(n) });

// ───────────── measurement
function defaults(def) { const p = {}; for (const q of def.params) p[q.id] = q.def; return p; }
function stats(b) {
  let peak = 0, s = 0, bad = 0;
  for (const a of [b.L, b.R]) for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (!Number.isFinite(v)) { bad++; continue; }
    const x = Math.abs(v); if (x > peak) peak = x; s += v * v;
  }
  return { peak, rms: Math.sqrt(s / (2 * Math.max(1, b.L.length))), bad };
}
function goertzel(a, f, from = 0, to = a.length) {
  const w = (2 * Math.PI * f) / FS, c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (let i = from; i < to; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / (to - from - 1));
    const s0 = a[i] * win + c * s1 - s2; s2 = s1; s1 = s0;
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c * s1 * s2)) / ((to - from) / 4);
}
function rmsRange(a, from, to) { let s = 0; for (let i = from; i < to; i++) s += a[i] * a[i]; return Math.sqrt(s / (to - from)); }
function xcorrLag(a, b, maxLag = 500) {
  let best = -Infinity, lag = 0;
  const n = Math.min(a.length, b.length);
  for (let l = -maxLag; l <= maxLag; l++) {
    let s = 0;
    for (let i = maxLag; i < n - maxLag; i += 2) s += a[i] * b[i + l];
    if (s > best) { best = s; lag = l; }
  }
  return lag;
}
const same = (x, y) => {
  if (x.L.length !== y.L.length) return false;
  for (let i = 0; i < x.L.length; i++) if (x.L[i] !== y.L[i] || x.R[i] !== y.R[i]) return false;
  return true;
};
function run(id, buf, p = {}, ctx = ctxOf()) {
  const def = FX[id];
  return def.process(clone(buf), { ...defaults(def), ...p }, ctx);
}
function expectedLen(def, p, n) { return def.tail ? n + Math.round(def.tail(p, FS) * FS) : n; }

// ───────────── generic checks
const EXPECTED = ['distortion', 'saturation', 'overdrive', 'bitcrush', 'ringmod', 'chorus', 'flanger', 'phaser',
  'tremolo', 'vibrato', 'drift', 'filter', 'eq', 'vowel', 'resonator', 'subharm', 'noise', 'width'];
const MODS = {
  distortion: ['drive'], saturation: ['drive'], overdrive: ['drive'], bitcrush: ['bits', 'rate'], ringmod: ['freq'],
  tremolo: ['rate'], vibrato: ['rate', 'depth'], filter: ['freq'], vowel: ['vowel'], resonator: ['freq'],
};
const CATS = ['Pitch & Time', 'Spectral', 'Distortion', 'Modulation', 'Filter & EQ', 'Dynamics', 'Space', 'Texture'];

console.log('fx-color tests');
for (const id of EXPECTED) ok(FX[id], `missing effect ${id}`);

const V = voice(1.5);
const V3 = voice(3.0, 11);
const vIn = stats(V);
const timings = {};

function checkOut(tag, def, out, p, n) {
  if (!ok(out && out.L instanceof Float32Array && out.R instanceof Float32Array, `${tag}: output is not {L,R} Float32Array`)) return;
  ok(out.L.length === out.R.length, `${tag}: L/R length mismatch`);
  const want = expectedLen(def, p, n);
  if (def.changesTime) ok(out.L.length > 0 || n === 0, `${tag}: empty output`);
  else ok(out.L.length === want, `${tag}: length ${out.L.length} != expected ${want}`);
  const s = stats(out);
  ok(s.bad === 0, `${tag}: ${s.bad} non-finite samples`);
  ok(s.peak < 3.98, `${tag}: peak ${db(s.peak).toFixed(1)} dBFS >= +12`);
  return s;
}

for (const id of EXPECTED) {
  const def = FX[id];
  if (!def) continue;
  // shape of the definition
  ok(typeof def.name === 'string' && def.name, `${id}: name`);
  ok(CATS.includes(def.category), `${id}: bad category ${def.category}`);
  ok(typeof def.blurb === 'string' && def.blurb.length > 20, `${id}: blurb`);
  ok(typeof def.process === 'function', `${id}: process`);
  for (const q of def.params) {
    if (q.type === 'choice') ok(q.options.includes(q.def), `${id}.${q.id}: default not in options`);
    else if (q.type === 'toggle') ok(typeof q.def === 'boolean', `${id}.${q.id}: toggle default`);
    else ok(q.min <= q.def && q.def <= q.max, `${id}.${q.id}: default out of range`);
    if (q.mod) ok((MODS[id] || []).includes(q.id), `${id}.${q.id}: unexpected mod flag`);
  }
  for (const m of MODS[id] || []) ok(def.params.find((q) => q.id === m)?.mod === true, `${id}.${m}: should be mod:true`);
  const P = defaults(def);

  // voice at defaults: finite, bounded, right length, roughly same loudness
  const out = run(id, V, P);
  const s = checkOut(`${id}/voice`, def, out, P, V.L.length);
  if (s) {
    const dl = db(s.rms) - db(vIn.rms);
    ok(Math.abs(dl) <= 6.5, `${id}: default loudness change ${dl.toFixed(1)} dB (> 6 dB)`);
  }
  // silence and tiny buffers
  for (const n of [48000, 100, 1]) {
    checkOut(`${id}/silence(${n})`, def, run(id, silence(n), P), P, n);
  }
  checkOut(`${id}/100 samples`, def, run(id, { L: V.L.slice(20000, 20100), R: V.R.slice(20000, 20100) }, P), P, 100);
  { const e = run(id, silence(0), P); ok(e && e.L.length === e.R.length && stats(e).bad === 0, `${id}/empty: bad output`); }
  // determinism
  ok(same(run(id, V, P, ctxOf(42)), run(id, V, P, ctxOf(42))), `${id}: not deterministic for the same seed`);
  // every param at its extremes, every choice option
  const short = { L: V.L.slice(0, 24000), R: V.R.slice(0, 24000) };
  for (const q of def.params) {
    const vals = q.type === 'choice' ? q.options : q.type === 'toggle' ? [true, false] : [q.min, q.max];
    for (const v of vals) checkOut(`${id}/${q.id}=${v}`, def, run(id, short, { [q.id]: v }), { ...P, [q.id]: v }, short.L.length);
  }
  const lo = {}, hi = {};
  for (const q of def.params) if (!q.type) { lo[q.id] = q.min; hi[q.id] = q.max; }
  checkOut(`${id}/all-min`, def, run(id, short, lo), { ...P, ...lo }, short.L.length);
  checkOut(`${id}/all-max`, def, run(id, short, hi), { ...P, ...hi }, short.L.length);
  // ctx.mod: a full-range sweep (and a wobble) for every modulated param must be honoured
  for (const m of MODS[id] || []) {
    const q = def.params.find((x) => x.id === m);
    const n = V.L.length, sweep = new Float32Array(n), wob = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      sweep[i] = q.min + ((q.max - q.min) * i) / (n - 1);
      wob[i] = q.min + (q.max - q.min) * (0.5 + 0.5 * Math.sin((2 * Math.PI * 5 * i) / FS));
    }
    const a = run(id, V, P, ctxOf(1, { [m]: sweep }));
    checkOut(`${id}/mod ${m} sweep`, def, a, P, n);
    checkOut(`${id}/mod ${m} wobble`, def, run(id, V, P, ctxOf(1, { [m]: wob })), P, n);
    ok(!same(a, run(id, V, P, ctxOf(1))), `${id}: ctx.mod.${m} ignored`);
    const flat = new Float32Array(n).fill(P[m]);
    const b = run(id, V, P, ctxOf(1, { [m]: flat })), c = run(id, V, P, ctxOf(1));
    let d = 0; for (let i = 0; i < n; i++) d = Math.max(d, Math.abs(b.L[i] - c.L[i]));
    ok(d < 1e-3, `${id}: constant ctx.mod.${m} == default should match p (diff ${d})`);
  }
  // speed: 3 s stereo clip
  run(id, V3, P); // warm-up
  const t0 = performance.now();
  run(id, V3, P);
  timings[id] = performance.now() - t0;
  ok(timings[id] < 400, `${id}: ${timings[id].toFixed(0)} ms for 3 s (> 400 ms)`);
}

// ───────────── numeric claims
console.log('numeric claims');
{ // lowpass 500 Hz on a 5 kHz sine: ~-40 dB at 12 dB/oct, ~-80 dB at 24 dB/oct
  const s = sine(5000, 1), n = s.L.length, ref = rmsRange(s.L, n / 2, n);
  const a12 = db(rmsRange(run('filter', s, { type: 'lowpass', freq: 500, q: 0.707, slope: '12' }).L, n / 2, n) / ref);
  const a24 = db(rmsRange(run('filter', s, { type: 'lowpass', freq: 500, q: 0.707, slope: '24' }).L, n / 2, n) / ref);
  console.log(`  lowpass 500 Hz @ 5 kHz: 12 dB/oct ${a12.toFixed(1)} dB, 24 dB/oct ${a24.toFixed(1)} dB`);
  ok(a12 < -37 && a12 > -46, `lowpass 12: ${a12.toFixed(1)} dB, expected ≈ -40`);
  ok(a24 < -74 && a24 > -92, `lowpass 24: ${a24.toFixed(1)} dB, expected ≈ -80`);
  const p = sine(200, 1), pr = rmsRange(p.L, n / 2, n);
  const pass = db(rmsRange(run('filter', p, { type: 'lowpass', freq: 500, slope: '24' }).L, n / 2, n) / pr);
  ok(Math.abs(pass) < 1.5, `lowpass 24 passband at 200 Hz: ${pass.toFixed(2)} dB`);
  const hp = db(rmsRange(run('filter', p, { type: 'highpass', freq: 2000, q: 0.707, slope: '12' }).L, n / 2, n) / pr);
  ok(hp < -35 && hp > -46, `highpass 2 kHz @ 200 Hz: ${hp.toFixed(1)} dB, expected ≈ -40`);
}
{ // ring modulation: 1 kHz × 100 Hz → 900 + 1100 Hz, carrier and input suppressed
  const s = sine(1000, 1), o = run('ringmod', s, { freq: 100, shape: 'sine', drift: 0 }).L, n = o.length;
  const m900 = goertzel(o, 900, 4800, n), m1100 = goertzel(o, 1100, 4800, n), m1000 = goertzel(o, 1000, 4800, n), m100 = goertzel(o, 100, 4800, n);
  console.log(`  ringmod 1k×100: 900 ${db(m900).toFixed(1)}, 1100 ${db(m1100).toFixed(1)}, 1000 ${db(m1000).toFixed(1)}, 100 ${db(m100).toFixed(1)} dB`);
  ok(m900 > 0.2 && m1100 > 0.2, 'ringmod: sum/difference tones missing');
  ok(db(m1000 / m900) < -40 && db(m100 / m900) < -40, 'ringmod: input/carrier not suppressed');
}
{ // subharm: 160 Hz pulse train gains energy at 80 Hz (and 40 Hz for -2)
  const s = pulseTrain(160, 1.5), n = s.L.length, from = 9600;
  const in80 = goertzel(s.L, 80, from, n), in160 = goertzel(s.L, 160, from, n);
  const o = run('subharm', s, { amount: 0.5, octaves: 'both', cutoff: 140 }).L;
  const o80 = goertzel(o, 80, from, n), o40 = goertzel(o, 40, from, n), o160 = goertzel(o, 160, from, n);
  console.log(`  subharm 160 Hz pulses: 80 Hz ${db(in80).toFixed(1)} → ${db(o80).toFixed(1)} dB, 40 Hz → ${db(o40).toFixed(1)} dB (160 Hz ${db(in160).toFixed(1)} → ${db(o160).toFixed(1)})`);
  ok(db(o80 / in160) > -12, `subharm: 80 Hz only ${db(o80 / in160).toFixed(1)} dB re the fundamental`);
  ok(db(o80 / Math.max(in80, 1e-9)) > 30, 'subharm: 80 Hz did not grow');
  ok(db(o40 / in160) > -18, `subharm both: 40 Hz only ${db(o40 / in160).toFixed(1)} dB re the fundamental`);
  ok(Math.abs(db(o160 / in160)) < 3, 'subharm: dry fundamental changed');
  const o1 = run('subharm', s, { amount: 0.5, octaves: '-1' }).L;
  ok(goertzel(o1, 40, from, n) < 0.1 * goertzel(o1, 80, from, n), "subharm '-1' should not add the 2-octave sub");
}
{ // width 0 → L == R exactly; width 1 → identity
  const v0 = run('width', V, { width: 0 });
  let eq = true; for (let i = 0; i < v0.L.length; i++) if (v0.L[i] !== v0.R[i]) { eq = false; break; }
  ok(eq, 'width 0: L != R');
  const v1 = run('width', V, { width: 1 });
  let d = 0; for (let i = 0; i < V.L.length; i++) d = Math.max(d, Math.abs(v1.L[i] - V.L[i]), Math.abs(v1.R[i] - V.R[i]));
  ok(d < 1e-6, 'width 1: not identity');
}
{ // tremolo depth 1 reaches near silence in the troughs
  const s = sine(440, 1), o = run('tremolo', s, { rate: 12, depth: 1, shape: 'sine' }).L;
  let mn = Infinity, mx = 0;
  for (let i = 4800; i + 240 < o.length; i += 60) { const r = rmsRange(o, i, i + 240); mn = Math.min(mn, r); mx = Math.max(mx, r); }
  console.log(`  tremolo depth 1: trough ${db(mn / mx).toFixed(1)} dB below crest`);
  ok(db(mn / mx) < -30, `tremolo depth 1 trough only ${db(mn / mx).toFixed(1)} dB`);
  const sq = run('tremolo', s, { rate: 8, depth: 1, shape: 'square' }).L;
  let mn2 = Infinity; for (let i = 4800; i + 240 < sq.length; i += 60) mn2 = Math.min(mn2, rmsRange(sq, i, i + 240));
  ok(db(mn2 / mx) < -40, 'tremolo square depth 1 should gate fully');
}
{ // vibrato: average pitch unchanged, but instantaneous pitch moves by about ±depth cents
  const f = 220, s = sine(f, 2), n = s.L.length;
  const o = run('vibrato', s, { rate: 5, depth: 100 }).L;
  const ups = (a) => { const t = []; for (let i = 1; i < a.length; i++) if (a[i - 1] < 0 && a[i] >= 0) t.push(i - 1 + -a[i - 1] / (a[i] - a[i - 1])); return t; };
  const ti = ups(s.L).filter((t) => t > 4800 && t < n - 4800), to = ups(o).filter((t) => t > 4800 && t < n - 4800);
  const fin = (ti.length - 1) / ((ti[ti.length - 1] - ti[0]) / FS), fout = (to.length - 1) / ((to[to.length - 1] - to[0]) / FS);
  let pmin = Infinity, pmax = 0;
  for (let k = 1; k < to.length; k++) { const P = to[k] - to[k - 1]; pmin = Math.min(pmin, P); pmax = Math.max(pmax, P); }
  const swing = 1200 * Math.log2(pmax / pmin);
  console.log(`  vibrato 100c: mean pitch ${fin.toFixed(2)} → ${fout.toFixed(2)} Hz, peak-to-peak swing ${swing.toFixed(0)} cents`);
  ok(Math.abs(1200 * Math.log2(fout / fin)) < 3, 'vibrato changed the average pitch');
  ok(swing > 150 && swing < 250, `vibrato swing ${swing.toFixed(0)} cents, expected ≈ 200`);
}
{ // drift: wanders but keeps mean pitch close, stays aligned
  const f = 220, s = sine(f, 3), o = run('drift', s, { amount: 80, speed: 1.5 }).L;
  const ups = (a) => { let c = 0; for (let i = 1; i < a.length; i++) if (a[i - 1] < 0 && a[i] >= 0) c++; return c; };
  const ci = ups(s.L), co = ups(o);
  ok(Math.abs(1200 * Math.log2(co / ci)) < 25, `drift: mean pitch moved ${(1200 * Math.log2(co / ci)).toFixed(1)} cents`);
  ok(!same(run('drift', s, {}, ctxOf(1)), run('drift', s, {}, ctxOf(2))), 'drift: seed has no effect');
}
{ // time alignment: effects that should not shift the voice in time
  // pitch-wobble effects legitimately move time locally; they must stay centred within their excursion
  const cases = [['distortion', {}, 2], ['distortion', { tone: 500 }, 3], ['saturation', {}, 2], ['overdrive', {}, 2],
    ['overdrive', { tone: 0 }, 3], ['bitcrush', { rate: 4000 }, 2], ['chorus', {}, 2], ['subharm', {}, 2],
    ['filter', { freq: 20000 }, 2], ['noise', { level: 0.2 }, 2], ['tremolo', { depth: 0.3 }, 2],
    ['vibrato', { depth: 30 }, 25], ['drift', { amount: 40 }, 480]];
  for (const [id, p, tol] of cases) {
    const o = run(id, V, p);
    const lag = xcorrLag(V.L, o.L, 500);
    ok(Math.abs(lag) <= tol, `${id} ${JSON.stringify(p)}: output shifted by ${lag} samples`);
  }
}
{ // drive effects: more drive → more grit, not more level
  const a = stats(run('distortion', V, { drive: 6 })).rms, b = stats(run('distortion', V, { drive: 42 })).rms;
  ok(Math.abs(db(b / a)) < 2, `distortion: level changes ${db(b / a).toFixed(1)} dB between drive 6 and 42`);
  const c = stats(run('saturation', V, { drive: 0 })).rms, d = stats(run('saturation', V, { drive: 30 })).rms;
  ok(Math.abs(db(d / c)) < 2, 'saturation: level tracks drive');
  // oversampling keeps aliasing low: 3 kHz sine hard-clipped; partials are odd harmonics, aliases fall elsewhere
  const s = sine(3100, 1), o = run('distortion', s, { drive: 30, type: 'hard', tone: 12000, output: 0 }).L, n = o.length;
  const h3 = goertzel(o, 9300, 4800, n);
  // 7th harmonic 21.7k ok; 9th = 27.9 kHz aliases to 20.1 kHz; 11th = 34.1k → 13.9 kHz — check a non-harmonic bin
  const alias = goertzel(o, 13900, 4800, n);
  console.log(`  hard clip 3.1 kHz: 3rd harm ${db(h3).toFixed(1)} dB, alias @13.9k ${db(alias).toFixed(1)} dB`);
  ok(db(alias / h3) < -35, `distortion aliasing ${db(alias / h3).toFixed(1)} dB re 3rd harmonic`);
}
{ // vowel morph moves F1/F2: 'a' vs 'i' energy around 650 Hz vs 1900 Hz on a buzz
  const s = pulseTrain(110, 1), n = s.L.length;
  const a = run('vowel', s, { vowel: 0 }).L, i = run('vowel', s, { vowel: 2 }).L;
  const ra = goertzel(a, 660, 4800, n) / goertzel(a, 1870, 4800, n), ri = goertzel(i, 660, 4800, n) / goertzel(i, 1870, 4800, n);
  ok(db(ra / ri) > 12, `vowel: a/i formant contrast only ${db(ra / ri).toFixed(1)} dB`);
  const big = run('vowel', s, { vowel: 0, size: 2 }).L;
  ok(goertzel(big, 330, 4800, n) > goertzel(a, 330, 4800, n) * 2, 'vowel: size 2 should lower formants');
}
{ // resonator rings at its frequency
  const s = pulseTrain(97, 1), n = s.L.length;
  const o = run('resonator', s, { freq: 300, mode: 'harmonic', count: 1, decay: 0.7 }).L;
  ok(goertzel(o, 291, 4800, n) > 3 * goertzel(o, 97, 4800, n), 'resonator: 300 Hz not emphasised');
}

// ───────────── report
console.log('timings (3 s stereo clip):');
console.log('  ' + Object.entries(timings).map(([k, v]) => `${k} ${v.toFixed(0)}ms`).join(', '));
if (failures) { console.log(`\n${failures} failure(s)`); process.exit(1); }
console.log('\nall fx-color tests passed');
