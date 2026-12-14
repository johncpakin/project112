// Creature Lab — library sidebar (owner: ui-panels).
// mountLibrary(el, app): Creatures / Takes / In the game, stacked, each with its own scroll area.
// Also exports the small DOM/modal helpers shared by exporter.js and guide.js.

import { openExporter } from './exporter.js';

export const TAKE_CATEGORIES = ['idle', 'alert', 'chase', 'attack', 'hurt', 'death', 'breath', 'spawn'];
const CATEGORY_HINT = {
  idle: 'ambient groans while wandering', alert: 'noticed you', chase: 'running at you', attack: 'the swing or bite',
  hurt: 'taking damage', death: 'going down', breath: 'close-up breathing', spawn: 'rising / appearing',
};
const FALLBACK_TYPES = ['shambler', 'runner', 'crawler', 'boss'];

// ───────────────────────── tiny DOM helpers ─────────────────────────

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk.startsWith('--') ? sk : sk.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()), sv); }
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'value' || k === 'disabled' || k === 'selected' || k === 'indeterminate') el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

const ICONS = {
  plus: '<path d="M8 3v10M3 8h10"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/>',
  trash: '<path d="M2.5 4.5h11M6.25 4.5V2.75h3.5V4.5M4 4.5l.7 8.75h6.6L12 4.5M6.75 7v4M9.25 7v4"/>',
  play: '<path d="M5 3.2v9.6L12.6 8z"/>',
  stop: '<rect x="4.25" y="4.25" width="7.5" height="7.5" rx="1"/>',
  mic: '<rect x="6" y="1.75" width="4" height="7.5" rx="2"/><path d="M3.5 7.75a4.5 4.5 0 0 0 9 0M8 12.25v2"/>',
  foley: '<path d="M2.5 13.5l5.25-5.25M6.25 6.75l3-3 3 3-3 3z"/><path d="M10.75 2.25l3 3"/>',
  import: '<path d="M8 2.25v8M4.75 7.25 8 10.5l3.25-3.25M2.75 11.5v2h10.5v-2"/>',
  export: '<path d="M8 10.5v-8M4.75 5.5 8 2.25l3.25 3.25M2.75 11.5v2h10.5v-2"/>',
  more: '<circle cx="3.5" cy="8" r=".6"/><circle cx="8" cy="8" r=".6"/><circle cx="12.5" cy="8" r=".6"/>',
  chevron: '<path d="M6 3.5 10.5 8 6 12.5"/>',
  back: '<path d="M10 3.5 5.5 8 10 12.5"/>',
  check: '<path d="M3.5 8.5l3 3 6-7"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  refresh: '<path d="M13.25 8a5.25 5.25 0 1 1-1.6-3.8M13.25 2.5v3.25H10"/>',
  folder: '<path d="M2 4.25c0-.55.45-1 1-1h3.25l1.5 1.5H13c.55 0 1 .45 1 1v6.5c0 .55-.45 1-1 1H3c-.55 0-1-.45-1-1z"/>',
  edit: '<path d="M10.5 2.75l2.75 2.75L6 12.75H3.25V10z"/>',
  dice: '<rect x="2.5" y="2.5" width="11" height="11" rx="2.25"/><circle cx="5.75" cy="5.75" r=".55"/><circle cx="10.25" cy="10.25" r=".55"/><circle cx="8" cy="8" r=".55"/><circle cx="10.25" cy="5.75" r=".55"/><circle cx="5.75" cy="10.25" r=".55"/>',
  drop: '<path d="M8 2.25v6.5M5.25 6 8 8.75 10.75 6"/><rect x="2.25" y="10.5" width="11.5" height="3.25" rx="1"/>',
  info: '<circle cx="8" cy="8" r="6"/><path d="M8 7.25v4M8 4.9v.1"/>',
  warn: '<path d="M8 2.25 14 13H2z"/><path d="M8 6.5v3M8 11.3v.1"/>',
  layers: '<path d="M8 2.5 14 5.5 8 8.5 2 5.5z"/><path d="M2 8.25l6 3 6-3M2 11l6 3 6-3"/>',
  file: '<path d="M4 1.75h5l3 3v9.5H4z"/><path d="M9 1.75v3h3"/>',
  wave: '<path d="M1.75 8h1.5M4.75 5v6M7.25 2.75v10.5M9.75 5.5v5M12.25 7v2M14.25 8h0"/>',
  book: '<path d="M2.25 3.25c1.75-.75 3.75-.75 5.75.5v9.5c-2-1.25-4-1.25-5.75-.5zM13.75 3.25c-1.75-.75-3.75-.75-5.75.5v9.5c2-1.25 4-1.25 5.75-.5z"/>',
};

export function icon(name, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'lib-svg' + (cls ? ' ' + cls : ''));
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name] || '';
  return svg;
}

export function ensurePanelsCss() {
  if (document.getElementById('creaturelab-panels-css')) return;
  const link = document.createElement('link');
  link.id = 'creaturelab-panels-css';
  link.rel = 'stylesheet';
  link.href = new URL('./panels.css', import.meta.url).href;
  document.head.appendChild(link);
}

export function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'creature';
}
export function uniqueSlug(name, existingIds) {
  const taken = new Set(existingIds);
  const base = slugify(name);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) { const id = `${base}-${String(i).padStart(2, '0')}`; if (!taken.has(id)) return id; }
}
export function fmtDur(sec) {
  if (!Number.isFinite(sec)) return '–';
  return sec < 10 ? sec.toFixed(1) + ' s' : Math.round(sec) + ' s';
}
export function fmtBytes(n) {
  if (!Number.isFinite(n)) return '–';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
export function cssVar(name, fallback = '') {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
export { store as prefs };

// ───────────────────────── waveforms ─────────────────────────

/** min/max pairs over `cols` columns of a stereo buffer (or a render result). */
export function peaksOf(buf, cols = 128) {
  const L = buf?.L, R = buf?.R || L;
  const out = new Float32Array(cols * 2);
  if (!L || !L.length) return out;
  const n = L.length;
  for (let c = 0; c < cols; c++) {
    const a = Math.floor((c * n) / cols), b = Math.max(a + 1, Math.floor(((c + 1) * n) / cols));
    let mn = 0, mx = 0;
    for (let i = a; i < b && i < n; i++) {
      const l = L[i], r = R[i];
      if (l < mn) mn = l; if (l > mx) mx = l;
      if (r < mn) mn = r; if (r > mx) mx = r;
    }
    out[c * 2] = mn; out[c * 2 + 1] = mx;
  }
  return out;
}

/** Draw min/max peaks into a canvas sized by CSS. normalize: scale so the loudest column fills the height. */
export function drawWave(canvas, peaks, { color, normalize = false, center = true } = {}) {
  if (!canvas || !peaks) return;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth || +canvas.dataset.w || 100));
  const hgt = Math.max(1, Math.round(canvas.clientHeight || +canvas.dataset.h || 16));
  if (canvas.width !== w * dpr || canvas.height !== hgt * dpr) { canvas.width = w * dpr; canvas.height = hgt * dpr; }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hgt);
  const cols = peaks.length / 2;
  let scale = 1;
  if (normalize) { let m = 0; for (let i = 0; i < peaks.length; i++) m = Math.max(m, Math.abs(peaks[i])); scale = m > 1e-4 ? 0.98 / m : 1; }
  const mid = hgt / 2;
  g.fillStyle = color || cssVar('--signal', '#6fc7b8');
  if (center) { g.globalAlpha = 0.35; g.fillRect(0, Math.floor(mid), w, 1); g.globalAlpha = 1; }
  const bw = w / cols;
  for (let c = 0; c < cols; c++) {
    const mn = Math.max(-1, peaks[c * 2] * scale), mx = Math.min(1, peaks[c * 2 + 1] * scale);
    const y0 = mid - mx * mid, y1 = mid - mn * mid;
    g.fillRect(c * bw, y0, Math.max(1, bw - (bw > 2 ? 0.6 : 0)), Math.max(1, y1 - y0));
  }
}

// ───────────────────────── modals ─────────────────────────

const modalStack = [];
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !modalStack.length) return;
  const top = modalStack[modalStack.length - 1];
  // only react when our dialog is the visually topmost thing in the modal root (another module's confirm may sit above it)
  if (top.back.parentNode && top.back.parentNode.lastElementChild !== top.back) return;
  if (document.querySelector('.lib-pop')) return; // the popover handles its own Escape
  e.preventDefault(); e.stopPropagation();
  top.requestClose();
});

/** Open a modal in #modal-root. beforeClose may return false / Promise<false> to keep it open. */
export function openModal({ title, sub, cls = '', onClose, beforeClose, dismissOnBackdrop = true } = {}) {
  ensurePanelsCss();
  const root = document.getElementById('modal-root') || document.body;
  const titleEl = h('div', { class: 'lib-modal-title' }, title);
  const subEl = h('div', { class: 'lib-modal-sub' }, sub || '');
  if (!sub) subEl.style.display = 'none';
  const head = h('div', { class: 'lib-modal-head modal-head' },
    h('div', { class: 'lib-modal-titles' }, titleEl, subEl),
  );
  const headActions = h('div', { class: 'lib-sec-actions' });
  head.append(headActions, h('button', { class: 'lib-icon-btn', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => m.requestClose() }, icon('close')));
  const body = h('div', { class: 'lib-modal-body modal-body' });
  const foot = h('div', { class: 'lib-modal-foot modal-foot' });
  const box = h('div', { class: `lib-modal modal ${cls}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': typeof title === 'string' ? title : 'Dialog' }, head, body, foot);
  const back = h('div', { class: 'lib-backdrop' }, box);
  let closed = false;
  const prevFocus = document.activeElement;
  const m = {
    back, box, head, headActions, body, foot, titleEl, subEl,
    get closed() { return closed; },
    setSub(t) { subEl.textContent = t || ''; subEl.style.display = t ? '' : 'none'; },
    close() {
      if (closed) return; closed = true;
      back.remove();
      const i = modalStack.indexOf(m); if (i >= 0) modalStack.splice(i, 1);
      try { prevFocus?.focus?.(); } catch { /* gone */ }
      onClose?.();
    },
    async requestClose() {
      if (closed) return;
      if (beforeClose) { const ok = await beforeClose(); if (ok === false) return; }
      m.close();
    },
  };
  back.addEventListener('mousedown', (e) => { if (e.target === back && dismissOnBackdrop) m.requestClose(); });
  root.append(back);
  modalStack.push(m);
  return m;
}

export function segmented(options, value, onChange, { disabled = [] } = {}) {
  const opts = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  const el = h('div', { class: 'lib-seg', role: 'radiogroup' });
  const btns = opts.map((o) => {
    const b = h('button', { type: 'button', role: 'radio', title: o.title, disabled: disabled.includes(o.value) || o.disabled }, o.label);
    b.addEventListener('click', () => { set(o.value); onChange?.(o.value); });
    el.append(b);
    return b;
  });
  function set(v) { opts.forEach((o, i) => { btns[i].classList.toggle('is-on', o.value === v); btns[i].setAttribute('aria-checked', String(o.value === v)); }); el.value = v; }
  set(value);
  el.set = set;
  return el;
}

/** Simple form dialog. fields: [{ id, label, type:'text'|'seg'|'color', value, options, hint }]. Resolves values or null. */
export function askForm({ title, sub, fields, ok = 'OK', validate }) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({ title, sub, cls: 'lib-modal-sm', onClose: () => { if (!done) resolve(null); } });
    const vals = {};
    const err = h('div', { class: 'lib-form-err' });
    const form = h('form', { class: 'lib-form', onsubmit: (e) => { e.preventDefault(); submit(); } });
    let firstInput = null;
    for (const f of fields) {
      vals[f.id] = f.value ?? '';
      let control;
      if (f.type === 'seg') control = segmented(f.options, f.value, (v) => { vals[f.id] = v; });
      else if (f.type === 'color') control = swatches(f.options, f.value, (v) => { vals[f.id] = v; });
      else {
        control = h('input', { class: 'lib-input', type: 'text', value: f.value ?? '', placeholder: f.placeholder || '', spellcheck: 'false', autocomplete: 'off', oninput: (e) => { vals[f.id] = e.target.value; err.textContent = ''; } });
        firstInput ||= control;
      }
      form.append(h('label', { class: 'lib-field' }, h('span', { class: 'lib-label' }, f.label), control, f.hint && h('span', { class: 'lib-hint' }, f.hint)));
    }
    form.append(err, h('button', { type: 'submit', style: { display: 'none' } }));
    m.body.append(form);
    m.foot.append(h('div', { class: 'lib-spacer' }),
      h('button', { class: 'lib-btn lib-btn-ghost', type: 'button', onclick: () => m.close() }, 'Cancel'),
      h('button', { class: 'lib-btn lib-btn-primary', type: 'button', onclick: submit }, ok));
    setTimeout(() => { firstInput?.focus(); firstInput?.select(); }, 30);
    function submit() {
      const e = validate?.(vals);
      if (e) { err.textContent = e; return; }
      done = true; m.close(); resolve(vals);
    }
  });
}

function swatches(colors, value, onChange) {
  const el = h('div', { class: 'lib-swatches' });
  const btns = colors.map((c) => {
    const b = h('button', { type: 'button', class: 'lib-swatch', title: c, style: { background: c } });
    b.addEventListener('click', () => { set(c); onChange(c); });
    el.append(b); return b;
  });
  function set(v) { colors.forEach((c, i) => btns[i].classList.toggle('is-on', c === v)); }
  set(value);
  return el;
}

// ───────────────────────── popover menu ─────────────────────────

let openPop = null;
export function closePopover() { openPop?.close(); }
/** items: [{ label, icon, onClick, checked, danger } | { header } | { sep:true } | { grid:[items] }] */
export function popover(anchor, items, { onClose } = {}) {
  closePopover();
  ensurePanelsCss();
  const pop = h('div', { class: 'lib-pop', role: 'menu' });
  const mk = (it) => h('button', {
    class: 'lib-pop-item' + (it.danger ? ' danger' : ''), role: 'menuitem', type: 'button',
    onclick: (e) => { e.stopPropagation(); close(); it.onClick?.(); },
  }, it.checked !== undefined ? h('span', { class: 'lib-pop-check' }, it.checked ? icon('check', 'sm') : '') : null,
  it.icon ? icon(it.icon) : null, h('span', null, it.label));
  for (const it of items) {
    if (it.sep) pop.append(h('div', { class: 'lib-pop-sep' }));
    else if (it.header) pop.append(h('div', { class: 'lib-pop-head' }, it.header));
    else if (it.grid) pop.append(h('div', { class: 'lib-pop-grid' }, it.grid.map(mk)));
    else pop.append(mk(it));
  }
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let x = r.right - pw, y = r.bottom + 4;
  if (x < 6) x = Math.min(r.left, window.innerWidth - pw - 6);
  if (y + ph > window.innerHeight - 6) y = Math.max(6, r.top - ph - 4);
  pop.style.left = x + 'px'; pop.style.top = y + 'px';
  const onDown = (e) => { if (!pop.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  const onScroll = (e) => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => { document.addEventListener('mousedown', onDown, true); }, 0);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', close);
  function close() {
    if (openPop !== api) return;
    openPop = null;
    pop.remove();
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', close);
    onClose?.();
  }
  const api = { close, el: pop };
  openPop = api;
  pop.querySelector('.lib-pop-item')?.focus();
  return api;
}

// ───────────────────────── registry (lazy) ─────────────────────────

let fxPromise = null;
/** Lazily loads the effect registry; resolves { FX, CATEGORIES } or { FX:{}, CATEGORIES:[] } if unavailable. */
export function loadRegistry() {
  fxPromise ||= import('../dsp/registry.js').then((m) => ({ FX: m.FX || {}, CATEGORIES: m.CATEGORIES || [] }))
    .catch((e) => { console.warn('[panels] registry unavailable:', e); fxPromise = null; return { FX: {}, CATEGORIES: [], error: e }; });
  return fxPromise;
}
export function fxName(FX, type) {
  return FX?.[type]?.name || String(type || '').replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

// ───────────────────────── creature preset import / export ─────────────────────────

function clone(o) { return JSON.parse(JSON.stringify(o)); }

export function exportPresetJson(app) {
  const d = clone(app.store.doc);
  d.takes = []; d.activeTakeId = null;
  const blob = new Blob([JSON.stringify({ ...d, exportedFrom: 'Creature Lab' }, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `${d.id || 'creature'}.creature.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  app.toast?.(`Downloaded ${d.name || d.id} as a preset file.`, 'ok');
}

export function importPresetFile(app) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
    input.addEventListener('change', async () => {
      const file = input.files?.[0]; input.remove();
      if (!file) return resolve(null);
      try {
        const d = JSON.parse(await file.text());
        if (!d || typeof d !== 'object' || !Array.isArray(d.layers)) throw new Error('That file is not a Creature Lab preset (no layers found).');
        delete d.exportedFrom;
        const existing = await app.api.creatures().catch(() => []);
        d.version = d.version || 1;
        d.name = String(d.name || file.name.replace(/\.(creature\.)?json$/i, '') || 'Imported');
        d.id = uniqueSlug(d.name, existing.map((x) => x.id).concat(app.store.doc?.id || []));
        d.takes = []; d.activeTakeId = null;
        let reset = 0;
        for (const l of d.layers) {
          if (l.source && l.source !== 'take') { l.source = 'take'; reset++; }
          for (const s of l.chain || []) if (s.sidechain) { s.sidechain = null; reset++; }
        }
        for (const s of d.master?.chain || []) if (s.sidechain) { s.sidechain = null; reset++; }
        await app.api.saveCreature(d);
        await app.loadDoc(d);
        app.toast?.(`Imported “${d.name}”.` + (reset ? ` ${reset} pinned recording link${reset > 1 ? 's were' : ' was'} reset, since recordings do not travel with presets.` : ''), 'ok');
        resolve(d);
      } catch (e) {
        app.toast?.(e.message || String(e), 'error');
        resolve(null);
      }
    });
    document.body.append(input);
    input.click();
  });
}

// ───────────────────────── preset card (gallery) ─────────────────────────

const MACRO_LABEL = { size: 'Size', humanity: 'Humanity', aggression: 'Aggression', demonic: 'Demonic', decay: 'Decay', instability: 'Instability', wetness: 'Wetness', multiplicity: 'Multiplicity' };
const MACRO_NEUTRAL = { size: 0, humanity: 1 };

function presetCard(p, FX) {
  const doc = p.doc || {};
  const layers = doc.layers || [];
  const diagram = h('div', { class: 'lib-gal-diagram' });
  layers.slice(0, 6).forEach((l, i) => {
    const chain = (l.chain || []);
    const chainEl = h('span', { class: 'lib-gal-chain' });
    if (l.source && l.source !== 'take') chainEl.append(h('span', { class: 'lib-gal-pinned', title: 'Plays a pinned recording' }, 'pinned ›'));
    if (!chain.length) chainEl.append(h('span', { class: 'lib-gal-dry' }, 'clean'));
    chain.forEach((s, j) => {
      const chip = h('span', { class: 'lib-gal-fx' + (s.on === false ? ' off' : '') }, fxName(FX, s.type));
      chainEl.append(j ? h('span', { class: 'lib-gal-step' }, h('span', { class: 'lib-gal-arrow' }, '›'), chip) : chip);
    });
    diagram.append(h('div', { class: 'lib-gal-layer' },
      h('span', { class: 'lib-gal-lname', style: { '--lc': l.color || `var(--layer-${(i % 6) + 1})` }, title: l.name }, l.name || `Layer ${i + 1}`),
      chainEl));
  });
  if (layers.length > 6) diagram.append(h('span', { class: 'lib-hint' }, `+ ${layers.length - 6} more layers`));
  const macros = Object.entries(doc.macros || {})
    .filter(([k, v]) => typeof v === 'number' && Math.abs(v - (MACRO_NEUTRAL[k] ?? 0)) > 0.02)
    .map(([k, v]) => h('span', { class: 'lib-chip' }, `${MACRO_LABEL[k] || k} ${k === 'size' && v > 0 ? '+' : ''}${(+v).toFixed(2).replace(/0$/, '')}`));
  return h('button', { class: 'lib-gal-card', type: 'button', style: { '--card': p.color || 'var(--accent)' } },
    presetArt(p),
    h('div', { class: 'lib-gal-top' }, h('span', { class: 'lib-dot', style: { background: p.color || 'var(--accent)' } }),
      h('span', { class: 'lib-gal-name' }, p.name), p.gameType ? h('span', { class: 'lib-chip' }, p.gameType) : null),
    p.blurb ? h('p', { class: 'lib-gal-blurb' }, p.blurb) : null,
    layers.length ? diagram : null,
    macros.length ? h('div', { class: 'lib-gal-macros' }, macros) : null,
    h('div', { class: 'lib-gal-foot' },
      h('span', { class: 'lib-hint lib-num' }, `${layers.length} layer${layers.length === 1 ? '' : 's'}`),
      h('span', { class: 'lib-gal-cta' }, 'Use this', icon('chevron', 'sm'))));
}

// Optional card art: drop img/presets/<presetId>.jpg into studio/public and it appears; missing files just hide.
function presetArt(p) {
  const img = h('img', { class: 'lib-gal-art-img', alt: '', src: `img/presets/${p.id}.jpg` });
  const wrap = h('div', { class: 'lib-gal-art' }, img);
  wrap.hidden = true;
  img.addEventListener('load', () => { wrap.hidden = false; });
  img.addEventListener('error', () => wrap.remove());
  return wrap;
}

// ───────────────────────── the sidebar ─────────────────────────

export function mountLibrary(el, app) {
  ensurePanelsCss();
  const api = app.api;
  el.classList.add('lib-root');
  el.textContent = '';

  const S = {
    creatures: [], info: null, exports: [], exportsErr: null, exportsLoading: false,
    sig: {}, collapsed: store.get('creaturelab.lib.collapsed', {}),
    rows: new Map(), peaks: new Map(), peaksPending: new Set(),
    playingTake: null, playTimer: 0, editing: null, menuFor: null,
    audio: null, playingExport: null,
  };
  const docNow = () => app.store?.doc || null;
  const takesNow = () => docNow()?.takes || [];

  // ── section scaffolding
  function section(key, title, actions = []) {
    const count = h('span', { class: 'lib-sec-count' });
    const toggle = h('button', { class: 'lib-sec-toggle', type: 'button', title: 'Collapse / expand', 'aria-expanded': 'true' }, icon('chevron'), h('span', { class: 'lib-sec-title' }, title), count);
    const head = h('div', { class: 'lib-sec-head' }, toggle, h('div', { class: 'lib-sec-actions' }, actions));
    const body = h('div', { class: 'lib-scroll' });
    const sec = h('section', { class: `lib-sec lib-sec-${key}` + (S.collapsed[key] ? ' is-collapsed' : '') }, head, body);
    toggle.addEventListener('click', () => {
      S.collapsed[key] = !S.collapsed[key];
      sec.classList.toggle('is-collapsed', !!S.collapsed[key]);
      toggle.setAttribute('aria-expanded', String(!S.collapsed[key]));
      store.set('creaturelab.lib.collapsed', S.collapsed);
    });
    el.append(sec);
    return { sec, body, count };
  }

  const C = section('creatures', 'Creatures', [
    h('button', { class: 'lib-btn lib-btn-sm', type: 'button', title: 'New creature from a preset', onclick: () => openPresetGallery() }, icon('plus', 'sm'), 'New'),
  ]);
  const fileInput = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.ogg,.m4a,.aif,.aiff,.flac', multiple: true, style: { display: 'none' } });
  fileInput.addEventListener('change', async () => {
    const files = [...(fileInput.files || [])];
    fileInput.value = '';
    if (!files.length) return;
    try {
      await app.takes.importFiles(files); // takes.js reports success / failures itself
    } catch (e) { app.toast?.(e.message || String(e), 'error'); }
  });
  const T = section('takes', 'Takes');
  T.sec.append(
    h('div', { class: 'lib-sec-foot' },
      h('button', { class: 'lib-btn lib-btn-rec', type: 'button', title: 'Record a new take', onclick: () => app.takes.record() }, h('span', { class: 'lib-rec-dot' }), 'Record'),
      h('button', { class: 'lib-btn', type: 'button', title: 'Import audio files', onclick: () => fileInput.click() }, icon('import'), 'Import'),
      fileInput),
    h('div', { class: 'lib-drop-hint' }, icon('drop'), 'Or drop audio files anywhere in the window'),
  );
  const E = section('exports', 'In the game', [
    h('button', { class: 'lib-icon-btn', type: 'button', title: 'Refresh', onclick: () => refreshExports() }, icon('refresh')),
  ]);
  const ePath = h('span', { class: 'lib-path', title: '' });
  E.sec.append(h('div', { class: 'lib-sec-foot' }, icon('folder'), ePath,
    h('button', { class: 'lib-btn lib-btn-sm', type: 'button', style: { flex: 'none' }, onclick: () => openExporter(app) }, icon('export', 'sm'), 'Send…')));

  // ── data loading
  async function refreshCreatures() {
    try { S.creatures = await api.creatures(); } catch (e) { console.warn('[library] creatures:', e); }
    renderCreatures(true);
  }
  /** The game character this creature's sounds go to: the one last chosen in "Send to game", else its game type. */
  function gameId() {
    const d = docNow();
    if (!d) return null;
    return store.get('creaturelab.send.target', {})[d.id] || d.gameType || d.id;
  }
  async function refreshExports() {
    const id = gameId();
    if (!id) return;
    S.exportsLoading = true;
    try { S.exports = await api.exports(id); S.exportsErr = null; } catch (e) { S.exports = []; S.exportsErr = e.message || String(e); }
    S.exportsLoading = false;
    if (gameId() === id) renderExports(true);
  }
  api.info().then((i) => { S.info = i; renderExports(true); }).catch(() => {});

  // ══════════════ Creatures ══════════════
  function creatureList() {
    const cur = docNow();
    const list = S.creatures.map((d) => (cur && d.id === cur.id ? cur : d));
    if (cur && !list.some((d) => d.id === cur.id)) list.push(cur);
    return list.sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
  }
  function renderCreatures(force) {
    const list = creatureList();
    const cur = docNow();
    const sig = JSON.stringify([cur?.id, list.map((d) => [d.id, d.name, d.color, d.gameType, (d.takes || []).length])]);
    if (!force && sig === S.sig.c) return;
    S.sig.c = sig;
    C.count.textContent = list.length ? String(list.length) : '';
    C.body.textContent = '';
    if (!list.length) {
      C.body.append(h('div', { class: 'lib-empty' }, 'No creatures yet.', h('br'),
        h('button', { class: 'lib-btn lib-btn-sm', onclick: () => openPresetGallery() }, icon('plus', 'sm'), 'New creature')));
      return;
    }
    for (const d of list) {
      const n = (d.takes || []).length;
      const active = cur && d.id === cur.id;
      const row = h('div', { class: 'lib-item lib-creature' + (active ? ' is-active' : ''), tabindex: 0, role: 'button', title: active ? 'Current creature' : `Open ${d.name || d.id}` },
        h('span', { class: 'lib-dot', style: { background: d.color || 'var(--accent)' } }),
        h('span', { class: 'lib-item-main' },
          h('span', { class: 'lib-item-name' }, d.name || d.id),
          h('span', { class: 'lib-item-meta' }, d.gameType ? h('span', { class: 'lib-chip' }, d.gameType) : null,
            h('span', { class: 'lib-num' }, `${n} take${n === 1 ? '' : 's'}`))),
        h('span', { class: 'lib-item-actions' },
          h('button', { class: 'lib-icon-btn', type: 'button', title: 'Duplicate', onclick: (e) => { e.stopPropagation(); duplicateCreature(d); } }, icon('copy')),
          h('button', { class: 'lib-icon-btn danger', type: 'button', title: list.length > 1 ? 'Delete' : 'The last creature cannot be deleted', disabled: list.length <= 1, onclick: (e) => { e.stopPropagation(); deleteCreature(d); } }, icon('trash'))));
      const open = () => { if (!active) openCreature(d.id); };
      row.addEventListener('click', open);
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === row) open(); });
      C.body.append(row);
      if (active && force) requestAnimationFrame(() => row.scrollIntoView({ block: 'nearest' }));
    }
  }

  async function openCreature(id) {
    try {
      // Fetch fresh: the cached copy may predate edits that were autosaved since.
      const docs = await api.creatures();
      S.creatures = docs;
      const d = docs.find((x) => x.id === id);
      if (!d) { app.toast?.('That creature no longer exists on disk.', 'error'); renderCreatures(true); return; }
      await app.loadDoc(d);
    } catch (e) { app.toast?.(e.message || String(e), 'error'); }
  }

  async function duplicateCreature(d) {
    const v = await askForm({
      title: 'Duplicate creature', sub: `Copies “${d.name || d.id}” with all of its takes.`, ok: 'Duplicate',
      fields: [{ id: 'name', label: 'Name', value: `${d.name || d.id} 2` }],
      validate: (x) => (!x.name.trim() ? 'Give it a name.' : null),
    });
    if (!v) return;
    try {
      const cur = docNow();
      if (cur && cur.id === d.id) await api.saveCreature(cur); // make sure the copy has the latest edits
      const ids = (await api.creatures()).map((x) => x.id);
      const to = uniqueSlug(v.name, ids);
      const nd = await api.duplicateCreature(d.id, to, v.name.trim());
      await app.loadDoc(nd);
      app.toast?.(`Duplicated as “${v.name.trim()}”.`, 'ok');
    } catch (e) { app.toast?.(e.message || String(e), 'error'); }
  }

  async function deleteCreature(d) {
    const list = creatureList();
    if (list.length <= 1) { app.toast?.('Keep at least one creature. Make a new one first, then delete this.', 'error'); return; }
    const n = (d.takes || []).length;
    const ok = await app.confirm(`Delete “${d.name || d.id}”? Its settings${n ? ` and ${n} take${n > 1 ? 's' : ''}` : ''} move to the studio trash folder. Sound files already exported to the game stay where they are.`, { danger: true, ok: 'Delete', title: 'Delete creature' });
    if (!ok) return;
    try {
      if (docNow()?.id === d.id) {
        const docs = await api.creatures();
        const next = docs.find((x) => x.id !== d.id) || list.find((x) => x.id !== d.id);
        await app.loadDoc(next);
      }
      await api.deleteCreature(d.id);
      S.creatures = S.creatures.filter((x) => x.id !== d.id);
      await refreshCreatures();
      app.toast?.(`Deleted “${d.name || d.id}”.`, 'ok');
    } catch (e) { app.toast?.(e.message || String(e), 'error'); }
  }

  // ── preset gallery
  async function openPresetGallery() {
    const presets = app.presets?.CREATURE_PRESETS || [];
    const m = openModal({ title: 'New creature', sub: 'Start from a tuned voice and make it yours, or begin with an empty layer.', cls: 'lib-gallery' });
    const [{ FX }, info] = await Promise.all([loadRegistry(), S.info ? Promise.resolve(S.info) : api.info().catch(() => null)]);
    if (info) S.info = info;
    if (m.closed) return;
    const types = info?.gameTypes?.length ? info.gameTypes : FALLBACK_TYPES;
    m.foot.append(
      h('button', { class: 'lib-link', type: 'button', onclick: async () => { const d = await importPresetFile(app); if (d) m.close(); } }, icon('import'), 'Import a preset file…'),
      h('div', { class: 'lib-spacer' }),
      h('span', { class: 'lib-hint' }, `${presets.length} presets`));
    showGrid();

    function showGrid() {
      m.body.textContent = '';
      m.box.classList.remove('is-form');
      m.setSub('Start from a tuned voice and make it yours, or begin with an empty layer.');
      const grid = h('div', { class: 'lib-gal-grid' });
      for (const p of presets) {
        const card = presetCard(p, FX);
        card.addEventListener('click', () => showForm(p));
        grid.append(card);
      }
      const blank = h('button', { class: 'lib-gal-card lib-gal-blank', type: 'button' },
        icon('plus'), h('div', { class: 'lib-gal-name', style: { flex: 'none' } }, 'Blank'),
        h('p', { class: 'lib-gal-blurb' }, 'One clean layer and nothing else. Build the chain from scratch.'));
      blank.addEventListener('click', () => showForm(null));
      grid.append(blank);
      m.body.append(grid);
      grid.querySelector('.lib-gal-card')?.focus();
    }

    function showForm(p) {
      m.body.textContent = '';
      m.box.classList.add('is-form');
      m.setSub(p ? `Based on ${p.name}. You can change everything afterwards.` : 'An empty creature with a single clean layer.');
      const ids = creatureList().map((d) => d.id);
      let name = p ? p.name : 'New creature';
      let type = p?.gameType && types.includes(p.gameType) ? p.gameType : (types[0] || '');
      const palette = [p?.color, '--layer-1', '--layer-2', '--layer-3', '--layer-4', '--layer-5', '--layer-6']
        .filter(Boolean).map((c) => (c.startsWith('--') ? cssVar(c) : c)).filter((c, i, a) => c && a.indexOf(c) === i);
      let color = palette[0] || cssVar('--accent');
      const idPreview = h('span', { class: 'lib-mono' });
      const err = h('div', { class: 'lib-form-err' });
      const updateId = () => { idPreview.textContent = `public/audio/zombies/${uniqueSlug(name, ids)}/`; };
      const nameInput = h('input', { class: 'lib-input', type: 'text', value: name, spellcheck: 'false', autocomplete: 'off', oninput: (e) => { name = e.target.value; err.textContent = ''; updateId(); } });
      updateId();
      const form = h('form', { class: 'lib-form', onsubmit: (e) => { e.preventDefault(); create(); } },
        h('label', { class: 'lib-field' }, h('span', { class: 'lib-label' }, 'Name'), nameInput,
          h('span', { class: 'lib-hint' }, 'Game files go to ', idPreview)),
        h('div', { class: 'lib-field' }, h('span', { class: 'lib-label' }, 'Game type'),
          segmented(types, type, (v) => { type = v; }),
          h('span', { class: 'lib-hint' }, 'Which enemy in the game this voice is for. It only labels the export; any creature can be used for any type.')),
        h('div', { class: 'lib-field' }, h('span', { class: 'lib-label' }, 'Color'), swatches(palette, color, (v) => { color = v; })),
        err,
        h('button', { type: 'submit', style: { display: 'none' } }));
      const preview = p ? presetCard(p, FX) : h('div', { class: 'lib-gal-card lib-gal-blank' }, icon('plus'), h('div', { class: 'lib-gal-name', style: { flex: 'none' } }, 'Blank'), h('p', { class: 'lib-gal-blurb' }, 'One clean layer. Add effects from the rack.'));
      preview.tabIndex = -1;
      preview.querySelector('.lib-gal-foot')?.remove();
      m.body.append(h('div', { class: 'lib-gal-step2' }, preview, form));
      m.foot.textContent = '';
      const createBtn = h('button', { class: 'lib-btn lib-btn-primary', type: 'button', onclick: () => create() }, 'Create creature');
      m.foot.append(h('button', { class: 'lib-btn lib-btn-ghost', type: 'button', onclick: () => { m.foot.textContent = ''; m.foot.append(h('div', { class: 'lib-spacer' })); showGrid(); } }, icon('back'), 'All presets'),
        h('div', { class: 'lib-spacer' }), createBtn);
      setTimeout(() => { nameInput.focus(); nameInput.select(); }, 30);

      async function create() {
        const nm = name.trim();
        if (!nm) { err.textContent = 'Give it a name.'; nameInput.focus(); return; }
        createBtn.disabled = true;
        try {
          const existing = await api.creatures().catch(() => S.creatures);
          const id = uniqueSlug(nm, existing.map((d) => d.id).concat(ids));
          const doc = p ? app.presets.newDoc(p.id) : app.presets.newDoc();
          doc.id = id; doc.name = nm; doc.gameType = type; doc.color = color;
          doc.takes = doc.takes || []; doc.activeTakeId = doc.activeTakeId ?? null;
          await api.saveCreature(doc);
          await app.loadDoc(doc);
          m.close();
          app.toast?.(`Created “${nm}”. Record or import a take to hear it.`, 'ok');
        } catch (e) {
          createBtn.disabled = false;
          err.textContent = e.message || String(e);
        }
      }
    }
  }

  // ══════════════ Takes ══════════════
  function pinnedBy(takeId) {
    return (docNow()?.layers || []).filter((l) => l.source === takeId);
  }

  function makeRow(t) {
    const kind = h('span', { class: 'lib-take-kind' });
    const name = h('span', { class: 'lib-take-name' });
    const pin = h('span', { class: 'lib-chip signal lib-take-pin', title: 'Pinned on a layer: plays under every take' }, 'pinned');
    const dur = h('span', { class: 'lib-take-dur lib-num' });
    const canvas = h('canvas', { class: 'lib-wave', 'data-h': 16 });
    const play = h('button', { class: 'lib-icon-btn', type: 'button', title: 'Audition the raw take' }, icon('play'));
    const more = h('button', { class: 'lib-icon-btn lib-more', type: 'button', title: 'Category, rename, delete' }, icon('more'));
    const el = h('div', { class: 'lib-take', tabindex: 0, 'data-id': t.id },
      kind, h('div', { class: 'lib-take-main' }, h('div', { class: 'lib-take-line' }, name, pin, dur), canvas),
      h('div', { class: 'lib-take-btns' }, play, more));
    const row = { id: t.id, el, kind, name, pin, dur, canvas, play, more, sig: '', drawnKey: '' };
    el.addEventListener('click', (e) => {
      if (e.target.closest('button, input')) return;
      if (docNow()?.activeTakeId !== row.id) app.takes.setActive(row.id);
    });
    el.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) startRename(row); });
    el.addEventListener('keydown', (e) => {
      if (e.target !== el) return;
      if (e.key === 'Enter') app.takes.setActive(row.id);
      else if (e.key === ' ') { e.preventDefault(); togglePlayTake(row.id); }
      else if (e.key === 'F2') startRename(row);
    });
    play.addEventListener('click', (e) => { e.stopPropagation(); togglePlayTake(row.id); });
    more.addEventListener('click', (e) => { e.stopPropagation(); takeMenu(row); });
    return row;
  }

  function updateRow(row, t, active) {
    const pins = pinnedBy(t.id).length;
    const sig = JSON.stringify([t.name, t.kind, t.dur, active, pins, S.playingTake === t.id, S.editing === t.id]);
    if (sig !== row.sig) {
      row.sig = sig;
      row.el.classList.toggle('is-active', !!active);
      row.el.setAttribute('aria-current', active ? 'true' : 'false');
      row.kind.textContent = '';
      row.kind.append(icon(t.kind === 'foley' ? 'foley' : 'mic'));
      row.kind.title = t.kind === 'foley' ? 'Foley (not a voice)' : 'Voice';
      if (S.editing !== t.id) { row.name.textContent = t.name || 'Untitled'; row.name.title = `${t.name || ''} (double-click to rename)`; }
      row.pin.style.display = pins ? '' : 'none';
      row.dur.textContent = fmtDur(t.dur);
      row.play.textContent = '';
      row.play.append(icon(S.playingTake === t.id ? 'stop' : 'play'));
      row.play.classList.toggle('is-on', S.playingTake === t.id);
    }
    ensureWave(row, t);
  }

  function ensureWave(row, t) {
    const key = `${docNow()?.id}:${t.id}:${t.file || ''}`;
    if (row.drawnKey === key && row.canvas.width > 1) return;
    const pk = S.peaks.get(key);
    if (pk) {
      if (!row.canvas.isConnected || !row.canvas.clientWidth) return; // drawn after layout
      drawWave(row.canvas, pk, { normalize: true, color: cssVar('--signal', '#6fc7b8') });
      row.drawnKey = key;
      return;
    }
    if (S.peaksPending.has(key)) return;
    S.peaksPending.add(key);
    Promise.resolve().then(() => app.takes.buffer(t.id)).then((buf) => {
      S.peaks.set(key, peaksOf(buf, 96));
    }).catch((e) => {
      console.warn('[library] take buffer', t.id, e);
      S.peaks.set(key, new Float32Array(192));
    }).finally(() => {
      S.peaksPending.delete(key);
      const r = S.rows.get(t.id);
      if (r) requestAnimationFrame(() => ensureWave(r, t));
    });
  }

  function renderTakes(force) {
    const doc = docNow();
    const takes = takesNow();
    T.count.textContent = takes.length ? String(takes.length) : '';
    const structSig = JSON.stringify([doc?.id, takes.map((t) => [t.id, t.category])]);
    const restructure = force || structSig !== S.sig.tStruct;
    // drop rows of deleted takes
    const ids = new Set(takes.map((t) => t.id));
    for (const [id, r] of S.rows) if (!ids.has(id)) { r.el.remove(); S.rows.delete(id); }
    if (restructure) {
      S.sig.tStruct = structSig;
      T.body.textContent = '';
      if (!takes.length) {
        T.body.append(h('div', { class: 'lib-empty' },
          'No takes yet. Record a growl, or import any audio file.', h('br'),
          'A creature can hold many takes: one per sound you need in the game.'));
      } else {
        const cats = [...TAKE_CATEGORIES, ...new Set(takes.map((t) => t.category).filter((c) => !TAKE_CATEGORIES.includes(c)))];
        for (const cat of cats) {
          const group = takes.filter((t) => (t.category || 'idle') === cat || (!t.category && cat === 'idle'));
          if (!group.length) continue;
          T.body.append(h('div', { class: 'lib-group-head', title: CATEGORY_HINT[cat] || '' }, cat, h('span', { class: 'lib-num' }, String(group.length))));
          for (const t of group) {
            let row = S.rows.get(t.id);
            if (!row) { row = makeRow(t); S.rows.set(t.id, row); }
            T.body.append(row.el);
          }
        }
      }
    }
    for (const t of takes) {
      const row = S.rows.get(t.id);
      if (row) updateRow(row, t, doc?.activeTakeId === t.id);
    }
    if (restructure) requestAnimationFrame(() => { for (const t of takesNow()) { const r = S.rows.get(t.id); if (r) ensureWave(r, t); } });
  }

  async function togglePlayTake(id) {
    clearTimeout(S.playTimer);
    stopExportAudio();
    if (S.playingTake === id) { S.playingTake = null; app.stop?.(); renderTakes(); return; }
    try {
      const buf = await app.takes.buffer(id);
      app.play(buf);
      S.playingTake = id;
      renderTakes();
      const sec = (buf?.L?.length || 0) / 48000;
      S.playTimer = setTimeout(() => { if (S.playingTake === id) { S.playingTake = null; renderTakes(); } }, sec * 1000 + 150);
    } catch (e) { app.toast?.(e.message || String(e), 'error'); }
  }

  function startRename(row) {
    if (S.editing) return;
    const t = takesNow().find((x) => x.id === row.id);
    if (!t) return;
    S.editing = row.id;
    const input = h('input', { class: 'lib-input lib-input-inline', type: 'text', value: t.name || '', spellcheck: 'false' });
    row.name.textContent = '';
    row.name.append(input);
    input.focus(); input.select();
    let finished = false;
    const finish = (commit) => {
      if (finished) return; finished = true;
      const v = input.value.trim();
      S.editing = null; row.sig = '';
      if (commit && v && v !== t.name) {
        app.store.update((d) => { const x = (d.takes || []).find((k) => k.id === row.id); if (x) x.name = v; }, { render: false });
      } else renderTakes();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('dblclick', (e) => e.stopPropagation());
  }

  function takeMenu(row) {
    const t = takesNow().find((x) => x.id === row.id);
    if (!t) return;
    row.more.classList.add('is-open');
    const setMeta = (patch) => app.store.update((d) => { const x = (d.takes || []).find((k) => k.id === row.id); if (x) Object.assign(x, patch); }, { render: false });
    popover(row.more, [
      { header: 'Category' },
      { grid: TAKE_CATEGORIES.map((c) => ({ label: c, checked: (t.category || 'idle') === c, onClick: () => setMeta({ category: c }) })) },
      { sep: true },
      { header: 'Kind' },
      { label: 'Voice', icon: 'mic', checked: t.kind !== 'foley', onClick: () => setMeta({ kind: 'voice' }) },
      { label: 'Foley (not a voice)', icon: 'foley', checked: t.kind === 'foley', onClick: () => setMeta({ kind: 'foley' }) },
      { sep: true },
      { label: 'Make active', icon: 'wave', onClick: () => app.takes.setActive(row.id) },
      { label: 'Rename', icon: 'edit', onClick: () => startRename(row) },
      { label: 'Delete take…', icon: 'trash', danger: true, onClick: () => deleteTake(t) },
    ], { onClose: () => row.more.classList.remove('is-open') });
  }

  async function deleteTake(t) {
    const pins = pinnedBy(t.id);
    const msg = `Delete the take “${t.name || 'Untitled'}”? The recording moves to the studio trash folder.`
      + (pins.length ? ` It is pinned on ${pins.length} layer${pins.length > 1 ? 's' : ''} (${pins.map((l) => l.name).join(', ')}), which will switch back to playing the active take.` : '');
    if (!(await app.confirm(msg, { danger: true, ok: 'Delete', title: 'Delete take' }))) return;
    try {
      if (S.playingTake === t.id) { app.stop?.(); S.playingTake = null; }
      await app.takes.remove(t.id);
    } catch (e) { app.toast?.(e.message || String(e), 'error'); }
  }

  // ══════════════ In the game ══════════════
  function stopExportAudio() {
    if (S.audio) { S.audio.pause(); S.audio = null; }
    if (S.playingExport) { S.playingExport = null; renderExports(true); }
  }
  function playExport(file) {
    const id = gameId();
    const mtime = (S.exports || []).find((x) => x.file === file)?.mtime;
    if (S.playingExport === file) { stopExportAudio(); return; }
    stopExportAudio();
    if (S.playingTake) { S.playingTake = null; app.stop?.(); renderTakes(); }
    const url = api.exportUrl(id, file);
    const a = new Audio(mtime ? `${url}${url.includes('?') ? '&' : '?'}v=${Math.round(mtime)}` : url); // bust the cache when a file was replaced
    S.audio = a; S.playingExport = file;
    a.addEventListener('ended', () => { if (S.audio === a) { S.audio = null; S.playingExport = null; renderExports(true); } });
    a.play().catch((e) => { app.toast?.(`Could not play ${file}: ${e.message}`, 'error'); S.audio = null; S.playingExport = null; renderExports(true); });
    renderExports(true);
  }
  async function deleteExport(file) {
    const id = gameId();
    if (!(await app.confirm(`Remove ${file} from the game? It moves to the studio trash folder and the game's sound list is updated.`, { danger: true, ok: 'Remove', title: 'Remove from game' }))) return;
    try {
      if (S.playingExport === file) stopExportAudio();
      await api.deleteExport(id, file);
      await refreshExports();
    } catch (e) { app.toast?.(e.message || String(e), 'error'); }
  }

  function renderExports(force) {
    const doc = docNow();
    const list = S.exports || [];
    const sig = JSON.stringify([doc?.id, list.map((x) => [x.file, x.size, x.mtime]), S.playingExport, S.exportsErr, !!S.info]);
    if (!force && sig === S.sig.e) return;
    S.sig.e = sig;
    const total = list.reduce((a, x) => a + (x.size || 0), 0);
    E.count.textContent = list.length ? `${list.length} · ${fmtBytes(total)}` : '';
    const dir = `${(S.info?.exportDir || 'public/audio/zombies').replace(/\/+$/, '')}/${gameId() || ''}/`;
    ePath.textContent = dir; ePath.title = dir;
    E.body.textContent = '';
    if (S.exportsErr) { E.body.append(h('div', { class: 'lib-empty' }, `Could not read the export folder: ${S.exportsErr}`)); return; }
    if (!list.length) {
      E.body.append(h('div', { class: 'lib-empty' }, `Nothing in the game yet for the ${gameId() || 'character'}. “Send to game” saves your sounds to a game character.`));
      return;
    }
    const byCat = new Map();
    for (const x of list) {
      const cat = x.category || (String(x.file).match(/^([a-z]+)_/)?.[1]) || 'other';
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat).push(x);
    }
    const cats = [...TAKE_CATEGORIES.filter((c) => byCat.has(c)), ...[...byCat.keys()].filter((c) => !TAKE_CATEGORIES.includes(c))];
    for (const cat of cats) {
      const files = byCat.get(cat).sort((a, b) => String(a.file).localeCompare(String(b.file), undefined, { numeric: true }));
      E.body.append(h('div', { class: 'lib-group-head' }, cat, h('span', { class: 'lib-num' }, String(files.length))));
      for (const x of files) {
        const playing = S.playingExport === x.file;
        E.body.append(h('div', { class: 'lib-exp', title: `${x.file} · ${fmtBytes(x.size)}${x.mtime ? ' · ' + new Date(x.mtime).toLocaleString() : ''}` },
          h('button', { class: 'lib-icon-btn' + (playing ? ' is-on' : ''), type: 'button', title: playing ? 'Stop' : 'Play', onclick: () => playExport(x.file) }, icon(playing ? 'stop' : 'play')),
          h('span', { class: 'lib-exp-name' }, x.file),
          h('span', { class: 'lib-exp-size' }, fmtBytes(x.size)),
          h('button', { class: 'lib-icon-btn danger', type: 'button', title: 'Remove from the game', onclick: () => deleteExport(x.file) }, icon('trash'))));
      }
    }
  }

  // ── wiring
  let rafPending = false;
  const scheduleChange = () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => { rafPending = false; renderCreatures(); renderTakes(); });
  };
  const offs = [];
  offs.push(app.store.on('change', scheduleChange));
  offs.push(app.store.on('load', () => {
    S.rows.forEach((r) => r.el.remove()); S.rows.clear();
    S.playingTake = null; S.editing = null; S.exports = []; S.sig = {};
    stopExportAudio();
    renderCreatures(true); renderTakes(true); renderExports(true);
    refreshCreatures(); refreshExports();
  }));
  const onExported = (e) => {
    const id = e?.detail?.creatureId;
    if (!id || id === docNow()?.id) refreshExports();
    refreshCreatures();
  };
  window.addEventListener('creaturelab:exported', onExported);

  renderCreatures(true); renderTakes(true); renderExports(true);
  refreshCreatures(); refreshExports();

  return {
    refresh() { refreshCreatures(); refreshExports(); renderTakes(true); },
    openPresetGallery,
    destroy() { offs.forEach((off) => { try { off?.(); } catch { /* noop */ } }); window.removeEventListener('creaturelab:exported', onExported); stopExportAudio(); el.textContent = ''; },
  };
}
