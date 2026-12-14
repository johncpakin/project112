// Seed revisions: one-off changes to links and map positions between entries that ALREADY exist. (The seed only
// adds links / map nodes together with a newly created entry, so without a revision a database seeded earlier
// would never get them.) Each revision runs once per database: it is recorded in the change log ("revision <id>:"),
// which is part of export.json, so an import + re-seed does not run it again. Rules, so owner work is never undone:
//   relink     add every link the seed declares whose two entries exist, unless that exact link was removed in the
//              Codex before (an "unlink" in the change log) — a removed link never comes back;
//   moveNodes  move a map node only if it still sits exactly where an earlier seed put it (you have not dragged it),
//              and only if it is on that map at all.
// Add new revisions at the END with a new id; never edit one that has shipped.
import { WORLD_MAP, WORLD_MAP_V1, WORLD_MAP_V2, SPIDER_V1, spiderLayout } from './maps.js';

const changes = (before, after) => Object.fromEntries(Object.keys(before).map(slug => [
  slug, { from: before[slug], to: after[slug] },
]));
const spider = spiderLayout();

export const REVISIONS = [
  {
    id: '2026-12-12-reconcile',
    note: 'reconcile with the game after the overnight lanes: new links between existing entries; world map moved to the real camp layout',
    relink: true,
    moveNodes: { world: changes(WORLD_MAP_V1, WORLD_MAP_V2) },
  },
  {
    id: '2026-12-13-seven-routes',
    note: 'place fourteen stops and seven camps on the playable and schematic maps',
    moveNodes: { world: changes(WORLD_MAP_V2, WORLD_MAP), spider: changes(SPIDER_V1, spider.nodes) },
    addNodes: { world: WORLD_MAP, spider: spider.nodes },
  },
];

/**
 * Apply every revision this database has not seen yet.
 * @param store      openStore() result
 * @param seedLinks  [[from, relation, to, note]] every link the seed declares
 * @returns {{ applied: string[], links: number, moved: number, skippedRemoved: string[] }}
 */
export function applyRevisions(store, seedLinks, revisions = REVISIONS) {
  const done = store.revisionsApplied();
  const out = { applied: [], links: 0, moved: 0, skippedRemoved: [] };
  const removed = new Set(store.db.prepare("SELECT summary FROM changes WHERE action = 'unlink'").all().map((r) => r.summary));
  for (const rev of revisions) {
    if (done.has(rev.id)) continue;
    store.tx(() => {
      let links = 0; let moved = 0;
      if (rev.relink) {
        for (const [from, rel, to, note] of seedLinks) {
          if (!store.hasEntry(from) || !store.hasEntry(to)) continue;
          if (removed.has(`${from} ${rel} ${to}`)) { out.skippedRemoved.push(`${from} ${rel} ${to}`); continue; }
          const r = store.addLink(from, to, rel, note || '', { quiet: true });
          if (!r.existed) links++;
        }
      }
      for (const [map, nodes] of Object.entries(rev.moveNodes || {})) {
        for (const [slug, { from, to }] of Object.entries(nodes)) {
          if (!store.hasEntry(slug)) continue;
          const id = store.db.prepare('SELECT id FROM entries WHERE slug = ?').get(slug).id;
          const cur = store.db.prepare('SELECT x, y FROM map_nodes WHERE map = ? AND entry_id = ?').get(map, id);
          if (!cur || cur.x !== from[0] || cur.y !== from[1]) continue;
          store.setNode(map, slug, to[0], to[1], { quiet: true });
          moved++;
        }
      }
      for (const [map, nodes] of Object.entries(rev.addNodes || {})) {
        const removed = new Set(store.db.prepare("SELECT slug FROM changes WHERE action='map' AND summary=?")
          .all('removed from map "' + map + '"').map(r => r.slug));
        for (const [slug, [x, y]] of Object.entries(nodes)) {
          if (removed.has(slug) || !store.hasEntry(slug)) continue;
          store.setNode(map, slug, x, y, { quiet: true, onlyIfMissing: true });
        }
      }
      store.markRevision(rev.id, `${rev.note} (${links} links added, ${moved} map nodes moved)`);
      out.links += links; out.moved += moved; out.applied.push(rev.id);
    });
  }
  return out;
}

/** Revision ids this database has not seen yet (for the drift check). */
export function pendingRevisions(store, revisions = REVISIONS) {
  const done = store.revisionsApplied();
  return revisions.filter((r) => !done.has(r.id)).map((r) => r.id);
}
