// Small offline DSP toolkit for the weapon-audio build/analysis scripts (tools/audio_*.mjs).
// Decoding/encoding goes through the ffmpeg CLI (raw float32 over pipes); everything else is plain JS.
// Never run with cwd inside assets/raw (untrusted downloads) — pass paths as arguments.
import { spawnSync } from 'node:child_process';

export const FFMPEG = process.env.FFMPEG || 'ffmpeg';

/** Decode any audio file to planar Float32Arrays at `sr` with `ch` channels. */
export function decode(path, { sr = 48000, ch = 2, start = 0, dur = null } = {}) {
  const args = ['-v', 'error'];
  if (start) args.push('-ss', String(start));
  if (dur) args.push('-t', String(dur));
  args.push('-i', path, '-f', 'f32le', '-acodec', 'pcm_f32le', '-ac', String(ch), '-ar', String(sr), 'pipe:1');
  const r = spawnSync(FFMPEG, args, { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg decode failed for ${path}: ${r.stderr}`);
  const buf = r.stdout;
  const inter = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const n = inter.length / ch;
  const out = Array.from({ length: ch }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) out[c][i] = inter[i * ch + c];
  return out;
}

/** Encode planar Float32Arrays with ffmpeg; `codecArgs` e.g. ['-c:a','libmp3lame','-b:a','192k']. */
export function encode(chans, sr, outPath, codecArgs = []) {
  const ch = chans.length, n = chans[0].length;
  const inter = new Float32Array(n * ch);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) inter[i * ch + c] = chans[c][i];
  const args = ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(sr), '-ac', String(ch), '-i', 'pipe:0', ...codecArgs, outPath];
  const r = spawnSync(FFMPEG, args, { input: Buffer.from(inter.buffer), maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg encode failed for ${outPath}: ${r.stderr}`);
}

export const dB = (x) => 20 * Math.log10(Math.max(1e-12, x));
export const fromDb = (d) => Math.pow(10, d / 20);

export function peak(chans) {
  let p = 0;
  for (const c of chans) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > p) p = a; }
  return p;
}

export function rms(chans, i0 = 0, i1 = null) {
  let s = 0, n = 0;
  for (const c of chans) { const e = i1 ?? c.length; for (let i = i0; i < e; i++) { s += c[i] * c[i]; n++; } }
  return Math.sqrt(s / Math.max(1, n));
}

/** RBJ biquad coefficients. type: lowpass|highpass|bandpass|lowshelf|highshelf|peaking */
export function biquad(type, sr, f, q = 0.7071, gainDb = 0) {
  const w = 2 * Math.PI * f / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
  const A = Math.pow(10, gainDb / 40);
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lowpass': b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'highpass': b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'bandpass': b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
    case 'peaking': b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; break;
    case 'lowshelf': {
      const s2 = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) - (A - 1) * cs + s2); b1 = 2 * A * ((A - 1) - (A + 1) * cs); b2 = A * ((A + 1) - (A - 1) * cs - s2);
      a0 = (A + 1) + (A - 1) * cs + s2; a1 = -2 * ((A - 1) + (A + 1) * cs); a2 = (A + 1) + (A - 1) * cs - s2; break;
    }
    case 'highshelf': {
      const s2 = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) + (A - 1) * cs + s2); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - s2);
      a0 = (A + 1) - (A - 1) * cs + s2; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - s2; break;
    }
    default: throw new Error('biquad type ' + type);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** Apply a biquad (returns a new array). */
export function filt(x, co) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = co.b0 * x[i] + co.b1 * x1 + co.b2 * x2 - co.a1 * y1 - co.a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/** Chain of filters: list of [type, f, q, gain]. */
export function filtChain(x, sr, list) {
  let y = x;
  for (const [t, f, q = 0.7071, g = 0] of list) y = filt(y, biquad(t, sr, f, q, g));
  return y;
}

/** Index of first sample whose |x| exceeds thrDb (dBFS) on any channel. */
export function onset(chans, thrDb = -40) {
  const t = fromDb(thrDb);
  const n = chans[0].length;
  for (let i = 0; i < n; i++) for (const c of chans) if (Math.abs(c[i]) > t) return i;
  return -1;
}

/** Find transient onsets (fast energy rises) — returns sample indices. */
export function findShots(chans, sr, { thrDb = -20, minGap = 0.4 } = {}) {
  const n = chans[0].length, hop = Math.round(sr * 0.001), t = fromDb(thrDb), out = [];
  let last = -1e9;
  for (let i = 0; i < n; i += hop) {
    let m = 0;
    for (const c of chans) for (let k = i; k < Math.min(n, i + hop); k++) m = Math.max(m, Math.abs(c[k]));
    if (m > t && (i - last) > minGap * sr) { out.push(onset(chans.map((c) => c.subarray(i, i + hop)), thrDb) + i); last = i; }
  }
  return out;
}

/** Integrated loudness (LUFS), max momentary and true-ish peak via ffmpeg ebur128 on a file. */
export function loudness(path) {
  // pad with 1 s of silence so very short files still get a gated measurement
  const r = spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', path, '-af', 'apad=pad_dur=1,ebur128=peak=true:framelog=info', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const s = r.stderr || '';
  const I = /Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+|-inf)/m.exec(s);
  const TP = /True peak:\s*\n\s*Peak:\s*(-?[\d.]+|-inf)/m.exec(s);
  let Mmax = -Infinity;
  for (const m of s.matchAll(/ M:\s*(-?[\d.]+)/g)) Mmax = Math.max(Mmax, parseFloat(m[1]));
  return { I: I ? parseFloat(I[1]) : NaN, TP: TP ? parseFloat(TP[1]) : NaN, Mmax };
}

/** Deterministic PRNG (mulberry32) so builds are reproducible. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function zeros(ch, n) { return Array.from({ length: ch }, () => new Float32Array(n)); }

/** Mix `src` (planar) into `dst` at sample offset with gain (and optional per-channel gains). */
export function mixInto(dst, src, off = 0, gain = 1, chGain = null) {
  for (let c = 0; c < dst.length; c++) {
    const s = src[Math.min(c, src.length - 1)], g = gain * (chGain ? chGain[c] : 1), d = dst[c];
    for (let i = 0; i < s.length; i++) { const j = i + off; if (j >= 0 && j < d.length) d[j] += s[i] * g; }
  }
}

/** Linear-interpolated resample by `rate` (pitch shift like playbackRate). */
export function varispeed(x, rate) {
  const n = Math.floor(x.length / rate), y = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = i * rate, k = Math.floor(p), f = p - k; y[i] = (x[k] ?? 0) * (1 - f) + (x[k + 1] ?? 0) * f; }
  return y;
}

// ---- FFT convolution ----
function fftInPlace(re, im, inv = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (inv ? 1 : -1), wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** Linear convolution of two mono signals (FFT). */
export function convolve(a, b) {
  const outLen = a.length + b.length - 1;
  let n = 1; while (n < outLen) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a); br.set(b);
  fftInPlace(ar, ai); fftInPlace(br, bi);
  for (let i = 0; i < n; i++) { const r = ar[i] * br[i] - ai[i] * bi[i]; ai[i] = ar[i] * bi[i] + ai[i] * br[i]; ar[i] = r; }
  fftInPlace(ar, ai, true);
  return Float32Array.from(ar.subarray(0, outLen));
}

/** Simple lookahead peak limiter (per-sample gain, linked stereo). */
export function limit(chans, sr, { ceiling = 0.89, lookahead = 0.0015, release = 0.06 } = {}) {
  const n = chans[0].length, la = Math.max(1, Math.round(lookahead * sr));
  const need = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (const c of chans) m = Math.max(m, Math.abs(c[i])); need[i] = m > ceiling ? ceiling / m : 1; }
  // min over the lookahead window ahead of each sample, then smooth with instant attack / exp release
  const g = new Float32Array(n);
  const rel = Math.exp(-1 / (release * sr));
  let cur = 1;
  for (let i = 0; i < n; i++) {
    let m = 1; for (let k = i; k < Math.min(n, i + la); k++) if (need[k] < m) m = need[k];
    cur = m < cur ? m : m + (cur - m) * rel;
    g[i] = cur;
  }
  // short ramp into the reduction so the lookahead attack is smooth
  return chans.map((c) => { const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = c[i] * g[i]; return y; });
}

export function fadeOut(chans, sr, dur) {
  const n = chans[0].length, k = Math.min(n, Math.round(dur * sr));
  for (const c of chans) for (let i = 0; i < k; i++) c[n - k + i] *= 0.5 + 0.5 * Math.cos(Math.PI * i / k);
}
export function fadeIn(chans, sr, dur) {
  const k = Math.round(dur * sr);
  for (const c of chans) for (let i = 0; i < Math.min(k, c.length); i++) c[i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / k);
}
export function slice(chans, i0, i1) { return chans.map((c) => c.slice(Math.max(0, i0), Math.min(c.length, i1))); }
export function scale(chans, g) { for (const c of chans) for (let i = 0; i < c.length; i++) c[i] *= g; return chans; }
