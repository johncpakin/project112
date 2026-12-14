// Offline (node-only, no browser/server) approximation of the weapons runtime chain for sustained-fire checks.
// Usage: node tools/audio_chain_sim.mjs --shots mg_shot_1,mg_shot_2,... [--tails mg_tail_1,mg_tail_2]
//          [--rpm 850] [--secs 3] [--shotVol 1.5] [--tailVol 0.8] [--tailEvery 0.28] [--rate 0.97,1.03]
//          [--maxShot 4] [--maxTail 3] [--out public/audio/weapons/_preview/x.mp3]
// Models src/weapons/audio.js: voices (gain jitter, per-group caps with 15 ms steal fades, maxVoices) ->
// DynamicsCompressor (port of the Chromium kernel: 6 ms pre-delay, knee curve, adaptive release, auto make-up)
// -> trim -> soft-clip curve -> master. Bus settings are read from src/weapons/config.js. Pan jitter and the
// shaper's 2x oversampling are not modelled. The real-chain render is tools/audio_browser_test.mjs.
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, encode, dB, fromDb, peak, filtChain, rng, zeros, varispeed } from './audio_lib.mjs';
import { SETTINGS } from '../src/weapons/config.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SR = 48000;
const DIR = join(ROOT, 'public/audio/weapons');

/** Port of Chromium's DynamicsCompressorKernel (what Web Audio's DynamicsCompressorNode runs). Returns { y, grDb }. */
export function webAudioCompressor(ch, sr, { threshold, knee, ratio, attack, release }) {
  const lin = (d) => Math.pow(10, d / 20), toDb = (x) => 20 * Math.log10(x);
  const linThr = lin(threshold), kneeThrDb = threshold + knee, kneeThr = lin(kneeThrDb), slope = 1 / ratio;
  const kneeCurve = (x, k) => (x < linThr ? x : linThr + (1 - Math.exp(-k * (x - linThr))) / k);
  const slopeAt = (x, k) => { if (x < linThr) return 1; const x2 = x * 1.001; return (toDb(kneeCurve(x2, k)) - toDb(kneeCurve(x, k))) / (toDb(x2) - toDb(x)); };
  let minK = 0.1, maxK = 10000, k = 5;
  for (let i = 0; i < 15; i++) { if (slopeAt(kneeThr, k) < slope) maxK = k; else minK = k; k = Math.sqrt(minK * maxK); }
  const yKneeDb = toDb(kneeCurve(kneeThr, k));
  const saturate = (x) => (x < kneeThr ? kneeCurve(x, k) : lin(yKneeDb + slope * (toDb(x) - kneeThrDb)));
  const makeup = Math.pow(1 / saturate(1), 0.6);
  const attackFrames = Math.max(0.001, attack) * sr, releaseFrames = sr * release, satReleaseFrames = 0.0025 * sr;
  const y1 = releaseFrames * 0.09, y2 = releaseFrames * 0.16, y3 = releaseFrames * 0.42, y4 = releaseFrames * 0.98;
  const kA = 0.9999999999999998 * y1 + 1.8432219684323923e-16 * y2 - 1.9373931675503145e-16 * y3 + 8.824516011816245e-18 * y4;
  const kB = -1.5788320352845888 * y1 + 2.3305837032074286 * y2 - 0.9141194204840429 * y3 + 0.1623677525612032 * y4;
  const kC = 0.5334142869106424 * y1 - 1.272736789213631 * y2 + 0.9258856042207512 * y3 - 0.18656310191776226 * y4;
  const kD = 0.08783463138207234 * y1 - 0.1694162967925622 * y2 + 0.08588057951595272 * y3 - 0.00429891410546283 * y4;
  const kE = -0.042416883008123074 * y1 + 0.1115693827987602 * y2 - 0.09764676325265872 * y3 + 0.028494263462021576 * y4;
  const n = ch[0].length, pre = Math.round(0.006 * sr);
  const out = ch.map(() => new Float32Array(n)), grDb = new Float32Array(n);
  let det = 1, gain = 1, maxAtk = -1; // det = 1: a context that has been running (no start-up dip)
  for (let i0 = 0; i0 < n; i0 += 32) {
    const scaled = Math.asin(Math.min(1, det)) / (Math.PI / 2);
    const releasing = scaled > gain;
    let diffDb = toDb(gain / scaled), rate;
    if (releasing) {
      maxAtk = -1;
      if (!Number.isFinite(diffDb)) diffDb = -1;
      let x = 0.25 * (Math.min(0, Math.max(-12, diffDb)) + 12);
      const x2 = x * x, relF = kA + kB * x + kC * x2 + kD * x2 * x + kE * x2 * x2;
      rate = lin(5 / relF);
    } else {
      if (!Number.isFinite(diffDb)) diffDb = 1;
      if (maxAtk === -1 || maxAtk < diffDb) maxAtk = diffDb;
      rate = 1 - Math.pow(0.25 / Math.max(0.5, maxAtk), 1 / attackFrames);
    }
    for (let i = i0; i < Math.min(n, i0 + 32); i++) {
      let a = 0; for (const c of ch) a = Math.max(a, Math.abs(c[i]));
      const att = a <= 0.0001 ? 1 : saturate(a) / a;
      const satRate = lin(Math.max(2, -toDb(att)) / satReleaseFrames) - 1;
      det += (att - det) * (att > det ? satRate : 1);
      det = Math.min(1, det);
      if (rate < 1) gain += (scaled - gain) * rate; else gain = Math.min(1, gain * rate);
      const g = Math.sin((Math.PI / 2) * gain);
      grDb[i] = toDb(g);
      for (let c = 0; c < ch.length; c++) out[c][i] = (i >= pre ? ch[c][i - pre] : 0) * g * makeup;
    }
  }
  return { y: out, grDb, makeupDb: toDb(makeup) };
}

/** audio.js softClipCurve behind its 0.5 input gain: linear to 0.6, tanh knee, never above 0.98 (input clamps at +-2). */
export const softClip = (x) => { const a = Math.min(2, Math.abs(x)); return Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.38 * Math.tanh((a - 0.6) / 0.38)); };

/** K-weighted loudness of [i0, i1) (LUFS-ish). */
function kLoud(ch, i0, i1) {
  let s = 0; for (const c of ch) for (let i = i0; i < i1; i++) s += c[i] * c[i];
  return -0.691 + 10 * Math.log10(s / (i1 - i0) + 1e-20);
}

/**
 * Sustained fire through the chain. o: { shots, tails, rpm, secs, shotVol, tailVol, tailEvery, rate: [lo, hi],
 * maxShot, maxTail, seed }. Volumes are the def's shotVolume / tailVolume (S.audio.shot is applied here).
 */
export function renderBurst(o) {
  const A = SETTINGS.audio, bus = { threshold: -10, knee: 8, ratio: 4, attack: 0.002, release: 0.18, trimDb: -3, ...(A.bus || {}) };
  const rt = { maxVoices: 8, gainJitterDb: 1, ...(A.runtime || {}) };
  const r = rng(o.seed ?? 4242), S = (t) => Math.round(t * SR);
  const load = (n) => decode(join(DIR, n + '.mp3'), { sr: SR, ch: 2 });
  const shots = o.shots.map(load), tails = (o.tails || []).map(load);
  const iv = 60 / o.rpm, nShots = Math.floor(o.secs / iv + 1e-9);
  const total = S(o.secs + 3), mix = zeros(2, total);
  const voices = []; // { buf, at, vol, end, group, stop }
  const start = (buf, t, vol, rate, group, cap) => {
    const b = rate === 1 ? buf : buf.map((c) => varispeed(c, rate));
    const live = () => voices.filter((v) => v.stop == null && v.end > t).sort((a, b2) => a.at - b2.at);
    let g = live().filter((v) => v.group === group);
    while (cap && g.length >= cap) { g.shift().stop = t; }
    let all = live();
    while (all.length >= rt.maxVoices) { all.shift().stop = t; }
    voices.push({ buf: b, at: t, vol: vol * fromDb((r() * 2 - 1) * rt.gainJitterDb), end: t + b[0].length / SR, group, stop: null });
  };
  let lastTail = -10, k = 0, last = -1, tailsPlayed = 0;
  for (let i = 0; i < nShots; i++) {
    const t = i * iv;
    let v = Math.floor(r() * shots.length); if (v === last) v = (v + 1 + Math.floor(r() * (shots.length - 1))) % shots.length; last = v;
    start(shots[v], t, A.shot * o.shotVol, o.rate[0] + r() * (o.rate[1] - o.rate[0]), 'shot', o.maxShot);
    if (tails.length && t - lastTail >= o.tailEvery) { lastTail = t; tailsPlayed++; start(tails[k++ % tails.length], t, A.shot * o.tailVol, 0.95 + r() * 0.1, 'tail', o.maxTail); }
  }
  for (const v of voices) {
    const off = S(v.at), stop = v.stop == null ? Infinity : S(v.stop), f = S(0.015);
    for (let c = 0; c < 2; c++) for (let i = 0; i < v.buf[c].length && off + i < total; i++) {
      const j = off + i; if (j >= stop + f) break;
      mix[c][j] += v.buf[c][i] * v.vol * (j > stop ? 1 - (j - stop) / f : 1);
    }
  }
  const comp = webAudioCompressor(mix, SR, bus);
  const trim = fromDb(bus.trimDb), master = A.master ?? 0.8;
  const preClip = comp.y.map((c) => c.map((x) => x * trim));
  const out = preClip.map((c) => c.map((x) => softClip(x) * master));
  // ---- stats
  const end = S(nShots * iv), pre = S(0.006);
  let knee = 0, hard = 0, overs = 0;
  for (const c of preClip) for (let i = 0; i < end; i++) { const a = Math.abs(c[i]); if (a > 0.6) knee++; if (a > 2) hard++; }
  for (const c of out) for (let i = 0; i < total; i++) if (Math.abs(c[i]) > 1) overs++;
  let grMax = 0, grSum = 0; for (let i = 0; i < end; i++) { grMax = Math.min(grMax, comp.grDb[i]); grSum += comp.grDb[i]; }
  // per-shot GR swing after the first 0.5 s (pumping): deepest minus shallowest reduction inside each shot interval
  const swing = [];
  for (let i = Math.ceil(0.5 / iv); i < nShots - 1; i++) { let lo = 0, hi = -99; for (let j = S(i * iv); j < S((i + 1) * iv); j++) { lo = Math.min(lo, comp.grDb[j]); hi = Math.max(hi, comp.grDb[j]); } swing.push(hi - lo); }
  const kw = out.map((c) => filtChain(c, SR, [['highshelf', 1681, 0.7071, 4], ['highpass', 38, 0.5]]));
  const w = S(0.4), m400 = [];
  for (let i = 0; i + w <= end; i += S(0.1)) m400.push(kLoud(kw, i, i + w));
  // articulation: RMS of the 25 ms before each shot re the peak of the 12 ms after it (browser test's "dip")
  const dips = [];
  for (let i = 1; i < nShots; i++) {
    const a = S(i * iv) + pre, p0 = a - S(0.025);
    let q = 0; for (const c of out) for (let j = p0; j < a; j++) q += c[j] * c[j];
    let pk = 0; for (const c of out) for (let j = a; j < a + S(0.012); j++) pk = Math.max(pk, Math.abs(c[j]));
    dips.push(10 * Math.log10(q / (2 * (a - p0)) + 1e-20) - dB(pk));
  }
  const lowOf = (f) => { const lo = out.map((c) => filtChain(c, SR, [['lowpass', f], ['lowpass', f]])); let s = 0; for (const c of lo) for (let i = S(0.5); i < end; i++) s += c[i] * c[i]; return 10 * Math.log10(s / (2 * (end - S(0.5))) + 1e-20); };
  const avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  return {
    out, nShots, tailsPlayed,
    stats: {
      inPeakDb: dB(peak(mix)), preClipPeakDb: dB(peak(preClip)), outPeakDb: dB(peak(out)), oversOut: overs,
      kneePct: 100 * knee / (2 * end), beyondCurve: hard, makeupDb: comp.makeupDb,
      grMaxDb: grMax, grMeanDb: grSum / end, grSwingDb: avg(swing),
      m400First: m400[0], m400Max: Math.max(...m400), m400Last: m400[m400.length - 1],
      dipMeanDb: avg(dips), dipWorstDb: Math.max(...dips), low200Db: lowOf(200), sub90Db: lowOf(90),
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
  const list = (s) => (s ? s.split(',').filter(Boolean) : []);
  const o = {
    shots: list(arg('shots', '')), tails: list(arg('tails', '')), rpm: +arg('rpm', 850), secs: +arg('secs', 3),
    shotVol: +arg('shotVol', 1), tailVol: +arg('tailVol', 1), tailEvery: +arg('tailEvery', 0.28),
    rate: arg('rate', '0.97,1.03').split(',').map(Number), maxShot: +arg('maxShot', 4), maxTail: +arg('maxTail', 3), seed: +arg('seed', 4242),
  };
  if (!o.shots.length) { console.error('need --shots a,b,c'); process.exit(1); }
  const { out, nShots, tailsPlayed, stats: s } = renderBurst(o);
  const f = (x) => x.toFixed(1);
  console.log(`${o.shots[0].replace(/_\d+$/, '')}: ${nShots} shots @ ${o.rpm} rpm (${o.secs} s), ${tailsPlayed} tails (every ${o.tailEvery} s), shotVol ${o.shotVol} tailVol ${o.tailVol} caps ${o.maxShot}/${o.maxTail}`);
  console.log(`  bus in peak ${f(s.inPeakDb)} dBFS -> comp GR max ${f(s.grMaxDb)} mean ${f(s.grMeanDb)} dB (make-up +${f(s.makeupDb)}), per-shot GR swing ${f(s.grSwingDb)} dB`);
  console.log(`  pre-clip peak ${f(s.preClipPeakDb)} dBFS, ${s.kneePct.toFixed(2)} % of samples in the soft-clip knee, ${s.beyondCurve} beyond the curve; out peak ${f(s.outPeakDb)} dBFS, samples > 1.0: ${s.oversOut}`);
  console.log(`  M400 first ${f(s.m400First)}  max ${f(s.m400Max)}  last ${f(s.m400Last)}  (drift ${f(s.m400Last - s.m400First)} LU);  low200 ${f(s.low200Db)}  sub90 ${f(s.sub90Db)} dBFS`);
  console.log(`  dip before the next shot re its peak: mean ${f(s.dipMeanDb)} dB, worst ${f(s.dipWorstDb)} dB`);
  const outP = arg('out', null);
  if (outP) { encode(out, SR, resolve(outP), ['-c:a', 'libmp3lame', '-b:a', '192k', '-ar', String(SR)]); console.log('  -> ' + outP); }
}
