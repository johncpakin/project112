// wav.js — WAV encode (16/24-bit PCM, 32-bit float) and decode (PCM 8/16/24/32, float 32/64,
// WAVE_FORMAT_EXTENSIBLE), with windowed-sinc resampling to 48 kHz.

const FS = 48000;

function besselI0(x) {
  let s = 1, t = 1;
  const q = (x * x) / 4;
  for (let k = 1; k < 60; k++) {
    t *= q / (k * k);
    s += t;
    if (t < 1e-13 * s) break;
  }
  return s;
}

/**
 * Kaiser-windowed-sinc resampler (band-limited, ~90 dB stopband). Any ratio.
 * @returns Float32Array at `toFs`
 */
export function resample(x, fromFs, toFs = FS) {
  if (!x || !x.length || fromFs === toFs || !(fromFs > 0) || !(toFs > 0)) return x instanceof Float32Array ? x : Float32Array.from(x || []);
  const ratio = fromFs / toFs;                      // input samples per output sample
  const cutoff = Math.min(1, toFs / fromFs) * 0.97; // fraction of the input Nyquist; guard band for the transition
  const ZC = 24;                                    // zero crossings each side
  const half = Math.ceil(ZC / cutoff);              // kernel half-width in input samples
  const RES = 512;                                  // table points per input sample
  const beta = 9;
  const tableLen = half * RES + 2;
  const table = new Float32Array(tableLen);
  const i0b = besselI0(beta);
  for (let i = 0; i < tableLen; i++) {
    const t = i / RES;                              // distance in input samples
    const r = t / half;
    const w = r >= 1 ? 0 : besselI0(beta * Math.sqrt(1 - r * r)) / i0b;
    const a = Math.PI * cutoff * t;
    table[i] = cutoff * (a < 1e-9 ? 1 : Math.sin(a) / a) * w;
  }
  const n = x.length;
  const outLen = Math.max(1, Math.round(n / ratio));
  const out = new Float32Array(outLen);
  for (let o = 0; o < outLen; o++) {
    const c = o * ratio;
    const i0 = Math.floor(c);
    const frac = c - i0;
    let lo = i0 - half + 1, hi = i0 + half;
    if (lo < 0) lo = 0;
    if (hi > n - 1) hi = n - 1;
    let acc = 0;
    for (let i = lo; i <= hi; i++) {
      const d = Math.abs(i - i0 - frac) * RES;
      const k = d | 0;
      if (k + 1 >= tableLen) continue;
      const f = d - k;
      acc += x[i] * (table[k] + (table[k + 1] - table[k]) * f);
    }
    out[o] = acc;
  }
  return out;
}

/**
 * @param L,R   Float32Array channels (R may be omitted / equal to L)
 * @param opts  { bits: 16 | 24 | 32 (32 = IEEE float), mono: false }
 * @returns ArrayBuffer of a complete WAV file
 */
export function encodeWav(L, R, fs = FS, opts = {}) {
  const bits = opts.bits === 24 || opts.bits === 32 ? opts.bits : 16;
  const mono = !!opts.mono;
  if (!R || R.length !== L.length) R = L;
  const n = L.length;
  const ch = mono ? 1 : 2;
  const bytes = bits / 8;
  const isFloat = bits === 32;
  const dataLen = n * ch * bytes;
  const factLen = isFloat ? 12 : 0;
  const pad = dataLen & 1;
  const buf = new ArrayBuffer(44 + factLen + dataLen + pad);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + factLen + dataLen + pad, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, isFloat ? 3 : 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, fs, true);
  v.setUint32(28, fs * ch * bytes, true);
  v.setUint16(32, ch * bytes, true);
  v.setUint16(34, bits, true);
  let o = 36;
  if (isFloat) { str(o, 'fact'); v.setUint32(o + 4, 4, true); v.setUint32(o + 8, n, true); o += 12; }
  str(o, 'data'); v.setUint32(o + 4, dataLen, true); o += 8;
  const put = (x) => {
    if (x !== x) x = 0;
    if (isFloat) { v.setFloat32(o, x, true); o += 4; return; }
    if (x > 1) x = 1; else if (x < -1) x = -1;
    if (bits === 16) {
      v.setInt16(o, Math.round(x * 32767), true); o += 2;
    } else {
      const s = Math.round(x * 8388607);
      v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); o += 3;
    }
  };
  if (mono) for (let i = 0; i < n; i++) put((L[i] + R[i]) * 0.5);
  else for (let i = 0; i < n; i++) { put(L[i]); put(R[i]); }
  return buf;
}

/** Decode a WAV file to stereo Float32 at 48 kHz. Throws Error with a readable message on bad input. */
export function decodeWav(arrayBuffer) {
  const ab = arrayBuffer instanceof ArrayBuffer ? arrayBuffer
    : arrayBuffer && arrayBuffer.buffer ? arrayBuffer.buffer.slice(arrayBuffer.byteOffset, arrayBuffer.byteOffset + arrayBuffer.byteLength)
    : null;
  if (!ab || ab.byteLength < 12) throw new Error('Not a WAV file (too short)');
  const v = new DataView(ab);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file (missing RIFF/WAVE header)');
  let fmt = null, dataOff = -1, dataLen = 0;
  let o = 12;
  while (o + 8 <= v.byteLength) {
    const id = tag(o);
    let len = v.getUint32(o + 4, true);
    const body = o + 8;
    if (body + len > v.byteLength) len = v.byteLength - body; // truncated / streaming files
    if (id === 'fmt ' && len >= 16) {
      fmt = {
        format: v.getUint16(body, true), channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true),
        blockAlign: v.getUint16(body + 12, true), bits: v.getUint16(body + 14, true),
      };
      if (fmt.format === 0xfffe && len >= 26) fmt.format = v.getUint16(body + 24, true); // extensible: sub-format GUID
    } else if (id === 'data') {
      dataOff = body; dataLen = len;
      if (fmt) break;
    }
    o = body + len + (len & 1);
  }
  if (!fmt) throw new Error('WAV has no fmt chunk');
  if (dataOff < 0) throw new Error('WAV has no data chunk');
  const { format, channels, rate, bits } = fmt;
  if (!channels || !rate) throw new Error('WAV has an invalid format header');
  const bytes = bits >> 3;
  if (!((format === 1 && (bytes === 1 || bytes === 2 || bytes === 3 || bytes === 4)) || (format === 3 && (bytes === 4 || bytes === 8)))) {
    throw new Error(`Unsupported WAV encoding (format ${format}, ${bits}-bit)`);
  }
  const frame = fmt.blockAlign >= channels * bytes ? fmt.blockAlign : channels * bytes;
  const n = Math.floor(dataLen / frame);
  let L = new Float32Array(n), R = channels > 1 ? new Float32Array(n) : null;
  const read = (p) => {
    if (format === 3) return bytes === 4 ? v.getFloat32(p, true) : v.getFloat64(p, true);
    if (bytes === 2) return v.getInt16(p, true) / 32768;
    if (bytes === 3) return ((v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16))) / 8388608;
    if (bytes === 4) return v.getInt32(p, true) / 2147483648;
    return (v.getUint8(p) - 128) / 128;
  };
  for (let i = 0; i < n; i++) {
    const p = dataOff + i * frame;
    let l = read(p);
    if (l !== l || l === Infinity || l === -Infinity) l = 0;
    L[i] = l;
    if (R) {
      let r = read(p + bytes);
      if (r !== r || r === Infinity || r === -Infinity) r = 0;
      R[i] = r;
    }
  }
  if (rate !== FS) {
    L = resample(L, rate, FS);
    if (R) R = resample(R, rate, FS);
  }
  if (!R) R = L.slice();
  return { L, R, fs: FS };
}
