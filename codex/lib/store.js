// The Codex data layer: one SQLite file (node:sqlite, Node 24 built-in) plus a human-diffable JSON export
// that is rewritten after every change. Everything that reads or writes codex data goes through openStore().
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { KINDS, STATUS_IDS, RELATION_IDS, slugify } from '../shared/kinds.js';

// node:sqlite still prints an ExperimentalWarning on Node 24; hide just that one line.
const origEmit = process.emitWarning;
process.emitWarning = function (w, ...rest) {
  const msg = typeof w === 'string' ? w : w?.message;
  if (/SQLite is an experimental feature/.test(msg || '')) return;
  return origEmit.call(process, w, ...rest);
};
let DatabaseSync;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch {
  throw new Error('The Codex needs node:sqlite (Node 22.5+, Node 24 recommended). This Node is ' + process.version);
}

export class CodexError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

const SCHEMA_VERSION = 1;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'idea',
  priority INTEGER NOT NULL DEFAULT 0,
  tags TEXT NOT NULL DEFAULT '[]',
  fields TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT '',
  reaction TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  sort REAL NOT NULL DEFAULT 0,
  seed_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS entries_kind ON entries(kind);
CREATE INDEX IF NOT EXISTS entries_status ON entries(status);
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY,
  from_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  relation TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(from_id, to_id, relation)
);
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'other',
  title TEXT NOT NULL DEFAULT '',
  licence TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  commercial_ok INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS entry_assets (
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (entry_id, asset_id)
);
CREATE TABLE IF NOT EXISTS map_nodes (
  map TEXT NOT NULL,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  x REAL NOT NULL, y REAL NOT NULL,
  PRIMARY KEY (map, entry_id)
);
CREATE TABLE IF NOT EXISTS changes (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  slug TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS seed_tombstones (slug TEXT PRIMARY KEY, at TEXT NOT NULL);
`;

const ENTRY_TEXT = ['title', 'summary', 'body', 'source', 'reaction', 'image'];
const now = () => new Date().toISOString();
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

/** Canonical JSON (sorted keys) so hashes and the export are stable. */
export function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  return v;
}
export function contentHash(e) {
  const c = canon({
    kind: e.kind, title: e.title, summary: e.summary || '', body: e.body || '', status: e.status, priority: e.priority || 0,
    tags: e.tags || [], fields: e.fields || {}, source: e.source || '', reaction: e.reaction || '',
  });
  return crypto.createHash('sha1').update(JSON.stringify(c)).digest('hex').slice(0, 16);
}

function cleanTags(tags) {
  if (typeof tags === 'string') tags = tags.split(',');
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.map((t) => slugify(t)).filter(Boolean))].slice(0, 40);
}
function cleanFields(kind, fields) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return {};
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if (!/^[a-z0-9_]{1,40}$/.test(k)) continue;
    if (v === '' || v === null || v === undefined) continue;
    if (Array.isArray(v) && !v.length) continue;
    if (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length) continue;
    out[k] = v;
  }
  return out;
}

export function openStore({ dir, file, exportFile, autoExport = true } = {}) {
  dir = dir ? path.resolve(dir) : null;
  file = file || path.join(dir, 'codex.db');
  exportFile = exportFile === undefined ? path.join(path.dirname(file), 'export.json') : exportFile;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA);
  db.prepare('INSERT OR IGNORE INTO meta(key, value) VALUES (?, ?)').run('schema_version', String(SCHEMA_VERSION));

  let batchDepth = 0; let dirty = false;
  const q = (sql) => db.prepare(sql);
  function tx(fn) {
    if (batchDepth > 0) { batchDepth++; try { return fn(); } finally { batchDepth--; } }
    batchDepth = 1; db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); batchDepth = 0; flush(); return r; }
    catch (e) { batchDepth = 0; try { db.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; }
  }
  function touched() { dirty = true; if (batchDepth === 0) flush(); }
  function flush() { if (dirty && autoExport && exportFile) { dirty = false; writeExport(); } }
  function log(action, slug, summary) {
    q('INSERT INTO changes(at, action, slug, summary) VALUES (?, ?, ?, ?)').run(now(), action, slug || '', String(summary || '').slice(0, 500));
  }

  function rowToEntry(r) {
    if (!r) return null;
    return {
      id: r.id, slug: r.slug, kind: r.kind, title: r.title, summary: r.summary, body: r.body, status: r.status,
      priority: r.priority, tags: parse(r.tags, []), fields: parse(r.fields, {}), source: r.source, reaction: r.reaction,
      image: r.image, sort: r.sort, seeded: !!r.seed_hash, created_at: r.created_at, updated_at: r.updated_at,
    };
  }
  function idOf(slugOrId) {
    const r = typeof slugOrId === 'number' ? q('SELECT id FROM entries WHERE id = ?').get(slugOrId) : q('SELECT id FROM entries WHERE slug = ?').get(String(slugOrId));
    if (!r) throw new CodexError(404, `No entry "${slugOrId}"`);
    return r.id;
  }
  function uniqueSlug(base, exceptId = null) {
    let s = slugify(base) || 'entry';
    const taken = (x) => { const r = q('SELECT id FROM entries WHERE slug = ?').get(x); return r && r.id !== exceptId; };
    if (!taken(s)) return s;
    for (let i = 2; ; i++) { const c = `${s.slice(0, 74)}-${i}`; if (!taken(c)) return c; }
  }

  function validate(e, partial = false) {
    if (!partial || e.kind !== undefined) if (!KINDS[e.kind]) throw new CodexError(400, `Unknown kind "${e.kind}"`);
    if (!partial || e.title !== undefined) if (!String(e.title || '').trim()) throw new CodexError(400, 'A title is required');
    if (e.status !== undefined && !STATUS_IDS.includes(e.status)) throw new CodexError(400, `Unknown status "${e.status}"`);
    if (e.priority !== undefined && ![0, 1, 2, 3].includes(Number(e.priority))) throw new CodexError(400, 'priority must be 0-3');
  }

  // ---------- entries ----------
  function listEntries({ kind, status, tag, q: text, limit = 5000 } = {}) {
    const where = []; const args = [];
    if (kind) { const ks = String(kind).split(','); where.push(`kind IN (${ks.map(() => '?').join(',')})`); args.push(...ks); }
    if (status) { const ss = String(status).split(','); where.push(`status IN (${ss.map(() => '?').join(',')})`); args.push(...ss); }
    if (tag) { where.push('EXISTS (SELECT 1 FROM json_each(entries.tags) WHERE value = ?)'); args.push(String(tag)); }
    if (text) {
      const like = `%${String(text).toLowerCase()}%`;
      where.push('(lower(title) LIKE ? OR lower(summary) LIKE ? OR lower(body) LIKE ? OR lower(tags) LIKE ? OR lower(fields) LIKE ? OR lower(reaction) LIKE ? OR slug LIKE ?)');
      args.push(like, like, like, like, like, like, like);
    }
    const sql = `SELECT * FROM entries ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY sort, priority DESC, title COLLATE NOCASE LIMIT ?`;
    return q(sql).all(...args, Math.min(Number(limit) || 5000, 5000)).map(rowToEntry);
  }

  function getEntry(slugOrId) {
    const id = idOf(slugOrId);
    const e = rowToEntry(q('SELECT * FROM entries WHERE id = ?').get(id));
    const brief = 'e.slug, e.kind, e.title, e.status';
    e.links = [
      ...q(`SELECT l.id, l.relation, l.note, 'out' AS dir, ${brief} FROM links l JOIN entries e ON e.id = l.to_id WHERE l.from_id = ? ORDER BY l.relation, e.title`).all(id),
      ...q(`SELECT l.id, l.relation, l.note, 'in' AS dir, ${brief} FROM links l JOIN entries e ON e.id = l.from_id WHERE l.to_id = ? ORDER BY l.relation, e.title`).all(id),
    ].map((r) => ({ ...r }));
    e.assets = q('SELECT a.*, ea.role FROM entry_assets ea JOIN assets a ON a.id = ea.asset_id WHERE ea.entry_id = ? ORDER BY a.path').all(id).map(assetRow);
    e.maps = q('SELECT map, x, y FROM map_nodes WHERE entry_id = ?').all(id).map((r) => ({ ...r }));
    return e;
  }
  function hasEntry(slug) { return !!q('SELECT 1 FROM entries WHERE slug = ?').get(String(slug)); }

  function createEntry(data, { seedHash = null, quiet = false } = {}) {
    const e = { status: 'idea', priority: 0, ...data };
    validate(e);
    return tx(() => {
      const slug = e.slug ? (hasEntry(slugify(e.slug)) ? uniqueSlug(e.slug) : slugify(e.slug)) : uniqueSlug(e.title);
      if (!slug) throw new CodexError(400, 'Bad slug');
      const t = now();
      const sort = e.sort ?? (q('SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM entries').get().s);
      q(`INSERT INTO entries(slug, kind, title, summary, body, status, priority, tags, fields, source, reaction, image, sort, seed_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        slug, e.kind, String(e.title).trim(), e.summary || '', e.body || '', e.status, Number(e.priority) || 0,
        JSON.stringify(cleanTags(e.tags)), JSON.stringify(canon(cleanFields(e.kind, e.fields))), e.source || '', e.reaction || '', e.image || '',
        sort, seedHash, e.created_at || t, e.updated_at || t);
      if (!quiet) log('create', slug, `${KINDS[e.kind].label}: ${e.title}`);
      touched();
      return getEntry(slug);
    });
  }

  function updateEntry(slugOrId, patch, { seedHash, quiet = false } = {}) {
    validate(patch, true);
    return tx(() => {
      const id = idOf(slugOrId);
      const cur = rowToEntry(q('SELECT * FROM entries WHERE id = ?').get(id));
      const next = { ...cur };
      for (const k of [...ENTRY_TEXT, 'kind', 'status']) if (patch[k] !== undefined) next[k] = String(patch[k]);
      if (patch.priority !== undefined) next.priority = Number(patch.priority) || 0;
      if (patch.sort !== undefined) next.sort = Number(patch.sort) || 0;
      if (patch.tags !== undefined) next.tags = cleanTags(patch.tags);
      if (patch.fields !== undefined) next.fields = cleanFields(next.kind, patch.fields);
      if (patch.title !== undefined) next.title = next.title.trim();
      let slug = cur.slug;
      if (patch.slug !== undefined && slugify(patch.slug) !== cur.slug) slug = uniqueSlug(patch.slug, id);
      const changed = ['kind', 'title', 'summary', 'body', 'status', 'priority', 'source', 'reaction', 'image', 'sort'].filter((k) => next[k] !== cur[k]);
      if (JSON.stringify(canon(next.tags)) !== JSON.stringify(canon(cur.tags))) changed.push('tags');
      if (JSON.stringify(canon(next.fields)) !== JSON.stringify(canon(cur.fields))) changed.push('fields');
      if (slug !== cur.slug) changed.push('slug');
      if (!changed.length && seedHash === undefined) return getEntry(id);
      const contentChanged = changed.some((k) => k !== 'sort' && k !== 'image');
      q(`UPDATE entries SET slug = ?, kind = ?, title = ?, summary = ?, body = ?, status = ?, priority = ?, tags = ?, fields = ?, source = ?,
         reaction = ?, image = ?, sort = ?, updated_at = ?${seedHash !== undefined ? ', seed_hash = ?' : ''} WHERE id = ?`).run(
        slug, next.kind, next.title, next.summary, next.body, next.status, next.priority, JSON.stringify(next.tags),
        JSON.stringify(canon(next.fields)), next.source, next.reaction, next.image, next.sort,
        contentChanged ? now() : cur.updated_at, ...(seedHash !== undefined ? [seedHash] : []), id);
      if (!quiet && changed.length) {
        const what = changed.filter((k) => k !== 'sort');
        const statusNote = changed.includes('status') ? ` (status ${cur.status} → ${next.status})` : '';
        if (what.length) log('update', slug, `${next.title}: ${what.join(', ')}${statusNote}`);
      }
      touched();
      return getEntry(id);
    });
  }

  function deleteEntry(slugOrId) {
    return tx(() => {
      const id = idOf(slugOrId);
      const r = q('SELECT slug, title, seed_hash FROM entries WHERE id = ?').get(id);
      q('DELETE FROM entries WHERE id = ?').run(id);
      if (r.seed_hash) q('INSERT OR REPLACE INTO seed_tombstones(slug, at) VALUES (?, ?)').run(r.slug, now());
      log('delete', r.slug, r.title);
      touched();
      return { ok: true };
    });
  }

  // ---------- links ----------
  function addLink(from, to, relation = 'related', note = '', { quiet = false } = {}) {
    if (!RELATION_IDS.includes(relation)) throw new CodexError(400, `Unknown relation "${relation}"`);
    return tx(() => {
      const a = idOf(from); const b = idOf(to);
      if (a === b) throw new CodexError(400, 'An entry cannot link to itself');
      const ex = q('SELECT id FROM links WHERE from_id = ? AND to_id = ? AND relation = ?').get(a, b, relation);
      if (ex) return { id: ex.id, existed: true };
      const r = q('INSERT INTO links(from_id, to_id, relation, note, created_at) VALUES (?, ?, ?, ?, ?)').run(a, b, relation, String(note || ''), now());
      if (!quiet) log('link', String(from), `${from} ${relation} ${to}`);
      touched();
      return { id: Number(r.lastInsertRowid) };
    });
  }
  function removeLink(linkId) {
    return tx(() => {
      const r = q(`SELECT l.relation, a.slug AS f, b.slug AS t FROM links l JOIN entries a ON a.id = l.from_id JOIN entries b ON b.id = l.to_id WHERE l.id = ?`).get(Number(linkId));
      if (!r) throw new CodexError(404, 'No such link');
      q('DELETE FROM links WHERE id = ?').run(Number(linkId));
      log('unlink', r.f, `${r.f} ${r.relation} ${r.t}`);
      touched();
      return { ok: true };
    });
  }

  // ---------- assets ----------
  function assetRow(r) {
    return r && { id: r.id, path: r.path, type: r.type, title: r.title, licence: r.licence, author: r.author, source_url: r.source_url,
      commercial_ok: r.commercial_ok === null || r.commercial_ok === undefined ? null : !!r.commercial_ok, notes: r.notes, role: r.role,
      created_at: r.created_at, updated_at: r.updated_at };
  }
  const boolOrNull = (v) => (v === null || v === undefined || v === '' ? null : (v === true || v === 1 || v === 'true' || v === 'yes') ? 1 : 0);
  function listAssets() {
    const rows = q('SELECT * FROM assets ORDER BY type, path').all().map(assetRow);
    const used = q('SELECT ea.asset_id, e.slug, e.title, e.kind FROM entry_assets ea JOIN entries e ON e.id = ea.entry_id').all();
    for (const a of rows) a.entries = used.filter((u) => u.asset_id === a.id).map((u) => ({ slug: u.slug, title: u.title, kind: u.kind }));
    return rows;
  }
  function upsertAsset(a, { quiet = false } = {}) {
    if (!a || !String(a.path || '').trim()) throw new CodexError(400, 'An asset needs a path');
    return tx(() => {
      const t = now(); const p = String(a.path).trim();
      const ex = q('SELECT * FROM assets WHERE path = ?').get(p);
      const v = {
        type: a.type ?? ex?.type ?? 'other', title: a.title ?? ex?.title ?? '', licence: a.licence ?? ex?.licence ?? '',
        author: a.author ?? ex?.author ?? '', source_url: a.source_url ?? ex?.source_url ?? '',
        commercial_ok: a.commercial_ok !== undefined ? boolOrNull(a.commercial_ok) : (ex ? ex.commercial_ok : null), notes: a.notes ?? ex?.notes ?? '',
      };
      if (ex) {
        q('UPDATE assets SET type = ?, title = ?, licence = ?, author = ?, source_url = ?, commercial_ok = ?, notes = ?, updated_at = ? WHERE id = ?')
          .run(v.type, v.title, v.licence, v.author, v.source_url, v.commercial_ok, v.notes, t, ex.id);
        if (!quiet) log('asset', '', `updated ${p}`);
      } else {
        q('INSERT INTO assets(path, type, title, licence, author, source_url, commercial_ok, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(p, v.type, v.title, v.licence, v.author, v.source_url, v.commercial_ok, v.notes, a.created_at || t, a.updated_at || t);
        if (!quiet) log('asset', '', `added ${p}`);
      }
      touched();
      return assetRow(q('SELECT * FROM assets WHERE path = ?').get(p));
    });
  }
  function updateAsset(id, patch) {
    const r = q('SELECT path FROM assets WHERE id = ?').get(Number(id));
    if (!r) throw new CodexError(404, 'No such asset');
    if (patch.path && patch.path !== r.path) {
      return tx(() => { q('UPDATE assets SET path = ? WHERE id = ?').run(String(patch.path), Number(id)); return upsertAsset({ ...patch, path: patch.path }); });
    }
    return upsertAsset({ ...patch, path: r.path });
  }
  function deleteAsset(id) {
    return tx(() => {
      const r = q('SELECT path FROM assets WHERE id = ?').get(Number(id));
      if (!r) throw new CodexError(404, 'No such asset');
      q('DELETE FROM assets WHERE id = ?').run(Number(id));
      log('asset', '', `removed ${r.path}`); touched();
      return { ok: true };
    });
  }
  function attachAsset(entry, assetIdOrPath, role = '', { quiet = false } = {}) {
    return tx(() => {
      const eid = idOf(entry);
      const a = typeof assetIdOrPath === 'number' ? q('SELECT id, path FROM assets WHERE id = ?').get(assetIdOrPath) : q('SELECT id, path FROM assets WHERE path = ?').get(String(assetIdOrPath));
      if (!a) throw new CodexError(404, `No asset ${assetIdOrPath}`);
      const ex = q('SELECT role FROM entry_assets WHERE entry_id = ? AND asset_id = ?').get(eid, a.id);
      if (ex && ex.role === role) return { ok: true, existed: true };
      q('INSERT OR REPLACE INTO entry_assets(entry_id, asset_id, role) VALUES (?, ?, ?)').run(eid, a.id, String(role || ''));
      if (!quiet) log('asset', String(entry), `attached ${a.path}`);
      touched();
      return { ok: true };
    });
  }
  function detachAsset(entry, assetId) {
    return tx(() => {
      const eid = idOf(entry);
      q('DELETE FROM entry_assets WHERE entry_id = ? AND asset_id = ?').run(eid, Number(assetId));
      log('asset', String(entry), `detached asset ${assetId}`); touched();
      return { ok: true };
    });
  }

  // ---------- maps ----------
  function listMaps() { return q('SELECT map, COUNT(*) AS nodes FROM map_nodes GROUP BY map ORDER BY map').all().map((r) => ({ ...r })); }
  function getMap(map) {
    const nodes = q(`SELECT e.id, e.slug, e.kind, e.title, e.status, e.summary, e.fields, e.image, m.x, m.y FROM map_nodes m JOIN entries e ON e.id = m.entry_id WHERE m.map = ?`).all(map)
      .map((r) => ({ ...r, fields: parse(r.fields, {}) }));
    const onMap = new Set(nodes.map((n) => n.slug));
    const trails = q(`SELECT slug, title, status, fields FROM entries WHERE kind = 'trail'`).all()
      .map((r) => ({ slug: r.slug, title: r.title, status: r.status, ...(parse(r.fields, {})) }))
      .filter((t) => onMap.has(t.from) && onMap.has(t.to) && (!Array.isArray(t.maps) || !t.maps.length || t.maps.includes(map)))
      .map((t) => ({ type: 'trail', slug: t.slug, title: t.title, status: t.status, from: t.from, to: t.to, risk: t.risk || '' }));
    const links = q(`SELECT l.id, l.relation, l.note, a.slug AS f, b.slug AS t FROM links l JOIN entries a ON a.id = l.from_id JOIN entries b ON b.id = l.to_id
                     WHERE l.relation IN ('leads-to', 'located-at')`).all()
      .filter((l) => onMap.has(l.f) && onMap.has(l.t))
      .map((l) => ({ type: 'link', id: l.id, relation: l.relation, note: l.note, from: l.f, to: l.t }));
    return { map, nodes, edges: [...trails, ...links] };
  }
  function setNode(map, entry, x, y, { quiet = false, onlyIfMissing = false } = {}) {
    if (!/^[a-z0-9-]{1,40}$/.test(map)) throw new CodexError(400, 'Bad map name');
    if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) throw new CodexError(400, 'x and y must be numbers');
    return tx(() => {
      const id = idOf(entry);
      const ex = q('SELECT x, y FROM map_nodes WHERE map = ? AND entry_id = ?').get(map, id);
      if (ex && onlyIfMissing) return { ok: true, existed: true };
      q('INSERT OR REPLACE INTO map_nodes(map, entry_id, x, y) VALUES (?, ?, ?, ?)').run(map, id, Math.round(Number(x) * 10) / 10, Math.round(Number(y) * 10) / 10);
      if (!quiet && !ex) log('map', String(entry), `placed on map "${map}"`);
      touched();
      return { ok: true };
    });
  }
  function removeNode(map, entry) {
    return tx(() => {
      const id = idOf(entry);
      q('DELETE FROM map_nodes WHERE map = ? AND entry_id = ?').run(map, id);
      log('map', String(entry), `removed from map "${map}"`); touched();
      return { ok: true };
    });
  }

  // ---------- dashboard / log ----------
  function stats() {
    const byKind = Object.fromEntries(q('SELECT kind, COUNT(*) AS n FROM entries GROUP BY kind').all().map((r) => [r.kind, r.n]));
    const byStatus = Object.fromEntries(q('SELECT status, COUNT(*) AS n FROM entries GROUP BY status').all().map((r) => [r.status, r.n]));
    const byKindStatus = q('SELECT kind, status, COUNT(*) AS n FROM entries GROUP BY kind, status').all().map((r) => ({ ...r }));
    const pick = (sql, ...a) => q(sql).all(...a).map(rowToEntry);
    return {
      total: q('SELECT COUNT(*) AS n FROM entries').get().n,
      links: q('SELECT COUNT(*) AS n FROM links').get().n,
      assets: q('SELECT COUNT(*) AS n FROM assets').get().n,
      byKind, byStatus, byKindStatus,
      playable: pick(`SELECT * FROM entries WHERE status IN ('playable', 'done') AND kind NOT IN ('roadmap', 'decision', 'question', 'animation', 'sound') ORDER BY priority DESC, kind, title`),
      inProgress: pick(`SELECT * FROM entries WHERE status = 'in-progress' ORDER BY priority DESC, CASE kind WHEN 'animation' THEN 1 ELSE 0 END, kind, title`),
      recent: pick('SELECT * FROM entries ORDER BY updated_at DESC, id DESC LIMIT 12'),
      questions: pick(`SELECT * FROM entries WHERE kind = 'question' AND status NOT IN ('done', 'parked') ORDER BY priority DESC, sort`),
      changes: changes(15),
    };
  }
  function changes(limit = 100) { return q('SELECT * FROM changes ORDER BY id DESC LIMIT ?').all(Math.min(Number(limit) || 100, 2000)).map((r) => ({ ...r })); }
  function tags() { return q('SELECT value AS tag, COUNT(*) AS n FROM entries, json_each(entries.tags) GROUP BY value ORDER BY n DESC, value').all().map((r) => ({ ...r })); }

  // ---------- export / import ----------
  function exportAll() {
    const entries = q('SELECT * FROM entries ORDER BY slug').all().map((r) => {
      const e = rowToEntry(r);
      return canonEntry({ ...e, seed_hash: r.seed_hash || undefined });
    });
    const slugById = new Map(q('SELECT id, slug FROM entries').all().map((r) => [r.id, r.slug]));
    const links = q('SELECT * FROM links').all()
      .map((l) => ({ from: slugById.get(l.from_id), relation: l.relation, to: slugById.get(l.to_id), note: l.note || undefined, created_at: l.created_at }))
      .sort((a, b) => (a.from + a.relation + a.to).localeCompare(b.from + b.relation + b.to));
    const assets = q('SELECT * FROM assets ORDER BY path').all().map((r) => {
      const a = assetRow(r); delete a.id; delete a.role; return a;
    });
    const pathById = new Map(q('SELECT id, path FROM assets').all().map((r) => [r.id, r.path]));
    const entryAssets = q('SELECT * FROM entry_assets').all()
      .map((r) => ({ entry: slugById.get(r.entry_id), asset: pathById.get(r.asset_id), role: r.role || undefined }))
      .sort((a, b) => (a.entry + a.asset).localeCompare(b.entry + b.asset));
    const mapNodes = q('SELECT * FROM map_nodes').all()
      .map((r) => ({ map: r.map, entry: slugById.get(r.entry_id), x: r.x, y: r.y }))
      .sort((a, b) => (a.map + a.entry).localeCompare(b.map + b.entry));
    const tomb = q('SELECT slug FROM seed_tombstones ORDER BY slug').all().map((r) => r.slug);
    const log = q('SELECT at, action, slug, summary FROM changes ORDER BY id').all().map((r) => ({ ...r }));
    return { format: 'zombie-forest-codex', version: SCHEMA_VERSION, entries, links, assets, entry_assets: entryAssets, map_nodes: mapNodes, seed_tombstones: tomb, changes: log };
  }
  function canonEntry(e) {
    // fixed key order for readable diffs
    const o = {};
    for (const k of ['slug', 'kind', 'title', 'status', 'priority', 'tags', 'summary', 'reaction', 'source', 'fields', 'body', 'image', 'sort', 'seed_hash', 'created_at', 'updated_at']) {
      const v = k === 'fields' ? canon(e[k] || {}) : e[k];
      if (v === undefined || v === '' || (k === 'priority' && !v)) continue;
      o[k] = v;
    }
    return o;
  }
  function writeExport(target = exportFile) {
    if (!target) return;
    const data = JSON.stringify(exportAll(), null, 2) + '\n';
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, data); fs.renameSync(tmp, target);
  }
  /** Replace everything with the contents of an export (object or file path). */
  function importAll(src) {
    const data = typeof src === 'string' ? JSON.parse(fs.readFileSync(src, 'utf8')) : src;
    if (!data || data.format !== 'zombie-forest-codex' || !Array.isArray(data.entries)) throw new CodexError(400, 'Not a Zombie Forest Codex export');
    return tx(() => {
      db.exec('DELETE FROM entry_assets; DELETE FROM map_nodes; DELETE FROM links; DELETE FROM assets; DELETE FROM entries; DELETE FROM changes; DELETE FROM seed_tombstones;');
      const ins = q(`INSERT INTO entries(slug, kind, title, summary, body, status, priority, tags, fields, source, reaction, image, sort, seed_hash, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const t = now();
      for (const e of data.entries) {
        validate({ status: 'idea', ...e });
        ins.run(e.slug, e.kind, e.title, e.summary || '', e.body || '', e.status || 'idea', e.priority || 0, JSON.stringify(cleanTags(e.tags)),
          JSON.stringify(canon(e.fields || {})), e.source || '', e.reaction || '', e.image || '', e.sort || 0, e.seed_hash || null, e.created_at || t, e.updated_at || t);
      }
      const id = (slug) => q('SELECT id FROM entries WHERE slug = ?').get(slug)?.id;
      for (const l of data.links || []) {
        const a = id(l.from); const b = id(l.to);
        if (a && b) q('INSERT OR IGNORE INTO links(from_id, to_id, relation, note, created_at) VALUES (?, ?, ?, ?, ?)').run(a, b, l.relation, l.note || '', l.created_at || t);
      }
      for (const a of data.assets || []) {
        q('INSERT INTO assets(path, type, title, licence, author, source_url, commercial_ok, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(a.path, a.type || 'other', a.title || '', a.licence || '', a.author || '', a.source_url || '', boolOrNull(a.commercial_ok), a.notes || '', a.created_at || t, a.updated_at || t);
      }
      const aid = (p) => q('SELECT id FROM assets WHERE path = ?').get(p)?.id;
      for (const r of data.entry_assets || []) { const e = id(r.entry); const a = aid(r.asset); if (e && a) q('INSERT OR REPLACE INTO entry_assets(entry_id, asset_id, role) VALUES (?, ?, ?)').run(e, a, r.role || ''); }
      for (const m of data.map_nodes || []) { const e = id(m.entry); if (e) q('INSERT OR REPLACE INTO map_nodes(map, entry_id, x, y) VALUES (?, ?, ?, ?)').run(m.map, e, m.x, m.y); }
      for (const s of data.seed_tombstones || []) q('INSERT OR REPLACE INTO seed_tombstones(slug, at) VALUES (?, ?)').run(s, t);
      for (const c of data.changes || []) q('INSERT INTO changes(at, action, slug, summary) VALUES (?, ?, ?, ?)').run(c.at || t, c.action || 'note', c.slug || '', c.summary || '');
      log('import', '', `imported ${data.entries.length} entries`);
      touched();
      return { entries: data.entries.length, links: (data.links || []).length, assets: (data.assets || []).length };
    });
  }

  // ---------- seeding support ----------
  /**
   * Insert or refresh a seeded entry. Rules (so re-running the seed is safe):
   *  - new slug            -> insert
   *  - deleted by the owner (tombstone) -> skip
   *  - unchanged since the last seed (content hash == stored seed hash) -> refresh to the new seed content
   *  - edited in the Codex -> leave it alone
   */
  function seedEntry(raw, info = {}) {
    validate({ status: 'idea', ...raw });
    const e = { status: 'idea', priority: 0, ...raw, title: String(raw.title).trim(), tags: cleanTags(raw.tags), fields: canon(cleanFields(raw.kind, raw.fields)) };
    const hash = contentHash(e);
    if (q('SELECT 1 FROM seed_tombstones WHERE slug = ?').get(e.slug)) return 'tombstoned';
    const row = q('SELECT * FROM entries WHERE slug = ?').get(e.slug);
    if (!row) { createEntry(e, { seedHash: hash, quiet: true }); return 'created'; }
    const cur = rowToEntry(row);
    if (!row.seed_hash || contentHash(cur) !== row.seed_hash) {
      // edited (or made) in the Codex: never overwrite. `stale` = the seed has moved on since (worth a human look).
      info.stale = row.seed_hash !== hash;
      return 'kept-edit';
    }
    if (row.seed_hash === hash) return 'same';
    {
      updateEntry(e.slug, { kind: e.kind, title: e.title, summary: e.summary || '', body: e.body || '', status: e.status || 'idea', priority: e.priority || 0,
        tags: e.tags || [], fields: e.fields || {}, source: e.source || '', reaction: e.reaction || '' }, { seedHash: hash, quiet: true });
      return 'refreshed';
    }
  }

  // ---------- seed revisions ----------
  // A revision is a one-off seed change to links / map positions between entries that already exist (the seed
  // itself only adds those together with a newly created entry). It is recorded in the change log, which is part
  // of export.json, so after an import it is still known as applied and never re-adds a link you removed.
  const REV = /^revision ([a-z0-9._-]+):/;
  function revisionsApplied() {
    return new Set(q("SELECT summary FROM changes WHERE action = 'revision'").all().map((r) => REV.exec(r.summary)?.[1]).filter(Boolean));
  }
  function markRevision(id, note = '') { log('revision', '', `revision ${id}: ${note}`); touched(); }

  function close() { flush(); db.close(); }

  return {
    db, file, exportFile, tx, log,
    listEntries, getEntry, hasEntry, createEntry, updateEntry, deleteEntry,
    addLink, removeLink,
    listAssets, upsertAsset, updateAsset, deleteAsset, attachAsset, detachAsset,
    listMaps, getMap, setNode, removeNode,
    stats, changes, tags,
    exportAll, writeExport, importAll, seedEntry, revisionsApplied, markRevision, close,
    isEmpty: () => q('SELECT COUNT(*) AS n FROM entries').get().n === 0,
  };
}
