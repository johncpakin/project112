// Creature Lab — the effect rack for the selected layer (or the master chain).
// Every module is generated from the effect's `params` list in the registry; nothing here knows
// about a specific effect. Modules are keyed by slot id and updated in place.
import {
  h, icon, iconBtn, knob, slider, seg, toggle, selectBox, popover, menu, modal, reorderable, isTyping, cssVar,
} from './widgets.js';
import { FX, CATEGORIES, defaults } from '../dsp/registry.js';
import { chainFor, findSlot, cloneChain, newSlot, moveItem, modFor, setMod, modRange, MOD_DEFAULTS } from './ops.js';

const CLIP_KEY = 'creaturelab.chainClip';
const paramsOf = (def) => (Array.isArray(def?.params) ? def.params : []);
const isNumeric = (pd) => pd.type !== 'choice' && pd.type !== 'toggle';
const usesSidechain = (def, params) => paramsOf(def).some((pd) => pd.type === 'choice' && (pd.options || []).includes('sidechain') && (params?.[pd.id] ?? pd.def) === 'sidechain');
const pretty = (s) => String(s).replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function mountRack(el, app) {
  const { store, ui } = app;

  // ── bar ──────────────────────────────────────────────────────────────────
  const tabLayerText = h('span', { class: 'tab-text', text: 'Layer' });
  const tabLayer = h('button', { class: 'tab', type: 'button', role: 'tab', onclick: () => ui.set({ rackTab: 'layer' }) }, h('i', { class: 'tab-dot' }), tabLayerText, h('span', { class: 'tab-n mono' }));
  const tabMaster = h('button', { class: 'tab', type: 'button', role: 'tab', title: 'Effects applied to the whole creature, after the layers are mixed', onclick: () => ui.set({ rackTab: 'master' }) }, h('span', { class: 'tab-text', text: 'Master chain' }), h('span', { class: 'tab-n mono' }));
  const addBtn = h('button', { class: 'btn small accent-line', type: 'button', html: icon('plus', 12) + '<span>Add effect</span>', title: 'Browse every effect', onclick: () => openBrowser() });
  const presetBtn = h('button', { class: 'btn small', type: 'button', html: '<span>Chain presets</span>' + icon('chev', 11), title: 'Replace this chain with a preset, or append one', onclick: () => openPresets() });
  const copyBtn = h('button', { class: 'btn small ghost', type: 'button', html: icon('dup', 12) + '<span>Copy chain</span>', title: 'Copy this chain so it can be pasted on another layer', onclick: copyChain });
  const pasteBtn = h('button', { class: 'btn small ghost', type: 'button', html: icon('paste', 12) + '<span>Paste chain</span>', title: 'Append the copied chain here', onclick: pasteChain });
  const bar = h('div', { class: 'rack-bar' }, h('div', { class: 'tabs', role: 'tablist' }, tabLayer, tabMaster), h('span', { class: 'spacer' }), copyBtn, pasteBtn, presetBtn, addBtn);

  const row = h('div', { class: 'rack-row' });
  const addTile = h('button', { class: 'fx-add', type: 'button', title: 'Add effect', html: icon('plus', 16) + '<span>Add effect</span>', onclick: () => openBrowser() });
  const emptyMsg = h('div', { class: 'rack-empty', hidden: true });
  const scroll = h('div', { class: 'rack-scroll' }, row, emptyMsg);
  el.append(bar, scroll);
  row.append(addTile);

  const modules = new Map();   // slot id -> module

  const target = () => (ui.state.rackTab === 'master' ? { kind: 'master' } : { kind: 'layer', id: ui.state.selLayerId });
  const curChain = (doc = store.doc) => chainFor(doc, target());
  const editSlot = (slotId, fn, key) => store.update((d) => { const f = findSlot(d, slotId); if (f) fn(f.slot, f); }, { coalesce: key ? slotId + ':' + key : null });

  // ── one effect module ────────────────────────────────────────────────────
  function createModule(slotId, type) {
    const def = FX[type];
    const controls = [];        // { pd, set(v) }
    const knobs = new Map();    // param id -> { k, dot }
    const name = h('span', { class: 'fx-name', text: def?.name || pretty(type), title: def?.blurb || '' });
    const power = h('button', { class: 'fx-power', type: 'button', title: 'Effect on / off', 'aria-label': 'Effect on', html: icon('power', 12), onclick: (e) => { e.stopPropagation(); editSlot(slotId, (s) => { s.on = s.on === false; }); } });
    const warn = h('span', { class: 'fx-warn', html: icon('warn', 12), hidden: true });
    const head = h('div', { class: 'fx-head' },
      h('span', { class: 'fx-grip', title: 'Drag to reorder', html: icon('grip', 12) }), power, name, warn,
      iconBtn('dup', 'Duplicate effect', (e) => { e.stopPropagation(); duplicateSlot(slotId); }, 'mini'),
      iconBtn('x', 'Remove effect (Delete)', (e) => { e.stopPropagation(); removeSlot(slotId); }, 'mini'));
    const body = h('div', { class: 'fx-body' });
    const root = h('div', { class: 'fx', tabindex: '0', dataset: { id: slotId }, role: 'group', 'aria-label': def?.name || type }, head, body);
    root.addEventListener('pointerdown', () => { if (ui.state.selSlotId !== slotId) ui.set({ selSlotId: slotId }); }, true);
    root.addEventListener('focusin', () => { if (ui.state.selSlotId !== slotId) ui.set({ selSlotId: slotId }); });

    let mix = null, scRow = null, scSel = null;
    if (!def) {
      body.append(h('p', { class: 'fx-missing', text: `This build has no effect called "${type}". It is skipped when rendering.` }));
    } else {
      const nums = paramsOf(def).filter(isNumeric);
      const grid = h('div', { class: 'fx-knobs' });
      const cols = nums.length + 1 <= 3 ? nums.length + 1 : Math.ceil((nums.length + 1) / 2);
      grid.style.setProperty('--cols', cols);
      mix = knob({
        label: 'Mix', min: 0, max: 100, def: 100, step: 1, unit: '%', origin: 0,
        title: def.changesTime ? 'This effect changes the timing, so it is always fully wet' : 'Dry / wet balance',
        onInput: (v) => editSlot(slotId, (s) => { s.mix = v / 100; }, 'mix'),
      });
      mix.el.classList.add('is-mix');
      if (def.changesTime) mix.setDisabled(true);
      for (const pd of nums) {
        const k = knob({
          label: pd.name || pretty(pd.id), min: pd.min, max: pd.max, def: pd.def, step: pd.step, unit: pd.unit, curve: pd.curve, title: pd.name || pd.id,
          onInput: (v) => editSlot(slotId, (s) => { s.params = s.params || {}; s.params[pd.id] = v; }, 'p.' + pd.id),
        });
        const cell = h('div', { class: 'fx-param' }, k.el);
        let dot = null;
        if (pd.mod) {
          dot = h('button', { class: 'mod-dot', type: 'button', title: `Modulate ${pd.name || pd.id}`, 'aria-label': `Modulate ${pd.name || pd.id}`, html: '<i></i>' });
          dot.addEventListener('click', (e) => { e.stopPropagation(); openMod(slotId, pd, dot); });
          cell.append(dot);
        }
        knobs.set(pd.id, { k, dot });
        controls.push({ pd, set: (v) => k.set(v) });
        grid.append(cell);
      }
      grid.append(h('div', { class: 'fx-param' }, mix.el));
      body.append(grid);
      const rows = h('div', { class: 'fx-rows' });
      for (const pd of paramsOf(def).filter((p) => !isNumeric(p))) {
        const write = (v) => editSlot(slotId, (s) => { s.params = s.params || {}; s.params[pd.id] = v; });
        let ctl;
        if (pd.type === 'toggle') {
          ctl = toggle({ value: !!pd.def, label: pd.name || pd.id, onChange: write });
        } else {
          const opts = pd.options || [];
          const compact = opts.length <= 4 && opts.join('').length <= 13;
          ctl = compact
            ? seg({ options: opts.map((o) => ({ value: o, label: pretty(o) })), value: pd.def, label: pd.name || pd.id, onChange: write })
            : selectBox({ options: opts.map((o) => ({ value: o, label: pretty(o) })), value: pd.def, label: pd.name || pd.id, onChange: write });
        }
        controls.push({ pd, set: (v) => ctl.set(pd.type === 'toggle' ? !!v : String(v)) });
        rows.append(h('div', { class: 'fx-row' + (pd.type === 'toggle' ? ' is-toggle' : '') }, h('span', { class: 'label', text: pd.name || pretty(pd.id), title: pd.name || pd.id }), ctl.el));
      }
      if (paramsOf(def).some((pd) => pd.type === 'choice' && (pd.options || []).includes('sidechain'))) {
        scSel = selectBox({ label: 'Sidechain recording', title: 'The recording this effect listens to', onChange: (v) => editSlot(slotId, (s) => { s.sidechain = v || null; }) });
        scRow = h('div', { class: 'fx-row is-sidechain', hidden: true }, h('span', { class: 'label', text: 'Sidechain' }), scSel.el);
        rows.append(scRow);
      }
      if (rows.children.length) body.append(rows);
    }

    function update(slot, doc) {
      const on = slot.on !== false;
      root.classList.toggle('off', !on);
      power.classList.toggle('on', on);
      power.setAttribute('aria-pressed', on);
      root.classList.toggle('selected', ui.state.selSlotId === slotId);
      if (!def) return;
      const p = { ...defaults(type), ...(slot.params || {}) };
      for (const c of controls) c.set(p[c.pd.id]);
      mix.set(def.changesTime ? 100 : Math.round((slot.mix ?? 1) * 100));
      for (const [pid, { k, dot }] of knobs) {
        const m = modFor(slot, pid);
        const active = !!(m && m.depth);
        k.setMod(active ? modRange(m, k.norm()) : null);
        if (dot) { dot.classList.toggle('on', active); dot.title = active ? `Modulated by ${MOD_NAMES[m.source] || m.source} — click to edit` : `Modulate ${k.el.title}`; }
      }
      if (scRow) {
        const show = usesSidechain(def, p);
        scRow.hidden = !show;
        if (show) scSel.setOptions([{ value: '', label: doc.takes.length ? 'Choose a recording' : 'No recordings yet' }, ...doc.takes.map((t) => ({ value: t.id, label: t.name }))], slot.sidechain || '');
      }
    }
    function setError(msg) {
      warn.hidden = !msg;
      warn.title = msg || '';
      root.classList.toggle('has-error', !!msg);
    }
    return { el: root, update, setError, type };
  }

  // ── chain edits ──────────────────────────────────────────────────────────
  function addEffect(type) {
    const id = app.uid();
    const sel = ui.state.selSlotId;
    store.update((d) => {
      const chain = curChain(d);
      if (!chain) return;
      const at = chain.findIndex((s) => s.id === sel);
      chain.splice(at >= 0 ? at + 1 : chain.length, 0, newSlot(type, () => id, defaults(type)));
    });
    ui.set({ selSlotId: id, revealSlot: id });
  }
  function removeSlot(slotId) {
    const f = findSlot(store.doc, slotId);
    if (!f) return;
    const next = f.chain[f.index + 1]?.id || f.chain[f.index - 1]?.id || null;
    store.update((d) => { const g = findSlot(d, slotId); if (g) g.chain.splice(g.index, 1); });
    ui.set({ selSlotId: next });
    if (next) modules.get(next)?.el.focus({ preventScroll: true });
  }
  function duplicateSlot(slotId) {
    let id = null;
    store.update((d) => {
      const g = findSlot(d, slotId);
      if (!g) return;
      const [copy] = cloneChain([g.slot], app.uid);
      id = copy.id;
      g.chain.splice(g.index + 1, 0, copy);
    });
    if (id) ui.set({ selSlotId: id, revealSlot: id });
  }
  function copyChain() {
    const chain = curChain();
    if (!chain || !chain.length) { app.toast('Nothing to copy: this chain is empty', 'info'); return; }
    const data = JSON.stringify(chain);
    ui.clip = data;
    try { localStorage.setItem(CLIP_KEY, data); } catch {}
    app.toast(`Copied ${chain.length} effect${chain.length === 1 ? '' : 's'}`, 'ok');
    sync();
  }
  function readClip() {
    if (ui.clip) return ui.clip;
    try { return localStorage.getItem(CLIP_KEY); } catch { return null; }
  }
  function pasteChain() {
    let chain = null;
    try { chain = JSON.parse(readClip() || 'null'); } catch {}
    if (!Array.isArray(chain) || !chain.length) { app.toast('Copy a chain first', 'info'); return; }
    if (!curChain()) { app.toast('Select a layer to paste onto', 'info'); return; }
    store.update((d) => { curChain(d)?.push(...cloneChain(chain, app.uid)); });
    app.toast(`Pasted ${chain.length} effect${chain.length === 1 ? '' : 's'}`, 'ok');
  }
  function applyPreset(p, mode) {
    if (!curChain()) { app.toast('Select a layer first', 'info'); return; }
    store.update((d) => {
      const chain = curChain(d);
      if (!chain) return;
      const fresh = cloneChain(p.chain, app.uid);
      if (mode === 'replace') chain.splice(0, chain.length, ...fresh); else chain.push(...fresh);
    });
    app.toast(mode === 'replace' ? `Chain replaced with "${p.name}"` : `Appended "${p.name}"`, 'ok');
  }

  // ── chain presets popover ────────────────────────────────────────────────
  function openPresets() {
    const list = h('div', { class: 'preset-list' }, h('div', { class: 'label pop-title', text: 'Chain presets' }));
    let pop = null;
    const presets = app.presets.CHAIN_PRESETS || [];
    if (!presets.length) list.append(h('p', { class: 'pop-hint', text: 'No chain presets are available.' }));
    for (const p of presets) {
      const names = (p.chain || []).map((s) => FX[s.type]?.name || s.type).join(' · ');
      list.append(h('div', { class: 'preset-item' },
        h('div', { class: 'preset-text', title: `${p.blurb || ''}\n${names}`.trim() }, h('b', { text: p.name }), h('span', { text: p.blurb || names })),
        h('button', { class: 'btn small', type: 'button', text: 'Replace', title: 'Swap the whole chain for this preset', onclick: () => { pop.close(); applyPreset(p, 'replace'); } }),
        h('button', { class: 'btn small ghost', type: 'button', text: 'Append', title: 'Add this preset after the current effects', onclick: () => { pop.close(); applyPreset(p, 'append'); } })));
    }
    pop = popover(presetBtn, list, { align: 'end', side: 'top', class: 'popover-presets' });
  }

  // ── effect browser ───────────────────────────────────────────────────────
  function openBrowser() {
    if (!curChain()) { app.toast('Add or select a layer first', 'info'); return; }
    const search = h('input', { class: 'fx-search', type: 'search', placeholder: 'Search effects', autofocus: true, spellcheck: 'false', 'aria-label': 'Search effects' });
    const grid = h('div', { class: 'fx-browser-grid' });
    const cards = [];
    const cats = [...CATEGORIES];
    for (const id of Object.keys(FX)) if (!cats.includes(FX[id].category)) cats.push(FX[id].category);
    for (const cat of cats) {
      const ids = Object.keys(FX).filter((id) => FX[id].category === cat);
      if (!ids.length) continue;
      const sec = h('section', { class: 'fx-cat' }, h('h3', { class: 'label', text: cat }));
      const wrap = h('div', { class: 'fx-cards' });
      for (const id of ids) {
        const d = FX[id];
        const tags = [d.changesTime ? 'changes length' : null, d.space ? 'space' : null, paramsOf(d).some((p) => p.mod) ? 'mod' : null].filter(Boolean);
        const card = h('button', { class: 'fx-card', type: 'button' },
          h('span', { class: 'fx-card-name' }, d.name || pretty(id), tags.map((t) => h('i', { class: 'fx-tag', text: t }))),
          h('span', { class: 'fx-card-blurb', text: d.blurb || '' }));
        card.addEventListener('click', (e) => { addEffect(id); if (!e.shiftKey) m.close(); else app.toast(`Added ${d.name || id}`, 'ok'); });
        cards.push({ card, sec, hay: `${id} ${d.name} ${d.category} ${d.blurb}`.toLowerCase() });
        wrap.append(card);
      }
      sec.append(wrap);
      grid.append(sec);
    }
    const none = h('p', { class: 'fx-none', text: 'No effect matches that search.', hidden: true });
    grid.append(none);
    const filter = () => {
      const q = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      let shown = 0;
      for (const c of cards) { const ok = q.every((w) => c.hay.includes(w)); c.card.hidden = !ok; if (ok) shown++; }
      for (const sec of grid.querySelectorAll('.fx-cat')) sec.hidden = !sec.querySelector('.fx-card:not([hidden])');
      none.hidden = shown > 0;
    };
    search.addEventListener('input', filter);
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); cards.find((c) => !c.card.hidden)?.card.click(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); cards.find((c) => !c.card.hidden)?.card.focus(); }
    });
    const m = modal({
      title: 'Add effect', class: 'fx-browser', headExtra: h('label', { class: 'fx-search-wrap' }, h('span', { html: icon('search', 13) }), search), body: grid,
      foot: h('span', { class: 'foot-hint', text: 'Enter adds the first match · Shift-click adds several without closing' }),
    });
  }

  // ── modulation popover ───────────────────────────────────────────────────
  const MOD_NAMES = { lfo: 'LFO', env: 'Envelope', rand: 'Random', ramp: 'Ramp' };
  const MOD_HINT = {
    off: 'Nothing is moving this control.',
    lfo: 'A steady cycle swings the value around the knob position.',
    env: 'The louder the sound going in, the further the value moves.',
    rand: 'A smooth random wander around the knob position. Different on each exported variation.',
    ramp: 'The value glides from the knob position to the far end over the length of the clip.',
  };
  function openMod(slotId, pd, anchor) {
    const box = h('div', { class: 'mod-pop' });
    let pop = null;
    const write = (patch, key) => editSlot(slotId, (s) => { setMod(s, pd.id, patch); }, key ? 'mod.' + pd.id + '.' + key : null);
    const sliderRow = (label, o, text) => {
      const val = h('span', { class: 'mono row-val', text: text(o.value) });
      const s = slider({ ...o, label, onInput: (v) => { val.textContent = text(v); o.onInput(v); } });
      return h('div', { class: 'pop-row' }, h('span', { class: 'label', text: label }), s.el, val);
    };
    function fill() {
      const f = findSlot(store.doc, slotId);
      if (!f) { pop?.close(); return; }
      const m = modFor(f.slot, pd.id);
      const source = m && m.depth ? m.source : 'off';
      const cur = { ...MOD_DEFAULTS, ...(m || {}) };
      box.textContent = '';
      box.append(
        h('div', { class: 'pop-title' }, h('span', { class: 'label', text: 'Modulate' }), h('b', { text: pd.name || pd.id })),
        seg({
          class: 'wide', label: 'Modulation source', value: source,
          options: [{ value: 'off', label: 'Off' }, { value: 'lfo', label: 'LFO' }, { value: 'env', label: 'Envelope' }, { value: 'rand', label: 'Random' }, { value: 'ramp', label: 'Ramp' }],
          onChange: (v) => { if (v === 'off') write(null); else write({ source: v, depth: cur.depth || MOD_DEFAULTS.depth }); fill(); },
        }).el);
      if (source !== 'off') {
        box.append(sliderRow('Depth', { min: -100, max: 100, def: 25, step: 1, value: Math.round(cur.depth * 100), onInput: (v) => write({ depth: v / 100 }, 'depth') }, (v) => (v > 0 ? '+' : '') + Math.round(v) + '%'));
        if (source === 'lfo' || source === 'rand') {
          box.append(sliderRow('Rate', { min: 0.05, max: 40, def: 2, curve: 'log', value: cur.rate, origin: 0.05, onInput: (v) => write({ rate: v }, 'rate') }, (v) => (v < 10 ? v.toFixed(2) : v.toFixed(1)) + ' Hz'));
        }
        if (source === 'lfo') {
          box.append(h('div', { class: 'pop-row' }, h('span', { class: 'label', text: 'Shape' }), seg({
            class: 'grow', label: 'LFO shape', value: cur.shape,
            options: [{ value: 'sine', label: 'Sine' }, { value: 'tri', label: 'Tri' }, { value: 'square', label: 'Sqr' }, { value: 'saw', label: 'Saw' }, { value: 'sh', label: 'S&H', title: 'Sample and hold: a new random step each cycle' }],
            onChange: (v) => write({ shape: v }),
          }).el));
        }
        if (source === 'env') {
          box.append(
            sliderRow('Attack', { min: 0.1, max: 500, def: 10, curve: 'log', value: cur.attack, origin: 0.1, onInput: (v) => write({ attack: v }, 'attack') }, (v) => (v < 10 ? v.toFixed(1) : v.toFixed(0)) + ' ms'),
            sliderRow('Release', { min: 5, max: 2000, def: 120, curve: 'log', value: cur.release, origin: 5, onInput: (v) => write({ release: v }, 'release') }, (v) => v.toFixed(0) + ' ms'));
        }
      }
      box.append(h('p', { class: 'pop-hint', text: MOD_HINT[source] }));
      pop?.reposition();
    }
    fill();
    pop = popover(anchor, box, { align: 'center', class: 'popover-mod' });
  }

  // ── sync ─────────────────────────────────────────────────────────────────
  function sync() {
    const doc = store.doc;
    if (!doc) return;
    const master = ui.state.rackTab === 'master';
    const layer = doc.layers.find((l) => l.id === ui.state.selLayerId) || null;
    tabLayer.classList.toggle('on', !master); tabLayer.setAttribute('aria-selected', !master);
    tabMaster.classList.toggle('on', master); tabMaster.setAttribute('aria-selected', master);
    tabLayerText.textContent = layer ? layer.name : 'No layer selected';
    tabLayer.lastElementChild.textContent = layer ? String(layer.chain.length) : '';
    tabMaster.lastElementChild.textContent = String(doc.master.chain.length);
    tabLayer.style.setProperty('--lc', layer?.color || cssVar('--faint'));
    el.style.setProperty('--lc', master ? cssVar('--accent') : layer?.color || cssVar('--accent'));
    const chain = curChain(doc);
    const ids = chain ? chain.map((s) => s.id) : [];
    for (const [id, m] of modules) {
      const s = chain?.find((x) => x.id === id);
      if (!s || s.type !== m.type) { m.el.remove(); modules.delete(id); }
    }
    if (chain) {
      chain.forEach((s, i) => {
        let m = modules.get(s.id);
        if (!m) { m = createModule(s.id, s.type); modules.set(s.id, m); }
        m.update(s, doc);
        if (row.children[i] !== m.el) row.insertBefore(m.el, row.children[i] || null);
      });
    }
    if (row.lastElementChild !== addTile) row.append(addTile);
    addTile.hidden = !chain;
    emptyMsg.hidden = !!chain && ids.length > 0;
    if (!chain) emptyMsg.textContent = 'Select a layer to see its effects.';
    else if (!ids.length) emptyMsg.textContent = master ? 'The master chain is empty. Effects added here shape the whole creature after the layers are mixed.' : 'No effects on this layer yet. Add one, or start from a chain preset.';
    el.classList.toggle('is-empty', !ids.length);
    for (const b of [addBtn, presetBtn, copyBtn]) b.disabled = !chain;
    copyBtn.disabled = !ids.length;
    pasteBtn.disabled = !chain || !readClip();
    if (ui.state.selSlotId && !ids.includes(ui.state.selSlotId) && !findSlot(doc, ui.state.selSlotId)) ui.state.selSlotId = null;
    showErrors();
  }
  function showErrors() {
    const errs = new Map();
    for (const e of app.lastResult?.errors || []) if (e.slotId) errs.set(e.slotId, e.message);
    for (const [id, m] of modules) m.setError(errs.get(id) || '');
  }
  function reveal(slotId) {
    const m = modules.get(slotId);
    if (m) m.el.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
  }

  reorderable(row, {
    item: '.fx', handle: '.fx-grip', axis: 'x',
    onMove: (from, to) => store.update((d) => { const c = curChain(d); if (c) moveItem(c, from, to); }),
  });
  // a vertical wheel scrolls the rack sideways, unless a control under the pointer consumed it
  scroll.addEventListener('wheel', (e) => {
    if (e.defaultPrevented || Math.abs(e.deltaX) > Math.abs(e.deltaY) || scroll.scrollWidth <= scroll.clientWidth) return;
    scroll.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });
  el.addEventListener('keydown', (e) => {
    if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    const fx = e.target.closest?.('.fx');
    if (!fx) return;
    if (e.key === 'Delete' || (e.key === 'Backspace' && e.target === fx)) { e.preventDefault(); removeSlot(fx.dataset.id); }
  });

  store.on('change', sync);
  store.on('load', sync);
  store.on('render', showErrors);
  ui.on((changed) => {
    if ('rackTab' in changed || 'selLayerId' in changed || 'selSlotId' in changed) sync();
    if (changed.revealSlot) { const id = changed.revealSlot; ui.state.revealSlot = null; requestAnimationFrame(() => reveal(id)); }
  });
  sync();

  return { addEffect, removeSlot, duplicateSlot, openBrowser, copyChain, pasteChain };
}
