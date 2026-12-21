// Creature Lab sound bank: reads public/audio/zombies/manifest.json, fetches + decodes every listed
// file (wav / mp3 / ogg — whatever the browser decodes), downmixes to mono and measures loudness.
//
// refresh() is cheap and safe to call often: it re-fetches the manifest (no-store) and only does work
// when its text or its Last-Modified/Content-Length stamp changed. The Creature Lab rewrites the
// manifest on EVERY export, even when the text is identical (a file re-exported under the same name),
// so a changed stamp with identical text triggers a HEAD check of each file and re-downloads only the
// files whose own stamp changed. New creatures / categories / files are picked up the same way.
// Nothing here throws: every problem is one console.warn (deduplicated).

// Retired lines. The Creature Lab recordings still exist, so a new export under any category must not
// bring them back: they are dropped here, before anything is fetched, and never reach a zombie.
export const RETIRED_LINES = /brain|hungry|hunger/i;
const AUDIO_RE = /\.(wav|mp3|ogg|oga|opus|m4a|aac|flac|webm)$/i;

export function createBank(ac, S, baseUrl) {
  const creatures = new Map();   // id -> { id, name, gameType, cats: Map(cat -> entry[]), heads: Map(firstWord -> entry[]) }
  const files = new Map();       // url -> { url, status: 'loading'|'ok'|'error', buffer, gain, stamp }
  const warned = new Set();
  const counters = { manifestFetches: 0, manifestChanges: 0, fileFetches: 0, fileOk: 0, fileErrors: 0, decodeMs: 0, heads: 0, reloadedFiles: 0 };
  let manifestText = null, manifestStamp = null;
  let version = 0;               // bumps whenever the set of playable sounds changes
  let refreshing = null;
  const listeners = new Set();

  function warnOnce(key, ...msg) {
    if (warned.has(key)) return;
    warned.add(key);
    console.warn('[voices]', ...msg);
  }
  const bump = () => { version++; for (const fn of listeners) { try { fn(version); } catch (e) { console.warn('[voices] bank listener failed', e); } } };

  const stampOf = (res) => `${res.headers.get('last-modified') || ''}|${res.headers.get('etag') || ''}|${res.headers.get('content-length') || ''}`;

  async function fetchManifest() {
    counters.manifestFetches++;
    const res = await fetch(baseUrl + 'manifest.json', { cache: 'no-store' });
    if (!res.ok) { warnOnce('manifest-' + res.status, `manifest ${baseUrl}manifest.json -> HTTP ${res.status}; zombies use placeholders only`); return null; }
    const text = await res.text();
    return { text, stamp: stampOf(res) };
  }

  function parse(text) {
    let m;
    try { m = JSON.parse(text); } catch (e) { warnOnce('manifest-json:' + text.length, 'manifest.json is not valid JSON:', e.message); return null; }
    const cs = m && typeof m === 'object' ? m.creatures : null;
    if (!cs || typeof cs !== 'object') { warnOnce('manifest-shape', 'manifest.json has no "creatures" object'); return {}; }
    return cs;
  }

  /** Re-read the manifest; resolves to { changed, added, removed, reloaded } (never rejects). */
  function refresh({ force = false } = {}) {
    if (refreshing) return refreshing;
    refreshing = doRefresh(force).catch((e) => { warnOnce('refresh:' + e?.message, 'manifest refresh failed:', e?.message || e); return { changed: false }; })
      .finally(() => { refreshing = null; });
    return refreshing;
  }

  async function doRefresh(force) {
    let got;
    try { got = await fetchManifest(); } catch (e) { warnOnce('manifest-net', 'manifest fetch failed:', e?.message || e); return { changed: false }; }
    if (!got) {
      if (creatures.size) { creatures.clear(); manifestText = null; bump(); return { changed: true, removed: ['*'] }; }
      return { changed: false };
    }
    const textChanged = got.text !== manifestText;
    const stampChanged = got.stamp !== manifestStamp;
    if (!force && !textChanged && !stampChanged) return { changed: false };
    const firstLoad = manifestText === null;
    manifestText = got.text; manifestStamp = got.stamp;
    counters.manifestChanges++;
    const cs = parse(got.text);
    if (!cs) return { changed: false };

    const wanted = new Map();  // url -> { id, cat, file }
    const next = new Map();
    for (const [id, c] of Object.entries(cs)) {
      if (!c || typeof c !== 'object' || !/^[\w-]+$/.test(id)) { warnOnce('bad-creature:' + id, `manifest creature "${id}" ignored (bad id or entry)`); continue; }
      const cr = { id, name: String(c.name ?? id), gameType: String(c.gameType ?? '').toLowerCase(), cats: new Map(), heads: new Map() };
      const sounds = c.sounds && typeof c.sounds === 'object' ? c.sounds : {};
      for (const [rawCat, list] of Object.entries(sounds)) {
        const cat = String(rawCat).toLowerCase();
        if (!Array.isArray(list)) continue;
        const entries = [];
        for (const file of list) {
          if (RETIRED_LINES.test(file) || RETIRED_LINES.test(cat)) continue;
          if (typeof file !== 'string' || !AUDIO_RE.test(file) || file.includes('/') || file.includes('..')) { warnOnce('bad-file:' + id + file, `manifest: skipping "${id}/${file}"`); continue; }
          const url = `${baseUrl}${encodeURIComponent(id)}/${encodeURIComponent(file)}`;
          entries.push({ file, url, creature: id, category: cat });
          wanted.set(url, { id, cat, file });
        }
        if (!entries.length) continue;
        cr.cats.set(cat, entries);
        const head = cat.split(/[_\-\s]/)[0];
        if (head && head !== cat) cr.heads.set(head, [...(cr.heads.get(head) ?? []), ...entries]);
      }
      next.set(id, cr);
    }

    // files that disappeared
    const removed = [];
    for (const url of files.keys()) if (!wanted.has(url)) { files.delete(url); removed.push(url); }
    // files that are new, failed before, or (stamp changed) possibly overwritten
    const toLoad = [];
    for (const url of wanted.keys()) { const f = files.get(url); if (!f || f.status === 'error') toLoad.push(url); }
    let reloaded = [];
    if (!firstLoad && stampChanged) reloaded = await changedOnDisk([...wanted.keys()].filter((u) => files.get(u)?.status === 'ok'));

    creatures.clear();
    for (const [id, cr] of next) creatures.set(id, cr);
    bump();
    const all = [...new Set([...toLoad, ...reloaded])];
    if (all.length) await loadMany(all, !firstLoad);
    if (!firstLoad) {
      const names = all.map((u) => decodeURIComponent(u.slice(baseUrl.length)));
      console.info(`[voices] Creature Lab manifest reloaded: ${next.size} creature(s); loaded ${names.length ? names.join(', ') : 'no new files'}${removed.length ? `; removed ${removed.length}` : ''}`);
    }
    return { changed: true, added: toLoad, removed, reloaded };
  }

  async function changedOnDisk(urls) {
    const out = [];
    await pool(urls, 6, async (url) => {
      try {
        counters.heads++;
        const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
        const st = stampOf(res);
        const f = files.get(url);
        if (f && st !== f.stamp) out.push(url);
      } catch { /* network blip: keep the old buffer */ }
    });
    return out;
  }

  async function loadMany(urls, bust) {
    await pool(urls, 4, (u) => loadOne(u, bust));
    bump();
  }

  async function loadOne(url, bust) {
    const prev = files.get(url);
    const rec = { url, status: 'loading', buffer: prev?.status === 'ok' ? prev.buffer : null, gain: prev?.gain ?? 1, stamp: null };
    files.set(url, rec);
    try {
      counters.fileFetches++;
      const res = await fetch(bust ? `${url}?v=${Date.now()}` : url, bust ? { cache: 'no-store' } : undefined);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      rec.stamp = stampOf(res);
      const ab = await res.arrayBuffer();
      const t0 = performance.now();
      const decoded = await decode(ab);
      counters.decodeMs += performance.now() - t0;
      const mono = toMono(decoded);
      if (files.get(url) !== rec) return;            // removed / superseded meanwhile
      rec.buffer = mono;
      rec.gain = loudnessGain(mono, S.normalize);
      rec.status = 'ok';
      counters.fileOk++;
      if (prev?.status === 'ok') counters.reloadedFiles++;
    } catch (e) {
      rec.status = rec.buffer ? 'ok' : 'error';       // keep the old sound if a re-download fails
      counters.fileErrors++;
      warnOnce('file:' + url + (e?.message || ''), `sound failed: ${decodeURIComponent(url)} (${e?.message || e})`);
    }
  }

  function decode(ab) {
    return new Promise((res, rej) => {
      const p = ac.decodeAudioData(ab, res, rej);
      if (p && typeof p.then === 'function') p.then(res, rej);
    });
  }

  function toMono(b) {
    if (b.numberOfChannels === 1) return b;
    const n = b.length, out = new AudioBuffer({ length: n, numberOfChannels: 1, sampleRate: b.sampleRate });
    const d = out.getChannelData(0), k = 1 / b.numberOfChannels;
    for (let c = 0; c < b.numberOfChannels; c++) { const s = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] += s[i] * k; }
    return out;
  }

  /** Decoded entries for `cat` (exact category first, then categories whose first word is `cat`). */
  function sounds(creatureId, cat, out = []) {
    out.length = 0;
    const cr = creatures.get(creatureId);
    if (!cr) return out;
    for (const src of [cr.cats.get(cat), cr.heads.get(cat)]) {
      if (!src) continue;
      for (const e of src) { const f = files.get(e.url); if (f?.status === 'ok' && f.buffer) out.push(f); }
      if (out.length) return out;
    }
    return out;
  }

  /** A creature is usable once any of its files decoded (or is still on its way). */
  function playable(id) {
    const cr = creatures.get(id);
    if (!cr) return false;
    for (const list of cr.cats.values()) for (const e of list) { const s = files.get(e.url)?.status; if (s === 'ok' || s === 'loading') return true; }
    return false;
  }

  return {
    creatures, files, counters, refresh, sounds, playable, warnOnce,
    get version() { return version; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    summary() {
      const out = [];
      for (const cr of creatures.values()) {
        const cats = {};
        for (const [k, list] of cr.cats) cats[k] = `${list.filter((e) => files.get(e.url)?.status === 'ok').length}/${list.length}`;
        out.push({ id: cr.id, name: cr.name, gameType: cr.gameType, categories: cats });
      }
      return out;
    },
  };
}

/** Gain that brings the active part of the sound to targetDb RMS (clamped). */
function loudnessGain(buf, N) {
  if (!N?.enabled) return 1;
  const d = buf.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
  if (!(peak > 1e-5)) return 1;
  const gate = peak * 0.1;
  let sum = 0, n = 0;
  for (let i = 0; i < d.length; i++) { const a = d[i]; if (Math.abs(a) > gate) { sum += a * a; n++; } }
  if (!n) return 1;
  const db = 10 * Math.log10(sum / n);
  const g = Math.max(-N.maxCutDb, Math.min(N.maxBoostDb, N.targetDb - db));
  return Math.pow(10, g / 20);
}

async function pool(items, n, fn) {
  let i = 0;
  const run = async () => { while (i < items.length) { const it = items[i++]; await fn(it); } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
}
