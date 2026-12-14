// registry.js — merges the three effect files into one map and owns parameter defaults/clamping.
import { FX as SPECTRAL } from './fx-spectral.js';
import { FX as COLOR } from './fx-color.js';
import { FX as SPACE } from './fx-space.js';

export const CATEGORIES = [
  'Pitch & Time', 'Spectral', 'Distortion', 'Modulation', 'Filter & EQ', 'Dynamics', 'Space', 'Texture',
];

/** Merged map `{ id: def }`. Each def is the effect file's own object, untouched (so `process` keeps its `this`). */
export const FX = {};
for (const group of [SPECTRAL, COLOR, SPACE]) {
  if (!group) continue;
  for (const id of Object.keys(group)) {
    const def = group[id];
    if (!def || typeof def.process !== 'function') continue;
    FX[id] = def;
  }
}
const paramsOf = (def) => (Array.isArray(def.params) ? def.params : []);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function paramDefault(pd) {
  if (pd.type === 'choice') {
    const opts = pd.options || [];
    return opts.includes(pd.def) ? pd.def : opts[0];
  }
  if (pd.type === 'toggle') return !!pd.def;
  if (isNum(pd.def)) return pd.def;
  return isNum(pd.min) ? pd.min : 0;
}

/** Default params object for an effect type (`{}` for unknown types). */
export function defaults(type) {
  const def = FX[type];
  const out = {};
  if (!def) return out;
  for (const pd of paramsOf(def)) out[pd.id] = paramDefault(pd);
  return out;
}

/** Complete, clamped params for a def: every declared param present, nothing out of range. */
export function fillParams(def, params) {
  const out = {};
  const src = params && typeof params === 'object' ? params : {};
  for (const pd of paramsOf(def)) {
    const v = src[pd.id];
    if (pd.type === 'choice') {
      const opts = pd.options || [];
      const s = v === undefined || v === null ? undefined : String(v);
      out[pd.id] = opts.includes(v) ? v : opts.includes(s) ? s : paramDefault(pd);
    } else if (pd.type === 'toggle') {
      out[pd.id] = v === undefined || v === null ? !!pd.def : !!v;
    } else {
      let x = isNum(v) ? v : typeof v === 'string' && v.trim() !== '' && isNum(+v) ? +v : paramDefault(pd);
      if (isNum(pd.min) && x < pd.min) x = pd.min;
      if (isNum(pd.max) && x > pd.max) x = pd.max;
      out[pd.id] = x;
    }
  }
  return out;
}

/** Effect ids grouped by category, in CATEGORIES order (handy for an "add effect" menu). */
export function byCategory() {
  const out = CATEGORIES.map((name) => ({ name, ids: [] }));
  for (const id of Object.keys(FX)) {
    const g = out.find((c) => c.name === FX[id].category) || out[out.length - 1];
    g.ids.push(id);
  }
  return out;
}
