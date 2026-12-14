// PLACEHOLDER zombie vocalisations — procedural, rendered ONCE at boot into AudioBuffers with an
// OfflineAudioContext, so the forest is not silent while the Creature Lab has only a few voices.
// Obviously replaceable: any zombie type that resolves to a real Creature Lab voice never uses these,
// and `settings.placeholders = false` turns the whole layer off.
//
// Recipe per sound: glottal-ish pulse (custom PeriodicWave, pitch drift + jitter) + breath noise
// -> gentle saturation -> three drifting formant band-passes (+ a little body) -> fry/rattle
// amplitude modulation -> envelope. Then each variant is RMS-normalised in JS and edge-faded.
// Deterministic (seeded) so every boot sounds the same.
//
// Categories: idle (groans), chase, alert (scream), attack, hurt, death (rattle), getup, step (boss thud).

const VOWELS = {
  uh: [620, 1180, 2550], oh: [520, 880, 2450], aa: [760, 1250, 2600], ae: [680, 1650, 2500],
  oo: [400, 820, 2300], eh: [560, 1700, 2500], mm: [280, 900, 2200],
};

const PLAN = {
  idle: { n: 6 }, chase: { n: 4 }, alert: { n: 3 }, attack: { n: 4 }, hurt: { n: 4 },
  death: { n: 3 }, getup: { n: 3 }, step: { n: 3 },
};

/** -> Promise<{ [category]: AudioBuffer[] }>, mono buffers at `sampleRate`. */
export async function renderPlaceholders(sampleRate = 48000, { seed = 7 } = {}) {
  const OAC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!OAC) return {};
  const rnd = mulberry(seed);
  const items = [];
  for (const [cat, { n }] of Object.entries(PLAN)) for (let v = 0; v < n; v++) items.push({ cat, spec: RECIPES[cat](rnd, v) });
  const GAP = 0.15;
  let t = 0.05;
  for (const it of items) { it.t0 = t; t += it.spec.dur + GAP; }
  const sr = sampleRate;
  const oac = new OAC(1, Math.ceil((t + 0.1) * sr), sr);
  const shared = { noise: noiseBuffer(oac, 2.5, rnd), waves: new Map() };
  for (const it of items) {
    try { (it.spec.kind === 'thud' ? renderThud : renderVoice)(oac, oac.destination, it.t0, it.spec, shared, rnd); }
    catch (e) { console.warn('[voices] placeholder voice failed', it.cat, e?.message || e); }
  }
  const out = await oac.startRendering();
  const data = out.getChannelData(0);
  const res = {};
  for (const it of items) {
    const i0 = Math.floor(it.t0 * sr), len = Math.floor(it.spec.dur * sr);
    const buf = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: sr });
    const d = buf.getChannelData(0);
    d.set(data.subarray(i0, i0 + len));
    finish(d, sr, it.spec.level ?? -20);
    (res[it.cat] ||= []).push(buf);
  }
  return res;
}

// ---------------------------------------------------------------- recipes
const r = (rnd, a, b) => a + rnd() * (b - a);
const pick = (rnd, arr) => arr[Math.floor(rnd() * arr.length)];

const RECIPES = {
  // low, tired, sagging groans; some in two syllables ("uh ... uhn")
  idle(rnd, v) {
    const dur = r(rnd, 1.7, 2.8);
    const f = r(rnd, 78, 104);
    const two = v % 3 === 2;
    const amp = two
      ? [[0, 0], [0.12, 0.8], [0.42, 0.65], [0.52, 0.05], [0.62, 0.05], [0.7, 0.9], [dur - 0.5, 0.55], [dur, 0]]
      : [[0, 0], [0.35, 0.85], [dur * 0.55, 1], [dur - 0.4, 0.5], [dur, 0]];
    return {
      dur, level: -21,
      f0: [[0, f * 1.06], [dur * 0.3, f * r(rnd, 1.02, 1.12)], [dur * 0.7, f * 0.92], [dur, f * r(rnd, 0.72, 0.82)]],
      amp, vowels: [pick(rnd, ['mm', 'oo', 'uh']), pick(rnd, ['uh', 'oh', 'aa'])],
      formantScale: r(rnd, 0.82, 0.92), noise: r(rnd, 0.18, 0.3), drive: r(rnd, 1.5, 3),
      fry: { rate: [r(rnd, 26, 34), r(rnd, 20, 26)], depth: [0.25, r(rnd, 0.45, 0.7)] }, jitter: 0.02, bright: 0.55,
    };
  },
  // hungrier, a bit higher, shorter, breathier
  chase(rnd) {
    const dur = r(rnd, 0.8, 1.25);
    const f = r(rnd, 108, 140);
    return {
      dur, level: -20,
      f0: [[0, f * 0.9], [dur * 0.25, f * 1.1], [dur, f * 0.8]],
      amp: [[0, 0], [0.07, 0.9], [dur * 0.5, 0.8], [dur, 0]], vowels: ['aa', 'uh'],
      formantScale: r(rnd, 0.86, 0.95), noise: r(rnd, 0.35, 0.5), drive: r(rnd, 3, 5),
      fry: { rate: [32, 28], depth: [0.3, 0.45] }, jitter: 0.03, bright: 0.65,
    };
  },
  // the aggro scream: rises then falls, harsh
  alert(rnd) {
    const dur = r(rnd, 1.0, 1.45);
    const f = r(rnd, 150, 185);
    return {
      dur, level: -18,
      f0: [[0, f], [dur * 0.3, f * r(rnd, 1.75, 2.0)], [dur * 0.65, f * 1.6], [dur, f * 1.05]],
      amp: [[0, 0], [0.09, 0.85], [dur * 0.35, 1], [dur * 0.7, 0.75], [dur, 0]], vowels: ['ae', 'aa'],
      formantScale: r(rnd, 0.88, 0.96), noise: 0.55, drive: r(rnd, 6, 9),
      fry: { rate: [44, 36], depth: [0.2, 0.35] }, jitter: 0.04, bright: 0.85,
    };
  },
  attack(rnd) {
    const dur = r(rnd, 0.45, 0.7);
    const f = r(rnd, 140, 175);
    return {
      dur, level: -18,
      f0: [[0, f * 1.15], [0.08, f * 1.3], [dur, f * 0.8]],
      amp: [[0, 0], [0.025, 1], [0.18, 0.8], [dur, 0]], vowels: ['aa', 'uh'],
      formantScale: r(rnd, 0.88, 0.95), noise: 0.6, drive: r(rnd, 7, 10),
      fry: { rate: [40, 34], depth: [0.25, 0.3] }, jitter: 0.04, bright: 0.85,
    };
  },
  hurt(rnd) {
    const dur = r(rnd, 0.26, 0.42);
    const f = r(rnd, 150, 190);
    return {
      dur, level: -19,
      f0: [[0, f * 1.1], [dur, f * 0.72]],
      amp: [[0, 0], [0.018, 1], [0.1, 0.7], [dur, 0]], vowels: [pick(rnd, ['uh', 'aa']), 'uh'],
      formantScale: 0.92, noise: 0.45, drive: r(rnd, 4, 6),
      fry: { rate: [30, 30], depth: [0.15, 0.2] }, jitter: 0.03, bright: 0.75,
    };
  },
  // long falling groan that runs out of air; the fry slows into a rattle
  death(rnd) {
    const dur = r(rnd, 1.6, 2.2);
    const f = r(rnd, 96, 118);
    return {
      dur, level: -19,
      f0: [[0, f * 1.15], [dur * 0.2, f], [dur * 0.8, f * 0.55], [dur, f * 0.42]],
      amp: [[0, 0], [0.05, 1], [dur * 0.3, 0.8], [dur * 0.75, 0.45], [dur, 0]], vowels: ['aa', 'oh'],
      formantScale: r(rnd, 0.84, 0.92), noise: 0.35, drive: r(rnd, 3, 5),
      fry: { rate: [30, 12], depth: [0.3, 0.92] }, jitter: 0.03, bright: 0.6,
    };
  },
  // effort grunts getting back up
  getup(rnd) {
    const dur = r(rnd, 0.6, 0.85);
    const f = r(rnd, 95, 120);
    return {
      dur, level: -21,
      f0: [[0, f], [dur * 0.4, f * 1.2], [dur, f * 0.85]],
      amp: [[0, 0], [0.06, 0.8], [0.25, 0.4], [0.32, 0.9], [dur, 0]], vowels: ['mm', 'uh'],
      formantScale: 0.9, noise: 0.3, drive: 3,
      fry: { rate: [28, 24], depth: [0.3, 0.4] }, jitter: 0.03, bright: 0.55,
    };
  },
  // boss footfall: low sine knock with a pitch drop + dirt
  step(rnd) {
    return { kind: 'thud', dur: 0.55, level: -14, f: r(rnd, 52, 62), drop: r(rnd, 0.55, 0.65), dirt: r(rnd, 0.35, 0.5) };
  },
};

// ---------------------------------------------------------------- synthesis
function renderVoice(oac, out, t0, p, shared, rnd) {
  const end = t0 + p.dur;
  // glottal source: harmonics ~ 1/n^1.25 (bright, buzzy) — one PeriodicWave per brightness
  const key = Math.round(p.bright * 20);
  let wave = shared.waves.get(key);
  if (!wave) {
    const N = 48, re = new Float32Array(N), im = new Float32Array(N);
    for (let k = 1; k < N; k++) im[k] = Math.pow(k, -(1.9 - p.bright)) * (k % 2 ? 1 : 0.85);
    wave = oac.createPeriodicWave(re, im);
    shared.waves.set(key, wave);
  }
  const osc = oac.createOscillator();
  osc.setPeriodicWave(wave);
  autom(osc.frequency, t0, p.f0);
  // slow pitch wander + fast jitter
  for (const [hz, depth] of [[r(rnd, 0.6, 1.4), p.jitter * 1.6], [r(rnd, 5, 7.5), p.jitter * 0.8]]) {
    const lfo = oac.createOscillator(); lfo.frequency.value = hz;
    const g = oac.createGain(); g.gain.value = depth * p.f0[0][1];
    lfo.connect(g).connect(osc.frequency); lfo.start(t0); lfo.stop(end);
  }
  const src = oac.createGain(); src.gain.value = 1;
  osc.connect(src);
  // breath / rasp noise, band-limited
  const nz = oac.createBufferSource(); nz.buffer = shared.noise; nz.loop = true;
  const nbp = oac.createBiquadFilter(); nbp.type = 'bandpass'; nbp.frequency.value = 1800 + 1200 * p.bright; nbp.Q.value = 0.7;
  const ng = oac.createGain(); ng.gain.value = p.noise * 1.4;
  nz.connect(nbp).connect(ng).connect(src);

  // saturation (throat strain)
  const sh = oac.createWaveShaper(); sh.curve = tanhCurve(p.drive); sh.oversample = '2x';
  const pre = oac.createGain(); pre.gain.value = 0.5;
  src.connect(pre).connect(sh);

  // formants drift from vowel A to vowel B
  const fsum = oac.createGain(); fsum.gain.value = 1;
  const va = VOWELS[p.vowels[0]], vb = VOWELS[p.vowels[1]];
  const gains = [1, 0.55, 0.14], qs = [5, 6, 5];
  for (let k = 0; k < 3; k++) {
    const bp = oac.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = qs[k];
    bp.frequency.setValueAtTime(va[k] * p.formantScale, t0);
    bp.frequency.linearRampToValueAtTime(vb[k] * p.formantScale, t0 + p.dur * 0.8);
    const g = oac.createGain(); g.gain.value = gains[k] * 3;
    sh.connect(bp).connect(g).connect(fsum);
  }
  const body = oac.createBiquadFilter(); body.type = 'lowpass'; body.frequency.value = 320;
  const bg = oac.createGain(); bg.gain.value = 0.35;
  sh.connect(body).connect(bg).connect(fsum);

  // vocal fry / death rattle: irregular-ish amplitude pulses
  const am = oac.createGain();
  const fry = oac.createOscillator(); fry.type = 'sawtooth';
  fry.frequency.setValueAtTime(p.fry.rate[0], t0); fry.frequency.linearRampToValueAtTime(p.fry.rate[1], end);
  const fd = oac.createGain();
  fd.gain.setValueAtTime(p.fry.depth[0] * 0.5, t0); fd.gain.linearRampToValueAtTime(p.fry.depth[1] * 0.5, end);
  am.gain.setValueAtTime(1 - p.fry.depth[0] * 0.5, t0); am.gain.linearRampToValueAtTime(1 - p.fry.depth[1] * 0.5, end);
  fry.connect(fd).connect(am.gain);
  fsum.connect(am);

  const env = oac.createGain();
  env.gain.value = 0;
  autom(env.gain, t0, p.amp);
  const hp = oac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 75;
  const lp = oac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3800 + 3000 * p.bright;
  am.connect(env).connect(hp).connect(lp).connect(out);

  osc.start(t0); osc.stop(end);
  nz.start(t0, rnd() * 1.5); nz.stop(end);
  fry.start(t0); fry.stop(end);
}

function renderThud(oac, out, t0, p, shared, rnd) {
  const end = t0 + p.dur;
  const o = oac.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(p.f * 1.7, t0);
  o.frequency.exponentialRampToValueAtTime(p.f * p.drop, t0 + 0.14);
  const g = oac.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(1, t0 + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + p.dur * 0.9);
  o.connect(g).connect(out);
  o.start(t0); o.stop(end);
  // dirt: low-passed noise burst + a faint crunch
  for (const [type, freq, q, lvl, len] of [['lowpass', 380, 0.7, p.dirt, 0.12], ['bandpass', 1900, 1.2, p.dirt * 0.18, 0.05]]) {
    const n = oac.createBufferSource(); n.buffer = shared.noise;
    const f = oac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const ng = oac.createGain();
    ng.gain.setValueAtTime(lvl, t0);
    ng.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    n.connect(f).connect(ng).connect(out);
    n.start(t0, rnd() * 2); n.stop(t0 + len + 0.01);
  }
}

// ---------------------------------------------------------------- helpers
function autom(param, t0, pts) {
  param.setValueAtTime(pts[0][1], t0 + pts[0][0]);
  for (let i = 1; i < pts.length; i++) param.linearRampToValueAtTime(pts[i][1], t0 + pts[i][0]);
}

function tanhCurve(drive) {
  const n = 1024, c = new Float32Array(n), k = Math.max(0.5, drive);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / norm; }
  return c;
}

function noiseBuffer(oac, secs, rnd) {
  const b = oac.createBuffer(1, Math.floor(oac.sampleRate * secs), oac.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  return b;
}

/** RMS-normalise the active part to `levelDb`, cap the peak at -3 dBFS, 5 ms edge fades. */
function finish(d, sr, levelDb) {
  let peak = 0, sum = 0, n = 0;
  for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
  const gate = peak * 0.05;
  for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > gate) { sum += d[i] * d[i]; n++; }
  const rms = n ? Math.sqrt(sum / n) : 0;
  if (!(rms > 1e-6)) return;
  let g = Math.pow(10, levelDb / 20) / rms;
  if (peak * g > 0.708) g = 0.708 / peak;
  const f = Math.floor(sr * 0.005);
  for (let i = 0; i < d.length; i++) {
    const e = Math.min(1, i / f, (d.length - 1 - i) / f);
    d[i] *= g * e;
  }
}

function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
