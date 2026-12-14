// Zombie Forest Codex — local server, zero dependencies (Node 24 built-ins only).
//   node codex/server.js [--open]        (or from the repo root: npm run codex)
// Serves the Codex web app on http://localhost:4750 (PORT overrides; bound to 127.0.0.1 only) and its JSON API.
// Read-only mounts: /game/ = the game's public/ folder, /lab/presets/ = Creature Lab preset art,
// /lab/creatures/ = Creature Lab creature JSON, /vendor/three/ = three.js from the repo's node_modules.
// Writes go only to codex/data/ (codex.db, export.json, media/).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';
import { openStore, CodexError } from './lib/store.js';
import * as G from './lib/game.js';
import { KINDS } from './shared/kinds.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(ROOT);
const P = G.gamePaths(REPO);
const DATA = path.resolve(process.env.CODEX_DATA_DIR || path.join(ROOT, 'data'));
const MEDIA = path.join(DATA, 'media');
const STUDIO_PORT = Number(process.env.STUDIO_PORT || 4748);
const MAX_JSON = 2 * 1024 * 1024;
const MAX_MEDIA = 25 * 1024 * 1024;

export const MOUNTS = [
  // [url prefix, directory, extra filter]
  ['/game/', P.pub, null],
  ['/lab/presets/', P.presetImg, /\.(jpe?g|png|webp)$/i],
  ['/lab/creatures/', P.creatures, /\.json$/i],
  ['/vendor/three/addons/', path.join(REPO, 'node_modules', 'three', 'examples', 'jsm'), /\.js$/i],
  ['/vendor/three/', path.join(REPO, 'node_modules', 'three', 'build'), /^three\.(module|core)\.js$/],
  ['/media/', MEDIA, /\.(jpe?g|png|webp|gif)$/i],
  ['/shared/', path.join(ROOT, 'shared'), /\.js$/i],
  ['/', path.join(ROOT, 'public'), null],
];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2', '.ktx2': 'image/ktx2', '.hdr': 'application/octet-stream',
};

class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

function send(res, code, body, type = 'text/plain; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}
const json = (res, obj, code = 200) => send(res, code, JSON.stringify(obj), MIME['.json']);

/** Resolve a URL path under a mount root, refusing anything that escapes it (.., encoded slashes, symlinks out). */
export function resolveUnder(root, rel) {
  let parts;
  try { parts = rel.split('/').map(decodeURIComponent); } catch { return null; }
  if (parts.some((s) => s === '..' || s === '.' || s.includes('/') || s.includes('\\') || s.includes('\0'))) return null;
  if (parts.some((s) => s.startsWith('.') && s.length > 0)) return null;      // no dotfiles
  const file = path.normalize(path.join(root, ...parts.filter(Boolean)));
  const r = path.relative(root, file);
  if (r.startsWith('..') || path.isAbsolute(r)) return null;
  try {
    const real = fs.realpathSync(file); const realRoot = fs.realpathSync(root);
    const rr = path.relative(realRoot, real);
    if (rr.startsWith('..') || path.isAbsolute(rr)) return null;
  } catch { /* missing file: fall through to 404 */ }
  return file;
}

function serveStatic(req, res, pathname) {
  for (const [prefix, dir, filter] of MOUNTS) {
    if (!pathname.startsWith(prefix)) continue;
    let rel = pathname.slice(prefix.length);
    if (prefix === '/' && (rel === '' || rel.endsWith('/'))) rel += 'index.html';
    if (filter && !filter.test(rel.split('/').pop() || '')) return json(res, { error: 'Not found' }, 404);
    const file = resolveUnder(dir, rel);
    if (!file) return json(res, { error: 'Forbidden' }, 403);
    return fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return json(res, { error: 'Not found' }, 404);
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (range && st.size > 0) {                       // audio scrubbing needs ranges
        let start = range[1] === '' ? Math.max(0, st.size - Number(range[2])) : Number(range[1]);
        let end = range[1] === '' || range[2] === '' ? st.size - 1 : Math.min(Number(range[2]), st.size - 1);
        if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
        res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
        if (req.method === 'HEAD') return res.end();
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }
  json(res, { error: 'Not found' }, 404);
}

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > max) return reject(new HttpError(413, 'Body too large'));
    const chunks = []; let n = 0; let done = false;
    req.on('data', (c) => { if (done) return; n += c.length; if (n > max) { done = true; req.resume(); return reject(new HttpError(413, 'Body too large')); } chunks.push(c); });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}
async function readJsonBody(req) {
  const b = await readBody(req, MAX_JSON);
  if (!b.length) return {};
  try { return JSON.parse(b.toString('utf8')); } catch { throw new HttpError(400, 'Body is not valid JSON'); }
}
function imageExt(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'gif';
  return null;
}

export function createServer({ store, studioPort = STUDIO_PORT } = {}) {
  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const M = req.method;
    if (M !== 'GET' && M !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) throw new HttpError(403, 'Forbidden origin');
    }
    if (!url.pathname.startsWith('/api/')) {
      if (M !== 'GET' && M !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      return serveStatic(req, res, url.pathname);
    }
    let seg;
    try { seg = url.pathname.split('/').slice(2).map(decodeURIComponent); } catch { throw new HttpError(400, 'Bad URL'); }
    const qp = Object.fromEntries(url.searchParams);
    const [area, a, b, c] = seg;

    if (area === 'entries') {
      if (!a && M === 'GET') return json(res, store.listEntries(qp));
      if (!a && M === 'POST') return json(res, store.createEntry(await readJsonBody(req)), 201);
      if (a && !b && M === 'GET') return json(res, store.getEntry(a));
      if (a && !b && M === 'PATCH') return json(res, store.updateEntry(a, await readJsonBody(req)));
      if (a && !b && M === 'DELETE') return json(res, store.deleteEntry(a));
      if (a && b === 'assets' && !c && M === 'POST') { const body = await readJsonBody(req); return json(res, store.attachAsset(a, body.asset_id != null ? Number(body.asset_id) : body.path, body.role || '')); }
      if (a && b === 'assets' && c && M === 'DELETE') return json(res, store.detachAsset(a, Number(c)));
    }
    if (area === 'links') {
      if (!a && M === 'POST') { const body = await readJsonBody(req); return json(res, store.addLink(body.from, body.to, body.relation || 'related', body.note || ''), 201); }
      if (a && M === 'DELETE') return json(res, store.removeLink(Number(a)));
    }
    if (area === 'assets') {
      if (!a && M === 'GET') return json(res, store.listAssets());
      if (!a && M === 'POST') return json(res, store.upsertAsset(await readJsonBody(req)), 201);
      if (a && M === 'PATCH') return json(res, store.updateAsset(Number(a), await readJsonBody(req)));
      if (a && M === 'DELETE') return json(res, store.deleteAsset(Number(a)));
    }
    if (area === 'maps') {
      if (!a && M === 'GET') return json(res, store.listMaps());
      if (a && !b && M === 'GET') return json(res, store.getMap(a));
      if (a && b === 'nodes' && c && M === 'PUT') { const body = await readJsonBody(req); return json(res, store.setNode(a, c, body.x, body.y)); }
      if (a && b === 'nodes' && c && M === 'DELETE') return json(res, store.removeNode(a, c));
    }
    if (area === 'media' && M === 'POST') {
      const buf = await readBody(req, MAX_MEDIA);
      const ext = imageExt(buf);
      if (!ext) throw new HttpError(400, 'Only PNG, JPEG, WebP or GIF images can be attached');
      const slug = qp.entry && store.hasEntry(qp.entry) ? qp.entry : null;
      fs.mkdirSync(MEDIA, { recursive: true });
      const base = `${slug || 'image'}-${Date.now().toString(36)}`;
      const name = `${base}.${ext}`;
      fs.writeFileSync(path.join(MEDIA, name), buf);
      const rel = `/media/${name}`;
      if (slug && qp.set !== '0') store.updateEntry(slug, { image: rel });
      return json(res, { path: rel }, 201);
    }
    if (M === 'GET') {
      if (area === 'stats') return json(res, store.stats());
      if (area === 'drift') { const { driftReport } = await import('./lib/drift.js'); return json(res, await driftReport(store)); }
      if (area === 'changes') return json(res, store.changes(qp.limit));
      if (area === 'tags') return json(res, store.tags());
      if (area === 'export') return send(res, 200, JSON.stringify(store.exportAll(), null, 2) + '\n', MIME['.json'], { 'Content-Disposition': 'attachment; filename="zombie-forest-codex-export.json"' });
      if (area === 'backup') {
        try { store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* fine */ }
        const buf = fs.readFileSync(store.file);
        return send(res, 200, buf, 'application/vnd.sqlite3', { 'Content-Disposition': `attachment; filename="codex-${new Date().toISOString().slice(0, 10)}.db"` });
      }
      if (area === 'game') {
        if (a === 'live') {
          const [en, ga, we, lo] = await Promise.all([G.readEnemies(P), G.readGame(P), G.readWeapons(P), G.readLook(P)]);
          return json(res, { enemies: en, game: ga, weapons: we, look: lo, anims: G.readAnims(P) });
        }
        if (a === 'files') {
          return json(res, {
            models: G.listGameFiles(P, 'models', /\.glb$/i),
            weaponAudio: G.listGameFiles(P, 'audio/weapons', /\.(mp3|wav|ogg)$/i),
            zombieAudio: G.listGameFiles(P, 'audio/zombies', /\.(mp3|wav|ogg)$/i),
          });
        }
      }
      if (area === 'lab') {
        const [ping] = await Promise.all([G.pingStudio(studioPort)]);
        const voices = store.listEntries({ kind: 'voice' }).map((e) => ({ slug: e.slug, title: e.title, creature_id: e.fields.creature_id || '' }));
        const enemies = store.listEntries({ kind: 'zombie,boss' }).map((e) => ({ slug: e.slug, title: e.title, kind: e.kind, game_type: e.fields.game_type || '', status: e.status }));
        return json(res, {
          studio: { running: ping.running, url: `http://localhost:${studioPort}`, port: studioPort, gameTypes: ping.info?.gameTypes || null, start: 'npm run studio' },
          creatures: G.readCreatures(P), presets: G.readPresets(P), manifest: G.readManifest(P), exports: G.readExportsOnDisk(P),
          audioSrc: G.readAudioSrc(P), voiceConfig: await G.readVoiceConfig(P), voices, enemies,
        });
      }
    }
    throw new HttpError(404, `No route ${M} ${url.pathname}`);
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      const code = e instanceof HttpError || e instanceof CodexError ? e.code : 500;
      if (code === 500) console.error(e);
      if (!res.headersSent) json(res, { error: e.message || String(e) }, code);
      else res.destroy();
    });
  });
}

// ---------- start (when run directly) ----------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const PORT = process.env.PORT != null && process.env.PORT !== '' ? Number(process.env.PORT) : 4750;
  const store = openStore({ dir: DATA });
  if (store.isEmpty()) {
    const exp = path.join(DATA, 'export.json');
    if (fs.existsSync(exp)) { const r = store.importAll(exp); console.log(`  Rebuilt the database from export.json (${r.entries} entries).`); }
    else {
      console.log('  Empty database: running the seed…');
      const { runSeed } = await import('./seed.js');
      const r = await runSeed(store);
      console.log(`  Seeded ${r.created} entries.`);
    }
  }
  const server = createServer({ store });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} is already in use (is the Codex already running?). Use PORT=4751 npm run codex to pick another.\n`);
    else console.error(err);
    process.exit(1);
  });
  server.listen(PORT, '127.0.0.1', () => {
    const url = `http://localhost:${server.address().port}`;
    const n = store.stats();
    console.log(`\n  Zombie Forest Codex  →  ${url}\n  Database:  ${store.file}  (${n.total} entries, ${n.links} links, ${Object.keys(KINDS).length} kinds)\n  Export:    ${store.exportFile}\n`);
    if (process.argv.includes('--open')) exec(`open "${url}"`);
  });
  const stop = () => { try { store.close(); } catch { /* closing */ } process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
