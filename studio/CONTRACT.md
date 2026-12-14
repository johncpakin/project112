# Creature Lab — build contract (binding for every module)

A local browser studio for designing zombie/creature voices for the Zombie Forest game.
Record or import a raw take → run it through several parallel, independently processed **layers**
(each with its own effect chain) → mix → master → export game-ready files into
`../public/audio/zombies/<creatureId>/`. A **creature** is a saved voice profile (layers, chains,
macros, master) that any number of takes can be run through.

Location: `studio/`. Zero npm dependencies. Plain ES modules,
no build step, no frameworks, no CDN links (works offline). Node 24 for the server and tests.
Chrome is the target browser. Sample rate is **48000 everywhere** (`FS = 48000`).

## Core architecture decision

All DSP is **pure JavaScript operating offline on whole buffers** (`Float32Array`), so the same code
runs in a Web Worker (browser), and in Node (tests), and the export is exactly what you hear.
There is no real-time Web Audio effect graph. Clips are short (0.3–10 s), so the UI re-renders the
whole creature in the worker on every change (debounced) and plays the rendered buffer.
DSP files must not touch `window`, `document`, `AudioContext` or any DOM/Web Audio API.

## Files and owners (write ONLY your own files)

```
studio/
  server.js                 [server]   zero-dep http server, port 4748
  package.json  README.md   [server]
  public/
    index.html style.css    [ui-core]
    app/main.js store.js widgets.js tracks.js rack.js macros-panel.js recorder.js ... [ui-core]
    app/library.js exporter.js guide.js panels.css   [ui-panels]
    app/api.js              [server]   browser client for the server API
    vendor/dsp-core.js      (already there: copy of the Mastering project's DSP — Biquad, MultibandComp,
                             Saturator, Limiter, TruePeakDetector, LoudnessMeter, dbToLin, linToDb. Read it; reuse it.)
    dsp/fx-spectral.js      [fx-spectral]
    dsp/fx-color.js         [fx-color]
    dsp/fx-space.js         [fx-space]
    dsp/registry.js engine.js modulation.js macros.js variations.js presets.js wav.js demo.js worker.js  [engine]
  test/fx-spectral.test.mjs fx-color.test.mjs fx-space.test.mjs engine.test.mjs server.test.mjs   (each owner writes its own)
  creatures/   saved creature docs (JSON)      takes/<creatureId>/  raw recordings (WAV)
```

## Buffers

`buf = { L: Float32Array, R: Float32Array }` — always stereo, same length, 48 kHz. Mono sources are
duplicated to both channels.

## Effect contract (the three fx-*.js files)

Each file does `export const FX = { <id>: def, ... }` with:

```js
def = {
  name: 'Pitch Shift',
  category: 'Pitch & Time' | 'Spectral' | 'Distortion' | 'Modulation' | 'Filter & EQ' | 'Dynamics' | 'Space' | 'Texture',
  blurb: 'one sentence: what it does to a creature voice',
  changesTime: false,        // true if output length/timing differs from input (engine then forces mix = 1)
  space: false,              // true for environment effects (reverb/delay) — skipped by "dry export"
  tail(p, fs) { return seconds },   // optional: extra output the effect may append (reverb/delay tails)
  params: [
    { id:'semitones', name:'Semitones', min:-24, max:24, def:-5, step:0.1, unit:'st', mod:true, curve:'lin'|'log' },
    { id:'type', name:'Type', type:'choice', options:['hard','fold'], def:'hard' },
    { id:'lock', name:'Keep formants', type:'toggle', def:true },
  ],
  process(buf, p, ctx) { return buf },   // may return a new buf or mutate and return the input
}
```

- `p` = `{ paramId: value }` — every param present (engine fills defaults and clamps). Numbers for
  numeric params, the option string for `choice`, boolean for `toggle`.
- `ctx = { fs: 48000, rand, mod, sidechain }`
  - `rand()` — seeded PRNG in [0,1). **Never use Math.random()**; renders must be reproducible per seed.
  - `mod` — `{ paramId: Float32Array }` or `{}`. When present for a param, the array holds that param's
    absolute value for every input sample (already clamped to min/max); it replaces `p[paramId]`.
    Every param marked `mod:true` MUST honor it (`const v = m ? m[i] : p.x`). Reading it at a control
    rate (every 32–64 samples) is fine. Only mark `mod:true` where you implement it.
  - `sidechain` — optional `buf` (another recording) for effects that use one (vocoder carrier,
    convolution source). May be undefined; fall back gracefully.
- Dry/wet mix and bypass are done by the engine, not the effect. So: output must be **time-aligned
  with the input** (compensate any internal latency) and the same length, unless `changesTime` or a
  tail is appended (output longer than input is OK when `tail` is declared).
- Must never output NaN/Infinity; must be stable for every value inside the declared ranges; must
  handle very short inputs (even 100 samples) and silence. No clicks at buffer start/end.
- Loudness: an effect at default settings should come out roughly as loud as it went in (within ~6 dB)
  unless gain is its purpose.
- Performance target: a 3 s clip in well under 400 ms per effect (under 1.5 s for the heavy
  spectral ones). Reuse typed arrays; no per-sample allocations.
- You may add extra params/effects beyond the list below, but the ids and param ids listed are fixed
  (presets are being written against them in parallel). Format `id: param[min,max,default]`.

### fx-spectral.js  (category Pitch & Time / Spectral)
- `pitch`: semitones[-24,24,0] mod, lock (toggle, def true: preserve formants so it is not "chipmunk/slow-tape")
- `formant`: shift[-12,12,0] st — moves the spectral envelope (throat size) without changing pitch
- `varispeed`: semitones[-24,24,0] — tape speed, pitch and length together (changesTime)
- `stretch`: factor[0.25,4,1] — length without pitch (changesTime)
- `granular`: grainMs[10,250,50], density[0.5,8,2], jitter[0,1,0.3], pitchSpread[0,12,0] st, stretch[0.5,4,1], reverseProb[0,1,0] (changesTime)
- `harmonizer`: v1[-24,24,-12], v2[-24,24,0], v3[-24,24,0] (0 = voice off), level[0,1,0.7], detune[0,50,8] cents, spread[0,1,0.5] — returns dry + voices
- `freqshift`: hz[-1000,1000,0] mod, feedback[0,0.9,0] — single-sideband (Hilbert) shifter, inharmonic
- `spectral`: smear[0,1,0], scale[0.5,2,1] (stretch/compress partial spacing), gate[0,1,0], whisper[0,1,0] (phase randomisation → breathy/whispered)
- `freeze`: position[0,1,0.5], length[0.2,8,2] s, blur[0,1,0.5] — freezes one moment into a sustained texture (changesTime)
- `vocoder`: carrier choice['saw','pulse','noise','chord','sidechain'] def 'saw', pitch[30,400,80] Hz mod, bands[8,40,24], shift[-12,12,0] st, breath[0,1,0.2]
- `pitchDelay`: timeMs[20,800,180], feedback[0,0.9,0.45], semitones[-12,12,-3] (each repeat shifted again), tone[500,16000,5000] Hz — has tail, `space:false`
- `reverse`: no params (changesTime)

### fx-color.js  (Distortion / Modulation / Filter & EQ / Texture)
- `distortion`: drive[0,48,18] dB mod, type choice['hard','fold','fuzz','rectify'], tone[500,12000,5000] Hz, output[-24,6,-6] dB
- `saturation`: drive[0,30,9] dB mod, warmth[0,1,0.5]
- `overdrive`: drive[0,40,14] dB mod, tone[0,1,0.5], asym[0,1,0.3]
- `bitcrush`: bits[1,16,8] mod, rate[500,48000,8000] Hz mod (log), jitter[0,1,0]
- `ringmod`: freq[1,2000,40] Hz mod (log), shape choice['sine','tri','square'], drift[0,1,0]
- `chorus`: rate[0.05,5,0.6] Hz, depth[0,15,4] ms, voices[1,6,3], spread[0,1,0.8]
- `flanger`: rate[0.02,5,0.25] Hz, depth[0,8,2.5] ms, feedback[-0.95,0.95,0.6], base[0.2,10,1.5] ms
- `phaser`: rate[0.02,8,0.4] Hz, depth[0,1,0.8], stages[2,12,6], feedback[0,0.95,0.5], center[100,4000,800] Hz
- `tremolo`: rate[0.5,60,12] Hz mod, depth[0,1,0.7], shape choice['sine','square','saw','random']
- `vibrato`: rate[0.5,20,7] Hz mod, depth[0,400,60] cents mod
- `drift`: amount[0,600,80] cents, speed[0.1,10,1.5] Hz — smooth random pitch wander (seeded)
- `filter`: type choice['lowpass','highpass','bandpass','notch'], freq[20,20000,5000] Hz mod (log), q[0.3,20,0.9], slope choice['12','24']
- `eq`: lowGain[-18,18,0] dB, lowFreq[40,400,120], midGain[-18,18,0], midFreq[200,5000,900], midQ[0.3,8,1], highGain[-18,18,0], highFreq[2000,16000,6000]
- `vowel`: vowel[0,4,0] mod (continuous a→e→i→o→u formant filter), size[0.5,2,1] (throat scale), resonance[0,1,0.6]
- `resonator`: freq[40,4000,220] Hz mod (log), decay[0,1,0.6], mode choice['harmonic','metallic','throat','pipe'], count[1,8,4]
- `subharm`: amount[0,1,0.5], octaves choice['-1','-2','both'], cutoff[40,300,140] Hz — synthesised sub-octave weight
- `noise`: level[0,1,0.3], color choice['white','pink','brown','rasp'], follow[0,1,1] (how much it tracks the voice envelope), tone[200,12000,3000] Hz — adds breath/rasp
- `width`: width[0,2,1]

### fx-space.js  (Dynamics / Space / Texture)
- `compressor`: threshold[-60,0,-24] dB, ratio[1,20,4], attack[0.1,100,5] ms, release[10,1000,120] ms, makeup[0,24,6] dB
- `gate`: threshold[-80,0,-45] dB, attack[0.1,50,1] ms, hold[0,500,40] ms, release[5,500,80] ms
- `limiter`: ceiling[-12,0,-1] dB, release[10,500,80] ms
- `transient`: attack[-1,1,0], sustain[-1,1,0]
- `reverb`: character choice['room','hall','cave','crypt','metal'], size[0,1,0.5], decay[0.1,10,1.8] s, damping[0,1,0.5], predelay[0,200,10] ms — space:true, tail
- `reverseReverb`: decay[0.2,6,1.5] s, size[0,1,0.6], damping[0,1,0.5] — swell rises INTO the sound (changesTime: prepends pre-roll), space:true
- `delay`: timeMs[1,1500,250], feedback[0,0.95,0.4], tone[500,16000,4000] Hz, pingpong toggle — space:true, tail
- `convolution`: ir choice['throat','skull','pipe','culvert','gravel','flesh','sheet-metal','wood','sidechain'], length[0.05,2,0.4] s, brightness[0,1,0.5] — procedurally generated (seeded) impulse textures; 'sidechain' convolves with ctx.sidechain (falls back to 'throat')
- `feedback`: amount[0,0.98,0.6], delayMs[1,50,8], tone[200,12000,2500] Hz, drive[0,24,6] dB — howling feedback loop with an internal safety limiter (never runs away)

Each fx file also ships `test/<file>.test.mjs` (plain `node` script, `process.exit(1)` on failure): for
every effect, run a synthetic voice-like signal (pulse train through formant filters + noise, 1.5 s),
plus silence, plus a 100-sample buffer; assert no NaN, bounded peak (< +12 dBFS), expected length
rules, determinism for the same seed, and that modulated params accept `ctx.mod`. Print ms per effect.

## Creature document (the saved profile) — `doc`

```js
doc = {
  version: 1,
  id: 'shambler-01',            // slug, also the export folder name
  name: 'Shambler',
  gameType: 'shambler',         // free string; the game's types are shambler | runner | crawler | boss
  color: '#c98a4b', notes: '',
  macros: { size:0, humanity:1, aggression:0, demonic:0, decay:0, instability:0, wetness:0, multiplicity:0 },
            // size is bipolar -1..1 (small..colossal). humanity 1 = untouched human, 0 = alien.
            // All others 0..1 with 0 = no effect. At these neutral values the macro stage is bypassed entirely.
  layers: [ layer, ... ],       // parallel chains, summed
  master: { chain:[slot...], gainDb:0, trim:true, trimDb:-55, fadeInMs:2, fadeOutMs:40,
            normalize:'peak'|'off', targetDb:-1, mono:true },
  takes: [ { id, name, category, kind:'voice'|'foley', file, dur } ],   // raw recordings for this creature
  activeTakeId: null,
}
layer = {
  id, name, color,
  source: 'take' | '<takeId>',  // 'take' = whichever take is being rendered; a take id pins a specific
                                // recording (foley: celery crunch, animal growl...) that plays with every take
  follow: 0,                    // pinned sources only, 0..1: shape the pinned sound with the active take's
                                // amplitude envelope (performance-driven texture)
  loop: false,                  // pinned sources only: loop to the take length
  gainDb: 0, pan: 0, mute: false, solo: false, delayMs: 0,
  chain: [ slot, ... ],
}
slot = {
  id, type: '<fx id>', on: true, mix: 1,           // mix 0..1 dry/wet
  params: { paramId: value },                      // may be partial; engine fills defaults
  sidechain: null | '<takeId>',
  mods: [ { param:'freq', source:'lfo'|'env'|'rand'|'ramp', depth: -1..1 (fraction of the param range),
            rate: Hz (lfo/rand), shape:'sine'|'tri'|'square'|'saw'|'sh', attack: ms, release: ms (env),
            } ],                                    // ramp = 0→1 across the clip; env = follows the input loudness
}
categories = ['idle','alert','chase','attack','hurt','death','breath','spawn']
```

## Engine API (`public/dsp/…`, owner: engine)

```js
// registry.js
export const FX            // merged map of the three files
export const CATEGORIES    // ordered category names
export function defaults(type)  -> params object
// engine.js
export const FS = 48000
export function renderCreature(doc, audio, opts) -> { L, R, fs, stats:{peakDb, rmsDb, lufs, dur}, stems:{ [layerId]: { peaks: Float32Array /* min,max pairs, 600 columns */, peakDb } }, dryPeaks }
  // audio = { take: buf, pinned: { [takeId]: buf } }
  // opts  = { seed=1, variation=0 (0..1), dry=false (skip space effects), bypass=false (raw take only, still trimmed/normalised),
  //           soloLayerId=null, skipMaster=false }
// variations.js
export function varyDoc(doc, amount, seed) -> doc   // deep clone with musically sensible jitter
// macros.js
export const MACROS  // [{id,name,lo:'Small',hi:'Colossal',min,max,def,blurb}]
export function macroChain(macros) -> slot[]        // applied to the layer sum, before master.chain
// presets.js
export const CREATURE_PRESETS  // [{ id, name, gameType, blurb, color, doc }]  (docs without takes)
export const CHAIN_PRESETS     // [{ id, name, blurb, chain:[slot...] }]  single-layer chains to drop on a layer
export function newDoc(presetId?) -> doc            // fresh ids
// wav.js
export function encodeWav(L, R, fs, { bits=16, mono=false }) -> ArrayBuffer
export function decodeWav(arrayBuffer) -> { L, R, fs }   // PCM 16/24/32 + float32, any rate → resampled to 48k
// demo.js
export function demoTake(kind='growl'|'moan'|'scream'|'breath'|'clicks', seed) -> buf   // synthetic voice so the app works with no mic
// worker.js (module worker) protocol
//   → { type:'audio', key, L, R }                      cache a recording (transferable)
//   → { type:'drop', key }
//   → { type:'render', id, doc, takeKey, opts }        pinned sources are looked up by takeId key
//   ← { type:'done', id, L, R, fs, stats, stems, dryPeaks }   (L/R transferred)
//   ← { type:'error', id, message }
```

## Server API (`server.js`, port 4748, binds 127.0.0.1) and `app/api.js`

```
GET    /api/info                         { gameTypes:[…from ../src/enemies/config.js TYPES keys], exportDir, ffmpeg:bool }
GET    /api/creatures                    [doc, …]
PUT    /api/creatures/:id                body: doc JSON            → { ok }
DELETE /api/creatures/:id                (moves the JSON + takes into studio/.trash/, never hard-deletes)
POST   /api/creatures/:id/duplicate?to=newId&name=…                → new doc (copies takes)
POST   /api/takes/:creatureId?name=…     body: WAV bytes           → { file }
GET    /takes/:creatureId/:file          WAV
DELETE /api/takes/:creatureId/:file      (to .trash)
GET    /api/exports/:creatureId          [{ file, category, size, mtime }]
POST   /api/exports/:creatureId?name=attack_03&format=wav|mp3|ogg  body: WAV → writes ../public/audio/zombies/<id>/<name>.<ext>
                                          (mp3/ogg via ffmpeg), then rewrites ../public/audio/zombies/manifest.json
DELETE /api/exports/:creatureId/:file    (to .trash; manifest rewritten)
GET    /exports/:creatureId/:file        audio, for auditioning
manifest.json = { version:1, creatures: { [id]: { name, gameType, sounds: { [category]: ['attack_01.wav', …] } } } }
```
`app/api.js` exports `api = { info(), creatures(), saveCreature(doc), deleteCreature(id), duplicateCreature(id,to,name),
uploadTake(creatureId,name,arrayBuffer), takeUrl(creatureId,file), deleteTake(creatureId,file), exports(creatureId),
exportSound(creatureId,name,format,arrayBuffer), deleteExport(creatureId,file), exportUrl(creatureId,file) }` — all async,
throwing `Error(message)` on failure.

## UI contract (ui-core provides `app`; ui-panels consumes it)

`index.html` (ui-core) contains mount points: `<aside id="library">` (left sidebar, 280 px, full height
under the top bar) and `<div id="modal-root">`. `main.js` calls, after boot:
`mountLibrary(document.getElementById('library'), app)` from `app/library.js`, and wires the top-bar
buttons to `openExporter(app)` from `app/exporter.js` and `openGuide(app)` from `app/guide.js`.
ui-panels links its own `app/panels.css` by injecting a `<link>` from library.js.

```js
app = {
  api,                                  // from app/api.js
  presets: { CREATURE_PRESETS, CHAIN_PRESETS, newDoc },
  store: {
    doc,                                // the live creature doc (read only from outside; change via update)
    update(fn, { history=true, render=true, save=true } = {}),   // fn(doc) mutates; then listeners, undo stack, debounced autosave + re-render
    on(evt, fn) -> off,                 // evt: 'change' (any doc edit) | 'load' (a different doc was loaded) | 'render' (new render result)
    undo(), redo(),
  },
  loadDoc(doc),                         // switch creature (flushes autosave of the old one first)
  takes: {
    buffer(takeId) -> Promise<buf>,     // decoded 48k audio of a take (cached; fetched from the server if needed)
    add({ name, category, kind }, buf) -> Promise<take>,   // encodes WAV, uploads, adds to doc.takes, makes it active
    remove(takeId), setActive(takeId),
    importFiles(FileList|File[]) -> Promise<take[]>,        // decode any browser-decodable audio
    record() ,                          // opens the recorder (ui-core owns the recording UI)
  },
  render(opts = {}) -> Promise<result>, // offline render of app.store.doc; opts: { takeId=active, seed, variation, dry, bypass, doc=store.doc }
  play(buf|result), stop(),             // audition any buffer through the output
  lastResult,                           // latest live render result
  toast(message, kind='info'|'ok'|'error'),
  confirm(message) -> Promise<boolean>,
  uid() -> string,
}
```

## Look and feel (both UI agents)

A professional recording studio / high-end plugin feel. Calm, precise, dense but legible.
**Not** horror-themed: no blood, drips, slime green, skulls, distressed fonts, comic styling.
Think mastering-suite hardware: graphite, hairlines, soft inner shadows, small caps labels, tabular numerals.

CSS custom properties (defined in `style.css` by ui-core; use them, never hard-code other colors):
```
--bg:#0d0e10  --panel:#15171a  --panel-2:#1b1e22  --panel-3:#22262b  --line:#2a2e34  --line-2:#383d45
--text:#e2e4e8  --dim:#8b919c  --faint:#5a606b
--accent:#d9a45b (warm amber: primary actions, active state, knob arcs)   --accent-ink:#1c1406
--signal:#6fc7b8 (meters, waveforms of the output)   --rec:#e5534b (record only)   --warn:#e0b341
--layer-1:#d9a45b --layer-2:#6fc7b8 --layer-3:#9d8cf0 --layer-4:#e0796b --layer-5:#7fb2e5 --layer-6:#b5c46a
--radius:6px  --mono: ui-monospace,"SF Mono",Menlo,monospace
--sans: -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif    base font 12px/1.4
```
Shared classes (ui-core defines in style.css, ui-panels may use): `.btn` `.btn.primary` `.btn.ghost` `.btn.danger`
`.icon-btn` `.seg` (segmented control) `.field` `.label` (10px uppercase tracking .08em, --dim) `.mono`
`.panel` `.panel-head` `.list` `.list-item` `.list-item.active` `.chip` `.modal` `.modal-head` `.modal-body` `.modal-foot`.
No emoji anywhere in the UI; icons are inline SVG strokes (1.5px).
