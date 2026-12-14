// presets.js — creature presets (full docs), single-layer chain presets, and newDoc().
//
// Design rule for every creature: several layers do DIFFERENT things to the same take and are summed.
// A body layer carries the weight (pitch and throat size moved), an articulation layer keeps the
// performance readable, and one or two character layers add what makes this creature itself
// (sub, breath, a second voice, clicks…). Only effect/param ids from CONTRACT.md are used.
import { NEUTRAL_MACROS } from './macros.js';

const LAYER_COLORS = ['#d9a45b', '#6fc7b8', '#9d8cf0', '#e0796b', '#7fb2e5', '#b5c46a'];

export const MASTER_DEFAULTS = {
  chain: [], gainDb: 0, trim: true, trimDb: -55, fadeInMs: 2, fadeOutMs: 40, normalize: 'peak', targetDb: -1, mono: true,
  clean: true, cleanDb: -42,
};

// ───────────────────────────────────────────── builders
/** fx(type, params, { mix, mods, sidechain, on }) → slot (id assigned later) */
const fx = (type, params = {}, extra = {}) => ({ id: '', type, on: true, mix: 1, params, sidechain: null, mods: [], ...extra });
const lfo = (param, rate, depth, shape = 'sine') => ({ param, source: 'lfo', shape, rate, depth });
const wander = (param, rate, depth) => ({ param, source: 'rand', rate, depth });
const follow = (param, depth, attack = 8, release = 120) => ({ param, source: 'env', depth, attack, release });
const ramp = (param, depth) => ({ param, source: 'ramp', depth });

// Air/breath layers live in the top of the spectrum, where takes differ wildly in level. A firm compressor
// at the end of such a layer keeps it at a dependable level under the body, whatever the take.
const level = (makeup = 14) => fx('compressor', { threshold: -40, ratio: 4, attack: 5, release: 120, makeup });

const layer = (name, chain, extra = {}) => ({
  id: '', name, color: '', source: 'take', follow: 0, loop: false,
  gainDb: 0, pan: 0, mute: false, solo: false, delayMs: 0, chain, ...extra,
});

function assignIds(doc, tag) {
  doc.layers.forEach((l, i) => {
    l.id = `${tag}L${i + 1}`;
    if (!l.color) l.color = LAYER_COLORS[i % LAYER_COLORS.length];
    l.chain.forEach((s, k) => { s.id = `${l.id}-${s.type}${k + 1}`; });
  });
  doc.master.chain.forEach((s, k) => { s.id = `${tag}M-${s.type}${k + 1}`; });
  return doc;
}

function creature(id, name, gameType, color, blurb, { layers, master = [], masterOpts = {}, macros = {} }) {
  const doc = assignIds({
    version: 1, id, name, gameType, color, notes: blurb,
    macros: { ...NEUTRAL_MACROS, ...macros },
    layers,
    master: { ...MASTER_DEFAULTS, ...masterOpts, chain: master },
    takes: [], activeTakeId: null,
  }, '');
  return { id, name, gameType, blurb, color, doc };
}

// ───────────────────────────────────────────── creature presets
export const CREATURE_PRESETS = [
  // ══ the four game enemy types (little or no reverb: the game spatialises them itself) ══
  creature('shambler', 'Shambler', 'shambler', '#c98a4b',
    'The standard slow zombie: deep, dull and decaying, with a dry throat breathing over it.', {
      layers: [
        layer('Body', [
          fx('pitch', { semitones: -5, lock: true }),
          fx('formant', { shift: -3 }),
          fx('saturation', { drive: 11, warmth: 0.7 }),
          fx('filter', { type: 'lowpass', freq: 5000, q: 0.8, slope: '12' }),
          fx('compressor', { threshold: -26, ratio: 4, attack: 8, release: 160, makeup: 6 }),
        ]),
        layer('Dry Throat', [
          fx('filter', { type: 'highpass', freq: 900, q: 0.7, slope: '12' }),
          fx('spectral', { smear: 0.3, scale: 1, gate: 0, whisper: 0.6 }),
          fx('noise', { level: 0.28, color: 'rasp', follow: 1, tone: 2200 }),
          fx('convolution', { ir: 'throat', length: 0.25, brightness: 0.4 }, { mix: 0.55 }),
          fx('filter', { type: 'lowpass', freq: 6500, q: 0.7, slope: '12' }),
          level(),
        ], { gainDb: 0, delayMs: 12 }),
        layer('Rot (sub)', [
          fx('filter', { type: 'lowpass', freq: 260, q: 0.7, slope: '24' }),
          fx('subharm', { amount: 0.65, octaves: '-1', cutoff: 120 }),
          fx('saturation', { drive: 6, warmth: 0.9 }),
        ], { gainDb: -7 }),
      ],
      master: [
        fx('eq', { lowGain: 2, lowFreq: 110, midGain: -1.5, midFreq: 2600, midQ: 0.9, highGain: -2, highFreq: 6000 }),
        fx('reverb', { character: 'room', size: 0.3, decay: 0.5, damping: 0.7, predelay: 4 }, { mix: 0.06 }),
      ],
    }),

  creature('runner', 'Runner', 'runner', '#e0796b',
    'Frantic and screeching: pitched up, torn by distortion, shaking with a fast vibrato.', {
      layers: [
        layer('Screech', [
          fx('pitch', { semitones: 3, lock: true }),
          fx('formant', { shift: -2 }),
          fx('distortion', { drive: 20, type: 'hard', tone: 4200, output: -3 }, { mix: 0.7, mods: [follow('drive', 0.18, 3, 70)] }),
          fx('vibrato', { rate: 7, depth: 45 }, { mods: [wander('depth', 2.5, 0.06)] }),
          fx('compressor', { threshold: -28, ratio: 6, attack: 2, release: 80, makeup: 8 }),
        ]),
        layer('Ragged Breath', [
          fx('filter', { type: 'highpass', freq: 1500, q: 0.7, slope: '12' }),
          fx('spectral', { smear: 0.15, scale: 1, gate: 0, whisper: 0.65 }),
          fx('overdrive', { drive: 22, tone: 0.6, asym: 0.5 }),
          fx('tremolo', { rate: 15, depth: 0.4, shape: 'random' }),
          level(),
        ], { gainDb: -4, delayMs: 6 }),
        layer('High Scream', [
          fx('pitch', { semitones: 8, lock: true }),
          fx('formant', { shift: -1 }),
          fx('distortion', { drive: 14, type: 'fuzz', tone: 5200, output: -3 }, { mix: 0.55 }),
          fx('filter', { type: 'bandpass', freq: 2400, q: 0.8, slope: '12' }, { mix: 0.6 }),
        ], { gainDb: -5, delayMs: 9, pan: 0.2 }),
      ],
      master: [
        fx('eq', { lowGain: -2, lowFreq: 150, midGain: 3, midFreq: 2600, midQ: 1, highGain: 1, highFreq: 7000 }),
        fx('compressor', { threshold: -16, ratio: 3, attack: 4, release: 90, makeup: 3 }),
      ],
    }),

  creature('crawler', 'Crawler', 'crawler', '#b5c46a',
    'Wet, twitchy and insect-like: the voice chopped into grains, fluttering and clicking.', {
      layers: [
        layer('Wet Body', [
          fx('pitch', { semitones: -3, lock: true }),
          fx('granular', { grainMs: 55, density: 2.5, jitter: 0.35, pitchSpread: 1, stretch: 1, reverseProb: 0.1 }),
          fx('tremolo', { rate: 12, depth: 0.6, shape: 'sine' }, { mods: [wander('rate', 1.5, 0.08)] }),
          fx('resonator', { freq: 310, decay: 0.45, mode: 'throat', count: 5 }, { mix: 0.45 }),
          fx('saturation', { drive: 12, warmth: 0.4 }),
        ]),
        layer('Chitter', [
          fx('filter', { type: 'highpass', freq: 1300, q: 0.9, slope: '24' }),
          level(16),
          fx('granular', { grainMs: 30, density: 3, jitter: 0.7, pitchSpread: 5, stretch: 1, reverseProb: 0.3 }),
          fx('tremolo', { rate: 28, depth: 1, shape: 'square' }, { mods: [wander('rate', 3, 0.12)] }),
          fx('bitcrush', { bits: 6, rate: 9000, jitter: 0.3 }, { mix: 0.5 }),
          fx('transient', { attack: 0.4, sustain: -0.6 }),
        ], { gainDb: 1, delayMs: 5 }),
        layer('Gullet', [
          fx('pitch', { semitones: -9, lock: false }),
          fx('convolution', { ir: 'flesh', length: 0.3, brightness: 0.35 }, { mix: 0.7 }),
          fx('filter', { type: 'lowpass', freq: 900, q: 1.2, slope: '12' }, { mods: [lfo('freq', 9, 0.07, 'sh')] }),
        ], { gainDb: -7 }),
      ],
      master: [
        fx('compressor', { threshold: -20, ratio: 3.5, attack: 1, release: 100, makeup: 4 }),
        fx('saturation', { drive: 8, warmth: 0.4 }),
      ],
    }),

  creature('behemoth', 'Behemoth', 'boss', '#9d8cf0',
    'The boss: an enormous chest an octave down, with sub weight you feel before you hear it.', {
      layers: [
        layer('Mass (−12)', [
          fx('pitch', { semitones: -12, lock: true }),
          fx('formant', { shift: -5 }),
          fx('subharm', { amount: 0.7, octaves: 'both', cutoff: 110 }),
          fx('saturation', { drive: 12, warmth: 0.8 }),
          fx('compressor', { threshold: -24, ratio: 5, attack: 10, release: 180, makeup: 6 }),
        ]),
        layer('Chest (−5)', [
          fx('pitch', { semitones: -5, lock: true }),
          fx('formant', { shift: -4 }),
          fx('overdrive', { drive: 16, tone: 0.4, asym: 0.4 }, { mods: [follow('drive', 0.2, 5, 120)] }),
          fx('filter', { type: 'lowpass', freq: 3800, q: 0.8, slope: '12' }),
        ], { gainDb: -3, delayMs: 18 }),
        layer('Presence', [
          fx('formant', { shift: -2 }),
          fx('distortion', { drive: 12, type: 'hard', tone: 3800, output: -3 }, { mix: 0.4 }),
          fx('filter', { type: 'highpass', freq: 300, q: 0.7, slope: '12' }),
          fx('transient', { attack: 0.4, sustain: 0 }),
        ], { gainDb: -9 }),
      ],
      master: [
        fx('eq', { lowGain: 4, lowFreq: 80, midGain: -2, midFreq: 500, midQ: 0.8, highGain: -1, highFreq: 6000 }),
        fx('compressor', { threshold: -18, ratio: 3, attack: 12, release: 160, makeup: 3 }),
        fx('reverb', { character: 'cave', size: 0.45, decay: 0.9, damping: 0.7, predelay: 8 }, { mix: 0.1 }),
      ],
    }),

  // ══ characters ══
  creature('undead', 'The Undead', 'shambler', '#8fa58c',
    'The classic film zombie: a slack, groaning corpse with a rattle in the throat and stale air leaking out.', {
      layers: [
        layer('Corpse', [
          fx('pitch', { semitones: -4, lock: true }),
          fx('formant', { shift: -2.5 }),
          fx('overdrive', { drive: 10, tone: 0.4, asym: 0.3 }),
          fx('vowel', { vowel: 3, size: 1.25, resonance: 0.5 }, { mix: 0.5, mods: [wander('vowel', 1.2, 0.2)] }),
          fx('filter', { type: 'lowpass', freq: 4200, q: 0.8, slope: '12' }),
        ]),
        layer('Rattle', [
          fx('filter', { type: 'bandpass', freq: 900, q: 1.2, slope: '12' }),
          fx('tremolo', { rate: 22, depth: 0.85, shape: 'saw' }, { mods: [follow('rate', -0.1, 20, 250), wander('rate', 2, 0.06)] }),
          fx('noise', { level: 0.35, color: 'rasp', follow: 1, tone: 1800 }),
          fx('saturation', { drive: 10, warmth: 0.5 }),
        ], { gainDb: -4 }),
        layer('Stale Air', [
          fx('filter', { type: 'highpass', freq: 1500, q: 0.7, slope: '12' }),
          fx('spectral', { smear: 0.4, scale: 1, gate: 0, whisper: 0.85 }),
          level(16),
        ], { gainDb: 0, delayMs: 20 }),
      ],
      master: [
        fx('compressor', { threshold: -22, ratio: 3.5, attack: 8, release: 150, makeup: 4 }),
        fx('reverb', { character: 'room', size: 0.35, decay: 0.6, damping: 0.6, predelay: 5 }, { mix: 0.08 }),
      ],
    }),

  creature('demon-possession', 'Demon Possession', 'boss', '#b0504a',
    'Several voices in one mouth: the host, the thing speaking through them, and something far below.', {
      layers: [
        layer('Host', [
          fx('formant', { shift: -1.5 }),
          fx('distortion', { drive: 9, type: 'hard', tone: 4500, output: -2 }, { mix: 0.3 }),
          fx('filter', { type: 'highpass', freq: 180, q: 0.7, slope: '12' }),
        ], { gainDb: -5 }),
        layer('The Demon (−7)', [
          fx('pitch', { semitones: -7, lock: true }),
          fx('formant', { shift: -5 }),
          fx('ringmod', { freq: 40, shape: 'sine', drift: 0.15 }, { mix: 0.35 }),
          fx('distortion', { drive: 10, type: 'hard', tone: 3800, output: -2 }, { mix: 0.35 }),
          fx('chorus', { rate: 0.5, depth: 5, voices: 3, spread: 0.8 }, { mix: 0.4 }),
        ]),
        layer('The Pit (−12)', [
          fx('pitch', { semitones: -12, lock: true }),
          fx('formant', { shift: -5 }),
          fx('ringmod', { freq: 40, shape: 'sine', drift: 0 }, { mix: 0.25 }),
          fx('saturation', { drive: 9, warmth: 0.8 }),
          fx('filter', { type: 'lowpass', freq: 2600, q: 0.7, slope: '12' }),
        ], { gainDb: -3, delayMs: 15 }),
        layer('Shriek (+3)', [
          fx('pitch', { semitones: 3, lock: true }),
          fx('formant', { shift: -5 }),
          fx('ringmod', { freq: 80, shape: 'tri', drift: 0.3 }, { mix: 0.3 }),
          fx('filter', { type: 'highpass', freq: 600, q: 0.7, slope: '12' }),
        ], { gainDb: -5, delayMs: 28, pan: -0.25 }),
      ],
      master: [
        fx('compressor', { threshold: -20, ratio: 3, attack: 10, release: 160, makeup: 3 }),
        fx('reverb', { character: 'crypt', size: 0.55, decay: 1.6, damping: 0.65, predelay: 12 }, { mix: 0.18 }),
      ],
    }),

  creature('whisperer', 'The Whisperer', 'crawler', '#7fb2e5',
    'No voice left, only breath: stretched whispers that swell in before the sound arrives.', {
      layers: [
        layer('Whisper', [
          fx('formant', { shift: -4 }),
          fx('spectral', { smear: 0.25, scale: 1, gate: 0, whisper: 0.92 }),
          fx('filter', { type: 'bandpass', freq: 2200, q: 0.7, slope: '12' }, { mix: 0.75 }),
          fx('chorus', { rate: 0.3, depth: 6, voices: 4, spread: 0.9 }, { mix: 0.5 }),
        ]),
        layer('Drawn Out', [
          fx('granular', { grainMs: 90, density: 3, jitter: 0.4, pitchSpread: 0.5, stretch: 1.35, reverseProb: 0.15 }),
          fx('formant', { shift: -4 }),
          fx('spectral', { smear: 0.5, scale: 1, gate: 0, whisper: 0.6 }),
          fx('filter', { type: 'bandpass', freq: 1500, q: 0.6, slope: '12' }, { mix: 0.8 }),
        ], { gainDb: -5, pan: 0.2 }),
        layer('Undertone', [
          fx('pitch', { semitones: -12, lock: true }),
          fx('spectral', { smear: 0.6, scale: 1, gate: 0, whisper: 0.5 }),
          fx('filter', { type: 'lowpass', freq: 1200, q: 0.7, slope: '12' }),
        ], { gainDb: -15, delayMs: 30 }),
      ],
      master: [
        fx('reverseReverb', { decay: 0.6, size: 0.6, damping: 0.4 }),
        fx('compressor', { threshold: -24, ratio: 3, attack: 15, release: 200, makeup: 5 }),
      ],
      masterOpts: { fadeInMs: 20, fadeOutMs: 120 },
    }),

  creature('mutation', 'The Mutation', 'runner', '#c46ab5',
    'A body that cannot decide what it is: pitch lurching at random, spliced and smeared out of tune.', {
      layers: [
        layer('Flesh', [
          fx('pitch', { semitones: -2, lock: true }, { mods: [wander('semitones', 3, 0.12)] }),
          fx('freqshift', { hz: -60, feedback: 0.3 }, { mix: 0.6, mods: [lfo('hz', 0.4, 0.03)] }),
          fx('flanger', { rate: 0.35, depth: 4, feedback: 0.75, base: 1.2 }, { mix: 0.6 }),
          fx('distortion', { drive: 16, type: 'fold', tone: 4000, output: -3 }, { mix: 0.6 }),
        ]),
        layer('Splice', [
          fx('granular', { grainMs: 70, density: 2.5, jitter: 0.6, pitchSpread: 7, stretch: 1.1, reverseProb: 0.35 }),
          fx('freqshift', { hz: 140, feedback: 0.2 }, { mods: [wander('hz', 1.5, 0.06)] }),
          fx('filter', { type: 'bandpass', freq: 1400, q: 1.5, slope: '12' }, { mix: 0.7, mods: [wander('freq', 2.2, 0.16)] }),
        ], { gainDb: -5, delayMs: 10 }),
        layer('Growth', [
          fx('pitch', { semitones: -10, lock: false }),
          fx('drift', { amount: 200, speed: 2 }),
          fx('saturation', { drive: 12, warmth: 0.7 }),
          fx('filter', { type: 'lowpass', freq: 1800, q: 0.9, slope: '12' }),
        ], { gainDb: -8 }),
      ],
      master: [
        fx('compressor', { threshold: -20, ratio: 4, attack: 5, release: 110, makeup: 4 }),
        fx('reverb', { character: 'metal', size: 0.3, decay: 0.7, damping: 0.5, predelay: 5 }, { mix: 0.08 }),
      ],
    }),

  creature('hellspawn', 'The Hellspawn', 'boss', '#d0613a',
    'Furnace-throated and inhuman: a vocoded roar under a huge low voice, echoing downwards in pitch.', {
      layers: [
        layer('Infernal', [
          fx('pitch', { semitones: -9, lock: true }),
          fx('formant', { shift: -6 }),
          fx('ringmod', { freq: 55, shape: 'sine', drift: 0.2 }, { mix: 0.3 }),
          fx('overdrive', { drive: 14, tone: 0.45, asym: 0.5 }),
        ]),
        layer('Furnace', [
          fx('vocoder', { carrier: 'saw', pitch: 55, bands: 28, shift: -3, breath: 0.3 }, { mods: [follow('pitch', 0.06, 30, 300), wander('pitch', 4, 0.012)] }),
          fx('saturation', { drive: 12, warmth: 0.6 }),
          fx('filter', { type: 'lowpass', freq: 4500, q: 0.8, slope: '12' }),
        ], { gainDb: -5 }),
        layer('Falling Echo', [
          fx('filter', { type: 'highpass', freq: 400, q: 0.7, slope: '12' }),
          fx('pitchDelay', { timeMs: 210, feedback: 0.5, semitones: -3, tone: 3500 }, { mix: 0.7 }),
        ], { gainDb: -10 }),
      ],
      master: [
        fx('eq', { lowGain: 3, lowFreq: 90, midGain: 1.5, midFreq: 1800, midQ: 1, highGain: -2, highFreq: 6000 }),
        fx('compressor', { threshold: -20, ratio: 4, attack: 8, release: 140, makeup: 4 }),
        fx('reverb', { character: 'crypt', size: 0.7, decay: 2.2, damping: 0.8, predelay: 15 }, { mix: 0.2 }),
      ],
    }),

  creature('drowned', 'The Drowned', 'shambler', '#5aa0a8',
    'Lungs full of water: every sound bubbles up through a flooded throat and a length of pipe.', {
      layers: [
        layer('Flooded Lungs', [
          fx('pitch', { semitones: -4, lock: true }),
          fx('formant', { shift: -2 }),
          fx('vowel', { vowel: 3.6, size: 1.3, resonance: 0.7 }, { mix: 0.7, mods: [lfo('vowel', 9, 0.2, 'sh')] }),
          fx('filter', { type: 'lowpass', freq: 2400, q: 2.2, slope: '12' }, { mods: [lfo('freq', 13, 0.09, 'sh')] }),
          fx('convolution', { ir: 'flesh', length: 0.35, brightness: 0.3 }, { mix: 0.5 }),
        ]),
        layer('Bubbles', [
          fx('filter', { type: 'bandpass', freq: 700, q: 3, slope: '12' }, { mods: [lfo('freq', 17, 0.12, 'sh')] }),
          fx('resonator', { freq: 420, decay: 0.5, mode: 'pipe', count: 4 }, { mix: 0.6, mods: [wander('freq', 14, 0.12)] }),
          fx('tremolo', { rate: 19, depth: 0.9, shape: 'random' }),
        ], { gainDb: 0, delayMs: 8 }),
        layer('Undertow', [
          fx('pitch', { semitones: -12, lock: false }),
          fx('filter', { type: 'lowpass', freq: 320, q: 0.9, slope: '24' }),
          fx('flanger', { rate: 0.15, depth: 5, feedback: 0.5, base: 3 }, { mix: 0.5 }),
        ], { gainDb: -6 }),
      ],
      master: [
        fx('convolution', { ir: 'culvert', length: 0.5, brightness: 0.35 }, { mix: 0.18 }),
        fx('compressor', { threshold: -22, ratio: 3.5, attack: 8, release: 140, makeup: 4 }),
        fx('reverb', { character: 'cave', size: 0.4, decay: 1.0, damping: 0.75, predelay: 10 }, { mix: 0.1 }),
      ],
    }),

  creature('hollow-husk', 'Hollow Husk', 'crawler', '#c9b48a',
    'Dried out and empty: a papery voice ringing inside a ribcage with nothing left in it.', {
      layers: [
        layer('Shell', [
          fx('formant', { shift: 2 }),
          fx('resonator', { freq: 180, decay: 0.7, mode: 'pipe', count: 6 }, { mix: 0.55 }),
          fx('eq', { lowGain: -3, lowFreq: 150, midGain: -8, midFreq: 520, midQ: 0.8, highGain: 2, highFreq: 5000 }),
          fx('convolution', { ir: 'wood', length: 0.35, brightness: 0.55 }, { mix: 0.6 }),
        ]),
        layer('Dust', [
          fx('filter', { type: 'highpass', freq: 1400, q: 0.7, slope: '12' }),
          fx('spectral', { smear: 0.2, scale: 1, gate: 0.2, whisper: 0.7 }),
          fx('bitcrush', { bits: 10, rate: 11000, jitter: 0.4 }, { mix: 0.3 }),
          fx('noise', { level: 0.2, color: 'pink', follow: 1, tone: 5000 }),
          level(),
        ], { gainDb: -2, delayMs: 14 }),
        layer('Knock', [
          fx('transient', { attack: 0.9, sustain: -0.5 }),
          fx('convolution', { ir: 'skull', length: 0.2, brightness: 0.6 }),
          fx('filter', { type: 'bandpass', freq: 520, q: 1.4, slope: '12' }, { mix: 0.7 }),
        ], { gainDb: -13 }),
      ],
      master: [
        fx('compressor', { threshold: -22, ratio: 3, attack: 3, release: 120, makeup: 4 }),
        fx('saturation', { drive: 6, warmth: 0.3 }),
        fx('reverb', { character: 'room', size: 0.4, decay: 0.7, damping: 0.4, predelay: 6 }, { mix: 0.08 }),
      ],
    }),

  creature('static-revenant', 'Static Revenant', 'runner', '#9aa3b0',
    'A dead voice coming through a broken radio: band-limited, crushed, drifting off the station.', {
      layers: [
        layer('Carrier', [
          fx('filter', { type: 'bandpass', freq: 1400, q: 1.1, slope: '24' }),
          fx('compressor', { threshold: -38, ratio: 8, attack: 2, release: 80, makeup: 20 }),
          fx('bitcrush', { bits: 7, rate: 6500, jitter: 0.4 }, { mods: [lfo('rate', 5, 0.12, 'sh')] }),
          fx('distortion', { drive: 12, type: 'rectify', tone: 3500, output: -2 }, { mix: 0.4 }),
          fx('ringmod', { freq: 180, shape: 'sine', drift: 0.4 }, { mix: 0.3, mods: [lfo('freq', 6, 0.09, 'sh')] }),
        ]),
        layer('Interference', [
          fx('noise', { level: 0.55, color: 'white', follow: 0.35, tone: 5000 }),
          fx('filter', { type: 'highpass', freq: 3000, q: 0.8, slope: '12' }),
          fx('tremolo', { rate: 40, depth: 1, shape: 'random' }),
          level(),
        ], { gainDb: -11 }),
        layer('Ghost Band', [
          fx('pitch', { semitones: -7, lock: true }),
          fx('freqshift', { hz: 35, feedback: 0.6 }),
          fx('delay', { timeMs: 90, feedback: 0.5, tone: 2500, pingpong: false }, { mix: 0.3 }),
          fx('filter', { type: 'lowpass', freq: 2200, q: 0.8, slope: '12' }),
        ], { gainDb: -17, delayMs: 22 }),
      ],
      master: [
        fx('compressor', { threshold: -24, ratio: 6, attack: 1, release: 80, makeup: 6 }),
        fx('saturation', { drive: 10, warmth: 0.3 }),
        fx('eq', { lowGain: -4, lowFreq: 200, midGain: 3, midFreq: 1600, midQ: 0.9, highGain: -3, highFreq: 6000 }),
      ],
    }),

  creature('legion', 'The Legion', 'boss', '#a07ad0',
    'One throat, many mouths: a crowd of detuned voices, built mostly from the macro controls.', {
      layers: [
        layer('The Many', [
          fx('formant', { shift: -2 }),
          fx('saturation', { drive: 8, warmth: 0.6 }),
          fx('compressor', { threshold: -24, ratio: 3.5, attack: 8, release: 140, makeup: 5 }),
        ]),
        layer('Below', [
          fx('pitch', { semitones: -12, lock: true }),
          fx('formant', { shift: -4 }),
          fx('filter', { type: 'lowpass', freq: 2200, q: 0.8, slope: '12' }),
        ], { gainDb: -5, delayMs: 24 }),
      ],
      master: [
        fx('reverb', { character: 'hall', size: 0.5, decay: 1.4, damping: 0.6, predelay: 14 }, { mix: 0.14 }),
      ],
      macros: { multiplicity: 0.75, demonic: 0.35, instability: 0.2 },
    }),
];

// ───────────────────────────────────────────── chain presets (drop onto one layer)
const chainPreset = (id, name, blurb, chain) => {
  chain.forEach((s, k) => { s.id = `${id}-${s.type}${k + 1}`; });
  return { id, name, blurb, chain };
};

export const CHAIN_PRESETS = [
  chainPreset('sub-body', 'Sub Body', 'Only the bottom of the voice, with a synthesised octave below it. Blend under any creature for weight.', [
    fx('filter', { type: 'lowpass', freq: 240, q: 0.7, slope: '24' }),
    fx('subharm', { amount: 0.7, octaves: '-1', cutoff: 120 }),
    fx('saturation', { drive: 7, warmth: 0.9 }),
    fx('compressor', { threshold: -22, ratio: 4, attack: 15, release: 200, makeup: 4 }),
  ]),
  chainPreset('throat-rattle', 'Throat Rattle', 'A dry, fluttering rattle that speeds up as the voice gets quieter, like air through a ruined larynx.', [
    fx('filter', { type: 'bandpass', freq: 900, q: 1.2, slope: '12' }),
    fx('tremolo', { rate: 24, depth: 0.9, shape: 'saw' }, { mods: [follow('rate', -0.1, 20, 250), wander('rate', 2, 0.06)] }),
    fx('noise', { level: 0.35, color: 'rasp', follow: 1, tone: 1800 }),
    fx('saturation', { drive: 10, warmth: 0.5 }),
  ]),
  chainPreset('second-voice-12', 'Second Voice −12', 'The same performance an octave down with a bigger throat: the "other thing" speaking along.', [
    fx('pitch', { semitones: -12, lock: true }),
    fx('formant', { shift: -3 }),
    fx('saturation', { drive: 8, warmth: 0.7 }),
    fx('filter', { type: 'lowpass', freq: 3500, q: 0.8, slope: '12' }),
  ]),
  chainPreset('insect-chitter', 'Insect Chitter', 'Chops the top of the voice into tiny scattered grains and gates them into clicks.', [
    fx('filter', { type: 'highpass', freq: 1300, q: 0.9, slope: '24' }),
    level(16),
    fx('granular', { grainMs: 25, density: 3, jitter: 0.75, pitchSpread: 6, stretch: 1, reverseProb: 0.3 }),
    fx('tremolo', { rate: 30, depth: 1, shape: 'square' }, { mods: [wander('rate', 3, 0.12)] }),
    fx('bitcrush', { bits: 6, rate: 9000, jitter: 0.3 }, { mix: 0.5 }),
    fx('transient', { attack: 0.8, sustain: -0.6 }),
  ]),
  chainPreset('wet-gurgle', 'Wet Gurgle', 'Bubbling, liquid throat: the vowel and the filter jump about as if fluid were moving.', [
    fx('vowel', { vowel: 3.6, size: 1.3, resonance: 0.7 }, { mix: 0.7, mods: [lfo('vowel', 9, 0.2, 'sh')] }),
    fx('filter', { type: 'lowpass', freq: 2200, q: 2.4, slope: '12' }, { mods: [lfo('freq', 13, 0.1, 'sh')] }),
    fx('convolution', { ir: 'flesh', length: 0.35, brightness: 0.3 }, { mix: 0.55 }),
  ]),
  chainPreset('possessed-chorus', 'Possessed Chorus', 'Adds voices below and above the original, thickened and slightly metallic, in a dark room.', [
    fx('harmonizer', { v1: -12, v2: -5, v3: 7, level: 0.7, detune: 14, spread: 0.7 }),
    fx('chorus', { rate: 0.45, depth: 5, voices: 4, spread: 0.9 }, { mix: 0.5 }),
    fx('ringmod', { freq: 35, shape: 'sine', drift: 0.1 }, { mix: 0.25 }),
    fx('reverb', { character: 'crypt', size: 0.5, decay: 1.4, damping: 0.7, predelay: 10 }, { mix: 0.15 }),
  ]),
  chainPreset('corrupted-signal', 'Corrupted Signal', 'A voice through failing electronics: narrow band, crushed, the tuning jumping at random.', [
    fx('filter', { type: 'bandpass', freq: 1400, q: 1.1, slope: '24' }),
    fx('compressor', { threshold: -38, ratio: 8, attack: 2, release: 80, makeup: 20 }),
    fx('bitcrush', { bits: 7, rate: 6500, jitter: 0.4 }, { mods: [lfo('rate', 5, 0.12, 'sh')] }),
    fx('ringmod', { freq: 180, shape: 'sine', drift: 0.4 }, { mix: 0.3, mods: [lfo('freq', 6, 0.09, 'sh')] }),
    fx('noise', { level: 0.2, color: 'white', follow: 0.4, tone: 5000 }),
  ]),
  chainPreset('distant-howl', 'Distant Howl', 'Pushes the voice far away: thinned, dulled, and trailing a long hall and a faint echo.', [
    fx('filter', { type: 'highpass', freq: 300, q: 0.7, slope: '12' }),
    fx('filter', { type: 'lowpass', freq: 2600, q: 0.7, slope: '12' }),
    fx('delay', { timeMs: 380, feedback: 0.35, tone: 2500, pingpong: true }, { mix: 0.22 }),
    fx('reverb', { character: 'hall', size: 0.85, decay: 4, damping: 0.6, predelay: 40 }, { mix: 0.6 }),
  ]),
  chainPreset('inhale-swell', 'Inhale Swell', 'A breathy swell that rises into the sound before it starts, like a sharp intake of air.', [
    fx('filter', { type: 'highpass', freq: 700, q: 0.7, slope: '12' }),
    fx('spectral', { smear: 0.3, scale: 1, gate: 0, whisper: 0.5 }),
    fx('reverseReverb', { decay: 1.4, size: 0.6, damping: 0.4 }),
  ]),
  chainPreset('bone-resonance', 'Bone Resonance', 'The voice ringing through skull and bone: hard, hollow, slightly metallic knocks on every onset.', [
    fx('transient', { attack: 0.7, sustain: -0.3 }),
    fx('resonator', { freq: 620, decay: 0.55, mode: 'metallic', count: 5 }, { mix: 0.5 }),
    fx('convolution', { ir: 'skull', length: 0.25, brightness: 0.6 }, { mix: 0.7 }),
    fx('eq', { lowGain: -4, lowFreq: 160, midGain: 4, midFreq: 1200, midQ: 1.2, highGain: 0, highFreq: 6000 }),
  ]),
  chainPreset('dead-air', 'Dead Air', 'Strips the pitch out and leaves only breath and rasp. The standard "air" layer for any zombie.', [
    fx('filter', { type: 'highpass', freq: 1200, q: 0.7, slope: '12' }),
    fx('spectral', { smear: 0.3, scale: 1, gate: 0, whisper: 0.8 }),
    fx('noise', { level: 0.25, color: 'rasp', follow: 1, tone: 2500 }),
    level(),
  ]),
  chainPreset('colossus-body', 'Colossus Body', 'Pitch and throat both dropped hard, with sub and compression: a boss-sized main layer.', [
    fx('pitch', { semitones: -9, lock: true }),
    fx('formant', { shift: -5 }),
    fx('subharm', { amount: 0.6, octaves: 'both', cutoff: 110 }),
    fx('saturation', { drive: 12, warmth: 0.8 }),
    fx('compressor', { threshold: -24, ratio: 5, attack: 10, release: 180, makeup: 6 }),
  ]),
  chainPreset('scream-edge', 'Scream Edge', 'A torn, shaking top layer a few semitones up. Adds panic to an attack or death sound.', [
    fx('pitch', { semitones: 5, lock: true }),
    fx('distortion', { drive: 18, type: 'fuzz', tone: 5200, output: -3 }, { mix: 0.6, mods: [follow('drive', 0.15, 3, 70)] }),
    fx('filter', { type: 'bandpass', freq: 2500, q: 0.8, slope: '12' }, { mix: 0.6 }),
    fx('vibrato', { rate: 8, depth: 50 }),
  ]),
  chainPreset('frozen-drone', 'Frozen Drone', 'Freezes one instant of the voice into a long held tone: an idle bed or a presence in the dark.', [
    fx('freeze', { position: 0.4, length: 3, blur: 0.6 }),
    fx('chorus', { rate: 0.2, depth: 7, voices: 4, spread: 0.9 }, { mix: 0.5 }),
    fx('filter', { type: 'lowpass', freq: 3000, q: 0.8, slope: '12' }, { mods: [wander('freq', 0.3, 0.1)] }),
  ]),
  chainPreset('hive-swarm', 'Hive Swarm', 'Turns one voice into a small crowd of slightly different ones arriving at slightly different times.', [
    fx('harmonizer', { v1: -1.2, v2: 0.8, v3: -2.6, level: 0.65, detune: 30, spread: 1 }),
    fx('chorus', { rate: 0.9, depth: 8, voices: 6, spread: 1 }, { mix: 0.6 }),
    fx('pitchDelay', { timeMs: 70, feedback: 0.4, semitones: -1, tone: 4500 }, { mix: 0.3 }),
  ]),
  chainPreset('vocoder-growl', 'Vocoder Growl', 'Replaces the vocal cords with a low sawtooth: the words stay, the throat becomes a machine or a beast.', [
    fx('vocoder', { carrier: 'saw', pitch: 60, bands: 28, shift: -2, breath: 0.25 }, { mods: [follow('pitch', 0.05, 30, 300)] }),
    fx('overdrive', { drive: 12, tone: 0.45, asym: 0.4 }),
    fx('filter', { type: 'lowpass', freq: 4500, q: 0.8, slope: '12' }),
  ]),
  chainPreset('reverse-gasp', 'Reverse Gasp', 'Plays the take backwards and breathy: sucked-in, unnatural, good for spawns and deaths.', [
    fx('reverse', {}),
    fx('spectral', { smear: 0.2, scale: 1, gate: 0, whisper: 0.45 }),
    fx('filter', { type: 'highpass', freq: 250, q: 0.7, slope: '12' }),
  ]),
  chainPreset('feedback-shriek', 'Feedback Shriek', 'A howling ring that builds on loud moments, like a scream tearing through a PA.', [
    fx('feedback', { amount: 0.8, delayMs: 4, tone: 3000, drive: 10 }, { mix: 0.45 }),
    fx('filter', { type: 'highpass', freq: 500, q: 0.7, slope: '12' }),
    fx('compressor', { threshold: -20, ratio: 6, attack: 2, release: 90, makeup: 3 }),
  ]),
];

// ───────────────────────────────────────────── newDoc
const clone = (x) => JSON.parse(JSON.stringify(x));
let counter = 0;
/** Short unique id (not used for audio randomness, so Math.random is fine here). */
export function uid(prefix = '') {
  counter = (counter + 1) % 1296;
  return prefix + Date.now().toString(36).slice(-4) + counter.toString(36).padStart(2, '0') + Math.floor(Math.random() * 1296).toString(36).padStart(2, '0');
}

/** Give every layer and slot of a doc/chain fresh ids (use after cloning a preset). */
export function freshIds(doc) {
  for (const l of doc.layers || []) {
    l.id = uid('l');
    for (const s of l.chain || []) s.id = uid('s');
  }
  for (const s of (doc.master && doc.master.chain) || []) s.id = uid('s');
  return doc;
}

/** A copy of a chain preset's slots with fresh ids, ready to append to a layer. */
export function chainFromPreset(presetId) {
  const p = CHAIN_PRESETS.find((c) => c.id === presetId);
  if (!p) return [];
  const chain = clone(p.chain);
  for (const s of chain) s.id = uid('s');
  return chain;
}

/**
 * New creature document. With a preset id: a copy of that preset; without: one clean "Voice" layer.
 * Layer/slot ids are always fresh; the doc id is `<preset>-<short id>` (rename freely, it is the export folder).
 */
export function newDoc(presetId) {
  const preset = presetId ? CREATURE_PRESETS.find((p) => p.id === presetId) : null;
  let doc;
  if (preset) {
    doc = clone(preset.doc);
    doc.id = `${preset.id}-${uid()}`;
  } else {
    doc = {
      version: 1, id: `creature-${uid()}`, name: 'New Creature', gameType: 'shambler', color: LAYER_COLORS[0], notes: '',
      macros: { ...NEUTRAL_MACROS },
      layers: [layer('Voice', [], { color: LAYER_COLORS[0] })],
      master: { ...MASTER_DEFAULTS, chain: [] },
      takes: [], activeTakeId: null,
    };
  }
  doc.takes = [];
  doc.activeTakeId = null;
  return freshIds(doc);
}
