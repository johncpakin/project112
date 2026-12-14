// Offline build of all weapon sounds -> public/audio/weapons/*.mp3 (+ _preview/*.wav renders).
// Usage: node tools/audio_build_weapons.mjs [p9 arc foley ak smg shotgun sniper fn502 mg]   (default: all; deterministic, seeded RNG)
// The new guns (ak..fn502) use buildGun(): gated near take + body + OUTDOOR tail (no early reflections; see CREDITS.md).
//
// Sources (all CC0, see public/audio/weapons/CREDITS.md):
//   The Free Firearm Sound Library (Prepared SFX Library) — near + mid perspectives per gun
//   zer0_sol "Handgun Reload Sound Effect"                — reload foley + slide "action" layer
//   pauliuw "Gun Reload Lock or Click Sound"              — firing-pin click transient for dry fire
//
// Each shot variant = crack (near recording) + body (synth sub sweep + filtered noise thump)
// + action (slide clack) + forest tail (real mid-distance recording + generated stereo forest IR
// with tree-line slap and far echo). Then: 25 Hz HP -> look-ahead limiter driven until the
// variant hits a fixed K-weighted 400 ms loudness -> peak -1 dBFS -> trim lead -> fade -> MP3.
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, existsSync } from 'node:fs';
import {
  decode, encode, dB, fromDb, peak, rms, filtChain, filt, biquad, onset, findShots, rng, zeros, mixInto,
  varispeed, convolve, limit, fadeOut, fadeIn, slice, scale,
} from './audio_lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SR = 48000;
const OUT = join(ROOT, 'public/audio/weapons');
const PREVIEW = join(OUT, '_preview');
const FFSL = join(ROOT, 'assets/raw/audio/free_firearm_library/extracted/Prepared SFX Library');
const RELOAD = join(ROOT, 'assets/raw/weapons/audio/handgun_reload/_download/reload.wav');
const CLICK = join(ROOT, 'assets/raw/audio/oga_gun_click_pauliuw/gun_reload_lock_or_click_sound.mp3');
const MP3 = ['-c:a', 'libmp3lame', '-b:a', '192k', '-ar', String(SR)];
mkdirSync(PREVIEW, { recursive: true });

const S = (t) => Math.round(t * SR);
const mono = (ch) => { const m = new Float32Array(ch[0].length); for (const c of ch) for (let i = 0; i < m.length; i++) m[i] += c[i] / ch.length; return m; };
const len = (ch) => ch[0].length;
const fx = (ch, list) => ch.map((c) => filtChain(c, SR, list));

// ---------------------------------------------------------------- sources
const cache = new Map();
function src(rel) {
  if (!cache.has(rel)) {
    const p = join(FFSL, rel);
    if (!existsSync(p)) throw new Error('missing source ' + p);
    cache.set(rel, decode(p, { sr: SR, ch: 2 }));
  }
  return cache.get(rel);
}
/** Single shots of a library file: [{ x (stereo, starts 0.5 ms before onset), file, t }]. */
function shotsOf(rel, { thrDb = -14, minGap = 2.0, lenS = 1.8, pick = null } = {}) {
  const x = src(rel);
  let on = findShots(x, SR, { thrDb, minGap });
  if (pick) on = pick.map((i) => on[i]).filter((v) => v != null);
  return on.map((o) => ({ x: slice(x, o - S(0.0005), o + S(lenS)), file: rel, t: o / SR }));
}
/** Balance two mic channels to equal RMS (the mid-distance takes are fwd/back mics). */
function balance(ch) {
  const r = ch.map((c) => Math.sqrt(c.reduce((a, v) => a + v * v, 0) / c.length) + 1e-9);
  const m = Math.sqrt(r[0] * r[1]);
  return ch.map((c, i) => c.map((v) => v * m / r[i]));
}

// ---------------------------------------------------------------- synth layers
/** Sine sweep thump f0 -> f1 (exp glide with tau), exp amplitude decay, saturated for harmonics. */
function sweepThump({ f0, f1, glide, decay, dur, drive = 1.5, attack = 0.0008 }) {
  const n = S(dur), y = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, f = f1 + (f0 - f1) * Math.exp(-t / glide);
    ph += 2 * Math.PI * f / SR;
    const env = Math.min(1, t / attack) * Math.exp(-t / decay);
    y[i] = Math.tanh(drive * Math.sin(ph) * env) / Math.tanh(drive);
  }
  fadeOut([y], SR, Math.min(0.05, dur / 3));
  return y;
}
function noise(n, r) { const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = r() * 2 - 1; return y; }
/** Low-mid noise thump (stereo, partly decorrelated). */
function noiseThump(r, { hp = 70, lp = 380, decay = 0.022, dur = 0.12, corr = 0.7 }) {
  const n = S(dur), common = noise(n, r);
  return [0, 1].map(() => {
    const own = noise(n, r), y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = (corr * common[i] + (1 - corr) * own[i]) * Math.min(1, i / S(0.0005)) * Math.exp(-i / SR / decay);
    return filtChain(y, SR, [['highpass', hp], ['lowpass', lp], ['lowpass', lp]]);
  });
}
/** Time-varying band-pass over noise (whoosh), stereo independent. */
function sweptNoise(r, { fA, fB, q = 1.4, dur, attack = 0.02, decay = 0.4 }) {
  const n = S(dur);
  return [0, 1].map(() => {
    const x = noise(n, r), y = new Float32Array(n);
    let co = null, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      if (i % 64 === 0) { const t = i / SR, f = fB + (fA - fB) * Math.exp(-t / (dur / 3)); co = biquad('bandpass', SR, f, q); }
      const v = co.b0 * x[i] + co.b1 * x1 + co.b2 * x2 - co.a1 * y1 - co.a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
      const t = i / SR;
      y[i] = v * Math.min(1, t / attack) * Math.exp(-t / decay);
    }
    return y;
  });
}
/**
 * Generated outdoor-forest impulse response (stereo): sparse early tree reflections, diffuse tail
 * whose highs die faster than lows, a tree-line slap and a far hill echo (both low-passed).
 */
function forestIR(r, { dur = 1.6, rtLow = 1.3, rtHigh = 0.45, early = 14, slap = [0.15, 0.3], far = [0.55, 0.14], farLp = 1400, lp = 5000, diffuse = 0.22 }) {
  const n = S(dur);
  const out = [0, 1].map((ch) => {
    const y = new Float32Array(n);
    // early reflections 4..70 ms
    for (let k = 0; k < early; k++) {
      const t = 0.004 + Math.pow(r(), 1.3) * 0.066, a = (0.25 + 0.75 * r()) * 0.5 * Math.exp(-t / 0.045);
      y[S(t)] += (r() < 0.5 ? -1 : 1) * a;
    }
    // diffuse tail with build-up
    const nl = noise(n, r), nh = noise(n, r);
    const lo = filtChain(nl, SR, [['lowpass', 1100]]), hi = filtChain(nh, SR, [['highpass', 1100]]);
    for (let i = 0; i < n; i++) {
      const t = i / SR, build = Math.min(1, Math.max(0, (t - 0.01) / 0.05));
      y[i] += diffuse * build * (lo[i] * 1.6 * Math.exp(-6.9 * t / rtLow) + hi[i] * 0.7 * Math.exp(-6.9 * t / rtHigh));
    }
    // slap (tree line) — 10 ms smeared cluster, channel offset for width
    const sl = new Float32Array(n), t0 = slap[0] + (ch ? 0.006 : 0) + r() * 0.004;
    for (let k = 0; k < 10; k++) sl[S(t0 + r() * 0.012)] += (r() < 0.5 ? -1 : 1) * slap[1] * (0.4 + 0.6 * r()) / 2.5;
    // far echo — 40 ms smeared, darker
    const fe = new Float32Array(n), t1 = far[0] + (ch ? 0.011 : 0) + r() * 0.01;
    for (let k = 0; k < 24; k++) { const j = S(t1 + Math.pow(r(), 0.7) * 0.05); if (j < n) fe[j] += (r() < 0.5 ? -1 : 1) * far[1] * (0.3 + 0.7 * r()) / 3; }
    const sl2 = filtChain(sl, SR, [['lowpass', 2600], ['highpass', 120]]);
    const fe2 = filtChain(fe, SR, [['lowpass', farLp], ['lowpass', farLp], ['highpass', 150]]);
    for (let i = 0; i < n; i++) y[i] += sl2[i] + fe2[i];
    return filtChain(y, SR, [['lowpass', lp], ['highpass', 90]]);
  });
  fadeOut(out, SR, 0.25);
  return out;
}
/** Convolve a stereo dry signal (its mono sum) with a stereo IR. */
function reverb(dry, ir) { const m = mono(dry); return ir.map((h) => convolve(m, h)); }

/** Electric zap: exp-falling carrier ring-modulated by a buzzy LFO, through saturation. */
function zapLayer(r, { f0 = 2600, f1 = 140, glide = 0.045, buzz = 95, decay = 0.07, dur = 0.32, detune = 1.5 }) {
  return [0, 1].map((ch) => {
    const n = S(dur), y = new Float32Array(n);
    let ph = 0, pb = r() * 6;
    const k = ch ? detune : 1;
    for (let i = 0; i < n; i++) {
      const t = i / SR, f = (f1 + (f0 - f1) * Math.exp(-t / glide)) * k;
      ph += 2 * Math.PI * f / SR; pb += 2 * Math.PI * buzz * (ch ? 1.03 : 1) / SR;
      const ring = 0.45 + 0.55 * Math.tanh(4 * Math.sin(pb));
      const env = Math.min(1, t / 0.0015) * Math.exp(-t / decay);
      y[i] = Math.tanh(2.2 * Math.sin(ph) * ring * env);
    }
    return filtChain(y, SR, [['highpass', 120]]);
  });
}
/** Sparse electric crackle: random impulses with a decaying rate, high-passed, random pan. */
function crackle(r, { rate = 420, dur = 0.35, decay = 0.09 }) {
  const n = S(dur), out = zeros(2, n);
  for (let i = 0; i < n; i++) {
    const t = i / SR, p = rate * Math.exp(-t / decay) / SR;
    if (r() < p) { const a = (0.3 + 0.7 * r()) * Math.exp(-t / decay), pan = r(); out[0][i] += a * (1 - pan); out[1][i] += a * pan; }
  }
  return out.map((c) => filtChain(c, SR, [['highpass', 2500], ['peaking', 6000, 1.2, 4]]));
}

// ---------------------------------------------------------------- mastering
/** K-weighted RMS over the loudest 400 ms window (≈ momentary max, in LUFS-ish dB). */
function momentaryMax(ch, win = 0.4) {
  const k = ch.map((c) => filtChain(c, SR, [['highshelf', 1681, 0.7071, 4], ['highpass', 38, 0.5]]));
  const w = S(win), hop = S(Math.min(0.05, win / 4));
  let best = -Infinity;
  for (let i = 0; i + w <= len(k) || i === 0; i += hop) {
    let s = 0; for (const c of k) for (let j = i; j < Math.min(len(k), i + w); j++) s += c[j] * c[j];
    best = Math.max(best, -0.691 + 10 * Math.log10(s / w + 1e-20));
    if (i + w >= len(k)) break;
  }
  return best;
}
/**
 * Bring a layered sound to `target` momentary loudness with peaks <= `ceilDb`, by driving it into the
 * look-ahead limiter (binary search on the drive). Returns { y, drive, gr } (gr = dB of peak reduction).
 */
function master(ch, { target, ceilDb = -1, maxGrDb = 12, win = 0.4 }) {
  ch = fx(ch, [['highpass', 25]]);
  const p0 = peak(ch), ceil = fromDb(ceilDb);
  let lo = ceil / p0 / 16, hi = (ceil / p0) * fromDb(maxGrDb), best = null;
  for (let it = 0; it < 18; it++) {
    const g = Math.sqrt(lo * hi);
    const y = limit(ch.map((c) => c.map((v) => v * g)), SR, { ceiling: ceil, lookahead: 0.0012, release: 0.05 });
    const m = momentaryMax(y, win);
    best = { y, drive: g, m, gr: dB(g * p0 / ceil), m150: win === 0.15 ? m : momentaryMax(y, 0.15) };
    if (m < target) lo = g; else hi = g;
  }
  if (best.m < target - 0.6) console.warn(`  ! could only reach ${best.m.toFixed(1)} (target ${target}) at ${best.gr.toFixed(1)} dB GR`);
  return best;
}
function finish(ch, { fade = 0.08, lead = -50 } = {}) {
  const on = Math.max(0, onset(ch, lead) - S(0.0003));
  let y = slice(ch, on, len(ch));
  // drop trailing near-silence
  let end = len(y);
  const thr = fromDb(-66);
  while (end > S(0.05) && Math.abs(y[0][end - 1]) < thr && Math.abs(y[1][end - 1]) < thr) end--;
  y = slice(y, 0, Math.min(len(y), end + S(0.02)));
  fadeOut(y, SR, Math.min(fade, len(y) / SR / 3));
  return y;
}
const built = [];
function write(name, ch, info = '') {
  let bad = 0;
  for (const c of ch) for (let i = 0; i < c.length; i++) if (!Number.isFinite(c[i])) { c[i] = 0; bad++; }
  if (bad) console.warn(`  ! ${name}: ${bad} non-finite samples zeroed`);
  const p = join(OUT, name + '.mp3');
  encode(ch, SR, p, MP3);
  built.push({ name, info, dur: len(ch) / SR });
  console.log(`  ${name}.mp3  ${(len(ch) / SR).toFixed(2)} s  ${info}`);
  return ch;
}

/** Match a round-robin set to its quietest member (so no variant jumps out), then finish + write. */
function writeSet(prefix, items, fade) {
  const lo = Math.min(...items.map((it) => it.m.m));
  return items.map((it, i) => {
    const y = finish(scale(it.m.y, fromDb(lo - it.m.m)), { fade });
    return write(`${prefix}_${i + 1}`, y, `${it.info}  M400 ${lo.toFixed(1)} (was ${it.m.m.toFixed(1)})`);
  });
}

// ---------------------------------------------------------------- action (slide clack) source
const reloadRaw = decode(RELOAD, { sr: SR, ch: 2 });
const slideClack = (() => {
  // the slide slamming home in zer0_sol's reload (≈1.18 s) — a bright 40 ms metal transient
  const o = S(1.17) + onset(slice(reloadRaw, S(1.17), S(1.25)), -12);
  const y = fx(slice(reloadRaw, o - S(0.0005), o + S(0.045)), [['highpass', 1400], ['peaking', 4200, 1, 3]]);
  fadeOut(y, SR, 0.02);
  return scale(y, 1 / peak(y));
})();

// ================================================================= 9 mm ("Arms pistol")
function build9mm() {
  console.log('9mm shots');
  const near = [
    ...shotsOf('Walther PPQ/X_39P.wav', { lenS: 0.35 }),                 // 3 shots
    ...shotsOf('Carl Gustav M45/G_31P.wav', { lenS: 0.35, pick: [0, 2] }), // 9 mm SMG, single shots
  ];
  const mid = [
    ...shotsOf('Walther PPQ/X_31P.wav', { lenS: 1.6 }),
    ...shotsOf('Carl Gustav M45/G_20P.wav', { lenS: 1.6 }),
  ].map((s) => ({ ...s, x: balance(s.x) }));
  console.log('  near:', near.map((s) => `${s.file}@${s.t.toFixed(2)}`).join(', '));
  console.log('  mid :', mid.map((s) => `${s.file}@${s.t.toFixed(2)}`).join(', '));
  const out = [];
  for (let v = 0; v < 5; v++) {
    const r = rng(9000 + v * 31);
    const jit = (a) => fromDb((r() * 2 - 1) * a);
    const N = near[v % near.length];
    const total = S(1.45);
    const mix = zeros(2, total);
    // (a) crack: the near take with a low-mid push and a touch of presence
    let crack = fx(N.x, [['highpass', 60], ['lowshelf', 220, 0.7071, 3], ['peaking', 1400, 0.8, 3], ['peaking', 3400, 0.9, 3]]);
    fadeOut(crack, SR, 0.12);
    scale(crack, 1 / peak(crack));
    crack = crack.map((c) => c.map((v) => Math.tanh(2.5 * v) / Math.tanh(2.5))); // crunch: peaks -> harmonics
    mixInto(mix, crack, 0, 1.0 * jit(1));
    // (b) body: sub sweep ~110 -> 45 Hz over ~90 ms + low-mid noise thump
    const sub = sweepThump({ f0: 112 * jit(0.4), f1: 45, glide: 0.03, decay: 0.042, dur: 0.25, drive: 2.2 });
    mixInto(mix, [sub, sub], 0, 0.2 * jit(1.2));
    mixInto(mix, noiseThump(r, { hp: 90, lp: 650, decay: 0.022, dur: 0.13 }), 0, 2.6 * jit(1.5));
    // (c) action: slide clack ~30 ms after, slightly right (ejection side)
    mixInto(mix, slideClack, S(0.026 + r() * 0.012), 0.1 * jit(2), [0.75, 1.0]);
    // (d) tail: real mid-distance take (from 20 ms) + generated forest IR on the dry shot
    const M = mid[(v + 1) % mid.length];
    const realTail = fx(slice(M.x, S(0.02), S(1.45)), [['highpass', 140], ['lowpass', 4500]]);
    fadeIn(realTail, SR, 0.02);
    scale(realTail, 1 / (peak(realTail) + 1e-9));
    mixInto(mix, realTail, S(0.02), 0.26 * jit(1.5));
    const dry = slice(mix, 0, S(0.09));
    const ir = forestIR(r, { dur: 1.35, rtLow: 1.15, rtHigh: 0.4, slap: [0.13 + r() * 0.06, 0.42], far: [0.48 + r() * 0.16, 0.2], lp: 5200 });
    const wet = reverb(dry, ir);
    mixInto(mix, wet, 0, 0.2 * jit(1.5));
    const m = master(mix, { target: -11, maxGrDb: 12 });
    out.push({ m, info: `src ${N.file}@${N.t.toFixed(2)}  drive GR ${m.gr.toFixed(1)} dB` });
  }
  return writeSet('p9_shot', out, 0.15);
}

// ================================================================= Arc Pistol (sci-fi)
function buildArc() {
  console.log('Arc Pistol shots');
  const heavy = [
    ...shotsOf('1911/A_42P.wav', { lenS: 0.4 }),               // .45 ACP near, 2 shots
    ...shotsOf('Nova/O_21P.wav', { lenS: 0.4 }),               // 12 ga near, 2 shots — weight only, low-passed
  ];
  const boom = shotsOf('Nova/O_17P.wav', { lenS: 0.5 });     // 12 ga mid: huge < 200 Hz content
  const mid = [...shotsOf('1911/A_34P.wav', { lenS: 2.2 }), ...shotsOf('Nova/O_17P.wav', { lenS: 2.2 })].map((s) => ({ ...s, x: balance(s.x) }));
  console.log('  heavy:', heavy.map((s) => `${s.file}@${s.t.toFixed(2)}`).join(', '));
  console.log('  mid  :', mid.map((s) => `${s.file}@${s.t.toFixed(2)}`).join(', '));
  const out = [];
  for (let v = 0; v < 5; v++) {
    const r = rng(7700 + v * 57);
    const jit = (a) => fromDb((r() * 2 - 1) * a);
    const total = S(2.3);
    const mix = zeros(2, total);
    // real heavy shot, de-cracked (low-passed) so it reads as weight, not as a firearm
    const H = heavy[v % heavy.length];
    const body = fx(H.x, [['highpass', 40], ['lowpass', 2400], ['lowpass', 3200], ['lowshelf', 120, 0.7071, 6]]);
    fadeOut(body, SR, 0.15);
    scale(body, 1 / peak(body));
    mixInto(mix, body, 0, 0.75 * jit(1));
    const B = boom[v % boom.length];
    const bm = fx(B.x, [['lowpass', 260], ['lowpass', 260], ['highpass', 35]]);
    fadeOut(bm, SR, 0.2);
    mixInto(mix, scale(bm, 1 / peak(bm)), 0, 0.45 * jit(1));
    // deep charged thump 150 -> 36 Hz
    const th = sweepThump({ f0: 155 * jit(0.6), f1: 38, glide: 0.05, decay: 0.09, dur: 0.5, drive: 2.6 });
    mixInto(mix, [th, th], 0, 0.55 * jit(1));
    mixInto(mix, noiseThump(r, { hp: 50, lp: 320, decay: 0.035, dur: 0.2, corr: 0.5 }), 0, 1.5 * jit(1.5));
    // energy snap: 3 ms bright click + zap chirp + crackle
    const snapN = S(0.004), snap = [noise(snapN, r), noise(snapN, r)].map((c) => {
      for (let i = 0; i < snapN; i++) c[i] *= Math.exp(-i / S(0.0008));
      return filtChain(c, SR, [['highpass', 2500]]);
    });
    mixInto(mix, snap, 0, 0.9 * jit(1));
    const z = zapLayer(r, { f0: 2400 + r() * 700, f1: 120 + r() * 50, glide: 0.04 + r() * 0.015, buzz: 80 + r() * 30, decay: 0.075, detune: 1.33 + r() * 0.2 });
    mixInto(mix, z, 0, 0.55 * jit(1.5));
    mixInto(mix, crackle(r, { rate: 600, dur: 0.4, decay: 0.1 }), S(0.003), 0.7 * jit(2));
    // airy descending whoosh (stereo, independent L/R)
    mixInto(mix, sweptNoise(r, { fA: 3200, fB: 300, q: 1.3, dur: 1.4, attack: 0.025, decay: 0.45 }), S(0.01), 0.55 * jit(1.5));
    // real .45 mid-distance tail (has a natural ~0.66 s hill echo), darkened
    const M = mid[v % mid.length];
    const realTail = fx(slice(M.x, S(0.03), S(2.2)), [['highpass', 120], ['lowpass', 3200]]);
    fadeIn(realTail, SR, 0.03);
    scale(realTail, 1 / (peak(realTail) + 1e-9));
    mixInto(mix, realTail, S(0.03), 0.12 * jit(1.5));
    // big airy forest IR on the dry hit
    const dry = slice(mix, 0, S(0.12));
    const ir = forestIR(r, { dur: 2.2, rtLow: 2.0, rtHigh: 0.8, slap: [0.16 + r() * 0.06, 0.5], far: [0.6 + r() * 0.2, 0.26], lp: 6500, diffuse: 0.26 });
    mixInto(mix, reverb(dry, ir), 0, 0.17 * jit(1.5));
    const m = master(mix, { target: -8.5, maxGrDb: 12 });
    out.push({ m, info: `src ${H.file}@${H.t.toFixed(2)}  drive GR ${m.gr.toFixed(1)} dB` });
  }
  return writeSet('arc_shot', out, 0.3);
}

// ================================================================= foley
function buildFoley() {
  console.log('foley');
  const seg = (a, b, name, { target = -17, hp = 110, shelf = 3 } = {}) => {
    let y = slice(reloadRaw, S(a), S(b));
    y = fx(y, [['highpass', hp], ['highshelf', 4500, 0.7071, shelf], ['peaking', 250, 1, -2]]);
    const m = master(y, { target, ceilDb: -3, maxGrDb: 8, win: 0.15 });
    return write(name, finish(m.y, { fade: 0.03, lead: -38 }), `GR ${m.gr.toFixed(1)} dB  M150 ${m.m.toFixed(1)}`);
  };
  seg(0.085, 0.32, 'reload_mag_out', { target: -17 });
  seg(0.545, 0.95, 'reload_mag_in', { target: -15.5 });
  seg(1.015, 1.5, 'reload_slide', { target: -14.5 });

  // dry fire: real click transient + synth firing-pin ring + a soft trigger-reset tick
  const clickRaw = decode(CLICK, { sr: SR, ch: 2 });
  const co = S(0.012) + onset(slice(clickRaw, S(0.012), S(0.06)), -14);
  let click = fx(slice(clickRaw, co - S(0.0003), co + S(0.03)), [['highpass', 450], ['highpass', 450]]);
  fadeOut(click, SR, 0.012);
  scale(click, 1 / peak(click));
  const pin = (r, f, k = 1) => {
    const n = S(0.05), y = new Float32Array(n);
    for (const [mul, a, tau] of [[1, 1, 0.022], [1.63, 0.6, 0.014], [2.71, 0.45, 0.008], [0.12, 0.8, 0.02]]) {
      const fr = f * mul * (1 + (r() - 0.5) * 0.02);
      for (let i = 0; i < n; i++) y[i] += a * Math.sin(2 * Math.PI * fr * i / SR) * Math.exp(-i / SR / tau) * Math.min(1, i / 8);
    }
    return scale([y, y], k / peak([y]));
  };
  const dryBase = (r, rate) => {
    const mix = zeros(2, S(0.16));
    mixInto(mix, click.map((c) => varispeed(c, rate)), 0, 1);
    mixInto(mix, pin(r, 3100 * rate), S(0.0004), 0.6);
    mixInto(mix, click.map((c) => varispeed(c, rate * 1.25)), S(0.062), 0.22, [0.9, 1]); // trigger reset
    return mix;
  };
  {
    const m = master(dryBase(rng(11), 1), { target: -19, ceilDb: -1.5, maxGrDb: 13, win: 0.15 });
    write('p9_dry', finish(m.y, { fade: 0.02, lead: -45 }), `GR ${m.gr.toFixed(1)} dB  M150 ${m.m.toFixed(1)}`);
  }
  {
    // Arc Pistol: heavier click + a weak dying-energy fizzle ("no charge")
    const r = rng(12);
    const mix = zeros(2, S(0.32));
    mixInto(mix, dryBase(r, 0.86), 0, 1);
    const fz = zapLayer(r, { f0: 900, f1: 180, glide: 0.05, buzz: 60, decay: 0.05, dur: 0.25, detune: 1.2 });
    mixInto(mix, fz, S(0.012), 0.12);
    mixInto(mix, crackle(r, { rate: 180, dur: 0.2, decay: 0.05 }), S(0.01), 0.35);
    const m = master(mix, { target: -19, ceilDb: -3, maxGrDb: 10, win: 0.15 });
    write('arc_dry', finish(m.y, { fade: 0.05, lead: -45 }), `GR ${m.gr.toFixed(1)} dB  M150 ${m.m.toFixed(1)}`);
  }
}

// ================================================================= outdoor tails (rifles, SMG, shotgun, FN 502)
// Owner feedback on the first pass: a baked tail "sounds more like a room than a forest". So the new
// guns use NO early reflections at all: the shot is dry (the near recording is gated after ~50-120 ms
// so the range's own reflections don't come through), then a few separated, low-passed slap-back
// echoes off tree lines 20-200 m away, then a diffuse, darkening "rolling" decay.
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/**
 * Sparse outdoor impulse response (stereo, no direct sound).
 *  echoes: [{ t, db, lp, smear, pan }]   discrete slap-backs (t s, level dB re the direct impulse, low-pass Hz,
 *                                         smear s = width of the reflection cluster, pan -1..1)
 *  roll:   { start, peak, decay, db, lpHi, lpLo, density, wobble }   diffuse rolling decay
 */
function outdoorIR(r, { dur, echoes, roll }) {
  const n = S(dur);
  const out = [new Float32Array(n), new Float32Array(n)];
  for (const e of echoes) {
    for (let c = 0; c < 2; c++) {
      const cl = new Float32Array(n);
      const gPan = c === 0 ? Math.min(1, 1 - e.pan) : Math.min(1, 1 + e.pan);
      const itd = (c === 0 ? Math.max(0, e.pan) : Math.max(0, -e.pan)) * 0.0045; // far ear hears it later
      const k = Math.max(4, Math.round(e.smear / 0.0012));
      for (let i = 0; i < k; i++) {
        const t = e.t + itd + (i / k) * e.smear * (0.7 + 0.3 * r());
        const a = fromDb(e.db) * gPan * Math.exp(-2.2 * i / k) * (0.55 + 0.45 * r()) * (r() < 0.85 ? 1 : -1) * 2.2 / Math.sqrt(k);
        const j = S(t); if (j < n) cl[j] += a;
      }
      const f = filtChain(cl, SR, [['lowpass', e.lp], ['lowpass', e.lp * 1.4], ['highpass', 130]]);
      for (let i = 0; i < n; i++) out[c][i] += f[i];
    }
  }
  if (roll) {
    const R = roll, D = R.density;
    for (let c = 0; c < 2; c++) {
      const y = new Float32Array(n);
      const ph1 = r() * 6.28, ph2 = r() * 6.28;
      for (let i = S(R.start); i < n; i++) {
        const t = i / SR;
        const env = t < R.peak ? (t - R.start) / (R.peak - R.start) : Math.exp(-(t - R.peak) / R.decay);
        if (r() < (D * Math.max(0, env)) / SR) y[i] += (r() * 2 - 1) * (0.4 + 0.6 * Math.sqrt(Math.max(0, env)));
      }
      const hi = filtChain(y, SR, [['lowpass', R.lpHi], ['highpass', 110]]);
      const lo = filtChain(y, SR, [['lowpass', R.lpLo], ['lowpass', R.lpLo], ['highpass', 55]]);
      let pk = 1e-9;
      const z = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const t = i / SR, w = smoothstep(R.start, R.start + R.decay * 1.6, t);
        const wob = 1 + (R.wobble ?? 0.35) * Math.sin(2 * Math.PI * 2.6 * t + ph1) * Math.sin(2 * Math.PI * 0.8 * t + ph2);
        z[i] = (hi[i] * (1 - w) + lo[i] * w * 2.2) * wob;
        pk = Math.max(pk, Math.abs(z[i]));
      }
      const g = fromDb(R.db) / pk;
      for (let i = 0; i < n; i++) out[c][i] += z[i] * g;
    }
  }
  fadeOut(out, SR, Math.min(0.4, dur / 4));
  return out;
}
/** Fade a stereo signal to silence after `at` over `fade` seconds (cosine) — removes the recording's own reflections. */
function gate(ch, at, fade) {
  const a = S(at), f = S(fade);
  for (const c of ch) for (let i = a; i < c.length; i++) c[i] *= i < a + f ? 0.5 + 0.5 * Math.cos(Math.PI * (i - a) / f) : 0;
  return ch;
}
/**
 * Body / sustain shaper (upward compression of the decay): gain (env/peak)^-amount between `from` and `to` s,
 * capped at maxDb, smoothly faded in/out. Gives the short near takes the 50-150 ms "boom" a game shot needs.
 */
function sustain(ch, { amount = 0.45, from = 0.006, to = 0.14, maxDb = 12 } = {}) {
  const n = ch[0].length, env = new Float32Array(n), rel = Math.exp(-1 / (0.008 * SR));
  let e = 0, pk = 1e-9;
  for (let i = 0; i < n; i++) { let a = 0; for (const c of ch) a = Math.max(a, Math.abs(c[i])); e = a > e ? a : a + (e - a) * rel; env[i] = e; pk = Math.max(pk, e); }
  const gMax = fromDb(maxDb), i0 = S(from), i1 = Math.min(n, S(to)), ramp = S(0.004);
  let g = 1;
  const k = Math.exp(-1 / (0.003 * SR));
  for (let i = 0; i < n; i++) {
    let target = 1;
    if (i >= i0 && i < i1) {
      const w = Math.min(1, (i - i0) / ramp) * Math.min(1, (i1 - i) / (ramp * 4));
      target = 1 + (Math.min(gMax, Math.pow(env[i] / pk + 1e-5, -amount)) - 1) * w;
    }
    g = target + (g - target) * k;
    for (const c of ch) c[i] *= g;
  }
  return ch;
}
/** Single shot from a library file at ~time t (snaps to the onset found near it). */
function shotAt(rel, t, lenS = 0.4) {
  const x = src(rel);
  const i0 = S(t) - S(0.03);
  const w = slice(x, i0, i0 + S(0.08));
  const o = onset(w, -14);
  const at = i0 + Math.max(0, o);
  return { x: slice(x, at - S(0.0005), at + S(lenS)), file: rel, t: at / SR };
}

/**
 * Generic gun builder. Each variant: dry = gated near take (EQ'd, saturated) + synth sub sweep + noise
 * thump (+ optional crack layer); tail = dry convolved with an outdoor IR, scaled to `tailDb` re the dry peak.
 * split: write the dry shot and the tail as separate files (full-auto guns: the runtime throttles tails).
 */
function buildGun(G) {
  console.log(`${G.prefix} shots`);
  const out = [];
  for (let v = 0; v < G.variants.length; v++) {
    const r = rng(G.seed + v * 101);
    const jit = (a) => fromDb((r() * 2 - 1) * a);
    const N = G.variants[v];
    const dry = zeros(2, S(G.dryLen ?? 0.5));
    let crack = fx(N.x, G.eq);
    if (G.body) sustain(crack, G.body);
    gate(crack, G.gateAt, G.gateFade);
    scale(crack, 1 / peak(crack));
    const dr = G.drive ?? 2;
    crack = crack.map((c) => c.map((x) => Math.tanh(dr * x) / Math.tanh(dr)));
    if (G.rate && G.rate !== 1) crack = crack.map((c) => varispeed(c, G.rate * (1 + (r() - 0.5) * 0.02)));
    mixInto(dry, crack, 0, 1.0 * jit(0.8));
    if (G.layer) {
      const L = G.layer.shots[v % G.layer.shots.length];
      let y = fx(L.x, G.layer.eq);
      gate(y, G.layer.gateAt ?? G.gateAt, G.layer.gateFade ?? G.gateFade);
      scale(y, 1 / peak(y));
      mixInto(dry, y, 0, G.layer.gain * jit(1));
    }
    if (G.sub) { const sub = sweepThump({ ...G.sub, f0: G.sub.f0 * jit(0.5) }); mixInto(dry, [sub, sub], 0, G.sub.gain * jit(1)); }
    if (G.thump) mixInto(dry, noiseThump(r, G.thump), 0, G.thump.gain * jit(1.2));
    // optional whole-mix saturation (crack + body together): density without leaning on the master limiter's release
    if (G.sat) { const p = peak(dry), k = Math.tanh(G.sat); for (const c of dry) for (let i = 0; i < c.length; i++) c[i] = p * Math.tanh(G.sat * c[i] / p) / k; }
    // optional clean crack on top of the (saturated) body: gain is re the dry peak
    if (G.top) {
      const L = G.top.shots[v % G.top.shots.length];
      const y = gate(fx(L.x, G.top.eq), G.top.gateAt, G.top.gateFade);
      mixInto(dry, y, 0, G.top.gain * jit(1) * peak(dry) / peak(y));
    }
    // outdoor tail
    const E = G.tail;
    const echoes = E.echoes.map((e) => ({ ...e, t: e.t * (0.9 + r() * 0.2), pan: Math.max(-1, Math.min(1, e.pan * (r() < 0.5 ? -1 : 1) + (r() - 0.5) * 0.3)), db: e.db + (r() - 0.5) * 2 }));
    const src = slice(dry, 0, S(G.convLen ?? 0.12));
    const eTail = reverb(src, outdoorIR(r, { dur: E.dur, echoes, roll: null }));
    const rTail = reverb(src, outdoorIR(r, { dur: E.dur, echoes: [], roll: { ...E.roll, db: 0, decay: E.roll.decay * (0.9 + r() * 0.2) } }));
    // levels: echo peaks re the dry peak; rolling decay RMS (0.2-1.5 s) re the dry's first-50-ms RMS
    scale(eTail, fromDb(E.echoDb) * peak(dry) / (peak(eTail) + 1e-9));
    scale(rTail, fromDb(E.rollDb) * rms(dry, 0, S(0.05)) / (rms(rTail, S(0.2), Math.min(len(rTail), S(1.5))) + 1e-9));
    const tail = zeros(2, eTail[0].length);
    mixInto(tail, eTail, 0, 1); mixInto(tail, rTail, 0, 1);
    out.push({ dry, tail, info: `src ${N.file}@${N.t.toFixed(2)}` });
  }
  if (G.split) {
    // master the dry shots to the target, carry the same gain to the tails (no limiting on the tails)
    const shots = out.map((o) => ({ ...o, m: master(o.dry, { target: G.target, maxGrDb: G.maxGr ?? 9, win: 0.15, ceilDb: G.ceil ?? -1.4 }) }));
    const lo = Math.min(...shots.map((s) => s.m.m));
    const files = shots.map((s, i) => {
      const k = fromDb(lo - s.m.m);
      const y = finish(scale(s.m.y, k), { fade: 0.03 });
      return write(`${G.prefix}_shot_${i + 1}`, y, `${s.info}  M150 ${lo.toFixed(1)} (was ${s.m.m.toFixed(1)})  GR ${s.m.gr.toFixed(1)} dB`);
    });
    const tails = [];
    for (let i = 0; i < (G.tailFiles ?? 2); i++) {
      const s = shots[i];
      const t = fx(s.tail, [['highpass', 25]]);
      scale(t, s.m.drive * fromDb(lo - s.m.m));
      fadeOut(t, SR, 0.3);
      tails.push(write(`${G.prefix}_tail_${i + 1}`, t, `outdoor tail (no lead trim: aligned to the shot), peak ${dB(peak(t)).toFixed(1)} dBFS`));
    }
    return { shots: files, tails };
  }
  // semi-auto: one file per variant with the tail baked in
  const items = out.map((o) => {
    const mix = zeros(2, Math.max(o.dry[0].length, o.tail[0].length));
    mixInto(mix, o.dry, 0, 1); mixInto(mix, o.tail, 0, 1);
    return { m: master(mix, { target: G.target, maxGrDb: G.maxGr ?? 9, win: 0.15, ceilDb: G.ceil ?? -1.2 }), info: o.info };
  });
  return { shots: writeSet(`${G.prefix}_shot`, items, 0.3), tails: [] };
}

const FF = (dir, f) => `${dir}/${f}`;
const GUNS = {
  ak: () => buildGun({
    prefix: 'ak', seed: 7400, target: -9.5, split: true, tailFiles: 2, dryLen: 0.45, body: { amount: 0.48, to: 0.12, maxDb: 15 },
    // AK-47 near (7.62x39 body) + an AR-15 near crack layer above 2 kHz (5.45 is snappier than 7.62)
    variants: [shotAt(FF('AK-47', 'C_28P.wav'), 0.611), shotAt(FF('AK-47', 'C_28P.wav'), 3.257), shotAt(FF('AK-47', 'C_29P.wav'), 1.069), shotAt(FF('AK-47', 'C_28P.wav'), 6.021)],
    eq: [['highpass', 70], ['lowshelf', 180, 0.7071, 2], ['peaking', 1800, 0.9, 2.5], ['peaking', 4500, 1, 3]],
    gateAt: 0.065, gateFade: 0.035, drive: 5, maxGr: 12,
    layer: { shots: [shotAt(FF('AR-15', 'D_32P.wav'), 0.704), shotAt(FF('AR-15', 'D_32P.wav'), 5.647)], eq: [['highpass', 2000], ['highpass', 2000], ['peaking', 5000, 1, 2]], gain: 0.35, gateAt: 0.03, gateFade: 0.03 },
    sub: { f0: 105, f1: 45, glide: 0.03, decay: 0.055, dur: 0.3, drive: 2.2, gain: 0.25 },
    thump: { hp: 80, lp: 600, decay: 0.03, dur: 0.15, gain: 2.4 },
    tail: { echoDb: -15, rollDb: -27, dur: 2.2, echoes: [{ t: 0.14, db: -11, lp: 2600, smear: 0.008, pan: -0.5 }, { t: 0.27, db: -15, lp: 1900, smear: 0.014, pan: 0.6 }, { t: 0.52, db: -20, lp: 1300, smear: 0.03, pan: -0.2 }],
      roll: { start: 0.16, peak: 0.45, decay: 0.55, db: -16, lpHi: 1800, lpLo: 700, density: 900 } },
  }),
  smg: () => buildGun({
    prefix: 'smg', seed: 8600, target: -12, split: true, tailFiles: 2, dryLen: 0.3, body: { amount: 0.4, to: 0.07, maxDb: 11 },
    // Carl Gustav M45 (9 mm SMG) near singles + one PPSh single; short, tight body for 14 rounds/s
    variants: [shotAt(FF('Carl Gustav M45', 'G_31P.wav'), 0.31), shotAt(FF('Carl Gustav M45', 'G_31P.wav'), 3.501), shotAt(FF('Carl Gustav M45', 'G_31P.wav'), 6.728), shotAt(FF('PPSh', 'P_30P.wav'), 4.387)],
    eq: [['highpass', 110], ['peaking', 900, 1, -2], ['peaking', 2600, 0.9, 2.5], ['highshelf', 6000, 0.7071, 1.5]],
    gateAt: 0.06, gateFade: 0.04, drive: 4.5, maxGr: 12, convLen: 0.08,
    sub: { f0: 125, f1: 60, glide: 0.018, decay: 0.022, dur: 0.14, drive: 2, gain: 0.12 },
    thump: { hp: 120, lp: 900, decay: 0.018, dur: 0.09, gain: 1.8 },
    tail: { echoDb: -17, rollDb: -30, dur: 1.6, echoes: [{ t: 0.12, db: -12, lp: 2800, smear: 0.006, pan: 0.5 }, { t: 0.23, db: -16, lp: 2000, smear: 0.012, pan: -0.6 }, { t: 0.45, db: -22, lp: 1300, smear: 0.025, pan: 0.1 }],
      roll: { start: 0.15, peak: 0.35, decay: 0.4, db: -18, lpHi: 2000, lpLo: 800, density: 800 } },
  }),
  shotgun: () => buildGun({
    prefix: 'sg', seed: 1200, target: -8, dryLen: 0.6, body: { amount: 0.5, to: 0.16, maxDb: 16 },
    // 12 ga pump guns, near: Winchester Model 12, Mossberg, Benelli Nova; deep sub boom underneath
    variants: [shotAt(FF('Model 12', 'K_22P.wav'), 0.842), shotAt(FF('Mossberg', 'N_30P.wav'), 1.697), shotAt(FF('Nova', 'O_21P.wav'), 0.431), shotAt(FF('Model 12', 'K_22P.wav'), 7.445)],
    eq: [['highpass', 35], ['lowshelf', 130, 0.7071, 5], ['peaking', 900, 0.8, 1.5], ['peaking', 3200, 1, 1.5]],
    gateAt: 0.13, gateFade: 0.1, drive: 5.5, maxGr: 13, convLen: 0.15,
    sub: { f0: 78, f1: 32, glide: 0.04, decay: 0.09, dur: 0.45, drive: 2.4, gain: 0.45 },
    thump: { hp: 40, lp: 320, decay: 0.04, dur: 0.2, gain: 3.0, corr: 0.6 },
    tail: { echoDb: -13, rollDb: -26, dur: 2.6, echoes: [{ t: 0.15, db: -9, lp: 2200, smear: 0.012, pan: -0.4 }, { t: 0.3, db: -13, lp: 1600, smear: 0.02, pan: 0.6 }, { t: 0.62, db: -18, lp: 1000, smear: 0.04, pan: -0.1 }],
      roll: { start: 0.18, peak: 0.5, decay: 0.75, db: -14, lpHi: 1500, lpLo: 550, density: 1000 } },
  }),
  sniper: () => buildGun({
    prefix: 'sn', seed: 3380, target: -7.2, dryLen: 0.8, body: { amount: 0.5, to: 0.18, maxDb: 16 },
    // .30-06 bolt guns, near (Tikka T3, Springfield 1917): huge crack + low blast; Mosin crack layer on top
    variants: [shotAt(FF('Tikka', 'W_29P.wav'), 0.577), shotAt(FF('1917', 'B_24P.wav'), 1.308), shotAt(FF('Tikka', 'W_29P.wav'), 5.665), shotAt(FF('1917', 'B_24P.wav'), 6.731)],
    eq: [['highpass', 32], ['lowshelf', 150, 0.7071, 3], ['peaking', 3000, 0.9, 3], ['highshelf', 7000, 0.7071, 1]],
    gateAt: 0.15, gateFade: 0.12, drive: 6, maxGr: 14, convLen: 0.2,
    layer: { shots: [shotAt(FF('Mosin Nagant', 'M_21P.wav'), 1.034), shotAt(FF('Mosin Nagant', 'M_21P.wav'), 5.02)], eq: [['highpass', 1500], ['highpass', 1500]], gain: 0.4, gateAt: 0.04, gateFade: 0.04 },
    sub: { f0: 88, f1: 30, glide: 0.045, decay: 0.11, dur: 0.55, drive: 2.6, gain: 0.45 },
    thump: { hp: 40, lp: 350, decay: 0.05, dur: 0.25, gain: 3.0, corr: 0.6 },
    tail: { echoDb: -11, rollDb: -24, dur: 3.4, echoes: [{ t: 0.17, db: -8, lp: 2300, smear: 0.01, pan: -0.5 }, { t: 0.36, db: -11, lp: 1700, smear: 0.02, pan: 0.55 }, { t: 0.7, db: -15, lp: 1100, smear: 0.04, pan: -0.15 }, { t: 1.15, db: -20, lp: 800, smear: 0.06, pan: 0.3 }],
      roll: { start: 0.2, peak: 0.65, decay: 1.1, db: -12, lpHi: 1400, lpLo: 450, density: 1100 } },
  }),
  fn502: () => buildGun({
    prefix: 'fn', seed: 5020, target: -14, dryLen: 0.25, body: { amount: 0.35, to: 0.06, maxDb: 10 },
    // .22 LR: Ruger Mark III and Single Six near, thin and snappy, small short tail
    variants: [shotAt(FF('Ruger Mark III', 'R_35P.wav'), 0.481), shotAt(FF('Ruger Mark III', 'R_35P.wav'), 4.482), shotAt(FF('Ruger Single Six', 'S_14P.wav'), 0.668), shotAt(FF('Ruger Single Six', 'S_14P.wav'), 5.454)],
    eq: [['highpass', 220], ['peaking', 1200, 1, -2], ['peaking', 3600, 0.9, 3]],
    gateAt: 0.06, gateFade: 0.05, drive: 3.5, maxGr: 11, convLen: 0.06,
    thump: { hp: 200, lp: 1500, decay: 0.008, dur: 0.05, gain: 0.8 },
    tail: { echoDb: -19, rollDb: -33, dur: 1.0, echoes: [{ t: 0.11, db: -16, lp: 3000, smear: 0.005, pan: 0.4 }, { t: 0.22, db: -21, lp: 2200, smear: 0.01, pan: -0.5 }],
      roll: { start: 0.13, peak: 0.28, decay: 0.3, db: -24, lpHi: 2200, lpLo: 900, density: 500 } },
  }),
  mg: () => buildGun({
    prefix: 'mg', seed: 3006, target: -11.6, split: true, tailFiles: 2, dryLen: 0.24, body: { amount: 0.75, to: 0.058, maxDb: 18 },
    // Mounted belt-fed .30-cal (no machine gun in the library): Mosin-Nagant near (7.62x54R, the PK/SG-43 belt-gun round),
    // pitched down x0.9, + the < 420 Hz muzzle blast of the .30-06 bolt guns (Tikka T3, Springfield 1917) as a low layer.
    // + a clean SKS near crack above 1.8 kHz on top. 850 rpm = 70.6 ms between shots: everything is gated/decayed so a
    // shot is mostly gone inside ~70 ms (-14 dB at 70 ms, 99 % of its energy before that). Density comes from `sat`
    // (whole-mix saturation), not from the master limiter (GR ~1 dB), so the limiter's release doesn't lift the decay
    // and the tails don't inherit ~12 dB of drive like ak/smg: that is why echoDb/rollDb are higher here.
    variants: [shotAt(FF('Mosin Nagant', 'M_21P.wav'), 1.034), shotAt(FF('Mosin Nagant', 'M_21P.wav'), 5.02), shotAt(FF('Mosin Nagant', 'M_21P.wav'), 9.156), shotAt(FF('Mosin Nagant', 'M_21P.wav'), 14.137)],
    eq: [['highpass', 70], ['lowshelf', 200, 0.7071, 2], ['peaking', 2400, 0.8, 4], ['highshelf', 5500, 0.7071, 3]],
    gateAt: 0.045, gateFade: 0.03, drive: 6, sat: 3.5, maxGr: 6, convLen: 0.08, rate: 0.9,
    layer: { shots: [shotAt(FF('Tikka', 'W_29P.wav'), 0.577), shotAt(FF('1917', 'B_24P.wav'), 1.308), shotAt(FF('Tikka', 'W_29P.wav'), 5.665), shotAt(FF('1917', 'B_24P.wav'), 6.731)],
      eq: [['highpass', 45], ['lowpass', 420], ['lowpass', 420]], gain: 0.9, gateAt: 0.05, gateFade: 0.035 },
    top: { shots: [shotAt(FF('SKS', 'U_14P.wav'), 3.577), shotAt(FF('SKS', 'U_14P.wav'), 6.755), shotAt(FF('SKS', 'U_14P.wav'), 10.211), shotAt(FF('SKS', 'U_14P.wav'), 13.291)],
      eq: [['highpass', 1800], ['highpass', 1800], ['peaking', 4200, 0.9, 2]], gain: 0.65, gateAt: 0.014, gateFade: 0.03 },
    sub: { f0: 98, f1: 50, glide: 0.02, decay: 0.028, dur: 0.14, drive: 2.4, gain: 0.6 },
    thump: { hp: 70, lp: 900, decay: 0.024, dur: 0.1, gain: 3.5 },
    tail: { echoDb: -6, rollDb: -22, dur: 2.6, echoes: [{ t: 0.15, db: -10, lp: 2400, smear: 0.01, pan: -0.5 }, { t: 0.31, db: -14, lp: 1700, smear: 0.018, pan: 0.6 }, { t: 0.6, db: -19, lp: 1100, smear: 0.035, pan: -0.2 }],
      roll: { start: 0.17, peak: 0.5, decay: 0.7, db: -15, lpHi: 1600, lpLo: 600, density: 1000 } },
  }),
};

// ================================================================= foley for the new guns
// CC0 sources: SpringySpringo "Gun reload sounds" (airsoft AR/pistol/pump), zer0_sol "Shotgun Reload Sound
// effects", BMacZero "Gun Reload Sound Effects" (clip clicks), plus zer0_sol's handgun reload used above.
const RAWA = join(ROOT, 'assets/raw/audio');
const FOLEY = {
  ar: join(RAWA, 'oga_gun_reload_springyspringo/_download/assaultriflereload1_0.wav'),
  pistol: join(RAWA, 'oga_gun_reload_springyspringo/_download/gunreload1.wav'),
  pump: join(RAWA, 'oga_gun_reload_springyspringo/_download/shotguncock_0.wav'),
  clip1: join(RAWA, 'oga_gun_reload_bmaczero/_download/clipload1.wav'),
  clip2: join(RAWA, 'oga_gun_reload_bmaczero/_download/clipload2.wav'),
  bullet: join(RAWA, 'oga_gun_reload_bmaczero/_download/singlebullet1.wav'),
  shells: join(RAWA, 'oga_shotgun_reload_zer0sol/extracted/ShotgunSounds/4 Shell Reload.mp3'),
  rack: join(RAWA, 'oga_shotgun_reload_zer0sol/extracted/ShotgunSounds/Rack.mp3'),
  chamber: join(RAWA, 'oga_shotgun_reload_zer0sol/extracted/ShotgunSounds/Shell in Chamber.mp3'),
};
const fcache = new Map();
const fsrc = (k) => { if (!fcache.has(k)) fcache.set(k, decode(FOLEY[k], { sr: SR, ch: 2 })); return fcache.get(k); };
/** Cut [a, b] s of a foley source, optional pitch (rate), EQ, level to a short-window loudness target. */
function foley(name, k, a, b, { rate = 1, hp = 120, lp = 14000, shelf = 2, target = -17, ceil = -3, layers = [] } = {}) {
  let y = slice(k === 'reload' ? reloadRaw : fsrc(k), S(a), S(b));
  if (rate !== 1) y = y.map((c) => varispeed(c, rate));
  for (const L of layers) {
    let z = slice(L.k === 'reload' ? reloadRaw : fsrc(L.k), S(L.a), S(L.b));
    if (L.rate && L.rate !== 1) z = z.map((c) => varispeed(c, L.rate));
    const len = Math.max(y[0].length, z[0].length + S(L.at ?? 0));
    const m = zeros(2, len); mixInto(m, y, 0, 1); mixInto(m, scale(z, (L.gain ?? 0.5) * peak(y) / (peak(z) + 1e-9)), S(L.at ?? 0), 1);
    y = m;
  }
  y = fx(y, [['highpass', hp], ['lowpass', lp], ['highshelf', 4500, 0.7071, shelf], ['peaking', 250, 1, -2]]);
  fadeIn(y, SR, 0.002);
  const m = master(y, { target, ceilDb: ceil, maxGrDb: 8, win: 0.15 });
  return write(name, finish(m.y, { fade: 0.03, lead: -38 }), `GR ${m.gr.toFixed(1)} dB  M150 ${m.m.toFixed(1)}`);
}
const FOLEY_SETS = {
  ak: () => {
    foley('ak_mag_out', 'ar', 0.18, 0.52, { rate: 0.86, target: -18 });
    foley('ak_mag_in', 'ar', 1.0, 1.19, { rate: 0.86, target: -16, layers: [{ k: 'clip1', a: 0.08, b: 0.26, rate: 0.8, gain: 0.45, at: 0.004 }] });
    foley('ak_bolt_back', 'ar', 1.17, 1.27, { rate: 0.82, target: -16.5 });
    foley('ak_bolt_fwd', 'ar', 1.25, 1.56, { rate: 0.82, target: -15 });
  },
  smg: () => {
    foley('smg_mag_out', 'pistol', 0.05, 0.4, { rate: 0.95, target: -18 });
    foley('smg_mag_in', 'ar', 1.0, 1.19, { rate: 1.05, target: -16.5, layers: [{ k: 'clip2', a: 0.05, b: 0.21, gain: 0.4, at: 0.003 }] });
    foley('smg_bolt_back', 'ar', 1.17, 1.27, { rate: 1.0, target: -17 });
    foley('smg_bolt_fwd', 'pistol', 1.26, 1.56, { rate: 0.95, target: -15.5 });
  },
  shotgun: () => {
    // individual shell pushes from zer0_sol's "4 Shell Reload" (one per group)
    foley('sg_shell_1', 'shells', 0.06, 0.62, { target: -17.5, hp: 150 });
    foley('sg_shell_2', 'shells', 1.14, 1.68, { target: -17.5, hp: 150 });
    foley('sg_shell_3', 'shells', 2.2, 2.74, { target: -17.5, hp: 150 });
    foley('sg_bolt_fwd', 'chamber', 1.03, 1.6, { target: -14.5 });  // bolt release slamming a shell home
    foley('sg_bolt_lock', 'rack', 0.6, 0.78, { target: -18, rate: 1.1 }); // bolt catching back on the last shell
  },
  sniper: () => {
    foley('sn_bolt_open', 'pump', 0.03, 0.22, { rate: 0.8, target: -15.5, layers: [{ k: 'clip2', a: 0.06, b: 0.12, rate: 0.7, gain: 0.5, at: 0 }] });
    foley('sn_bolt_close', 'pump', 0.2, 0.46, { rate: 0.8, target: -15, layers: [{ k: 'bullet', a: 0.12, b: 0.3, rate: 0.8, gain: 0.45, at: 0.12 }] });
    foley('sn_mag_out', 'reload', 0.085, 0.32, { rate: 0.9, target: -18 });
    foley('sn_mag_in', 'reload', 0.545, 0.95, { rate: 0.9, target: -16 });
  },
  fn502: () => {
    foley('fn_mag_out', 'reload', 0.085, 0.32, { rate: 1.12, target: -19 });
    foley('fn_mag_in', 'reload', 0.545, 0.95, { rate: 1.12, target: -17 });
    foley('fn_slide_back', 'pistol', 0.68, 0.86, { rate: 1.1, target: -18.5 });
    foley('fn_slide', 'reload', 1.015, 1.5, { rate: 1.12, target: -15.5 });
  },
  mg: () => buildMgExtras(),
};

// ================================================================= mounted MG extras (belt, charging handle, overheat)
/** Lay several foley cuts on a timeline: parts [{ k, a, b, rate, at, gain (re peak 1), lp, pan }], then EQ + level. */
function foleyMix(name, total, parts, { hp = 90, lp = 12000, shelf = 1, low = 0, target = -17, ceil = -3, extra = null } = {}) {
  const mix = zeros(2, S(total));
  for (const P of parts) {
    let y = slice(P.k === 'reload' ? reloadRaw : fsrc(P.k), S(P.a), S(P.b));
    if (P.rate && P.rate !== 1) y = y.map((c) => varispeed(c, P.rate));
    if (P.lp) y = fx(y, [['lowpass', P.lp]]);
    fadeIn(y, SR, 0.002); fadeOut(y, SR, Math.min(0.03, y[0].length / SR / 3));
    const pan = P.pan ?? 0;
    mixInto(mix, y, S(P.at ?? 0), (P.gain ?? 1) / (peak(y) + 1e-9), [Math.min(1, 1 - pan), Math.min(1, 1 + pan)]);
  }
  if (extra) extra(mix);
  const y = fx(mix, [['highpass', hp], ['lowpass', lp], ['lowshelf', 220, 0.7071, low], ['highshelf', 4500, 0.7071, shelf], ['peaking', 300, 1, -2]]);
  const m = master(y, { target, ceilDb: ceil, maxGrDb: 8, win: 0.15 });
  return write(name, finish(m.y, { fade: 0.04, lead: -38 }), `GR ${m.gr.toFixed(1)} dB  M150 ${m.m.toFixed(1)}`);
}
function buildMgExtras() {
  console.log('mg extras');
  // low steel "thunk" under a slam (sub sweep + low noise thump), re the slam's peak of 1
  const thud = (seed, at, gain, f0 = 150) => (mix) => {
    const r = rng(seed), sw = sweepThump({ f0, f1: 62, glide: 0.02, decay: 0.035, dur: 0.16, drive: 1.5 });
    const nt = noiseThump(r, { hp: 60, lp: 320, decay: 0.03, dur: 0.14, corr: 0.9 });
    mixInto(mix, [sw, sw], S(at), gain * 0.7);
    mixInto(mix, nt, S(at), gain * 0.6 / peak(nt));
  };
  // belt laid into the feed tray (link/cartridge ticks, pitched down) then the top cover slammed shut
  foleyMix('mg_belt_in', 0.7, [
    { k: 'shells', a: 0.05, b: 0.30, rate: 0.78, at: 0.0, gain: 0.3, pan: -0.15 },       // shell pushed home = belt dragged over the tray
    { k: 'bullet', a: 0.10, b: 0.22, rate: 0.7, at: 0.07, gain: 0.2, pan: 0.2 },         // link ticks
    { k: 'clip1', a: 0.06, b: 0.16, rate: 0.72, at: 0.15, gain: 0.25, pan: -0.1 },
    { k: 'pump', a: 0.03, b: 0.20, rate: 0.6, at: 0.3, gain: 1.0 },                      // cover slam: pump-action clack, pitched way down
    { k: 'chamber', a: 1.03, b: 1.26, rate: 0.7, at: 0.31, gain: 0.4, lp: 5000, pan: 0.1 }, // + bolt-release slam for the latch rattle
  ], { target: -17, low: 3, extra: thud(881, 0.305, 0.45) });
  // charging handle: heavy pull back to the rear stop, then the release slamming forward
  foleyMix('mg_charge', 0.6, [
    { k: 'ar', a: 1.17, b: 1.27, rate: 0.66, at: 0.0, gain: 0.55, pan: 0.1 },            // handle pulled to the rear stop
    { k: 'rack', a: 0.58, b: 0.70, rate: 0.72, at: 0.02, gain: 0.35, lp: 6000 },         // spring / rail scrape under it
    { k: 'ar', a: 1.25, b: 1.50, rate: 0.66, at: 0.2, gain: 1.0 },                       // release: bolt slams home
    { k: 'pump', a: 0.20, b: 0.36, rate: 0.68, at: 0.205, gain: 0.45, lp: 4500, pan: -0.1 },
  ], { target: -16.5, low: 3, extra: thud(882, 0.21, 0.3, 170) });
  // overheat: steam burst off the barrel jacket (band-passed noise, sputtering, decaying) + hot-metal ticks/pings. All synthesized.
  {
    const r = rng(883), n = S(2.6), mix = zeros(2, n);
    // slow random sputter (smoothed noise ~14 Hz), shared by both channels
    const sput = filtChain(noise(n, r), SR, [['lowpass', 14], ['lowpass', 14]]);
    const sp = peak([sput]) + 1e-9;
    const hiss = [0, 1].map(() => filtChain(noise(n, r), SR, [['highpass', 1900], ['highpass', 1900], ['lowpass', 9500], ['peaking', 5200, 0.8, 4]]));
    for (const c of hiss) for (let i = 0; i < n; i++) {
      const t = i / SR, env = Math.min(1, t / 0.035) * (0.75 * Math.exp(-t / 0.55) + 0.25 * Math.exp(-t / 1.1));
      c[i] *= env * (1 + 0.55 * Math.min(1, 0.3 + t) * sput[i] / sp);
    }
    mixInto(mix, hiss, 0, 1);
    // the first gush: a wider, lower band that sweeps up and dies quickly
    mixInto(mix, sweptNoise(r, { fA: 900, fB: 3400, q: 0.9, dur: 0.9, attack: 0.02, decay: 0.2 }), 0, 1.6);
    // sizzle: sparse bright droplets hitting hot metal
    mixInto(mix, crackle(r, { rate: 260, dur: 2.4, decay: 0.8 }), S(0.02), 0.5);
    // metal ticks as the jacket contracts: short inharmonic pings, getting quieter and further apart
    const ping = (f, tau, k) => {
      const m = S(0.3), y = new Float32Array(m);
      for (const [mul, a, d] of [[1, 1, 1], [1.59, 0.55, 0.6], [2.83, 0.4, 0.35], [4.37, 0.2, 0.2]]) {
        const fr = f * mul * (1 + (r() - 0.5) * 0.02), ph = r() * 6.28;
        for (let i = 0; i < m; i++) y[i] += a * Math.sin(2 * Math.PI * fr * i / SR + ph) * Math.exp(-i / SR / (tau * d)) * Math.min(1, i / 6);
      }
      const tick = noise(S(0.004), r); for (let i = 0; i < tick.length; i++) y[i] += 1.2 * tick[i] * Math.exp(-i / S(0.0006));
      const z = filtChain(y, SR, [['highpass', 900]]);
      return scale([z, z.slice()], k / peak([z]));
    };
    for (const [t, f, tau, k, pan] of [[0.0, 2150, 0.06, 1.0, -0.2], [0.21, 3050, 0.035, 0.5, 0.3], [0.62, 2500, 0.045, 0.6, -0.35], [1.12, 3400, 0.03, 0.4, 0.25], [1.78, 2800, 0.035, 0.22, -0.1]]) {
      mixInto(mix, ping(f * (0.96 + r() * 0.08), tau, k), S(t + r() * 0.03), 1.1, [Math.min(1, 1 - pan), Math.min(1, 1 + pan)]);
    }
    const y = fx(mix, [['highpass', 300]]);
    fadeOut(y, SR, 0.5);
    const m = master(y, { target: -19, ceilDb: -4, maxGrDb: 8, win: 0.15 });
    write('mg_steam', finish(m.y, { fade: 0.3, lead: -45 }), `GR ${m.gr.toFixed(1)} dB  M150 ${m.m.toFixed(1)}`);
  }
}

// ================================================================= previews
/** Offline "5 rapid shots" render of baked files (pre runtime-chain; the browser test renders the real chain). */
function preview(name, shots, interval, tails = []) {
  const total = S(interval * 4 + 3.4), mix = zeros(2, total);
  const order = [0, 2, 1, 3, 4];
  order.forEach((k, i) => mixInto(mix, shots[k % shots.length], S(i * interval), 0.85));
  if (tails.length) mixInto(mix, tails[0], 0, 0.85);
  const pk = peak(mix);
  if (pk > 0.98) scale(mix, 0.98 / pk); // raw sum without the runtime limiter: just scale for the file
  encode(mix, SR, join(PREVIEW, name + '.mp3'), MP3);
  console.log(`  _preview/${name}.mp3  raw-sum peak ${dB(pk).toFixed(1)} dBFS (scaled; the runtime chain render is *_chain.mp3)`);
}

/** Offline sustained-fire render of a split gun (raw sum, no chain): n shots at `interval`, a tail at most every `tailEvery` s. */
function burstPreview(name, shots, interval, tails, { n = 20, tailEvery = 0.28, gain = 0.85 } = {}) {
  const total = S(interval * (n - 1) + 3.2), mix = zeros(2, total), r = rng(77);
  let lastTail = -10, last = -1, k = 0;
  for (let i = 0; i < n; i++) {
    const t = i * interval;
    let v = Math.floor(r() * shots.length); if (v === last) v = (v + 1) % shots.length; last = v;
    mixInto(mix, shots[v].map((c) => varispeed(c, 0.97 + r() * 0.06)), S(t), gain * fromDb(r() * 2 - 1));
    if (tails.length && t - lastTail >= tailEvery) { lastTail = t; mixInto(mix, tails[k++ % tails.length], S(t), gain); }
  }
  const pk = peak(mix);
  if (pk > 0.98) scale(mix, 0.98 / pk);
  encode(mix, SR, join(PREVIEW, name + '.mp3'), MP3);
  console.log(`  _preview/${name}.mp3  ${n} shots @ ${(60 / interval).toFixed(0)} rpm, raw-sum peak ${dB(pk).toFixed(1)} dBFS (scaled; chain render: node tools/audio_chain_sim.mjs)`);
}

// targets: p9 arc foley | ak smg shotgun sniper fn502 mg (default: everything)
const want = process.argv.slice(2);
const on = (k) => !want.length || want.includes(k);
if (on('p9')) preview('p9_5shots_raw', build9mm(), 60 / 400);
if (on('arc')) preview('arc_5shots_raw', buildArc(), 60 / 140);
if (on('foley')) buildFoley();
const RPM = { ak: 600, smg: 860, shotgun: 240, sniper: 52, fn502: 300, mg: 850 };
for (const k of Object.keys(GUNS)) {
  if (!on(k)) continue;
  const g = GUNS[k]();
  FOLEY_SETS[k]?.();
  if (k === 'mg') burstPreview('mg_burst20_raw', g.shots, 60 / RPM[k], g.tails, { n: 20, tailEvery: 0.28 }); // sustained fire, not 5 shots
  else preview(`${k}_5shots_raw`, g.shots, 60 / RPM[k], g.tails);
}
