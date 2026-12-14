// fx-space.test.mjs — run with:  node studio/test/fx-space.test.mjs
// Plain node script; exits 1 on any failure. Covers the generic effect contract for every effect in
// fx-space.js plus numeric checks of what each effect claims to do.

import { FX, _internals } from '../public/dsp/fx-space.js';
import { Biquad } from '../public/vendor/dsp-core.js';

const FS = 48000;
const failures = [];
let checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) { failures.push(msg); console.log('  FAIL  ' + msg); }
}
const section = (t) => console.log('\n── ' + t);

// ───────────────────────────────────────────── helpers
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const mkCtx = (seed = 1, mod = {}, sidechain) => ({ fs: FS, rand: prng(seed), mod, sidechain });
const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));
const lin = (d) => Math.pow(10, d / 20);
const defaults = (def) => Object.fromEntries(def.params.map((p) => [p.id, p.def]));
const copyBuf = (b) => ({ L: b.L.slice(), R: b.R.slice() });
const scaleBuf = (b, g) => ({ L: b.L.map((v) => v * g), R: b.R.map((v) => v * g) });
const zeros = (n) => ({ L: new Float32Array(n), R: new Float32Array(n) });
function peak(a, s = 0, e = a.length) { let p = 0; for (let i = s; i < e; i++) { const v = Math.abs(a[i]); if (v > p) p = v; } return p; }
function rms(a, s = 0, e = a.length) { let q = 0; for (let i = s; i < e; i++) q += a[i] * a[i]; return Math.sqrt(q / Math.max(1, e - s)); }
function allFinite(b) {
  for (const a of [b.L, b.R]) for (let i = 0; i < a.length; i++) if (!(a[i] - a[i] === 0)) return false;
  return true;
}
function sameBits(a, b) {
  if (a.L.length !== b.L.length || a.R.length !== b.R.length) return false;
  for (let i = 0; i < a.L.length; i++) if (a.L[i] !== b.L[i] || a.R[i] !== b.R[i]) return false;
  return true;
}
function relDiff(a, b) { // RMS of the difference relative to the RMS of a (over the shorter length)
  const n = Math.min(a.length, b.length);
  let d = 0, e = 0;
  for (let i = 0; i < n; i++) { d += (a[i] - b[i]) ** 2; e += a[i] * a[i]; }
  return Math.sqrt(d / Math.max(e, 1e-30));
}

/** Synthetic voice: a falling pulse train through three formant resonators plus breath noise. */
function voice(dur = 1.5, seed = 7, pk = 0.5) {
  const n = Math.round(dur * FS), r = prng(seed), y = new Float64Array(n);
  const F = [[600, 90, 1], [1100, 110, 0.7], [2500, 160, 0.4]], st = F.map(() => [0, 0]);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / FS, f0 = 95 - (25 * t) / dur + 3 * Math.sin(2 * Math.PI * 5 * t);
    ph += f0 / FS;
    let e = 0;
    if (ph >= 1) { ph -= 1; e = 1; }
    const env = t < 0.05 ? 0 : t < 0.09 ? (t - 0.05) / 0.04 : t > dur - 0.35 ? Math.max(0, (dur - 0.15 - t) / 0.2) : 1;
    const src = (e + 0.03 * (r() * 2 - 1)) * env;
    let o = 0;
    for (let k = 0; k < F.length; k++) {
      const [f, bw, g] = F[k], R = Math.exp((-Math.PI * bw) / FS), c = 2 * R * Math.cos((2 * Math.PI * f) / FS), s = st[k];
      const v = src + c * s[0] - R * R * s[1];
      o += g * (v - s[1]); s[1] = s[0]; s[0] = v;
    }
    y[i] = o;
  }
  let m = 0;
  for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(y[i]));
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = (y[i] / m) * pk;
  return { L, R: L.slice() };
}
function tone(freq, dbfs, dur) {
  const n = Math.round(dur * FS), L = new Float32Array(n), a = lin(dbfs);
  for (let i = 0; i < n; i++) L[i] = a * Math.sin((2 * Math.PI * freq * i) / FS);
  return { L, R: L.slice() };
}
function noise(dbfs, dur, seed) {
  const n = Math.round(dur * FS), r = prng(seed), L = new Float32Array(n), R = new Float32Array(n), a = lin(dbfs) * Math.sqrt(3);
  for (let i = 0; i < n; i++) { L[i] = a * (r() * 2 - 1); R[i] = a * (r() * 2 - 1); }
  return { L, R };
}
function bandpass(x, f1, f2) {
  const a = new Biquad().hp(FS, f1), b = new Biquad().hp(FS, f1), c = new Biquad().lp(FS, f2), d = new Biquad().lp(FS, f2);
  const y = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = d.run(c.run(b.run(a.run(x[i]))));
  return y;
}
/** RT60 from the Schroeder energy decay curve, fitted between -5 and -25 dB. */
function rt60(x) {
  const n = x.length, edc = new Float64Array(n + 1);
  for (let i = n - 1; i >= 0; i--) edc[i] = edc[i + 1] + x[i] * x[i];
  let t1 = -1, t2 = -1;
  for (let i = 0; i < n; i++) {
    const d = 10 * Math.log10(edc[i] / edc[0] + 1e-30);
    if (t1 < 0 && d <= -5) t1 = i;
    if (d <= -25) { t2 = i; break; }
  }
  return t1 < 0 || t2 < 0 ? NaN : ((t2 - t1) / FS) * 3;
}
function expectedLength(def, p, n, out) {
  if (def.changesTime) return out.L.length > 0 && out.L.length === out.R.length;
  const tail = def.tail ? Math.round(def.tail(p, FS) * FS) : 0;
  return out.L.length === out.R.length && out.L.length >= n && out.L.length <= n + tail;
}
function run(id, buf, params, ctx) {
  const def = FX[id];
  return def.process(copyBuf(buf), { ...defaults(def), ...(params || {}) }, ctx || mkCtx());
}

// ───────────────────────────────────────────── A. contract shape
section('contract: ids, params, ranges, defaults');
const N = (min, max, def) => ({ min, max, def });
const SPEC = {
  compressor: { category: 'Dynamics', params: { threshold: N(-60, 0, -24), ratio: N(1, 20, 4), attack: N(0.1, 100, 5), release: N(10, 1000, 120), makeup: N(0, 24, 6) } },
  gate: { category: 'Dynamics', params: { threshold: N(-80, 0, -45), attack: N(0.1, 50, 1), hold: N(0, 500, 40), release: N(5, 500, 80) } },
  limiter: { category: 'Dynamics', params: { ceiling: N(-12, 0, -1), release: N(10, 500, 80) } },
  transient: { category: 'Dynamics', params: { attack: N(-1, 1, 0), sustain: N(-1, 1, 0) } },
  reverb: { category: 'Space', space: true, tail: true, params: { character: { options: ['room', 'hall', 'cave', 'crypt', 'metal'] }, size: N(0, 1, 0.5), decay: N(0.1, 10, 1.8), damping: N(0, 1, 0.5), predelay: N(0, 200, 10) } },
  reverseReverb: { category: 'Space', space: true, changesTime: true, params: { decay: N(0.2, 6, 1.5), size: N(0, 1, 0.6), damping: N(0, 1, 0.5) } },
  delay: { category: 'Space', space: true, tail: true, params: { timeMs: N(1, 1500, 250), feedback: N(0, 0.95, 0.4), tone: N(500, 16000, 4000), pingpong: { toggle: true } } },
  convolution: { category: 'Texture', params: { ir: { options: ['throat', 'skull', 'pipe', 'culvert', 'gravel', 'flesh', 'sheet-metal', 'wood', 'sidechain'] }, length: N(0.05, 2, 0.4), brightness: N(0, 1, 0.5) } },
  feedback: { category: 'Texture', params: { amount: N(0, 0.98, 0.6), delayMs: N(1, 50, 8), tone: N(200, 12000, 2500), drive: N(0, 24, 6) } },
};
const CATS = ['Pitch & Time', 'Spectral', 'Distortion', 'Modulation', 'Filter & EQ', 'Dynamics', 'Space', 'Texture'];
ok(Object.keys(SPEC).every((id) => FX[id]), 'every fx-space effect id is exported');
for (const [id, spec] of Object.entries(SPEC)) {
  const def = FX[id];
  if (!def) continue;
  ok(typeof def.name === 'string' && def.name.length > 0, `${id}: has a name`);
  ok(CATS.includes(def.category) && def.category === spec.category, `${id}: category ${def.category}`);
  ok(typeof def.blurb === 'string' && def.blurb.length > 20 && /\.$/.test(def.blurb), `${id}: has a one-sentence blurb`);
  ok(def.changesTime === !!spec.changesTime, `${id}: changesTime = ${!!spec.changesTime}`);
  ok(def.space === !!spec.space, `${id}: space = ${!!spec.space}`);
  if (spec.tail) ok(typeof def.tail === 'function' && def.tail(defaults(def), FS) > 0, `${id}: declares a tail`);
  ok(typeof def.process === 'function', `${id}: process()`);
  for (const [pid, want] of Object.entries(spec.params)) {
    const p = def.params.find((q) => q.id === pid);
    ok(!!p, `${id}.${pid}: param exists`);
    if (!p) continue;
    if (want.options) ok(p.type === 'choice' && JSON.stringify(p.options) === JSON.stringify(want.options) && p.options.includes(p.def), `${id}.${pid}: choice options`);
    else if (want.toggle) ok(p.type === 'toggle' && typeof p.def === 'boolean', `${id}.${pid}: toggle`);
    else ok(p.min === want.min && p.max === want.max && p.def === want.def, `${id}.${pid}: [${want.min},${want.max},${want.def}] (got [${p.min},${p.max},${p.def}])`);
  }
  for (const p of def.params) {
    ok(typeof p.id === 'string' && typeof p.name === 'string', `${id}.${p.id}: id + name`);
    if (!p.type) ok(p.min < p.max && p.def >= p.min && p.def <= p.max && p.step > 0 && (p.curve === 'lin' || p.curve === 'log') && typeof p.mod === 'boolean', `${id}.${p.id}: well-formed numeric param`);
    if (p.curve === 'log') ok(p.min > 0, `${id}.${p.id}: log curve needs min > 0`);
  }
}

// ───────────────────────────────────────────── B. generic behaviour
section('generic: voice / silence / 100 samples / determinism / modulation / extremes');
const V = voice(1.5);
const SC = voice(0.9, 99, 0.7); // a second "recording" used as side-chain
const tiny = { L: V.L.slice(4800, 4900), R: V.R.slice(4800, 4900) };
for (const [id, def] of Object.entries(FX)) {
  const d = defaults(def), n = V.L.length;
  // default settings on the voice
  const input = copyBuf(V);
  const out = def.process(input, d, mkCtx(1));
  ok(allFinite(out), `${id}: finite output`);
  ok(expectedLength(def, d, n, out), `${id}: length rule (in ${n}, out ${out.L.length})`);
  ok(sameBits(input, V), `${id}: does not mutate its input`);
  const pk = Math.max(peak(out.L), peak(out.R));
  ok(pk < lin(12), `${id}: peak ${db(pk).toFixed(1)} dBFS < +12`);
  const off = def.changesTime ? out.L.length - n : 0; // reverseReverb: the dry sits after the pre-roll
  const dLoud = db(rms(out.L, off, off + n)) - db(rms(V.L));
  ok(Math.abs(dLoud) <= 6.5, `${id}: default loudness within ~6 dB of the input (${dLoud.toFixed(1)} dB)`);
  ok(Math.abs(out.L[0]) < 0.02 && Math.abs(out.L[out.L.length - 1]) < 1e-3, `${id}: no click at the buffer edges`);
  // silence
  const sil = def.process(zeros(n), d, mkCtx(1));
  ok(allFinite(sil) && peak(sil.L) === 0 && peak(sil.R) === 0, `${id}: silence in → silence out`);
  ok(expectedLength(def, d, n, sil), `${id}: length rule on silence`);
  // 100 samples, and an empty buffer
  const t = def.process(copyBuf(tiny), d, mkCtx(1));
  ok(allFinite(t) && expectedLength(def, d, 100, t), `${id}: 100-sample buffer (out ${t.L.length})`);
  let threw = false, e0;
  try { e0 = def.process(zeros(0), d, mkCtx(1)); } catch (err) { threw = true; }
  ok(!threw && e0 && allFinite(e0), `${id}: empty buffer does not throw`);
  // determinism
  ok(sameBits(out, def.process(copyBuf(V), d, mkCtx(1))), `${id}: same seed → bit-identical`);
  // missing ctx fields / partial params must not crash
  let o2;
  try { o2 = def.process(copyBuf(tiny), {}, { fs: FS }); } catch (err) { o2 = null; }
  ok(o2 && allFinite(o2), `${id}: tolerates empty params and a bare ctx`);
  // modulated params
  for (const p of def.params.filter((q) => q.mod)) {
    const ramp = new Float32Array(n);
    for (let i = 0; i < n; i++) ramp[i] = p.min + ((p.max - p.min) * i) / (n - 1);
    const m = def.process(copyBuf(V), d, mkCtx(1, { [p.id]: ramp }));
    ok(allFinite(m) && expectedLength(def, d, n, m), `${id}.${p.id}: accepts ctx.mod`);
    ok(relDiff(m.L, out.L) > 1e-3, `${id}.${p.id}: ctx.mod changes the result`);
    const short = def.process(copyBuf(V), d, mkCtx(1, { [p.id]: ramp.subarray(0, 1000) }));
    ok(allFinite(short), `${id}.${p.id}: survives a short mod array`);
  }
  // extremes of every range, every choice, both toggle states
  const nums = def.params.filter((q) => !q.type);
  const sets = [
    { ...d, ...Object.fromEntries(nums.map((q) => [q.id, q.min])) },
    { ...d, ...Object.fromEntries(nums.map((q) => [q.id, q.max])) },
  ];
  for (const q of def.params) {
    if (q.type === 'choice') for (const o of q.options) sets.push({ ...d, [q.id]: o });
    if (q.type === 'toggle') sets.push({ ...d, [q.id]: !q.def });
  }
  const r = prng(1234);
  for (let k = 0; k < 24; k++) { // seeded random corners
    const s = {};
    for (const q of def.params) {
      if (q.type === 'choice') s[q.id] = q.options[Math.floor(r() * q.options.length)];
      else if (q.type === 'toggle') s[q.id] = r() < 0.5;
      else { const u = r(); s[q.id] = u < 0.2 ? q.min : u > 0.8 ? q.max : q.min + (q.max - q.min) * r(); }
    }
    sets.push(s);
  }
  const shortV = { L: V.L.slice(0, 24000), R: V.R.slice(0, 24000) };
  let bad = 0, worst = 0;
  for (const s of sets) {
    const o = def.process(copyBuf(shortV), s, mkCtx(3, {}, SC));
    if (!allFinite(o) || !expectedLength(def, s, 24000, o)) bad++;
    worst = Math.max(worst, peak(o.L), peak(o.R));
  }
  ok(bad === 0, `${id}: ${sets.length} extreme/random settings all finite with the right length`);
  ok(worst < 40, `${id}: output stays bounded at every setting (worst peak ${db(worst).toFixed(1)} dBFS)`);
}

// ───────────────────────────────────────────── C. numeric claims
section('fft');
{
  const { fft } = _internals;
  const r = prng(5), M = 64, re = new Float64Array(M), im = new Float64Array(M);
  for (let i = 0; i < M; i++) { re[i] = r() - 0.5; im[i] = r() - 0.5; }
  const a = re.slice(), b = im.slice();
  let err = 0;
  fft(a, b, false);
  for (let k = 0; k < M; k++) {
    let sr = 0, si = 0;
    for (let i = 0; i < M; i++) { const w = (-2 * Math.PI * k * i) / M; sr += re[i] * Math.cos(w) - im[i] * Math.sin(w); si += re[i] * Math.sin(w) + im[i] * Math.cos(w); }
    err = Math.max(err, Math.abs(sr - a[k]), Math.abs(si - b[k]));
  }
  ok(err < 1e-10, `fft matches a direct DFT (max error ${err.toExponential(1)})`);
  fft(a, b, true);
  let rt = 0;
  for (let i = 0; i < M; i++) rt = Math.max(rt, Math.abs(a[i] / M - re[i]), Math.abs(b[i] / M - im[i]));
  ok(rt < 1e-12, 'fft → inverse fft round-trips');
}

section('compressor');
{
  const cases = [
    { threshold: -24, ratio: 4, makeup: 0, knee: 6 },
    { threshold: -30, ratio: 2, makeup: 0, knee: 6 },
    { threshold: -12, ratio: 10, makeup: 0, knee: 0 },
    { threshold: -40, ratio: 20, makeup: 12, knee: 12 },
    { threshold: -24, ratio: 4, makeup: 6, knee: 6, attack: 0.1, release: 10 },
  ];
  for (const c of cases) for (const f of [70, 220, 1500]) {
    const inDb = -6, x = tone(f, inDb, 1.2), o = run('compressor', x, c), n = x.L.length;
    const gr = inDb + c.makeup - db(peak(o.L, n - 14400, n)), want = (inDb - c.threshold) * (1 - 1 / c.ratio);
    ok(Math.abs(gr - want) < 1.5, `compressor ${f} Hz thr ${c.threshold} ratio ${c.ratio}: gain reduction ${gr.toFixed(2)} dB (expected ${want.toFixed(2)})`);
  }
  {
    const x = tone(220, -40, 0.5), o = run('compressor', x, { threshold: -24, makeup: 6, knee: 6 });
    const g = db(peak(o.L, 12000, 24000)) + 40;
    ok(Math.abs(g - 6) < 0.1, `compressor leaves sound below the threshold alone (gain ${g.toFixed(2)} dB = makeup)`);
  }
  { // stereo link: a loud left channel must pull the quiet right channel down by the same amount
    const x = tone(220, -6, 0.6);
    x.R = x.R.map((v) => v * 0.05);
    const o = run('compressor', x, { makeup: 0 });
    const gl = db(peak(o.L, 20000, 28000)) - db(peak(x.L, 20000, 28000)), gr = db(peak(o.R, 20000, 28000)) - db(peak(x.R, 20000, 28000));
    ok(Math.abs(gl - gr) < 0.05 && gl < -10, `compressor is stereo-linked (L ${gl.toFixed(2)} dB, R ${gr.toFixed(2)} dB)`);
  }
  { // attack: the first cycle is let through, then it clamps down
    const x = tone(1000, -6, 0.5), o = run('compressor', x, { attack: 30, makeup: 0 });
    ok(peak(o.L, 0, 96) > 3 * peak(o.L, 12000, 24000), 'compressor attack lets the onset through before clamping');
  }
}

section('gate');
{
  const n = FS, x = noise(-70, 1, 11), b0 = Math.round(0.4 * FS), b1 = Math.round(0.6 * FS);
  for (let i = b0; i < b1; i++) { const s = lin(-10) * Math.sin((2 * Math.PI * 180 * i) / FS); x.L[i] += s; x.R[i] += s; }
  const o = run('gate', x, {});
  ok(peak(o.L, 0, b0 - 480) === 0 && peak(o.R, 0, b0 - 480) === 0, 'gate silences the -70 dB floor before the burst');
  const after = b1 + Math.round((0.04 + 0.4) * FS);
  ok(db(peak(o.L, after, n)) < -120, `gate silences the floor again after hold + release (${db(peak(o.L, after, n)).toFixed(0)} dB)`);
  const dIn = db(rms(x.L, b0 + 480, b1 - 480)), dOut = db(rms(o.L, b0 + 480, b1 - 480));
  ok(Math.abs(dIn - dOut) < 0.1, `gate passes the -10 dB burst untouched (${(dOut - dIn).toFixed(3)} dB)`);
  const g0 = o.L[b0 + 24] / x.L[b0 + 24];
  ok(g0 > 0.95 && g0 <= 1.0001, `gate is already open on the first half-cycle of the burst (look-ahead; gain ${g0.toFixed(3)})`);
  ok(peak(o.L, b1 + 480, b1 + 1680) > 0, 'gate holds open after the burst ends');
  // hysteresis + hold: a breath hovering around the threshold must not chatter
  const y = noise(-45, 1.2, 12);
  for (let i = 0; i < y.L.length; i++) {
    const g = i < 4800 ? 0 : lin(((Math.floor(i / 960) % 2 ? -1 : 1) * 2.5) + 3); // -39.5 / -44.5 dB, flipping every 20 ms
    y.L[i] *= g; y.R[i] *= g;
  }
  const g2 = run('gate', y, { threshold: -42 });
  let minDb = 0;
  for (let i = 9600; i + 240 <= y.L.length; i += 240) minDb = Math.min(minDb, db(rms(g2.L, i, i + 240)) - db(rms(y.L, i, i + 240)));
  ok(minDb > -0.5, `gate does not chatter on a level hovering at the threshold (worst dip ${minDb.toFixed(2)} dB)`);
  ok(peak(g2.L, 0, 4000) === 0, 'gate stays shut on the silence before it');
  { // range: a floor instead of full mute
    const o3 = run('gate', x, { range: -20 });
    const att = db(rms(o3.L, 0, b0 - 4800)) - db(rms(x.L, 0, b0 - 4800));
    ok(Math.abs(att + 20) < 0.5, `gate range attenuates by the set amount (${att.toFixed(1)} dB)`);
  }
}

section('limiter');
{
  const hot = scaleBuf(V, 8);
  for (let i = 30000; i < 30400; i++) { hot.L[i] = i % 40 < 20 ? 3 : -3; hot.R[i] = -hot.L[i]; } // brutal square burst
  for (const ceiling of [0, -0.1, -1, -6, -12]) for (const release of [10, 80, 500]) {
    const o = run('limiter', hot, { ceiling, release }), c = lin(ceiling);
    const pk = Math.max(peak(o.L), peak(o.R));
    ok(pk <= c, `limiter ceiling ${ceiling} dB release ${release}: peak ${db(pk).toFixed(3)} dBFS never exceeds it`);
  }
  const o = run('limiter', hot, { ceiling: -1 });
  ok(db(rms(o.L)) > db(rms(V.L)) + 3, 'limiter makes a hot signal louder than the original rather than just turning it down');
  const q = run('limiter', V, { ceiling: -1 });
  ok(relDiff(V.L, q.L) < 1e-6, 'limiter is transparent and sample-aligned below the ceiling (look-ahead latency compensated)');
  let best = -1, bestLag = 0; // even while limiting hard, the output must stay aligned with the input
  for (let lag = -300; lag <= 300; lag++) {
    let c = 0;
    for (let i = 20000; i < 28000; i++) c += hot.L[i] * o.L[i + lag];
    if (c > best) { best = c; bestLag = lag; }
  }
  ok(bestLag === 0, `limiter output is time-aligned while limiting (lag ${bestLag})`);
  const gained = run('limiter', V, { ceiling: -3, gain: 24 });
  // plain gain up to the ceiling would give +3 dB here; limiting must squeeze out more than that
  ok(peak(gained.L) <= lin(-3) && db(rms(gained.L)) > db(rms(V.L)) + 4, `limiter input gain drives into the ceiling (peak ${db(peak(gained.L)).toFixed(2)} dBFS, loudness +${(db(rms(gained.L)) - db(rms(V.L))).toFixed(1)} dB)`);
  const fast = run('limiter', V, { ceiling: -3, gain: 24, release: 10 }), slow = run('limiter', V, { ceiling: -3, gain: 24, release: 500 });
  ok(db(rms(fast.L)) > db(rms(slow.L)) + 1, `limiter release: fast recovers more loudness than slow (+${(db(rms(fast.L)) - db(rms(slow.L))).toFixed(1)} dB)`);
}

section('transient');
{
  const n = Math.round(1.6 * FS), r = prng(21), x = zeros(n), starts = [0.1, 0.5, 0.9, 1.3].map((t) => Math.round(t * FS));
  for (const s of starts) for (let i = 0; i < 0.35 * FS; i++) { // a soft-ish onset, then an exponential decay
    const t = i / FS, e = 0.4 * Math.min(1, 0.35 + t / 0.03) * Math.exp(-t / 0.09);
    x.L[s + i] = x.R[s + i] = e * (r() * 2 - 1);
  }
  const measure = (o) => {
    let on = 0, body = 0, tail = 0;
    for (const s of starts) { on += rms(o.L, s, s + 240) ** 2; body += rms(o.L, s + 1440, s + 3840) ** 2; tail += rms(o.L, s + 7200, s + 12000) ** 2; }
    return { onset: db(Math.sqrt(on)) - db(Math.sqrt(body)), tail: db(Math.sqrt(tail)) - db(Math.sqrt(body)) };
  };
  const flat = measure(run('transient', x, {}));
  ok(sameBits(run('transient', x, {}), x), 'transient at 0 / 0 is the identity');
  const up = measure(run('transient', x, { attack: 1 })), down = measure(run('transient', x, { attack: -1 }));
  ok(up.onset - flat.onset > 3, `transient attack +1 raises the onset over the body (+${(up.onset - flat.onset).toFixed(1)} dB)`);
  ok(down.onset - flat.onset < -3, `transient attack -1 softens the onset (${(down.onset - flat.onset).toFixed(1)} dB)`);
  const long = measure(run('transient', x, { sustain: 1 })), choke = measure(run('transient', x, { sustain: -1 }));
  ok(long.tail - flat.tail > 3, `transient sustain +1 lifts the decay (+${(long.tail - flat.tail).toFixed(1)} dB)`);
  ok(choke.tail - flat.tail < -3, `transient sustain -1 chokes the decay (${(choke.tail - flat.tail).toFixed(1)} dB)`);
  const steady = tone(110, -12, 1), s2 = run('transient', steady, { attack: 1, sustain: 1 });
  const dg = db(rms(s2.L, 24000, 40000)) - db(rms(steady.L, 24000, 40000));
  ok(Math.abs(dg) < 1, `transient leaves a steady sound alone (${dg.toFixed(2)} dB)`);
}

section('reverb');
{
  const { fft } = _internals;
  const burst = zeros(480), r = prng(5);
  for (let i = 0; i < 240; i++) burst.L[i] = burst.R[i] = (r() * 2 - 1) * 0.5;
  const chars = ['room', 'hall', 'cave', 'crypt', 'metal'];
  // RT60 follows the Decay knob (mid band, 400–1600 Hz)
  for (const character of chars) {
    let line = `  ${character.padEnd(6)} RT60:`;
    for (const decay of [0.3, 0.6, 1.8, 4, 10]) {
      const p = { character, decay, predelay: 0 };
      const o = run('reverb', burst, p), t = rt60(bandpass(o.L, 400, 1600));
      line += `  ${decay}s→${t.toFixed(2)}s`;
      ok(t > decay * 0.6 && t < decay * 1.4, `reverb ${character} decay ${decay}: measured RT60 ${t.toFixed(2)} s within ±40 %`);
      const n = o.L.length, want = 480 + Math.round(FX.reverb.tail({ ...defaults(FX.reverb), ...p }, FS) * FS);
      ok(n === want, `reverb ${character} decay ${decay}: output is input + declared tail`);
      ok(allFinite(o), `reverb ${character} decay ${decay}: tail has no NaN`);
      const pkAll = peak(o.L), endDb = db(peak(o.L, n - Math.round(0.05 * n), n) / pkAll);
      ok(endDb < -60 && o.L[n - 1] === 0 && Math.abs(o.L[n - 2]) < 1e-6, `reverb ${character} decay ${decay}: tail decays to silence (${endDb.toFixed(0)} dB at the end)`);
    }
    console.log(line);
  }
  for (const [size, damping] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0]]) {
    const t = rt60(bandpass(run('reverb', burst, { character: 'hall', decay: 2, size, damping, predelay: 0 }).L, 250, 700));
    ok(t > 1.2 && t < 2.8, `reverb hall size ${size} damping ${damping}: low-mid RT60 ${t.toFixed(2)} s still tracks decay 2 s`);
  }
  { // damping darkens the tail
    const hi = (damping) => rt60(bandpass(run('reverb', burst, { character: 'hall', decay: 2, damping, predelay: 0 }).L, 4000, 9000));
    const a = hi(0), b = hi(1);
    ok(a > 2.5 * b, `reverb damping shortens the highs (${a.toFixed(2)} s → ${b.toFixed(2)} s above 4 kHz)`);
  }
  { // size changes the space, not the decay
    const a = run('reverb', burst, { size: 0, predelay: 0 }), b = run('reverb', burst, { size: 1, predelay: 0 });
    ok(relDiff(a.L, b.L) > 0.5, 'reverb size changes the space');
  }
  // 100 % wet + pre-delay: nothing comes out before the pre-delay has passed
  for (const predelay of [0, 50, 200]) {
    const o = run('reverb', burst, { predelay }), k = Math.round((predelay * FS) / 1000);
    ok(peak(o.L, 0, k) === 0 && peak(o.L, k, k + 4800) > 0, `reverb pre-delay ${predelay} ms: silent until then (output is wet only)`);
  }
  // stereo decorrelated, also from a mono source
  const wets = {};
  for (const character of chars) {
    const o = (wets[character] = run('reverb', V, { character }));
    let c12 = 0, c11 = 0, c22 = 0;
    for (let i = 0; i < o.L.length; i++) { c12 += o.L[i] * o.R[i]; c11 += o.L[i] ** 2; c22 += o.R[i] ** 2; }
    const corr = c12 / Math.sqrt(c11 * c22);
    ok(Math.abs(corr) < 0.6, `reverb ${character}: left/right decorrelated (correlation ${corr.toFixed(2)})`);
    const dl = db(rms(o.L, 0, V.L.length)) - db(rms(V.L));
    ok(Math.abs(dl) < 6, `reverb ${character}: wet level within 6 dB of the dry voice (${dl.toFixed(1)} dB)`);
  }
  for (let i = 0; i < chars.length; i++) for (let j = i + 1; j < chars.length; j++) {
    ok(relDiff(wets[chars[i]].L, wets[chars[j]].L) > 0.7, `reverb ${chars[i]} and ${chars[j]} are clearly different spaces`);
  }
  // Ringing: compare the late tail's spectrum with what noise would give. Smooth spaces must stay close
  // to noise (no metallic modes); 'metal' must ring.
  const one = zeros(100);
  one.L[0] = one.R[0] = 1;
  const peakiness = (x, decay) => {
    const M = 65536, st = Math.round(0.3 * FS), re = new Float64Array(M), im = new Float64Array(M);
    for (let i = 0; i < M; i++) re[i] = x[st + i] * Math.exp((6.9 * (i / FS)) / decay) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / M));
    fft(re, im, false);
    const k0 = Math.round((300 * M) / FS), k1 = Math.round((2500 * M) / FS), mag = [];
    for (let k = k0 - 80; k < k1 + 80; k++) mag.push(Math.hypot(re[k], im[k]));
    const ratio = [];
    for (let i = 80; i < mag.length - 80; i += 3) ratio.push(mag[i] / mag.slice(i - 80, i + 81).sort((a, b) => a - b)[80]);
    ratio.sort((a, b) => a - b);
    return 20 * Math.log10(ratio[Math.floor(ratio.length * 0.99)]); // 99th percentile over the local median; noise ≈ 8 dB
  };
  let line = '  tail ringing (noise ≈ 8 dB):';
  for (const character of chars) for (const size of [0.2, 0.7]) {
    const pk = peakiness(run('reverb', one, { character, size, decay: 2.5, damping: 0.3, predelay: 0 }).L, 2.5);
    line += `  ${character}@${size} ${pk.toFixed(1)}`;
    if (character === 'metal') ok(pk > 30, `reverb metal size ${size}: rings (${pk.toFixed(1)} dB)`);
    else ok(pk < 18, `reverb ${character} size ${size}: no metallic ringing (${pk.toFixed(1)} dB)`);
  }
  console.log(line);
  // early-reflection balance: the room puts far more of its energy in the first 40 ms than the hall
  const early = (character) => {
    const o = run('reverb', one, { character, predelay: 0 });
    let a = 0, b = 0;
    for (let i = 0; i < o.L.length; i++) { const e = o.L[i] ** 2; b += e; if (i < 1920) a += e; }
    return a / b;
  };
  const er = Object.fromEntries(chars.map((c) => [c, early(c)]));
  ok(er.room > 0.35 && er.room > 2 * er.hall && er.cave < 0.1, `reverb early energy (first 40 ms): room ${(er.room * 100).toFixed(0)} %, crypt ${(er.crypt * 100).toFixed(0)} %, hall ${(er.hall * 100).toFixed(0)} %, cave ${(er.cave * 100).toFixed(0)} %`);
}

section('reverseReverb');
{
  const n = V.L.length;
  for (const decay of [0.2, 1.5, 6]) {
    const o = run('reverseReverb', V, { decay });
    const P = o.L.length - n;
    ok(Math.abs(P / FS - (1.15 * decay + 0.15)) < 0.001 && Math.abs(FX.reverseReverb.preroll({ decay }) - P / FS) < 0.001, `reverseReverb decay ${decay}: pre-roll of ${(P / FS).toFixed(2)} s prepended`);
    const dryOnly = run('reverseReverb', V, { decay, swell: 0 });
    ok(peak(dryOnly.L, 0, P) === 0 && sameBits({ L: dryOnly.L.slice(P), R: dryOnly.R.slice(P) }, V), `reverseReverb decay ${decay}: the dry voice sits exactly after the pre-roll`);
  }
  const o = run('reverseReverb', V, {}), P = o.L.length - n, q = Math.floor(P / 4);
  // the voice itself starts 50 ms into the clip, so the swell runs up to P + 2400
  const first = db(rms(o.L, 0, q)), last = db(rms(o.L, P + 2400 - q, P + 2400));
  ok(last - first > 12, `reverseReverb swell rises into the sound (${first.toFixed(0)} dB → ${last.toFixed(0)} dB)`);
  let mono = true;
  for (let k = 1; k < 6; k++) if (rms(o.L, (k * P) / 6 | 0, ((k + 1) * P) / 6 | 0) < rms(o.L, ((k - 1) * P) / 6 | 0, (k * P) / 6 | 0)) mono = false;
  ok(mono, 'reverseReverb swell grows steadily through the pre-roll');
  ok(o.L[0] === 0 && Math.abs(o.L[1]) < 1e-6, 'reverseReverb starts from silence');
  // anti-causal: a click only has sound BEFORE it
  const click = zeros(24000), at = 12000;
  click.L[at] = click.R[at] = 0.8;
  const w = run('reverseReverb', click, { keepDry: false }), P2 = w.L.length - 24000;
  ok(peak(w.L, P2 + at + 1) === 0 && peak(w.L, P2 + at - 4800, P2 + at + 1) > 0, 'reverseReverb: every sound is preceded (never followed) by its swell');
  const withDry = run('reverseReverb', click, {});
  ok(Math.abs(withDry.L[P2 + at] - w.L[P2 + at] - 0.8) < 1e-6, 'reverseReverb: swell + original are summed, aligned');
}

section('delay');
{
  const mk = () => { const b = zeros(4800); b.L[1000] = b.R[1000] = 0.8; return b; };
  for (const timeMs of [1, 37, 250, 1500]) {
    const o = run('delay', mk(), { timeMs, feedback: 0.5, tone: 16000 }), d = Math.round((timeMs * FS) / 1000);
    let at = 0, pk = 0;
    for (let i = 0; i < Math.min(o.L.length, 1000 + d + d / 2); i++) if (Math.abs(o.L[i]) > pk) { pk = Math.abs(o.L[i]); at = i; }
    ok(Math.abs(at - (1000 + d)) <= 4, `delay ${timeMs} ms: first echo lands ${(((at - 1000) / FS) * 1000).toFixed(2)} ms after the sound`);
    ok(peak(o.L, 0, 1000 + d - 4) < 1e-4, `delay ${timeMs} ms: output is echoes only (nothing before the first one)`);
    const e1 = rms(o.L, 1000 + d - 8, 1000 + d + 40), e2 = rms(o.L, 1000 + 2 * d - 8, 1000 + 2 * d + 40);
    if (o.L.length > 1000 + 2 * d + 40) ok(Math.abs(db(e2 / e1) - db(0.5)) < 2, `delay ${timeMs} ms: each repeat is feedback × the last (${db(e2 / e1).toFixed(1)} dB for 0.5)`);
  }
  { // ping-pong alternates sides
    const o = run('delay', mk(), { timeMs: 100, feedback: 0.6, tone: 16000, pingpong: true }), d = 4800;
    const side = (k) => { const a = rms(o.L, 1000 + k * d - 20, 1000 + k * d + 60), b = rms(o.R, 1000 + k * d - 20, 1000 + k * d + 60); return a > 10 * b ? 'L' : b > 10 * a ? 'R' : '?'; };
    ok([1, 2, 3, 4].map(side).join('') === 'LRLR', `delay ping-pong bounces left/right (${[1, 2, 3, 4].map(side).join('')})`);
  }
  { // tone darkens the repeats
    const bright = run('delay', V, { tone: 16000 }), dark = run('delay', V, { tone: 500 });
    const hf = (o) => rms(bandpass(o.L, 3000, 9000));
    ok(hf(dark) < 0.25 * hf(bright), 'delay tone darkens the echoes');
  }
  { // worst case: 1 ms comb at 0.95 feedback fed its own resonant frequency at full scale
    const x = tone(1000, 0, 1), o = run('delay', x, { timeMs: 1, feedback: 0.95, tone: 16000 });
    ok(allFinite(o) && peak(o.L) < lin(12), `delay cannot run away (1 ms, 0.95 feedback, full-scale resonance: ${db(peak(o.L)).toFixed(1)} dBFS)`);
    const t = FX.delay.tail({ timeMs: 1500, feedback: 0.95 }, FS);
    ok(t <= 8.001, `delay tail is capped (${t.toFixed(1)} s)`);
    const o2 = run('delay', V, { timeMs: 1500, feedback: 0.95 });
    ok(o2.L[o2.L.length - 1] === 0, 'delay capped tail is faded to silence');
  }
}

section('convolution');
{
  const { makeIR, IR_NAMES } = _internals;
  const n = V.L.length, outs = {};
  let line = '  loudness vs input (dB):';
  for (const ir of IR_NAMES) {
    let worst = 0;
    for (const brightness of [0, 0.5, 1]) for (const length of [0.05, 0.4, 2]) {
      const o = run('convolution', V, { ir, brightness, length }, mkCtx(1, {}, SC));
      const d = db(rms(o.L, 0, n)) - db(rms(V.L));
      if (Math.abs(d) > Math.abs(worst)) worst = d;
      ok(allFinite(o) && o.L.length === n + Math.round(length * FS), `convolution ${ir} b ${brightness} len ${length}: finite, input + tail`);
      if (brightness === 0.5 && length === 0.4) outs[ir] = o;
    }
    line += `  ${ir} ${worst.toFixed(1)}`;
    ok(Math.abs(worst) < 6, `convolution ${ir}: loudness within 6 dB of the input at every length/brightness (worst ${worst.toFixed(1)} dB)`);
  }
  console.log(line);
  for (let i = 0; i < IR_NAMES.length; i++) for (let j = i + 1; j < IR_NAMES.length; j++) {
    ok(relDiff(outs[IR_NAMES[i]].L, outs[IR_NAMES[j]].L) > 0.5, `convolution ${IR_NAMES[i]} and ${IR_NAMES[j]} sound different`);
  }
  { // the FFT convolution equals a direct time-domain convolution with the same response
    const x = { L: V.L.slice(9600, 11600), R: V.R.slice(9600, 11600).map((v, i) => v * (0.5 + 0.5 * Math.sin(i / 97))) };
    const rnd = prng(42), sA = (rnd() * 4294967296) >>> 0, sB = (rnd() * 4294967296) >>> 0;
    const M = Math.round(0.05 * FS), ir = makeIR('skull', M, 0.05, 0.5, sA, sB, FS);
    const o = run('convolution', x, { ir: 'skull', length: 0.05 }, mkCtx(42));
    const direct = {};
    for (const [ch, h] of [['L', ir.L], ['R', ir.R]]) {
      const y = (direct[ch] = new Float64Array(2000 + M));
      for (let i = 0; i < 2000; i++) for (let j = 0; j < M; j++) y[i + j] += x[ch][i] * h[j];
    }
    const energy = (b) => rms(b.L) ** 2 * b.L.length + rms(b.R) ** 2 * b.R.length;
    const eIn = energy(x), g = Math.sqrt(eIn / energy(direct));
    let worst = 0;
    for (let i = 0; i < 2000 + M; i++) worst = Math.max(worst, Math.abs(direct.L[i] * g - o.L[i]), Math.abs(direct.R[i] * g - o.R[i]));
    ok(worst < 1e-5, `convolution matches direct convolution, energy-normalised (max error ${worst.toExponential(1)})`);
    ok(Math.abs(db(Math.sqrt(energy(o) / eIn))) < 0.01, 'convolution output carries the same energy as the input');
  }
  { // time-invariant: a later input gives the same result later
    const k = 3000, a = zeros(n + k), b = zeros(n + k);
    a.L.set(V.L); a.R.set(V.R); b.L.set(V.L, k); b.R.set(V.R, k);
    const oa = run('convolution', a, { ir: 'pipe' }), ob = run('convolution', b, { ir: 'pipe' });
    let worst = 0;
    for (let i = 0; i < oa.L.length - k; i++) worst = Math.max(worst, Math.abs(oa.L[i] - ob.L[i + k]));
    ok(worst < 1e-5 && peak(ob.L, 0, k + 2000) < 1e-5, 'convolution is time-aligned (shifting the input shifts the output by the same amount)');
  }
  { // seeded: same seed same body, another seed another variation of it
    const a = run('convolution', V, { ir: 'gravel' }, mkCtx(5)), b = run('convolution', V, { ir: 'gravel' }, mkCtx(5)), c = run('convolution', V, { ir: 'gravel' }, mkCtx(6));
    ok(sameBits(a, b) && relDiff(a.L, c.L) > 0.05, 'convolution textures are seeded by ctx.rand()');
  }
  { // sidechain
    const noSc = run('convolution', V, { ir: 'sidechain' }, mkCtx(9)), throat = run('convolution', V, { ir: 'throat' }, mkCtx(9));
    ok(sameBits(noSc, throat), "convolution 'sidechain' with no side-chain falls back to 'throat'");
    ok(sameBits(run('convolution', V, { ir: 'sidechain' }, mkCtx(9, {}, zeros(1000))), throat), "convolution 'sidechain' with a silent side-chain falls back to 'throat'");
    const sc = run('convolution', V, { ir: 'sidechain' }, mkCtx(9, {}, SC));
    ok(relDiff(sc.L, throat.L) > 0.5, 'convolution imposes the side-chain recording');
    const click = zeros(2000);
    click.L[700] = click.R[700] = 1; // a click as side-chain ≈ passes the voice through, onset trimmed
    const thru = run('convolution', V, { ir: 'sidechain', length: 0.05 }, mkCtx(9, {}, click));
    // expected: the voice through the side-chain's pre-emphasis (1 − 0.9 z⁻¹), 24 samples of kept pre-roll later
    let c = 0, e1 = 0, e2 = 0;
    for (let i = 1; i < n - 30; i++) { const ref = V.L[i] - 0.9 * V.L[i - 1], got = thru.L[i + 24]; c += ref * got; e1 += ref * ref; e2 += got * got; }
    ok(c / Math.sqrt(e1 * e2) > 0.98, `convolution side-chain is trimmed to its onset (a click side-chain passes the voice through, correlation ${(c / Math.sqrt(e1 * e2)).toFixed(3)})`);
  }
}

section('feedback');
{
  const hot = scaleBuf(V, 1.8); // peak 0.9
  let worst = 0, line = '  amount 0.98 drive 24 peaks (input 0.90):';
  for (const delayMs of [1, 8, 50]) for (const tn of [200, 2500, 12000]) {
    const o = run('feedback', hot, { amount: 0.98, drive: 24, delayMs, tone: tn });
    const pk = Math.max(peak(o.L), peak(o.R));
    worst = Math.max(worst, pk);
    line += ` ${pk.toFixed(2)}`;
    ok(allFinite(o) && pk <= 0.9 * 1.2 + 1e-6, `feedback 0.98 / 24 dB / ${delayMs} ms / ${tn} Hz: bounded (peak ${pk.toFixed(3)} ≤ 1.2 × input peak)`);
    ok(o.L[o.L.length - 1] === 0 && Math.abs(o.L[o.L.length - 48]) < 1e-3, `feedback ${delayMs} ms / ${tn} Hz: tail ends in silence`);
  }
  console.log(line);
  { // a full-scale square wave at the loop's own resonance, the nastiest thing we can feed it
    const x = zeros(48000);
    for (let i = 0; i < 48000; i++) x.L[i] = x.R[i] = Math.floor(i / 24) % 2 ? 1 : -1;
    const o = run('feedback', x, { amount: 0.98, drive: 24, delayMs: 1, tone: 1000 });
    ok(allFinite(o) && peak(o.L) <= 1.2 + 1e-6, `feedback cannot run away on a full-scale resonant square (peak ${peak(o.L).toFixed(3)})`);
  }
  const n = V.L.length;
  const howl = run('feedback', V, { amount: 0.98, drive: 24 }), mild = run('feedback', V, { amount: 0.3, drive: 0 });
  const dh = db(rms(howl.L, 0, n)) - db(rms(V.L)), dm = db(rms(mild.L, 0, n)) - db(rms(V.L));
  ok(dh > 3 && dh > dm + 2, `feedback howls when pushed (+${dh.toFixed(1)} dB of ring vs +${dm.toFixed(1)} dB when mild)`);
  { // the howl sits at a loop resonance near Tone
    const { fft } = _internals;
    const M = 32768, re = new Float64Array(M), im = new Float64Array(M);
    for (let i = 0; i < M; i++) re[i] = howl.L[24000 + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / M));
    fft(re, im, false);
    let bk = 0, bm = 0;
    for (let k = 1; k < M / 2; k++) { const m = Math.hypot(re[k], im[k]); if (m > bm) { bm = m; bk = k; } }
    const f = (bk * FS) / M;
    ok(f > 1200 && f < 5000, `feedback howl is pitched by the loop near Tone (strongest partial ${f.toFixed(0)} Hz for tone 2500 Hz, 8 ms)`);
  }
  // level independent: a quiet take howls exactly like a loud one
  const quiet = run('feedback', scaleBuf(V, 0.05), { amount: 0.9, drive: 12 }), loud = run('feedback', V, { amount: 0.9, drive: 12 });
  ok(relDiff(loud.L, quiet.L.map((v) => v * 20)) < 1e-3, 'feedback behaves the same at any input level');
  // the ring dies away after the voice instead of screaming forever
  const o = run('feedback', V, {});
  const during = db(rms(o.L, 24000, 48000)), after = db(rms(o.L, o.L.length - 2400, o.L.length));
  ok(after < during - 30, `feedback rings out after the voice stops (${during.toFixed(0)} dB → ${after.toFixed(0)} dB)`);
}

section('hostile inputs');
{
  const r = prng(77);
  const mk = (n, f) => { const L = new Float32Array(n), R = new Float32Array(n); for (let i = 0; i < n; i++) { L[i] = f(i, 0); R[i] = f(i, 1); } return { L, R }; };
  const inputs = {
    'one sample': mk(1, () => 0.7), 'three samples': mk(3, (i) => i - 1), dc: mk(6000, () => 0.9),
    'full-scale square': mk(6000, (i) => ((i >> 5) % 2 ? 1 : -1)), 'nyquist tone': mk(6000, (i) => (i % 2 ? 0.9 : -0.9)),
    'click at the very end': mk(6000, (i) => (i === 5999 ? 1 : 0)), 'left only': mk(6000, (i, c) => (c ? 0 : r() - 0.5)),
    'barely there': mk(6000, () => (r() - 0.5) * 2e-7), 'way over full scale': mk(6000, () => (r() - 0.5) * 20),
  };
  // how far above the input's own peak each effect may go, at any setting
  const HEADROOM = { compressor: 16, gate: 1, limiter: null, transient: 4.1, reverb: 4.5, reverseReverb: 4.5, delay: 4.5, convolution: 2.82, feedback: 1.2001 };
  for (const [id, def] of Object.entries(FX)) {
    let bad = 0, n = 0;
    for (const [name, buf] of Object.entries(inputs)) for (let k = 0; k < 8; k++) {
      const p = {}, mod = {};
      for (const q of def.params) {
        if (q.type === 'choice') p[q.id] = q.options[Math.floor(r() * q.options.length)];
        else if (q.type === 'toggle') p[q.id] = r() < 0.5;
        else {
          const u = r();
          p[q.id] = u < 0.25 ? q.min : u > 0.75 ? q.max : q.min + (q.max - q.min) * r();
          if (q.mod && r() < 0.5) { const m = new Float32Array(buf.L.length); for (let i = 0; i < m.length; i++) m[i] = q.min + (q.max - q.min) * r(); mod[q.id] = m; }
        }
      }
      let o = null;
      try { o = def.process(copyBuf(buf), p, mkCtx(k, mod, k % 3 === 0 ? inputs['full-scale square'] : k % 3 === 1 ? undefined : inputs['three samples'])); } catch (err) { o = null; }
      n++;
      const inPk = Math.max(peak(buf.L), peak(buf.R));
      const limit = id === 'limiter' ? lin(p.ceiling) : inPk * HEADROOM[id] + 1e-9;
      if (!o || !allFinite(o) || !expectedLength(def, p, buf.L.length, o) || Math.max(peak(o.L), peak(o.R)) > limit) { bad++; console.log(`    ${id} / ${name} / ${JSON.stringify(p)}`); }
    }
    ok(bad === 0, `${id}: ${n} hostile input × random setting runs stay finite, the right length and bounded`);
  }
}

// ───────────────────────────────────────────── D. speed
section('speed: 3 s stereo clip, default settings (best of 5)');
{
  const clip = voice(3);
  const time = (id, params, runs = 5) => {
    let best = Infinity;
    for (let k = 0; k < runs; k++) {
      const b = copyBuf(clip), t0 = performance.now();
      FX[id].process(b, { ...defaults(FX[id]), ...(params || {}) }, mkCtx(1, {}, SC));
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const rows = [];
  for (const id of Object.keys(FX)) {
    const ms = time(id);
    rows.push(`${id} ${ms.toFixed(1)}`);
    console.log(`  ${id.padEnd(15)} ${ms.toFixed(1).padStart(7)} ms`);
    ok(ms < 400, `${id}: 3 s clip in ${ms.toFixed(0)} ms (< 400 ms)`);
  }
  const extra = [
    ['transient', { attack: 1, sustain: -1 }, 'transient, active', 400],
    ['reverb', { decay: 10, character: 'cave', size: 1 }, 'reverb, 10 s cave (15.7 s out)', 1500],
    ['reverseReverb', { decay: 6 }, 'reverseReverb, 6 s', 1000],
    ['convolution', { ir: 'sheet-metal', length: 2 }, 'convolution, 2 s sheet-metal', 400],
    ['delay', { timeMs: 1500, feedback: 0.95 }, 'delay, 8 s tail', 400],
    ['feedback', { amount: 0.98, delayMs: 50 }, 'feedback, longest tail', 400],
  ];
  for (const [id, p, label, limit] of extra) {
    const ms = time(id, p, 3);
    console.log(`  ${label.padEnd(34)} ${ms.toFixed(1).padStart(7)} ms`);
    ok(ms < limit, `${label}: ${ms.toFixed(0)} ms (< ${limit} ms)`);
  }
}

// ───────────────────────────────────────────── result
console.log(`\n${checks - failures.length}/${checks} checks passed`);
if (failures.length) {
  console.log('\nFAILED:');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
console.log('fx-space: OK');
