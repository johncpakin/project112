import { sketch } from '../seed/sketch.js';
// Data layer + seed tests.  cd codex && npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openStore } from '../lib/store.js';
import { runSeed } from '../seed.js';
import { mapEdges } from '../shared/mapEdges.js';
import { applyRevisions, pendingRevisions, REVISIONS } from '../seed/revisions.js';
import { driftReport } from '../lib/drift.js';
import { KINDS, STATUS_IDS } from '../shared/kinds.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'codex-test-'));
const mem = () => openStore({ file: ':memory:', exportFile: null });

test('schema: tables and schema version exist', () => {
  const s = mem();
  const tables = s.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  for (const t of ['meta', 'entries', 'links', 'assets', 'entry_assets', 'map_nodes', 'changes', 'seed_tombstones']) assert.ok(tables.includes(t), t);
  assert.equal(s.db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, '1');
  assert.ok(Object.keys(KINDS).length >= 20);
  for (const k of ['camp', 'trail', 'place', 'zombie', 'boss', 'character', 'animation', 'weapon', 'wave-modifier', 'upgrade', 'trap', 'weather', 'encounter', 'objective', 'system', 'voice', 'asset', 'roadmap', 'decision', 'question']) assert.ok(KINDS[k], k);
  assert.deepEqual(STATUS_IDS, ['idea', 'planned', 'in-progress', 'playable', 'done', 'parked']);
});

test('entries: create / read / update / delete with validation', () => {
  const s = mem();
  const e = s.createEntry({ kind: 'camp', title: '  Bridge camp ', tags: 'Barricades, bridge', fields: { waves: 5, empty: '', features: [] } });
  assert.equal(e.slug, 'bridge-camp');
  assert.equal(e.title, 'Bridge camp');
  assert.deepEqual(e.tags, ['barricades', 'bridge']);
  assert.deepEqual(e.fields, { waves: 5 });
  assert.equal(e.status, 'idea');
  const e2 = s.createEntry({ kind: 'camp', title: 'Bridge camp' });
  assert.equal(e2.slug, 'bridge-camp-2', 'slugs are made unique');
  const u = s.updateEntry('bridge-camp', { status: 'planned', priority: 2, fields: { waves: 6 }, summary: 'Hold the barricades.' });
  assert.equal(u.status, 'planned'); assert.equal(u.priority, 2); assert.equal(u.fields.waves, 6);
  assert.throws(() => s.createEntry({ kind: 'nope', title: 'x' }), /Unknown kind/);
  assert.throws(() => s.createEntry({ kind: 'camp', title: '   ' }), /title is required/);
  assert.throws(() => s.updateEntry('bridge-camp', { status: 'finished' }), /Unknown status/);
  assert.throws(() => s.updateEntry('bridge-camp', { priority: 9 }), /priority/);
  assert.throws(() => s.getEntry('missing'), (e) => e.code === 404);
  assert.equal(s.listEntries({ kind: 'camp' }).length, 2);
  assert.equal(s.listEntries({ status: 'planned' }).length, 1);
  assert.equal(s.listEntries({ tag: 'barricades' }).length, 1);
  assert.equal(s.listEntries({ q: 'barricades' }).length, 1);
  s.deleteEntry('bridge-camp-2');
  assert.equal(s.listEntries({ kind: 'camp' }).length, 1);
  const log = s.changes().map((c) => c.action);
  assert.ok(log.includes('create') && log.includes('update') && log.includes('delete'));
});

test('links: create, dedupe, inverse view, no self-links, cascade on delete', () => {
  const s = mem();
  s.createEntry({ kind: 'zombie', title: 'Carrier' });
  s.createEntry({ kind: 'zombie', title: 'Crawler' });
  const l = s.addLink('carrier', 'crawler', 'spawns', 'drops crawlers');
  assert.ok(l.id);
  assert.equal(s.addLink('carrier', 'crawler', 'spawns').existed, true);
  const out = s.getEntry('carrier').links; const inn = s.getEntry('crawler').links;
  assert.equal(out[0].dir, 'out'); assert.equal(out[0].slug, 'crawler'); assert.equal(out[0].note, 'drops crawlers');
  assert.equal(inn[0].dir, 'in'); assert.equal(inn[0].slug, 'carrier');
  assert.throws(() => s.addLink('carrier', 'carrier', 'related'), /itself/);
  assert.throws(() => s.addLink('carrier', 'crawler', 'eats'), /Unknown relation/);
  s.deleteEntry('crawler');
  assert.equal(s.getEntry('carrier').links.length, 0, 'links cascade');
  s.createEntry({ kind: 'zombie', title: 'Crawler' });
  const id = s.addLink('carrier', 'crawler', 'spawns').id;
  s.removeLink(id);
  assert.equal(s.getEntry('carrier').links.length, 0);
});

test('assets and map nodes', () => {
  const s = mem();
  s.createEntry({ kind: 'character', title: 'Soldier mutation' });
  const a = s.upsertAsset({ path: 'assets/raw/x.glb', licence: 'CC-BY-NC-4.0', commercial_ok: false });
  assert.equal(a.commercial_ok, false);
  s.attachAsset('soldier-mutation', 'assets/raw/x.glb', 'model');
  assert.equal(s.getEntry('soldier-mutation').assets[0].role, 'model');
  s.upsertAsset({ path: 'assets/raw/x.glb', notes: 'hold' });
  assert.equal(s.listAssets()[0].commercial_ok, false, 'partial update keeps other columns');
  assert.equal(s.listAssets()[0].entries[0].slug, 'soldier-mutation');
  s.setNode('world', 'soldier-mutation', 10.04, 20);
  assert.deepEqual(s.getMap('world').nodes.map((n) => [n.slug, n.x, n.y]), [['soldier-mutation', 10, 20]]);
  assert.throws(() => s.setNode('Bad Map', 'soldier-mutation', 1, 1), /map name/);
  s.removeNode('world', 'soldier-mutation');
  assert.equal(s.getMap('world').nodes.length, 0);
});

test('map: trails become edges only when both ends are placed, and respect fields.maps', () => {
  const s = mem();
  for (const t of ['A', 'B']) { s.createEntry({ kind: 'place', title: t }); s.setNode('world', t.toLowerCase(), 0, 0); s.setNode('spider', t.toLowerCase(), 0, 0); }
  s.createEntry({ kind: 'trail', title: 'A to B', fields: { from: 'a', to: 'b', maps: ['world'] } });
  assert.equal(s.getMap('world').edges.length, 1);
  assert.equal(s.getMap('spider').edges.length, 0);
  s.addLink('a', 'b', 'leads-to');
  assert.equal(s.getMap('spider').edges.filter((e) => e.type === 'link').length, 1);
});

test('export / import round-trip preserves everything', () => {
  const dir = tmp();
  const s = openStore({ dir });
  s.createEntry({ kind: 'boss', title: 'The Mother', tags: ['adds'], fields: { abilities: ['spawns'] }, reaction: 'very WoW-esque', body: '# Hi\n\n> quote' });
  s.createEntry({ kind: 'zombie', title: 'Runner' });
  s.addLink('the-mother', 'runner', 'spawns');
  s.upsertAsset({ path: 'public/x.glb', licence: 'CC0', commercial_ok: true });
  s.attachAsset('the-mother', 'public/x.glb', 'model');
  s.setNode('world', 'the-mother', 5, 6);
  const file = path.join(dir, 'export.json');
  assert.ok(fs.existsSync(file), 'export written on change');
  const exp1 = JSON.parse(fs.readFileSync(file, 'utf8'));
  s.close();
  const s2 = openStore({ dir: tmp() });
  s2.importAll(file);
  const exp2 = s2.exportAll();
  const strip = (x) => JSON.parse(JSON.stringify({ ...x, changes: undefined }));
  assert.deepEqual(strip(exp2), strip(exp1));
  assert.equal(s2.getEntry('the-mother').links[0].slug, 'runner');
  assert.throws(() => s2.importAll({ format: 'other' }), /Not a Zombie Forest Codex export/);
});

test('seed: real game files, idempotent, keeps owner edits, honours deletes', async () => {
  const dir = tmp();
  const s = openStore({ dir });
  const r1 = await runSeed(s);
  assert.ok(r1.created > 150, `created ${r1.created}`);
  assert.equal(r1.missingLinks.length, 0, r1.missingLinks.join('\n'));
  const exp1 = fs.readFileSync(path.join(dir, 'export.json'), 'utf8');
  const r2 = await runSeed(s);
  assert.equal(r2.created, 0); assert.equal(r2.refreshed, 0); assert.equal(r2.links, 0);
  assert.equal(fs.readFileSync(path.join(dir, 'export.json'), 'utf8'), exp1, 'a second seed changes nothing');
  // every idea from the brief is there
  for (const slug of ['camp-generator', 'camp-military', 'camp-watchtower', 'camp-lakeside', 'camp-research-facility', 'camp-bridge', 'camp-hunting-lodge', 'camp-infested', 'camp-logging', 'camp-abandoned-campgrounds',
    'trap-exploding-barrels', 'trap-falling-logs', 'trap-electric-fence', 'trap-suspended-objects', 'weather-heavy-fog', 'weather-thunderstorm', 'weather-darkness', 'weather-reveal-30-zombies',
    'system-branching-trails', 'system-spider-map', 'system-multiplayer', 'q-fresh-not-random', sketch.asset,
    'enc-crashed-helicopter', 'enc-abandoned-vehicles', 'enc-dead-soldiers', 'enc-hidden-cabin', 'enc-optional-mini-wave', 'enc-survivor-turns', 'enc-soldier-mutation',
    'zombie-screamer', 'zombie-bloater', 'zombie-stalker', 'zombie-sleeper', 'zombie-berserker', 'zombie-mimic', 'zombie-reanimator', 'zombie-carrier', 'zombie-swarm', 'zombie-alpha',
    'mod-the-hunt', 'mod-blackout', 'mod-rising-dead', 'mod-one-in-the-chamber', 'mod-double-trouble', 'mod-from-below', 'mod-blood-moon', 'mod-glass-cannon', 'system-wave-modifiers',
    'upgrade-blood-rush', 'upgrade-quick-hands', 'upgrade-dead-eye', 'boss-brute', 'boss-mother', 'boss-hollow', 'boss-infection', 'boss-reanimator',
    'obj-supply-drop', 'obj-radio-signal', 'obj-locked-crate', 'obj-golden-zombie', 'obj-cursed-weapon', 'obj-abandon-camp', 'obj-distant-flare',
    'behaviour-chaining', 'behaviour-knockdown', 'skins-randomisation', 'zombie-hooded-demon',
    'zombie-shambler', 'zombie-runner', 'zombie-crawler', 'boss-bloodthirsty', 'camp-survivor', 'char-fp-arms', 'char-soldier-mutation', 'weapon-fn509', 'system-look-tuning']) {
    assert.ok(s.hasEntry(slug), `missing seeded entry ${slug}`);
  }
  assert.equal(s.getEntry('camp-generator').reaction, 'I think that would be good, really good.');
  assert.equal(s.getEntry('camp-generator').status, 'playable', 'built overnight: in the game');
  assert.equal(s.getEntry('zombie-alpha').reaction.startsWith("That one's really cool"), true);
  assert.equal(s.getEntry('char-soldier-mutation').fields.commercial_ok, false);
  assert.equal(s.getEntry('char-humanity-reconstructed').fields.hold, true);
  assert.equal(s.getEntry('camp-logging').source, 'ChatGPT list via owner, 2026-12-12');
  assert.ok(s.getEntry('zombie-shambler').fields.stats['health (hp)'] > 0, 'stats come from the real config');
  const equipped = s.listEntries({ kind: 'weapon' }).filter(e => e.fields.slot && e.status === 'playable');
  assert.deepEqual(equipped.map(e => e.fields.slot).sort(), '123456789'.split(''));
  assert.equal(s.getEntry('weapon-shared-pump').fields.slot, '7');
  assert.equal(s.getEntry('weapon-pistol').status, 'parked');
  // edits survive a re-seed; deletes stay deleted
  s.updateEntry('camp-bridge', { summary: 'my own words' });
  s.deleteEntry('trap-falling-logs');
  const r3 = await runSeed(s);
  assert.equal(r3['kept-edit'], 1); assert.equal(r3.tombstoned, 1); assert.equal(r3.created, 0);
  assert.equal(s.getEntry('camp-bridge').summary, 'my own words');
  assert.equal(s.hasEntry('trap-falling-logs'), false);
  // tombstones survive export/import
  const s2 = openStore({ dir: tmp() });
  s2.importAll(path.join(dir, 'export.json'));
  const r4 = await runSeed(s2);
  assert.equal(r4.created, 0, 'import + re-seed does not resurrect deleted entries');
});

test('seed reflects the game: live skins vs prepared models, trails with game ids, set-2 verdicts, gap list', async () => {
  const s = openStore({ dir: tmp() });
  await runSeed(s);
  // the four regular skins are characters in the game; the manifest keys girl / possessed keep their download slugs
  for (const slug of ['char-deadman', 'char-ch10', 'char-zombie-girl', 'char-possessed-undead']) {
    const e = s.getEntry(slug);
    assert.equal(e.status, 'playable', slug); assert.equal(e.fields.role, 'skin', slug); assert.ok(e.fields.model, slug);
  }
  assert.equal(s.hasEntry('char-girl'), false, 'no duplicate entry for the manifest key');
  assert.equal(s.hasEntry('char-possessed'), false);
  for (const slug of ['char-hooded-horror', 'char-soldier-mutation']) {
    const e = s.getEntry(slug);
    assert.equal(e.status, 'planned', slug); assert.ok(e.tags.includes('prepared'), slug); assert.match(e.fields.model, /^models\/characters\//);
  }
  assert.equal(s.getEntry('char-soldier-mutation').fields.commercial_ok, false);
  assert.equal(s.getEntry('char-humanity-reconstructed').status, 'parked');
  // trails carry the game's ids; the connector is bidirectional
  const trails = Object.fromEntries(s.listEntries({ kind: 'trail' }).map((t) => [t.fields.game_id, t]));
  for (const id of ['spawn-survivor', 'survivor-generator', 'survivor-military', 'generator-military']) assert.ok(trails[id], id);
  assert.equal(trails['generator-military'].fields.bidirectional, true);
  assert.equal(trails['survivor-generator'].status, 'parked');
  assert.equal(trails['spawn-generator'].status, 'playable');
  // owner's words are kept on the entries whose status moved
  assert.equal(s.getEntry('camp-military').reaction.startsWith('I think it would be cool to have a mounted gun'), true);
  assert.equal(s.getEntry('camp-military').fields.waves, 4);
  // Mixamo set 2: converted vs duplicate; the gap list is filed
  assert.equal(s.getEntry('anim-set2-stand-up').status, 'done');
  assert.ok(s.getEntry('anim-set2-running').tags.includes('duplicate'));
  assert.equal(s.listEntries({ tag: 'gap-list' }).length, 10);
  // performance: pass 1 playable; the shooting work is never marked done ahead of the owner's own recordings
  assert.equal(s.getEntry('system-perf-pass-1').status, 'playable');
  assert.notEqual(s.getEntry('system-perf-shooting').status, 'done');
  assert.equal(s.getEntry('lane-perf-shooting').status, 'in-progress');
  assert.equal(s.getEntry('lane-perf-shooting').fields.horizon, 'tonight');
  // a fresh seed places the world map at the real layout and records the revision as applied
  assert.deepEqual(pendingRevisions(s), []);
  const bySlug = new Map(s.listEntries().map(e => [e.slug, e]));
  for (const name of ['world', 'spider']) {
    const map = s.getMap(name);
    const edges = mapEdges(map, bySlug);
    assert.equal(map.nodes.length, 22);
    assert.equal(map.nodes.filter(n => n.fields.node_type === 'small-camp').length, 14);
    assert.equal(edges.length, 23);
    assert.equal(edges.filter(e => e.from === 'place-spawn').length, 7);
    assert.deepEqual(edges.filter(e => e.slug === 'trail-spawn-watchtower').map(e => e.to),
      ['place-spider-g1', 'place-spider-g2', 'camp-watchtower']);
    for (const id of ['trail-a1-b2', 'trail-c2-d2']) assert.ok(edges.some(e => e.slug === id));
    assert.ok(edges.every(e => e.status === 'playable'));
  }
});

test('seven-route migration preserves dragged positions, handwritten notes and removals', async () => {
  const s = mem();
  s.createEntry({ kind: 'camp', slug: 'camp-watchtower', title: 'Lookout', fields: { notes: 'mine' } });
  s.createEntry({ kind: 'camp', slug: 'camp-generator', title: 'Generator' });
  s.createEntry({ kind: 'place', slug: 'place-spawn', title: 'Spawn' });
  s.setNode('spider', 'camp-generator', 708, 19);
  s.setNode('world', 'place-spawn', 250, 330);
  s.setNode('world', 'camp-watchtower', 400, 400);
  s.removeNode('world', 'camp-watchtower');
  s.markRevision('2026-12-12-reconcile', 'previous seed');
  await runSeed(s, { routesOnly: true });
  const world = s.getMap('world').nodes;
  const spider = s.getMap('spider').nodes;
  assert.equal(spider.find(n => n.slug === 'camp-generator').x, 708);
  assert.equal(world.find(n => n.slug === 'place-spawn').x, 500);
  assert.equal(spider.find(n => n.slug === 'camp-watchtower').fields.notes, 'mine');
  assert.ok(!world.some(n => n.slug === 'camp-watchtower'));
  assert.equal(s.listEntries({ kind: 'voice' }).length, 0);
  s.removeNode('spider', 'place-spider-g1');
  await runSeed(s, { routesOnly: true });
  assert.ok(!s.getMap('spider').nodes.some(n => n.slug === 'place-spider-g1'));
  s.close();
});

test('revisions: run once, never re-add a removed link, only move undragged nodes, survive export/import', () => {
  const dir = tmp();
  const s = openStore({ dir });
  for (const t of ['A', 'B', 'C']) s.createEntry({ kind: 'place', title: t });
  s.addLink('a', 'c', 'related');
  const removedId = s.getEntry('a').links.find((l) => l.slug === 'c').id;
  s.removeLink(removedId);                                    // the owner removed a -> c
  s.setNode('world', 'a', 10, 10); s.setNode('world', 'b', 50, 50);
  s.setNode('world', 'b', 55, 50);                            // the owner dragged b
  const revs = [{ id: 'test-1', note: 'test', relink: true, moveNodes: { world: { a: { from: [10, 10], to: [1, 1] }, b: { from: [50, 50], to: [2, 2] } } } }];
  const links = [['a', 'related', 'b', ''], ['a', 'related', 'c', ''], ['a', 'related', 'missing', '']];
  const r1 = applyRevisions(s, links, revs);
  assert.deepEqual(r1.applied, ['test-1']); assert.equal(r1.links, 1); assert.equal(r1.moved, 1);
  assert.deepEqual(r1.skippedRemoved, ['a related c']);
  const nodes = Object.fromEntries(s.getMap('world').nodes.map((n) => [n.slug, [n.x, n.y]]));
  assert.deepEqual(nodes.a, [1, 1]); assert.deepEqual(nodes.b, [55, 50], 'a dragged node stays put');
  // second run: nothing
  s.removeLink(s.getEntry('a').links.find((l) => l.slug === 'b').id);
  assert.deepEqual(applyRevisions(s, links, revs).applied, []);
  assert.equal(s.getEntry('a').links.length, 0, 'a link removed after the revision does not come back');
  // export / import keeps the record
  const s2 = openStore({ dir: tmp() });
  s2.importAll(path.join(dir, 'export.json'));
  assert.deepEqual(pendingRevisions(s2, revs), []);
  assert.deepEqual(applyRevisions(s2, links, revs).applied, []);
  assert.ok(REVISIONS.every((r) => /^[a-z0-9._-]+$/.test(r.id)), 'revision ids are log-safe');
});

test('drift check: clean after a seed, reports a missing entry and a stale export, writes nothing', async () => {
  const dir = tmp();
  const s = openStore({ dir });
  await runSeed(s);
  const before = fs.readFileSync(path.join(dir, 'export.json'), 'utf8');
  const r1 = await driftReport(s);
  assert.equal(r1.ok, true, JSON.stringify({ ...r1.seed, missing: r1.missing }));
  assert.equal(r1.export.inSync, true);
  assert.equal(fs.readFileSync(path.join(dir, 'export.json'), 'utf8'), before, 'the check writes nothing');
  // the owner deletes a voice entry (tombstoned: the seed will not bring it back) -> coverage reports it
  const voice = s.listEntries({ kind: 'voice' })[0];
  s.deleteEntry(voice.slug);
  const r2 = await driftReport(s);
  assert.equal(r2.ok, false);
  assert.ok(r2.missing.some((m) => m.area === 'voice' && m.id === voice.fields.creature_id));
  assert.deepEqual(r2.seed.create, [], 'a deleted entry is not proposed again');
  // an export.json that no longer matches the database is reported
  fs.writeFileSync(path.join(dir, 'export.json'), '{}');
  const r3 = await driftReport(s);
  assert.equal(r3.export.inSync, false);
  // an owner edit is kept; it only shows up as "kept-stale" if the seed content changes later
  s.updateEntry('camp-bridge', { summary: 'my own words' });
  const r4 = await driftReport(s);
  assert.deepEqual(r4.seed.refresh, []); assert.deepEqual(r4.seed.keptStale, []);
});
