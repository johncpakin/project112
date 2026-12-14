// Drift check: does the Codex still match the game? Writes nothing.
//
//   1. Seed dry run — the database is copied into an in-memory store (via its own export, so seed hashes,
//      tombstones and the revision log come along) and the seed runs there. Whatever it would create or refresh
//      means the game files moved on since the last `node codex/seed.js`; entries edited in the Codex whose seed
//      content has changed since are listed for a human look (the seed never overwrites them).
//   2. Coverage — things in the game with no Codex entry at all: animation-manifest characters, prepared special
//      models (public/models/characters/characters.json), Creature Lab creatures, weapon defs, camps and trails in
//      WORLD_LAYOUT (src/world/network.js).
//   3. Export — codex/data/export.json matches the database (the file is what gets committed).
//   Notes (do not fail the check): entries you edited while the seed moved on, and seeded entries whose source
//   file is gone (e.g. a renamed Creature Lab creature) — both need a human decision, not a re-seed.
//
// Used by `node codex/seed.js --check` (exit code 1 on drift) and GET /api/drift (Overview page).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.js';
import * as G from './game.js';
import { pendingRevisions } from '../seed/revisions.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export async function driftReport(store, { repo = REPO, exportFile = store.exportFile, runSeed = null } = {}) {
  const P = G.gamePaths(repo);
  const t0 = Date.now();
  const snapshot = store.exportAll();

  // 1. seed dry run on an in-memory copy
  // (seed.js passes its own runSeed: importing seed.js from inside its own top-level await would deadlock)
  runSeed ||= (await import('../seed.js')).runSeed;
  const mem = openStore({ file: ':memory:', exportFile: null, autoExport: false });
  let seed;
  try {
    mem.importAll(snapshot);
    const warnings = [];
    const r = await runSeed(mem, { log: (m) => warnings.push(m) });
    const produced = new Set(r.seedSlugs);
    // seeded once, but the seed no longer produces them (e.g. a Creature Lab file that was renamed or deleted).
    // Not a failure: deleting is the owner's call, so they are listed as a note.
    const gone = snapshot.entries.filter((e) => e.seed_hash && !produced.has(e.slug)).map((e) => e.slug);
    seed = { create: r.createdSlugs, refresh: r.refreshedSlugs, keptStale: r.keptStale, gone, revisions: pendingRevisions(store), revisionLinks: r.revisions.links, revisionMoves: r.revisions.moved, warnings };
  } finally { mem.close(); }

  // 2. coverage: game things with no entry
  const entries = snapshot.entries;
  const byKind = (k) => entries.filter((e) => e.kind === k);
  const has = (k, pred) => byKind(k).some(pred);
  const missing = [];
  const anims = G.readAnims(P);
  for (const [key, c] of Object.entries(anims?.characters || {})) {
    if (!has('character', (e) => e.fields?.model === c.file)) missing.push({ area: 'character', id: key, file: `public/${c.file}`, hint: 'in public/models/zombie.anims.json' });
  }
  for (const c of G.readCharacterIndex(P)) {
    if (anims?.characters && Object.values(anims.characters).some((a) => a.file === c.file)) continue;   // skins: reported above
    if (!has('character', (e) => e.fields?.model === c.file)) missing.push({ area: 'character', id: c.id, file: `public/${c.file}`, hint: `${c.role} in public/models/characters/characters.json` });
  }
  const profiles = new Set(G.readCreatures(P).map(c => c.id));
  const manifest = G.readManifest(P).creatures ?? {};
  for (const id of new Set([...profiles, ...Object.keys(manifest)])) {
    if (!has('voice', e => e.fields?.creature_id === id)) {
      missing.push({ area: 'voice', id, file: profiles.has(id) ? `studio/creatures/${id}.json` : 'public/audio/zombies/manifest.json', hint: 'Creature Lab voice or export' });
    }
  }
  const we = await G.readWeapons(P);
  for (const w of we.weapons || []) {
    if (!has('weapon', (e) => e.fields?.weapon_id === w.id)) missing.push({ area: 'weapon', id: w.id, file: `src/weapons/defs/${w.file}`, hint: 'weapon def' });
  }
  const layout = G.readWorldLayout(P);
  for (const c of layout.camps || []) {
    if (!has('camp', (e) => e.fields?.world_id === c.id)) missing.push({ area: 'camp', id: c.id, file: 'src/world/routes.js', hint: c.name });
  }
  for (const t of layout.trails || []) {
    if (!has('trail', (e) => e.fields?.game_id === t.id)) missing.push({ area: 'trail', id: t.id, file: 'src/world/routes.js', hint: `${t.from} → ${t.to}` });
  }

  // 3. export.json in step with the database
  let exportState = { checked: false };
  if (exportFile && fs.existsSync(exportFile)) {
    let onDisk = null;
    try { onDisk = JSON.parse(fs.readFileSync(exportFile, 'utf8')); } catch { /* unreadable */ }
    const same = onDisk && JSON.stringify(onDisk) === JSON.stringify(snapshot);
    exportState = { checked: true, inSync: !!same, file: path.relative(repo, exportFile) };
  }

  const warnings = [...seed.warnings, ...(layout.error ? [layout.error] : []), ...(we.error ? [we.error] : [])];
  const ok = !seed.create.length && !seed.refresh.length && !seed.revisions.length && !missing.length && exportState.inSync !== false;
  return {
    ok, checkedAt: new Date().toISOString(), ms: Date.now() - t0,
    seed: { create: seed.create, refresh: seed.refresh, keptStale: seed.keptStale, gone: seed.gone, revisions: seed.revisions },
    missing, export: exportState, warnings,
    fix: ok ? null : 'node codex/seed.js   (safe: keeps your edits, deletions, links and map positions)',
  };
}

export function formatDrift(r) {
  const L = [];
  const list = (a, n = 12) => (a.length > n ? `${a.slice(0, n).join(', ')} … (+${a.length - n})` : a.join(', '));
  L.push(r.ok ? 'Codex vs game: in step.' : 'Codex vs game: DRIFT.');
  if (r.seed.create.length) L.push(`  seed would create ${r.seed.create.length}: ${list(r.seed.create)}`);
  if (r.seed.refresh.length) L.push(`  seed would refresh ${r.seed.refresh.length} (game files changed): ${list(r.seed.refresh)}`);
  if (r.seed.revisions.length) L.push(`  revisions not applied yet: ${r.seed.revisions.join(', ')}`);
  for (const m of r.missing) L.push(`  no entry for ${m.area} "${m.id}" (${m.file}; ${m.hint})`);
  if (r.export.checked && !r.export.inSync) L.push(`  ${r.export.file} does not match the database (open and save anything in the Codex, or run the seed, to rewrite it)`);
  if (r.seed.gone.length) L.push(`  note — seeded entries whose source is gone from the game / Creature Lab files (kept; delete them in the Codex if they are obsolete): ${list(r.seed.gone)}`);
  if (r.seed.keptStale.length) L.push(`  note — edited in the Codex while the seed moved on (kept as you wrote them; review by hand): ${list(r.seed.keptStale)}`);
  for (const w of r.warnings) L.push(`  warning: ${w}`);
  if (r.fix) L.push(`  fix: ${r.fix}`);
  L.push(`  (${r.ms} ms)`);
  return L.join('\n');
}
