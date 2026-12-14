// HTTP API + static-file safety tests.  cd codex && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-srv-'));
process.env.CODEX_DATA_DIR = DATA;
const { createServer, resolveUnder } = await import('../server.js');
const { openStore } = await import('../lib/store.js');

let server; let base; let store;
before(async () => {
  store = openStore({ dir: DATA });
  server = createServer({ store, studioPort: 1 });               // port 1: the studio is "not running"
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); store.close(); });

/** raw GET that does not normalise the path (fetch would collapse ../) */
function rawGet(p) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: p, method: 'GET' }, (res) => {
      let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: b, type: res.headers['content-type'] }));
    });
    req.on('error', reject); req.end();
  });
}
const j = async (method, p, body, headers = {}) => {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test('serves the app shell, shared schema, three.js and the game folder', async () => {
  const idx = await fetch(base + '/'); assert.equal(idx.status, 200); assert.match(await idx.text(), /Zombie Forest — Codex/);
  assert.equal((await fetch(base + '/shared/kinds.js')).status, 200);
  const three = await fetch(base + '/vendor/three/three.module.js'); assert.equal(three.status, 200); assert.match(three.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(base + '/vendor/three/addons/loaders/GLTFLoader.js')).status, 200);
  const glb = await fetch(base + '/game/models/zombie.anims.json'); assert.equal(glb.status, 200);
  const range = await fetch(base + '/game/models/zombie.anims.json', { headers: { Range: 'bytes=0-9' } });
  assert.equal(range.status, 206); assert.equal((await range.arrayBuffer()).byteLength, 10);
});

test('path traversal and out-of-scope files are refused', async () => {
  const bad = [
    '/game/../codex/data/codex.db', '/game/%2e%2e/codex/server.js', '/game/..%2fcodex%2fserver.js', '/game/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
    '/../package.json', '/%2e%2e/package.json', '/..%5cpackage.json', '/lab/presets/../../server.js', '/lab/presets/%2e%2e%2f%2e%2e%2fserver.js',
    '/lab/creatures/../../package.json', '/vendor/three/../../../package.json', '/vendor/three/three.cjs', '/vendor/three/addons/../../package.json',
    '/media/../codex.db', '/media/%2e%2e%2fcodex.db', '/lab/creatures/shambler.js', '/game/models%00/zombie.glb', '/shared/../server.js',
    '/game/.gitignore', '/.git/config', '/data/codex.db', '/server.js', '/lib/store.js', '/test/server.test.mjs',
  ];
  for (const p of bad) {
    const r = await rawGet(p);
    assert.ok([400, 403, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.doesNotMatch(r.body, /SQLite format|createServer|"name": "zombie-forest"|root:/, `${p} leaked content`);
  }
  // only codex/public is served at /, not the codex source or data
  assert.equal((await rawGet('/server.js')).status, 404);
});

test('resolveUnder refuses symlinks that point outside the mount', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-mnt-'));
  fs.writeFileSync(path.join(root, 'ok.txt'), 'ok');
  fs.symlinkSync(ROOT, path.join(root, 'escape'));
  assert.equal(resolveUnder(root, 'ok.txt'), path.join(root, 'ok.txt'));
  assert.equal(resolveUnder(root, 'escape/server.js'), null);
  assert.equal(resolveUnder(root, '../x'), null);
  assert.equal(resolveUnder(root, '%2e%2e/x'), null);
  assert.equal(resolveUnder(root, 'a%2fb'), null);
});

test('entries CRUD, links and map over HTTP', async () => {
  let r = await j('POST', '/api/entries', { kind: 'idea', title: 'Zombies in the river' });
  assert.equal(r.status, 201); const slug = r.body.slug;
  r = await j('PATCH', `/api/entries/${slug}`, { kind: 'camp', status: 'planned', fields: { waves: 5 } });
  assert.equal(r.status, 200); assert.equal(r.body.kind, 'camp'); assert.equal(r.body.fields.waves, 5);
  await j('POST', '/api/entries', { kind: 'zombie', title: 'Drowned' });
  r = await j('POST', '/api/links', { from: slug, to: 'drowned', relation: 'spawns' }); assert.equal(r.status, 201);
  r = await j('GET', `/api/entries/${slug}`); assert.equal(r.body.links.length, 1);
  r = await j('PUT', `/api/maps/world/nodes/${slug}`, { x: 1, y: 2 }); assert.equal(r.status, 200);
  r = await j('GET', '/api/maps/world'); assert.equal(r.body.nodes[0].slug, slug);
  r = await j('POST', '/api/entries', { kind: 'nope', title: 'x' }); assert.equal(r.status, 400);
  r = await j('GET', '/api/entries/does-not-exist'); assert.equal(r.status, 404);
  r = await j('DELETE', `/api/entries/${slug}`); assert.equal(r.status, 200);
  r = await j('GET', '/api/stats'); assert.equal(r.body.total, 1);
  const exp = JSON.parse(fs.readFileSync(path.join(DATA, 'export.json'), 'utf8'));
  assert.equal(exp.entries.length, 1, 'export.json rewritten on every change');
});

test('writes from a foreign origin are refused; bad JSON is a 400', async () => {
  const r = await j('POST', '/api/entries', { kind: 'idea', title: 'x' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  const ok = await j('POST', '/api/entries', { kind: 'idea', title: 'from localhost' }, { Origin: 'http://localhost:4750' });
  assert.equal(ok.status, 201);
  const bad = await fetch(base + '/api/entries', { method: 'POST', body: '{nope', headers: { 'Content-Type': 'application/json' } });
  assert.equal(bad.status, 400);
});

test('image upload: only real images, stored under data/media', async () => {
  await j('POST', '/api/entries', { kind: 'asset', title: 'Trail map' });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  let r = await fetch(base + '/api/media?entry=trail-map', { method: 'POST', body: png, headers: { 'Content-Type': 'image/png' } });
  assert.equal(r.status, 201); const { path: p } = await r.json();
  assert.match(p, /^\/media\/trail-map-[a-z0-9]+\.png$/);
  assert.ok(fs.existsSync(path.join(DATA, 'media', p.split('/').pop())));
  assert.equal((await fetch(base + p)).status, 200);
  assert.equal((await j('GET', '/api/entries/trail-map')).body.image, p);
  r = await fetch(base + '/api/media', { method: 'POST', body: '<script>alert(1)</script>', headers: { 'Content-Type': 'image/png' } });
  assert.equal(r.status, 400);
});

test('Creature Lab view: reads studio files, reports the studio as down when it is', async () => {
  const r = await j('GET', '/api/lab');
  assert.equal(r.status, 200);
  assert.equal(r.body.studio.running, false);
  assert.equal(r.body.studio.start, 'npm run studio');
  assert.ok(Array.isArray(r.body.creatures) && r.body.creatures.length >= 1);
  assert.ok(r.body.presets.some((p) => p.id === 'shambler' && p.image === '/lab/presets/shambler.jpg'));
  assert.equal((await fetch(base + '/lab/presets/shambler.jpg')).status, 200);
  assert.ok(r.body.manifest.creatures);
  const live = await j('GET', '/api/game/live');
  assert.ok(live.body.enemies.types.shambler.hp > 0);
  assert.equal(live.body.weapons.weapons.length, 9);
  assert.ok(live.body.weapons.weapons.every((w, i) => w.kind === 'shared' && w.key === 'Digit' + (i + 1)));
});

test('drift check over HTTP: a JSON report, nothing written', async () => {
  const r = await j('GET', '/api/drift');
  assert.equal(r.status, 200);
  assert.equal(typeof r.body.ok, 'boolean');
  assert.ok(Array.isArray(r.body.missing) && Array.isArray(r.body.seed.create));
});

test('the real server binds to 127.0.0.1 only', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-bind-'));
  fs.writeFileSync(path.join(dir, 'export.json'), JSON.stringify({ format: 'zombie-forest-codex', version: 1, entries: [{ slug: 'x', kind: 'idea', title: 'X' }] }));
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: '0', CODEX_DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const port = await new Promise((resolve, reject) => {
      let out = '';
      child.stdout.on('data', (c) => { out += c; const m = /localhost:(\d+)/.exec(out); if (m) resolve(Number(m[1])); });
      child.on('exit', (c) => reject(new Error(`server exited ${c}: ${out}`)));
      setTimeout(() => reject(new Error('timeout: ' + out)), 8000);
    });
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/stats`).then((r) => r.json())).total, 1, 'rebuilt the empty db from export.json');
    const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
    if (lan) {
      const refused = await new Promise((resolve) => {
        const s = net.connect({ host: lan.address, port, timeout: 1500 }, () => { s.destroy(); resolve(false); });
        s.on('error', () => resolve(true)); s.on('timeout', () => { s.destroy(); resolve(true); });
      });
      assert.ok(refused, `reachable on ${lan.address}`);
    }
  } finally { child.kill(); }
});
