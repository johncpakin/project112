// variations.js — musically sensible jitter, so 20 exports of one growl do not sound identical.
// Pure function of (doc, amount, seed). Never touches toggles, choices or stepped counts; always clamps.
import { FX } from './registry.js';
import { seededRand } from './modulation.js';
import { MACROS } from './macros.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const round = (v) => Math.round(v * 10000) / 10000;
const bi = (rand) => rand() * 2 - 1;

const PITCH_FX = { pitch: 1, varispeed: 1 };            // "how big is this individual": move together
const FORMANT_PARAM = { 'formant.shift': 1, 'vocoder.shift': 1 };
const INTERVAL_PARAM = { 'harmonizer.v1': 1, 'harmonizer.v2': 1, 'harmonizer.v3': 1, 'pitchDelay.semitones': 1 };
const TIME_FACTOR = { 'stretch.factor': 1, 'granular.stretch': 1 };
const DB_ID = /gain|drive|makeup|threshold|output|ceiling/i;
const PROP_UNIT = { Hz: 1, hz: 1, ms: 1, s: 1, cents: 1, ct: 1, '¢': 1 };
const PROP_ID = /freq|rate|time|hz$|speed|decay|length|grain|delay|attack|release|hold|cutoff|center|base|^pitch$|detune|spread$/i;

/** One shared offset per variation, so layered pitch/formant shifts move as one creature. */
function globals(amount, seed) {
  const r = seededRand(seed, 'vary', 'global');
  return { pitch: bi(r) * 1.5 * amount, formant: bi(r) * 1.1 * amount, time: bi(r) * 0.05 * amount };
}

function varyParam(type, pd, v, amount, g, rand) {
  const key = `${type}.${pd.id}`;
  const u = bi(rand); // always exactly one draw per numeric param → stable streams
  const unit = pd.unit || '';
  if (PITCH_FX[type] && pd.id === 'semitones') return v + g.pitch + u * 0.5 * amount;          // ≤ ±2 st
  if (FORMANT_PARAM[key]) return v + g.formant + u * 0.4 * amount;                              // ≤ ±1.5 st
  if (INTERVAL_PARAM[key]) return v === 0 ? 0 : v + u * 0.35 * amount;                         // 0 = voice off
  if (TIME_FACTOR[key]) return v * Math.pow(2, g.time + u * 0.06 * amount);
  if (type === 'vocoder' && pd.id === 'pitch') return v * Math.pow(2, (g.pitch + u * 0.5 * amount) / 12);
  if (unit === 'st') return v + u * 0.75 * amount;
  // stepped counts (voices, stages, bands, …) stay put
  if (isNum(pd.step) && pd.step >= 1 && pd.max - pd.min <= 64) return v;
  if (unit === 'dB' || unit === 'db' || DB_ID.test(pd.id)) return v + u * 2.5 * amount;         // a few dB
  if (PROP_UNIT[unit] || pd.curve === 'log' || PROP_ID.test(pd.id) || (pd.min >= 0 && pd.max > 4)) {
    return v * Math.pow(2, u * 0.25 * amount);                                                  // about ±19 %
  }
  return v + u * 0.05 * amount * (pd.max - pd.min);                                             // 0..1 style amounts
}

function varySlots(slots, amount, seed, g) {
  if (!Array.isArray(slots)) return;
  for (let k = 0; k < slots.length; k++) {
    const slot = slots[k];
    if (!slot || typeof slot !== 'object') continue;
    const def = FX[slot.type];
    if (!def || !Array.isArray(def.params)) continue;
    const rand = seededRand(seed, slot.id || `#${k}:${slot.type}`, 'vary');
    const params = slot.params && typeof slot.params === 'object' ? slot.params : (slot.params = {});
    for (const pd of def.params) {
      if (pd.type === 'choice' || pd.type === 'toggle' || !isNum(pd.min) || !isNum(pd.max)) continue;
      const base = isNum(params[pd.id]) ? params[pd.id] : isNum(pd.def) ? pd.def : pd.min;
      const v = varyParam(slot.type, pd, clamp(base, pd.min, pd.max), amount, g, rand);
      params[pd.id] = round(clamp(v, pd.min, pd.max));
    }
    if (Array.isArray(slot.mods)) {
      for (const m of slot.mods) {
        const u = bi(rand);
        if (m && isNum(m.rate)) m.rate = round(m.rate * Math.pow(2, u * 0.2 * amount));
      }
    }
  }
}

const clone = (x) => JSON.parse(JSON.stringify(x));

/** Deep clone of `doc` with jitter scaled by `amount` (0..1). amount 0 → an exact copy. */
export function varyDoc(doc, amount = 0.5, seed = 1) {
  const out = clone(doc);
  amount = clamp(isNum(amount) ? amount : 0, 0, 1);
  if (amount <= 0) return out;
  const g = globals(amount, seed);
  const layers = Array.isArray(out.layers) ? out.layers : [];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (!layer || typeof layer !== 'object') continue;
    const r = seededRand(seed, layer.id || `layer${i}`, 'vary-layer');
    layer.gainDb = round((isNum(layer.gainDb) ? layer.gainDb : 0) + bi(r) * 2 * amount);
    const d = isNum(layer.delayMs) ? layer.delayMs : 0;
    layer.delayMs = round(Math.max(0, d > 0 ? d + bi(r) * 4 * amount : r() * 3 * amount));
    varySlots(layer.chain, amount, seed, g);
  }
  if (out.master && typeof out.master === 'object') varySlots(out.master.chain, amount, seed, g);
  if (out.macros && typeof out.macros === 'object') {
    // nudge only the macros already in use; a neutral macro must stay bypassed
    const r = seededRand(seed, 'macros', 'vary');
    for (const m of MACROS) {
      const u = bi(r);
      const v = out.macros[m.id];
      if (!isNum(v) || Math.abs(v - m.def) < 0.004) continue;
      const nv = clamp(v + u * 0.07 * amount * (m.max - m.min), m.min, m.max);
      out.macros[m.id] = round(Math.abs(nv - m.def) < 0.004 ? v : nv);
    }
  }
  return out;
}

/** Same jitter for a bare chain (the engine uses it on the generated macro chain). */
export function varyChain(slots, amount, seed = 1) {
  const out = clone(slots || []);
  amount = clamp(isNum(amount) ? amount : 0, 0, 1);
  if (amount > 0) varySlots(out, amount, seed, globals(amount, seed));
  return out;
}
