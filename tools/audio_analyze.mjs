// Measure weapon sound files without ears.
// Usage: node tools/audio_analyze.mjs <file...>   (prints one row per file)
//   dur     duration (s)            ch     channels in the file
//   peak    sample peak (dBFS)      TP     ffmpeg ebur128 true peak (dBTP)
//   LUFS    integrated loudness     Mmax   max momentary loudness (400 ms window) — best "how loud is one shot"
//   lead    leading silence before the first sample > -40 dBFS (ms)
//   low200  RMS of the < 200 Hz band over the first 300 ms after onset (dBFS)
//   lowRel  low200 relative to the full-band RMS of the same window (dB) — "how much body"
//   sub90   same for < 90 Hz (dBFS)
//   clip    samples at |x| >= 0.999
import { spawnSync } from 'node:child_process';
import { decode, peak, rms, dB, filtChain, onset, loudness, FFMPEG } from './audio_lib.mjs';

const SR = 48000;
const files = process.argv.slice(2);
const pad = (s, n) => String(s).padStart(n);
console.log(['file'.padEnd(46), pad('dur', 6), pad('ch', 3), pad('peak', 6), pad('TP', 6), pad('LUFS', 6), pad('Mmax', 6), pad('lead', 6), pad('low200', 7), pad('lowRel', 7), pad('sub90', 6), pad('clip', 5)].join(' '));
for (const f of files) {
  const probe = spawnSync(FFMPEG.replace(/ffmpeg$/, 'ffprobe'), ['-v', 'error', '-show_entries', 'stream=channels', '-of', 'csv=p=0', f], { encoding: 'utf8' });
  const ch = parseInt(probe.stdout) || 0;
  const x = decode(f, { sr: SR, ch: 2 });
  const n = x[0].length;
  const on = Math.max(0, onset(x, -40));
  const w1 = Math.min(n, on + Math.round(0.3 * SR));
  const full = rms(x, on, w1);
  const lo = x.map((c) => filtChain(c, SR, [['lowpass', 200], ['lowpass', 200]]));
  const sub = x.map((c) => filtChain(c, SR, [['lowpass', 90], ['lowpass', 90]]));
  const low = rms(lo, on, w1);
  let clip = 0;
  for (const c of x) for (let i = 0; i < n; i++) if (Math.abs(c[i]) >= 0.999) clip++;
  const L = loudness(f);
  const name = f.split('/').slice(-2).join('/');
  console.log([
    name.slice(-46).padEnd(46), pad((n / SR).toFixed(2), 6), pad(ch, 3), pad(dB(peak(x)).toFixed(1), 6), pad(L.TP.toFixed(1), 6),
    pad(L.I.toFixed(1), 6), pad(L.Mmax.toFixed(1), 6), pad((on / SR * 1000).toFixed(1), 6), pad(dB(low).toFixed(1), 7),
    pad((dB(low) - dB(full)).toFixed(1), 7), pad(dB(rms(sub, on, w1)).toFixed(1), 6), pad(clip, 5),
  ].join(' '));
}
