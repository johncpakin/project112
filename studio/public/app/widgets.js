// Creature Lab — shared DOM helpers and controls (knob, slider, number box, segmented control,
// switch, popover, menu, modal, toast, confirm, waveform drawing, drag-reorder).
// No dependencies. Every control updates in place: `set(value)` never rebuilds DOM.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const uid = () => {
  const a = new Uint32Array(2);
  crypto.getRandomValues(a);
  return (a[0].toString(36) + a[1].toString(36)).slice(0, 10);
};

// ───────────────────────────────────────────────────────────── DOM
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
}
export const cssVar = (name, el = document.documentElement) => getComputedStyle(el).getPropertyValue(name).trim();

// ───────────────────────────────────────────────────────────── icons (16 px grid, 1.5 px strokes)
const I = {
  play: '<path d="M5.2 3.4v9.2l7.4-4.6z" fill="currentColor" stroke-linejoin="round"/>',
  stop: '<rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1.2" fill="currentColor"/>',
  rec: '<circle cx="8" cy="8" r="4.4" fill="currentColor" stroke="none"/>',
  loop: '<path d="M2.8 7.2V6.4a2.4 2.4 0 0 1 2.4-2.4h7.4M10.6 2l2 2-2 2M13.2 8.8v.8a2.4 2.4 0 0 1-2.4 2.4H3.4M5.4 14l-2-2 2-2"/>',
  undo: '<path d="M5.6 3.8 2.8 6.6l2.8 2.8M2.8 6.6h6.4a3.4 3.4 0 0 1 0 6.8H6.6"/>',
  redo: '<path d="M10.4 3.8l2.8 2.8-2.8 2.8M13.2 6.6H6.8a3.4 3.4 0 0 0 0 6.8h2.6"/>',
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
  x: '<path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/>',
  dup: '<rect x="5.6" y="5.6" width="7.6" height="7.6" rx="1.6"/><path d="M10.4 3.2v-.1a1.1 1.1 0 0 0-1.1-1.1H3.9a1.1 1.1 0 0 0-1.1 1.1v5.4a1.1 1.1 0 0 0 1.1 1.1H4"/>',
  trash: '<path d="M2.8 4.4h10.4M6.4 4.4V2.9h3.2v1.5M4.2 4.4l.6 8.1a1.1 1.1 0 0 0 1.1 1h4.2a1.1 1.1 0 0 0 1.1-1l.6-8.1M6.7 7v3.8M9.3 7v3.8"/>',
  power: '<path d="M8 2.4v5.2M4.7 4.5a4.8 4.8 0 1 0 6.6 0"/>',
  grip: '<g fill="currentColor" stroke="none"><circle cx="6" cy="4" r="1"/><circle cx="10" cy="4" r="1"/><circle cx="6" cy="8" r="1"/><circle cx="10" cy="8" r="1"/><circle cx="6" cy="12" r="1"/><circle cx="10" cy="12" r="1"/></g>',
  chev: '<path d="M4.4 6.4 8 10l3.6-3.6"/>',
  mic: '<rect x="6" y="2" width="4" height="7.6" rx="2"/><path d="M3.6 7.6a4.4 4.4 0 0 0 8.8 0M8 12v2"/>',
  search: '<circle cx="7" cy="7" r="4.2"/><path d="M10.2 10.2l3.4 3.4"/>',
  dice: '<rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2.4"/><g fill="currentColor" stroke="none"><circle cx="5.7" cy="5.7" r=".95"/><circle cx="10.3" cy="5.7" r=".95"/><circle cx="8" cy="8" r=".95"/><circle cx="5.7" cy="10.3" r=".95"/><circle cx="10.3" cy="10.3" r=".95"/></g>',
  reset: '<path d="M3 8a5 5 0 1 0 1.5-3.6M3 2.4v2.9h2.9"/>',
  warn: '<path d="M8 2.6 14 13H2zM8 6.6v3"/><circle cx="8" cy="11.2" r=".5" fill="currentColor"/>',
  check: '<path d="M3.4 8.4l3 3 6.2-7"/>',
  pin: '<path d="M9.6 2.4l4 4-2 .6-2.2 2.2.2 2.6-1 1-6-6 1-1 2.6.2L8.4 3.8zM5.6 10.4 2.6 13.4"/>',
  wave: '<path d="M2 8h1.2M5 5.2v5.6M8 3v10M11 5.6v4.8M12.8 8H14"/>',
  import: '<path d="M8 2.4v7.8M5 7.2l3 3 3-3M3 12.8h10"/>',
  export: '<path d="M8 10V2.4M5 5.4l3-3 3 3M3 9.6v2.8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V9.6"/>',
  paste: '<rect x="3.8" y="3.6" width="8.4" height="10" rx="1.6"/><path d="M6.2 3.6V2.4h3.6v1.2M6.2 7.4h3.6M6.2 10h2.4"/>',
  mod: '<path d="M1.8 8c1.4-5.2 3.6-5.2 6.2 0s4.8 5.2 6.2 0"/>',
  book: '<path d="M2.8 3.4h3.6A1.6 1.6 0 0 1 8 5v8a1.6 1.6 0 0 0-1.6-1.6H2.8zM13.2 3.4H9.6A1.6 1.6 0 0 0 8 5v8a1.6 1.6 0 0 1 1.6-1.6h3.6z"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="3.6" cy="8" r="1.1"/><circle cx="8" cy="8" r="1.1"/><circle cx="12.4" cy="8" r="1.1"/></g>',
  layers: '<path d="M8 2.4 13.6 5.4 8 8.4 2.4 5.4zM2.4 8.2 8 11.2l5.6-3M2.4 10.8 8 13.8l5.6-3"/>',
  spark: '<path d="M8 2.4v3M8 10.6v3M2.4 8h3M10.6 8h3M4.2 4.2l1.9 1.9M9.9 9.9l1.9 1.9M11.8 4.2 9.9 6.1M6.1 9.9l-1.9 1.9"/>',
};
export function icon(name, size = 14) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[name] || ''}</svg>`;
}
export function iconBtn(name, title, onclick, cls = '') {
  return h('button', { class: 'icon-btn ' + cls, type: 'button', title, 'aria-label': title, html: icon(name), onclick });
}

// ───────────────────────────────────────────────────────────── value scale
function autoStep(min, max) {
  const r = max - min;
  return r >= 200 ? 1 : r >= 20 ? 0.1 : r >= 2 ? 0.01 : 0.001;
}
const decimalsFor = (step) => (step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3);
export function formatNum(v, dec) {
  if (!isFinite(v)) return '–';
  const a = Math.abs(v);
  let s = a >= 10000 ? (v / 1000).toFixed(1) + 'k' : a >= 1000 ? (v / 1000).toFixed(2) + 'k' : v.toFixed(dec);
  if (/^-0(\.0+)?k?$/.test(s)) s = s.slice(1);
  return s;
}
export function parseNum(str) {
  const m = String(str).trim().replace(',', '.').replace(/−/g, '-').match(/^([+-]?\d*\.?\d+)\s*(k)?/i);
  if (!m) return NaN;
  return parseFloat(m[1]) * (m[2] ? 1000 : 1);
}
export function scale(o) {
  const min = +o.min, max = +o.max;
  const log = o.curve === 'log' && min > 0 && max > min;
  const step = o.step > 0 ? +o.step : autoStep(min, max);
  const dec = o.decimals ?? decimalsFor(step);
  const quant = (v) => {
    if (!isFinite(v)) v = o.def ?? min;
    if (log && !(o.step > 0)) {
      const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(v) || 1)) - 2);
      v = Math.round(v / mag) * mag;
    } else v = min + Math.round((v - min) / step) * step;
    return clamp(+v.toFixed(6), min, max);
  };
  return {
    min, max, step, log,
    def: o.def ?? min,
    quant,
    norm: (v) => clamp(log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min || 1), 0, 1),
    value: (n) => { n = clamp(n, 0, 1); return quant(log ? min * Math.pow(max / min, n) : min + n * (max - min)); },
    raw: (n) => { n = clamp(n, 0, 1); return log ? min * Math.pow(max / min, n) : min + n * (max - min); },
    text: (v) => (o.format ? o.format(v) : formatNum(v, log && !(o.step > 0) ? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2) : dec)),
    stepNorm: log ? 0.005 : step / (max - min || 1),
  };
}

// Pointer / wheel / keyboard gestures shared by every continuous control.
// api: { norm() -> 0..1, setNorm(n), reset(), edit?(), begin?(), end?() }
function gestures(el, api, { axis = 'y', px = 170, jump = null, tap = null, wheel = true, dbl = true } = {}) {
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || el.classList.contains('disabled')) return;
    if (e.target.closest('input')) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    try { el.setPointerCapture(e.pointerId); } catch {}
    if (jump && !e.shiftKey) { const n = jump(e); if (n != null) api.setNorm(n); }
    drag = { x: e.clientX, y: e.clientY, n: api.norm(), moved: false, id: e.pointerId };
    api.begin?.();
    el.classList.add('dragging');
    document.body.classList.add('is-dragging-value');
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = axis === 'y' ? drag.y - e.clientY : e.clientX - drag.x;
    drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.moved && Math.abs(d) < 0.5) return;
    drag.moved = true;
    drag.n = clamp(drag.n + d / ((typeof px === 'function' ? px() : px) * (e.shiftKey ? 8 : 1)), 0, 1);
    api.setNorm(drag.n);
  });
  const up = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    el.classList.remove('dragging');
    document.body.classList.remove('is-dragging-value');
    api.end?.();
    if (!moved && tap && e.type === 'pointerup') tap(e);
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  if (dbl) el.addEventListener('dblclick', (e) => { if (e.target.closest('input')) return; e.preventDefault(); api.reset(); });
  if (wheel) {
    let acc = null, t = 0;
    el.addEventListener('wheel', (e) => {
      if (el.classList.contains('disabled')) return;
      e.preventDefault();
      const now = performance.now();
      if (acc == null || now - t > 350) acc = api.norm();
      t = now;
      const d = clamp(-(e.deltaY || -e.deltaX) / 700, -0.04, 0.04) / (e.shiftKey ? 6 : 1);
      acc = clamp(acc + d, 0, 1);
      api.setNorm(acc);
    }, { passive: false });
  }
  el.addEventListener('keydown', (e) => {
    if (e.target !== el || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    let d = 0;
    const s = Math.max(api.stepNorm?.() || 0.01, e.shiftKey ? 0 : 0.01);
    if (k === 'ArrowUp' || k === 'ArrowRight') d = s;
    else if (k === 'ArrowDown' || k === 'ArrowLeft') d = -s;
    else if (k === 'PageUp') d = 0.1;
    else if (k === 'PageDown') d = -0.1;
    else if (k === 'Enter' && api.edit) { e.preventDefault(); api.edit(); return; }
    else return;
    e.preventDefault();
    api.setNorm(clamp(api.norm() + d, 0, 1));
  });
}

// Inline text entry for a numeric readout. Replaces the readout's content until committed.
function editInline(host, text, commit) {
  if (host.querySelector('input')) return;
  const prev = host.innerHTML;
  const inp = h('input', { class: 'val-edit mono', type: 'text', value: text, spellcheck: 'false', 'aria-label': 'Value' });
  host.textContent = '';
  host.append(inp);
  host.classList.add('editing');
  let done = false;
  const finish = (ok) => {
    if (done) return;
    done = true;
    host.classList.remove('editing');
    const v = parseNum(inp.value);
    host.innerHTML = prev;
    if (ok && isFinite(v)) commit(v);
    else commit(null);
  };
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
  inp.addEventListener('pointerdown', (e) => e.stopPropagation());
  inp.addEventListener('dblclick', (e) => e.stopPropagation());
  inp.focus();
  inp.select();
}

// ───────────────────────────────────────────────────────────── knob
const KC = 22, A0 = 135, SWEEP = 270;
const pt = (r, n) => {
  const a = ((A0 + SWEEP * n) * Math.PI) / 180;
  return [(KC + r * Math.cos(a)).toFixed(2), (KC + r * Math.sin(a)).toFixed(2)];
};
function arc(r, n0, n1) {
  let a = Math.min(n0, n1), b = Math.max(n0, n1);
  a = clamp(a, 0, 1); b = clamp(b, 0, 1);
  if (b - a < 0.002) return '';
  const [x0, y0] = pt(r, a), [x1, y1] = pt(r, b);
  return `M${x0} ${y0}A${r} ${r} 0 ${(b - a) * SWEEP > 180 ? 1 : 0} 1 ${x1} ${y1}`;
}
/**
 * knob({ label, min, max, def, step, unit, curve, value, format, origin, compact, title, onInput(v) })
 * -> { el, set(v), setMod({lo,hi}|null), setDisabled(bool), value() }
 */
export function knob(o) {
  const sc = scale(o);
  let value = sc.quant(o.value ?? sc.def);
  let mod = null;
  const originN = o.origin != null ? sc.norm(o.origin) : sc.min < 0 && sc.max > 0 ? sc.norm(0) : 0;
  const [tx0, ty0] = pt(18.6, sc.norm(sc.def)), [tx1, ty1] = pt(20.6, sc.norm(sc.def));
  const dial = h('div', {
    class: 'knob-dial', tabindex: '0', role: 'slider', 'aria-label': o.label || o.title || 'Value',
    'aria-valuemin': sc.min, 'aria-valuemax': sc.max,
    html: `<svg viewBox="0 0 44 44" aria-hidden="true">
      <path class="k-track" d="${arc(16, 0, 1)}"/>
      <path class="k-def" d="M${tx0} ${ty0}L${tx1} ${ty1}"/>
      <path class="k-mod" d=""/>
      <path class="k-arc" d=""/>
      <circle class="k-cap" cx="22" cy="22" r="11.2"/>
      <path class="k-tick" d="M22 12.4V17.6"/>
    </svg>`,
  });
  const elArc = dial.querySelector('.k-arc'), elMod = dial.querySelector('.k-mod'), elTick = dial.querySelector('.k-tick');
  const val = h('div', { class: 'knob-val mono', title: 'Click to type a value' });
  const el = h('div', { class: 'knob' + (o.compact ? ' compact' : ''), title: o.title || null },
    o.compact || !o.label ? null : h('div', { class: 'knob-label', text: o.label }),
    dial, val);

  function paint() {
    const n = sc.norm(value);
    elArc.setAttribute('d', arc(16, originN, n));
    elTick.setAttribute('transform', `rotate(${(-135 + SWEEP * n).toFixed(2)} 22 22)`);
    elMod.setAttribute('d', mod ? arc(20.2, mod.lo, mod.hi) : '');
    dial.setAttribute('aria-valuenow', value);
    const t = sc.text(value);
    dial.setAttribute('aria-valuetext', t + (o.unit ? ' ' + o.unit : ''));
    if (!val.classList.contains('editing')) {
      val.textContent = t;
      if (o.unit) val.append(h('span', { class: 'unit', text: o.unit }));
    }
  }
  function commit(v) {
    v = sc.quant(v);
    if (v === value) return;
    value = v;
    paint();
    o.onInput?.(v);
  }
  const edit = () => editInline(val, sc.text(value), (v) => { if (v != null) commit(v); paint(); });
  gestures(dial, {
    norm: () => sc.norm(value),
    setNorm: (n) => commit(sc.value(n)),
    reset: () => commit(sc.def),
    stepNorm: () => sc.stepNorm,
    edit,
  });
  val.addEventListener('click', edit);
  paint();
  return {
    el, dial,
    set(v) { v = sc.quant(v); if (v !== value) { value = v; paint(); } },
    setMod(m) { if (JSON.stringify(m) !== JSON.stringify(mod)) { mod = m; el.classList.toggle('has-mod', !!m); paint(); } },
    setDisabled(b) { dial.classList.toggle('disabled', !!b); el.classList.toggle('disabled', !!b); dial.tabIndex = b ? -1 : 0; },
    value: () => value,
    norm: () => sc.norm(value),
    scale: sc,
  };
}

// ───────────────────────────────────────────────────────────── horizontal slider
/** slider({ min, max, def, step, curve, value, origin, label, onInput }) -> { el, set(v) } */
export function slider(o) {
  const sc = scale(o);
  let value = sc.quant(o.value ?? sc.def);
  const originN = o.origin != null ? sc.norm(o.origin) : sc.min < 0 && sc.max > 0 ? sc.norm(0) : 0;
  const el = h('div', {
    class: 'slider' + (o.class ? ' ' + o.class : ''), tabindex: '0', role: 'slider', 'aria-label': o.label || 'Value',
    'aria-valuemin': sc.min, 'aria-valuemax': sc.max, title: o.title || null,
  }, h('div', { class: 'slider-track' }, h('i', { class: 'slider-fill' })), h('i', { class: 'slider-thumb' }));
  function paint() {
    const n = sc.norm(value);
    el.style.setProperty('--n', n.toFixed(4));
    el.style.setProperty('--a', Math.min(n, originN).toFixed(4));
    el.style.setProperty('--w', Math.abs(n - originN).toFixed(4));
    el.setAttribute('aria-valuenow', value);
    el.setAttribute('aria-valuetext', sc.text(value) + (o.unit ? ' ' + o.unit : ''));
  }
  function commit(v) {
    v = sc.quant(v);
    if (v === value) return;
    value = v; paint(); o.onInput?.(v);
  }
  const inset = 7;
  gestures(el, {
    norm: () => sc.norm(value),
    setNorm: (n) => commit(sc.value(n)),
    reset: () => commit(sc.def),
    stepNorm: () => sc.stepNorm,
  }, {
    axis: 'x',
    px: () => Math.max(40, el.clientWidth - inset * 2),
    jump: (e) => {
      if (e.target.classList.contains('slider-thumb')) return null;
      const r = el.getBoundingClientRect();
      return clamp((e.clientX - r.left - inset) / (r.width - inset * 2), 0, 1);
    },
  });
  paint();
  return { el, set(v) { v = sc.quant(v); if (v !== value) { value = v; paint(); } }, value: () => value, scale: sc };
}

// ───────────────────────────────────────────────────────────── number box (drag up/down, click to type)
/** numBox({ min, max, def, step, unit, value, label, onInput }) -> { el, set(v) } */
export function numBox(o) {
  const sc = scale(o);
  let value = sc.quant(o.value ?? sc.def);
  const el = h('span', {
    class: 'num mono' + (o.class ? ' ' + o.class : ''), tabindex: '0', role: 'spinbutton', 'aria-label': o.label || 'Value',
    'aria-valuemin': sc.min, 'aria-valuemax': sc.max, title: o.title || 'Drag up or down, or click to type. Double-click resets.',
  });
  function paint() {
    if (el.classList.contains('editing')) return;
    el.textContent = sc.text(value);
    if (o.unit) el.append(h('span', { class: 'unit', text: o.unit }));
    el.setAttribute('aria-valuenow', value);
  }
  function commit(v) {
    v = sc.quant(v);
    if (v === value) return;
    value = v; paint(); o.onInput?.(v);
  }
  let tapTimer = 0;
  const edit = () => editInline(el, sc.text(value), (v) => { if (v != null) commit(v); paint(); });
  gestures(el, {
    norm: () => sc.norm(value),
    setNorm: (n) => commit(sc.value(n)),
    reset: () => { clearTimeout(tapTimer); commit(sc.def); },
    stepNorm: () => sc.stepNorm,
    edit,
  }, { px: 220, tap: () => { clearTimeout(tapTimer); tapTimer = setTimeout(edit, 220); } });
  paint();
  return { el, set(v) { v = sc.quant(v); if (v !== value) { value = v; paint(); } }, value: () => value };
}

// ───────────────────────────────────────────────────────────── discrete controls
/** seg({ options:[{value,label,title}]|string[], value, onChange, label }) -> { el, set(v) } */
export function seg(o) {
  const opts = o.options.map((x) => (typeof x === 'object' ? x : { value: x, label: String(x) }));
  let value = o.value;
  const el = h('div', { class: 'seg' + (o.class ? ' ' + o.class : ''), role: 'radiogroup', 'aria-label': o.label || null });
  const btns = opts.map((op) => {
    const b = h('button', { type: 'button', role: 'radio', title: op.title || null, text: op.label });
    b.addEventListener('click', () => { if (value !== op.value) { value = op.value; paint(); o.onChange?.(value); } });
    el.append(b);
    return b;
  });
  function paint() {
    btns.forEach((b, i) => { const on = opts[i].value === value; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
  }
  paint();
  return { el, set(v) { if (v !== value) { value = v; paint(); } } };
}

/** toggle({ value, onChange, label, title }) -> { el, set(v) }  — a small switch */
export function toggle(o) {
  let value = !!o.value;
  const el = h('button', { class: 'switch', type: 'button', role: 'switch', 'aria-label': o.label || null, title: o.title || null });
  const paint = () => { el.classList.toggle('on', value); el.setAttribute('aria-checked', value); };
  el.addEventListener('click', () => { value = !value; paint(); o.onChange?.(value); });
  paint();
  return { el, set(v) { v = !!v; if (v !== value) { value = v; paint(); } } };
}

/** selectBox({ options:[{value,label}]|string[], value, onChange, label }) -> { el, set(v), setOptions(list) } */
export function selectBox(o) {
  const el = h('select', { class: 'select' + (o.class ? ' ' + o.class : ''), 'aria-label': o.label || null, title: o.title || null });
  let sig = '';
  function setOptions(list, value) {
    const opts = list.map((x) => (typeof x === 'object' ? x : { value: x, label: String(x) }));
    const s = JSON.stringify(opts);
    if (s !== sig) {
      sig = s;
      el.textContent = '';
      for (const op of opts) el.append(h('option', { value: op.value, text: op.label }));
    }
    if (value !== undefined) el.value = value ?? '';
  }
  setOptions(o.options || [], o.value);
  el.addEventListener('change', () => o.onChange?.(el.value));
  el.addEventListener('keydown', (e) => e.stopPropagation());
  return { el, set(v) { if (el.value !== String(v ?? '')) el.value = v ?? ''; }, setOptions };
}

/** Text that is quietly editable in place. inlineName({ value, onCommit, label }) -> { el, set(v) } */
export function inlineName(o) {
  let value = o.value || '';
  const el = h('input', { class: 'inline-name' + (o.class ? ' ' + o.class : ''), type: 'text', value, spellcheck: 'false', maxlength: o.max || 40, 'aria-label': o.label || 'Name', title: o.title || 'Click to rename' });
  const commit = () => {
    const v = el.value.trim();
    if (!v) { el.value = value; return; }
    if (v !== value) { value = v; o.onCommit?.(v); }
    el.value = value;
  };
  el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
    else if (e.key === 'Escape') { el.value = value; el.blur(); }
  });
  el.addEventListener('blur', commit);
  return { el, set(v) { v = v || ''; if (v !== value) { value = v; if (document.activeElement !== el) el.value = v; } } };
}

// ───────────────────────────────────────────────────────────── popover / menu
let openPop = null;
/** popover(anchor, content, { align:'start'|'end'|'center', side:'bottom'|'top', class, onClose }) -> { el, close, reposition } */
export function popover(anchor, content, o = {}) {
  if (openPop && !o.nested) openPop.close();
  const el = h('div', { class: 'popover ' + (o.class || ''), role: 'dialog', tabindex: '-1' }, content);
  document.body.append(el);
  function place() {
    const a = anchor.getBoundingClientRect();
    const w = el.offsetWidth, hh = el.offsetHeight, m = 8;
    let x = o.align === 'end' ? a.right - w : o.align === 'center' ? a.left + a.width / 2 - w / 2 : a.left;
    let y = o.side === 'top' ? a.top - hh - 6 : a.bottom + 6;
    if (y + hh > innerHeight - m) y = a.top - hh - 6;
    if (y < m) y = clamp(a.bottom + 6, m, Math.max(m, innerHeight - hh - m));
    x = clamp(x, m, Math.max(m, innerWidth - w - m));
    el.style.left = Math.round(x) + 'px';
    el.style.top = Math.round(y) + 'px';
  }
  let closed = false;
  const onDown = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target) && !e.target.closest('.popover')) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); anchor.focus?.(); } };
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('pointerdown', onDown, true);
    el.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', close);
    el.remove();
    anchor.classList.remove('open');
    if (openPop === api) openPop = null;
    o.onClose?.();
  }
  const api = { el, close, reposition: place };
  document.addEventListener('pointerdown', onDown, true);
  el.addEventListener('keydown', onKey);
  window.addEventListener('resize', close);
  anchor.classList.add('open');
  place();
  if (!o.nested) openPop = api;
  requestAnimationFrame(() => { if (!closed && !el.contains(document.activeElement)) (el.querySelector('[autofocus],button,input,select,[tabindex="0"]') || el).focus({ preventScroll: true }); });
  return api;
}
export const closePopover = () => openPop?.close();

/** menu(anchor, items, opts) — items: { label, hint, icon, onSelect, danger, disabled, checked } | { heading } | 'sep' */
export function menu(anchor, items, o = {}) {
  const list = h('div', { class: 'menu', role: 'menu' });
  let pop;
  for (const it of items) {
    if (!it) continue;
    if (it === 'sep') { list.append(h('div', { class: 'menu-sep' })); continue; }
    if (it.heading) { list.append(h('div', { class: 'menu-head label', text: it.heading })); continue; }
    const b = h('button', {
      class: 'menu-item' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : ''), type: 'button', role: 'menuitem', disabled: it.disabled || null,
    },
      h('span', { class: 'menu-ic', html: it.checked ? icon('check', 12) : it.icon ? icon(it.icon, 13) : '' }),
      h('span', { class: 'menu-text' }, h('span', { class: 'menu-label', text: it.label }), it.hint ? h('span', { class: 'menu-hint', text: it.hint }) : null),
      it.kbd ? h('span', { class: 'menu-kbd mono', text: it.kbd }) : null);
    b.addEventListener('click', () => { pop.close(); it.onSelect?.(); });
    list.append(b);
  }
  list.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const bs = [...list.querySelectorAll('.menu-item:not([disabled])')];
    const i = bs.indexOf(document.activeElement);
    bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length]?.focus();
  });
  pop = popover(anchor, list, { ...o, class: 'popover-menu ' + (o.class || '') });
  return pop;
}

// ───────────────────────────────────────────────────────────── modal / toast / confirm
const modalRoot = () => document.getElementById('modal-root') || document.body;
/** modal({ title, body, foot, class, onClose }) -> { el, body, foot, close } */
export function modal(o) {
  const root = modalRoot();
  const prevFocus = document.activeElement;
  const body = h('div', { class: 'modal-body' }, o.body || null);
  const foot = o.foot ? h('div', { class: 'modal-foot' }, o.foot) : null;
  let closed = false;
  const el = h('div', { class: 'modal ' + (o.class || ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title || 'Dialog', tabindex: '-1' },
    h('div', { class: 'modal-head' }, h('h2', { text: o.title || '' }), o.headExtra || null,
      iconBtn('x', 'Close', () => close())),
    body, foot);
  const back = h('div', { class: 'modal-backdrop' }, el);
  const topmost = () => { const all = document.querySelectorAll('.modal-backdrop'); return all[all.length - 1] === back; };
  const onKey = (e) => {
    if (e.key === 'Escape' && topmost() && !document.querySelector('.popover')) { e.stopPropagation(); e.preventDefault(); close(); }
  };
  function close(result) {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    back.remove();
    o.onClose?.(result);
    prevFocus?.focus?.({ preventScroll: true });
  }
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('pointerdown', (e) => { if (e.target === back && !o.sticky) close(); });
  root.append(back);
  requestAnimationFrame(() => { if (!closed && !el.contains(document.activeElement)) (el.querySelector('[autofocus]') || el).focus({ preventScroll: true }); });
  return { el, body, foot, close };
}

export function toast(message, kind = 'info') {
  let host = document.getElementById('toasts');
  if (!host) { host = h('div', { id: 'toasts' }); document.body.append(host); }
  const el = h('div', { class: 'toast ' + kind, role: kind === 'error' ? 'alert' : 'status' },
    h('i', { class: 'toast-dot' }), h('span', { text: String(message) }));
  host.append(el);
  while (host.children.length > 4) host.firstElementChild.remove();
  requestAnimationFrame(() => el.classList.add('show'));
  const kill = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 220); };
  setTimeout(kill, kind === 'error' ? 5200 : 2600);
  el.addEventListener('click', kill);
}

export function confirmDialog(message, { ok = 'Confirm', cancel = 'Cancel', danger = false, title = 'Please confirm' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const yes = h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'button', autofocus: true, text: ok });
    const no = h('button', { class: 'btn', type: 'button', text: cancel });
    const m = modal({
      title, class: 'modal-confirm', body: h('p', { class: 'confirm-text', text: String(message) }), foot: [no, yes],
      onClose: () => { if (!answered) resolve(false); },
    });
    yes.addEventListener('click', () => { answered = true; resolve(true); m.close(); });
    no.addEventListener('click', () => m.close());
  });
}

// ───────────────────────────────────────────────────────────── waveforms
export function fitCanvas(c) {
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(c.clientWidth * dpr)), hh = Math.max(1, Math.round(c.clientHeight * dpr));
  if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; }
  return { w, h: hh, dpr, ctx: c.getContext('2d') };
}
/** min/max pairs per column, from a stereo buffer */
export function computePeaks(L, R, cols) {
  const n = L.length, out = new Float32Array(cols * 2);
  if (!n) return out;
  const per = n / cols;
  for (let c = 0; c < cols; c++) {
    const a = Math.floor(c * per), b = Math.max(a + 1, Math.min(n, Math.floor((c + 1) * per)));
    let lo = Infinity, hi = -Infinity;
    const stride = Math.max(1, Math.floor((b - a) / 256));
    for (let i = a; i < b; i += stride) {
      const l = L[i], r = R ? R[i] : l;
      const mx = l > r ? l : r, mn = l < r ? l : r;
      if (mx > hi) hi = mx;
      if (mn < lo) lo = mn;
    }
    out[c * 2] = lo; out[c * 2 + 1] = hi;
  }
  return out;
}
/** Draw min/max peak pairs as a filled, outlined envelope. */
export function drawPeaks(ctx, peaks, { x = 0, y = 0, w, h: hh, color, fill = 0.34, stroke = 0.95, gain = 1, lineWidth = 1 }) {
  if (!peaks || peaks.length < 4 || w < 2) return;
  const cols = peaks.length >> 1, mid = y + hh / 2, half = hh / 2 - 1;
  const px = Math.max(2, Math.floor(w));
  const top = new Float32Array(px), bot = new Float32Array(px);
  const ratio = cols / px;
  for (let i = 0; i < px; i++) {
    let lo, hi;
    if (ratio >= 1) {
      const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.min(cols, Math.floor((i + 1) * ratio)));
      lo = Infinity; hi = -Infinity;
      for (let c = a; c < b; c++) { if (peaks[c * 2] < lo) lo = peaks[c * 2]; if (peaks[c * 2 + 1] > hi) hi = peaks[c * 2 + 1]; }
    } else {
      const f = Math.min(cols - 1, (i + 0.5) * ratio - 0.5), a = Math.max(0, Math.floor(f)), b = Math.min(cols - 1, a + 1), t = clamp(f - a, 0, 1);
      lo = peaks[a * 2] * (1 - t) + peaks[b * 2] * t;
      hi = peaks[a * 2 + 1] * (1 - t) + peaks[b * 2 + 1] * t;
    }
    if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 0; }
    top[i] = mid - clamp(hi * gain, -1, 1) * half;
    bot[i] = mid - clamp(lo * gain, -1, 1) * half;
    if (bot[i] - top[i] < lineWidth) { const c = (bot[i] + top[i]) / 2; top[i] = c - lineWidth / 2; bot[i] = c + lineWidth / 2; }
  }
  ctx.beginPath();
  ctx.moveTo(x, top[0]);
  for (let i = 1; i < px; i++) ctx.lineTo(x + i, top[i]);
  for (let i = px - 1; i >= 0; i--) ctx.lineTo(x + i, bot[i]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.globalAlpha = fill;
  ctx.fill();
  if (stroke > 0) {
    ctx.globalAlpha = stroke;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, top[0]);
    for (let i = 1; i < px; i++) ctx.lineTo(x + i, top[i]);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, bot[0]);
    for (let i = 1; i < px; i++) ctx.lineTo(x + i, bot[i]);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
export function peakOf(peaks) {
  let m = 0;
  if (peaks) for (let i = 0; i < peaks.length; i++) { const a = Math.abs(peaks[i]); if (a > m) m = a; }
  return m;
}
export const fmtDb = (v, dec = 1) => (v == null || !isFinite(v) || v < -120 ? '–' : (v > 0 ? '+' : '') + v.toFixed(dec));
export const fmtDur = (s) => (s == null || !isFinite(s) ? '–' : s.toFixed(2) + ' s');

// ───────────────────────────────────────────────────────────── drag to reorder
/** reorderable(container, { item, handle, axis:'x'|'y', onMove(from, to) }) — container must be positioned */
export function reorderable(container, { item, handle, axis = 'y', onMove }) {
  container.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest(handle);
    if (!grip || e.button !== 0 || !container.contains(grip)) return;
    const it = grip.closest(item);
    if (!it || it.parentElement !== container) return;
    const items = [...container.children].filter((c) => c.matches(item));
    const from = items.indexOf(it);
    if (from < 0 || items.length < 2) return;
    e.preventDefault();
    const rects = items.map((i) => i.getBoundingClientRect());
    const start = axis === 'y' ? e.clientY : e.clientX;
    let to = from, active = false;
    const marker = h('div', { class: 'drop-marker ' + axis });
    const move = (ev) => {
      const p = axis === 'y' ? ev.clientY : ev.clientX;
      if (!active) {
        if (Math.abs(p - start) < 4) return;
        active = true;
        it.classList.add('reordering');
        container.append(marker);
        document.body.classList.add('is-reordering');
      }
      let idx = 0;
      rects.forEach((r, i) => { if (p > (axis === 'y' ? r.top + r.height / 2 : r.left + r.width / 2)) idx = i + 1; });
      to = idx > from ? idx - 1 : idx;
      const cr = container.getBoundingClientRect();
      const edge = idx < rects.length ? (axis === 'y' ? rects[idx].top : rects[idx].left) : (axis === 'y' ? rects[rects.length - 1].bottom : rects[rects.length - 1].right);
      if (axis === 'y') marker.style.top = edge - cr.top + container.scrollTop - 1 + 'px';
      else marker.style.left = edge - cr.left + container.scrollLeft - 1 + 'px';
      marker.style.opacity = to === from ? 0 : 1;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      marker.remove();
      it.classList.remove('reordering');
      document.body.classList.remove('is-reordering');
      if (active && to !== from) onMove(from, to);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
}

export const isTyping = (e) => {
  const t = e.target;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};
export function emitter() {
  const m = new Map();
  return {
    on(evt, fn) { if (!m.has(evt)) m.set(evt, new Set()); m.get(evt).add(fn); return () => m.get(evt)?.delete(fn); },
    emit(evt, a, b) { for (const fn of [...(m.get(evt) || [])]) { try { fn(a, b); } catch (err) { console.error('[creature-lab] listener failed:', err); } } },
  };
}
