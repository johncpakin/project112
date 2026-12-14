// Creature Lab — boot, the `app` object from the contract, transport, live render loop, top bar,
// keyboard and drag-and-drop. Views live in tracks.js / rack.js / macros-panel.js / recorder.js.
import { api } from './api.js';
import { CREATURE_PRESETS, CHAIN_PRESETS, newDoc } from '../dsp/presets.js';
import { createStore } from './store.js';
import { createRenderer } from './render.js';
import { createPlayer } from './audio.js';
import { createTakes } from './takes.js';
import { mountTracks } from './tracks.js';
import { mountRack } from './rack.js';
import { mountMacros } from './macros-panel.js';
import { openRecorder } from './recorder.js';
import { h, icon, uid, toast, confirmDialog, inlineName, popover, fitCanvas, cssVar, fmtDb, isTyping, clamp } from './widgets.js';
import { newLayer, cloneLayer, takesNeeded, uniqueId, LAYER_COLORS } from './ops.js';

const $ = (id) => document.getElementById(id);
const pref = (k, d) => { try { return localStorage.getItem('creaturelab.' + k) ?? d; } catch { return d; } };
const setPref = (k, v) => { try { localStorage.setItem('creaturelab.' + k, String(v)); } catch {} };
const LIVE_SEED = 1;          // fixed, so turning a knob never reshuffles the random effects

// ───────────────────────────────────────────────────────────── view state (not saved in the doc)
const ui = (() => {
  const listeners = new Set();
  const state = {
    selLayerId: null, selSlotId: null, rackTab: 'layer', revealSlot: null,
    playing: false, loop: pref('loop', '1') === '1', raw: false, dry: false,
    variation: clamp(parseFloat(pref('variation', '0.35')) || 0, 0, 1),
  };
  return {
    state, clip: null,
    set(patch) {
      const changed = {};
      let any = false;
      for (const k in patch) if (state[k] !== patch[k]) { state[k] = patch[k]; changed[k] = patch[k]; any = true; }
      if (!any) return;
      for (const fn of [...listeners]) { try { fn(changed); } catch (err) { console.error('[creature-lab] ui listener failed:', err); } }
    },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
})();

// ───────────────────────────────────────────────────────────── core services
const store = createStore({
  save: (doc) => api.saveCreature(doc),
  onError: (err) => console.warn('[creature-lab] autosave failed:', err.message),
});

const renderState = { busy: false, ms: null, error: null };
const renderer = createRenderer({
  onState: (s) => { Object.assign(renderState, s); paintRenderState(); },
});

let tracks = null, rack = null;
let lastResult = null;
let playAfterRender = false;

const player = createPlayer({
  onState: (s) => {
    ui.set({ playing: s.playing });
    if (s.playing) startTicker();
  },
});

const app = {
  api,
  presets: { CREATURE_PRESETS, CHAIN_PRESETS, newDoc },
  store,
  ui,
  get lastResult() { return lastResult; },
  loadDoc,
  render,
  play(x) {
    if (!x || !x.L) { transport.play(); return; }
    player.start(x, { loop: false, live: false });
  },
  playLive() { transport.play(); },
  stop() { playAfterRender = false; player.stop(); },
  toast,
  confirm: (message, opts) => confirmDialog(message, opts),
  uid,
  openRecorder: () => openRecorder(app),
  pickFiles: () => $('file-input').click(),
  addDemo: async (kind = 'growl') => {
    try {
      const t = await app.takes.addDemo(kind);
      toast(`Added "${t.name}"`, 'ok');
      return t;
    } catch (err) { toast(`Could not add the demo take: ${err.message}`, 'error'); return null; }
  },
  takeDur: () => { const d = store.doc; return d?.takes.find((t) => t.id === d.activeTakeId)?.dur || 0; },
  layers: {
    select(id) { ui.set({ selLayerId: id, rackTab: 'layer', selSlotId: null }); },
    add(opts = {}) {
      let id = null;
      store.update((d) => {
        const l = newLayer(d, uid, opts);
        id = l.id;
        const at = d.layers.findIndex((x) => x.id === ui.state.selLayerId);
        d.layers.splice(at >= 0 ? at + 1 : d.layers.length, 0, l);
      });
      if (id) app.layers.select(id);
      return id;
    },
    duplicate(layerId) {
      let id = null;
      store.update((d) => {
        const at = d.layers.findIndex((x) => x.id === layerId);
        if (at < 0) return;
        const copy = cloneLayer(d, d.layers[at], uid);
        id = copy.id;
        d.layers.splice(at + 1, 0, copy);
      });
      if (id) { app.layers.select(id); toast('Layer duplicated', 'ok'); }
      return id;
    },
    remove(layerId) {
      const d0 = store.doc;
      const at = d0.layers.findIndex((x) => x.id === layerId);
      if (at < 0) return;
      const next = d0.layers[at + 1]?.id || d0.layers[at - 1]?.id || null;
      store.update((d) => { d.layers = d.layers.filter((x) => x.id !== layerId); });
      if (ui.state.selLayerId === layerId) app.layers.select(next);
    },
  },
};
app.takes = createTakes(app, { renderer });
window.creatureLab = app;

// ───────────────────────────────────────────────────────────── rendering
let renderTimer = 0, pendingSince = 0, liveToken = 0, appliedToken = 0;

function scheduleRender(delay = 120) {
  const now = performance.now();
  if (!pendingSince) pendingSince = now;
  clearTimeout(renderTimer);
  // trailing debounce, but never starve a long drag of feedback
  renderTimer = setTimeout(() => { pendingSince = 0; liveRender(); }, Math.max(0, Math.min(delay, pendingSince + 320 - now)));
}

const warned = new Set();
async function gather(doc, takeId) {
  const audio = {};
  await Promise.all(takesNeeded({ ...doc, takes: store.doc.takes }, takeId).map(async (id) => {
    try {
      audio[id] = await app.takes.buffer(id);
    } catch (err) {
      if (id === takeId) throw err;
      if (!warned.has(id)) { warned.add(id); toast(err.message, 'error'); }
    }
  }));
  return audio;
}

async function liveRender() {
  const doc = store.doc;
  if (!doc) return;
  const token = ++liveToken;
  const takeId = doc.activeTakeId;
  if (!takeId || !doc.takes.some((t) => t.id === takeId)) { appliedToken = token; setResult(null); return; }
  try {
    const audio = await gather(doc, takeId);
    if (token !== liveToken || store.doc?.id !== doc.id) return;
    const r = await renderer.render(doc, takeId, { seed: LIVE_SEED, variation: 0, dry: ui.state.dry, bypass: ui.state.raw }, { live: true, audio });
    if (!r || token < appliedToken || store.doc?.id !== doc.id) return;
    appliedToken = token;
    setResult(r);
  } catch (err) {
    if (token === liveToken) { renderState.error = err.message; paintRenderState(); }
  }
}

function setResult(r) {
  lastResult = r;
  store.emitRender(r);
  paintReadouts();
  paintRenderState();
  if (r && player.isLive()) player.swap(r);
  if (r && playAfterRender) { playAfterRender = false; transport.play(); }
  if (!r && player.isLive()) player.stop();
}

/** Offline render of the doc. opts: { takeId=active, seed, variation, dry, bypass, doc=store.doc } */
async function render(opts = {}) {
  const doc = opts.doc || store.doc;
  if (!doc) throw new Error('No creature is open');
  const takeId = opts.takeId || store.doc.activeTakeId;
  if (!takeId || !store.doc.takes.some((t) => t.id === takeId)) throw new Error('There is no take to render. Record or import one first.');
  const audio = await gather(doc, takeId);
  const o = { seed: opts.seed ?? LIVE_SEED, variation: opts.variation ?? 0, dry: !!opts.dry, bypass: !!opts.bypass };
  if (opts.soloLayerId != null) o.soloLayerId = opts.soloLayerId;
  if (opts.skipMaster) o.skipMaster = true;
  return renderer.render(doc, takeId, o, { live: false, audio });
}

// ───────────────────────────────────────────────────────────── transport
const transport = {
  play() {
    if (!lastResult) {
      if (store.doc?.activeTakeId) { playAfterRender = true; player.ensure(); scheduleRender(0); } else toast('Record or add a take first', 'info');
      return;
    }
    player.start(lastResult, { loop: ui.state.loop, offset: player.isPlaying() ? 0 : player.position(), live: true });
  },
  stop() { playAfterRender = false; player.stop(); },
  toggle() { if (player.isPlaying()) transport.stop(); else transport.play(); },
  seek(sec) {
    if (!lastResult) return;
    if (player.isLive()) player.start(lastResult, { loop: ui.state.loop, offset: sec, live: true });
    else { player.seek(sec); tracks?.setPlayhead(sec); }
  },
  playAfterRender() { playAfterRender = true; player.ensure(); },
};
app.transport = transport;

// playhead + output meter, only while something is audible (or the meter is still falling)
let ticking = false;
const meter = { l: 0, r: 0, holdL: 0, holdR: 0, atL: 0, atR: 0 };
function startTicker() {
  if (ticking) return;
  ticking = true;
  const tick = () => {
    const playing = player.isPlaying();
    const [l, r] = playing ? player.levels() : [0, 0];
    const now = performance.now();
    meter.l = Math.max(l, meter.l * 0.86); meter.r = Math.max(r, meter.r * 0.86);
    if (l >= meter.holdL) { meter.holdL = l; meter.atL = now; } else if (now - meter.atL > 1100) meter.holdL *= 0.93;
    if (r >= meter.holdR) { meter.holdR = r; meter.atR = now; } else if (now - meter.atR > 1100) meter.holdR *= 0.93;
    paintMeter();
    if (playing && player.isLive()) tracks?.setPlayhead(player.position());
    else if (!playing) tracks?.setPlayhead(player.position() > 0 ? player.position() : null);
    else tracks?.setPlayhead(null);
    if (playing || meter.l > 0.0008 || meter.holdL > 0.0008 || meter.holdR > 0.0008) requestAnimationFrame(tick);
    else { ticking = false; meter.l = meter.r = meter.holdL = meter.holdR = 0; paintMeter(); }
  };
  requestAnimationFrame(tick);
}

const meterCanvas = $('meter');
const meterColors = { signal: cssVar('--signal'), warn: cssVar('--warn'), rec: cssVar('--rec'), track: cssVar('--panel-3'), text: cssVar('--text') };
const dbPos = (lin) => clamp((20 * Math.log10(Math.max(lin, 1e-6)) + 54) / 54, 0, 1);
function paintMeter() {
  const { w, h: hh, ctx, dpr } = fitCanvas(meterCanvas);
  ctx.clearRect(0, 0, w, hh);
  const gap = Math.round(2 * dpr), bh = Math.floor((hh - gap) / 2);
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, meterColors.signal); grad.addColorStop(0.78, meterColors.signal); grad.addColorStop(0.9, meterColors.warn); grad.addColorStop(1, meterColors.rec);
  [[meter.l, meter.holdL], [meter.r, meter.holdR]].forEach(([v, hold], i) => {
    const y = i * (bh + gap);
    ctx.fillStyle = meterColors.track;
    ctx.fillRect(0, y, w, bh);
    ctx.fillStyle = grad;
    ctx.fillRect(0, y, Math.round(dbPos(v) * w), bh);
    if (hold > 0.0008) {
      ctx.fillStyle = hold >= 0.985 ? meterColors.rec : meterColors.text;
      ctx.fillRect(Math.min(w - dpr, Math.round(dbPos(hold) * w)), y, Math.max(1, Math.round(dpr)), bh);
    }
  });
  // -12 / -6 dB reference notches
  ctx.fillStyle = cssVar('--bg');
  for (const db of [-24, -12, -6]) ctx.fillRect(Math.round(((db + 54) / 54) * w), 0, Math.max(1, Math.round(dpr)), hh);
}

// ───────────────────────────────────────────────────────────── top bar
const nameField = inlineName({ class: 'creature-name', label: 'Creature name', max: 48, title: 'Click to rename this creature', onCommit: (v) => store.update((d) => { d.name = v; }, { render: false }) });
$('creature-name').append(nameField.el);
const typeSel = $('game-type');
let gameTypes = ['shambler', 'runner', 'crawler', 'boss'];
typeSel.addEventListener('change', () => store.update((d) => { d.gameType = typeSel.value; }, { render: false }));
typeSel.addEventListener('keydown', (e) => e.stopPropagation());
const colorBtn = $('creature-color');
colorBtn.addEventListener('click', () => {
  const box = h('div', { class: 'swatches' }, h('div', { class: 'label pop-title', text: 'Creature colour' }));
  const grid = h('div', { class: 'swatch-grid' });
  let pop = null;
  for (const c of [...LAYER_COLORS, '#c98a4b', '#8fa3ad', '#c7b8a1', '#b48ead', '#88a37f', '#d0d3d9']) {
    grid.append(h('button', { class: 'swatch' + (store.doc.color === c ? ' on' : ''), type: 'button', style: { background: c }, title: c, 'aria-label': 'Colour ' + c, onclick: () => { store.update((d) => { d.color = c; }, { render: false }); pop.close(); } }));
  }
  box.append(grid);
  pop = popover(colorBtn, box, { class: 'popover-menu' });
});

function paintHeader() {
  const d = store.doc;
  if (!d) return;
  nameField.set(d.name || 'Untitled creature');
  document.title = `${d.name || 'Creature'} — Creature Lab`;
  const types = gameTypes.includes(d.gameType) || !d.gameType ? gameTypes : [...gameTypes, d.gameType];
  const sig = types.join('|');
  if (typeSel.dataset.sig !== sig) {
    typeSel.dataset.sig = sig;
    typeSel.textContent = '';
    for (const t of types) typeSel.append(h('option', { value: t, text: t.charAt(0).toUpperCase() + t.slice(1) }));
  }
  typeSel.value = d.gameType || types[0];
  colorBtn.style.setProperty('--c', d.color || cssVar('--accent'));
}

const saveEl = $('save-state');
const SAVE_TEXT = { saved: 'Saved', dirty: 'Edited', saving: 'Saving', error: 'Not saved' };
store.on('save', (s) => {
  saveEl.textContent = SAVE_TEXT[s] || '';
  saveEl.dataset.state = s;
  saveEl.title = s === 'error' ? 'The studio server did not accept the save. It will retry on the next change.' : 'Changes save automatically';
});

const btn = { rec: $('btn-rec'), play: $('btn-play'), loop: $('btn-loop'), raw: $('btn-raw'), dry: $('btn-dry'), undo: $('btn-undo'), redo: $('btn-redo'), guide: $('btn-guide'), exp: $('btn-export') };
for (const el of document.querySelectorAll('[data-icon]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon, +el.dataset.size || 14));
btn.rec.addEventListener('click', () => app.openRecorder());
btn.play.addEventListener('click', () => transport.toggle());
btn.loop.addEventListener('click', () => ui.set({ loop: !ui.state.loop }));
btn.raw.addEventListener('click', () => ui.set({ raw: !ui.state.raw }));
btn.dry.addEventListener('click', () => ui.set({ dry: !ui.state.dry }));
btn.undo.addEventListener('click', () => store.undo());
btn.redo.addEventListener('click', () => store.redo());

function paintTransport() {
  const s = ui.state;
  btn.play.classList.toggle('on', s.playing);
  btn.play.querySelector('.ic')?.remove();
  btn.play.insertAdjacentHTML('afterbegin', icon(s.playing ? 'stop' : 'play', 14));
  btn.play.setAttribute('aria-label', s.playing ? 'Stop' : 'Play');
  for (const k of ['loop', 'raw', 'dry']) { btn[k].classList.toggle('on', !!s[k]); btn[k].setAttribute('aria-pressed', !!s[k]); }
  document.body.classList.toggle('is-raw', !!s.raw);
}
function paintHistory() {
  btn.undo.disabled = !store.canUndo();
  btn.redo.disabled = !store.canRedo();
}
const renderEl = $('render-state'), renderMs = $('render-ms');
function paintRenderState() {
  renderEl.classList.toggle('busy', !!renderState.busy);
  const errs = (lastResult?.errors || []).filter((e) => !e.slotId || String(e.slotId).startsWith('macro:') || String(e.slotId).startsWith('master#'));
  const problem = renderState.error || errs[0]?.message || null;
  renderEl.classList.toggle('warn', !!problem);
  const ms = lastResult?.stats?.renderMs ?? renderState.ms;
  renderMs.textContent = ms != null ? `${Math.round(ms)} ms` : '';
  renderEl.title = problem ? `Render problem: ${problem}` : 'Time the last render took';
}
const outPeak = $('out-peak'), outLufs = $('out-lufs');
function paintReadouts() {
  const s = lastResult?.stats;
  outPeak.textContent = s ? fmtDb(s.peakDb) : '–';
  outLufs.textContent = s ? fmtDb(s.lufs).replace('+', '') : '–';
  outPeak.classList.toggle('hot', !!s && s.peakDb > -0.05);
}

ui.on((c) => {
  if ('playing' in c || 'loop' in c || 'raw' in c || 'dry' in c) paintTransport();
  if ('loop' in c) { setPref('loop', ui.state.loop ? '1' : '0'); player.setLoop(ui.state.loop); }
  if ('raw' in c || 'dry' in c) scheduleRender(0);
  if ('variation' in c) setPref('variation', ui.state.variation);
});

// ───────────────────────────────────────────────────────────── doc lifecycle
function fixSelection() {
  const d = store.doc;
  if (!d) return;
  if (!d.layers.some((l) => l.id === ui.state.selLayerId)) ui.set({ selLayerId: d.layers[0]?.id || null, selSlotId: null });
}
store.on('change', (doc, info) => {
  fixSelection();
  paintHeader();
  if (!info || info.render !== false) scheduleRender();
});
store.on('history', paintHistory);

/** Switch creature. Flushes the autosave of the previous one first. */
async function loadDoc(doc) {
  if (!doc || typeof doc !== 'object') throw new Error('loadDoc needs a creature document');
  transport.stop();
  try { await store.flush(); } catch { /* reported by the store */ }
  clearTimeout(renderTimer);
  liveToken++;
  renderer.dropAll();
  app.takes.clear();
  warned.clear();
  lastResult = null;
  store.load(doc);
  setPref('lastCreature', store.doc.id);
  ui.state.selLayerId = null;      // force listeners to see the new selection even if the id repeats
  ui.set({ selLayerId: store.doc.layers[0]?.id || null, selSlotId: null, rackTab: 'layer' });
  paintHeader(); paintReadouts(); paintRenderState();
  scheduleRender(0);
  return store.doc;
}

// ───────────────────────────────────────────────────────────── keyboard, drop, unload
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented) return;
  if (document.querySelector('.modal-backdrop, .lib-backdrop, dialog[open]')) return;
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  if (mod && !e.altKey) {
    if (isTyping(e)) return;
    if (k === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); }
    else if (k === 'y') { e.preventDefault(); store.redo(); }
    else if (k === 'd') { e.preventDefault(); if (ui.state.selLayerId) app.layers.duplicate(ui.state.selLayerId); }
    return;
  }
  if (e.altKey || isTyping(e)) return;
  if (e.code === 'Space') { e.preventDefault(); transport.toggle(); }
  else if (k === 'r') { e.preventDefault(); app.openRecorder(); }
  else if (/^[1-9]$/.test(e.key)) {
    const l = store.doc?.layers[+e.key - 1];
    if (l) { e.preventDefault(); app.layers.select(l.id); }
  }
});
// Space on a focused button must not also "click" it
document.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && !isTyping(e) && !document.querySelector('.modal-backdrop, .lib-backdrop, dialog[open]')) e.preventDefault();
});

const veil = $('drop-veil');
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; veil.classList.add('show'); });
window.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) veil.classList.remove('show'); });
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  veil.classList.remove('show');
  if (store.doc) app.takes.importFiles(e.dataTransfer.files);
});
$('file-input').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) app.takes.importFiles(files);
});
window.addEventListener('pagehide', () => { store.flush(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) store.flush(); });
// resume audio on the first gesture so the first Space press is instant
window.addEventListener('pointerdown', () => player.ensure(), { once: true, capture: true });

// ───────────────────────────────────────────────────────────── boot
async function boot() {
  paintTransport(); paintHistory(); paintMeter();
  tracks = mountTracks($('stage'), app);
  rack = mountRack($('rack'), app);
  mountMacros($('side'), app);
  app.rack = rack;

  let list = [];
  let online = true;
  try { list = await api.creatures(); } catch (err) { online = false; toast(err.message, 'error'); }
  const lastId = pref('lastCreature', '');
  let doc = (Array.isArray(list) ? list : []).find((d) => d && d.id === lastId) || (Array.isArray(list) ? list[0] : null);
  const firstRun = !doc;
  if (firstRun) {
    doc = newDoc(CREATURE_PRESETS[0]?.id);
    // the id becomes the export folder in the game: a clean slug of the name, numbered only on a clash
    doc.id = uniqueId(doc.name || CREATURE_PRESETS[0]?.id, (Array.isArray(list) ? list : []).map((d) => d && d.id));
    if (online) { try { await api.saveCreature(doc); } catch (err) { toast(err.message, 'error'); } }
  }
  await loadDoc(doc);
  if (firstRun && !store.doc.takes.length) {
    try { await app.takes.addDemo('growl'); } catch (err) { console.warn('[creature-lab] demo take failed:', err); }
  }
  document.body.classList.add('ready');

  // panels owned by ui-panels: any of them may be missing without taking the studio down
  const load = async (path, name) => {
    try { const m = await import(path); if (typeof m[name] !== 'function') throw new Error(`${path} does not export ${name}()`); return m[name]; }
    catch (err) { console.error(`[creature-lab] ${path} failed to load:`, err); return null; }
  };
  const [mountLibrary, openExporter, openGuide] = await Promise.all([
    load('./library.js', 'mountLibrary'), load('./exporter.js', 'openExporter'), load('./guide.js', 'openGuide'),
  ]);
  const libEl = $('library');
  if (mountLibrary) {
    try { libEl.textContent = ''; mountLibrary(libEl, app); } catch (err) { console.error('[creature-lab] mountLibrary failed:', err); libEl.append(h('p', { class: 'lib-missing', text: 'The library panel failed to start. See the console.' })); }
  } else libEl.append(h('p', { class: 'lib-missing', text: 'The library panel is not available in this build.' }));
  const wire = (b, fn, label) => b.addEventListener('click', () => {
    if (!fn) { toast(`${label} is not available in this build`, 'error'); return; }
    try { fn(app); } catch (err) { console.error(err); toast(`${label} failed to open: ${err.message}`, 'error'); }
  });
  wire(btn.exp, openExporter, 'The exporter');
  wire(btn.guide, openGuide, 'The guide');

  api.info().then((info) => {
    if (Array.isArray(info?.gameTypes) && info.gameTypes.length) { gameTypes = info.gameTypes; paintHeader(); }
  }).catch(() => {});
}

boot().catch((err) => {
  console.error('[creature-lab] boot failed:', err);
  window.__creatureLabBootError?.(err);
});
