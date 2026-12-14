// Live, read-only views of the game's own files (enemy/weapon/game configs, animation manifest, tuning,
// Creature Lab creatures + exports). Nothing here writes outside codex/.
import fs from 'node:fs';
import { routes, links } from '../../src/world/routes.js';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

export function gamePaths(repo) {
  return {
    repo,
    pub: path.join(repo, 'public'),
    enemies: path.join(repo, 'src', 'enemies', 'config.js'),
    game: path.join(repo, 'src', 'game', 'config.js'),
    worldSettings: path.join(repo, 'src', 'world', 'settings.js'),
    weaponDefs: path.join(repo, 'src', 'weapons', 'defs'),
    anims: path.join(repo, 'public', 'models', 'zombie.anims.json'),
    charIndex: path.join(repo, 'public', 'models', 'characters', 'characters.json'),
    network: path.join(repo, 'src', 'world', 'network.js'),
    mounted: path.join(repo, 'src', 'weapons', 'mounted.js'),
    tuning: path.join(repo, 'tuning.json'),
    manifest: path.join(repo, 'public', 'audio', 'zombies', 'manifest.json'),
    zombieAudio: path.join(repo, 'public', 'audio', 'zombies'),
    audioSrc: path.join(repo, 'src', 'audio'),
    studio: path.join(repo, 'studio'),
    creatures: path.join(repo, 'studio', 'creatures'),
    presetsJs: path.join(repo, 'studio', 'public', 'dsp', 'presets.js'),
    presetImg: path.join(repo, 'studio', 'public', 'img', 'presets'),
  };
}

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

/** import() a game module, re-importing when the file changes (cache-bust on mtime). */
async function importFresh(file) {
  const st = fs.statSync(file);
  return import(pathToFileURL(file).href + '?v=' + Math.floor(st.mtimeMs));
}
// functions in configs (e.g. waves.mix) cannot be JSON'd: keep a short source preview instead
function plain(v, depth = 0) {
  if (typeof v === 'function') return `ƒ ${String(v).split('\n')[0].slice(0, 80)}`;
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1));
  if (v && typeof v === 'object') return depth > 8 ? '…' : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x, depth + 1)]));
  return v;
}

export async function readEnemies(P) {
  try { const m = await importFresh(P.enemies); return { types: plain(m.TYPES), characters: plain(m.CHARACTERS), settings: plain(m.SETTINGS) }; }
  catch (e) { return { error: `Could not read src/enemies/config.js: ${e.message}` }; }
}
export async function readGame(P) {
  try { const m = await importFresh(P.game); return { game: plain(m.GAME) }; }
  catch (e) { return { error: `Could not read src/game/config.js: ${e.message}` }; }
}
export async function readWeapons(P) {
  try {
    const m = await importFresh(path.join(P.weaponDefs, 'index.js'));
    // index.js imports the defs; bust their cache too by importing each file fresh
    const defs = [];
    for (const f of fs.readdirSync(P.weaponDefs).filter((x) => x.endsWith('.js') && x !== 'index.js').sort()) {
      try { const d = (await importFresh(path.join(P.weaponDefs, f))).default; if (d?.id) defs.push({ ...plain(d), file: f }); } catch { /* skip broken def */ }
    }
    // Rebuild the shared models from fresh source families, even when the
    // running Codex process has already imported the campaign entry point.
    const catalog = await importFresh(path.join(P.weaponDefs, 'blackwood.js'));
    const weapons = m.campaignLoadout(null, catalog.createCatalog(defs))
      .map(d => ({ ...plain(d), file: 'blackwood.js' }));
    return { weapons, order: weapons.map(d => d.id), legacy: defs };
  } catch (e) { return { error: `Could not read src/weapons/defs: ${e.message}` }; }
}
export async function readLook(P) {
  try { const m = await importFresh(P.worldSettings); return { look: plain(m.LOOK), tuning: readJson(P.tuning) }; }
  catch (e) { return { error: e.message, tuning: readJson(P.tuning) }; }
}
export function readAnims(P) { return readJson(P.anims, { error: 'public/models/zombie.anims.json not found' }); }
/** public/models/characters/characters.json (Lane D's index: skins + special models). [] when missing. */
export function readCharacterIndex(P) { const d = readJson(P.charIndex, []); return Array.isArray(d) ? d : []; }

// The playable map is generated from the same data as the in-game paths.
export function readWorldLayout() {
  return {
    camps: routes.map(({ id, name }) => ({ id, name, kind: id })),
    trails: [...routes.map(r => ({ from: 'spawn', to: r.id })), ...links].map(({ from, to }) =>
      ({ id: from + '-' + to, from, to, bidirectional: true })),
  };
}

/** Top-level numeric settings of MOUNTED_GUN in src/weapons/mounted.js, read as text (the module imports three.js). */
export function readMountedGun(P) {
  let src;
  try { src = fs.readFileSync(P.mounted, 'utf8'); } catch { return null; }
  const start = src.indexOf('export const MOUNTED_GUN');
  if (start < 0) return null;
  const block = src.slice(start, src.indexOf('\n};', start));
  const out = {};
  for (const m of block.matchAll(/^ {2}([a-zA-Z]+):\s*(-?[0-9.]+),/gm)) out[m[1]] = Number(m[2]);
  return out;
}

export function listGameFiles(P, sub, exts) {
  const root = path.join(P.pub, sub);
  const out = [];
  const walk = (d) => {
    let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.') || e.name === '_preview') continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (exts.test(e.name)) { const st = fs.statSync(f); out.push({ path: path.relative(P.pub, f).split(path.sep).join('/'), size: st.size, mtime: st.mtimeMs }); }
    }
  };
  walk(root);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

// ---------- Creature Lab ----------
export function readPresets(P) {
  let src = '';
  try { src = fs.readFileSync(P.presetsJs, 'utf8'); } catch { return []; }
  const out = [];
  const re = /creature\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*'((?:[^'\\]|\\.)*)'/g;
  let m;
  while ((m = re.exec(src))) out.push({ id: m[1], name: m[2], gameType: m[3], color: m[4], blurb: m[5].replace(/\\'/g, "'") });
  const imgs = new Set(presetImages(P));
  for (const p of out) p.image = imgs.has(`${p.id}.jpg`) ? `/lab/presets/${p.id}.jpg` : null;
  return out;
}
export function presetImages(P) {
  try { return fs.readdirSync(P.presetImg).filter((f) => /^[a-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(f)).sort(); } catch { return []; }
}
export function readCreatures(P) {
  let files = [];
  try { files = fs.readdirSync(P.creatures).filter((f) => /^[a-z0-9_-]+\.json$/.test(f)).sort(); } catch { return []; }
  return files.map((f) => {
    const d = readJson(path.join(P.creatures, f));
    if (!d) return { id: f.replace(/\.json$/, ''), error: 'unreadable' };
    return {
      id: d.id || f.replace(/\.json$/, ''), name: d.name || d.id, gameType: d.gameType || '', color: d.color || '', notes: d.notes || '',
      macros: d.macros || {}, layers: (d.layers || []).map((l) => ({ name: l.name, fx: (l.chain || []).map((s) => s.type), mute: !!l.mute })),
      takes: (d.takes || []).length, master: { chain: (d.master?.chain || []).map((s) => s.type), normalize: d.master?.normalize },
    };
  });
}
export function readManifest(P) { return readJson(P.manifest, { version: 1, creatures: {} }); }
export function readExportsOnDisk(P) {
  const out = {};
  let dirs = [];
  try { dirs = fs.readdirSync(P.zombieAudio, { withFileTypes: true }).filter((d) => d.isDirectory() && /^[a-z0-9_-]+$/.test(d.name)).map((d) => d.name); } catch { return out; }
  for (const id of dirs) {
    try {
      out[id] = fs.readdirSync(path.join(P.zombieAudio, id)).filter((f) => /^[a-z0-9_-]+\.(wav|mp3|ogg)$/i.test(f)).sort()
        .map((f) => ({ file: f, category: f.replace(/\.[a-z0-9]+$/i, '').replace(/_\d+$/, ''), url: `/game/audio/zombies/${id}/${f}` }));
    } catch { /* skip */ }
  }
  return out;
}
/** Is the Creature Lab server up? (GET /api/info on 127.0.0.1:port, short timeout) */
export function pingStudio(port = 4748, timeout = 500) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/info', timeout }, (res) => {
      let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => {
        let info = null; try { info = JSON.parse(body); } catch { /* not the studio */ }
        resolve({ running: res.statusCode === 200 && !!info?.gameTypes, info });
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ running: false }); });
    req.on('error', () => resolve({ running: false }));
  });
}
/** src/audio/config.js (the game's voice system): categories, aliases, creature->zombie mapping. */
export async function readVoiceConfig(P) {
  const f = path.join(P.audioSrc, 'config.js');
  if (!fs.existsSync(f)) return null;
  try {
    const m = await importFresh(f);
    const S = m.VOICE_SETTINGS || {};
    return { categories: Object.keys(S.categories || {}), aliases: S.aliases || {}, mapping: S.mapping || {}, typeRate: S.typeRate || {}, placeholders: S.placeholders !== false };
  } catch (e) { return { error: e.message }; }
}
/** Look for the voices lane's in-game playback code (src/audio/) and pull any type mapping hints from it. */
export function readAudioSrc(P) {
  let files = [];
  try { files = fs.readdirSync(P.audioSrc).filter((f) => f.endsWith('.js')).sort(); } catch { return { exists: false, files: [] }; }
  const notes = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(P.audioSrc, f), 'utf8');
    const head = src.split('\n').filter((l) => /^\s*(\/\/|\*|\/\*\*)/.test(l)).slice(0, 14).map((l) => l.replace(/^\s*(\/\/+|\/\*\*|\*\/?)\s?/, '')).join('\n').trim();
    notes.push({ file: `src/audio/${f}`, lines: src.split('\n').length, header: head, mentionsGameType: /gameType/.test(src), mentionsManifest: /manifest\.json/.test(src) });
  }
  return { exists: true, files: notes };
}
