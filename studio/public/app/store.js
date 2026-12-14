// Creature Lab — document store: the live creature doc, snapshot undo/redo with coalescing,
// change events and debounced autosave. No DOM; loads in Node for tests.
//
//   store.doc                              live doc (read only from outside)
//   store.update(fn, { history, render, save, coalesce })
//   store.on('change' | 'load' | 'render' | 'save' | 'history', fn) -> off
//   store.undo() / redo() / canUndo() / canRedo()
//   store.load(doc) / flush() / saveState()
//
// Recordings (`doc.takes`, `doc.activeTakeId`) live outside undo: an undo never resurrects a take
// whose file is gone, and never drops a take that was recorded after the snapshot.

const HISTORY_LIMIT = 200;
const COALESCE_MS = 900;

export function createStore({ save = async () => {}, saveDelay = 800, now = () => Date.now(), onError = null } = {}) {
  let doc = null;
  let json = 'null';
  const undoStack = [], redoStack = [];
  let lastKey = null, lastAt = 0;
  const listeners = { change: new Set(), load: new Set(), render: new Set(), save: new Set(), history: new Set() };

  let saveTimer = null, dirty = false, inflight = null, state = 'saved';

  function emit(evt, a, b) {
    for (const fn of [...listeners[evt]]) {
      try { fn(a, b); } catch (err) { console.error(`[creature-lab] "${evt}" listener failed:`, err); }
    }
  }
  function on(evt, fn) {
    if (!listeners[evt]) throw new Error(`Unknown store event "${evt}"`);
    listeners[evt].add(fn);
    return () => listeners[evt].delete(fn);
  }
  function setState(s) {
    if (s === state) return;
    state = s;
    emit('save', s);
  }

  /** Remove references to recordings that no longer exist. */
  function sanitize(d) {
    if (!d || typeof d !== 'object') return d;
    if (!Array.isArray(d.takes)) d.takes = [];
    if (!Array.isArray(d.layers)) d.layers = [];
    if (!d.master || typeof d.master !== 'object') d.master = {};
    if (!Array.isArray(d.master.chain)) d.master.chain = [];
    if (!d.macros || typeof d.macros !== 'object') d.macros = {};
    const ids = new Set(d.takes.map((t) => t.id));
    if (d.activeTakeId && !ids.has(d.activeTakeId)) d.activeTakeId = d.takes.length ? d.takes[d.takes.length - 1].id : null;
    if (!d.activeTakeId && d.takes.length) d.activeTakeId = d.takes[0].id;
    const fixChain = (chain) => {
      for (const s of chain) {
        if (s && s.sidechain && !ids.has(s.sidechain)) s.sidechain = null;
      }
    };
    for (const l of d.layers) {
      if (!l || typeof l !== 'object') continue;
      if (!Array.isArray(l.chain)) l.chain = [];
      if (l.source && l.source !== 'take' && !ids.has(l.source)) l.source = 'take';
      fixChain(l.chain);
    }
    fixChain(d.master.chain);
    return d;
  }

  function scheduleSave() {
    dirty = true;
    setState('dirty');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { flush(); }, saveDelay);
  }

  /** Write pending changes now. Resolves when the doc on disk matches memory (or the save failed). */
  function flush() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!dirty || !doc) return inflight || Promise.resolve();
    const run = () => {
      if (!dirty || !doc) return undefined;
      dirty = false;
      setState('saving');
      const snapshot = JSON.parse(json);
      return Promise.resolve()
        .then(() => save(snapshot))
        .then(() => { if (!dirty) setState('saved'); })
        .catch((err) => {
          dirty = true;
          setState('error');
          if (onError) onError(err); else console.error('[creature-lab] autosave failed:', err);
        });
    };
    // saves are serialised so an older snapshot can never land after a newer one
    const p = (inflight || Promise.resolve()).then(run);
    inflight = p;
    p.finally(() => { if (inflight === p) inflight = null; });
    return p;
  }

  function update(fn, { history = true, render = true, save: doSave = true, coalesce = null } = {}) {
    if (!doc) return false;
    try {
      fn(doc);
    } catch (err) {
      doc = JSON.parse(json);   // never leave a half-applied edit behind
      throw err;
    }
    const next = JSON.stringify(doc);
    if (next === json) return false;
    if (history) {
      const t = now();
      const merge = coalesce != null && coalesce === lastKey && t - lastAt < COALESCE_MS;
      if (!merge) {
        undoStack.push(json);
        if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
      }
      redoStack.length = 0;
      lastKey = coalesce;
      lastAt = t;
    }
    json = next;
    if (doSave) scheduleSave();
    emit('change', doc, { render, source: 'update' });
    if (history) emit('history');
    return true;
  }

  function restore(snapshot) {
    const cur = doc;
    const next = JSON.parse(snapshot);
    next.takes = cur.takes;
    next.activeTakeId = cur.activeTakeId;
    next.id = cur.id;
    doc = sanitize(next);
    json = JSON.stringify(doc);
    lastKey = null;
    scheduleSave();
    emit('change', doc, { render: true, source: 'history' });
    emit('history');
  }
  function undo() {
    if (!doc || !undoStack.length) return false;
    redoStack.push(json);
    restore(undoStack.pop());
    return true;
  }
  function redo() {
    if (!doc || !redoStack.length) return false;
    undoStack.push(json);
    restore(redoStack.pop());
    return true;
  }

  /** Swap in a different creature. Caller flushes the previous doc first (see app.loadDoc). */
  function load(next) {
    clearTimeout(saveTimer);
    saveTimer = null;
    dirty = false;
    doc = sanitize(JSON.parse(JSON.stringify(next)));
    json = JSON.stringify(doc);
    undoStack.length = 0;
    redoStack.length = 0;
    lastKey = null;
    setState('saved');
    emit('load', doc);
    emit('history');
    return doc;
  }

  return {
    get doc() { return doc; },
    update, on, undo, redo, load, flush,
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    saveState: () => state,
    markDirty: scheduleSave,
    emitRender: (result) => emit('render', result),
    sanitize,
  };
}
