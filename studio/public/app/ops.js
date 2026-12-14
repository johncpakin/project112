// Creature Lab — pure document operations (no DOM, no audio). Everything here takes a doc or a
// piece of one and returns/mutates plain JSON, so it loads in Node for tests.

export const LAYER_COLORS = ['#d9a45b', '#6fc7b8', '#9d8cf0', '#e0796b', '#7fb2e5', '#b5c46a'];

const clone = (x) => JSON.parse(JSON.stringify(x));

/** Folder-safe id from a name: lowercase letters, digits and dashes (matches the server's id rule). */
export function slugify(name) {
  return String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'creature';
}

/** `shambler`, or `shambler-2`, `shambler-3`… when that id is already taken. */
export function uniqueId(name, taken = []) {
  const used = new Set(taken);
  const base = slugify(name);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** First palette colour no layer uses yet; cycles when all are taken. */
export function nextColor(doc) {
  const used = new Set((doc.layers || []).map((l) => String(l.color || '').toLowerCase()));
  return LAYER_COLORS.find((c) => !used.has(c)) || LAYER_COLORS[(doc.layers || []).length % LAYER_COLORS.length];
}

export function uniqueName(base, names) {
  const set = new Set(names);
  if (!set.has(base)) return base;
  const stem = base.replace(/\s+\d+$/, '');
  for (let i = 2; i < 999; i++) if (!set.has(`${stem} ${i}`)) return `${stem} ${i}`;
  return base;
}

/** Deep copy of a chain with fresh slot ids (presets, duplicate, paste). */
export function cloneChain(chain, uid) {
  return (Array.isArray(chain) ? chain : []).filter((s) => s && s.type).map((s) => ({
    on: true, mix: 1, sidechain: null,
    ...clone(s),
    id: uid(),
    params: clone(s.params || {}),
    mods: clone(s.mods || []),
  }));
}

export function newSlot(type, uid, params = {}) {
  return { id: uid(), type, on: true, mix: 1, params: clone(params), sidechain: null, mods: [] };
}

export function newLayer(doc, uid, { name, chain = [] } = {}) {
  const names = (doc.layers || []).map((l) => l.name);
  return {
    id: uid(),
    name: uniqueName(name || `Layer ${names.length + 1}`, names),
    color: nextColor(doc),
    source: 'take', follow: 0, loop: false,
    gainDb: 0, pan: 0, mute: false, solo: false, delayMs: 0,
    chain: cloneChain(chain, uid),
  };
}

export function cloneLayer(doc, layer, uid) {
  const copy = clone(layer);
  copy.id = uid();
  copy.name = uniqueName(`${layer.name || 'Layer'} copy`, (doc.layers || []).map((l) => l.name));
  copy.color = nextColor(doc);
  copy.solo = false;
  copy.chain = cloneChain(layer.chain, uid);
  return copy;
}

/** Move arr[from] so it ends up at index `to`. */
export function moveItem(arr, from, to) {
  if (from === to || from < 0 || from >= arr.length) return arr;
  const [x] = arr.splice(from, 1);
  arr.splice(Math.max(0, Math.min(arr.length, to)), 0, x);
  return arr;
}

/** The chain a rack target points at: { kind:'layer', id } or { kind:'master' }. */
export function chainFor(doc, target) {
  if (!doc || !target) return null;
  if (target.kind === 'master') {
    if (!doc.master) doc.master = {};
    if (!Array.isArray(doc.master.chain)) doc.master.chain = [];
    return doc.master.chain;
  }
  const layer = (doc.layers || []).find((l) => l.id === target.id);
  if (!layer) return null;
  if (!Array.isArray(layer.chain)) layer.chain = [];
  return layer.chain;
}

/** Find a slot anywhere in the doc. -> { slot, chain, index, layer|null } | null */
export function findSlot(doc, slotId) {
  if (!doc) return null;
  for (const layer of doc.layers || []) {
    const i = (layer.chain || []).findIndex((s) => s.id === slotId);
    if (i >= 0) return { slot: layer.chain[i], chain: layer.chain, index: i, layer };
  }
  const mc = doc.master?.chain || [];
  const i = mc.findIndex((s) => s.id === slotId);
  return i >= 0 ? { slot: mc[i], chain: mc, index: i, layer: null } : null;
}

/** The single modulation entry the UI edits for a param (first match), or null. */
export const modFor = (slot, paramId) => (slot.mods || []).find((m) => m && m.param === paramId) || null;

export const MOD_DEFAULTS = { source: 'lfo', depth: 0.25, rate: 2, shape: 'sine', attack: 10, release: 120 };

/** Set / replace / remove (patch === null) the modulation of one param. */
export function setMod(slot, paramId, patch) {
  if (!Array.isArray(slot.mods)) slot.mods = [];
  const i = slot.mods.findIndex((m) => m && m.param === paramId);
  if (patch === null) {
    slot.mods = slot.mods.filter((m) => !m || m.param !== paramId);
    return null;
  }
  const next = { ...MOD_DEFAULTS, ...(i >= 0 ? slot.mods[i] : {}), ...patch, param: paramId };
  if (i >= 0) slot.mods[i] = next; else slot.mods.push(next);
  return next;
}

/** Normalised (0..1 of the control's travel) range a modulation sweeps, for the knob ring. */
export function modRange(mod, norm) {
  if (!mod || !mod.depth) return null;
  const d = Math.max(-1, Math.min(1, mod.depth));
  const bipolar = mod.source === 'lfo' || mod.source === 'rand';
  const lo = bipolar ? norm - Math.abs(d) : Math.min(norm, norm + d);
  const hi = bipolar ? norm + Math.abs(d) : Math.max(norm, norm + d);
  return { lo: +Math.max(0, lo).toFixed(4), hi: +Math.min(1, hi).toFixed(4) };
}

/** Gentle random macro settings: mostly near neutral, occasionally bold. */
export function randomMacros(MACROS, rand = Math.random) {
  const out = {};
  for (const m of MACROS) {
    const span = m.max - m.min;
    const r = rand();
    const amount = rand() < 0.45 ? 0 : r * r * 0.6;            // 45 % stay neutral, the rest skew small
    let v;
    if (m.min < 0 && m.def === 0) v = (rand() < 0.5 ? -1 : 1) * amount * (span / 2);
    else v = m.def + (m.def >= m.max ? -1 : 1) * amount * span;
    out[m.id] = +Math.max(m.min, Math.min(m.max, v)).toFixed(2);
  }
  return out;
}

/** Which takes a render of this doc needs in the worker: active + pinned sources + sidechains. */
export function takesNeeded(doc, takeId) {
  const ids = new Set();
  const have = new Set((doc.takes || []).map((t) => t.id));
  if (takeId && have.has(takeId)) ids.add(takeId);
  const chain = (c) => { for (const s of c || []) if (s && s.sidechain && have.has(s.sidechain)) ids.add(s.sidechain); };
  for (const l of doc.layers || []) {
    if (l.source && l.source !== 'take' && have.has(l.source)) ids.add(l.source);
    chain(l.chain);
  }
  chain(doc.master?.chain);
  return [...ids];
}
