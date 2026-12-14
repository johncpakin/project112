// Server API test: starts server.js on a free port with all data redirected to a temp folder,
// exercises every route, and exits 1 on failure. Never touches the real creatures/, takes/ or game audio.
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STUDIO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'creature-lab-test-'));
const DATA = path.join(TMP, 'data');
const EXP = path.join(TMP, 'exports');
let failures = 0, passes = 0;
function ok(cond, msg) { if (cond) { passes++; } else { failures++; console.error('  FAIL', msg); } }

function wav(samples = 4800, fs_ = 48000) {
  const b = Buffer.alloc(44 + samples * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(fs_, 24); b.writeUInt32LE(fs_ * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) b.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 220 / fs_) * 12000), 44 + i * 2);
  return b;
}

function start(extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(STUDIO, 'server.js')], {
      env: { ...process.env, PORT: '0', STUDIO_DATA_DIR: DATA, STUDIO_EXPORT_DIR: EXP, ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const t = setTimeout(() => reject(new Error('server did not start:\n' + out)), 5000);
    child.stdout.on('data', (d) => {
      out += d;
      const m = /http:\/\/localhost:(\d+)/.exec(out);
      if (m) { clearTimeout(t); resolve({ child, base: `http://127.0.0.1:${m[1]}`, port: Number(m[1]) }); }
    });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code) => { clearTimeout(t); reject(new Error(`server exited (${code}):\n${out}`)); });
  });
}
const stop = (s) => new Promise((r) => { s.child.removeAllListeners('exit'); s.child.once('exit', r); s.child.kill(); });

// raw request so the path is sent exactly as written (fetch would normalise ../)
function raw(port, method, p, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

const realDirs = ['creatures', 'takes'].map((d) => path.join(STUDIO, d)).concat(path.join(STUDIO, '..', 'public', 'audio', 'zombies'));
const snapshot = () => realDirs.map((d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).sort().join('|') : '<none>')).join('\n');
const before = snapshot();

let srv;
try {
  srv = await start();
  const { base, port } = srv;
  const j = async (method, p, body, headers) => {
    const r = await fetch(base + p, { method, body, headers });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  };

  // info
  let r = await j('GET', '/api/info');
  ok(r.status === 200, 'info 200');
  ok(Array.isArray(r.data.gameTypes) && ['shambler', 'runner', 'crawler', 'boss'].every((t) => r.data.gameTypes.includes(t)), `info gameTypes ${JSON.stringify(r.data.gameTypes)}`);
  ok(r.data.exportDir === EXP, 'info exportDir redirected');
  ok(typeof r.data.ffmpeg === 'boolean', 'info ffmpeg flag');
  const hasFfmpeg = r.data.ffmpeg;

  // creatures: save / list / duplicate / delete
  r = await j('GET', '/api/creatures');
  ok(r.status === 200 && Array.isArray(r.data) && r.data.length === 0, 'empty creature list');
  const doc = { version: 1, id: 'shambler-01', name: 'Shambler', gameType: 'shambler', layers: [], takes: [] };
  r = await j('PUT', '/api/creatures/shambler-01', JSON.stringify(doc), { 'Content-Type': 'application/json' });
  ok(r.status === 200 && r.data.ok === true, 'save creature');
  const saved = fs.readFileSync(path.join(DATA, 'creatures', 'shambler-01.json'), 'utf8');
  ok(saved.includes('\n  "name": "Shambler"'), 'creature JSON pretty-printed');
  r = await j('PUT', '/api/creatures/shambler-01', '{not json');
  ok(r.status === 400 && r.data.error, 'bad JSON rejected');
  r = await j('GET', '/api/creatures');
  ok(r.data.length === 1 && r.data[0].name === 'Shambler', 'list has creature');

  // takes
  r = await j('POST', '/api/takes/shambler-01?name=Growl%20One!', wav());
  ok(r.status === 200 && r.data.file === 'growl_one.wav', `upload take → ${JSON.stringify(r.data)}`);
  r = await j('POST', '/api/takes/shambler-01?name=growl_one', wav());
  ok(r.data.file === 'growl_one-2.wav', 'take name collision gets suffix');
  r = await j('POST', '/api/takes/shambler-01?name=x', Buffer.from('not a wav at all, definitely not'));
  ok(r.status === 400, 'non-WAV take rejected');
  let f = await fetch(`${base}/takes/shambler-01/growl_one.wav`);
  ok(f.status === 200 && f.headers.get('content-type') === 'audio/wav' && (await f.arrayBuffer()).byteLength === wav().length, 'fetch take');

  // duplicate (copies takes)
  r = await j('POST', '/api/creatures/shambler-01/duplicate?to=shambler-02&name=Shambler%20Two');
  ok(r.status === 200 && r.data.id === 'shambler-02' && r.data.name === 'Shambler Two', 'duplicate creature');
  ok(fs.existsSync(path.join(DATA, 'takes', 'shambler-02', 'growl_one.wav')), 'duplicate copied takes');
  r = await j('POST', '/api/creatures/shambler-01/duplicate?to=shambler-02');
  ok(r.status === 409, 'duplicate onto existing id rejected');
  r = await j('POST', '/api/creatures/nope/duplicate?to=x');
  ok(r.status === 404, 'duplicate missing creature 404');

  // delete take → trash
  r = await j('DELETE', '/api/takes/shambler-01/growl_one-2.wav');
  ok(r.status === 200, 'delete take');
  ok(!fs.existsSync(path.join(DATA, 'takes', 'shambler-01', 'growl_one-2.wav')), 'take removed from takes/');
  let trashList = fs.readdirSync(path.join(DATA, '.trash'));
  ok(trashList.some((n) => n.endsWith('shambler-01-growl_one-2.wav')), 'take moved to .trash');

  // exports
  r = await j('POST', '/api/exports/shambler-01?name=attack_01&format=wav', wav());
  ok(r.status === 200 && r.data.file === 'attack_01.wav' && !r.data.fallback, 'export wav');
  r = await j('POST', '/api/exports/shambler-01?name=attack_02&format=mp3', wav(24000));
  if (hasFfmpeg) {
    ok(r.status === 200 && r.data.file === 'attack_02.mp3' && !r.data.fallback, `export mp3 ${JSON.stringify(r.data)}`);
    const head = fs.readFileSync(path.join(EXP, 'shambler-01', 'attack_02.mp3')).subarray(0, 3);
    ok(head.toString('latin1') === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0), 'mp3 bytes look like mp3');
  } else ok(r.data.file === 'attack_02.wav' && r.data.fallback === true, 'mp3 falls back to wav without ffmpeg');
  r = await j('POST', '/api/exports/shambler-01?name=idle_01&format=ogg', wav(24000));
  ok(r.status === 200 && (hasFfmpeg ? r.data.file === 'idle_01.ogg' : r.data.fallback), `export ogg ${JSON.stringify(r.data)}`);
  if (hasFfmpeg) ok(fs.readFileSync(path.join(EXP, 'shambler-01', 'idle_01.ogg')).subarray(0, 4).toString('latin1') === 'OggS', 'ogg bytes look like ogg');
  r = await j('POST', '/api/exports/shambler-02?name=hurt_01&format=wav', wav());
  ok(r.status === 200, 'export for second creature');
  r = await j('POST', '/api/exports/shambler-01?name=x&format=flac', wav());
  ok(r.status === 400, 'bad format rejected');
  // overwrite an export: old copy goes to trash
  r = await j('POST', '/api/exports/shambler-01?name=attack_01&format=wav', wav(2400));
  ok(r.status === 200 && fs.statSync(path.join(EXP, 'shambler-01', 'attack_01.wav')).size === wav(2400).length, 'export overwrite');
  ok(fs.readdirSync(path.join(DATA, '.trash')).some((n) => n.endsWith('export-shambler-01-attack_01.wav')), 'overwritten export kept in trash');

  r = await j('GET', '/api/exports/shambler-01');
  const ext = hasFfmpeg ? ['mp3', 'ogg'] : ['wav', 'wav'];
  ok(r.status === 200 && r.data.length === 3, `list exports ${JSON.stringify(r.data)}`);
  ok(r.data.every((e) => e.file && e.category && e.size > 0 && e.mtime > 0), 'export entries have file/category/size/mtime');
  ok(r.data.find((e) => e.file === `attack_02.${ext[0]}`)?.category === 'attack', 'category parsed');
  f = await fetch(`${base}/exports/shambler-01/attack_01.wav`);
  ok(f.status === 200 && f.headers.get('content-type') === 'audio/wav', 'fetch export');

  // manifest
  let man = JSON.parse(fs.readFileSync(path.join(EXP, 'manifest.json'), 'utf8'));
  ok(man.version === 1, 'manifest version');
  const c1 = man.creatures['shambler-01'];
  ok(c1 && c1.name === 'Shambler' && c1.gameType === 'shambler', 'manifest name/gameType from doc');
  ok(JSON.stringify(c1.sounds.attack) === JSON.stringify(['attack_01.wav', `attack_02.${ext[0]}`]), `manifest attack list ${JSON.stringify(c1.sounds)}`);
  ok(c1.sounds.idle?.[0] === `idle_01.${ext[1]}`, 'manifest idle list');
  ok(man.creatures['shambler-02']?.name === 'Shambler Two' && man.creatures['shambler-02'].sounds.hurt[0] === 'hurt_01.wav', 'manifest second creature');

  // delete export → trash + manifest rewritten
  r = await j('DELETE', '/api/exports/shambler-02/hurt_01.wav');
  ok(r.status === 200, 'delete export');
  man = JSON.parse(fs.readFileSync(path.join(EXP, 'manifest.json'), 'utf8'));
  ok(!man.creatures['shambler-02'], 'manifest drops creature with no exports');
  ok(fs.readdirSync(path.join(DATA, '.trash')).some((n) => n.endsWith('export-shambler-02-hurt_01.wav')), 'export moved to trash');

  // delete creature → JSON + takes to trash; manifest keeps name for its remaining exports
  r = await j('DELETE', '/api/creatures/shambler-01');
  ok(r.status === 200, 'delete creature');
  ok(!fs.existsSync(path.join(DATA, 'creatures', 'shambler-01.json')) && !fs.existsSync(path.join(DATA, 'takes', 'shambler-01')), 'creature + takes gone from live folders');
  trashList = fs.readdirSync(path.join(DATA, '.trash'));
  ok(trashList.some((n) => n.endsWith('-shambler-01.json')) && trashList.some((n) => n.endsWith('-takes-shambler-01')), 'creature + takes in trash');
  ok(fs.existsSync(path.join(DATA, '.trash', trashList.find((n) => n.endsWith('-takes-shambler-01')), 'growl_one.wav')), 'trashed takes intact');
  r = await j('DELETE', '/api/creatures/shambler-01');
  ok(r.status === 404, 'delete missing creature 404');
  await j('DELETE', `/api/exports/shambler-01/attack_01.wav`);
  man = JSON.parse(fs.readFileSync(path.join(EXP, 'manifest.json'), 'utf8'));
  ok(man.creatures['shambler-01']?.name === 'Shambler' && man.creatures['shambler-01'].gameType === 'shambler', 'manifest keeps previous name/gameType when doc is gone');
  r = await j('GET', '/api/creatures');
  ok(r.data.length === 1 && r.data[0].id === 'shambler-02', 'list after delete');

  // traversal + bad ids
  for (const p of [
    '/takes/shambler-02/..%2f..%2f..%2fserver.js', '/takes/..%2f..%2fserver.js/x.wav', '/exports/shambler-02/..%2F..%2Fmanifest.json',
    '/api/exports/..%2f..%2fetc', '/api/creatures/..%2fevil', '/api/creatures/Evil%20Name', '/..%2fserver.js', '/app/..%2f..%2fserver.js',
    '/%2e%2e/server.js', '/takes/shambler-02/%2e%2e',
  ]) {
    const m = p.startsWith('/api/creatures/') ? 'PUT' : p.startsWith('/api/exports/') ? 'POST' : 'GET';
    const res = await raw(port, m, p, {}, m === 'GET' ? undefined : '{}');
    ok(res.status >= 400 && res.status < 500 && !res.body.includes('import http'), `traversal rejected ${m} ${p} → ${res.status}`);
  }
  r = await j('POST', '/api/exports/shambler-02?name=..%2f..%2fpwn&format=wav', wav());
  ok(r.status === 200 && r.data.file === 'pwn.wav' && fs.existsSync(path.join(EXP, 'shambler-02', 'pwn.wav')), `export name sanitised → ${r.data.file}`);
  ok(!fs.existsSync(path.join(TMP, 'pwn.wav')) && !fs.existsSync(path.join(EXP, 'pwn.wav')), 'no file escaped export dir');

  // origin check on writes
  let res = await raw(port, 'PUT', '/api/creatures/x', { Origin: 'http://evil.example', 'Content-Type': 'application/json' }, '{}');
  ok(res.status === 403, 'foreign origin rejected');
  res = await raw(port, 'PUT', '/api/creatures/x', { Origin: `http://localhost:${port}` }, '{}');
  ok(res.status === 200, 'localhost origin allowed');
  await j('DELETE', '/api/creatures/x');

  // static files + MIME + cache headers
  f = await fetch(`${base}/app/api.js`);
  ok(f.status === 200 && f.headers.get('content-type').startsWith('text/javascript') && f.headers.get('cache-control') === 'no-store', 'api.js served as text/javascript, no-store');
  f = await fetch(`${base}/vendor/dsp-core.js`);
  ok(f.status === 200 && f.headers.get('content-type').startsWith('text/javascript'), 'vendor js MIME');
  f = await fetch(`${base}/nope.html`);
  ok(f.status === 404, 'missing static 404');
  r = await j('GET', '/api/nothing');
  ok(r.status === 404 && r.data.error, 'unknown api route 404 JSON');

  await stop(srv); srv = null;

  // ffmpeg missing → wav fallback
  srv = await start({ FFMPEG: 'none' });
  r = await fetch(`${srv.base}/api/info`).then((x) => x.json());
  ok(r.ffmpeg === false, 'info reports ffmpeg:false');
  r = await fetch(`${srv.base}/api/exports/shambler-02?name=chase_01&format=mp3`, { method: 'POST', body: wav() }).then((x) => x.json());
  ok(r.file === 'chase_01.wav' && r.fallback === true, `fallback export ${JSON.stringify(r)}`);
  await stop(srv); srv = null;
} catch (e) {
  failures++; console.error('  ERROR', e);
} finally {
  if (srv) await stop(srv);
}

ok(snapshot() === before, 'real creatures/, takes/ and public/audio/zombies untouched');
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`server.test: ${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
