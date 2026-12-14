// worker.js — module worker around renderCreature.
//   → { type:'audio', key, L, R }                 cache a recording (R optional for mono)
//   → { type:'drop', key }
//   → { type:'render', id, doc, takeKey, opts }   pinned sources / sidechains are looked up by take id
//   ← { type:'done', id, L, R, fs, stats, stems, dryPeaks, errors }   (L/R transferred)
//   ← { type:'error', id, message }
// Every request is answered; dropping stale results (latest-wins) is the UI's job.
import { renderCreature } from './engine.js';

const cache = new Map();

const f32 = (x) => (x instanceof Float32Array ? x : x instanceof ArrayBuffer ? new Float32Array(x) : Float32Array.from(x || []));

function post(msg, transfer) {
  // a buffer may only appear once in the transfer list
  const list = transfer ? [...new Set(transfer.filter((b) => b instanceof ArrayBuffer && b.byteLength > 0))] : [];
  self.postMessage(msg, list);
}

function handle(m) {
  if (!m || typeof m !== 'object') return;
  switch (m.type) {
    case 'audio': {
      const L = f32(m.L);
      const R = m.R && m.R.length === L.length ? f32(m.R) : L.slice();
      cache.set(String(m.key), { L, R });
      break;
    }
    case 'drop':
      cache.delete(String(m.key));
      break;
    case 'clear':
      cache.clear();
      break;
    case 'render': {
      try {
        const opts = m.opts || {};
        const take = m.takeKey != null ? cache.get(String(m.takeKey)) : undefined;
        if (m.takeKey != null && !take) throw new Error(`Take "${m.takeKey}" has not been sent to the render worker`);
        const pinned = {};
        for (const [key, buf] of cache) pinned[key] = buf;
        const r = renderCreature(m.doc, { take, pinned }, opts);
        const transfer = [r.L.buffer, r.R.buffer, r.dryPeaks.buffer];
        for (const id of Object.keys(r.stems)) transfer.push(r.stems[id].peaks.buffer);
        post({ type: 'done', id: m.id, L: r.L, R: r.R, fs: r.fs, stats: r.stats, stems: r.stems, dryPeaks: r.dryPeaks, errors: r.errors }, transfer);
      } catch (err) {
        post({ type: 'error', id: m.id, message: (err && err.message) || String(err) });
      }
      break;
    }
    default:
      if (m.id !== undefined) post({ type: 'error', id: m.id, message: `Unknown message type "${m.type}"` });
  }
}

self.onmessage = (e) => handle(e.data);
