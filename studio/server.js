// Creature Lab local server — zero dependencies.  Run:  node server.js [--open]   (or: npm start)
// Serves the studio, stores creature docs and raw takes, and exports finished sounds into the game.
//   creatures  -> studio/creatures/<id>.json          takes -> studio/takes/<creatureId>/
//   exports    -> <repo>/public/audio/zombies/<id>/   manifest -> <repo>/public/audio/zombies/manifest.json
// Nothing is ever hard-deleted: deletes move files into studio/.trash/.
// Env: PORT (default 4748, 0 = any free port), STUDIO_DATA_DIR (creatures/takes/.trash root),
//      STUDIO_EXPORT_DIR (export root), FFMPEG (path to ffmpeg, or "none" to disable).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec, execFile } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(ROOT);
const PUB = path.join(ROOT, 'public');
const DATA = path.resolve(process.env.STUDIO_DATA_DIR || ROOT);
const CREATURES = path.join(DATA, 'creatures');
const TAKES = path.join(DATA, 'takes');
const TRASH = path.join(DATA, '.trash');
const EXPORTS = path.resolve(process.env.STUDIO_EXPORT_DIR || path.join(REPO, 'public', 'audio', 'zombies'));
const MANIFEST = path.join(EXPORTS, 'manifest.json');
const GAME_CONFIG = path.join(REPO, 'src', 'enemies', 'config.js');
const PORT = process.env.PORT != null && process.env.PORT !== '' ? Number(process.env.PORT) : 4748;
const MAX_BODY = 200 * 1024 * 1024;
const AUDIO = /\.(wav|mp3|ogg)$/i;
const FALLBACK_TYPES = ['shambler', 'runner', 'crawler', 'boss'];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

// ---------- helpers ----------
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const ID_RE = /^[a-z0-9_-]+$/;
const FILE_RE = /^[a-z0-9_-]+(\.[a-z0-9]+)?$/;
// strict check for ids/files that arrive in the URL path: anything else (.., /, %2f, uppercase) is rejected
function checkId(s) { if (typeof s !== 'string' || !ID_RE.test(s) || s.length > 120) throw new HttpError(400, `Invalid id: ${s}`); return s; }
function checkFile(s) { if (typeof s !== 'string' || !FILE_RE.test(s) || s.length > 160) throw new HttpError(400, `Invalid file name: ${s}`); return s; }
// lenient slug for names that arrive in query strings (take names, export names, duplicate targets)
function slug(s, fallback = '') {
  const v = String(s ?? '').toLowerCase().replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '').slice(0, 100);
  return v || fallback;
}
function inside(dir, p) { const r = path.relative(dir, p); return r && !r.startsWith('..') && !path.isAbsolute(r); }

function send(res, code, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
const json = (res, obj, code = 200) => send(res, code, JSON.stringify(obj), MIME['.json']);
function sendFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return json(res, { error: 'Not found' }, 404);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size, 'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > MAX_BODY) return reject(new HttpError(413, 'Body too large (200 MB max)'));
    const chunks = []; let n = 0; let done = false;
    req.on('data', (c) => {
      if (done) return;
      n += c.length;
      if (n > MAX_BODY) { done = true; req.resume(); return reject(new HttpError(413, 'Body too large (200 MB max)')); }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}
function isWav(buf) { return buf.length >= 44 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE'; }
function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
function readJson(file, fallback = null) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }

// move a file or folder into .trash/<timestamp>-<name>; never deletes
function trash(src, name = path.basename(src)) {
  if (!fs.existsSync(src)) return null;
  fs.mkdirSync(TRASH, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  let dest = path.join(TRASH, `${ts}-${name}`);
  for (let i = 2; fs.existsSync(dest); i++) dest = path.join(TRASH, `${ts}-${i}-${name}`);
  try { fs.renameSync(src, dest); } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(src, dest, { recursive: true }); fs.rmSync(src, { recursive: true, force: true });  // cross-device: copy, then remove original
  }
  return dest;
}

// ---------- ffmpeg ----------
function findFfmpeg() {
  const env = process.env.FFMPEG;
  if (env === 'none') return null;
  if (env) return env;
  const dirs = [...(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
  for (const d of dirs) {
    if (!d) continue;
    const f = path.join(d, 'ffmpeg');
    try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f; } catch { /* keep looking */ }
  }
  return null;
}
const FFMPEG = findFfmpeg();
function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...args], (err, _o, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim().split('\n').pop())); else resolve();
    });
  });
}
async function transcode(inFile, outFile, format) {
  const io = (codec) => ['-i', inFile, '-vn', ...codec, outFile];
  if (format === 'mp3') return runFfmpeg(io(['-codec:a', 'libmp3lame', '-q:a', '3']));
  try { await runFfmpeg(io(['-codec:a', 'libvorbis', '-q:a', '5'])); }
  catch (e) {
    // Homebrew's ffmpeg ships without libvorbis: use ffmpeg's built-in (experimental, stereo-only) Vorbis encoder
    if (!/encoder|unknown/i.test(e.message)) throw e;
    await runFfmpeg(io(['-codec:a', 'vorbis', '-strict', '-2', '-ac', '2', '-q:a', '5']));
  }
}

// ---------- game types from src/enemies/config.js ----------
function gameTypes() {
  try {
    const src = fs.readFileSync(GAME_CONFIG, 'utf8');
    const m = /export\s+const\s+TYPES\s*=\s*\{/.exec(src);
    if (!m) return FALLBACK_TYPES;
    const keys = [];
    let depth = 1, expectKey = true;
    for (let i = m.index + m[0].length; i < src.length && depth > 0; i++) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
      if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 1; if (i <= 0) break; continue; }
      if (c === '"' || c === "'" || c === '`') {
        let j = i + 1; while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
        if (depth === 1 && expectKey && /^\s*:/.test(src.slice(j + 1, j + 40))) keys.push(src.slice(i + 1, j));
        expectKey = false; i = j; continue;
      }
      if (/\s/.test(c)) continue;
      if (c === '{' || c === '[' || c === '(') { depth++; expectKey = false; continue; }
      if (c === '}' || c === ']' || c === ')') { depth--; continue; }
      if (c === ',') { if (depth === 1) expectKey = true; continue; }
      if (depth === 1 && expectKey) {
        const k = /^([A-Za-z_$][\w$]*)\s*:/.exec(src.slice(i, i + 80));
        if (k) { keys.push(k[1]); i += k[0].length - 1; }
      }
      expectKey = false;
    }
    return keys.length ? keys : FALLBACK_TYPES;
  } catch { return FALLBACK_TYPES; }
}

// ---------- creatures ----------
const creatureFile = (id) => path.join(CREATURES, `${id}.json`);
function listCreatures() {
  if (!fs.existsSync(CREATURES)) return [];
  return fs.readdirSync(CREATURES)
    .filter((f) => f.endsWith('.json') && !f.startsWith('.'))
    .map((f) => readJson(path.join(CREATURES, f)))
    .filter((d) => d && typeof d === 'object')
    .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
}

// ---------- exports + manifest ----------
const KNOWN_CATEGORIES = ['idle', 'alert', 'chase', 'attack', 'hurt', 'death', 'breath', 'spawn'];
// attack_03 -> attack; attack_your_mine_01 -> attack (a named sound inside a category); anything else: stem minus _NN
const categoryOf = (file) => {
  const stem = file.replace(/\.[^.]+$/, '').replace(/_\d+$/, '');
  const first = stem.split('_')[0];
  return KNOWN_CATEGORIES.includes(first) ? first : stem;
};
function listExports(id) {
  const dir = path.join(EXPORTS, id);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => AUDIO.test(f) && !f.startsWith('.'))
    .sort()
    .map((f) => { const st = fs.statSync(path.join(dir, f)); return { file: f, category: categoryOf(f), size: st.size, mtime: st.mtimeMs }; });
}
function rebuildManifest() {
  const prev = readJson(MANIFEST, {})?.creatures || {};
  const creatures = {};
  const dirs = fs.existsSync(EXPORTS) ? fs.readdirSync(EXPORTS, { withFileTypes: true }).filter((d) => d.isDirectory() && ID_RE.test(d.name)).map((d) => d.name).sort() : [];
  for (const id of dirs) {
    const files = listExports(id);
    if (!files.length) continue;
    const doc = readJson(creatureFile(id));
    const sounds = {};
    for (const f of files) (sounds[f.category] ||= []).push(f.file);
    creatures[id] = {
      name: doc?.name ?? prev[id]?.name ?? id,
      gameType: gameTypes().includes(id) ? id : (doc?.gameType ?? prev[id]?.gameType ?? ''),
      sounds,
    };
  }
  const manifest = { version: 1, creatures };
  writeAtomic(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let seg;
  try { seg = url.pathname.split('/').slice(1).map(decodeURIComponent); } catch { throw new HttpError(400, 'Bad URL'); }
  const M = req.method;
  const q = (k) => url.searchParams.get(k);

  if (M !== 'GET' && M !== 'HEAD') {
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) throw new HttpError(403, 'Forbidden origin');
  }

  if (seg[0] === 'api') {
    const [, area, a, b] = seg;
    if (area === 'info' && M === 'GET' && seg.length === 2) return json(res, { gameTypes: gameTypes(), exportDir: EXPORTS, ffmpeg: !!FFMPEG });

    // The game's characters: the enemy types in src/enemies/config.js plus any other sound folder, with what each has.
    if (area === 'game') {
      if (seg.length === 2 && M === 'GET') {
        const types = gameTypes();
        const dirs = fs.existsSync(EXPORTS) ? fs.readdirSync(EXPORTS, { withFileTypes: true }).filter((d) => d.isDirectory() && ID_RE.test(d.name)).map((d) => d.name).sort() : [];
        const ids = [...types, ...dirs.filter((d) => !types.includes(d))];
        return json(res, { exportDir: EXPORTS, characters: ids.map((id) => ({ id, inGame: types.includes(id), files: listExports(id) })) });
      }
      if (seg.length === 3 && M === 'POST') {           // add a character (an empty sound folder)
        const id = checkId(a);
        fs.mkdirSync(path.join(EXPORTS, id), { recursive: true });
        return json(res, { ok: true, id });
      }
    }

    if (area === 'creatures') {
      if (seg.length === 2 && M === 'GET') return json(res, listCreatures());
      const id = checkId(a);
      if (seg.length === 3 && M === 'PUT') {
        let doc;
        try { doc = JSON.parse((await readBody(req)).toString('utf8')); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, 'Body is not valid JSON'); }
        if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new HttpError(400, 'Creature doc must be a JSON object');
        doc.id = id;
        writeAtomic(creatureFile(id), JSON.stringify(doc, null, 2) + '\n');
        return json(res, { ok: true });
      }
      if (seg.length === 3 && M === 'DELETE') {
        const f = trash(creatureFile(id), `${id}.json`);
        const t = trash(path.join(TAKES, id), `takes-${id}`);
        if (!f && !t) throw new HttpError(404, `No creature "${id}"`);
        return json(res, { ok: true });
      }
      if (seg.length === 4 && b === 'duplicate' && M === 'POST') {
        const doc = readJson(creatureFile(id));
        if (!doc) throw new HttpError(404, `No creature "${id}"`);
        const to = slug(q('to'), `${id}-copy`);
        if (fs.existsSync(creatureFile(to))) throw new HttpError(409, `A creature "${to}" already exists`);
        const src = path.join(TAKES, id);
        if (fs.existsSync(src)) fs.cpSync(src, path.join(TAKES, to), { recursive: true, force: false, errorOnExist: false });
        const copy = { ...structuredClone(doc), id: to, name: q('name') || `${doc.name || id} copy` };
        writeAtomic(creatureFile(to), JSON.stringify(copy, null, 2) + '\n');
        return json(res, copy);
      }
    }

    if (area === 'takes') {
      const id = checkId(a);
      if (seg.length === 3 && M === 'POST') {
        const body = await readBody(req);
        if (!isWav(body)) throw new HttpError(400, 'Body must be a WAV file');
        const dir = path.join(TAKES, id);
        fs.mkdirSync(dir, { recursive: true });
        const base = slug(q('name'), 'take');
        let file = `${base}.wav`;
        for (let i = 2; fs.existsSync(path.join(dir, file)); i++) file = `${base}-${i}.wav`;
        writeAtomic(path.join(dir, file), body);
        return json(res, { file });
      }
      if (seg.length === 4 && M === 'DELETE') {
        const file = checkFile(b);
        if (!trash(path.join(TAKES, id, file), `${id}-${file}`)) throw new HttpError(404, 'Take not found');
        return json(res, { ok: true });
      }
    }

    if (area === 'exports') {
      const id = checkId(a);
      if (seg.length === 3 && M === 'GET') return json(res, listExports(id));
      if (seg.length === 3 && M === 'POST') {
        const format = (q('format') || 'wav').toLowerCase();
        if (!['wav', 'mp3', 'ogg'].includes(format)) throw new HttpError(400, 'format must be wav, mp3 or ogg');
        const name = slug(q('name'));
        if (!name) throw new HttpError(400, 'name is required (e.g. attack_03)');
        const body = await readBody(req);
        if (!isWav(body)) throw new HttpError(400, 'Body must be a WAV file');
        const dir = path.join(EXPORTS, id);
        fs.mkdirSync(dir, { recursive: true });
        const out = { file: `${name}.${format}` };
        const replace = (file) => trash(path.join(dir, file), `export-${id}-${file}`);  // overwriting = old file to trash
        if (format === 'wav') { replace(out.file); writeAtomic(path.join(dir, out.file), body); }
        else {
          let err = FFMPEG ? null : 'ffmpeg not found';
          if (FFMPEG) {
            const tmpIn = path.join(dir, `.${name}.${process.pid}.${Date.now()}.in.wav`);
            const tmpOut = path.join(dir, `.${name}.${process.pid}.${Date.now()}.out.${format}`);
            fs.writeFileSync(tmpIn, body);
            try { await transcode(tmpIn, tmpOut, format); replace(out.file); fs.renameSync(tmpOut, path.join(dir, out.file)); }
            catch (e) { err = `ffmpeg failed: ${e.message}`; try { fs.unlinkSync(tmpOut); } catch { /* temp */ } }
            finally { try { fs.unlinkSync(tmpIn); } catch { /* temp */ } }
          }
          if (err) {
            out.file = `${name}.wav`; out.fallback = true; out.message = `${err}; wrote WAV instead`;
            replace(out.file); writeAtomic(path.join(dir, out.file), body);
          }
        }
        rebuildManifest();
        return json(res, out);
      }
      if (seg.length === 4 && M === 'DELETE') {
        const file = checkFile(b);
        if (!trash(path.join(EXPORTS, id, file), `export-${id}-${file}`)) throw new HttpError(404, 'Export not found');
        rebuildManifest();
        return json(res, { ok: true });
      }
    }
    throw new HttpError(404, `No route ${M} ${url.pathname}`);
  }

  if ((seg[0] === 'takes' || seg[0] === 'exports') && seg.length === 3 && (M === 'GET' || M === 'HEAD')) {
    const id = checkId(seg[1]); const file = checkFile(seg[2]);
    return sendFile(req, res, path.join(seg[0] === 'takes' ? TAKES : EXPORTS, id, file));
  }

  // static
  if (M !== 'GET' && M !== 'HEAD') throw new HttpError(405, 'Method not allowed');
  if (seg.some((s) => s === '..' || s.includes('/') || s.includes('\\') || s.includes('\0'))) throw new HttpError(403, 'Forbidden');
  const rel = url.pathname === '/' ? 'index.html' : seg.join('/');
  const file = path.normalize(path.join(PUB, rel));
  if (!inside(PUB, file)) throw new HttpError(403, 'Forbidden');
  sendFile(req, res, file);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    const code = e instanceof HttpError ? e.code : 500;
    if (code === 500) console.error(e);
    if (!res.headersSent) json(res, { error: e.message || String(e) }, code);
    else res.destroy();
    if (code === 413) req.destroy();
  });
});

// If an older copy of the studio is still holding the port, replace it (once) so "npm run studio" always starts the
// current code. Only another Creature Lab server is ever stopped; anything else on the port is reported and left alone.
let replacedOld = false;
server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') { console.error(err); process.exit(1); }
  execFile('lsof', ['-ti', `TCP:${PORT}`, '-sTCP:LISTEN'], (e1, out) => {
    const pid = Number(String(out || '').trim().split('\n')[0]);
    if (replacedOld || !pid) { console.error(`\n  Port ${PORT} is in use and could not be freed. Close the other program, or run with PORT=4750.\n`); process.exit(1); }
    execFile('ps', ['-o', 'command=', '-p', String(pid)], (e2, cmd) => {
      if (!/server\.js/.test(String(cmd || '')) || !/studio/.test(String(cmd || ''))) {
        console.error(`\n  Port ${PORT} is used by another program (${String(cmd || '').trim() || 'pid ' + pid}). Run with PORT=4750 instead.\n`); process.exit(1);
      }
      replacedOld = true;
      console.log(`  An older Creature Lab was still running (pid ${pid}); stopping it and starting fresh…`);
      try { process.kill(pid); } catch { /* already gone */ }
      setTimeout(() => server.listen(PORT, '127.0.0.1'), 600);
    });
  });
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${server.address().port}`;
  console.log(`\n  Creature Lab   →  ${url}\n  Creatures:        ${CREATURES}\n  Exports go to:    ${EXPORTS}\n  ffmpeg:           ${FFMPEG || 'not found (mp3/ogg exports fall back to WAV)'}\n`);
  if (process.argv.includes('--open')) exec(`open "${url}"`);
});
