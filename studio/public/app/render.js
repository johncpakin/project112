// Creature Lab — client for the DSP worker. One module worker, one render at a time.
// Live renders are latest-wins: a newer request replaces any that is still queued, and results are
// matched to their request by id. Explicit renders (export, variation audition) queue in order and
// always resolve.

const WATCHDOG_MS = 60000;

export function createRenderer({ onState = () => {} } = {}) {
  let worker = null;
  let sent = new Set();          // recording keys the worker currently holds
  let seq = 0;
  let active = null;
  const queue = [];
  let watchdog = null;

  function boot() {
    worker = new Worker(new URL('../dsp/worker.js', import.meta.url), { type: 'module' });
    sent = new Set();
    worker.onmessage = (e) => onMessage(e.data);
    worker.onerror = (e) => {
      e.preventDefault?.();
      fail(new Error(`Audio engine failed to load${e.message ? ': ' + e.message : ''}`));
    };
    worker.onmessageerror = () => fail(new Error('Audio engine sent an unreadable message'));
  }

  /** Tear the worker down and reject everything; the next render boots a fresh one. */
  function fail(err) {
    clearTimeout(watchdog);
    try { worker?.terminate(); } catch {}
    worker = null;
    const jobs = active ? [active, ...queue] : [...queue];
    active = null;
    queue.length = 0;
    for (const j of jobs) j.reject(err);
    onState({ busy: false, error: err.message });
  }

  function onMessage(m) {
    if (!m || !active || m.id !== active.id) return;
    if (m.type !== 'done' && m.type !== 'error') return;
    clearTimeout(watchdog);
    const job = active;
    active = null;
    const ms = performance.now() - job.t0;
    if (m.type === 'error') {
      job.reject(new Error(m.message || 'Render failed'));
      onState({ busy: queue.length > 0, ms, error: m.message });
    } else {
      const { type, id, ...result } = m;
      result.ms = ms;
      // A live result that was overtaken while rendering is still newer than what is on screen,
      // so it is delivered; only requests that never started are dropped (see render()).
      job.resolve(result);
      onState({ busy: queue.length > 0, ms, error: null });
    }
    pump();
  }

  function pump() {
    if (active || !queue.length) return;
    if (!worker) {
      try { boot(); } catch (err) { fail(err); return; }
    }
    const job = queue.shift();
    active = job;
    job.t0 = performance.now();
    try {
      for (const key in job.audio) {
        const buf = job.audio[key];
        if (sent.has(key) || !buf || !buf.L) continue;
        const L = buf.L.slice(), R = (buf.R || buf.L).slice();   // the worker takes ownership of copies
        worker.postMessage({ type: 'audio', key, L, R }, [L.buffer, R.buffer]);
        sent.add(key);
      }
      worker.postMessage({ type: 'render', id: job.id, doc: job.doc, takeKey: job.takeKey, opts: job.opts });
    } catch (err) {
      active = null;
      job.reject(err);
      pump();
      return;
    }
    onState({ busy: true });
    watchdog = setTimeout(() => fail(new Error('Render timed out')), WATCHDOG_MS);
  }

  /**
   * render(doc, takeKey, opts, { live, audio: { [key]: buf } }) -> Promise<result | null>
   * Resolves null only for a live render that was replaced before it started.
   */
  function render(doc, takeKey, opts = {}, { live = false, audio = {} } = {}) {
    return new Promise((resolve, reject) => {
      const job = { id: ++seq, doc: JSON.parse(JSON.stringify(doc)), takeKey, opts, live, audio, resolve, reject, t0: 0 };
      if (live) {
        for (let i = queue.length - 1; i >= 0; i--) {
          if (queue[i].live) { queue[i].resolve(null); queue.splice(i, 1); }
        }
      }
      queue.push(job);
      pump();
    });
  }

  /** Forget a recording (after it was deleted or replaced). */
  function drop(key) {
    if (worker && sent.has(key)) {
      try { worker.postMessage({ type: 'drop', key }); } catch {}
    }
    sent.delete(key);
  }
  function dropAll() {
    for (const key of [...sent]) drop(key);
  }

  return { render, drop, dropAll, busy: () => !!active || queue.length > 0 };
}
