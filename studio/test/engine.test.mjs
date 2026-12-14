// engine.test.mjs — run from the repo root:  node studio/test/engine.test.mjs
// Exits 1 on any failure. Writes the growl renders of every creature preset as WAV files so they can be heard.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { tmpdir } from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const dsp = path.resolve(here, '../public/dsp');
const RENDER_DIR = process.env.CREATURE_RENDER_DIR || path.join(tmpdir(), 'project112-creature-renders');

let failures = 0, checks = 0;
const warnings = [];
function ok(cond, msg) {
  checks++;
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`); }
  return !!cond;
}
const section = (t) => console.log(`\n── ${t}`);

// ───────────────────────────────────────────── the contract (effect id → param ids / choices)
const N = (...ids) => Object.fromEntries(ids.map((i) => [i, 'num']));
const CONTRACT = {
  // fx-spectral
  pitch: { ...N('semitones'), lock: 'toggle', _mod: ['semitones'] },
  formant: N('shift'),
  varispeed: { ...N('semitones'), _time: true },
  stretch: { ...N('factor'), _time: true },
  granular: { ...N('grainMs', 'density', 'jitter', 'pitchSpread', 'stretch', 'reverseProb'), _time: true },
  harmonizer: N('v1', 'v2', 'v3', 'level', 'detune', 'spread'),
  freqshift: { ...N('hz', 'feedback'), _mod: ['hz'] },
  spectral: N('smear', 'scale', 'gate', 'whisper'),
  freeze: { ...N('position', 'length', 'blur'), _time: true },
  vocoder: { carrier: ['saw', 'pulse', 'noise', 'chord', 'sidechain'], ...N('pitch', 'bands', 'shift', 'breath'), _mod: ['pitch'] },
  pitchDelay: N('timeMs', 'feedback', 'semitones', 'tone'),
  reverse: { _time: true },
  // fx-color
  distortion: { ...N('drive', 'tone', 'output'), type: ['hard', 'fold', 'fuzz', 'rectify'], _mod: ['drive'] },
  saturation: { ...N('drive', 'warmth'), _mod: ['drive'] },
  overdrive: { ...N('drive', 'tone', 'asym'), _mod: ['drive'] },
  bitcrush: { ...N('bits', 'rate', 'jitter'), _mod: ['bits', 'rate'] },
  ringmod: { ...N('freq', 'drift'), shape: ['sine', 'tri', 'square'], _mod: ['freq'] },
  chorus: N('rate', 'depth', 'voices', 'spread'),
  flanger: N('rate', 'depth', 'feedback', 'base'),
  phaser: N('rate', 'depth', 'stages', 'feedback', 'center'),
  tremolo: { ...N('rate', 'depth'), shape: ['sine', 'square', 'saw', 'random'], _mod: ['rate'] },
  vibrato: { ...N('rate', 'depth'), _mod: ['rate', 'depth'] },
  drift: N('amount', 'speed'),
  filter: { type: ['lowpass', 'highpass', 'bandpass', 'notch'], ...N('freq', 'q'), slope: ['12', '24'], _mod: ['freq'] },
  eq: N('lowGain', 'lowFreq', 'midGain', 'midFreq', 'midQ', 'highGain', 'highFreq'),
  vowel: { ...N('vowel', 'size', 'resonance'), _mod: ['vowel'] },
  resonator: { ...N('freq', 'decay', 'count'), mode: ['harmonic', 'metallic', 'throat', 'pipe'], _mod: ['freq'] },
  subharm: { ...N('amount', 'cutoff'), octaves: ['-1', '-2', 'both'] },
  noise: { ...N('level', 'follow', 'tone'), color: ['white', 'pink', 'brown', 'rasp'] },
  width: N('width'),
  // fx-space
  compressor: N('threshold', 'ratio', 'attack', 'release', 'makeup'),
  gate: N('threshold', 'attack', 'hold', 'release'),
  limiter: N('ceiling', 'release'),
  transient: N('attack', 'sustain'),
  reverb: { character: ['room', 'hall', 'cave', 'crypt', 'metal'], ...N('size', 'decay', 'damping', 'predelay'), _space: true },
  reverseReverb: { ...N('decay', 'size', 'damping'), _space: true, _time: true },
  delay: { ...N('timeMs', 'feedback', 'tone'), pingpong: 'toggle', _space: true },
  convolution: { ir: ['throat', 'skull', 'pipe', 'culvert', 'gravel', 'flesh', 'sheet-metal', 'wood', 'sidechain'], ...N('length', 'brightness') },
  feedback: N('amount', 'delayMs', 'tone', 'drive'),
};
const paramIds = (spec) => Object.keys(spec).filter((k) => !k.startsWith('_'));

// ───────────────────────────────────────────── load modules (report missing effect files clearly)
const missingFiles = ['fx-spectral.js', 'fx-color.js', 'fx-space.js'].filter((f) => !existsSync(path.join(dsp, f)));
if (missingFiles.length) {
  console.log(`FAIL: effect file(s) not present yet: ${missingFiles.join(', ')}`);
  console.log('      registry.js imports all three statically, so the engine cannot load until they exist.');
  process.exit(1);
}
const load = (f) => import(pathToFileURL(path.join(dsp, f)).href);
let registry, engine, modulation, macros, variations, presets, wav, demo;
try {
  registry = await load('registry.js');
  engine = await load('engine.js');
  modulation = await load('modulation.js');
  macros = await load('macros.js');
  variations = await load('variations.js');
  presets = await load('presets.js');
  wav = await load('wav.js');
  demo = await load('demo.js');
} catch (err) {
  console.log('FAIL: could not import the DSP modules:\n', err);
  process.exit(1);
}
const { FX, CATEGORIES, defaults, fillParams } = registry;
const { renderCreature, FS } = engine;
const { CREATURE_PRESETS, CHAIN_PRESETS, newDoc } = presets;
const { MACROS, macroChain } = macros;
const { varyDoc } = variations;
const { encodeWav, decodeWav, resample } = wav;
const { demoTake } = demo;

const db = (x) => 20 * Math.log10(Math.max(x, 1e-10));
const peak = (a) => { let p = 0; for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > p) p = v; } return p; };
const rms = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / Math.max(1, a.length)); };
const finite = (a) => { for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; return true; };
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const clone = (x) => JSON.parse(JSON.stringify(x));
const errText = (r) => r.errors.map((e) => `${e.slotId}: ${e.message}`).join(' | ');

// ───────────────────────────────────────────── 1. registry vs contract
section('Registry vs contract');
{
  const missingFx = Object.keys(CONTRACT).filter((id) => !FX[id]);
  ok(missingFx.length === 0, `effect ids missing from the registry: ${missingFx.join(', ') || '-'}`);
  const problems = [];
  for (const id of Object.keys(CONTRACT)) {
    const def = FX[id];
    if (!def) continue;
    const spec = CONTRACT[id];
    const have = Object.fromEntries((def.params || []).map((p) => [p.id, p]));
    for (const pid of paramIds(spec)) {
      const p = have[pid];
      if (!p) { problems.push(`${id}.${pid} missing`); continue; }
      if (Array.isArray(spec[pid])) {
        if (p.type !== 'choice') problems.push(`${id}.${pid} should be a choice`);
        else for (const o of spec[pid]) if (!(p.options || []).includes(o)) problems.push(`${id}.${pid} lacks option '${o}'`);
      } else if (spec[pid] === 'toggle') {
        if (p.type !== 'toggle') problems.push(`${id}.${pid} should be a toggle`);
      } else if (!(typeof p.min === 'number' && typeof p.max === 'number' && typeof p.def === 'number')) {
        problems.push(`${id}.${pid} needs numeric min/max/def`);
      }
    }
    for (const pid of spec._mod || []) if (have[pid] && !have[pid].mod) problems.push(`${id}.${pid} is not marked mod:true`);
    if (!!spec._time !== !!def.changesTime) problems.push(`${id}.changesTime should be ${!!spec._time}`);
    if (!!spec._space !== !!def.space) problems.push(`${id}.space should be ${!!spec._space}`);
    if (!CATEGORIES.includes(def.category)) problems.push(`${id}.category '${def.category}' is not a known category`);
  }
  ok(problems.length === 0, `contract mismatches in effect files:\n        ${problems.join('\n        ')}`);
  const d = defaults('filter');
  ok(FX.filter ? d.type === 'lowpass' && typeof d.freq === 'number' : true, 'defaults(filter) returns filled params');
  ok(Object.keys(defaults('nope')).length === 0, 'defaults(unknown) is empty');
  if (FX.filter) {
    const p = fillParams(FX.filter, { freq: 1e9, type: 'bogus', slope: 24 });
    ok(p.freq === 20000 && p.type === 'lowpass' && p.slope === '24', 'fillParams clamps numbers, repairs choices, coerces numeric choice values');
  }
  console.log(`  ${Object.keys(FX).length} effects registered (${Object.keys(CONTRACT).length} required by the contract)`);
}

// ───────────────────────────────────────────── 2. presets are written against the contract
section('Preset static checks');
{
  const bad = [];
  const checkChain = (where, chain) => {
    const ids = new Set();
    for (const s of chain) {
      const spec = CONTRACT[s.type];
      if (!spec) { bad.push(`${where}: unknown effect '${s.type}'`); continue; }
      if (!s.id || ids.has(s.id)) bad.push(`${where}: slot id missing/duplicate '${s.id}'`);
      ids.add(s.id);
      for (const [k, v] of Object.entries(s.params || {})) {
        if (!(k in spec) || k.startsWith('_')) { bad.push(`${where}: ${s.type}.${k} is not a contract param`); continue; }
        if (Array.isArray(spec[k]) && !spec[k].includes(v)) bad.push(`${where}: ${s.type}.${k}='${v}' is not a contract option`);
        if (spec[k] === 'num' && typeof v !== 'number') bad.push(`${where}: ${s.type}.${k} must be a number`);
        if (spec[k] === 'toggle' && typeof v !== 'boolean') bad.push(`${where}: ${s.type}.${k} must be boolean`);
        const pd = FX[s.type] && (FX[s.type].params || []).find((p) => p.id === k);
        if (pd && typeof v === 'number' && (v < pd.min || v > pd.max)) bad.push(`${where}: ${s.type}.${k}=${v} outside [${pd.min}, ${pd.max}]`);
      }
      for (const m of s.mods || []) {
        if (!(spec._mod || []).includes(m.param)) bad.push(`${where}: mod on ${s.type}.${m.param}, which the contract does not mark mod`);
        if (!['lfo', 'env', 'rand', 'ramp'].includes(m.source)) bad.push(`${where}: mod source '${m.source}'`);
        if (!(Math.abs(m.depth) <= 1)) bad.push(`${where}: mod depth ${m.depth}`);
      }
      if (!(s.mix >= 0 && s.mix <= 1)) bad.push(`${where}: ${s.type} mix ${s.mix}`);
    }
  };
  const need = ['shambler', 'runner', 'crawler', 'behemoth', 'undead', 'demon-possession', 'whisperer', 'mutation', 'hellspawn'];
  for (const id of need) ok(CREATURE_PRESETS.some((p) => p.id === id), `creature preset '${id}' exists`);
  ok(CREATURE_PRESETS.length >= 12, `at least 12 creature presets (have ${CREATURE_PRESETS.length})`);
  ok(['shambler', 'runner', 'crawler', 'boss'].every((g, i) => CREATURE_PRESETS[i].gameType === g), 'first four presets map to shambler/runner/crawler/boss');
  for (const p of CREATURE_PRESETS) {
    const L = p.doc.layers;
    if (!(L.length >= 2 && L.length <= 4)) bad.push(`${p.id}: ${L.length} layers (want 2-4)`);
    if (!p.blurb || !p.name || !p.color || p.doc.takes.length) bad.push(`${p.id}: missing blurb/name/color or carries takes`);
    if (new Set(L.map((l) => l.id)).size !== L.length) bad.push(`${p.id}: duplicate layer ids`);
    L.forEach((l) => checkChain(`${p.id}/${l.name}`, l.chain));
    checkChain(`${p.id}/master`, p.doc.master.chain);
  }
  ok(CHAIN_PRESETS.length >= 14, `at least 14 chain presets (have ${CHAIN_PRESETS.length})`);
  for (const c of CHAIN_PRESETS) {
    if (!c.blurb || !c.name) bad.push(`chain ${c.id}: missing name/blurb`);
    checkChain(`chain:${c.id}`, c.chain);
  }
  for (const combo of [{ size: 1 }, { size: -1 }, { humanity: 0 }, { aggression: 1 }, { demonic: 1 }, { decay: 1 }, { instability: 1 }, { wetness: 1 }, { multiplicity: 1 }]) {
    checkChain(`macro ${JSON.stringify(combo)}`, macroChain(combo));
  }
  ok(bad.length === 0, `preset problems:\n        ${bad.join('\n        ')}`);
  ok(macroChain({ size: 0, humanity: 1, aggression: 0, demonic: 0, decay: 0, instability: 0, wetness: 0, multiplicity: 0 }).length === 0, 'neutral macros give an empty chain');
  ok(macroChain(undefined).length === 0 && macroChain({}).length === 0, 'missing macros are neutral');
  ok(MACROS.length === 8 && MACROS.every((m) => m.id && m.name && m.lo && m.hi && m.blurb && m.min < m.max), 'MACROS describes the eight controls');
  const d1 = newDoc('shambler'), d2 = newDoc('shambler'), blank = newDoc();
  ok(d1.id !== d2.id && d1.layers[0].id !== d2.layers[0].id && d1.layers[0].chain[0].id !== d2.layers[0].chain[0].id, 'newDoc gives fresh ids');
  ok(blank.layers.length === 1 && blank.layers[0].chain.length === 0 && blank.master.normalize === 'peak' && blank.version === 1, 'newDoc() is a clean one-layer doc');
  ok(CREATURE_PRESETS[0].doc.layers[0].id !== d1.layers[0].id, 'newDoc does not hand out the preset object');
}

// ───────────────────────────────────────────── 3. demo takes
section('Demo takes');
const KINDS = ['growl', 'moan', 'scream', 'breath', 'clicks'];
const takes = {};
for (const k of KINDS) {
  const t0 = performance.now();
  const t = demoTake(k, 1);
  takes[k] = t;
  const dur = t.L.length / FS;
  ok(finite(t.L) && finite(t.R) && t.L.length === t.R.length, `${k}: finite stereo buffer`);
  ok(dur >= 1 && dur <= 3.2, `${k}: duration ${dur.toFixed(2)} s within 1-3 s`);
  ok(peak(t.L) > 0.3 && peak(t.L) <= 1, `${k}: sensible level (peak ${db(peak(t.L)).toFixed(1)} dB)`);
  ok(same(demoTake(k, 1).L, t.L), `${k}: same seed → identical`);
  ok(!same(demoTake(k, 2).L, t.L), `${k}: different seed → different`);
  console.log(`  ${k.padEnd(7)} ${dur.toFixed(2)} s  peak ${db(peak(t.L)).toFixed(1)} dB  rms ${db(rms(t.L)).toFixed(1)} dB  (${(performance.now() - t0).toFixed(0)} ms)`);
}
const audioFor = (k) => ({ take: takes[k], pinned: {} });

// ───────────────────────────────────────────── 4. every preset × every take
section('Creature presets × demo takes');
function checkRender(label, r, doc, takeLen, { expectErrors = false } = {}) {
  const target = doc.master.normalize === 'off' ? 0 : doc.master.targetDb;
  let good = true;
  good = ok(r.L instanceof Float32Array && r.R instanceof Float32Array && r.L.length === r.R.length && r.fs === FS, `${label}: stereo Float32 at 48k`) && good;
  good = ok(r.L.buffer !== r.R.buffer, `${label}: L and R are separate buffers (transferable)`) && good;
  good = ok(finite(r.L) && finite(r.R), `${label}: no NaN/Infinity`) && good;
  const pk = db(Math.max(peak(r.L), peak(r.R)));
  good = ok(pk <= target + 0.1, `${label}: peak ${pk.toFixed(2)} dB ≤ target ${target} + 0.1`) && good;
  good = ok(pk > target - 3, `${label}: peak ${pk.toFixed(2)} dB is near target ${target}`) && good;
  good = ok(db(rms(r.L)) > -50, `${label}: not silent (rms ${db(rms(r.L)).toFixed(1)} dB)`) && good;
  const dur = r.L.length / FS, tdur = takeLen / FS;
  good = ok(dur > 0.15 && dur < tdur * 2.5 + 8, `${label}: duration ${dur.toFixed(2)} s sensible for a ${tdur.toFixed(2)} s take`) && good;
  good = ok(Math.abs(r.stats.dur - dur) < 1e-6 && Math.abs(r.stats.peakDb - pk) < 0.01 && Number.isFinite(r.stats.rmsDb) && Number.isFinite(r.stats.lufs), `${label}: stats are consistent`) && good;
  good = ok(r.dryPeaks instanceof Float32Array && r.dryPeaks.length === 1200, `${label}: dryPeaks has 600 columns`) && good;
  if (!expectErrors) good = ok(r.errors.length === 0, `${label}: effect errors → ${errText(r)}`) && good;
  if (doc.master.mono) good = ok(same(r.L, r.R), `${label}: mono fold gives L = R`) && good;
  return good;
}
function checkStems(label, r, layerIds) {
  ok(Object.keys(r.stems).length === layerIds.length && layerIds.every((id) => r.stems[id]), `${label}: one stem per audible layer`);
  for (const id of layerIds) {
    const s = r.stems[id];
    if (!s) continue;
    ok(s.peaks instanceof Float32Array && s.peaks.length === 1200 && finite(s.peaks) && Number.isFinite(s.peakDb) && Number.isFinite(s.rmsDb) && s.rmsDb <= s.peakDb, `${label}: stem ${id} has 600 finite min/max columns and levels`);
    let any = false;
    for (let c = 0; c < 600; c++) { if (s.peaks[2 * c] > s.peaks[2 * c + 1]) { any = null; break; } if (s.peaks[2 * c + 1] - s.peaks[2 * c] > 1e-6) any = true; }
    ok(any === true, `${label}: stem ${id} is non-empty with min ≤ max`);
  }
}

mkdirSync(RENDER_DIR, { recursive: true });
const slow = [];
const growlRenders = {};
const slotCost = new Map();
for (const p of CREATURE_PRESETS) {
  const times = [];
  for (const k of KINDS) {
    const t0 = performance.now();
    let r;
    try { r = renderCreature(p.doc, audioFor(k), { seed: 1 }); } catch (err) { ok(false, `${p.id}/${k}: renderCreature threw: ${err.stack || err}`); continue; }
    const ms = performance.now() - t0;
    times.push(ms);
    const label = `${p.id}/${k}`;
    checkRender(label, r, p.doc, takes[k].L.length);
    checkStems(label, r, p.doc.layers.filter((l) => !l.mute).map((l) => l.id));
    if (k === 'growl') {
      growlRenders[p.id] = r;
      const per2s = (ms * 2) / (takes.growl.L.length / FS);
      if (per2s > 3000) slow.push(`${p.id}: ${ms.toFixed(0)} ms for the ${(takes.growl.L.length / FS).toFixed(2)} s growl (${per2s.toFixed(0)} ms per 2 s)`);
      for (const t of r.timings) { const c = slotCost.get(t.type) || { ms: 0, n: 0 }; c.ms += t.ms; c.n++; slotCost.set(t.type, c); }
      try {
        writeFileSync(path.join(RENDER_DIR, `${p.id}__growl.wav`), Buffer.from(encodeWav(r.L, r.R, FS, { bits: 16, mono: !!p.doc.master.mono })));
      } catch (err) { warnings.push(`could not write ${p.id}__growl.wav: ${err.message}`); }
    }
  }
  const g = growlRenders[p.id];
  console.log(`  ${p.name.padEnd(18)} growl ${String(times[0] ? times[0].toFixed(0) : '-').padStart(5)} ms | all takes ${times.map((t) => t.toFixed(0)).join('/')} ms | out ${g ? g.stats.dur.toFixed(2) : '?'} s  ${g ? g.stats.lufs.toFixed(1) : '?'} LUFS`);
}
try {
  writeFileSync(path.join(RENDER_DIR, '_raw__growl.wav'), Buffer.from(encodeWav(takes.growl.L, takes.growl.R, FS, { bits: 16, mono: true })));
  for (const k of KINDS) writeFileSync(path.join(RENDER_DIR, `_raw__${k}.wav`), Buffer.from(encodeWav(takes[k].L, takes[k].R, FS, { bits: 16, mono: true })));
  console.log(`  WAVs written to ${RENDER_DIR}`);
} catch (err) { warnings.push(`could not write raw takes: ${err.message}`); }
for (const s of slow) warnings.push(`SLOW preset (> 3 s per 2 s take): ${s}`);
{
  const rows = [...slotCost].map(([type, c]) => [type, c.ms / c.n, c.n]).sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log('  slowest effects on the growl (avg ms per use): ' + rows.map(([t, ms, n]) => `${t} ${ms.toFixed(0)}×${n}`).join(', '));
}

// ───────────────────────────────────────────── 5. chain presets
section('Chain presets');
{
  const times = [];
  for (const c of CHAIN_PRESETS) {
    const doc = newDoc();
    doc.layers[0].chain = clone(c.chain);
    const t0 = performance.now();
    const r = renderCreature(doc, audioFor('growl'), { seed: 1 });
    times.push(`${c.id} ${(performance.now() - t0).toFixed(0)}`);
    checkRender(`chain:${c.id}`, r, doc, takes.growl.L.length);
  }
  console.log('  ms: ' + times.join(', '));
}

// ───────────────────────────────────────────── 6. determinism, seeds, variation
section('Determinism / seeds / variation');
{
  for (const p of CREATURE_PRESETS) {
    const a = growlRenders[p.id];
    if (!a) continue;
    const b = renderCreature(p.doc, audioFor('growl'), { seed: 1 });
    ok(same(a.L, b.L) && same(a.R, b.R), `${p.id}: same seed → identical samples`);
    const v = renderCreature(p.doc, audioFor('growl'), { seed: 1, variation: 0.6 });
    checkRender(`${p.id}/variation`, v, p.doc, takes.growl.L.length);
    ok(!same(a.L, v.L), `${p.id}: variation 0.6 → different samples`);
    const v2 = renderCreature(p.doc, audioFor('growl'), { seed: 1, variation: 0.6 });
    ok(same(v.L, v2.L), `${p.id}: variation is deterministic per seed`);
    const v3 = renderCreature(p.doc, audioFor('growl'), { seed: 2, variation: 0.6 });
    ok(!same(v.L, v3.L), `${p.id}: variation with another seed → different`);
  }
  // seeds: a preset with seeded randomness must change with the seed; one slot's edit must not reshuffle another's
  const crawler = CREATURE_PRESETS.find((p) => p.id === 'crawler');
  const s2 = renderCreature(crawler.doc, audioFor('growl'), { seed: 2 });
  ok(!same(growlRenders.crawler.L, s2.L), 'crawler: different seed → different samples');
  const solo1 = renderCreature(crawler.doc, audioFor('growl'), { seed: 1, soloLayerId: crawler.doc.layers[1].id });
  const edited = clone(crawler.doc);
  edited.layers[0].chain[4].params.drive = 20;   // edit a slot on another layer
  edited.layers[0].chain.splice(1, 1);            // and remove one
  const solo2 = renderCreature(edited, audioFor('growl'), { seed: 1, soloLayerId: crawler.doc.layers[1].id });
  ok(same(solo1.L, solo2.L), 'editing/removing slots on one layer leaves the randomness of another layer untouched');

  // varyDoc itself
  const src = CREATURE_PRESETS.find((p) => p.id === 'demon-possession').doc;
  const before = JSON.stringify(src);
  const v = varyDoc(src, 1, 7);
  ok(JSON.stringify(src) === before, 'varyDoc does not mutate its input');
  ok(JSON.stringify(varyDoc(src, 0, 7)) === before, 'varyDoc(amount 0) is an exact copy');
  ok(JSON.stringify(varyDoc(src, 1, 7)) === JSON.stringify(v) && JSON.stringify(varyDoc(src, 1, 8)) !== JSON.stringify(v), 'varyDoc is deterministic per seed');
  let maxPitch = 0, maxFormant = 0, maxGain = 0, touchedChoice = false, outOfRange = false, changed = 0;
  src.layers.forEach((l, i) => {
    const vl = v.layers[i];
    maxGain = Math.max(maxGain, Math.abs(vl.gainDb - l.gainDb));
    if (vl.delayMs < 0 || Math.abs(vl.delayMs - l.delayMs) > 4.01) outOfRange = true;
    if (vl.id !== l.id || vl.mute !== l.mute || vl.source !== l.source) touchedChoice = true;
    l.chain.forEach((s, k) => {
      const vs = vl.chain[k], def = FX[s.type];
      if (vs.id !== s.id || vs.type !== s.type || vs.mix !== s.mix || vs.on !== s.on) touchedChoice = true;
      for (const pd of def.params) {
        const a = s.params[pd.id] ?? pd.def, b = vs.params[pd.id];
        if (pd.type === 'choice' || pd.type === 'toggle') { if (b !== undefined && b !== a) touchedChoice = true; continue; }
        if (!(b >= pd.min && b <= pd.max)) outOfRange = true;
        if (b !== a) changed++;
        if (s.type === 'pitch' && pd.id === 'semitones') maxPitch = Math.max(maxPitch, Math.abs(b - a));
        if (s.type === 'formant' && pd.id === 'shift') maxFormant = Math.max(maxFormant, Math.abs(b - a));
      }
    });
  });
  ok(!touchedChoice, 'varyDoc never touches ids, toggles, choices, mix or mute');
  ok(!outOfRange, 'varyDoc keeps every value inside its range');
  ok(changed > 8, `varyDoc changes numeric params (${changed} changed)`);
  ok(maxPitch > 0 && maxPitch <= 2.001, `pitch jitter ≤ 2 st (max ${maxPitch.toFixed(2)})`);
  ok(maxFormant > 0 && maxFormant <= 1.501, `formant jitter ≤ 1.5 st (max ${maxFormant.toFixed(2)})`);
  ok(maxGain > 0 && maxGain <= 2.001, `layer gain jitter ≤ 2 dB (max ${maxGain.toFixed(2)})`);
  // many seeds stay in bounds
  let worstPitch = 0;
  for (let s = 0; s < 200; s++) {
    const d = varyDoc(src, 1, s);
    d.layers.forEach((l, i) => l.chain.forEach((sl, k) => {
      if (sl.type === 'pitch') worstPitch = Math.max(worstPitch, Math.abs(sl.params.semitones - src.layers[i].chain[k].params.semitones));
    }));
  }
  ok(worstPitch <= 2.001 && worstPitch > 1.2, `over 200 seeds pitch jitter spans up to about ±2 st (max ${worstPitch.toFixed(2)})`);
}

// ───────────────────────────────────────────── 7. macros
section('Macro sweep');
{
  const base = newDoc();
  const ref = renderCreature(base, audioFor('growl'), { seed: 1 });
  const times = [];
  const sweep = [];
  for (const m of MACROS) {
    if (m.id === 'size') sweep.push([m.id, 0.3], [m.id, 1], [m.id, -0.3], [m.id, -1]);
    else if (m.id === 'humanity') sweep.push([m.id, 0.7], [m.id, 0]);
    else sweep.push([m.id, 0.3], [m.id, 1]);
  }
  for (const [id, v] of sweep) {
    const doc = clone(base);
    doc.macros[id] = v;
    const t0 = performance.now();
    const r = renderCreature(doc, audioFor('growl'), { seed: 1 });
    times.push(`${id}=${v} ${(performance.now() - t0).toFixed(0)}`);
    checkRender(`macro ${id}=${v}`, r, doc, takes.growl.L.length);
    ok(!same(r.L, ref.L), `macro ${id}=${v}: changes the sound`);
    const dry = renderCreature(doc, audioFor('growl'), { seed: 1, dry: true });
    checkRender(`macro ${id}=${v} (dry)`, dry, doc, takes.growl.L.length);
  }
  const all = clone(base);
  Object.assign(all.macros, { size: 0.6, humanity: 0.4, aggression: 0.7, demonic: 0.6, decay: 0.5, instability: 0.5, wetness: 0.6, multiplicity: 0.6 });
  const t0 = performance.now();
  const r = renderCreature(all, audioFor('scream'), { seed: 3, variation: 0.5 });
  times.push(`all-at-once ${(performance.now() - t0).toFixed(0)}`);
  checkRender('all macros together', r, all, takes.scream.L.length);
  console.log('  ms: ' + times.join(', '));
}

// ───────────────────────────────────────────── 8. mute / solo / dry / bypass / skipMaster
section('Mute / solo / dry / bypass');
{
  const p = CREATURE_PRESETS.find((x) => x.id === 'behemoth');
  const full = growlRenders.behemoth;
  const [a, b, c] = p.doc.layers.map((l) => l.id);

  const muted = clone(p.doc); muted.layers[1].mute = true;
  const rm = renderCreature(muted, audioFor('growl'), { seed: 1 });
  checkRender('mute', rm, muted, takes.growl.L.length);
  ok(!rm.stems[b] && rm.stems[a] && rm.stems[c], 'muted layer has no stem, the others do');
  ok(!same(rm.L, full.L), 'muting a layer changes the mix');

  const soloed = clone(p.doc); soloed.layers[2].solo = true; soloed.layers[0].mute = true;
  const rs = renderCreature(soloed, audioFor('growl'), { seed: 1 });
  checkRender('solo', rs, soloed, takes.growl.L.length);
  ok(Object.keys(rs.stems).length === 1 && rs.stems[c], 'solo leaves only the soloed layer');

  const rsl = renderCreature(p.doc, audioFor('growl'), { seed: 1, soloLayerId: c });
  ok(Object.keys(rsl.stems).length === 1 && rsl.stems[c] && same(rsl.L, rs.L), 'opts.soloLayerId matches layer.solo');
  const rsl2 = renderCreature(muted, audioFor('growl'), { seed: 1, soloLayerId: b });
  ok(Object.keys(rsl2.stems).length === 1 && rsl2.stems[b], 'opts.soloLayerId overrides mute');

  const dry = renderCreature(p.doc, audioFor('growl'), { seed: 1, dry: true });
  checkRender('dry', dry, p.doc, takes.growl.L.length);
  ok(!same(dry.L, full.L), 'dry render (space effects skipped) differs from the wet one');
  ok(dry.L.length <= full.L.length, `dry render is not longer than the wet one (${dry.L.length} vs ${full.L.length})`);
  ok(!dry.timings.some((t) => FX[t.type] && FX[t.type].space), 'no space effect ran in the dry render');
  const noSpace = clone(p.doc); noSpace.master.chain = noSpace.master.chain.filter((s) => !FX[s.type].space);
  ok(same(renderCreature(noSpace, audioFor('growl'), { seed: 1 }).L, dry.L), 'dry render equals the doc with its space effects removed');

  const by = renderCreature(p.doc, audioFor('growl'), { seed: 1, bypass: true });
  checkRender('bypass', by, p.doc, takes.growl.L.length);
  ok(Object.keys(by.stems).length === 0 && by.timings.length === 0, 'bypass runs no layers and no effects');
  // bypass = the raw take, trimmed and normalised: must correlate ~1 with the take at the trim offset
  {
    const t = takes.growl.L, off = Math.round(by.stats.trimStart * FS);
    let sxy = 0, sxx = 0, syy = 0;
    const from = 2400, to = by.L.length - 4800;
    for (let i = from; i < to; i++) { const x = t[i + off], y = by.L[i]; sxy += x * y; sxx += x * x; syy += y * y; }
    const corr = sxy / Math.sqrt(sxx * syy);
    ok(corr > 0.999, `bypass output is the raw take (correlation ${corr.toFixed(5)})`);
    ok(by.L.length < t.length && by.stats.trimStart > 0.02, `bypass trimmed the silence (${t.length} → ${by.L.length} samples, start ${by.stats.trimStart.toFixed(3)} s)`);
  }

  const sm = renderCreature(p.doc, audioFor('growl'), { seed: 1, skipMaster: true });
  checkRender('skipMaster', sm, p.doc, takes.growl.L.length);
  ok(!sm.timings.some((t) => String(t.slotId).startsWith('M-')) && !same(sm.L, full.L), 'skipMaster leaves the master chain out');

  // output stage options
  const st = clone(p.doc); st.master.mono = false; st.layers[1].pan = -0.8; st.layers[2].pan = 0.8;
  const rst = renderCreature(st, audioFor('growl'), { seed: 1 });
  checkRender('stereo', rst, st, takes.growl.L.length);
  ok(!same(rst.L, rst.R), 'mono:false with panned layers gives a stereo result');
  const off = clone(p.doc); off.master.normalize = 'off'; off.master.gainDb = -12;
  const roff = renderCreature(off, audioFor('growl'), { seed: 1 });
  ok(finite(roff.L) && roff.stats.peakDb <= -0.05, `normalize:'off' is still protected by the limiter (peak ${roff.stats.peakDb.toFixed(2)} dB)`);
  const hot = clone(p.doc); hot.master.normalize = 'off'; hot.master.gainDb = 30;
  const rhot = renderCreature(hot, audioFor('growl'), { seed: 1 });
  ok(finite(rhot.L) && rhot.stats.peakDb <= 0, `+30 dB into the safety limiter stays ≤ 0 dBFS (peak ${rhot.stats.peakDb.toFixed(2)} dB)`);
  const quiet = clone(p.doc); quiet.master.targetDb = -6; quiet.master.fadeOutMs = 200; quiet.master.fadeInMs = 50;
  const rq = renderCreature(quiet, audioFor('growl'), { seed: 1 });
  checkRender('target -6', rq, quiet, takes.growl.L.length);
  ok(Math.abs(rq.L[0]) < 1e-4 && Math.abs(rq.L[rq.L.length - 1]) < 1e-4, 'fades bring both ends to silence');
  // a layer that prepends a pre-roll (reverse reverb) must not drift against the other layers
  if (FX.reverseReverb && typeof FX.reverseReverb.preroll === 'function') {
    const mk = (two) => {
      const d = newDoc();
      d.master = { ...d.master, trim: false, normalize: 'off', mono: false, fadeInMs: 0, fadeOutMs: 0, gainDb: -12 };
      d.layers[0].chain = [{ id: 'rr', type: 'reverseReverb', on: true, mix: 1, params: { decay: 0.5, swell: 0, keepDry: true }, mods: [] }];
      if (two) d.layers.push({ ...clone(d.layers[0]), id: 'plain', name: 'Plain', chain: [] });
      return d;
    };
    const one = renderCreature(mk(false), audioFor('growl'), { seed: 1 });
    const two = renderCreature(mk(true), audioFor('growl'), { seed: 1 });
    let err = 0; const n = Math.min(one.L.length, two.L.length);
    for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(two.L[i] - 2 * one.L[i]));
    ok(one.L.length === two.L.length && err < 1e-4, `layers stay aligned with a pre-rolling layer (max deviation ${err.toExponential(1)})`);
    const dryRun = renderCreature(mk(true), audioFor('growl'), { seed: 1, dry: true });
    ok(dryRun.L.length === takes.growl.L.length, 'no pre-roll compensation when the pre-rolling effect is skipped (dry)');
  }
  const noTrim = clone(p.doc); noTrim.master.trim = false; noTrim.master.chain = [];
  const rnt = renderCreature(noTrim, audioFor('growl'), { seed: 1, dry: true });
  ok(rnt.L.length >= takes.growl.L.length, 'trim:false keeps the full length');
}

// ───────────────────────────────────────────── 9. failure isolation
section('Failure isolation');
{
  FX.__boom = { name: 'Boom', category: 'Texture', params: [], process() { throw new Error('kaboom'); } };
  FX.__nan = { name: 'NaN', category: 'Texture', params: [], process(buf) { buf.L[10] = NaN; return buf; } };
  FX.__junk = { name: 'Junk', category: 'Texture', params: [], process() { return { L: [1, 2, 3] }; } };
  const p = CREATURE_PRESETS.find((x) => x.id === 'shambler');
  const doc = clone(p.doc);
  doc.layers[0].chain.splice(2, 0, { id: 'boom1', type: '__boom', on: true, mix: 1, params: {}, mods: [] });
  doc.layers[1].chain.unshift({ id: 'nan1', type: '__nan', on: true, mix: 0.5, params: {}, mods: [] });
  doc.layers[2].chain.push({ id: 'ghost1', type: 'doesNotExist', on: true, mix: 1, params: {}, mods: [] });
  doc.master.chain.unshift({ id: 'junk1', type: '__junk', on: true, mix: 1, params: {}, mods: [] });
  let r;
  try { r = renderCreature(doc, audioFor('growl'), { seed: 1 }); } catch (err) { ok(false, `a failing effect killed the render: ${err}`); }
  if (r) {
    checkRender('with failing effects', r, doc, takes.growl.L.length, { expectErrors: true });
    const ids = r.errors.map((e) => e.slotId).sort().join(',');
    ok(ids === 'boom1,ghost1,junk1,nan1', `errors name exactly the failing slots (got ${ids})`);
    ok(r.errors.every((e) => typeof e.message === 'string' && e.message.length > 0), 'every error carries a message');
    ok(same(r.L, growlRenders.shambler.L), 'failing slots pass the audio through untouched (render identical to the clean doc)');
  }
  delete FX.__boom; delete FX.__nan; delete FX.__junk;

  // degenerate inputs
  const p2 = CREATURE_PRESETS.find((x) => x.id === 'runner');
  const tiny = { L: new Float32Array(100).fill(0.2), R: new Float32Array(100).fill(0.2) };
  for (const [name, take] of [['100-sample take', tiny], ['silent take', { L: new Float32Array(24000), R: new Float32Array(24000) }], ['empty take', { L: new Float32Array(0), R: new Float32Array(0) }]]) {
    let rr;
    try { rr = renderCreature(p2.doc, { take, pinned: {} }, { seed: 1 }); } catch (err) { ok(false, `${name}: threw ${err.stack || err}`); continue; }
    ok(finite(rr.L) && finite(rr.R) && rr.L.length === rr.R.length, `${name}: renders without NaN`);
    ok(rr.errors.length === 0, `${name}: no effect errors → ${errText(rr)}`);
  }
  // recording level must not change the character: a take 26 dB quieter renders the same sound
  {
    const q = { L: takes.growl.L.map((v) => v * 0.05), R: takes.growl.R.map((v) => v * 0.05) };
    const loud = growlRenders.runner, soft = renderCreature(p2.doc, { take: q, pinned: {} }, { seed: 1 });
    let err = 0; const n = Math.min(loud.L.length, soft.L.length);
    for (let i = 0; i < n; i++) err = Math.max(err, Math.abs(loud.L[i] - soft.L[i]));
    ok(Math.abs(loud.L.length - soft.L.length) < 64 && err < 2e-3, `a take 26 dB quieter gives the same render (max diff ${err.toExponential(1)})`);
    const off = clone(p2.doc); off.master.normalize = 'off';
    const a = renderCreature(off, { take: q, pinned: {} }, { seed: 1 }), b = renderCreature(off, audioFor('growl'), { seed: 1 });
    ok(Math.abs((b.stats.rmsDb - a.stats.rmsDb) - 26.02) < 1.5, `normalize:'off' keeps the recording's own level (${(b.stats.rmsDb - a.stats.rmsDb).toFixed(1)} dB apart)`);
  }
  let r0;
  try { r0 = renderCreature({}, { take: takes.clicks }, {}); ok(finite(r0.L), 'an empty doc renders (silence or passthrough) without throwing'); } catch (err) { ok(false, `empty doc threw: ${err}`); }
  try { renderCreature(null, null, undefined); ok(true, 'null inputs do not throw'); } catch (err) { ok(false, `null inputs threw: ${err}`); }
}

// ───────────────────────────────────────────── 10. pinned sources: loop + follow + sidechain
section('Pinned sources');
{
  const doc = newDoc();
  const crunch = demoTake('clicks', 9);
  const short = { L: crunch.L.slice(4000, 16000), R: crunch.R.slice(4000, 16000) };
  doc.layers.push({ ...clone(doc.layers[0]), id: 'pin', name: 'Foley', source: 'crunch', loop: true, follow: 0, chain: [] });
  doc.layers[0].mute = true;
  doc.master.trim = false; doc.master.normalize = 'off'; doc.master.mono = false;
  const audio = { take: takes.growl, pinned: { crunch: short } };
  const looped = renderCreature(doc, audio, { seed: 1 });
  ok(looped.errors.length === 0 && looped.L.length === takes.growl.L.length, `looped pinned source fills the take length (${looped.L.length} vs ${takes.growl.L.length})`);
  const tailRms = rms(looped.L.subarray(looped.L.length - 30000, looped.L.length - 6000));
  ok(tailRms > 1e-3, 'looped source is still sounding near the end of the take');

  const one = clone(doc); one.layers[1].loop = false;
  const once = renderCreature(one, audio, { seed: 1 });
  ok(rms(once.L.subarray(short.L.length + 1000, short.L.length + 20000)) < 1e-4, 'without loop the pinned source plays once');

  const fol = clone(doc); fol.layers[1].follow = 1;
  const followed = renderCreature(fol, audio, { seed: 1 });
  // the growl take starts with 60 ms of silence: with follow = 1 the pinned sound must be gone there
  const head = (r) => rms(r.L.subarray(200, 2400));
  ok(head(looped) > 1e-3 && head(followed) < head(looped) * 0.05, `follow=1 shapes the pinned sound with the take envelope (head ${db(head(looped)).toFixed(1)} → ${db(head(followed)).toFixed(1)} dB)`);
  const half = clone(doc); half.layers[1].follow = 0.5;
  const hf = head(renderCreature(half, audio, { seed: 1 }));
  ok(hf > head(followed) && hf < head(looped), 'follow=0.5 sits between untouched and fully shaped');

  const miss = clone(doc); miss.layers[1].source = 'not-loaded'; miss.layers[0].mute = false;
  const rmiss = renderCreature(miss, audio, { seed: 1 });
  ok(rmiss.errors.length === 1 && /not-loaded/.test(rmiss.errors[0].message) && rms(rmiss.L) > 1e-3, 'a missing pinned recording is reported and the other layers still render');

  // sidechain reaches the effect
  let got = null;
  FX.__probe = { name: 'Probe', category: 'Texture', params: [], process(buf, p, ctx) { got = ctx; return buf; } };
  const sc = newDoc();
  sc.layers[0].chain = [{ id: 'probe1', type: '__probe', on: true, mix: 1, params: {}, sidechain: 'crunch', mods: [] }];
  renderCreature(sc, audio, { seed: 5 });
  ok(got && got.fs === FS && typeof got.rand === 'function' && got.sidechain && got.sidechain.L.length === short.L.length && got.mod && typeof got.mod === 'object', 'ctx carries fs, rand, mod and the sidechain buffer');
  const r1 = got.rand();
  renderCreature(sc, audio, { seed: 5 });
  ok(got.rand() === r1, 'ctx.rand is reproducible per seed + slot');
  renderCreature(sc, audio, { seed: 6 });
  ok(got.rand() !== r1, 'ctx.rand changes with the seed');
  delete FX.__probe;
}

// ───────────────────────────────────────────── 11. modulation
section('Modulation');
{
  const { buildMods, seededRand } = modulation;
  const def = { params: [
    { id: 'freq', min: 20, max: 20000, def: 1000, mod: true, curve: 'log' },
    { id: 'amt', min: 0, max: 10, def: 5, mod: true, curve: 'lin' },
    { id: 'fixed', min: 0, max: 1, def: 0.5 },
    { id: 'kind', type: 'choice', options: ['a', 'b'], def: 'a', mod: true },
  ] };
  const n = FS;
  const input = { L: new Float32Array(n), R: new Float32Array(n) };
  for (let i = 0; i < n; i++) input.L[i] = input.R[i] = Math.sin(i * 0.05) * (i < n / 2 ? 0.1 : 0.8);
  const p = { freq: 1000, amt: 5, fixed: 0.5, kind: 'a' };
  const rnd = () => seededRand(1, 'slot', 'mod');
  const range = (a) => { let lo = Infinity, hi = -Infinity; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };

  ok(Object.keys(buildMods(def, p, [], input, FS, rnd())).length === 0, 'no mods → {}');
  const m1 = buildMods(def, p, [{ param: 'freq', source: 'lfo', shape: 'sine', rate: 2, depth: 0.1 }], input, FS, rnd());
  const [lo, hi] = range(m1.freq);
  const f = Math.pow(1000, 0.1);
  ok(m1.freq.length === n && Math.abs(hi / 1000 - f) < 0.01 && Math.abs(1000 / lo - f) < 0.01, `log param is modulated in log space (${lo.toFixed(0)}..${hi.toFixed(0)} Hz, expected ×/÷${f.toFixed(2)})`);
  const m2 = buildMods(def, p, [{ param: 'amt', source: 'lfo', shape: 'square', rate: 3, depth: 0.2 }], input, FS, rnd());
  const [lo2, hi2] = range(m2.amt);
  ok(Math.abs(lo2 - 3) < 1e-4 && Math.abs(hi2 - 7) < 1e-4, `linear depth is a fraction of the range (${lo2}..${hi2})`);
  const m3 = buildMods(def, p, [{ param: 'amt', source: 'lfo', shape: 'saw', rate: 5, depth: 1 }], input, FS, rnd());
  const [lo3, hi3] = range(m3.amt);
  ok(lo3 >= 0 && hi3 <= 10 && lo3 === 0 && hi3 === 10, 'values are clamped to min/max');
  const m4 = buildMods(def, p, [{ param: 'amt', source: 'ramp', depth: 0.5 }], input, FS, rnd());
  ok(Math.abs(m4.amt[0] - 5) < 1e-6 && Math.abs(m4.amt[n - 1] - 10) < 1e-4, 'ramp runs 0→1 across the clip');
  const m5 = buildMods(def, p, [{ param: 'amt', source: 'env', depth: 0.4, attack: 5, release: 50 }], input, FS, rnd());
  ok(m5.amt[n / 4] < 6 && m5.amt[n - 100] > 8.5, `env follows the input loudness (${m5.amt[n / 4].toFixed(2)} quiet, ${m5.amt[n - 100].toFixed(2)} loud)`);
  for (const shape of ['sine', 'tri', 'square', 'saw', 'sh']) {
    const m = buildMods(def, p, [{ param: 'amt', source: 'lfo', shape, rate: 7, depth: 0.3 }], input, FS, rnd());
    const [a, b] = range(m.amt);
    ok(finite(m.amt) && a >= 2 - 1e-4 && b <= 8 + 1e-4 && b - a > 1, `lfo '${shape}' stays in range and moves (${a.toFixed(2)}..${b.toFixed(2)})`);
  }
  const r1 = buildMods(def, p, [{ param: 'amt', source: 'rand', rate: 4, depth: 0.3 }], input, FS, rnd());
  const r2 = buildMods(def, p, [{ param: 'amt', source: 'rand', rate: 4, depth: 0.3 }], input, FS, rnd());
  const r3 = buildMods(def, p, [{ param: 'amt', source: 'rand', rate: 4, depth: 0.3 }], input, FS, seededRand(2, 'slot', 'mod'));
  let maxStep = 0; for (let i = 1; i < n; i++) maxStep = Math.max(maxStep, Math.abs(r1.amt[i] - r1.amt[i - 1]));
  ok(same(r1.amt, r2.amt) && !same(r1.amt, r3.amt), 'rand source is seeded');
  ok(maxStep < 0.01 && range(r1.amt)[1] - range(r1.amt)[0] > 1, `rand source is smooth (max step ${maxStep.toExponential(1)})`);
  const none = buildMods(def, p, [{ param: 'fixed', source: 'lfo', rate: 1, depth: 0.5 }, { param: 'kind', source: 'lfo', rate: 1, depth: 0.5 }, { param: 'nope', source: 'lfo', depth: 1 }, { param: 'amt', source: 'weird', depth: 0 }], input, FS, rnd());
  ok(Object.keys(none).length === 0, 'non-modulatable / unknown params are ignored');
  const two = buildMods(def, p, [{ param: 'amt', source: 'ramp', depth: 0.2 }, { param: 'amt', source: 'ramp', depth: 0.2 }], input, FS, rnd());
  ok(Math.abs(two.amt[n - 1] - 9) < 1e-4, 'several mods on one param add up');
}

// ───────────────────────────────────────────── 12. WAV
section('WAV encode / decode');
{
  const r = growlRenders.shambler;
  const st = { L: takes.scream.L, R: takes.moan.L.slice(0, takes.scream.L.length) };
  const n = st.L.length;
  const maxErr = (a, b) => { let e = 0; for (let i = 0; i < a.length; i++) e = Math.max(e, Math.abs(a[i] - b[i])); return e; };
  for (const [bits, tol] of [[16, 1 / 32767 * 0.51 + 1e-6], [24, 1 / 8388607 * 0.51 + 1e-7], [32, 0]]) {
    const enc = encodeWav(st.L, st.R, FS, { bits });
    const dec = decodeWav(enc);
    ok(enc instanceof ArrayBuffer && dec.fs === FS && dec.L.length === n && dec.R.length === n, `${bits}-bit: round trip keeps length/rate`);
    const e = Math.max(maxErr(dec.L, st.L), maxErr(dec.R, st.R));
    ok(e <= tol + 2e-5, `${bits}-bit: round trip error ${e.toExponential(2)} within quantisation`);
    const v = new DataView(enc);
    ok(v.getUint16(22, true) === 2 && v.getUint16(34, true) === bits && v.getUint16(20, true) === (bits === 32 ? 3 : 1) && v.getUint32(4, true) === enc.byteLength - 8, `${bits}-bit: header fields are right`);
  }
  const mono = decodeWav(encodeWav(st.L, st.R, FS, { bits: 24, mono: true }));
  let e = 0; for (let i = 0; i < n; i++) e = Math.max(e, Math.abs(mono.L[i] - (st.L[i] + st.R[i]) / 2));
  ok(mono.L.length === n && same(mono.L, mono.R) && e < 1e-6, 'mono option writes one channel = (L+R)/2 and decodes to L = R');
  ok(new DataView(encodeWav(st.L, st.R, FS, { mono: true })).getUint16(22, true) === 1, 'mono file has one channel; default is 16-bit');
  const d16 = decodeWav(encodeWav(r.L, r.R, FS, {}));
  ok(Math.abs(db(peak(d16.L)) - r.stats.peakDb) < 0.01, 'a rendered file decodes at the same peak');

  // resampling: 44.1k / 22.05k / 96k sine → 48k keeps frequency and level, and rejects aliasing
  for (const rate of [44100, 22050, 96000, 8000]) {
    const len = rate, f0 = 1000;
    const x = new Float32Array(len);
    for (let i = 0; i < len; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * f0 * i) / rate);
    const hdr = new DataView(encodeWav(x, x, rate, { bits: 16, mono: true }));
    ok(hdr.getUint32(24, true) === rate, `encodeWav writes the given rate (${rate})`);
    const dec = decodeWav(hdr.buffer);
    ok(dec.fs === 48000 && Math.abs(dec.L.length - 48000) <= 1, `${rate} Hz file decodes to 48 k (${dec.L.length} samples)`);
    let worst = 0;
    for (let i = 2000; i < dec.L.length - 2000; i++) worst = Math.max(worst, Math.abs(dec.L[i] - 0.5 * Math.sin((2 * Math.PI * f0 * i) / 48000)));
    ok(worst < 2e-3, `${rate} → 48 k: 1 kHz sine reproduced (max error ${worst.toExponential(1)})`);
  }
  {
    // 30 kHz at 96k must not alias into the 48k result
    const x = new Float32Array(96000);
    for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 30000 * i) / 96000);
    const y = resample(x, 96000, 48000);
    ok(db(rms(y.subarray(2000, y.length - 2000))) < -70, `downsampling rejects out-of-band content (${db(rms(y.subarray(2000, y.length - 2000))).toFixed(0)} dB)`);
  }
  // other encodings: 8-bit PCM, 32-bit int, 64-bit float, extensible, odd chunks
  {
    const mk = (fmtTag, bits, ch, write, extensible = false) => {
      const frames = 480, bytes = bits / 8, fmtLen = extensible ? 40 : 16;
      const junk = 5; // odd-sized chunk before fmt, must be skipped with its pad byte
      const buf = new ArrayBuffer(12 + 8 + junk + 1 + 8 + fmtLen + 8 + frames * ch * bytes);
      const v = new DataView(buf);
      const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      str(0, 'RIFF'); v.setUint32(4, buf.byteLength - 8, true); str(8, 'WAVE');
      let o = 12; str(o, 'LIST'); v.setUint32(o + 4, junk, true); o += 8 + junk + 1;
      str(o, 'fmt '); v.setUint32(o + 4, fmtLen, true);
      v.setUint16(o + 8, extensible ? 0xfffe : fmtTag, true); v.setUint16(o + 10, ch, true); v.setUint32(o + 12, 48000, true);
      v.setUint32(o + 16, 48000 * ch * bytes, true); v.setUint16(o + 20, ch * bytes, true); v.setUint16(o + 22, bits, true);
      if (extensible) { v.setUint16(o + 24, 22, true); v.setUint16(o + 26, bits, true); v.setUint32(o + 28, 3, true); v.setUint16(o + 32, fmtTag, true); }
      o += 8 + fmtLen;
      str(o, 'data'); v.setUint32(o + 4, frames * ch * bytes, true); o += 8;
      for (let i = 0; i < frames; i++) for (let c = 0; c < ch; c++) { write(v, o, 0.5 * Math.sin(i * 0.1) * (c ? -1 : 1)); o += bytes; }
      return buf;
    };
    const expect = (dec, name, tol) => {
      let eL = 0, eR = 0;
      for (let i = 0; i < 480; i++) { eL = Math.max(eL, Math.abs(dec.L[i] - 0.5 * Math.sin(i * 0.1))); eR = Math.max(eR, Math.abs(dec.R[i] + 0.5 * Math.sin(i * 0.1))); }
      ok(dec.L.length === 480 && eL < tol && eR < tol, `decodes ${name} (error ${Math.max(eL, eR).toExponential(1)})`);
    };
    expect(decodeWav(mk(1, 8, 2, (v, o, x) => v.setUint8(o, Math.round(x * 127) + 128))), '8-bit PCM', 0.01);
    expect(decodeWav(mk(1, 32, 2, (v, o, x) => v.setInt32(o, Math.round(x * 2147483647), true))), '32-bit PCM', 1e-6);
    expect(decodeWav(mk(3, 64, 2, (v, o, x) => v.setFloat64(o, x, true))), '64-bit float', 1e-6);
    expect(decodeWav(mk(1, 24, 2, (v, o, x) => { const s = Math.round(x * 8388607); v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); }, true)), '24-bit WAVE_FORMAT_EXTENSIBLE', 1e-5);
    const m = decodeWav(mk(1, 16, 1, (v, o, x) => v.setInt16(o, Math.round(x * 32767), true)));
    ok(same(m.L, m.R) && m.L.buffer !== m.R.buffer, 'mono file is duplicated to both channels');
    let threw = 0;
    for (const bad of [new ArrayBuffer(4), new TextEncoder().encode('this is not a wav file at all......').buffer]) { try { decodeWav(bad); } catch { threw++; } }
    ok(threw === 2, 'garbage input throws a readable error instead of returning noise');
  }
}

// ───────────────────────────────────────────── 13. worker protocol
section('Worker protocol');
{
  const out = [];
  globalThis.self = { postMessage(msg, transfer) { out.push({ msg, transfer }); } };
  await load('worker.js');
  const send = (data) => globalThis.self.onmessage({ data });
  ok(typeof globalThis.self.onmessage === 'function', 'worker installs onmessage');
  send({ type: 'audio', key: 'take1', L: takes.moan.L.slice(), R: takes.moan.R.slice() });
  send({ type: 'audio', key: 'foley', L: takes.clicks.L.slice() }); // mono: R omitted
  const doc = newDoc('undead');
  doc.layers.push({ id: 'pinL', name: 'Foley', source: 'foley', follow: 0.7, loop: true, gainDb: -6, pan: 0, mute: false, solo: false, delayMs: 0, chain: [] });
  send({ type: 'render', id: 41, doc, takeKey: 'take1', opts: { seed: 3 } });
  const done = out.pop();
  ok(done && done.msg.type === 'done' && done.msg.id === 41, 'render → done with the request id');
  if (done && done.msg.type === 'done') {
    const m = done.msg;
    ok(m.L instanceof Float32Array && m.R instanceof Float32Array && m.fs === FS && m.stats && m.stems && m.dryPeaks instanceof Float32Array, 'done carries L, R, fs, stats, stems, dryPeaks');
    ok(done.transfer.includes(m.L.buffer) && done.transfer.includes(m.R.buffer) && new Set(done.transfer).size === done.transfer.length, 'L/R are in the transfer list, with no duplicates');
    ok(m.stems.pinL && Object.keys(m.stems).length === doc.layers.length && m.errors.length === 0, `pinned layer was found by take id → ${m.errors.map((e) => e.message).join('|')}`);
    const direct = renderCreature(doc, { take: takes.moan, pinned: { foley: { L: takes.clicks.L, R: takes.clicks.L } } }, { seed: 3 });
    ok(same(direct.L, m.L), 'worker result equals a direct renderCreature call');
    let cloned = true; try { structuredClone(m); } catch { cloned = false; }
    ok(cloned, 'the done message is structured-cloneable');
  } else if (done) console.log('   worker said:', done.msg);
  send({ type: 'render', id: 42, doc, takeKey: 'missing', opts: {} });
  const e1 = out.pop();
  ok(e1 && e1.msg.type === 'error' && e1.msg.id === 42 && /missing/.test(e1.msg.message), 'unknown take → error message with the id');
  send({ type: 'drop', key: 'take1' });
  send({ type: 'render', id: 43, doc, takeKey: 'take1', opts: {} });
  const e2 = out.pop();
  ok(e2 && e2.msg.type === 'error' && e2.msg.id === 43, 'drop removes the cached recording');
  send({ type: 'render', id: 44, doc: null, takeKey: 'foley', opts: null });
  const e3 = out.pop();
  ok(e3 && e3.msg.id === 44 && (e3.msg.type === 'done' || e3.msg.type === 'error'), 'every request is answered, even a malformed one');
  delete globalThis.self;
}

// ───────────────────────────────────────────── summary
console.log('');
for (const w of warnings) console.log(`WARN  ${w}`);
if (failures) {
  console.log(`\nFAILED: ${failures} of ${checks} checks`);
  process.exit(1);
}
console.log(`\nOK: ${checks} checks passed${warnings.length ? `, ${warnings.length} warning(s)` : ''}`);
