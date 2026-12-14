// Seed the Codex.  node codex/seed.js            add / refresh seeded entries (safe to re-run)
//                  node codex/seed.js --routes-only  migrate the two route maps only
//                  node codex/seed.js --import   rebuild the database from codex/data/export.json
//                  node codex/seed.js --import <file>   … from another export file
//                  node codex/seed.js --reset    wipe the database and seed from scratch (asks for --yes)
//                  node codex/seed.js --check    drift check: what a seed WOULD change + what in the game has no entry
//                                                (dry run on an in-memory copy; writes nothing; exit code 1 on drift)
//
// Re-running the seed is idempotent and never overwrites your work:
//  - a seeded entry you edited in the Codex is left alone (its content no longer matches what the seed wrote);
//  - a seeded entry you deleted stays deleted (a tombstone remembers it);
//  - an unedited seeded entry is refreshed (e.g. new numbers from src/enemies/config.js);
//  - links, map positions and asset attachments are only added together with a newly created entry,
//    so links or map nodes you removed do not come back;
//  - seed/revisions.js holds one-off revisions for links / map positions between entries that already exist; each
//    runs once per database (recorded in the change log, so it survives export / import) and never re-adds a link
//    you removed or moves a node you dragged.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './lib/store.js';
import * as G from './lib/game.js';
import { IDEAS } from './seed/ideas.js';
import { existingEntries } from './seed/existing.js';
import { ROADMAP, SYSTEMS_EXTRA, DECISIONS, QUESTIONS } from './seed/plan.js';
import { WORLD_MAP, spiderLayout, CREATURE_ART } from './seed/maps.js';
import { applyRevisions } from './seed/revisions.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(ROOT);

function voiceEntries(P, store) {
  const presets = G.readPresets(P);
  const manifest = G.readManifest(P).creatures ?? {};
  const files = G.readExportsOnDisk(P);
  const profiles = new Map(G.readCreatures(P).map(c => [c.id, c]));
  const ids = new Set([...profiles.keys(), ...Object.keys(manifest)]);
  const voices = [...ids].map(id => {
    // Exports can outlive the editable profile (e.g. the original boss voice).
    const group = manifest[id];
    const c = profiles.get(id) ?? { id, name: group.name || id, gameType: group.gameType };
    const gameType = group?.gameType || c.gameType || '';
    const sounds = Object.values(group?.sounds || {}).flat().filter(name => files[id]?.some(f => f.file === name));
    const notes = c.layers ? `${c.layers.length} layers (${c.layers.map(l => l.name).join(', ')}), ${c.takes} take(s).` : 'Only the exported audio remains.';
    const preset = presets.find((p) => p.id === c.id) || presets.find((p) => c.id.startsWith(p.id + '-')) || null;
    const targets = gameType === 'boss' ? ['boss-bloodthirsty'] : gameType ? [`zombie-${gameType}`] : [];
    return {
      slug: `voice-${c.id}`, kind: 'voice', title: `${c.name}${c.id !== slugName(c.name) ? ` (${c.id})` : ''}`, status: sounds.length ? 'playable' : 'in-progress', priority: 2,
      tags: ['creature-lab', gameType].filter(Boolean), source: profiles.has(id) ? 'Creature Lab (studio/creatures)' : 'public/audio/zombies/manifest.json',
      summary: c.notes || `Creature Lab voice for ${gameType || 'no game type'}.`,
      fields: { creature_id: c.id, game_type: gameType, preset: preset?.name || '', notes },
      body: sounds.length ? 'Available in the game\n\n' + sounds.map(name => '- `' + name + '`').join('\n') : 'The Creature Lab profile has no playable exports yet.',
      image: preset?.image || '',
      links: [
        ...targets.map((t) => ['voices', t, `gameType "${gameType}"`]),
        ...(c.id === 'demon-possession' ? [['related', 'zombie-hooded-demon', 'Codex suggestion: this voice suits the hooded demon']] : []),
      ],
    };
  });
  // Preserve historical entries and links. seedEntry still protects owner edits.
  if (profiles.size && fs.existsSync(P.manifest)) {
    for (const e of store.listEntries({ kind: 'voice' })) {
      const id = e.fields.creature_id;
      if (ids.has(id) || e.slug !== `voice-${id}` || !['Creature Lab (studio/creatures)', 'public/audio/zombies/manifest.json'].includes(e.source)) continue;
      voices.push({ ...e, status: 'parked', body: 'Archived profile. Neither the Creature Lab nor the game manifest lists this voice anymore.' });
    }
  }
  return voices;
}
const slugName = (n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export async function runSeed(store, { log = () => {}, routesOnly = false } = {}) {
  const P = G.gamePaths(REPO);
  const ex = await existingEntries(P);
  for (const w of ex.warnings) log(`warning: ${w}`);
  const spider = spiderLayout();
  const entries = [...IDEAS, ...ex.entries, ...SYSTEMS_EXTRA, ...ROADMAP, ...DECISIONS, ...QUESTIONS, ...voiceEntries(P, store), ...spider.places, ...spider.trails];

  const all = routesOnly
    ? entries.filter(e => Object.hasOwn(WORLD_MAP, e.slug) || e.kind === 'trail' || e.slug === 'system-spider-map')
    : entries;

  // preset art for matching creatures
  const imgs = new Set(G.presetImages(P));
  for (const e of all) {
    const art = CREATURE_ART[e.slug];
    if (art && !e.image && imgs.has(`${art}.jpg`)) e.image = `/lab/presets/${art}.jpg`;
  }
  const dup = all.map((e) => e.slug).filter((s, i, a) => a.indexOf(s) !== i);
  const seedSlugs = all.map((e) => e.slug);
  if (dup.length) throw new Error(`Duplicate seed slugs: ${dup.join(', ')}`);

  const counts = { created: 0, refreshed: 0, same: 0, 'kept-edit': 0, tombstoned: 0, links: 0, missingLinks: [], assets: 0, mapNodes: 0,
    createdSlugs: [], refreshedSlugs: [], keptStale: [], revisions: null, seedSlugs };
  store.tx(() => {
    const fresh = new Set();
    for (const raw of all) {
      const { links, ...e } = raw;
      const info = {};
      const r = store.seedEntry(e, info);
      counts[r]++;
      if (r === 'created') counts.createdSlugs.push(e.slug);
      if (r === 'refreshed') counts.refreshedSlugs.push(e.slug);
      if (r === 'kept-edit' && info.stale) counts.keptStale.push(e.slug);
      if (r === 'created') fresh.add(e.slug);
      if (r === 'created' && e.image) store.updateEntry(e.slug, { image: e.image }, { quiet: true });
    }
    for (const e of all) {
      for (const [rel, to, note] of e.links || []) {
        if (!fresh.has(e.slug) && !fresh.has(to)) continue;
        if (!store.hasEntry(e.slug) || !store.hasEntry(to)) { counts.missingLinks.push(`${e.slug} -${rel}-> ${to}`); continue; }
        const r = store.addLink(e.slug, to, rel, note || '', { quiet: true });
        if (!r.existed) counts.links++;
      }
    }
    for (const [from, to, note] of spider.links) {
      if (!fresh.has(from) && !fresh.has(to)) continue;
      if (store.hasEntry(from) && store.hasEntry(to)) { const r = store.addLink(from, to, 'leads-to', note, { quiet: true }); if (!r.existed) counts.links++; }
    }
    const existingPaths = new Set(store.listAssets().map((a) => a.path));
    for (const a of routesOnly ? [] : ex.assets) {
      const { entry, ...asset } = a;
      if (!existingPaths.has(asset.path)) { store.upsertAsset(asset, { quiet: true }); counts.assets++; existingPaths.add(asset.path); if (entry && store.hasEntry(entry)) store.attachAsset(entry, asset.path, 'source', { quiet: true }); }
      else if (entry && fresh.has(entry)) store.attachAsset(entry, asset.path, 'source', { quiet: true });
    }
    const place = (map, nodes) => {
      for (const [slug, [x, y]] of Object.entries(nodes)) {
        if (!fresh.has(slug) || !store.hasEntry(slug)) continue;
        const r = store.setNode(map, slug, x, y, { quiet: true, onlyIfMissing: true });
        if (!r.existed) counts.mapNodes++;
      }
    };
    place('world', WORLD_MAP);
    place('spider', spider.nodes);
    if (counts.created + counts.refreshed + counts.links + counts.assets + counts.mapNodes) store.log('seed', '', `seed: ${counts.created} created, ${counts.refreshed} refreshed, ${counts['kept-edit']} kept (edited), ${counts.tombstoned} skipped (deleted), ${counts.links} links`);
  });
  const seedLinks = [
    ...all.flatMap((e) => (e.links || []).map(([rel, to, note]) => [e.slug, rel, to, note])),
    ...spider.links.map(([from, to, note]) => [from, 'leads-to', to, note]),
  ];
  counts.revisions = applyRevisions(store, seedLinks);
  counts.links += counts.revisions.links;
  if (counts.missingLinks.length) log(`links skipped (missing entry): ${counts.missingLinks.join('; ')}`);
  return counts;
}

// ---------- CLI ----------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const dir = path.resolve(process.env.CODEX_DATA_DIR || path.join(ROOT, 'data'));
  if (args.includes('--reset')) {
    if (!args.includes('--yes')) { console.error('This deletes codex/data/codex.db (export.json is rewritten from the fresh seed). Run again with --reset --yes.'); process.exit(1); }
    for (const f of ['codex.db', 'codex.db-wal', 'codex.db-shm']) fs.rmSync(path.join(dir, f), { force: true });
  }
  const store = openStore({ dir });
  const t0 = Date.now();
  if (args.includes('--check')) {
    const { driftReport, formatDrift } = await import('./lib/drift.js');
    const r = await driftReport(store, { runSeed });
    console.log(formatDrift(r));
    store.close();
    process.exit(r.ok ? 0 : 1);
  }
  if (args.includes('--import')) {
    const i = args.indexOf('--import');
    const file = args[i + 1] && !args[i + 1].startsWith('--') ? path.resolve(args[i + 1]) : path.join(dir, 'export.json');
    const r = store.importAll(file);
    console.log(`Imported ${r.entries} entries, ${r.links} links, ${r.assets} assets from ${file}`);
  } else {
    const r = await runSeed(store, { routesOnly: args.includes('--routes-only'), log: (m) => console.log('  ' + m) });
    console.log(`Seeded in ${Date.now() - t0} ms: ${r.created} created, ${r.refreshed} refreshed, ${r.same} unchanged, ${r['kept-edit']} kept (edited in the Codex), ${r.tombstoned} skipped (deleted in the Codex); ${r.links} links, ${r.assets} assets, ${r.mapNodes} map nodes.`);
    if (r.revisions.applied.length) console.log(`  Revisions applied: ${r.revisions.applied.join(', ')} (${r.revisions.links} links added, ${r.revisions.moved} map nodes moved${r.revisions.skippedRemoved.length ? `, ${r.revisions.skippedRemoved.length} removed links left out` : ''}).`);
    if (r.keptStale.length) console.log(`  Edited in the Codex while the game moved on (review by hand): ${r.keptStale.join(', ')}`);
  }
  const s = store.stats();
  console.log(`Database: ${store.file} — ${s.total} entries, ${s.links} links, ${s.assets} assets.`);
  store.close();
}
