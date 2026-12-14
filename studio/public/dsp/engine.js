// engine.js — offline render of a creature doc. Pure JS on whole buffers: the same code runs in the
// worker (live audition) and in Node (tests), so the export is exactly what was heard.
//
//   layers (source → chain → gain/pan/delay) → sum → macro chain → master.chain → master gain
//   → mono fold → trim → fades → normalise → safety limiter
import { FX, fillParams, defaults } from './registry.js';
import { buildMods, envelopeFollower, seededRand } from './modulation.js';
import { macroChain, macrosNeutral } from './macros.js';
import { varyDoc, varyChain } from './variations.js';
import { Limiter, LoudnessMeter, dbToLin, linToDb } from '../vendor/dsp-core.js';

export const FS = 48000;
export const PEAK_COLUMNS = 600;

const PRE_ROLL = Math.round(0.003 * FS);      // kept in front of the first audible sample when trimming
const MAX_DELAY_MS = 2000;
const MAX_SECONDS = 120;                      // hard cap on any intermediate buffer (runaway stretch chains)
const REF_PEAK = 0.7;                         // every source is brought to this peak before its chain, so level-dependent
                                              // effects (drive, compressors, gates) behave the same for a quiet or a hot recording

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

// ───────────────────────────────────────────── buffer helpers
const emptyBuf = (n = 0) => ({ L: new Float32Array(n), R: new Float32Array(n) });

function toBuf(x) {
  if (!x || !(x.L && x.L.length !== undefined)) return emptyBuf(0);
  const L = x.L instanceof Float32Array ? x.L : Float32Array.from(x.L);
  let R = x.R && x.R.length === L.length ? x.R : L;
  if (!(R instanceof Float32Array)) R = Float32Array.from(R);
  return { L, R };
}
const copyBuf = (b) => ({ L: b.L.slice(), R: b.R === b.L ? b.L.slice() : b.R.slice() });

/** Gain that brings a recording to the reference peak (1 for silence; capped at ±40 dB). */
function refGain(b) {
  const p = peakOf(b);
  return p > 1e-4 ? clamp(REF_PEAK / p, 0.01, 100) : 1;
}
function scaleBuf(b, g) {
  if (g !== 1) for (let i = 0; i < b.L.length; i++) { b.L[i] *= g; b.R[i] *= g; }
  return b;
}

function isFiniteBuf(b) {
  const { L, R } = b;
  let acc = 0;
  for (let i = 0; i < L.length; i++) acc += L[i] * 0 + R[i] * 0; // NaN/±Inf poison the sum
  return acc === 0;
}

function peakOf(b) {
  const { L, R } = b;
  let p = 0;
  for (let i = 0; i < L.length; i++) {
    const l = L[i] < 0 ? -L[i] : L[i], r = R[i] < 0 ? -R[i] : R[i];
    if (l > p) p = l;
    if (r > p) p = r;
  }
  return p;
}

/** min/max pairs per column over a timeline of `total` samples (buffer may be shorter). */
export function peakColumns(b, total, cols = PEAK_COLUMNS) {
  const out = new Float32Array(cols * 2);
  const { L, R } = b, n = L.length;
  if (!n || !total) return out;
  for (let c = 0; c < cols; c++) {
    const a = Math.floor((c * total) / cols);
    if (a >= n) break;
    const e = Math.min(n, Math.max(a + 1, Math.floor(((c + 1) * total) / cols)));
    let lo = Infinity, hi = -Infinity;
    for (let i = a; i < e; i++) {
      const l = L[i], r = R[i];
      if (l < lo) lo = l; if (r < lo) lo = r;
      if (l > hi) hi = l; if (r > hi) hi = r;
    }
    out[2 * c] = lo; out[2 * c + 1] = hi;
  }
  return out;
}

function mixDryWet(dry, wet, mix) {
  const nd = dry.L.length, nw = wet.L.length, n = Math.max(nd, nw);
  const L = new Float32Array(n), R = new Float32Array(n), d = 1 - mix;
  for (let i = 0; i < nw; i++) { L[i] = wet.L[i] * mix; R[i] = wet.R[i] * mix; }
  for (let i = 0; i < nd; i++) { L[i] += dry.L[i] * d; R[i] += dry.R[i] * d; }
  return { L, R };
}

function shifted(b, d) {
  const out = emptyBuf(b.L.length + d);
  out.L.set(b.L, d); out.R.set(b.R, d);
  return out;
}

// ───────────────────────────────────────────── chains
/**
 * Run a slot chain. A slot that throws, returns garbage or is of an unknown type is skipped
 * (audio passes through) and reported in env.errors — one bad effect never kills a render.
 */
function runChain(buf, chain, env, scope) {
  if (!Array.isArray(chain)) return buf;
  for (let k = 0; k < chain.length; k++) {
    const slot = chain[k];
    if (!slot || typeof slot !== 'object' || slot.on === false) continue;
    const id = slot.id || `${scope}#${k}`;
    const def = FX[slot.type];
    if (!def || typeof def.process !== 'function') {
      env.errors.push({ slotId: id, message: `Unknown effect "${slot.type}"` });
      continue;
    }
    if (env.dry && def.space) continue;
    const mix = def.changesTime ? 1 : clamp(num(slot.mix, 1), 0, 1);
    if (mix <= 0 || !buf.L.length) continue;
    const keep = copyBuf(buf); // the dry signal, and the fallback if the effect fails
    const leadBefore = env.lead;
    const t0 = now();
    try {
      const p = fillParams(def, slot.params);
      // effects that prepend a pre-roll (reverse reverb) report it, so the engine can keep layers lined up
      if (typeof def.preroll === 'function') {
        const lead = +def.preroll(p);
        if (Number.isFinite(lead) && lead > 0) env.lead += lead;
      }
      const mod = buildMods(def, p, slot.mods, buf, FS, seededRand(env.seed, id, 'mod'));
      const sc = slot.sidechain && env.pinned ? env.pinned[slot.sidechain] : undefined;
      const ctx = { fs: FS, rand: seededRand(env.seed, id, 'fx'), mod, sidechain: sc ? toBuf(sc) : undefined };
      const out = def.process(buf, p, ctx);
      if (!out || !(out.L instanceof Float32Array) || !(out.R instanceof Float32Array) || out.L.length !== out.R.length) {
        throw new Error('effect returned an invalid buffer');
      }
      if (out.L.length > MAX_SECONDS * FS) throw new Error('effect output is too long');
      if (!isFiniteBuf(out)) throw new Error('effect produced NaN/Infinity');
      buf = mix < 1 ? mixDryWet(keep, out, mix) : out.L === out.R ? { L: out.L, R: out.R.slice() } : out;
    } catch (err) {
      env.errors.push({ slotId: id, message: `${slot.type}: ${(err && err.message) || err}` });
      buf = keep;
      env.lead = leadBefore;
    }
    env.timings.push({ slotId: id, type: slot.type, ms: now() - t0 });
  }
  return buf;
}

// ───────────────────────────────────────────── layer sources
/** Repeat `src` to exactly `len` samples with a short crossfade at each seam. */
function loopTo(src, len) {
  const n = src.L.length;
  const out = emptyBuf(len);
  if (!n || !len) return out;
  if (n >= len) {
    out.L.set(src.L.subarray(0, len)); out.R.set(src.R.subarray(0, len));
    const f = Math.min(480, len >> 1);
    for (let i = 0; i < f; i++) { const g = i / f; out.L[len - 1 - i] *= g; out.R[len - 1 - i] *= g; }
    return out;
  }
  const xf = Math.min(480, n >> 2);
  const period = Math.max(1, n - xf);
  for (let i = 0; i < len; i++) {
    const pos = i % period;
    let l = src.L[pos], r = src.R[pos];
    if (pos < xf && i >= period) {
      const g = pos / xf;
      l = l * g + src.L[period + pos] * (1 - g);
      r = r * g + src.R[period + pos] * (1 - g);
    }
    out.L[i] = l; out.R[i] = r;
  }
  return out;
}

/** Shape a pinned sound with the performance: blend between untouched and envelope-multiplied. */
function applyFollow(buf, takeEnv, follow) {
  const n = buf.L.length, ne = takeEnv.length, keep = 1 - follow;
  for (let i = 0; i < n; i++) {
    const g = keep + follow * (i < ne ? takeEnv[i] : 0);
    buf.L[i] *= g; buf.R[i] *= g;
  }
  return buf;
}

function takeEnvelope(take) {
  // fast-ish follower, then a 12 ms smoother so the pinned texture breathes rather than buzzes
  const env = envelopeFollower(take, FS, 6, 90);
  const c = Math.exp(-1 / (FS * 0.012));
  let s = 0;
  for (let i = 0; i < env.length; i++) { s = env[i] + (s - env[i]) * c; env[i] = s; }
  let peak = 0;
  for (let i = 0; i < env.length; i++) if (env[i] > peak) peak = env[i];
  if (peak > 1e-9) for (let i = 0; i < env.length; i++) env[i] /= peak;
  return env;
}

function applyFader(buf, gainDb, pan, delayMs, extraDelay = 0) {
  const g = dbToLin(clamp(num(gainDb, 0), -120, 36));
  // equal-power balance, unity at centre
  const th = ((clamp(num(pan, 0), -1, 1) + 1) * Math.PI) / 4;
  const gl = g * Math.cos(th) * Math.SQRT2, gr = g * Math.sin(th) * Math.SQRT2;
  const d = Math.round((clamp(num(delayMs, 0), 0, MAX_DELAY_MS) / 1000) * FS) + extraDelay;
  const n = buf.L.length;
  const out = emptyBuf(n + d);
  for (let i = 0; i < n; i++) { out.L[i + d] = buf.L[i] * gl; out.R[i + d] = buf.R[i] * gr; }
  return out;
}

// ───────────────────────────────────────────── output stage
function foldMono(buf) {
  const { L, R } = buf;
  for (let i = 0; i < L.length; i++) { const m = (L[i] + R[i]) * 0.5; L[i] = m; R[i] = m; }
}

function trimSilence(buf, trimDb, tailKeep) {
  const { L, R } = buf, n = L.length;
  const peak = peakOf(buf);
  if (peak < 1e-7) return { buf, start: 0 };
  // the threshold is relative to the clip's own peak, so quiet takes are not eaten before normalising
  const thr = peak * dbToLin(clamp(num(trimDb, -55), -120, -6));
  let first = 0;
  while (first < n && Math.abs(L[first]) < thr && Math.abs(R[first]) < thr) first++;
  let last = n - 1;
  while (last > first && Math.abs(L[last]) < thr && Math.abs(R[last]) < thr) last--;
  const start = Math.max(0, first - PRE_ROLL), end = Math.min(n, last + 1 + tailKeep);
  if (start === 0 && end === n) return { buf, start: 0 };
  return { buf: { L: L.slice(start, end), R: R.slice(start, end) }, start };
}

function applyFades(buf, inMs, outMs) {
  const { L, R } = buf, n = L.length;
  const fi = Math.min(n >> 1, Math.round((clamp(num(inMs, 2), 0, 5000) / 1000) * FS));
  const fo = Math.min(n >> 1, Math.round((clamp(num(outMs, 40), 0, 10000) / 1000) * FS));
  for (let i = 0; i < fi; i++) {
    const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / fi);
    L[i] *= g; R[i] *= g;
  }
  for (let i = 0; i < fo; i++) {
    const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / fo);
    L[n - 1 - i] *= g; R[n - 1 - i] *= g;
  }
}

/** Look-ahead true-peak limiter from the mastering core, latency compensated. */
function safetyLimit(buf, ceilingDb) {
  const n = buf.L.length;
  const lim = new Limiter(FS);
  lim.set({ on: true, gain: 0, ceiling: ceilingDb, release: 60 });
  const d = lim.delay;
  const l = new Float32Array(n + d), r = new Float32Array(n + d);
  l.set(buf.L); r.set(buf.R);
  lim.process(l, r, n + d);
  return { L: l.slice(d), R: r.slice(d), gr: lim.maxGr };
}

function measure(buf) {
  const { L, R } = buf, n = L.length;
  let peak = 0, sq = 0;
  for (let i = 0; i < n; i++) {
    const l = L[i], r = R[i];
    const al = l < 0 ? -l : l, ar = r < 0 ? -r : r;
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
    sq += l * l + r * r;
  }
  const meter = new LoudnessMeter(FS, { truePeak: true });
  if (n) meter.process(L, R, n);
  let lufs = meter.integrated;
  if (!Number.isFinite(lufs)) lufs = meter._window(1e9);   // clips shorter than 400 ms: ungated mean
  if (!Number.isFinite(lufs)) lufs = -70;
  return {
    peakDb: linToDb(peak),
    rmsDb: linToDb(n ? Math.sqrt(sq / (2 * n)) : 0),
    lufs,
    truePeakDb: n ? meter.truePeakDb : -200,
    dur: n / FS,
  };
}

function finish(buf, master, env, postGainDb = 0) {
  if (master.mono) foldMono(buf);
  let trimStart = 0;
  const fadeOut = clamp(num(master.fadeOutMs, 40), 0, 10000);
  if (master.trim) {
    const t = trimSilence(buf, master.trimDb, Math.round(((fadeOut + 5) / 1000) * FS));
    buf = t.buf; trimStart = t.start;
  }
  applyFades(buf, master.fadeInMs, fadeOut);
  const target = clamp(num(master.targetDb, -1), -40, 0);
  const normalise = master.normalize !== 'off';
  if (normalise) {
    const peak = peakOf(buf);
    if (peak > 1e-7) {
      const g = dbToLin(target) / peak;
      for (let i = 0; i < buf.L.length; i++) { buf.L[i] *= g; buf.R[i] *= g; }
    }
  }
  // Master gain comes AFTER normalising, otherwise the normaliser would simply undo it. Turning it down gives a quieter
  // file; turning it up pushes into the limiter (denser and louder, capped just under full scale).
  if (normalise && postGainDb) {
    const g = dbToLin(postGainDb);
    for (let i = 0; i < buf.L.length; i++) { buf.L[i] *= g; buf.R[i] *= g; }
  }
  let limiterGr = 0;
  if (buf.L.length) {
    const lim = safetyLimit(buf, normalise ? (postGainDb > 0 ? Math.max(target, -0.1) : target) : -0.1);
    buf = { L: lim.L, R: lim.R }; limiterGr = lim.gr;
  }
  if (!isFiniteBuf(buf)) { // cannot happen with checked slots, but an export must never carry NaN
    for (let i = 0; i < buf.L.length; i++) {
      if (!Number.isFinite(buf.L[i])) buf.L[i] = 0;
      if (!Number.isFinite(buf.R[i])) buf.R[i] = 0;
    }
    env.errors.push({ slotId: null, message: 'output stage produced non-finite samples (zeroed)' });
  }
  return { buf, trimStart, limiterGr };
}

const MASTER_DEFAULTS = {
  chain: [], gainDb: 0, trim: true, trimDb: -55, fadeInMs: 2, fadeOutMs: 40, normalize: 'peak', targetDb: -1, mono: true,
  clean: true, cleanDb: -42,
};

/**
 * Input clean-up: gate the recording's noise floor before any layer sees it. Quiet recordings are boosted to the
 * reference level and then driven through saturation and compression, which lifts mic/room hiss into a constant
 * audible bed; closing the gaps between sounds here removes it at the source. `cleanDb` is dBFS at the reference
 * level (peak about -3 dBFS), so it means the same thing at any recording volume.
 */
function cleanInput(b, master, env) {
  if (master.clean === false || !b.L.length || !FX.gate) return b;
  try {
    // Adaptive: measure the recording's own noise bed (10th percentile of 20 ms window RMS) and gate a safe margin
    // above it, never lower than cleanDb. A quiet recording has a higher bed once boosted, so a fixed value misses it.
    const w = 960, rms = [];
    for (let i = 0; i + w <= b.L.length; i += w) { let e = 0; for (let j = i; j < i + w; j++) e += b.L[j] * b.L[j]; rms.push(Math.sqrt(e / w)); }
    rms.sort((x, y) => x - y);
    const bed = rms.length ? rms[Math.floor(rms.length * 0.1)] : 0;
    const bedDb = bed > 1e-7 ? 20 * Math.log10(bed) : -120;
    const loud = rms.length ? rms[Math.floor(rms.length * 0.9)] : 0;
    const loudDb = loud > 1e-7 ? 20 * Math.log10(loud) : bedDb;
    // halfway (in dB) between the bed and the performance, at most 22 dB above the bed, never above -28
    const auto = Math.min(bedDb + 0.5 * Math.max(0, loudDb - bedDb), bedDb + 22, -28);
    const threshold = clamp(Math.max(num(master.cleanDb, -42), auto), -80, -10);
    const p = { ...defaults('gate'), threshold, attack: 2, hold: 70, release: 140 };
    const out = FX.gate.process(b, p, { fs: FS, rand: () => 0.5, mod: {} });
    return out && out.L && out.L.length === b.L.length ? out : b;
  } catch (err) {
    env.errors.push({ slotId: null, message: `input clean-up failed: ${err && err.message}` });
    return b;
  }
}

/** Which layers sound: an explicit solo override, else soloed layers, else everything not muted. */
export function audibleLayers(doc, soloLayerId = null) {
  const layers = Array.isArray(doc && doc.layers) ? doc.layers.filter((l) => l && typeof l === 'object') : [];
  if (soloLayerId != null) return layers.filter((l) => l.id === soloLayerId);
  return layers.some((l) => l.solo) ? layers.filter((l) => l.solo) : layers.filter((l) => !l.mute);
}

/**
 * Render a creature.
 * @param doc    creature document
 * @param audio  { take: buf, pinned: { [takeId]: buf } }
 * @param opts   { seed=1, variation=0, dry=false, bypass=false, soloLayerId=null, skipMaster=false }
 *               skipMaster leaves out master.chain and master.gainDb (macros, trim, fades, normalise still apply).
 * @returns { L, R, fs, stats, stems, dryPeaks, errors, timings }
 */
export function renderCreature(doc, audio, opts = {}) {
  const t0 = now();
  const seed = opts.seed === undefined || opts.seed === null ? 1 : opts.seed;
  const variation = clamp(num(opts.variation, 0), 0, 1);
  const take = toBuf(audio && audio.take);
  const pinned = (audio && audio.pinned) || {};
  const env = { seed, dry: !!opts.dry, pinned, errors: [], timings: [], lead: 0 };
  if (!doc || typeof doc !== 'object') doc = {};
  if (variation > 0 && !opts.bypass) doc = varyDoc(doc, variation, seed);
  const master = { ...MASTER_DEFAULTS, ...(doc.master && typeof doc.master === 'object' ? doc.master : {}) };

  const stems = {};
  let mix;
  let stemLen = take.L.length;
  let dryOffset = 0;   // samples the layers were held back to line up with a pre-rolling layer

  let inGain = 1;
  if (opts.bypass) {
    mix = copyBuf(take);
  } else {
    let takeEnv = null;
    const rendered = [];
    inGain = refGain(take);
    let cleanTake = null;
    for (const layer of audibleLayers(doc, opts.soloLayerId)) {
      const lid = layer.id || `layer${rendered.length}`;
      let src;
      if (!layer.source || layer.source === 'take') {
        if (!cleanTake) cleanTake = cleanInput(scaleBuf(copyBuf(take), inGain), master, env);
        src = copyBuf(cleanTake);
      } else {
        const pin = pinned[layer.source];
        if (!pin || !pin.L || !pin.L.length) {
          env.errors.push({ slotId: null, layerId: lid, message: `Layer "${layer.name || lid}": pinned recording "${layer.source}" is not loaded` });
          continue;
        }
        const pb = toBuf(pin);
        src = cleanInput(scaleBuf(copyBuf(pb), refGain(pb)), master, env);
        if (layer.loop && take.L.length) src = loopTo(src, take.L.length);
        const follow = clamp(num(layer.follow, 0), 0, 1);
        if (follow > 0) {
          if (!takeEnv) takeEnv = takeEnvelope(take);
          applyFollow(src, takeEnv, follow);
        }
      }
      env.lead = 0;
      const out = runChain(src, layer.chain, env, lid);
      rendered.push({ id: lid, layer, buf: out, lead: Math.round(env.lead * FS) });
    }
    // a layer whose chain prepends a pre-roll starts its sound late; hold the others back to match
    let maxLead = 0;
    for (const r of rendered) if (r.lead > maxLead) maxLead = r.lead;
    stemLen += maxLead;
    for (const r of rendered) {
      r.buf = applyFader(r.buf, r.layer.gainDb, r.layer.pan, r.layer.delayMs, maxLead - r.lead);
      if (r.buf.L.length > stemLen) stemLen = r.buf.L.length;
    }
    mix = emptyBuf(stemLen);
    for (const { id, buf } of rendered) {
      const n = buf.L.length;
      let sq = 0;
      for (let i = 0; i < n; i++) { const l = buf.L[i], r = buf.R[i]; mix.L[i] += l; mix.R[i] += r; sq += l * l + r * r; }
      stems[id] = { peaks: peakColumns(buf, stemLen), peakDb: linToDb(peakOf(buf)), rmsDb: linToDb(n ? Math.sqrt(sq / (2 * n)) : 0) };
    }
    env.lead = 0;
    dryOffset = maxLead;
    if (!macrosNeutral(doc.macros)) {
      let slots = macroChain(doc.macros);
      if (variation > 0) slots = varyChain(slots, variation, seed);
      mix = runChain(mix, slots, env, 'macro');
    }
    if (!opts.skipMaster) {
      mix = runChain(mix, master.chain, env, 'master');
      if (master.normalize === 'off') scaleBuf(mix, dbToLin(clamp(num(master.gainDb, 0), -120, 36)));
    }
    // without output normalisation the result should track the recording's own level again
    if (master.normalize === 'off') scaleBuf(mix, 1 / inGain);
  }

  const fin = finish(mix, master, env, opts.bypass || opts.skipMaster ? 0 : clamp(num(master.gainDb, 0), -120, 36));
  const stats = measure(fin.buf);
  stats.stemDur = stemLen / FS;            // length of the timeline the stem/dry peaks are drawn on
  stats.trimStart = fin.trimStart / FS;    // where the exported clip starts on the pre-trim timeline
  stats.limiterGr = fin.limiterGr;
  stats.inputGainDb = linToDb(inGain);     // gain applied to the take before the layers (reference-level matching)
  stats.renderMs = now() - t0;
  return {
    L: fin.buf.L, R: fin.buf.R, fs: FS, stats, stems,
    dryPeaks: peakColumns(dryOffset ? shifted(take, dryOffset) : take, stemLen),   // raw take, on the stems' timeline
    errors: env.errors, timings: env.timings,
  };
}
