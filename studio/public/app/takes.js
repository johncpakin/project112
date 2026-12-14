// Creature Lab — recordings ("takes"): decoded-audio cache, upload, import, removal.
// A take's audio is always { L, R } Float32Array at 48 kHz.
import { encodeWav, decodeWav } from '../dsp/wav.js';
import { demoTake } from '../dsp/demo.js';

export const FS = 48000;
export const CATEGORIES = ['idle', 'alert', 'chase', 'attack', 'hurt', 'death', 'breath', 'spawn'];
export const MAX_TAKE_SECONDS = 30;

const stereo = (L, R) => ({ L, R: R && R.length === L.length ? R : L.slice() });
export function isMono(buf) {
  const { L, R } = buf;
  if (L === R) return true;
  for (let i = 0; i < L.length; i += 7) if (L[i] !== R[i]) return false;
  return true;
}

let decodeCtx = null;
/** Decode any browser-decodable audio file to a 48 kHz stereo buffer. */
export async function decodeAudio(arrayBuffer) {
  try {
    const head = new Uint8Array(arrayBuffer, 0, Math.min(12, arrayBuffer.byteLength));
    if (head.length >= 12 && String.fromCharCode(head[0], head[1], head[2], head[3]) === 'RIFF') {
      const w = decodeWav(arrayBuffer);
      return stereo(w.L, w.R);
    }
  } catch { /* fall through to the browser decoder */ }
  if (!decodeCtx) decodeCtx = new OfflineAudioContext(2, 1, FS);
  const ab = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));
  const L = ab.getChannelData(0).slice();
  const R = ab.numberOfChannels > 1 ? ab.getChannelData(1).slice() : L.slice();
  return { L, R };
}

function guessCategory(name) {
  const s = name.toLowerCase();
  const alias = { growl: 'idle', moan: 'idle', groan: 'idle', scream: 'attack', roar: 'attack', bite: 'attack', pain: 'hurt', hit: 'hurt', die: 'death', dying: 'death', breathing: 'breath', pant: 'breath', run: 'chase', notice: 'alert', rise: 'spawn' };
  for (const c of CATEGORIES) if (s.includes(c)) return c;
  for (const k in alias) if (s.includes(k)) return alias[k];
  return 'idle';
}

export function createTakes(app, { renderer }) {
  const cache = new Map();   // takeId -> Promise<buf>

  const find = (id) => app.store.doc?.takes.find((t) => t.id === id) || null;

  /** Decoded audio of a take (cached; fetched from the server when needed). */
  function buffer(takeId) {
    if (cache.has(takeId)) return cache.get(takeId);
    const take = find(takeId);
    if (!take) return Promise.reject(new Error('That recording no longer exists'));
    const creatureId = app.store.doc.id;
    const p = (async () => {
      if (take.file) {
        const res = await fetch(app.api.takeUrl(creatureId, take.file), { cache: 'no-store' });
        if (!res.ok) throw new Error(`Could not load "${take.name}" (${res.status})`);
        return decodeAudio(await res.arrayBuffer());
      }
      if (take.demo) return demoTake(take.demo.kind, take.demo.seed);   // unsaved demo (server was unreachable)
      throw new Error(`"${take.name}" has no audio file`);
    })();
    cache.set(takeId, p);
    p.catch(() => { if (cache.get(takeId) === p) cache.delete(takeId); });
    return p;
  }

  /** Encode + upload a new recording, add it to the doc and make it active. */
  async function add(meta = {}, buf, extra = null) {
    if (!buf || !buf.L || !buf.L.length) throw new Error('That recording is empty');
    const doc = app.store.doc;
    if (!doc) throw new Error('No creature is open');
    buf = stereo(buf.L, buf.R);
    const id = app.uid();
    const name = String(meta.name || 'Take').trim() || 'Take';
    const take = {
      id, name,
      category: CATEGORIES.includes(meta.category) ? meta.category : 'idle',
      kind: meta.kind === 'foley' ? 'foley' : 'voice',
      file: '', dur: +(buf.L.length / FS).toFixed(3),
    };
    const wav = encodeWav(buf.L, buf.R, FS, { bits: 24, mono: isMono(buf) });
    try {
      const res = await app.api.uploadTake(doc.id, name, wav);
      take.file = res.file;
    } catch (err) {
      if (!extra?.demo) throw err;
      take.demo = extra.demo;       // keep working in memory; regenerated on reload
    }
    if (app.store.doc !== doc && app.store.doc?.id !== doc.id) throw new Error('The creature changed while the take was uploading');
    cache.set(id, Promise.resolve(buf));
    app.store.update((d) => {
      d.takes.push(take);
      if (meta.activate !== false) d.activeTakeId = id;
    }, { history: false });
    return take;
  }

  function remove(takeId) {
    const doc = app.store.doc;
    const take = find(takeId);
    if (!take) return;
    app.store.update((d) => {
      d.takes = d.takes.filter((t) => t.id !== takeId);
      if (d.activeTakeId === takeId) d.activeTakeId = d.takes.length ? d.takes[d.takes.length - 1].id : null;
      const fix = (chain) => { for (const s of chain || []) if (s.sidechain === takeId) s.sidechain = null; };
      for (const l of d.layers) { if (l.source === takeId) l.source = 'take'; fix(l.chain); }
      fix(d.master?.chain);
    }, { history: false });
    cache.delete(takeId);
    renderer.drop(takeId);
    if (take.file) app.api.deleteTake(doc.id, take.file).catch((err) => app.toast(err.message, 'error'));
  }

  function setActive(takeId) {
    if (!find(takeId)) return;
    app.store.update((d) => { d.activeTakeId = takeId; }, { history: false });
  }

  /** Decode dropped / chosen audio files into takes. Returns the takes that were added. */
  async function importFiles(files) {
    const list = [...(files || [])].filter((f) => f && (f.type.startsWith('audio/') || f.type.startsWith('video/') || /\.(wav|mp3|ogg|oga|m4a|aac|flac|aif|aiff|webm|opus)$/i.test(f.name)));
    if (!list.length) { app.toast('No audio files found in that drop', 'error'); return []; }
    const out = [];
    for (const f of list) {
      try {
        let buf = await decodeAudio(await f.arrayBuffer());
        const max = MAX_TAKE_SECONDS * FS;
        let cut = false;
        if (buf.L.length > max) { buf = { L: buf.L.slice(0, max), R: buf.R.slice(0, max) }; cut = true; }
        const name = f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 48) || 'Imported';
        const take = await add({ name, category: guessCategory(name), kind: 'voice' }, buf);
        out.push(take);
        if (cut) app.toast(`"${name}" was longer than ${MAX_TAKE_SECONDS} s; kept the first ${MAX_TAKE_SECONDS} s`, 'info');
      } catch (err) {
        app.toast(`Could not import ${f.name}: ${err.message}`, 'error');
      }
    }
    if (out.length) app.toast(out.length === 1 ? `Imported "${out[0].name}"` : `Imported ${out.length} recordings`, 'ok');
    return out;
  }

  /** A synthetic take so the studio makes sound with no microphone. */
  async function addDemo(kind = 'growl') {
    const seed = 1 + Math.floor(Math.random() * 9999);
    const buf = demoTake(kind, seed);
    const label = { growl: 'Demo growl', moan: 'Demo moan', scream: 'Demo scream', breath: 'Demo breath', clicks: 'Demo clicks' }[kind] || 'Demo take';
    const category = { growl: 'idle', moan: 'idle', scream: 'attack', breath: 'breath', clicks: 'alert' }[kind] || 'idle';
    return add({ name: label, category, kind: 'voice' }, stereo(buf.L, buf.R), { demo: { kind, seed } });
  }

  return {
    buffer, add, remove, setActive, importFiles, addDemo,
    record: () => app.openRecorder(),
    /** Synchronous peek at a decoded buffer, if it is already resolved. */
    clear() { cache.clear(); },
  };
}
