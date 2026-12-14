// macros.js — eight one-knob "character" controls. Each maps to a small chain of ordinary effect
// slots that the engine runs on the layer sum, before master.chain. At neutral values the chain is empty.

export const MACROS = [
  { id: 'size', name: 'Size', lo: 'Small', hi: 'Colossal', min: -1, max: 1, def: 0,
    blurb: 'How big the body sounds: pitch and throat size move together, with sub weight as it grows.' },
  { id: 'humanity', name: 'Humanity', lo: 'Alien', hi: 'Human', min: 0, max: 1, def: 1,
    blurb: 'How much of the person is left: turn down for a throat that could not belong to anyone.' },
  { id: 'aggression', name: 'Aggression', lo: 'Passive', hi: 'Ferocious', min: 0, max: 1, def: 0,
    blurb: 'Drive that bites harder the louder the performance gets, plus squash and presence.' },
  { id: 'demonic', name: 'Demonic', lo: 'Natural', hi: 'Possessed', min: 0, max: 1, def: 0,
    blurb: 'A second voice an octave below, a low metallic shudder and a dark, close room.' },
  { id: 'decay', name: 'Decay', lo: 'Clean', hi: 'Rotting', min: 0, max: 1, def: 0,
    blurb: 'Breaks the voice up: sputter, grit, dulled highs and a dry rasp riding on top.' },
  { id: 'instability', name: 'Instability', lo: 'Stable', hi: 'Mutating', min: 0, max: 1, def: 0,
    blurb: 'Pitch that will not hold still and a mouth shape that keeps wandering.' },
  { id: 'wetness', name: 'Wetness', lo: 'Dry', hi: 'Organic', min: 0, max: 1, def: 0,
    blurb: 'Puts the sound inside flesh: throat and tissue resonance with a short wet slap.' },
  { id: 'multiplicity', name: 'Multiplicity', lo: 'Single voice', hi: 'Legion', min: 0, max: 1, def: 0,
    blurb: 'From one creature to a crowd: doubled, detuned and slightly late copies of the voice.' },
];

export const NEUTRAL_MACROS = Object.fromEntries(MACROS.map((m) => [m.id, m.def]));

const EPS = 0.004;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const xerp = (a, b, t) => a * Math.pow(b / a, t); // exponential interpolation (frequencies, times)
const r2 = (v) => Math.round(v * 100) / 100;

function read(macros, id) {
  const m = MACROS.find((x) => x.id === id);
  const v = macros && typeof macros[id] === 'number' && Number.isFinite(macros[id]) ? macros[id] : m.def;
  return clamp(v, m.min, m.max);
}

/** True when every macro sits at its neutral value (macro stage bypassed). */
export function macrosNeutral(macros) {
  return MACROS.every((m) => Math.abs(read(macros, m.id) - m.def) < EPS);
}

const S = (id, type, params, mix = 1, mods = []) => ({
  id: `macro:${id}`, type, on: true, mix: r2(clamp(mix, 0, 1)), params, sidechain: null, mods,
});

/** macros → slot[] (empty when neutral). Amounts scale smoothly: 0.3 is a tint, 1.0 is the extreme. */
export function macroChain(macros) {
  const out = [];

  // ── SIZE: pitch + formants together; sub and low shelf as it grows, thinner and brighter as it shrinks
  const size = read(macros, 'size');
  if (Math.abs(size) >= EPS) {
    const a = Math.abs(size), e = Math.pow(a, 1.25);
    if (size > 0) {
      out.push(S('size:pitch', 'pitch', { semitones: r2(-8 * e), lock: true }));
      out.push(S('size:formant', 'formant', { shift: r2(-5 * e) }));
      if (a > 0.15) {
        const s = (a - 0.15) / 0.85;
        out.push(S('size:sub', 'subharm', { amount: r2(0.15 + 0.6 * s), octaves: a > 0.75 ? 'both' : '-1', cutoff: r2(lerp(150, 105, s)) }));
      }
      out.push(S('size:eq', 'eq', { lowGain: r2(7 * a), lowFreq: r2(lerp(140, 85, a)), highGain: r2(-3.5 * a), highFreq: 5500 }));
    } else {
      out.push(S('size:pitch', 'pitch', { semitones: r2(7 * e), lock: true }));
      out.push(S('size:formant', 'formant', { shift: r2(4.5 * e) }));
      out.push(S('size:eq', 'eq', { lowGain: r2(-8 * a), lowFreq: 220, highGain: r2(2.5 * a), highFreq: 6000 }));
    }
  }

  // ── HUMANITY (1 = human, 0 = alien): formants off the human map, inharmonic shift, a mouth that is not ours
  const alien = 1 - read(macros, 'humanity');
  if (alien >= EPS) {
    const a = alien, e = a * a;
    out.push(S('humanity:formant', 'formant', { shift: r2(3.2 * a) }));
    out.push(S('humanity:shift', 'freqshift', { hz: r2(-(12 + 130 * e)), feedback: r2(0.25 * a) }, 0.18 + 0.47 * a));
    if (a > 0.45) {
      const s = (a - 0.45) / 0.55;
      out.push(S('humanity:ring', 'ringmod', { freq: r2(xerp(90, 260, s)), shape: 'sine', drift: r2(0.3 * s) }, 0.32 * s));
    }
    out.push(S('humanity:vowel', 'vowel', { vowel: 2, size: r2(lerp(1, 0.8, a)), resonance: r2(0.4 + 0.4 * a) }, 0.15 + 0.5 * a,
      [{ param: 'vowel', source: 'lfo', shape: 'sine', rate: r2(0.6 + 2.2 * a), depth: r2(0.12 + 0.3 * a) }]));
  }

  // ── INSTABILITY: random drift, vibrato whose speed wanders, wandering vowel
  const inst = read(macros, 'instability');
  if (inst >= EPS) {
    const a = inst, e = Math.pow(a, 1.3);
    out.push(S('instability:drift', 'drift', { amount: r2(25 + 300 * e), speed: r2(0.9 + 3.6 * a) }));
    out.push(S('instability:vibrato', 'vibrato', { rate: r2(5 + 3 * a), depth: r2(8 + 85 * e) }, 1, [
      { param: 'rate', source: 'rand', rate: 1.3, depth: r2(0.14 * a) },
      { param: 'depth', source: 'rand', rate: 0.8, depth: r2(0.14 * a) },
    ]));
    out.push(S('instability:vowel', 'vowel', { vowel: 2, size: 1, resonance: r2(0.3 + 0.4 * a) }, 0.12 + 0.5 * a,
      [{ param: 'vowel', source: 'rand', rate: r2(1 + 3.5 * a), depth: r2(0.5 * a) }]));
  }

  // ── AGGRESSION: drive that follows the loudness of the performance, compression, presence
  const agg = read(macros, 'aggression');
  if (agg >= EPS) {
    const a = agg, e = Math.pow(a, 1.2);
    out.push(S('aggression:drive', 'overdrive', { drive: r2(4 + 15 * e), tone: r2(0.5 + 0.15 * a), asym: r2(0.25 + 0.4 * a) }, 0.3 + 0.6 * a,
      [{ param: 'drive', source: 'env', attack: 4, release: 90, depth: r2(0.38 * a) }]));
    out.push(S('aggression:comp', 'compressor', {
      threshold: r2(-16 - 12 * a), ratio: r2(2 + 6 * a), attack: r2(lerp(8, 2, a)), release: r2(lerp(140, 70, a)), makeup: r2(1.5 + 5.5 * a),
    }));
    out.push(S('aggression:eq', 'eq', { midGain: r2(1 + 5.5 * a), midFreq: 2800, midQ: 1.1, highGain: r2(2 * a), highFreq: 7000 }));
  }

  // ── DECAY: sputter, grit, dulled top, dry rasp
  const decay = read(macros, 'decay');
  if (decay >= EPS) {
    const a = decay;
    out.push(S('decay:sputter', 'tremolo', { rate: r2(16 + 22 * a), depth: r2(0.2 + 0.6 * a), shape: 'random' }, 0.25 + 0.55 * a));
    out.push(S('decay:crush', 'bitcrush', { bits: r2(lerp(13, 5.5, a)), rate: r2(xerp(22000, 3200, a)), jitter: r2(0.15 + 0.55 * a) }, 0.15 + 0.6 * a));
    if (a > 0.6) {
      // granular break-up only at the rotten end; it rearranges time, so it cannot be blended in gently
      const s = (a - 0.6) / 0.4;
      out.push(S('decay:grain', 'granular', { grainMs: r2(lerp(70, 38, s)), density: 2.5, jitter: r2(0.05 + 0.4 * s), pitchSpread: r2(1.5 * s), stretch: 1, reverseProb: r2(0.15 * s) }));
    }
    out.push(S('decay:lowpass', 'filter', { type: 'lowpass', freq: r2(xerp(15000, 2600, a)), q: 0.8, slope: '12' }));
    out.push(S('decay:rasp', 'noise', { level: r2(0.08 + 0.42 * a), color: 'rasp', follow: 1, tone: r2(lerp(3200, 2200, a)) }));
  }

  // ── MULTIPLICITY: chorus, detuned voices, short pitch-shifted repeats
  const multi = read(macros, 'multiplicity');
  if (multi >= EPS) {
    const a = multi, e = a * a;
    out.push(S('multiplicity:chorus', 'chorus', { rate: r2(0.45 + 0.7 * a), depth: r2(3 + 7 * a), voices: Math.round(2 + 4 * a), spread: 0.9 }, 0.25 + 0.5 * a));
    out.push(S('multiplicity:voices', 'harmonizer', {
      v1: r2(-(0.35 + 2.65 * e)), v2: r2(0.3 + 1.7 * e), v3: a > 0.55 ? r2(-(0.5 + 4.5 * (a - 0.55) / 0.45)) : 0,
      level: r2(0.25 + 0.5 * a), detune: r2(8 + 30 * a), spread: 1,
    }));
    out.push(S('multiplicity:echo', 'pitchDelay', { timeMs: r2(40 + 70 * a), feedback: r2(0.15 + 0.35 * a), semitones: r2(-0.5 - 1.5 * a), tone: 4500 }, 0.1 + 0.25 * a));
  }

  // ── WETNESS: throat and tissue, a resonant cavity, a short slap
  const wet = read(macros, 'wetness');
  if (wet >= EPS) {
    const a = wet;
    out.push(S('wetness:throat', 'convolution', { ir: 'throat', length: r2(0.12 + 0.25 * a), brightness: 0.45 }, 0.18 + 0.42 * a));
    if (a > 0.35) {
      const s = (a - 0.35) / 0.65;
      out.push(S('wetness:flesh', 'convolution', { ir: 'flesh', length: r2(0.2 + 0.3 * s), brightness: 0.4 }, 0.45 * s));
    }
    out.push(S('wetness:cavity', 'resonator', { freq: r2(lerp(240, 170, a)), decay: r2(0.3 + 0.35 * a), mode: 'throat', count: 4 }, 0.1 + 0.3 * a,
      [{ param: 'freq', source: 'rand', rate: 2.5, depth: r2(0.06 * a) }]));
    out.push(S('wetness:slap', 'delay', { timeMs: r2(26 + 34 * a), feedback: r2(0.12 + 0.2 * a), tone: 3000, pingpong: false }, 0.08 + 0.2 * a));
  }

  // ── DEMONIC: an octave-down second voice, low ring mod, dark short room
  const demon = read(macros, 'demonic');
  if (demon >= EPS) {
    const a = demon;
    out.push(S('demonic:voice', 'harmonizer', { v1: -12, v2: a > 0.7 ? -24 : 0, v3: 0, level: r2(0.2 + 0.7 * a), detune: r2(5 + 15 * a), spread: 0.35 }));
    out.push(S('demonic:ring', 'ringmod', { freq: r2(28 + 24 * a), shape: 'sine', drift: r2(0.2 * a) }, 0.08 + 0.3 * a));
    out.push(S('demonic:eq', 'eq', { lowGain: r2(3.5 * a), lowFreq: 110, highGain: r2(-3 * a), highFreq: 5000 }));
    out.push(S('demonic:room', 'reverb', { character: 'crypt', size: r2(0.3 + 0.2 * a), decay: r2(0.5 + 1.0 * a), damping: 0.8, predelay: 6 }, 0.05 + 0.17 * a));
  }

  return out;
}
